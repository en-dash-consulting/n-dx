import { afterEach, describe, expect, it, vi } from "vitest";
import { listenLoopback } from "../helpers/listen-loopback.js";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isProcessRunning, probeRecordedServer, runWeb } from "../../packages/core/web.js";
import { resolveLayout } from "../../packages/core/layout.js";

afterEach(() => vi.restoreAllMocks());

/** A loopback listener on a free port, standing in for another account's live server. */
async function listen() {
  const server = createServer();
  await listenLoopback(server);
  return { server, port: server.address().port };
}

function throwOnKill(code) {
  return vi.spyOn(process, "kill").mockImplementation(() => { throw Object.assign(new Error(code), { code }); });
}

async function recordServer(port, pid = 4240) {
  const dir = await mkdtemp(join(tmpdir(), "ndx-stop-permission-"));
  const paths = resolveLayout(dir);
  const pidText = JSON.stringify({ pid, port });
  await writeFile(paths.webPidFile, pidText);
  await writeFile(paths.webPortFile, String(port));
  return { dir, paths, pidText };
}

describe("stopping a server owned by another user", () => {
  it("reports failure and preserves the pid and port files while the server still listens", async () => {
    // The listener is this test process, so the recorded pid is too: the
    // port's owner has to be the recorded server for it to count as alive.
    const { server, port } = await listen();
    const { dir, paths, pidText } = await recordServer(port, process.pid);
    const kill = throwOnKill("EPERM");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await probeRecordedServer(dir, { pid: process.pid, port })).toBe("foreign");
      expect(await runWeb(dir, ["stop"], { exit: vi.fn(), run: vi.fn(), tools: {}, __dir: dir })).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("permission denied"));
      expect(await readFile(paths.webPidFile, "utf-8")).toBe(pidText);
      expect(await readFile(paths.webPortFile, "utf-8")).toBe(String(port));
      expect(kill.mock.calls.every(([, signal]) => signal === 0)).toBe(true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("clears a stale pid file whose pid was reused by a process this user cannot signal", async () => {
    // A crashed server's pid taken by, say, a Windows service: EPERM, but
    // nothing listens on the port the server recorded.
    const { server, port } = await listen();
    await new Promise((resolve) => server.close(resolve));
    const { dir, paths } = await recordServer(port);
    const kill = throwOnKill("EPERM");
    vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await probeRecordedServer(dir, { pid: 4240, port })).toBe("gone");
      expect(await runWeb(dir, ["stop"], { exit: vi.fn(), run: vi.fn(), tools: {}, __dir: dir })).toBe(0);
      expect(existsSync(paths.webPidFile)).toBe(false);
      expect(existsSync(paths.webPortFile)).toBe(false);
      expect(kill.mock.calls.every(([, signal]) => signal === 0)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("clears a stale pid file when an unrelated server has since taken the recorded port", async () => {
    // The crashed server's pid reused by a service (EPERM) and its port taken
    // by the next `ndx start` elsewhere: the listener is not the recorded pid.
    const { server, port } = await listen();
    const { dir, paths } = await recordServer(port, 4240);
    const kill = throwOnKill("EPERM");
    vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await probeRecordedServer(dir, { pid: 4240, port })).toBe("gone");
      expect(await runWeb(dir, ["stop"], { exit: vi.fn(), run: vi.fn(), tools: {}, __dir: dir })).toBe(0);
      expect(existsSync(paths.webPidFile)).toBe(false);
      expect(existsSync(paths.webPortFile)).toBe(false);
      expect(kill.mock.calls.every(([, signal]) => signal === 0)).toBe(true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("keeps the files when a listener on the port cannot be attributed", async () => {
    throwOnKill("EPERM");
    const dir = await mkdtemp(join(tmpdir(), "ndx-stop-permission-"));
    try {
      const unattributed = { queryListeners: () => ({ pids: [], unattributed: true, missing: [] }), portInUse: async () => true };
      expect(await probeRecordedServer(dir, { pid: 4240, port: 3117 }, undefined, unattributed)).toBe("foreign");
      // lsof on macOS names nobody for another account's socket, yet it accepts a connection.
      const hidden = { queryListeners: () => ({ pids: [], unattributed: false, missing: [] }), portInUse: async () => true };
      expect(await probeRecordedServer(dir, { pid: 4240, port: 3117 }, undefined, hidden)).toBe("foreign");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("treats a pid file with no known port as stale", async () => {
    throwOnKill("EPERM");
    const dir = await mkdtemp(join(tmpdir(), "ndx-stop-permission-"));
    try {
      const listening = { queryListeners: () => ({ pids: [4240], unattributed: false, missing: [] }), portInUse: async () => true };
      expect(await probeRecordedServer(dir, { pid: 4240 }, undefined, listening)).toBe("gone");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("does not count another account's process as a hub or child this ndx is waiting on", () => {
    throwOnKill("EPERM");
    expect(isProcessRunning(4240)).toBe(false);
  });

  it("still recognizes ESRCH as a dead process", () => {
    throwOnKill("ESRCH");
    expect(isProcessRunning(4240)).toBe(false);
  });
});
