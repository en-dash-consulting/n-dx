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
