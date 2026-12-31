/**
 * `ndx start` requires the per-user dashboard token by default.
 *
 * Loopback is shared by every account on a host, so the hub and the project
 * servers must tell this user's browser and CLI apart from another account's
 * process. Driven through the real CLI against a real hub: `ndx start`
 * creates `<ndx home>/auth.token`, prints a URL that carries a single-use
 * landing nonce (never the token), and the hub answers 401 to anything that
 * presents neither the token nor a session credential. `ndx start stop`
 * must still work, because the CLI sends the token on its own probes.
 *
 * The hub's home is redirected with $N_DX_HOME so nothing touches ~/.ndx.
 *
 * @see packages/core/web.js — resolveStartToken, hubRequest
 * @see packages/web/src/hub/request-guard.ts — guardHubRequest
 * @see packages/web/src/shared/auth.ts — CredentialStore
 * @see tests/e2e/cli-start-hub.test.js — the same harness, with --no-auth
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { readFile, stat } from "node:fs/promises";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import {
  CLI_PATH,
  createTmpDir,
  removeTmpDir,
  setupRexDir,
  setupSourcevisionDir,
  waitForPidExit,
  withHarnessEnv,
} from "./e2e-helpers.js";
import { stopSuiteHub } from "./hub-teardown.js";

function git(cwd, ...args) {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

function findAvailablePort() {
  return new Promise((resolvePromise, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolvePromise(port));
    });
    srv.on("error", reject);
  });
}

describe("ndx start — per-user token (e2e)", { timeout: 180_000 }, () => {
  let home;
  let tmpRoot;
  let repo;
  let hubPort;
  let canBindPorts = true;

  function runStart(args) {
    try {
      const stdout = execFileSync("node", [CLI_PATH, "start", ...args], {
        encoding: "utf-8",
        timeout: 120_000,
        stdio: "pipe",
        ...withHarnessEnv({ env: { ...process.env, N_DX_HOME: home } }),
      });
      return { stdout, stderr: "", code: 0 };
    } catch (err) {
      return { stdout: err.stdout ?? "", stderr: err.stderr ?? "", code: err.status ?? 1 };
    }
  }

  beforeAll(async () => {
    home = await createTmpDir("ndx-start-auth-home-");
    tmpRoot = realpathSync.native(await createTmpDir("ndx-start-auth-"));
    repo = join(tmpRoot, "gamma-app");
    mkdirSync(repo);
    git(repo, "init", "--quiet", "--initial-branch=main");
    await setupRexDir(repo, { project: "Gamma App" });
    await setupSourcevisionDir(repo);
    git(repo, "add", "-A");
    git(repo, "commit", "--quiet", "-m", "init");
    try {
      hubPort = await findAvailablePort();
    } catch (error) {
      if (error && error.code === "EPERM") canBindPorts = false;
      else throw error;
    }
  }, 60_000);

  afterAll(async () => {
    if (home) await stopSuiteHub({ home, port: hubPort });
    for (const dir of [home, tmpRoot]) if (dir) await removeTmpDir(dir);
  }, 60_000);

  it("creates the token, prints a one-time nonce URL rather than the token, and the hub refuses requests without a credential", async () => {
    if (!canBindPorts) return;
    const result = runStart([`--port=${hubPort}`, repo]);
    expect(result.code, result.stderr + result.stdout).toBe(0);

    const tokenFile = join(home, "auth.token");
    const token = (await readFile(tokenFile, "utf-8")).trim();
    expect(token.length).toBeGreaterThanOrEqual(32);
    if (process.platform !== "win32") expect((await stat(tokenFile)).mode & 0o777).toBe(0o600);

    // The printed URL carries a nonce and never the token; the MCP lines carry the header.
    expect(result.stdout).not.toContain(token);
    expect(result.stdout).not.toContain("ndx_token=");
    const match = new RegExp(`http://127.0.0.1:${hubPort}/p/gamma-app/\\?ndx_nonce=([A-Za-z0-9_%-]+)`).exec(result.stdout);
    expect(match, result.stdout).not.toBeNull();
    const nonce = decodeURIComponent(match[1]);
    expect(result.stdout).toContain(`--header "X-Ndx-Token: $(cat ${tokenFile})"`);

    const base = `http://127.0.0.1:${hubPort}`;
    expect((await fetch(`${base}/api/hub/health`)).status).toBe(401);
    expect((await fetch(`${base}/p/gamma-app/api/status`)).status).toBe(401);
    expect((await fetch(`${base}/api/hub/health`, { headers: { "X-Ndx-Token": token } })).status).toBe(200);
    // The old cookie, as a server on another loopback port could receive it, is refused.
    expect((await fetch(`${base}/p/gamma-app/api/status`, { headers: { Cookie: `ndx_token=${token}` } })).status).toBe(401);

    // The printed nonce signs one browser in, once.
    const exchange = () => fetch(`${base}/p/gamma-app/api/auth/session`, { method: "POST", headers: { "X-Ndx-Nonce": nonce } });
    const first = await exchange();
    expect(first.status).toBe(200);
    const { credential } = await first.json();
    expect((await exchange()).status).toBe(401);

    // Through the proxy to the project server, which was started with the same token.
    const served = await fetch(`${base}/p/gamma-app/api/status`, { headers: { "X-Ndx-Token": credential } });
    expect(served.status).toBe(200);
    expect((await served.json()).projectDir).toBe(repo);
  });

  it("a second project: status names the running hub it is not registered with, and start prints a sign-in link", async () => {
    if (!canBindPorts) return;
    const second = join(tmpRoot, "delta-app");
    mkdirSync(second);
    git(second, "init", "--quiet", "--initial-branch=main");
    await setupRexDir(second, { project: "Delta App" });
    git(second, "add", "-A");
    git(second, "commit", "--quiet", "-m", "init");

    // Before registering, the hub is this user's own process on the port —
    // not "another process", and not "no server".
    const before = runStart(["status", `--port=${hubPort}`, second]);
    expect(before.code, before.stderr + before.stdout).toBe(0);
    expect(before.stdout).toContain(`hub is running on port ${hubPort}`);
    expect(before.stdout).toContain("no registration with it is recorded");
    expect(before.stdout).not.toContain("another process");

    // With two projects registered, the root nonce is the hub's own to mint;
    // a hub that proxied it answered 409 and the link went missing.
    const result = runStart([`--port=${hubPort}`, second]);
    expect(result.code, result.stderr + result.stdout).toBe(0);
    expect(result.stdout).toMatch(new RegExp(`http://127.0.0.1:${hubPort}/p/delta-app/\\?ndx_nonce=[A-Za-z0-9_%-]+`));
    expect(result.stdout).not.toMatch(/no sign-in link|could not get a sign-in link/);
  });

  it("ndx start status and stop still work: the CLI sends the token itself", async () => {
    if (!canBindPorts) return;
    const status = runStart(["status", repo]);
    expect(status.code, status.stderr + status.stdout).toBe(0);
    expect(status.stdout).toContain("gamma-app");

    const stop = runStart(["stop", repo]);
    expect(stop.code, stop.stderr + stop.stdout).toBe(0);
  });

  it("the suite teardown stops the token-protected hub and the project server still registered", async () => {
    if (!canBindPorts) return;
    const token = (await readFile(join(home, "auth.token"), "utf-8")).trim();
    const ask = async (path) => {
      const res = await fetch(`http://127.0.0.1:${hubPort}${path}`, { headers: { "X-Ndx-Token": token } });
      expect(res.status, path).toBe(200);
      return res.json();
    };
    const hubPid = (await ask("/api/hub/health")).pid;
    const projects = (await ask("/api/hub/projects")).projects;
    expect(projects.map((p) => p.id)).toContain("delta-app");
    const serverPids = projects.map((p) => p.pid).filter((pid) => Number.isInteger(pid));
    expect(serverPids.length, JSON.stringify(projects)).toBeGreaterThan(0);

    expect(await stopSuiteHub({ home, port: hubPort })).toEqual([]);
    for (const pid of [hubPid, ...serverPids]) expect(await waitForPidExit(pid, 1_000), `PID ${pid} still running`).toBe(true);
  });
});
