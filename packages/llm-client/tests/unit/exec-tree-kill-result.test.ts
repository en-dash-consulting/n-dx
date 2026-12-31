/**
 * exec carries the tree kill's result on a timeout or abort kill, so a caller
 * can warn when the kill could not read the process table.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("node:child_process", () => ({
  execFile: vi.fn(),
  execFileSync: vi.fn(),
  spawn: vi.fn(),
}));

vi.mock("../../src/process-tree.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/process-tree.js")>();
  return { ...actual, terminateProcessTree: vi.fn() };
});

import { spawn } from "node:child_process";
import { exec } from "../../src/exec.js";
import { terminateProcessTree } from "../../src/process-tree.js";
import type { TreeKillResult } from "../../src/process-tree.js";
import { fakeSpawn } from "../helpers/fake-spawn.js";

const UNREAD: TreeKillResult = {
  table: "unread",
  tableSource: null,
  stateKnown: false,
  failedLookups: [{ command: "ps -A -o pid=,ppid=,state=", reason: "EPERM" }],
  complete: false,
};

/** Stand-in for the tree kill: stops the fake child and resolves `result`. */
function killResolving(result: TreeKillResult): void {
  vi.mocked(terminateProcessTree).mockImplementation(async (child) => {
    child.kill("SIGTERM");
    return result;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("exec's treeKill result", () => {
  it("is carried after a timeout kill", async () => {
    vi.mocked(spawn).mockImplementation(fakeSpawn({ hang: true }).impl);
    killResolving(UNREAD);

    vi.useFakeTimers();
    try {
      const pending = exec("sleep", ["600"], { cwd: "/tmp", timeout: 5000, _platform: "linux" });
      await vi.advanceTimersByTimeAsync(5000);
      const result = await pending;

      expect(result.exitCode).toBeNull();
      expect(result.treeKill).toEqual(UNREAD);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is carried after an abort kill", async () => {
    vi.mocked(spawn).mockImplementation(fakeSpawn({ hang: true }).impl);
    killResolving(UNREAD);
    const controller = new AbortController();

    const pending = exec("sleep", ["600"], { cwd: "/tmp", timeout: 600_000, signal: controller.signal, _platform: "linux" });
    controller.abort();
    const result = await pending;

    expect(result.treeKill).toEqual(UNREAD);
  });

  it("is carried after a maxBuffer kill, which the call waits for even when the child closes first", async () => {
    // The child writes past maxBuffer and closes by itself; the kill is held
    // open by the test, so a settle before the kill finishes is visible.
    vi.mocked(spawn).mockImplementation(fakeSpawn({ stdout: "x".repeat(32), code: 0 }).impl);
    let finishKill!: (result: TreeKillResult) => void;
    vi.mocked(terminateProcessTree).mockImplementation(() => new Promise((resolve) => { finishKill = resolve; }));

    let settled = false;
    const pending = exec("yes", [], { cwd: "/tmp", timeout: 600_000, maxBuffer: 8, _platform: "linux" });
    void pending.then(() => { settled = true; });
    // Let the data and the close events through (fakeSpawn emits on setImmediate).
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));

    expect(terminateProcessTree).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);

    finishKill(UNREAD);
    const result = await pending;

    expect(result.exitCode).toBeNull();
    expect(result.launched).toBe(true);
    expect(result.stdout).toBe("");
    expect(result.error).toMatchObject({ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", killed: true });
    expect(result.error?.message).toBe("stdout maxBuffer length exceeded");
    expect(result.treeKill).toEqual(UNREAD);
    expect(terminateProcessTree).toHaveBeenCalledTimes(1);
  });

  it("is absent when the command exits on its own", async () => {
    vi.mocked(spawn).mockImplementation(fakeSpawn({ stdout: "ok" }).impl);

    const result = await exec("true", [], { cwd: "/tmp", timeout: 5000, _platform: "linux" });

    expect(result.exitCode).toBe(0);
    expect(result).not.toHaveProperty("treeKill");
    expect(terminateProcessTree).not.toHaveBeenCalled();
  });

  it("is absent when treeKill is off, which kills the child directly", async () => {
    const spawned = fakeSpawn({ hang: true });
    vi.mocked(spawn).mockImplementation(spawned.impl);
    const controller = new AbortController();

    const pending = exec("sleep", ["600"], { cwd: "/tmp", timeout: 600_000, signal: controller.signal, treeKill: false, _platform: "linux" });
    controller.abort();
    const result = await pending;

    expect(result).not.toHaveProperty("treeKill");
    expect(spawned.children[0]!.killed).toEqual(["SIGKILL"]);
    expect(terminateProcessTree).not.toHaveBeenCalled();
  });
});

/** The error Node emits on the child when `child.kill()` fails. */
function killError(): Error {
  return Object.assign(new Error("kill EPERM"), { code: "EPERM", errno: -1, syscall: "kill" });
}

/**
 * Hold the tree kill open, emitting a kill error from inside it first —
 * synchronously, before exec has stored the kill promise.
 */
function killHeldOpenAfterError(): { finishKill: (result: TreeKillResult) => void } {
  const held = { finishKill: (_: TreeKillResult) => {} };
  vi.mocked(terminateProcessTree).mockImplementation((child) => {
    child.emit("error", killError());
    return new Promise((resolve) => { held.finishKill = resolve; });
  });
  return held;
}

async function ticks(n = 5): Promise<void> {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
}

describe("exec when stopping the command fails", () => {
  it("waits for the overflow kill and settles launched even when the child never closes", async () => {
    const spawned = fakeSpawn({ stdout: "x".repeat(32), hang: true });
    vi.mocked(spawn).mockImplementation(spawned.impl);
    const held = killHeldOpenAfterError();

    let settled = false;
    const pending = exec("yes", [], { cwd: "/tmp", timeout: 600_000, maxBuffer: 8, _platform: "linux" });
    void pending.then(() => { settled = true; });
    await ticks();
    spawned.children[0]!.emit("error", killError());
    await ticks();

    expect(settled).toBe(false);
    held.finishKill(UNREAD);
    const result = await pending;

    expect(result.launched).toBe(true);
    expect(result.exitCode).toBeNull();
    expect(result.error).toMatchObject({ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", killed: true });
    expect(result.error?.message).toBe("stdout maxBuffer length exceeded");
    expect(result.treeKill).toEqual(UNREAD);
    expect(terminateProcessTree).toHaveBeenCalledTimes(1);
  });

  it("waits for the timeout kill, through repeated kill errors", async () => {
    const spawned = fakeSpawn({ hang: true });
    vi.mocked(spawn).mockImplementation(spawned.impl);
    const held = killHeldOpenAfterError();

    vi.useFakeTimers();
    try {
      let settled = false;
      const pending = exec("sleep", ["600"], { cwd: "/tmp", timeout: 5000, _platform: "linux" });
      void pending.then(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(5000);
      spawned.children[0]!.emit("error", killError());
      spawned.children[0]!.emit("error", killError());
      await vi.advanceTimersByTimeAsync(0);

      expect(settled).toBe(false);
      held.finishKill(UNREAD);
      const result = await pending;

      expect(result.launched).toBe(true);
      expect(result.exitCode).toBeNull();
      expect(result.error).toMatchObject({ code: "ETIMEDOUT", killed: true });
      expect(result.treeKill).toEqual(UNREAD);
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for the abort kill", async () => {
    const spawned = fakeSpawn({ hang: true });
    vi.mocked(spawn).mockImplementation(spawned.impl);
    const held = killHeldOpenAfterError();
    const controller = new AbortController();

    let settled = false;
    const pending = exec("sleep", ["600"], { cwd: "/tmp", timeout: 600_000, signal: controller.signal, _platform: "linux" });
    void pending.then(() => { settled = true; });
    controller.abort();
    await ticks();

    expect(settled).toBe(false);
    held.finishKill(UNREAD);
    const result = await pending;

    expect(result.launched).toBe(true);
    expect(result.exitCode).toBeNull();
    expect(result.error).toMatchObject({ killed: true, signal: "SIGTERM" });
    expect(result.treeKill).toEqual(UNREAD);
  });

  it("still reports a spawn failure as not launched when an abort raced it", async () => {
    const enoent = Object.assign(new Error("spawn nope ENOENT"), { code: "ENOENT", syscall: "spawn nope" });
    vi.mocked(spawn).mockImplementation(fakeSpawn({ spawnError: enoent }).impl);
    vi.mocked(terminateProcessTree).mockImplementation(() => new Promise(() => {}));
    const controller = new AbortController();

    const pending = exec("nope", [], { cwd: "/tmp", timeout: 600_000, signal: controller.signal, _platform: "linux" });
    controller.abort();
    const result = await pending;

    expect(result.launched).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.error).toBe(enoent);
  });

  it("leaves a kill error with no stop of its own to close", async () => {
    const spawned = fakeSpawn({ hang: true });
    vi.mocked(spawn).mockImplementation(spawned.impl);

    let settled = false;
    const pending = exec("sleep", ["600"], { cwd: "/tmp", timeout: 600_000, _platform: "linux" });
    void pending.then(() => { settled = true; });
    await ticks();
    spawned.children[0]!.emit("error", killError());
    await ticks();

    expect(settled).toBe(false);
    spawned.children[0]!.emit("close", 0, null);
    const result = await pending;

    expect(result.launched).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(terminateProcessTree).not.toHaveBeenCalled();
  });
});

/** Hold the tree kill open until the test releases it. */
function killHeldOpen(): { finishKill: (result: TreeKillResult) => void } {
  const held = { finishKill: (_: TreeKillResult) => {} };
  vi.mocked(terminateProcessTree).mockImplementation(() => new Promise((resolve) => { held.finishKill = resolve; }));
  return held;
}

const OVERFLOW = { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", killed: true };

describe("exec reports the first reason it stopped the command", () => {
  it("keeps overflow when an abort lands during the overflow kill", async () => {
    const spawned = fakeSpawn({ stdout: "x".repeat(32), hang: true });
    vi.mocked(spawn).mockImplementation(spawned.impl);
    const held = killHeldOpen();
    const controller = new AbortController();

    const pending = exec("yes", [], { cwd: "/tmp", timeout: 600_000, maxBuffer: 8, signal: controller.signal, _platform: "linux" });
    await ticks();
    controller.abort();
    spawned.children[0]!.emit("close", null, "SIGTERM");
    await ticks();
    held.finishKill(UNREAD);
    const result = await pending;

    expect(result.error).toMatchObject(OVERFLOW);
    expect(result.error?.message).toBe("stdout maxBuffer length exceeded");
    expect(result.treeKill).toEqual(UNREAD);
    expect(terminateProcessTree).toHaveBeenCalledTimes(1);
  });

  it("keeps overflow when the abort is sent from onData", async () => {
    const spawned = fakeSpawn({ stdout: "x".repeat(32), hang: true });
    vi.mocked(spawn).mockImplementation(spawned.impl);
    const held = killHeldOpen();
    const controller = new AbortController();

    const pending = exec("yes", [], {
      cwd: "/tmp", timeout: 600_000, maxBuffer: 4, signal: controller.signal, _platform: "linux",
      onData: () => controller.abort(),
    });
    await ticks();
    spawned.children[0]!.emit("close", null, "SIGTERM");
    await ticks();
    held.finishKill(UNREAD);
    const result = await pending;

    expect(result.error).toMatchObject(OVERFLOW);
    expect(result.treeKill).toEqual(UNREAD);
    expect(terminateProcessTree).toHaveBeenCalledTimes(1);
  });

  it("keeps overflow when the timeout fires during the overflow kill", async () => {
    const spawned = fakeSpawn({ stdout: "x".repeat(32), hang: true });
    vi.mocked(spawn).mockImplementation(spawned.impl);
    const held = killHeldOpen();

    vi.useFakeTimers();
    try {
      const pending = exec("yes", [], { cwd: "/tmp", timeout: 5000, maxBuffer: 8, _platform: "linux" });
      await vi.advanceTimersByTimeAsync(0);
      expect(terminateProcessTree).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5000);
      spawned.children[0]!.emit("close", null, "SIGTERM");
      await vi.advanceTimersByTimeAsync(0);
      held.finishKill(UNREAD);
      const result = await pending;

      expect(result.error).toMatchObject(OVERFLOW);
      expect(result.treeKill).toEqual(UNREAD);
      expect(terminateProcessTree).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("settles as overflow when the kill ends after an abort, even if the child never closes", async () => {
    const spawned = fakeSpawn({ stdout: "x".repeat(32), hang: true });
    vi.mocked(spawn).mockImplementation(spawned.impl);
    const held = killHeldOpen();
    const controller = new AbortController();

    let settled = false;
    const pending = exec("yes", [], { cwd: "/tmp", timeout: 600_000, maxBuffer: 8, signal: controller.signal, _platform: "linux" });
    void pending.then(() => { settled = true; });
    await ticks();
    controller.abort();
    await ticks();
    expect(settled).toBe(false);

    held.finishKill(UNREAD);
    const result = await pending;

    expect(result.launched).toBe(true);
    expect(result.error).toMatchObject(OVERFLOW);
    expect(result.treeKill).toEqual(UNREAD);
    expect(terminateProcessTree).toHaveBeenCalledTimes(1);
  });

  it("keeps a timeout that came first when output then passes maxBuffer", async () => {
    const spawned = fakeSpawn({ hang: true });
    vi.mocked(spawn).mockImplementation(spawned.impl);
    const held = killHeldOpen();

    vi.useFakeTimers();
    try {
      const pending = exec("sleep", ["600"], { cwd: "/tmp", timeout: 5000, maxBuffer: 8, _platform: "linux" });
      await vi.advanceTimersByTimeAsync(5000);
      spawned.children[0]!.stdout!.emit("data", Buffer.from("x".repeat(32)));
      spawned.children[0]!.emit("close", null, "SIGTERM");
      await vi.advanceTimersByTimeAsync(0);
      held.finishKill(UNREAD);
      const result = await pending;

      expect(result.error).toMatchObject({ code: "ETIMEDOUT", killed: true });
      expect(result.stdout).toBe("");
      expect(terminateProcessTree).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps an abort that came first when output then passes maxBuffer", async () => {
    const spawned = fakeSpawn({ hang: true });
    vi.mocked(spawn).mockImplementation(spawned.impl);
    const held = killHeldOpen();
    const controller = new AbortController();

    const pending = exec("sleep", ["600"], { cwd: "/tmp", timeout: 600_000, maxBuffer: 8, signal: controller.signal, _platform: "linux" });
    await ticks();
    controller.abort();
    spawned.children[0]!.stdout!.emit("data", Buffer.from("x".repeat(32)));
    spawned.children[0]!.emit("close", null, "SIGTERM");
    await ticks();
    held.finishKill(UNREAD);
    const result = await pending;

    expect(result.error).toMatchObject({ killed: true, signal: "SIGTERM" });
    expect(result.error).not.toHaveProperty("code");
    expect(result.stdout).toBe("");
    expect(terminateProcessTree).toHaveBeenCalledTimes(1);
  });
});
