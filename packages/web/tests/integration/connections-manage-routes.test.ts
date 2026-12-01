/**
 * Settings > Project > Connections' write routes behind the real request gate
 * and the `web.sidecar` route gate: add an HTTP and a stdio server through the
 * form's routes, Test them, store a token, remove, name a profile, set tracker
 * sync rules. Every write lands in `.n-dx.local.json`, never `.n-dx.json`; a
 * token lands in its per-server entry of a temp-home store and in no
 * response, project file or log.
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setCredential, storedCredential, storedCredentialNames } from "@n-dx/llm-client";
import { connectionCredentialName } from "../../src/server/connections/connection-credentials.js";
import { ConnectionService } from "../../src/server/connections/connection-service.js";
import { handleRequestSecurity, isPublicOnlyRequest, refusePublicOnly } from "../../src/server/request-security.js";
import { enforceRouteFeatureGate } from "../../src/server/route-feature-gates.js";
import { handleConnectionsRoute } from "../../src/server/routes-connections.js";
import type { ServerContext } from "../../src/server/types.js";
import { addCaosTools } from "../fixtures/connections/fake-mcp-tools.mjs";
import { startFakeMcpHttpServer, type FakeMcpHttpServer } from "../helpers/fake-mcp-http-server.js";
import { removeTestDir, startRouteTestServer, type RouteTestServer } from "../helpers/server-route-test-support.js";

const TOKEN = "dashboard-token-0123456789abcdef";
const SECRET = "tok-9f8e7d6c5b4a39281706";
const STDIO_SERVER = resolve(import.meta.dirname, "../fixtures/connections/fake-stdio-mcp-server.mjs");
const auth = { "X-Ndx-Token": TOKEN };
/** The store entry the `vault` connection keeps its token in for the server at `url`. */
const vaultAt = (url: string) => connectionCredentialName("vault", url);

let root: string;
let ndxHome: string;
let server: RouteTestServer;
let fake: FakeMcpHttpServer;
let service: ConnectionService;

const localFile = () => join(root, ".n-dx.local.json");
const readLocal = () => JSON.parse(readFileSync(localFile(), "utf-8")) as Record<string, any>;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "connections-manage-"));
  ndxHome = mkdtempSync(join(tmpdir(), "connections-manage-home-"));
  fake = await startFakeMcpHttpServer({ extraTools: addCaosTools });
  // The tracked config stays exactly as it was: only the feature flag.
  writeFileSync(join(root, ".n-dx.json"), JSON.stringify({ features: { web: { sidecar: true } } }));
  service = new ConnectionService({ projectDir: root, credentials: { ndxHome }, warn: () => {} });
  const ctx: ServerContext = { projectDir: root, svDir: join(root, ".sourcevision"), rexDir: join(root, ".rex"), dev: false };
  server = await startRouteTestServer(async (req, res) => {
    if (handleRequestSecurity(req, res, { token: TOKEN })) return true;
    if (isPublicOnlyRequest(req)) return refusePublicOnly(req, res);
    if (enforceRouteFeatureGate(req, res, ctx)) return true;
    return handleConnectionsRoute(req, res, ctx, { connectionsFor: () => service, credentials: { ndxHome } });
  });
});

afterEach(async () => {
  await service?.close();
  await server?.close();
  await fake.close();
  await removeTestDir(root);
  await removeTestDir(ndxHome);
});

function send(method: string, path: string, body?: unknown, headers: Record<string, string> = auth) {
  return fetch(`${server.baseUrl}${path}`, {
    method,
    headers: { ...headers, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const stdioForm = (id = "local") => ({ id, transport: "stdio", command: process.execPath, args: [STDIO_SERVER], env: { GREETING: "hi" } });
const httpForm = (id = "docs") => ({ id, transport: "http", url: fake.url, label: "Docs" });

describe("adding a connection", () => {
  it("writes an HTTP and a stdio server to .n-dx.local.json only, and answers each connected with its tools", async () => {
    const trackedBefore = readFileSync(join(root, ".n-dx.json"), "utf-8");

    const http = await send("POST", "/api/connections", httpForm());
    expect(http.status).toBe(201);
    expect((await http.json()).connection).toMatchObject({ id: "docs", label: "Docs", transport: "http", auth: "none", state: "connected" });

    const stdio = await send("POST", "/api/connections", stdioForm());
    expect(stdio.status).toBe(201);
    expect((await stdio.json()).connection).toMatchObject({ id: "local", transport: "stdio", state: "connected" });

    expect(readLocal().connections).toEqual({
      docs: { transport: "http", auth: "none", label: "Docs", url: new URL(fake.url).href },
      local: { transport: "stdio", auth: "none", command: process.execPath, args: [STDIO_SERVER], env: { GREETING: "hi" } },
    });
    expect(readFileSync(join(root, ".n-dx.json"), "utf-8")).toBe(trackedBefore);

    // Both are live in the shared service, the one the broker uses.
    expect(service.connectionIds()).toEqual(["docs", "local"]);
    expect((await service.listTools()).map((t) => t.displayName).sort()).toContain("local.read_item");
  });

  it("Test connects and lists each server's tools with class and policy, without saving anything", async () => {
    for (const form of [httpForm(), stdioForm()]) {
      const res = await send("POST", "/api/connections/test", form);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.state).toBe("connected");
      expect(body.tools).toEqual(expect.arrayContaining([
        expect.objectContaining({ tool: "read_item", class: "read", policy: "run", policySource: "default" }),
        expect.objectContaining({ tool: "update_item", class: "write", policy: "ask" }),
      ]));
    }
    expect(existsSync(localFile())).toBe(false);
    expect(service.connectionIds()).toEqual([]);
  });

  it("Test says why a server is unreachable instead of failing", async () => {
    const res = await send("POST", "/api/connections/test", { id: "gone", transport: "stdio", command: "/no/such/binary-xyz" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: "unavailable", tools: [] });
  });

  it("refuses a bad form, a taken id and a reserved id, and writes nothing for them", async () => {
    await send("POST", "/api/connections", httpForm());
    const before = readFileSync(localFile(), "utf-8");
    const refused = async (body: unknown) => (await send("POST", "/api/connections", body)).status;
    expect(await refused(httpForm())).toBe(409);
    expect(await refused({ ...httpForm("sync") })).toBe(400);
    expect(await refused({ ...httpForm("credentials") })).toBe(400);
    expect(await refused({ id: "Bad Id", transport: "http", url: fake.url })).toBe(400);
    expect(await refused({ id: "x", transport: "http", url: "ftp://nope" })).toBe(400);
    expect(await refused({ id: "x", transport: "http", url: "https://user:pw@example.com" })).toBe(400);
    expect(await refused({ id: "x", transport: "stdio" })).toBe(400);
    expect(await refused({ id: "x", transport: "stdio", command: "c", auth: "token" })).toBe(400);
    expect(await refused({ id: "x", transport: "stdio", command: "c", env: { A: 1 } })).toBe(400);
    expect(await refused({ id: "x", transport: "http", url: fake.url, token: SECRET })).toBe(400);
    expect(readFileSync(localFile(), "utf-8")).toBe(before);
  });

  it("refuses to write a local config file the repository commits, or one that does not parse", async () => {
    writeFileSync(localFile(), "{ not json");
    const broken = await send("POST", "/api/connections", httpForm());
    expect(broken.status).toBe(409);
    expect(readFileSync(localFile(), "utf-8")).toBe("{ not json");
  });

  it("needs the per-user token or a session on every route", async () => {
    for (const [method, path] of [
      ["POST", "/api/connections"], ["POST", "/api/connections/test"], ["DELETE", "/api/connections/docs"],
      ["PUT", "/api/connections/docs/token"], ["PUT", "/api/connections/docs/tools/read_item"],
      ["PUT", "/api/connections/docs/profile"], ["GET", "/api/connections/sync"], ["PUT", "/api/connections/sync"],
    ] as const) {
      expect((await send(method, path, method === "GET" ? undefined : {}, {})).status, `${method} ${path}`).toBe(401);
    }
    expect(existsSync(localFile())).toBe(false);
  });
});

describe("a token typed into the form", () => {
  const tokenForm = () => ({ id: "vault", transport: "http", url: fake.url, auth: "token", token: SECRET });

  /** Every file under the project, as one string. */
  function projectText(): string {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? walk(join(dir, entry.name)) : [readFileSync(join(dir, entry.name), "utf-8")]);
    return walk(root).join("\n");
  }

  it("lands in the store under its id and server, and in no response, project file or later listing", async () => {
    const responses: string[] = [];
    const add = await send("POST", "/api/connections", tokenForm());
    responses.push(await add.text());
    expect(add.status).toBe(201);
    expect(JSON.parse(responses[0]).connection).toMatchObject({ id: "vault", auth: "token", tokenStored: true });

    expect(storedCredential(vaultAt(fake.url), { ndxHome })?.value).toBe(SECRET);
    // The server received it as the bearer, from the store.
    expect(fake.authorizations).toContain(`Bearer ${SECRET}`);

    for (const [method, path] of [["GET", "/api/connections"], ["GET", "/api/connections/vault/tools"], ["POST", "/api/connections/vault/test"]] as const) {
      responses.push(await (await send(method, path)).text());
    }
    // Replacing it, and the refusals around it.
    const replaced = await send("PUT", "/api/connections/vault/token", { token: `${SECRET}-2` });
    responses.push(await replaced.text());
    expect(replaced.status).toBe(200);
    expect(storedCredential(vaultAt(fake.url), { ndxHome })?.value).toBe(`${SECRET}-2`);
    responses.push(await (await send("PUT", "/api/connections/vault/token", { token: `a\n${SECRET}` })).text());
    responses.push(await (await send("PUT", "/api/connections/vault/token", { token: 5 })).text());
    responses.push(await (await send("PUT", "/api/connections/vault/token", `{"token": "${SECRET}`)).text());

    for (const text of responses) expect(text).not.toContain(SECRET);
    expect(projectText()).not.toContain(SECRET);
    expect(readLocal().connections.vault).toEqual({ transport: "http", auth: "token", url: expect.any(String) });
  });

  it("is never sent by Test to the URL an unsaved form names", async () => {
    await send("POST", "/api/connections", tokenForm());
    const other = await startFakeMcpHttpServer();
    try {
      // The stored connection's id, another server: Test must not carry its token there.
      for (const auth of ["token", "oauth"]) {
        const res = await send("POST", "/api/connections/test", { id: "vault", transport: "http", url: other.url, auth });
        expect(res.status, auth).toBe(400);
      }
      expect(other.authorizations.filter((header) => header?.includes(SECRET))).toEqual([]);
      expect(other.authorizations).toEqual([]);
    } finally {
      await other.close();
    }
  });

  it("is accepted only for a token connection", async () => {
    await send("POST", "/api/connections", httpForm());
    const res = await send("PUT", "/api/connections/docs/token", { token: SECRET });
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain(SECRET);
    expect(storedCredential(connectionCredentialName("docs", fake.url), { ndxHome })).toBeUndefined();
  });

  it("adds a token connection with no token as 'sign in' until one is stored", async () => {
    const add = await send("POST", "/api/connections", { ...tokenForm(), token: undefined });
    expect((await add.json()).connection).toMatchObject({ state: "needs-sign-in", tokenStored: false });
    const stored = await send("PUT", "/api/connections/vault/token", { token: SECRET });
    expect((await stored.json()).connection).toMatchObject({ state: "connected", tokenStored: true });
  });

  it("is deleted with the connection only when the operator asks", async () => {
    await send("POST", "/api/connections", tokenForm());
    const kept = await send("DELETE", "/api/connections/vault");
    expect(await kept.json()).toEqual({ removed: "vault", credentialDeleted: false });
    expect(storedCredential(vaultAt(fake.url), { ndxHome })?.value).toBe(SECRET);

    await send("POST", "/api/connections", tokenForm());
    const gone = await send("DELETE", "/api/connections/vault?credential=delete");
    expect(await gone.json()).toEqual({ removed: "vault", credentialDeleted: true });
    expect(storedCredential(vaultAt(fake.url), { ndxHome })).toBeUndefined();
    expect(existsSync(localFile()) ? readLocal().connections : undefined).toBeUndefined();
    expect(service.connectionIds()).toEqual([]);
  });

  describe("kept after a remove", () => {
    const readdForm = (url: string) => ({ id: "vault", transport: "http", url, auth: "token" });
    let other: FakeMcpHttpServer;

    beforeEach(async () => {
      other = await startFakeMcpHttpServer();
      await send("POST", "/api/connections", { id: "vault", transport: "http", url: fake.url, auth: "token", token: SECRET });
      await send("DELETE", "/api/connections/vault");
      fake.authorizations.length = 0;
    });
    afterEach(() => other.close());

    it("is not sent to a different server under the same id, and the row names the entry that server needs", async () => {
      const res = await send("POST", "/api/connections", readdForm(other.url));
      expect(res.status).toBe(201);
      const { connection } = await res.json();
      const name = vaultAt(other.url);
      expect(connection).toMatchObject({ id: "vault", state: "needs-sign-in", signIn: "first", tokenStored: false, credentialName: name });
      expect(connection.reason).toContain(name);
      expect(other.authorizations.filter(Boolean)).toEqual([]);
      expect(JSON.stringify(connection)).not.toContain(SECRET);
      // The first server's token stays for it.
      expect(storedCredential(vaultAt(fake.url), { ndxHome })?.value).toBe(SECRET);
    });

    it("still works when the same id returns at the same URL", async () => {
      const res = await send("POST", "/api/connections", readdForm(fake.url));
      expect((await res.json()).connection).toMatchObject({ state: "connected", tokenStored: true });
      expect(fake.authorizations).toContain(`Bearer ${SECRET}`);
    });

    it("sits beside a token typed for the new server, which then connects", async () => {
      await send("POST", "/api/connections", readdForm(other.url));
      const res = await send("PUT", "/api/connections/vault/token", { token: `${SECRET}-new` });
      expect((await res.json()).connection).toMatchObject({ state: "connected" });
      expect(other.authorizations).toContain(`Bearer ${SECRET}-new`);
      expect(storedCredential(vaultAt(fake.url), { ndxHome })?.value).toBe(SECRET);
    });

    it("is dropped for its server alone when the operator deletes it", async () => {
      await send("POST", "/api/connections", readdForm(other.url));
      await send("PUT", "/api/connections/vault/token", { token: `${SECRET}-new` });
      await send("DELETE", "/api/connections/vault?credential=delete");
      expect(storedCredential(vaultAt(other.url), { ndxHome })).toBeUndefined();
      expect(storedCredential(vaultAt(fake.url), { ndxHome })?.value).toBe(SECRET);
    });
  });

  describe("for one id that two projects declare at different servers", () => {
    let other: FakeMcpHttpServer;
    let otherRoot: string;
    let otherService: ConnectionService;
    let otherServer: RouteTestServer;

    beforeEach(async () => {
      other = await startFakeMcpHttpServer();
      otherRoot = mkdtempSync(join(tmpdir(), "connections-manage-other-"));
      writeFileSync(join(otherRoot, ".n-dx.json"), JSON.stringify({ features: { web: { sidecar: true } } }));
      // Another project over the same per-user store.
      otherService = new ConnectionService({ projectDir: otherRoot, credentials: { ndxHome }, warn: () => {} });
      const ctx: ServerContext = { projectDir: otherRoot, svDir: join(otherRoot, ".sourcevision"), rexDir: join(otherRoot, ".rex"), dev: false };
      otherServer = await startRouteTestServer(async (req, res) => {
        if (handleRequestSecurity(req, res, { token: TOKEN })) return true;
        if (enforceRouteFeatureGate(req, res, ctx)) return true;
        return handleConnectionsRoute(req, res, ctx, { connectionsFor: () => otherService, credentials: { ndxHome } });
      });
    });
    afterEach(async () => {
      await otherService.close();
      await otherServer.close();
      await other.close();
      await removeTestDir(otherRoot);
    });

    const sendOther = (method: string, path: string, body?: unknown) => fetch(`${otherServer.baseUrl}${path}`, {
      method,
      headers: { ...auth, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

    it("each project connects with its own credential, and storing one never refuses the other", async () => {
      await send("POST", "/api/connections", tokenForm());
      const added = await sendOther("POST", "/api/connections", { id: "vault", transport: "http", url: other.url, auth: "token", token: `${SECRET}-b` });
      expect((await added.json()).connection).toMatchObject({ state: "connected", tokenStored: true });

      // The first project connects afresh after the second stored its token.
      const first = await send("POST", "/api/connections/vault/test");
      expect((await first.json()).connection).toMatchObject({ state: "connected", tokenStored: true });
      expect(fake.authorizations).toContain(`Bearer ${SECRET}`);
      expect(fake.authorizations).not.toContain(`Bearer ${SECRET}-b`);
      expect(other.authorizations).toContain(`Bearer ${SECRET}-b`);
      expect(other.authorizations).not.toContain(`Bearer ${SECRET}`);
    });
  });

  describe("stored by an older n-dx under the bare connection:<id>", () => {
    let other: FakeMcpHttpServer;

    beforeEach(async () => {
      other = await startFakeMcpHttpServer();
    });
    afterEach(() => other.close());

    it("is bound on first use to the server configured then, and never sent to another after a URL change", async () => {
      setCredential("connection:vault", SECRET, { ndxHome });
      const res = await send("POST", "/api/connections", { id: "vault", transport: "http", url: fake.url, auth: "token" });
      expect((await res.json()).connection).toMatchObject({ state: "connected", tokenStored: true });
      expect(fake.authorizations).toContain(`Bearer ${SECRET}`);
      expect(storedCredential("connection-origin:vault", { ndxHome })?.value).toBe(new URL(fake.url).origin);

      // The project's URL changes: the entry is the first server's.
      await send("DELETE", "/api/connections/vault");
      const moved = await send("POST", "/api/connections", { id: "vault", transport: "http", url: other.url, auth: "token" });
      expect((await moved.json()).connection).toMatchObject({ state: "needs-sign-in", tokenStored: false });
      expect(other.authorizations.filter(Boolean)).toEqual([]);
    });

    it("is replaced, not kept beside, when a token is stored for its server", async () => {
      setCredential("connection:vault", SECRET, { ndxHome });
      await send("POST", "/api/connections", { id: "vault", transport: "http", url: fake.url, auth: "token" });
      await send("PUT", "/api/connections/vault/token", { token: `${SECRET}-2` });
      expect(storedCredential("connection:vault", { ndxHome })).toBeUndefined();
      expect(storedCredential("connection-origin:vault", { ndxHome })).toBeUndefined();
      expect(storedCredential(vaultAt(fake.url), { ndxHome })?.value).toBe(`${SECRET}-2`);
    });

    it("bound to another server is left for that server, even by a delete", async () => {
      setCredential("connection:vault", SECRET, { ndxHome });
      setCredential("connection-origin:vault", new URL(other.url).origin, { ndxHome });
      const res = await send("POST", "/api/connections", { id: "vault", transport: "http", url: fake.url, auth: "token" });
      expect((await res.json()).connection).toMatchObject({ state: "needs-sign-in", tokenStored: false });
      expect(fake.authorizations.filter(Boolean)).toEqual([]);
      await send("DELETE", "/api/connections/vault?credential=delete");
      expect(storedCredential("connection:vault", { ndxHome })?.value).toBe(SECRET);
    });

    // Review of PR #1129: an unbound entry was dropped by any server's store or delete.
    it("unbound, is left for the project that reads it first when another server's token is stored or deleted", async () => {
      setCredential("connection:vault", `${SECRET}-legacy`, { ndxHome });
      const added = await send("POST", "/api/connections", tokenForm());
      expect((await added.json()).connection).toMatchObject({ state: "connected", tokenStored: true });
      expect(storedCredential("connection:vault", { ndxHome })?.value).toBe(`${SECRET}-legacy`);
      await send("DELETE", "/api/connections/vault?credential=delete");
      expect(storedCredential(vaultAt(fake.url), { ndxHome })).toBeUndefined();
      expect(storedCredential("connection:vault", { ndxHome })?.value).toBe(`${SECRET}-legacy`);
      expect(storedCredential("connection-origin:vault", { ndxHome })).toBeUndefined();

      // The project whose token it is binds it on first use, as before.
      const theirs = await send("POST", "/api/connections", { id: "vault", transport: "http", url: other.url, auth: "token" });
      expect((await theirs.json()).connection).toMatchObject({ state: "connected", tokenStored: true });
      expect(other.authorizations).toContain(`Bearer ${SECRET}-legacy`);
    });
  });
});

describe("removing a connection", () => {
  it("drops its declaration and its place in the service, and keeps the others", async () => {
    await send("POST", "/api/connections", httpForm());
    await send("POST", "/api/connections", stdioForm());
    const res = await send("DELETE", "/api/connections/docs");
    expect(res.status).toBe(200);
    expect(Object.keys(readLocal().connections)).toEqual(["local"]);
    expect(service.connectionIds()).toEqual(["local"]);
    expect((await send("DELETE", "/api/connections/docs")).status).toBe(404);
  });
});

describe("a server profile", () => {
  it("is named through the picker, and the answer carries its validation against the server's tools", async () => {
    await send("POST", "/api/connections", httpForm());
    expect((await (await send("GET", "/api/connections/profiles")).json()).profiles).toContain("caos");

    const ok = await send("PUT", "/api/connections/docs/profile", { profile: "caos" });
    expect(ok.status).toBe(200);
    expect((await ok.json()).connection.profile).toMatchObject({ name: "caos", state: "ok" });
    expect(readLocal().connections.docs.profile).toBe("caos");

    // A server whose tools the profile does not fit reads invalid, with the problem.
    const other = await startFakeMcpHttpServer();
    try {
      await send("POST", "/api/connections", { id: "plain", transport: "http", url: other.url });
      const bad = await send("PUT", "/api/connections/plain/profile", { profile: "caos" });
      const profile = (await bad.json()).connection.profile;
      expect(profile).toMatchObject({ name: "caos", state: "invalid" });
      expect(profile.problem).toEqual(expect.any(String));
    } finally {
      await other.close();
    }

    const cleared = await send("PUT", "/api/connections/docs/profile", { profile: null });
    expect((await cleared.json()).connection.profile).toBeUndefined();
    expect(readLocal().connections.docs).not.toHaveProperty("profile");
  });

  it("refuses an unknown profile and writes nothing", async () => {
    await send("POST", "/api/connections", httpForm());
    const before = readFileSync(localFile(), "utf-8");
    expect((await send("PUT", "/api/connections/docs/profile", { profile: "no-such-profile" })).status).toBe(400);
    expect((await send("PUT", "/api/connections/docs/profile", { profile: 3 })).status).toBe(400);
    expect(readFileSync(localFile(), "utf-8")).toBe(before);
  });
});

describe("tracker sync rules", () => {
  it("read all off with no block, and write trackerSync.rules to the local file, naming the connection the first time", async () => {
    await send("POST", "/api/connections", httpForm());
    const initial = await (await send("GET", "/api/connections/sync")).json();
    expect(initial.connection).toBeNull();
    expect(Object.values(initial.rules)).toEqual(Array(initial.events.length).fill("off"));
    expect(initial.connections).toEqual(["docs"]);

    // No connection named anywhere: refused, nothing written.
    expect((await send("PUT", "/api/connections/sync", { rules: { "pr-opened": "dry-run" } })).status).toBe(400);
    expect(readLocal().trackerSync).toBeUndefined();

    const set = await send("PUT", "/api/connections/sync", { connection: "docs", rules: { "pr-opened": "dry-run", "change-captured": "on" } });
    expect(set.status).toBe(200);
    expect((await set.json()).rules).toMatchObject({ "pr-opened": "dry-run", "change-captured": "on", "run-started": "off" });
    expect(readLocal().trackerSync).toEqual({ connection: "docs", rules: { "pr-opened": "dry-run", "change-captured": "on" } });

    // Later writes change only the events they name and keep the rest of the block.
    writeFileSync(localFile(), JSON.stringify({ ...readLocal(), trackerSync: { ...readLocal().trackerSync, featureMap: { r1: "f1" } } }));
    await send("PUT", "/api/connections/sync", { rules: { "pr-opened": "off" } });
    expect(readLocal().trackerSync).toEqual({
      connection: "docs",
      featureMap: { r1: "f1" },
      rules: { "pr-opened": "off", "change-captured": "on" },
    });
    expect(JSON.parse(readFileSync(join(root, ".n-dx.json"), "utf-8"))).toEqual({ features: { web: { sidecar: true } } });
  });

  it("refuse an unknown event, an unknown mode and an undeclared connection", async () => {
    await send("POST", "/api/connections", httpForm());
    const put = (body: unknown) => send("PUT", "/api/connections/sync", body).then((r) => r.status);
    expect(await put({ connection: "docs", rules: { "pr-closed": "on" } })).toBe(400);
    expect(await put({ connection: "docs", rules: { "pr-opened": "always" } })).toBe(400);
    expect(await put({ connection: "ghost", rules: { "pr-opened": "on" } })).toBe(400);
    expect(await put({ connection: "docs" })).toBe(400);
    expect(readLocal().trackerSync).toBeUndefined();
  });
});

// Review of PR #1129 (comment 4745966883): a credential left for an old
// origin could not be removed without hand-editing the store.
describe("stored credentials no connection uses", () => {
  const OLD = "https://old.example";
  const OTHER_PROJECT = "https://other-project.example";
  /** A host the store's name pattern cannot spell, so its entry is named by a hash. */
  const HASHED = "https://under_score.example";
  let otherRoot: string;

  const names = () => storedCredentialNames({ ndxHome });
  const list = async () => {
    const res = await send("GET", "/api/connections/credentials");
    expect(res.status).toBe(200);
    return (await res.json()).credentials as Array<{ name: string; id: string; origin?: string; legacy: boolean }>;
  };

  beforeEach(async () => {
    // In use here: vault's token for the server it names now.
    await send("POST", "/api/connections", { id: "vault", transport: "http", url: fake.url, auth: "token", token: SECRET });
    // Left behind: vault's token for its old server, its OAuth record at a hashed host,
    // a legacy entry bound to the old server, and a legacy entry no connection declares.
    setCredential(vaultAt(OLD), `${SECRET}-old`, { ndxHome });
    setCredential(vaultAt(HASHED), JSON.stringify({ url: `${HASHED}/mcp`, tokens: { access_token: `${SECRET}-oauth` } }), { ndxHome });
    setCredential("connection:vault", `${SECRET}-legacy`, { ndxHome });
    setCredential("connection-origin:vault", OLD, { ndxHome });
    setCredential("connection:gone", `${SECRET}-gone`, { ndxHome });
    // Not a connection credential.
    setCredential("typesafe", `${SECRET}-ts`, { ndxHome });
    // In use by another project the hub registers: vault at its own server.
    otherRoot = mkdtempSync(join(tmpdir(), "connections-manage-registered-"));
    writeFileSync(join(otherRoot, ".n-dx.local.json"), JSON.stringify({ connections: { vault: { transport: "http", auth: "token", url: OTHER_PROJECT } } }));
    writeFileSync(join(ndxHome, "hub.json"), JSON.stringify({
      version: 1,
      projects: { other: { id: "other", name: "other", repoRoot: otherRoot, worktrees: [otherRoot], port: null, pid: null, lastSeen: null } },
    }));
    setCredential(vaultAt(OTHER_PROJECT), `${SECRET}-theirs`, { ndxHome });
  });
  afterEach(() => removeTestDir(otherRoot));

  it("lists each by name, id and origin, never a value, and leaves out the ones any registered project uses", async () => {
    const res = await send("GET", "/api/connections/credentials");
    const text = await res.text();
    expect(text).not.toContain(SECRET);
    expect(JSON.parse(text).credentials).toEqual([
      { name: "connection:gone", id: "gone", legacy: true },
      { name: "connection:vault", id: "vault", origin: OLD, legacy: true },
      { name: vaultAt(OLD), id: "vault", origin: OLD, legacy: false },
      { name: vaultAt(HASHED), id: "vault", origin: HASHED, legacy: false },
    ].sort((a, b) => (a.name < b.name ? -1 : 1)));
  });

  it("deletes one by name, and refuses one in use here or by another project, another kind of credential, or none at all", async () => {
    const deleted = await send("DELETE", `/api/connections/credentials/${encodeURIComponent(vaultAt(OLD))}`);
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ deleted: [vaultAt(OLD)] });
    expect(names()).not.toContain(vaultAt(OLD));

    const before = names();
    const status = async (name: string) => (await send("DELETE", `/api/connections/credentials/${encodeURIComponent(name)}`)).status;
    expect(await status(vaultAt(fake.url))).toBe(409);
    expect(await status(vaultAt(OTHER_PROJECT))).toBe(409);
    expect(await status("connection:nothing-here")).toBe(409);
    expect(await status("typesafe")).toBe(400);
    expect(await status("connection-origin:vault")).toBe(400);
    expect(names()).toEqual(before);
    expect(storedCredential(vaultAt(fake.url), { ndxHome })?.value).toBe(SECRET);
  });

  it("deletes a legacy entry with the origin it was bound to", async () => {
    const res = await send("DELETE", `/api/connections/credentials/${encodeURIComponent("connection:vault")}`);
    expect(res.status).toBe(200);
    expect(names()).not.toContain("connection:vault");
    expect(names()).not.toContain("connection-origin:vault");
  });

  it("deletes every one listed at once, and refuses the whole request when any name is not one", async () => {
    const listed = (await list()).map((entry) => entry.name);
    const refused = await send("POST", "/api/connections/credentials/delete-unused", { names: [...listed, vaultAt(fake.url)] });
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain(vaultAt(fake.url));
    expect(names()).toEqual(expect.arrayContaining(listed));

    const res = await send("POST", "/api/connections/credentials/delete-unused", { names: listed });
    expect(res.status).toBe(200);
    expect((await res.json()).deleted.sort()).toEqual([...listed].sort());
    expect(await list()).toEqual([]);
    expect(names()).toEqual([vaultAt(fake.url), vaultAt(OTHER_PROJECT), "typesafe"].sort());

    for (const body of [{}, { names: [] }, { names: [5] }, { names: "connection:gone" }]) {
      expect((await send("POST", "/api/connections/credentials/delete-unused", body)).status).toBe(400);
    }
  });

  it("needs the per-user token or a session", async () => {
    expect((await send("GET", "/api/connections/credentials", undefined, {})).status).toBe(401);
    expect((await send("POST", "/api/connections/credentials/delete-unused", { names: ["connection:gone"] }, {})).status).toBe(401);
    expect(names()).toContain("connection:gone");
  });
});
