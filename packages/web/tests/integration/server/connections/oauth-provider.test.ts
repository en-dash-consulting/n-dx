/**
 * OAuth connections against a fake authorization server and fake MCP server
 * (tests/helpers/fake-oauth-mcp-server.ts), with a temp ndx home: sign-in with
 * S256 PKCE, state handling, silent refresh, revocation, URL binding, and that
 * no token or code escapes the credential store.
 */

import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { credentialStorePath, storedCredential } from "@n-dx/llm-client";
import { connectionCredentialName } from "../../../../src/server/connections/connection-credentials.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConnectionService,
  ConnectionUnavailableError,
} from "../../../../src/server/connections/connection-service.js";
import {
  CLIENT_CHANGED,
  CLIENT_METADATA_URL,
  ConnectionSignInError,
  NOT_SIGNED_IN,
  SCOPES_CHANGED,
  SIGN_IN_TTL_MS,
  URL_CHANGED,
} from "../../../../src/server/connections/oauth-provider.js";
import { parseSignInState } from "../../../../src/shared/index.js";
import { startFakeOAuthMcpServer, type FakeOAuthMcpServer, type FakeOAuthOptions } from "../../../helpers/fake-oauth-mcp-server.js";
import { removeTempDir } from "../../../helpers/temp-dir.js";

const REDIRECT = "http://127.0.0.1:3117/oauth/callback";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => removeTempDir(dir));
  return dir;
}

async function oauthServer(options?: FakeOAuthOptions): Promise<FakeOAuthMcpServer> {
  const server = await startFakeOAuthMcpServer(options);
  cleanups.push(() => server.close());
  return server;
}

interface Setup {
  svc: ConnectionService;
  projectDir: string;
  ndxHome: string;
  warnings: string[];
  clock: { now: number };
}

interface ServiceOptions {
  /** Shares `ndxHome` and the clock with another service (another process). */
  shared?: { ndxHome: string; clock: { now: number } };
  /** More of the `docs` entry: an `oauth` override, a profile. */
  entry?: Record<string, unknown>;
  /** The scopes the sign-in needs. */
  scopes?: () => string[];
}

/** A service over one `docs` OAuth connection to `url`. */
function service(url: string, sharedOrOptions?: Setup | ServiceOptions): Setup {
  const options: ServiceOptions = sharedOrOptions && "svc" in sharedOrOptions ? { shared: sharedOrOptions } : (sharedOrOptions ?? {});
  const projectDir = tempDir("ndx-oauth-project-");
  const ndxHome = options.shared?.ndxHome ?? tempDir("ndx-oauth-home-");
  const clock = options.shared?.clock ?? { now: 1_700_000_000_000 };
  const docs = { transport: "http", url, auth: "oauth", ...options.entry };
  writeFileSync(join(projectDir, ".n-dx.local.json"), JSON.stringify({ connections: { docs } }));
  const warnings: string[] = [];
  const svc = new ConnectionService({
    projectDir,
    credentials: { ndxHome },
    warn: (message) => warnings.push(message),
    now: () => clock.now,
    ...(options.scopes && { oauthScopes: options.scopes }),
  });
  cleanups.push(() => svc.close());
  return { svc, projectDir, ndxHome, warnings, clock };
}

/** The OAuth record `docs` keeps for `url`'s server, or for the one server it has a record for, parsed. */
function stored(ndxHome: string, url?: string): Record<string, any> | undefined {
  const names = url
    ? [connectionCredentialName("docs", url)]
    : Object.keys(storeEntries(ndxHome)).filter((name) => name.startsWith("connection:docs:"));
  expect(names.length).toBeLessThanOrEqual(1);
  const value = names[0] && storedCredential(names[0], { ndxHome })?.value;
  return value ? JSON.parse(value) : undefined;
}

function storeEntries(ndxHome: string): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(credentialStorePath({ ndxHome }), "utf-8")).entries ?? {};
  } catch {
    return {};
  }
}

async function signIn(svc: ConnectionService, fake: FakeOAuthMcpServer) {
  const { code, state, iss } = fake.approve(await svc.beginSignIn("docs", REDIRECT));
  return svc.finishSignIn("docs", code, state, iss);
}

function text(result: { content: unknown }): string {
  return (result.content as Array<{ type: string; text: string }>).map((c) => c.text).join("");
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

describe("OAuth connections", () => {
  it("signs in with S256 PKCE and a state, stores the tokens in connection:<id>, and lists the tools", async () => {
    const fake = await oauthServer();
    const { svc, ndxHome } = service(fake.url);

    const authorizationUrl = new URL(await svc.beginSignIn("docs", REDIRECT));
    expect(authorizationUrl.origin + authorizationUrl.pathname).toBe(new URL("/authorize", fake.url).href);
    expect(authorizationUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizationUrl.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // No project or workspace: served directly, on the anchor.
    expect(authorizationUrl.searchParams.get("state")).toMatch(/^~~docs~[A-Za-z0-9_-]{43}$/);
    expect(authorizationUrl.searchParams.get("redirect_uri")).toBe(REDIRECT);
    expect(fake.hits["/register"]).toBe(1);
    // Nothing is stored until the sign-in is finished.
    expect(stored(ndxHome)).toBeUndefined();

    const { code, state } = fake.approve(authorizationUrl.href);
    expect(await svc.finishSignIn("docs", code, state)).toEqual({ state: "connected" });

    const record = stored(ndxHome)!;
    expect(record).toMatchObject({ kind: "oauth", url: fake.url, redirectUrl: REDIRECT });
    expect(record.client.client_id).toMatch(/^client-/);
    expect(record.tokens.access_token).toMatch(/^at-/);
    expect(record.tokens.refresh_token).toMatch(/^rt-/);
    expect(fake.grants).toEqual(["authorization_code"]);

    expect((await svc.listTools()).map((t) => t.displayName).sort()).toEqual(["docs.delete_item", "docs.read_item", "docs.update_item"]);
    expect(text(await svc.callTool("docs", "read_item", { id: "7" }))).toBe("item 7");
    expect(fake.mcp.authorizations.at(-1)).toBe(`Bearer ${record.tokens.access_token}`);
  });

  it("refuses a wrong, reused, expired or other connection's state and stores nothing", async () => {
    const fake = await oauthServer();
    const { svc, ndxHome, clock } = service(fake.url);

    const first = fake.approve(await svc.beginSignIn("docs", REDIRECT));
    await expect(svc.finishSignIn("docs", first.code, "not-the-state")).rejects.toBeInstanceOf(ConnectionSignInError);
    expect(stored(ndxHome)).toBeUndefined();

    // A state is spent by its first use, so a guess does not leave it open either.
    await svc.finishSignIn("docs", first.code, first.state);
    const signedIn = stored(ndxHome);
    await expect(svc.finishSignIn("docs", first.code, first.state)).rejects.toThrow(/unknown, already used or expired/);
    expect(stored(ndxHome)).toEqual(signedIn);

    await svc.signOut("docs");
    const late = fake.approve(await svc.beginSignIn("docs", REDIRECT));
    clock.now += SIGN_IN_TTL_MS + 1;
    await expect(svc.finishSignIn("docs", late.code, late.state)).rejects.toBeInstanceOf(ConnectionSignInError);
    expect(stored(ndxHome)).toBeUndefined();
    expect(fake.grants).toEqual(["authorization_code"]);
  });

  it("refuses the state of one connection's sign-in on another connection and stores nothing", async () => {
    const fake = await oauthServer();
    const projectDir = tempDir("ndx-oauth-project-");
    const ndxHome = tempDir("ndx-oauth-home-");
    const oauth = { transport: "http", url: fake.url, auth: "oauth" };
    writeFileSync(join(projectDir, ".n-dx.local.json"), JSON.stringify({ connections: { docs: oauth, wiki: oauth } }));
    const svc = new ConnectionService({ projectDir, credentials: { ndxHome }, warn: () => {} });
    cleanups.push(() => svc.close());

    const a = fake.approve(await svc.beginSignIn("docs", REDIRECT));
    await expect(svc.finishSignIn("wiki", a.code, a.state)).rejects.toBeInstanceOf(ConnectionSignInError);
    expect(storeEntries(ndxHome)).toEqual({});
    expect(fake.grants).toEqual([]);
  });

  it("refreshes an access token the server rejects, mid-session, without a sign-in", async () => {
    const fake = await oauthServer();
    const { svc, ndxHome } = service(fake.url);
    await signIn(svc, fake);
    const before = stored(ndxHome)!.tokens;

    fake.expireAccessTokens();
    expect(text(await svc.callTool("docs", "read_item", { id: "1" }))).toBe("item 1");

    expect(fake.grants).toEqual(["authorization_code", "refresh_token"]);
    const after = stored(ndxHome)!.tokens;
    expect(after.access_token).not.toBe(before.access_token);
    expect(after.refresh_token).not.toBe(before.refresh_token);
    expect(fake.hits["/authorize"]).toBeUndefined();
  });

  it("scrubs every access token it sent from a failed call's reason, across a refresh", async () => {
    const fake = await oauthServer();
    const { svc, ndxHome } = service(fake.url);
    await signIn(svc, fake);
    const sent = stored(ndxHome)!.tokens.access_token as string;

    // The call meets a 401, refreshes, and the retry carrying the new token
    // fails with a body that echoes it.
    fake.expireAccessTokens();
    fake.mcp.echoErrors = "calls";
    const failure = await svc.callTool("docs", "read_item", { id: "1" }).catch((err: unknown) => err);

    expect(failure).toBeInstanceOf(ConnectionUnavailableError);
    expect(fake.mcp.authorizations).toContain(`Bearer ${sent}`);
    const reason = `${(failure as Error).message} ${JSON.stringify((await svc.listConnections())[0].status)}`;
    expect(reason).toContain("HTTP 500");
    expect(reason).not.toContain(sent);
    expect(reason).not.toContain(stored(ndxHome)!.tokens.access_token);
  });

  it("concurrent calls that all meet a rejected token refresh without signing the connection out", async () => {
    const fake = await oauthServer();
    const { svc, ndxHome } = service(fake.url);
    await signIn(svc, fake);

    for (let round = 0; round < 5; round++) {
      fake.expireAccessTokens();
      const results = await Promise.allSettled(
        Array.from({ length: 4 }, (_, i) => svc.callTool("docs", "read_item", { id: String(i) })),
      );
      // A call may lose the race and read unavailable; none may sign the connection out.
      expect(stored(ndxHome)?.tokens?.refresh_token).toMatch(/^rt-/);
      expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    }
    expect(text(await svc.callTool("docs", "read_item", { id: "9" }))).toBe("item 9");
  });

  it("headless: refreshes an expired token before connecting and succeeds; with none valid, reads needs-sign-in without blocking", async () => {
    const fake = await oauthServer();
    const browser = service(fake.url);
    await signIn(browser.svc, fake);
    await browser.svc.close();

    // Another process (the hub's automation) on the same store, past the token's expiry.
    browser.clock.now += fake.expiresIn * 1000;
    fake.expireAccessTokens();
    const hub = service(fake.url, browser);
    const expired = `Bearer ${stored(browser.ndxHome)!.tokens.access_token}`;
    const sentBefore = fake.mcp.authorizations.length;
    expect(text(await hub.svc.callTool("docs", "read_item", { id: "2" }))).toBe("item 2");
    // The refresh ran first, so the expired token was never sent.
    expect(fake.mcp.authorizations.slice(sentBefore)).not.toContain(expired);
    expect(fake.grants).toEqual(["authorization_code", "refresh_token"]);
    await hub.svc.close();

    browser.clock.now += fake.expiresIn * 1000;
    fake.expireAccessTokens();
    fake.revokeRefreshTokens();
    const again = service(fake.url, browser);
    const [docs] = await again.svc.listConnections();
    expect(docs.status).toEqual({ state: "needs-sign-in", reason: expect.stringContaining("sign in again"), signIn: "again" });
    expect(fake.hits["/authorize"]).toBeUndefined();

    // Never signed in at all: needs-sign-in before any request is sent.
    const fresh = await oauthServer();
    const never = service(fresh.url);
    expect((await never.svc.listConnections())[0].status).toEqual({ state: "needs-sign-in", reason: NOT_SIGNED_IN, signIn: "first" });
    expect(fresh.mcp.authorizations).toEqual([]);
    expect(fresh.hits).toEqual({});
  });

  it("a revoked refresh token clears the tokens, keeps the client, and reads 'sign in again'", async () => {
    const fake = await oauthServer();
    const { svc, ndxHome } = service(fake.url);
    await signIn(svc, fake);
    const client = stored(ndxHome)!.client;

    fake.expireAccessTokens();
    fake.revokeRefreshTokens();
    const failure = await svc.callTool("docs", "read_item", { id: "1" }).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(ConnectionUnavailableError);
    expect((failure as ConnectionUnavailableError).status).toEqual({
      state: "needs-sign-in",
      reason: expect.stringContaining("sign in again"),
      signIn: "again",
    });
    expect(stored(ndxHome)).toEqual({ kind: "oauth", url: fake.url, redirectUrl: REDIRECT, identity: `metadata-document ${CLIENT_METADATA_URL}`, client });

    // Signing in again reuses the kept registration.
    expect(await signIn(svc, fake)).toEqual({ state: "connected" });
    expect(fake.hits["/register"]).toBe(1);
  });

  it("does not send tokens bound to one URL to a connection whose URL changed", async () => {
    const first = await oauthServer();
    const signedIn = service(first.url);
    await signIn(signedIn.svc, first);
    await signedIn.svc.close();

    // Another server under the same id has a credential of its own, none yet;
    // the first server's record stays for whoever still uses it.
    const moved = await oauthServer();
    const { svc } = service(moved.url, signedIn);
    expect((await svc.listConnections())[0].status).toEqual({ state: "needs-sign-in", reason: NOT_SIGNED_IN, signIn: "first" });
    await expect(svc.callTool("docs", "read_item", { id: "1" })).rejects.toBeInstanceOf(ConnectionUnavailableError);
    expect(moved.mcp.authorizations).toEqual([]);
    expect(moved.hits).toEqual({});
    expect(stored(signedIn.ndxHome, first.url)?.tokens?.access_token).toEqual(expect.any(String));

    // Another URL on the same server: the record was issued for the old one.
    const { svc: rePathed } = service(`${first.url}?moved=1`, signedIn);
    expect((await rePathed.listConnections())[0].status).toEqual({ state: "needs-sign-in", reason: URL_CHANGED, signIn: "again" });
  });

  it("keeps every token and code out of logs, responses, project files and the environment", async () => {
    const fake = await oauthServer();
    const output: string[] = [];
    const capture = (chunk: unknown) => {
      output.push(String(chunk));
      return true;
    };
    vi.spyOn(process.stderr, "write").mockImplementation(capture);
    vi.spyOn(process.stdout, "write").mockImplementation(capture);
    for (const level of ["log", "warn", "error", "info", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void output.push(args.map(String).join(" ")));
    }
    cleanups.push(() => {
      vi.restoreAllMocks();
    });

    const { svc, projectDir, warnings } = service(fake.url);
    const responses: unknown[] = [];
    await signIn(svc, fake);
    responses.push(await svc.listConnections(), await svc.listTools());
    fake.expireAccessTokens();
    responses.push(await svc.callTool("docs", "read_item", { id: "1" }));
    fake.expireAccessTokens();
    fake.revokeRefreshTokens();
    responses.push(await svc.callTool("docs", "read_item", { id: "1" }).catch((err: Error) => ({ message: err.message })));
    responses.push(await svc.listConnections());
    const wrongState = fake.approve(await svc.beginSignIn("docs", REDIRECT));
    responses.push(await svc.finishSignIn("docs", wrongState.code, "nope").catch((err: Error) => ({ message: err.message })));

    const surfaces = [
      ...output,
      ...warnings,
      JSON.stringify(responses),
      ...filesUnder(projectDir).map((file) => readFileSync(file, "utf-8")),
      JSON.stringify(process.env),
    ].join("\n");
    expect(fake.issued.length).toBeGreaterThan(4);
    for (const secret of fake.issued) expect(surfaces).not.toContain(secret);
  });
});

describe("OAuth client identity, callback state, iss and scopes", () => {
  it("signs in with n-dx's client ID metadata document where the server supports it and has no registration", async () => {
    const fake = await oauthServer({ metadataDocuments: true, registration: false, issParameter: true });
    const { svc, ndxHome } = service(fake.url);

    const authorizationUrl = new URL(await svc.beginSignIn("docs", REDIRECT, { project: "app", workspace: "feature/x" }));
    expect(authorizationUrl.searchParams.get("client_id")).toBe(CLIENT_METADATA_URL);
    expect(authorizationUrl.searchParams.get("redirect_uri")).toBe(REDIRECT);
    expect(parseSignInState(authorizationUrl.searchParams.get("state"))).toMatchObject({ project: "app", workspace: "feature/x", connection: "docs" });
    expect(fake.hits["/register"]).toBeUndefined();

    const { code, state, iss } = fake.approve(authorizationUrl.href);
    expect(await svc.finishSignIn("docs", code, state, iss)).toEqual({ state: "connected" });
    expect(stored(ndxHome)).toMatchObject({
      kind: "oauth",
      url: fake.url,
      redirectUrl: REDIRECT,
      identity: `metadata-document ${CLIENT_METADATA_URL}`,
      client: { client_id: CLIENT_METADATA_URL },
      tokens: { access_token: expect.stringMatching(/^at-/) },
    });
    expect(text(await svc.callTool("docs", "read_item", { id: "3" }))).toBe("item 3");
  });

  it("refuses an iss that is not the authorization server's, or a missing one where it promises one, and stores nothing", async () => {
    const fake = await oauthServer({ metadataDocuments: true, issParameter: true });
    const { svc, ndxHome } = service(fake.url);

    const wrong = fake.approve(await svc.beginSignIn("docs", REDIRECT));
    await expect(svc.finishSignIn("docs", wrong.code, wrong.state, "https://evil.example")).rejects.toBeInstanceOf(ConnectionSignInError);
    // Spent by that use: the right iss does not reopen it.
    await expect(svc.finishSignIn("docs", wrong.code, wrong.state, wrong.iss)).rejects.toThrow(/unknown, already used or expired/);

    const missing = fake.approve(await svc.beginSignIn("docs", REDIRECT));
    await expect(svc.finishSignIn("docs", missing.code, missing.state)).rejects.toBeInstanceOf(ConnectionSignInError);
    expect(stored(ndxHome)).toBeUndefined();
    expect(fake.grants).toEqual([]);
  });

  it("an iss on a server that does not promise one must still name it", async () => {
    const fake = await oauthServer();
    const { svc, ndxHome } = service(fake.url);
    const first = fake.approve(await svc.beginSignIn("docs", REDIRECT));
    await expect(svc.finishSignIn("docs", first.code, first.state, "https://evil.example")).rejects.toBeInstanceOf(ConnectionSignInError);
    expect(stored(ndxHome)).toBeUndefined();
    const second = fake.approve(await svc.beginSignIn("docs", REDIRECT));
    expect(await svc.finishSignIn("docs", second.code, second.state, fake.issuer)).toEqual({ state: "connected" });
  });

  it("honours an oauth.clientMetadataUrl override, and a change of client identity reads 'sign in again'", async () => {
    const fake = await oauthServer({ metadataDocuments: true, registration: false });
    const own = "https://example.test/n-dx/client.json";
    const signedIn = service(fake.url, { entry: { oauth: { clientMetadataUrl: own } } });
    const authorizationUrl = await signedIn.svc.beginSignIn("docs", REDIRECT);
    expect(new URL(authorizationUrl).searchParams.get("client_id")).toBe(own);
    const { code, state } = fake.approve(authorizationUrl);
    expect(await signedIn.svc.finishSignIn("docs", code, state)).toEqual({ state: "connected" });
    expect(stored(signedIn.ndxHome)!.identity).toBe(`metadata-document ${own}`);
    await signedIn.svc.close();

    // The same store, the override removed: n-dx's own document is another client.
    const sentBefore = fake.mcp.authorizations.length;
    const changed = service(fake.url, { shared: signedIn });
    expect((await changed.svc.listConnections())[0].status).toEqual({ state: "needs-sign-in", reason: CLIENT_CHANGED, signIn: "again" });
    expect(fake.mcp.authorizations.length).toBe(sentBefore);
  });

  it("honours an oauth.clientId override: the pre-registered client, never a registration or a document", async () => {
    const fake = await oauthServer({ metadataDocuments: true, preRegistered: ["pre-registered-1"] });
    const { svc, ndxHome } = service(fake.url, { entry: { oauth: { clientId: "pre-registered-1" } } });
    expect(await signIn(svc, fake)).toEqual({ state: "connected" });
    expect(fake.authorizations[0].searchParams.get("client_id")).toBe("pre-registered-1");
    expect(fake.hits["/register"]).toBeUndefined();
    expect(stored(ndxHome)).toMatchObject({ identity: "client-id pre-registered-1", client: { client_id: "pre-registered-1" } });
  });

  it("a server with dynamic registration only still registers, and the record names n-dx's identity", async () => {
    const fake = await oauthServer();
    const { svc, ndxHome } = service(fake.url);
    expect(await signIn(svc, fake)).toEqual({ state: "connected" });
    expect(fake.hits["/register"]).toBe(1);
    expect(fake.authorizations[0].searchParams.get("client_id")).toMatch(/^client-/);
    expect(stored(ndxHome)!.identity).toBe(`metadata-document ${CLIENT_METADATA_URL}`);
  });

  it("asks for the needed scopes the server lists, records them, and reads 'sign in again' when more are needed", async () => {
    const fake = await oauthServer({ metadataDocuments: true, scopesSupported: ["items:read", "items:write", "other"] });
    let needed = ["items:read", "not-listed"];
    const { svc, ndxHome } = service(fake.url, { scopes: () => needed });
    expect(await signIn(svc, fake)).toEqual({ state: "connected" });
    expect(fake.authorizations[0].searchParams.get("scope")).toBe("items:read");
    expect(stored(ndxHome)!.scopes).toEqual(["items:read", "not-listed"]);

    needed = ["items:read"];
    expect((await svc.listConnections())[0].status).toEqual({ state: "connected" });
    needed = ["items:read", "items:write"];
    svc.reconnect("docs");
    expect((await svc.listConnections())[0].status).toEqual({ state: "needs-sign-in", reason: SCOPES_CHANGED, signIn: "again" });
    expect(await signIn(svc, fake)).toEqual({ state: "connected" });
    expect(fake.authorizations[1].searchParams.get("scope")).toBe("items:read items:write");
  });

  it("a live connection reads 'sign in again' on reload once it needs a scope its sign-in lacks", async () => {
    const fake = await oauthServer({ metadataDocuments: true, scopesSupported: ["items:read", "items:write"] });
    let needed = ["items:read"];
    const { svc } = service(fake.url, { scopes: () => needed });
    expect(await signIn(svc, fake)).toEqual({ state: "connected" });
    expect(text(await svc.callTool("docs", "read_item", { id: "1" }))).toBe("item 1");

    // A sync rule or a write tool turned on in Settings: config the server never sees, so the client was kept.
    needed = ["items:read", "items:write"];
    svc.reload();
    expect(svc.connection("docs")?.status).toEqual({ state: "needs-sign-in", reason: SCOPES_CHANGED, signIn: "again" });
    const sent = fake.mcp.authorizations.length;
    await expect(svc.callTool("docs", "read_item", { id: "2" })).rejects.toBeInstanceOf(ConnectionUnavailableError);
    expect(fake.mcp.authorizations.length).toBe(sent);
  });
});
