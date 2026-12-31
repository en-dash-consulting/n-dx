/**
 * Hub-mode helpers in packages/core/web.js: the pure pieces (porcelain parse,
 * slug, id derivation) and resolveRepo against a real repository with a
 * linked worktree — the case the hub exists for.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { platform, tmpdir } from "node:os";
import {
  browserOpenCommand,
  deriveProjectId,
  ensureAuthTokenFile,
  hubAuthMismatchMessage,
  hubAuthProbe,
  hubAuthState,
  hubDashboardUrl,
  judgeHubIdentity,
  LANDING_REDIRECT_FILENAME,
  landingRedirectHtml,
  loadAuthEnabled,
  loadHubPort,
  parseMainWorktree,
  parseProcNetTcp,
  parseSsListeners,
  queryPortListeners,
  readHubRegistry,
  resolveAuthEnabled,
  resolveRepo,
  slugifyProjectId,
  writeLandingRedirect,
} from "../../packages/core/web.js";
import { removeTempDirSync } from "../temp-dir.mjs";

/** TESTING.md, Family 2: every absolute time budget is scaled through this. */
const BUDGET_MULTIPLIER = Number(process.env["NDX_TEST_TIME_MULTIPLIER"] ?? 20);

function git(cwd, ...args) {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

describe("parseMainWorktree", () => {
  it("returns the first worktree entry — git lists the main one first", () => {
    const out = "worktree /repos/main\nHEAD abc\nbranch refs/heads/main\n\nworktree /repos/side\nHEAD def\ndetached\n";
    expect(parseMainWorktree(out)).toBe("/repos/main");
    expect(parseMainWorktree("")).toBeNull();
    expect(parseMainWorktree("HEAD abc\n")).toBeNull();
  });
});

describe("slugifyProjectId", () => {
  it("lowercases, replaces unsafe runs with one dash, trims edges, never empty", () => {
    expect(slugifyProjectId("My App")).toBe("my-app");
    expect(slugifyProjectId("  @scope/pkg!!name  ")).toBe("scope-pkg-name");
    expect(slugifyProjectId("v1.2.3_rc")).toBe("v1.2.3_rc");
    expect(slugifyProjectId("---")).toBe("project");
    expect(slugifyProjectId(undefined)).toBe("project");
  });

  // The trailing trim is pinned to the start of a `-.` run, so an interior run
  // (which `-{2,}` does not collapse) is scanned once instead of from every
  // position, and the slug is unchanged. A hang guardrail on a complexity
  // claim the regex engine gives no counter for, so an absolute budget scaled
  // per TESTING.md Family 2. Measured at this length: 25,333 ms with
  // `[-.]+$`, 0.7 ms with the lookbehind, against 250 ms × 20 = 5 s by default.
  it("keeps an interior -. run and trims the edges within the scaled linear budget", () => {
    expect(slugifyProjectId("-.-.app-.-.")).toBe("app");
    const interior = `a${"-.".repeat(100_000)}b`;
    const start = performance.now();
    expect(slugifyProjectId(interior)).toBe(interior);
    expect(performance.now() - start).toBeLessThan(250 * BUDGET_MULTIPLIER);
  });
});

describe("deriveProjectId", () => {
  const registry = { app: { id: "app", repoRoot: "/repos/other-app" } };

  it("uses the bare slug when the registry is empty or holds the same repository", () => {
    expect(deriveProjectId("App", { repoRoot: "/repos/app", remoteUrl: null, registryProjects: {} })).toBe("app");
    expect(deriveProjectId("App", { repoRoot: "/repos/other-app", remoteUrl: null, registryProjects: registry })).toBe("app");
  });

  it("appends a 6-hex hash only when the slug is taken by a different repository", () => {
    const id = deriveProjectId("App", { repoRoot: "/repos/app", remoteUrl: "git@host:org/app.git", registryProjects: registry });
    expect(id).toMatch(/^app-[0-9a-f]{6}$/);
    // Deterministic — the same remote yields the same id next time.
    expect(deriveProjectId("App", { repoRoot: "/repos/app", remoteUrl: "git@host:org/app.git", registryProjects: registry })).toBe(id);
    // Without a remote the path stands in.
    expect(deriveProjectId("App", { repoRoot: "/repos/app", remoteUrl: null, registryProjects: registry })).toMatch(/^app-[0-9a-f]{6}$/);
  });

  it("hashes a repository named x, which the hub refuses as an id because /x/ mounts extension sidecars", () => {
    expect(deriveProjectId("X", { repoRoot: "/repos/x", remoteUrl: null, registryProjects: {} })).toMatch(/^x-[0-9a-f]{6}$/);
  });
});

describe("hub home files", () => {
  let home;
  beforeAll(() => { home = mkdtempSync(join(tmpdir(), "ndx-hub-home-unit-")); });
  afterAll(() => { removeTempDirSync(home); });

  it("loadHubPort defaults to 3117 and honours config.json hub.port", async () => {
    expect(await loadHubPort(home)).toBe(3117);
    writeFileSync(join(home, "config.json"), JSON.stringify({ hub: { port: 4242 } }));
    expect(await loadHubPort(home)).toBe(4242);
    writeFileSync(join(home, "config.json"), "{ nope");
    expect(await loadHubPort(home)).toBe(3117);
  });

  it("readHubRegistry is empty when absent and returns the projects map otherwise", async () => {
    expect(await readHubRegistry(home)).toEqual({});
    writeFileSync(join(home, "hub.json"), JSON.stringify({ version: 1, projects: { a: { id: "a", repoRoot: "/r" } } }));
    expect(await readHubRegistry(home)).toEqual({ a: { id: "a", repoRoot: "/r" } });
  });
});

describe("resolveRepo", () => {
  let tmpRoot;
  let repo;
  let linked;
  let plain;

  beforeAll(() => {
    tmpRoot = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-resolve-repo-")));
    repo = join(tmpRoot, "main");
    mkdirSync(repo);
    git(repo, "init", "--quiet", "--initial-branch=main");
    git(repo, "commit", "--allow-empty", "--quiet", "-m", "root");
    git(repo, "remote", "add", "origin", "git@example.test:org/main.git");
    linked = join(tmpRoot, "linked");
    git(repo, "worktree", "add", "--quiet", "-b", "side", linked);
    plain = join(tmpRoot, "plain");
    mkdirSync(plain);
  });

  afterAll(() => { removeTempDirSync(tmpRoot); });

  it("from the main checkout: repoRoot and worktree coincide", () => {
    expect(resolveRepo(repo)).toEqual({
      repoRoot: repo, worktree: repo, branch: "main", remoteUrl: "git@example.test:org/main.git", isRepo: true,
    });
  });

  it("from a linked worktree: repoRoot is the main checkout, worktree is the linked one", () => {
    const nested = join(linked, "a", "b");
    mkdirSync(nested, { recursive: true });
    for (const dir of [linked, nested]) {
      const resolved = resolveRepo(dir);
      expect(resolved.repoRoot).toBe(repo);
      expect(resolved.worktree).toBe(linked);
      expect(resolved.branch).toBe("side");
    }
  });

  it("outside a repository: the directory stands for itself", () => {
    expect(resolveRepo(plain)).toEqual({ repoRoot: plain, worktree: plain, branch: null, remoteUrl: null, isRepo: false });
  });
});


describe("hubAuthState", () => {
  /** A probe stub: `/api/hub/health` answers one way anonymously, another with the token. */
  const probe = (anonymous, credentialed) => (_port, _method, _path, _body, _timeout, opts = {}) =>
    Promise.resolve(opts.sendToken === true ? credentialed : anonymous);
  /** The listener has been identified as this user's hub. */
  const own = async () => ({ ok: true, pid: 4242 });
  const stranger = async () => ({ ok: false, reason: "port held by another process (PID 99)" });

  const ok = { status: 200, body: { ok: true } };
  const unauthorized = { status: 401, body: { error: "Unauthorized" } };
  const unreachable = { status: 0, body: null };

  it("never sends the token to a 401 listener that is not this user's hub", async () => {
    // The credentialed probe is the one that carries the token; it must not be
    // made at all when the listener cannot be identified as the hub.
    const calls = [];
    const spy = (_port, _method, _path, _body, _timeout, opts = {}) => {
      calls.push(opts.sendToken === true);
      return Promise.resolve(unauthorized);
    };
    expect(await hubAuthState(3117, spy, stranger)).toBe("foreign");
    expect(calls).toEqual([false]);
  });

  it("calls a hub that answers an anonymous probe open", async () => {
    // It served health to a caller with no credential at all; every project it
    // takes on is served the same way.
    expect(await hubAuthState(3117, probe(ok, ok), stranger)).toBe("open");
  });

  it("calls a hub that refuses the anonymous probe but accepts ours a token hub", async () => {
    expect(await hubAuthState(3117, probe(unauthorized, ok), own)).toBe("token");
  });

  it("reports a mismatch when the hub wants a token but not the one we hold", async () => {
    // A hub started from another token file, or one rotated since. Reusing it
    // would fail at registration with a bare 401 and no explanation.
    expect(await hubAuthState(3117, probe(unauthorized, unauthorized), own)).toBe("mismatch");
  });

  it("reports absent when nothing answers", async () => {
    expect(await hubAuthState(3117, probe(unreachable, unreachable), own)).toBe("absent");
    // A 200 that is not the health payload is not a hub either.
    expect(await hubAuthState(3117, probe({ status: 200, body: null }, ok), own)).toBe("absent");
  });

  it("reports the pid of the hub it judged, so a replacement stops only that hub", async () => {
    const health = (pid) => ({ status: 200, body: { ok: true, pid } });
    expect(await hubAuthProbe(3117, probe(health(11), ok), own)).toEqual({ state: "open", pid: 11 });
    expect(await hubAuthProbe(3117, probe(unauthorized, health(12)), own)).toEqual({ state: "token", pid: 12 });
    // Holding another token, its health cannot be read: the pid identified as this user's hub.
    expect(await hubAuthProbe(3117, probe(unauthorized, unauthorized), own)).toEqual({ state: "mismatch", pid: 4242 });
    expect(await hubAuthProbe(3117, probe(ok, ok), own)).toEqual({ state: "open", pid: null });
  });
});

describe("judgeHubIdentity", () => {
  const base = { recordedPid: 4242, ownership: "ours", listeners: [4242], uid: 501, ownUid: 501 };

  it("accepts the recorded hub when it is this user's, alive, and the sole listener", () => {
    expect(judgeHubIdentity(base)).toEqual({ ok: true, pid: 4242 });
  });

  it("refuses when no hub is recorded, the recorded one is gone, or it belongs to another user", () => {
    expect(judgeHubIdentity({ ...base, recordedPid: null }).ok).toBe(false);
    expect(judgeHubIdentity({ ...base, ownership: "gone" }).ok).toBe(false);
    expect(judgeHubIdentity({ ...base, ownership: "foreign" })).toMatchObject({ ok: false, reason: expect.stringContaining("another user") });
  });

  it("refuses when the port is held by another process, or shared", () => {
    expect(judgeHubIdentity({ ...base, listeners: [99] })).toMatchObject({ ok: false, reason: expect.stringContaining("another process") });
    expect(judgeHubIdentity({ ...base, listeners: [4242, 99] }).ok).toBe(false);
    expect(judgeHubIdentity({ ...base, listeners: [] }).ok).toBe(false);
  });

  it("refuses when ps reports another owner, and does without ps when it cannot answer", () => {
    expect(judgeHubIdentity({ ...base, uid: 0 }).ok).toBe(false);
    // No `ps` (Windows, a sandbox): the null signal's verdict stands on its own.
    expect(judgeHubIdentity({ ...base, uid: null })).toEqual({ ok: true, pid: 4242 });
    expect(judgeHubIdentity({ ...base, uid: null, ownUid: null })).toEqual({ ok: true, pid: 4242 });
  });

  it("names the missing query tool, and refuses a listener it cannot attribute", () => {
    expect(judgeHubIdentity({ ...base, listeners: [], missing: ["lsof", "ss"] }))
      .toMatchObject({ ok: false, reason: expect.stringContaining("lsof, ss not installed") });
    expect(judgeHubIdentity({ ...base, unattributed: true }))
      .toMatchObject({ ok: false, reason: expect.stringContaining("cannot identify") });
  });
});

describe("listener query fallbacks (Linux without lsof)", () => {
  const SS = [
    "State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process",
    'LISTEN 0      511        127.0.0.1:3117      0.0.0.0:*    users:(("node",pid=4242,fd=21))',
    "LISTEN 0      128        127.0.0.1:3118      0.0.0.0:*",
    'LISTEN 0      128             [::1]:3117         [::]:*    users:(("node",pid=4243,fd=5))',
    "",
  ].join("\n");

  it("reads listener pids from ss, and flags a socket whose owner it cannot see", () => {
    expect(parseSsListeners(SS, 3117)).toEqual({ pids: [4242, 4243], unattributed: false });
    expect(parseSsListeners(SS, 3118)).toEqual({ pids: [], unattributed: true });
    expect(parseSsListeners(SS, 9999)).toEqual({ pids: [], unattributed: false });
  });

  it("reads listening inodes for the port from /proc/net/tcp", () => {
    const table = [
      "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
      "   0: 0100007F:0C2D 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 55501 1 0",
      "   1: 0100007F:0C2D 0100007F:D431 01 00000000:00000000 00:00000000 00000000  1000        0 55502 1 0",
      "   2: 0100007F:0C2E 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1001        0 55503 1 0",
    ].join("\n");
    // 0x0C2D is 3117; the ESTABLISHED (01) row is a client, not a listener.
    expect(parseProcNetTcp(table, 3117)).toEqual(["55501"]);
    expect(parseProcNetTcp(table, 3118)).toEqual(["55503"]);
  });

  it("falls back from a missing lsof to ss on Linux, and reports what was missing", () => {
    const run = (cmd) => {
      if (cmd === "lsof") throw Object.assign(new Error("spawn lsof ENOENT"), { code: "ENOENT" });
      if (cmd === "ss") return SS;
      throw new Error(`unexpected ${cmd}`);
    };
    expect(queryPortListeners(3117, { platform: "linux", run, procRoot: "/nonexistent" }))
      .toEqual({ pids: [4242, 4243], unattributed: false, missing: ["lsof"] });
  });

  it("falls back to /proc when neither lsof nor ss is installed", () => {
    const proc = mkdtempSync(join(tmpdir(), "ndx-proc-"));
    try {
      mkdirSync(join(proc, "net"));
      writeFileSync(join(proc, "net", "tcp"), [
        "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
        "   0: 0100007F:0C2D 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 55501 1 0",
      ].join("\n"));
      const run = (cmd) => { throw Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: "ENOENT" }); };
      // The socket is there but no fd this user can read names it.
      expect(queryPortListeners(3117, { platform: "linux", run, procRoot: proc }))
        .toEqual({ pids: [], unattributed: true, missing: ["lsof", "ss"] });
    } finally {
      removeTempDirSync(proc);
    }
  });

  it("stays with lsof alone on macOS", () => {
    const calls = [];
    const run = (cmd) => { calls.push(cmd); return ""; };
    expect(queryPortListeners(3117, { platform: "darwin", run }).pids).toEqual([]);
    expect(calls).toEqual(["lsof"]);
  });
});

describe("resolveAuthEnabled", () => {
  const files = { sharedFile: "/p/.n-dx.json", localFile: "/p/.n-dx.local.json", userFile: "/home/.ndx/config.json" };

  it("is on by default", () => {
    expect(resolveAuthEnabled({ ...files, noAuthFlag: false })).toEqual({ enabled: true, warning: null });
  });

  it("is turned off by --no-auth, the machine-local file, or the user config", () => {
    expect(resolveAuthEnabled({ ...files, noAuthFlag: true }).enabled).toBe(false);
    expect(resolveAuthEnabled({ ...files, noAuthFlag: false, local: false }).enabled).toBe(false);
    expect(resolveAuthEnabled({ ...files, noAuthFlag: false, user: false }).enabled).toBe(false);
  });

  it("ignores web.auth=false in the shared config file and names it in the warning", () => {
    const result = resolveAuthEnabled({ ...files, noAuthFlag: false, shared: false });
    expect(result.enabled).toBe(true);
    expect(result.warning).toContain("/p/.n-dx.json");
    expect(result.warning).toContain("/p/.n-dx.local.json");
  });

  it("ignores web.auth=false in a machine-local file the repository commits", () => {
    const result = resolveAuthEnabled({ ...files, noAuthFlag: false, local: false, localTracked: true });
    expect(result.enabled).toBe(true);
    expect(result.warning).toContain("/p/.n-dx.local.json");
    expect(result.warning).toContain("/home/.ndx/config.json");
    // The user's own config and the flag still turn it off.
    expect(resolveAuthEnabled({ ...files, noAuthFlag: false, local: false, localTracked: true, user: false }).enabled).toBe(false);
    expect(resolveAuthEnabled({ ...files, noAuthFlag: true, local: false, localTracked: true }).enabled).toBe(false);
  });
});

describe("hubAuthMismatchMessage", () => {
  const deferred = "The n-dx hub on port 3117 needs replacing: … pass --replace-hub.";

  it("refuses to join an open hub while its replacement is deferred, naming the exposure and the way to join it as it is", () => {
    const msg = hubAuthMismatchMessage("open", "token", 3117, "/home/u/.ndx/auth.token", deferred);
    expect(msg.startsWith(deferred)).toBe(true);
    expect(msg).toContain("without authentication");
    expect(msg).toContain("not registered");
    expect(msg).toContain("--no-auth");
    expect(msg).not.toContain("ndx hub stop");
  });

  it("explains the other direction without implying an exposure", () => {
    const msg = hubAuthMismatchMessage("token", "open", 3117, null, deferred);
    expect(msg).toContain("served with the per-user token");
    expect(msg).not.toContain("would serve it unauthenticated");
    expect(msg).not.toContain("ndx hub stop");
  });

  it("names the token file when the hub holds a different one", () => {
    const msg = hubAuthMismatchMessage("mismatch", "token", 3117, "/home/u/.ndx/auth.token", deferred);
    expect(msg).toContain("/home/u/.ndx/auth.token");
    expect(msg).not.toContain("ndx hub stop");
  });

  it("never touches a port held by something that is not this user's hub", () => {
    const msg = hubAuthMismatchMessage("foreign", "token", 3117, null);
    expect(msg).toContain("not this user's n-dx hub");
    expect(msg).toContain("nothing was sent");
  });
});

describe("hubDashboardUrl", () => {
  it("carries the landing nonce so --open and the printed URL cannot diverge", () => {
    expect(hubDashboardUrl(3117, "my app", "non/ce")).toBe(
      "http://127.0.0.1:3117/p/my%20app/?ndx_nonce=non%2Fce",
    );
  });

  it("is the plain URL when there is no nonce", () => {
    expect(hubDashboardUrl(3117, "alpha", null)).toBe("http://127.0.0.1:3117/p/alpha/");
  });
});

describe("writeLandingRedirect", () => {
  const url = "http://127.0.0.1:3117/p/my%20app/?ndx_nonce=a\"b<c>&d";

  it("writes an owner-only page in the ndx home that moves on to the URL", () => {
    const home = mkdtempSync(join(tmpdir(), "ndx-landing-"));
    try {
      const page = writeLandingRedirect(url, home);
      expect(page).toBe(join(home, LANDING_REDIRECT_FILENAME));
      const html = readFileSync(page, "utf-8");
      // Escaped for the attribute and for the script string: no markup breaks out.
      expect(html).toContain('content="0;url=http://127.0.0.1:3117/p/my%20app/?ndx_nonce=a&quot;b&lt;c&gt;&amp;d"');
      expect(html).toContain("location.replace(");
      expect(html).not.toContain("<c>");
      if (platform() !== "win32") expect(statSync(page).mode & 0o777).toBe(0o600);
      // A second --open replaces the page rather than leaving a pile of them.
      writeLandingRedirect("http://127.0.0.1:3117/p/other/?ndx_nonce=x", home);
      expect(readFileSync(page, "utf-8")).toContain("/p/other/");
    } finally {
      removeTempDirSync(home);
    }
  });

  it.each([
    "</script><script>alert(1)</script>",
    "</SCRIPT><SCRIPT>alert(1)</SCRIPT>",
  ])("puts no part of the URL in the script unescaped: %s", (payload) => {
    const html = landingRedirectHtml(`http://127.0.0.1:1/?ndx_nonce=${payload}`).toLowerCase();
    const count = (text) => html.split(text).length - 1;
    expect(count("<script")).toBe(1);
    expect(count("</script")).toBe(1);
  });
});

describe("browserOpenCommand", () => {
  const url = "http://127.0.0.1:3117/p/my%20app/?ndx_nonce=a%PATH%b%2F";

  it("opens on win32 through rundll32, with no cmd.exe, shell or verbatim arguments", () => {
    const { command, args, options } = browserOpenCommand(url, "win32");
    expect(command).toBe("rundll32.exe");
    expect(args).toEqual(["url.dll,FileProtocolHandler", url]);
    expect(options.windowsVerbatimArguments).toBeUndefined();
    expect(options.shell).toBeUndefined();
  });

  it("uses open on darwin with the URL as the only argument", () => {
    expect(browserOpenCommand(url, "darwin")).toMatchObject({ command: "open", args: [url] });
  });

  it("uses xdg-open elsewhere with the URL as the only argument", () => {
    expect(browserOpenCommand(url, "linux")).toMatchObject({ command: "xdg-open", args: [url] });
  });

  it("passes a hub dashboard URL with percent escapes through byte-for-byte", () => {
    const dashboard = hubDashboardUrl(3117, "my app", "t%PATH%k/en");
    for (const p of ["win32", "darwin", "linux"]) {
      expect(browserOpenCommand(dashboard, p).args.at(-1)).toBe(dashboard);
    }
  });
});

describe("ensureAuthTokenFile", () => {
  let home;
  beforeAll(() => { home = mkdtempSync(join(tmpdir(), "ndx-token-")); });
  afterAll(() => { removeTempDirSync(home); });

  it("creates the token once and never rotates it", () => {
    const path = join(home, "create.token");
    const first = ensureAuthTokenFile(path);
    expect(first).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(ensureAuthTokenFile(path)).toBe(first);
  });

  it.skipIf(platform() === "win32")("repairs the mode of a token that is readable by others", () => {
    // The exposure the token exists to prevent, left behind by an older n-dx,
    // an editor, or a restored backup. Creating the file 0600 does nothing for
    // one that already exists, so it stayed 0644 for good.
    const path = join(home, "loose.token");
    writeFileSync(path, "pre-existing-token\n");
    chmodSync(path, 0o644);

    expect(ensureAuthTokenFile(path)).toBe("pre-existing-token");
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });
});

describe("loadAuthEnabled", () => {
  it("ignores web.auth=false in a tracked .n-dx.json, warns naming it, and honours the local file", async () => {
    const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { vi } = await import("vitest");
    const dir = mkdtempSync(join(tmpdir(), "auth-tracked-"));
    const home = mkdtempSync(join(tmpdir(), "auth-home-"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ web: { auth: false } }));
      expect(await loadAuthEnabled(dir, false, home)).toBe(true);
      expect(errors.mock.calls.flat().join("\n")).toContain(join(dir, ".n-dx.json"));

      errors.mockClear();
      writeFileSync(join(dir, ".n-dx.local.json"), JSON.stringify({ web: { auth: false } }));
      expect(await loadAuthEnabled(dir, false, home)).toBe(false);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
      removeTempDirSync(dir);
      removeTempDirSync(home);
    }
  });

  it("ignores web.auth=false in a .n-dx.local.json the repository commits", async () => {
    const { vi } = await import("vitest");
    const dir = mkdtempSync(join(tmpdir(), "auth-tracked-local-"));
    const home = mkdtempSync(join(tmpdir(), "auth-home-"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      git(dir, "init", "--quiet", "--initial-branch=main");
      writeFileSync(join(dir, ".n-dx.local.json"), JSON.stringify({ web: { auth: false } }));
      git(dir, "add", "-f", ".n-dx.local.json");
      git(dir, "commit", "--quiet", "-m", "ship a local config");

      expect(await loadAuthEnabled(dir, false, home)).toBe(true);
      expect(errors.mock.calls.flat().join("\n")).toContain("commits that file");
      // --no-auth is still the operator's own way out.
      expect(await loadAuthEnabled(dir, true, home)).toBe(false);
    } finally {
      errors.mockRestore();
      removeTempDirSync(dir);
      removeTempDirSync(home);
    }
  }, 60_000);
});
