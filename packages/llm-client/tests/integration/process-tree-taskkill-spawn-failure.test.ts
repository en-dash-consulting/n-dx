import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describeIncompleteTreeKill, terminateProcessTree } from "../../src/process-tree.js";

/**
 * A taskkill that cannot start is reported, not counted as success.
 *
 * Real Node does not throw from `spawn()` for a missing binary: it emits
 * `error` and then `close` with a negative code. The injected spawn really
 * spawns a nonexistent absolute path with taskkill's own arguments, so the
 * event order is the host's, not a fake's. The child is a real long-lived
 * node process, spawned without a shell, so this runs on every OS.
 */
describe("tree kill on Windows when taskkill cannot start", () => {
  let child: ChildProcess;
  const missing = join(tmpdir(), "ndx-nonexistent", "taskkill-missing");
  const spawnMissing = ((_command: string, args: string[], options: object) =>
    spawn(missing, args, options)) as unknown as typeof spawn;

  beforeEach(() => {
    child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  });

  afterEach(() => {
    try {
      process.kill(child.pid!, "SIGKILL");
    } catch {
      // Gone, as the test asserts.
    }
  });

  it("returns an incomplete result naming the taskkill that failed, and stops the child", async () => {
    const result = await terminateProcessTree(child, {
      platform: "win32",
      spawnImpl: spawnMissing,
      forceKillTimeoutMs: 2000,
    });

    expect(result).toMatchObject({ complete: false, treeWalkFailed: true });
    expect(result.failedLookups).toEqual([
      { command: `taskkill /PID ${child.pid} /T /F`, reason: "ENOENT" },
    ]);
    expect(describeIncompleteTreeKill(result)).not.toBeNull();
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  });
});
