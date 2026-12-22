/**
 * `ndx start stop` when the hub refuses the unregistration with 409: the
 * project's server is still running and could not be stopped, so the hub
 * kept the project. The command prints the hub's reason, exits non-zero and
 * keeps this directory's marker files, which still point at a live project.
 *
 * A stub stands in for the hub. The ndx home holds no token, so the request
 * goes out without identifying the listener first.
 *
 * @see packages/core/web.js — unregisterFromHub
 * @see packages/web/src/hub/routes.ts — serverStillRunning
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CLI_PATH,
  createTmpDir,
  removeTmpDir,
  setupRexDir,
  setupSourcevisionDir,
  withSandboxedClaudeConfig,
} from "../e2e/e2e-helpers.js";

const PROJECT_ID = "delta-app";
const REASON =
  `The server for project "${PROJECT_ID}" (pid 4242) is still running and could not be stopped, ` +
  "so the project stays registered. Check that pid 4242 is this project's n-dx server; if it is, end it and try again.";

function git(cwd, ...args) {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

/** A hub stand-in that refuses every DELETE with the hub's 409 and keeps what it was sent. */
function startRefusingHub() {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push({ method: req.method, url: req.url });
    const refuse = req.method === "DELETE";
    res.writeHead(refuse ? 409 : 404, { "Content-Type": "application/json" });
    res.end(JSON.stringify(refuse ? { error: REASON, pid: 4242, projectRemoved: false, hubExiting: false } : { error: "not found" }));
  });
  return new Promise((resolvePromise, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolvePromise({ server, port: server.address().port, seen }));
  });
}

describe("ndx start stop when the hub cannot stop the project's server", { timeout: 120_000 }, () => {
  let home;
  let tmpRoot;
  let repo;
  let hub;
  let canBindPorts = true;

  /** Asynchronous on purpose: the stub answers from this process's event loop, which a sync exec would block. */
  function runStart(args) {
    return new Promise((resolvePromise) => {
      execFile(
        "node",
        [CLI_PATH, "start", ...args],
        { encoding: "utf-8", timeout: 60_000, ...withSandboxedClaudeConfig({ env: { ...process.env, N_DX_HOME: home } }) },
        (err, stdout, stderr) => resolvePromise({ stdout: stdout ?? "", stderr: stderr ?? "", code: err ? (err.code ?? 1) : 0 }),
      );
    });
  }

  beforeAll(async () => {
    home = await createTmpDir("ndx-stop-refusal-home-");
    tmpRoot = realpathSync.native(await createTmpDir("ndx-stop-refusal-"));
    repo = join(tmpRoot, PROJECT_ID);
    mkdirSync(repo);
    git(repo, "init", "--quiet", "--initial-branch=main");
    await setupRexDir(repo, { project: "Delta App" });
    await setupSourcevisionDir(repo);
    git(repo, "add", "-A");
    git(repo, "commit", "--quiet", "-m", "init");
    try {
      hub = await startRefusingHub();
    } catch (error) {
      if (error && error.code === "EPERM") canBindPorts = false;
      else throw error;
    }
  }, 60_000);

  afterAll(async () => {
    await new Promise((r) => (hub ? hub.server.close(() => r()) : r()));
    for (const dir of [home, tmpRoot]) if (dir) await removeTmpDir(dir);
  }, 30_000);

  it("prints the hub's reason, exits non-zero and keeps the marker files", async () => {
    if (!canBindPorts) return;
    writeFileSync(join(home, "config.json"), JSON.stringify({ hub: { port: hub.port } }));
    const pidFile = join(repo, ".n-dx-web.pid");
    const portFile = join(repo, ".n-dx-web.port");
    writeFileSync(pidFile, JSON.stringify({ pid: process.pid, port: hub.port, startedAt: new Date().toISOString(), via: "hub", projectId: PROJECT_ID }));
    writeFileSync(portFile, `${hub.port}\n`);

    const stop = await runStart(["stop", repo]);

    expect(stop.code, stop.stdout + stop.stderr).not.toBe(0);
    expect(stop.stderr).toContain("(409)");
    expect(stop.stderr).toContain(REASON);
    expect(hub.seen.filter((r) => r.method === "DELETE").map((r) => r.url))
      .toEqual([`/api/hub/projects/${PROJECT_ID}/worktrees/${encodeURIComponent(repo)}`]);
    expect(existsSync(pidFile)).toBe(true);
    expect(existsSync(portFile)).toBe(true);
  });
});
