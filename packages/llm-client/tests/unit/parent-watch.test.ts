import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PARENT_CHANNEL_ENV, PARENT_PID_ENV, watchParentProcess } from "../../src/parent-watch.js";
import { parentWatchSpawnOptions, terminateOwnTree } from "../../src/process-tree.js";

/**
 * The watch's decisions, with the parent's pid, its liveness and the clock
 * injected. That a real child does reap its tree when a real server is killed is
 * packages/web/tests/integration/server-teardown-children.test.ts.
 */
describe("watchParentProcess", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** The watch with outputs of its own, so no case adds listeners to the worker's real streams. */
  const watch = (opts: Parameters<typeof watchParentProcess>[0]) => watchParentProcess({ outputs: [new EventEmitter(), new EventEmitter()], ...opts });

  it("does nothing without the variable", () => {
    const onParentGone = vi.fn();
    watch({ env: {}, onParentGone, ppid: () => 42, isAlive: () => false });
    vi.advanceTimersByTime(5_000);
    expect(onParentGone).not.toHaveBeenCalled();
  });

  it("ignores a pid that is not its parent's without an IPC channel, and removes the variable either way", () => {
    const env: NodeJS.ProcessEnv = { [PARENT_PID_ENV]: "41" };
    const onParentGone = vi.fn();
    watch({ env, onParentGone, ppid: () => 42, isAlive: () => false, channel: null, channelClosed: () => false });
    vi.advanceTimersByTime(5_000);
    expect(onParentGone).not.toHaveBeenCalled();
    expect(env[PARENT_PID_ENV]).toBeUndefined();
  });

  it("takes a parent that died before the watch started as gone, given the channel it closed (POSIX)", async () => {
    // Killed while this CLI was still loading: already reparented, the pid dead.
    const onParentGone = vi.fn();
    watch({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 1, isAlive: () => false, channel: null, channelClosed: () => true });
    await vi.advanceTimersByTimeAsync(0);
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it("keeps running on a dead pid that is not its parent's while its channel is open", async () => {
    // A launcher passed on a stale value; the channel says the launcher is alive.
    const channel = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const onParentGone = vi.fn();
    watch({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 42, isAlive: () => false, channel, channelClosed: () => false });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(onParentGone).not.toHaveBeenCalled();
    expect(channel.unref).toHaveBeenCalledTimes(1);
  });

  it("takes a parent that died before the watch started as gone once its channel reports the close (POSIX)", async () => {
    // The parent is dead, but this process has not read the end of the channel yet.
    const channel = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const onParentGone = vi.fn();
    watch({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 1, isAlive: () => false, channel, channelClosed: () => false });
    channel.emit("disconnect");
    await vi.advanceTimersByTimeAsync(0);
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it("stops watching the channel behind a stale pid when asked", async () => {
    const channel = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const onParentGone = vi.fn();
    const stop = watch({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 42, isAlive: () => false, channel, channelClosed: () => false });
    stop();
    channel.emit("disconnect");
    await vi.advanceTimersByTimeAsync(0);
    expect(onParentGone).not.toHaveBeenCalled();
  });

  it("leaves a live pid that is not its parent's alone, even with a channel", async () => {
    const onParentGone = vi.fn();
    const channel = Object.assign(new EventEmitter(), { unref: vi.fn() });
    watch({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 42, isAlive: () => true, channel });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(onParentGone).not.toHaveBeenCalled();
  });

  it("runs onParentGone once, after its parent stops answering", async () => {
    let alive = true;
    const onParentGone = vi.fn();
    const env: NodeJS.ProcessEnv = { [PARENT_PID_ENV]: "42" };
    watch({ env, onParentGone, ppid: () => 42, isAlive: () => alive, intervalMs: 100, channel: null });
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
    watch({ env: { [PARENT_PID_ENV]: "42" }, onParentGone, ppid: () => ppid, isAlive: () => true, intervalMs: 100, channel: null });
    ppid = 1;
    await vi.advanceTimersByTimeAsync(200);
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it("takes its IPC channel closing as the parent gone, while a reused pid still answers (Windows)", async () => {
    // Windows: ppid never changes and the server's pid now names another
    // process, so the poll alone would wait for as long as that one runs.
    const channel = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const onParentGone = vi.fn();
    watch({ env: { [PARENT_PID_ENV]: "42" }, onParentGone, ppid: () => 42, isAlive: () => true, intervalMs: 100, channel });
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
    const stop = watch({ env: { [PARENT_PID_ENV]: "42" }, onParentGone, ppid: () => 42, isAlive: () => false, intervalMs: 100, channel: null });
    stop();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onParentGone).not.toHaveBeenCalled();
  });

  describe("a channel its spawner marked as its own", () => {
    const openChannel = () => Object.assign(new EventEmitter(), { unref: vi.fn() });
    const marked = (mark = "41"): NodeJS.ProcessEnv => ({ [PARENT_PID_ENV]: "41", [PARENT_CHANNEL_ENV]: mark });
    // The pid answers and is not the parent's: an unreaped zombie, or a reused pid.
    const answering = { ppid: () => 42, isAlive: () => true, channel: null, channelClosed: () => false };

    it.each([
      { when: "is not its parent's", ppid: () => 42 },
      { when: "is its parent's (Windows, reused)", ppid: () => 41 },
    ])("takes the channel already closed as the parent gone, while the pid still answers and $when", async ({ ppid }) => {
      const onParentGone = vi.fn();
      watch({ ...answering, ppid, env: marked(), onParentGone, channelClosed: () => true });
      await vi.advanceTimersByTimeAsync(0);
      expect(onParentGone).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(onParentGone).toHaveBeenCalledTimes(1);
    });

    it("watches the open channel while the pid answers and is not its parent's", async () => {
      const channel = openChannel();
      const onParentGone = vi.fn();
      watch({ ...answering, env: marked(), onParentGone, channel });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(onParentGone).not.toHaveBeenCalled();
      expect(channel.unref).toHaveBeenCalledTimes(1);
      channel.emit("disconnect");
      await vi.advanceTimersByTimeAsync(0);
      expect(onParentGone).toHaveBeenCalledTimes(1);
    });

    it("keeps the poll as a backup when the pid is its parent's", async () => {
      let alive = true;
      const onParentGone = vi.fn();
      watch({ ...answering, ppid: () => 41, isAlive: () => alive, env: marked(), onParentGone, channel: openChannel() });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(onParentGone).not.toHaveBeenCalled();
      alive = false;
      await vi.advanceTimersByTimeAsync(1_000);
      expect(onParentGone).toHaveBeenCalledTimes(1);
    });

    it("ignores a mark that does not equal the pid", async () => {
      const channel = openChannel();
      const onParentGone = vi.fn();
      watch({ ...answering, env: marked("40"), onParentGone, channelClosed: () => true });
      watch({ ...answering, env: marked("40"), onParentGone, channel });
      channel.emit("disconnect");
      await vi.advanceTimersByTimeAsync(5_000);
      expect(onParentGone).not.toHaveBeenCalled();
    });

    it("ignores a mark without a channel", async () => {
      const onParentGone = vi.fn();
      watch({ ...answering, env: marked(), onParentGone });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(onParentGone).not.toHaveBeenCalled();
    });

    it.each([
      { when: "watching", env: marked() },
      { when: "the mark does not match", env: marked("40") },
      { when: "the pid is missing", env: { [PARENT_CHANNEL_ENV]: "41" } },
    ])("removes both variables when $when", ({ env }) => {
      watch({ ...answering, env, onParentGone: vi.fn(), channel: openChannel() });
      expect(env).toEqual({});
    });
  });

  describe("broken output pipes", () => {
    const brokenPipe = () => Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
    const diskFull = () => Object.assign(new Error("write ENOSPC"), { code: "ENOSPC" });
    const openChannel = () => Object.assign(new EventEmitter(), { unref: vi.fn() });
    const base = { onParentGone: () => {}, channel: null, channelClosed: () => false };

    it.each([
      { when: "its parent is alive", pid: "42", opts: { ppid: () => 42, isAlive: () => true } },
      { when: "its parent died before the watch started", pid: "41", opts: { ppid: () => 1, isAlive: () => false, channelClosed: () => true } },
      { when: "only the channel behind a stale pid is watched", pid: "41", opts: { ppid: () => 42, isAlive: () => false, channel: openChannel() } },
    ])("ignores EPIPE and rethrows any other error on stdout and stderr when $when", ({ pid, opts }) => {
      const outputs = [new EventEmitter(), new EventEmitter()];
      const stop = watch({ ...base, ...opts, env: { [PARENT_PID_ENV]: pid }, outputs });
      for (const stream of outputs) {
        // Every write to a dead reader fails, not only the first.
        stream.emit("error", brokenPipe());
        stream.emit("error", brokenPipe());
        expect(() => stream.emit("error", diskFull())).toThrow("write ENOSPC");
      }
      stop();
      expect(outputs.map((stream) => stream.listenerCount("error"))).toEqual([0, 0]);
    });

    it("keeps ignoring EPIPE once the parent is gone, while the shutdown logs", async () => {
      const outputs = [new EventEmitter(), new EventEmitter()];
      const onParentGone = vi.fn(() => { for (const stream of outputs) stream.emit("error", brokenPipe()); });
      const channel = openChannel();
      watch({ ...base, env: { [PARENT_PID_ENV]: "42" }, ppid: () => 42, isAlive: () => true, channel, onParentGone, outputs });
      channel.emit("disconnect");
      await vi.advanceTimersByTimeAsync(0);
      expect(onParentGone).toHaveReturnedTimes(1);
    });

    it.each([
      { when: "the variable is missing", env: {}, opts: {} },
      { when: "the variable is not a pid", env: { [PARENT_PID_ENV]: "abc" }, opts: {} },
      { when: "the pid is alive but not its parent's", env: { [PARENT_PID_ENV]: "41" }, opts: { isAlive: () => true, channel: openChannel() } },
      { when: "the pid is dead, not its parent's, and there is no channel", env: { [PARENT_PID_ENV]: "41" }, opts: {} },
    ])("adds no listener when $when", ({ env, opts }) => {
      const outputs = [new EventEmitter(), new EventEmitter()];
      watch({ ...base, ppid: () => 42, isAlive: () => false, ...opts, env, outputs });
      expect(outputs.map((stream) => stream.listenerCount("error"))).toEqual([0, 0]);
    });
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
