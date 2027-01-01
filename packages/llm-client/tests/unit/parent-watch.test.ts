import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PARENT_PID_ENV, watchParentProcess } from "../../src/parent-watch.js";
import { parentWatchSpawnOptions, terminateOwnTree } from "../../src/process-tree.js";

/**
 * The watch's decisions, with the parent's pid, its liveness and the clock
 * injected. That a real child does reap its tree when a real server is killed is
 * packages/web/tests/integration/server-teardown-children.test.ts.
 */
describe("watchParentProcess", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("does nothing without the variable", () => {
    const onParentGone = vi.fn();
    watchParentProcess({ env: {}, onParentGone, ppid: () => 42, isAlive: () => false });
    vi.advanceTimersByTime(5_000);
    expect(onParentGone).not.toHaveBeenCalled();
  });

  it("ignores a pid that is not its parent's without an IPC channel, and removes the variable either way", () => {
    const env: NodeJS.ProcessEnv = { [PARENT_PID_ENV]: "41" };
    const onParentGone = vi.fn();
    watchParentProcess({ env, onParentGone, ppid: () => 42, isAlive: () => false, channel: null, channelClosed: () => false });
    vi.advanceTimersByTime(5_000);
    expect(onParentGone).not.toHaveBeenCalled();
    expect(env[PARENT_PID_ENV]).toBeUndefined();
  });

  it("takes a parent that died before the watch started as gone, given the channel it closed (POSIX)", async () => {
    // Killed while this CLI was still loading: already reparented, the pid dead.
    const onParentGone = vi.fn();
    watchParentProcess({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 1, isAlive: () => false, channel: null, channelClosed: () => true });
    await vi.advanceTimersByTimeAsync(0);
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it("keeps running on a dead pid that is not its parent's while its channel is open", async () => {
    // A launcher passed on a stale value; the channel says the launcher is alive.
    const channel = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const onParentGone = vi.fn();
    watchParentProcess({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 42, isAlive: () => false, channel, channelClosed: () => false });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(onParentGone).not.toHaveBeenCalled();
    expect(channel.unref).toHaveBeenCalledTimes(1);
  });

  it("takes a parent that died before the watch started as gone once its channel reports the close (POSIX)", async () => {
    // The parent is dead, but this process has not read the end of the channel yet.
    const channel = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const onParentGone = vi.fn();
    watchParentProcess({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 1, isAlive: () => false, channel, channelClosed: () => false });
    channel.emit("disconnect");
    await vi.advanceTimersByTimeAsync(0);
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it("stops watching the channel behind a stale pid when asked", async () => {
    const channel = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const onParentGone = vi.fn();
    const stop = watchParentProcess({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 42, isAlive: () => false, channel, channelClosed: () => false });
    stop();
    channel.emit("disconnect");
    await vi.advanceTimersByTimeAsync(0);
    expect(onParentGone).not.toHaveBeenCalled();
  });

  it("leaves a live pid that is not its parent's alone, even with a channel", async () => {
    const onParentGone = vi.fn();
    const channel = Object.assign(new EventEmitter(), { unref: vi.fn() });
    watchParentProcess({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 42, isAlive: () => true, channel });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(onParentGone).not.toHaveBeenCalled();
  });

  it("runs onParentGone once, after its parent stops answering", async () => {
    let alive = true;
    const onParentGone = vi.fn();
    const env: NodeJS.ProcessEnv = { [PARENT_PID_ENV]: "42" };
    watchParentProcess({ env, onParentGone, ppid: () => 42, isAlive: () => alive, intervalMs: 100, channel: null });
    expect(env[PARENT_PID_ENV]).toBeUndefined();
    vi.advanceTimersByTime(1_000);
    expect(onParentGone).not.toHaveBeenCalled();
    alive = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it("treats being reparented as the parent gone (POSIX)", async () => {
    let ppid = 42;
    const onParentGone = vi.fn();
    watchParentProcess({ env: { [PARENT_PID_ENV]: "42" }, onParentGone, ppid: () => ppid, isAlive: () => true, intervalMs: 100, channel: null });
    ppid = 1;
    await vi.advanceTimersByTimeAsync(200);
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it("takes its IPC channel closing as the parent gone, while a reused pid still answers (Windows)", async () => {
    // Windows: ppid never changes and the server's pid now names another
    // process, so the poll alone would wait for as long as that one runs.
    const channel = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const onParentGone = vi.fn();
    watchParentProcess({ env: { [PARENT_PID_ENV]: "42" }, onParentGone, ppid: () => 42, isAlive: () => true, intervalMs: 100, channel });
    expect(channel.unref).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(onParentGone).not.toHaveBeenCalled();
    channel.emit("disconnect");
    await vi.advanceTimersByTimeAsync(0);
    expect(onParentGone).toHaveBeenCalledTimes(1);
    // The poll does not fire it a second time.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it("stops watching when asked", async () => {
    const onParentGone = vi.fn();
    const stop = watchParentProcess({ env: { [PARENT_PID_ENV]: "42" }, onParentGone, ppid: () => 42, isAlive: () => false, intervalMs: 100, channel: null });
    stop();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onParentGone).not.toHaveBeenCalled();
  });
});

describe("parentWatchSpawnOptions", () => {
  it("takes the child out of the job object on Windows only", () => {
    expect(parentWatchSpawnOptions("win32")).toEqual({ detached: true });
    expect(parentWatchSpawnOptions("linux")).toEqual({});
    expect(parentWatchSpawnOptions("darwin")).toEqual({});
  });
});

describe("terminateOwnTree", () => {
  it("runs taskkill /T /F on its own pid on Windows", async () => {
    const execFileSyncImpl = vi.fn();
    await terminateOwnTree({ platform: "win32", pid: 77, execFileSyncImpl: execFileSyncImpl as never, killImpl: vi.fn() });
    expect(execFileSyncImpl).toHaveBeenCalledWith("taskkill", ["/PID", "77", "/T", "/F"], expect.anything());
  });

  it("reports an incomplete kill on Windows when taskkill cannot run", async () => {
    const execFileSyncImpl = vi.fn(() => {
      throw Object.assign(new Error("spawnSync taskkill ENOENT"), { code: "ENOENT" });
    });
    const killImpl = vi.fn();
    const result = await terminateOwnTree({ platform: "win32", pid: 77, execFileSyncImpl: execFileSyncImpl as never, killImpl });
    expect(killImpl.mock.calls).toEqual([[77, "SIGTERM"]]);
    expect(result).toMatchObject({
      complete: false,
      treeWalkFailed: true,
      failedLookups: [{ command: "taskkill /PID 77 /T /F", reason: "ENOENT" }],
    });
  });

  it("stays complete on Windows when taskkill ran and exited non-zero", async () => {
    const execFileSyncImpl = vi.fn(() => {
      throw Object.assign(new Error("Command failed: taskkill"), { status: 128 });
    });
    const result = await terminateOwnTree({ platform: "win32", pid: 77, execFileSyncImpl: execFileSyncImpl as never, killImpl: vi.fn() });
    expect(result.complete).toBe(true);
  });
});
