/**
 * `ndx hub start` and `ndx hub stop --for-update --holder=<name>`, the two
 * commands the desktop app runs around an update, against a real hub in a
 * temporary ndx home on a spare port.
 *
 * - `hub start` starts a hub when none runs and does nothing when one does.
 * - `stop --for-update` refuses with exit code 75, changing nothing, unless
 *   that holder's hold is in force (and the hub is quiet); then it stops the
 *   hub and keeps the hand-over, which the next `hub start` takes.
 *
 * The queue and quiet checks themselves are pinned in the web package's
 * hub-update-handover and hub-update-restart integration tests.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFile } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { terminateTreeByPid } from "../../packages/core/child-lifecycle.js";
import { CLI_PATH, createTmpDir, removeTmpDir, waitForPidExit, withSandboxedClaudeConfig } from "./e2e-helpers.js";

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}

describe("ndx hub start / stop --for-update", () => {
  let home;
  let port;

  const ndx = (...args) => new Promise((resolve) => {
    execFile("node", [CLI_PATH, "hub", ...args, `--port=${port}`], {
      encoding: "utf-8",
      timeout: 60_000,
      ...withSandboxedClaudeConfig({ env: { ...process.env, NDX_HOME: home } }),
    }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr }));
  });

  const hubPid = () => {
    try {
      return JSON.parse(readFileSync(join(home, "hub.pid"), "utf-8")).pid;
    } catch {
      return null;
    }
  };

  /** One token-bearing request to the hub, on a fresh connection. */
  const hub = (method, path, body) => new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = request({
      host: "127.0.0.1",
      port,
      method,
      path,
      agent: false,
      headers: {
        "X-Ndx-Token": readFileSync(join(home, "auth.token"), "utf-8").trim(),
        ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
      },
    }, (res) => {
      let text = "";
      res.on("data", (c) => { text += c; });
      res.on("end", () => {
        let parsed = null;
        try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });

  const handover = () => join(home, "hub-sessions.handover.json");

  beforeAll(async () => {
    home = await createTmpDir("ndx-hub-update-stop-");
    port = await freePort();
  });

  afterAll(async () => {
    const pid = hubPid();
    if (Number.isInteger(pid) && pid !== process.pid) {
      await terminateTreeByPid(pid, { forceKillTimeoutMs: 10_000 });
      await waitForPidExit(pid, 15_000);
    }
    await removeTmpDir(home);
  }, 60_000);

  it("starts a hub, refuses an update stop without the hold, and hands over to the next start", async () => {
    // Nothing running: nothing to stop.
    const idle = await ndx("stop", "--for-update", "--holder=desktop");
    expect(idle.code, idle.stderr).toBe(0);

    const started = await ndx("start");
    expect(started.code, started.stderr).toBe(0);
    const first = hubPid();
    expect(Number.isInteger(first)).toBe(true);
    expect((await hub("GET", "/api/hub/health")).status).toBe(200);

    const again = await ndx("start");
    expect(again.code, again.stderr).toBe(0);
    expect(again.stdout).toContain("already running");
    expect(hubPid()).toBe(first);

    expect((await ndx("stop", "--for-update")).code).toBe(1);

    // No hold, then another holder's: refused with 75, the hub untouched.
    const noHold = await ndx("stop", "--for-update", "--holder=desktop");
    expect(noHold.code, noHold.stderr).toBe(75);
    expect(noHold.stderr).toContain("new runs are not held by desktop");
    expect((await hub("POST", "/api/hub/hold", { holder: "other-app" })).status).toBe(200);
    const other = await ndx("stop", "--for-update", "--holder=desktop");
    expect(other.code).toBe(75);
    expect(other.stderr).toContain("held by other-app");
    expect(existsSync(handover())).toBe(false);
    expect((await hub("GET", "/api/hub/health")).body.pid).toBe(first);
    expect(await hub("DELETE", "/api/hub/hold", { holder: "other-app" })).toMatchObject({ status: 200, body: { released: true } });

    // Held by the app and quiet: stopped, with the hand-over kept for the next hub.
    expect((await hub("POST", "/api/hub/hold", { holder: "desktop" })).status).toBe(200);
    const stopped = await ndx("stop", "--for-update", "--holder=desktop");
    expect(stopped.code, stopped.stderr).toBe(0);
    await waitForPidExit(first, 15_000);
    expect(existsSync(handover())).toBe(true);

    const next = await ndx("start");
    expect(next.code, next.stderr).toBe(0);
    expect(hubPid()).not.toBe(first);
    // Taken, and deleted, as the new hub started.
    expect(existsSync(handover())).toBe(false);
    // The new hub holds nothing: the app's hold ended with the old one.
    expect((await hub("GET", "/api/hub/live-work")).body).toMatchObject({ held: false, quiet: true });
  }, 120_000);

  it("refuses, stopping nothing, when the hub is running but cannot be identified (no lsof)", async () => {
    const empty = await createTmpDir("ndx-no-tools-");
    try {
      if (!existsSync(join(home, "hub.pid"))) expect((await ndx("start")).code).toBe(0);
      const live = hubPid();
      // PATH names an empty directory: lsof, ss and netstat are all missing.
      const blind = await new Promise((resolve) => {
        execFile(process.execPath, [CLI_PATH, "hub", "stop", "--for-update", "--holder=desktop", `--port=${port}`], {
          encoding: "utf-8",
          timeout: 60_000,
          ...withSandboxedClaudeConfig({ env: { ...process.env, NDX_HOME: home, PATH: empty, Path: empty } }),
        }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr }));
      });
      expect(blind.code, blind.stdout).not.toBe(0);
      expect(blind.stdout).not.toContain("No n-dx hub is running");
      expect((await hub("GET", "/api/hub/health")).body.pid).toBe(live);
    } finally {
      await removeTmpDir(empty);
    }
  }, 120_000);

  it("refuses when the port is taken by an unidentified listener, and exits 0 once it is free", async () => {
    const other = await createTmpDir("ndx-hub-update-stop-empty-");
    const squatter = createServer();
    try {
      const squatPort = await freePort();
      await new Promise((resolve) => squatter.listen(squatPort, "127.0.0.1", resolve));
      const run = (p) => new Promise((resolve) => {
        execFile("node", [CLI_PATH, "hub", "stop", "--for-update", "--holder=desktop", `--port=${p}`], {
          encoding: "utf-8",
          timeout: 60_000,
          ...withSandboxedClaudeConfig({ env: { ...process.env, NDX_HOME: other } }),
        }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr }));
      });
      const taken = await run(squatPort);
      expect(taken.code, taken.stdout).toBe(1);
      expect(taken.stderr).toContain(`port ${squatPort} is in use`);
      await new Promise((resolve) => squatter.close(resolve));
      const free = await run(squatPort);
      expect(free.code, free.stderr).toBe(0);
    } finally {
      if (squatter.listening) squatter.close();
      await removeTmpDir(other);
    }
  }, 120_000);
});
