import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { terminateProcessTree } from "../../src/process-tree.js";

/**
 * The freeze path with a root that leads a process group of its own, as `exec`
 * spawns it, and a grandchild that started a SEPARATE group. Freezing and
 * killing the root's group cannot reach the grandchild; only the process table,
 * read while the group is stopped, can.
 *
 * The grandchild inherits the root's stdout pipe, so the pipe ends only once
 * both have exited: a surviving grandchild holds it open and the test fails on
 * vitest's timeout. After that the grandchild is dead but may wait a moment to
 * be reaped by init, so its pid is probed until it is gone.
 *
 * POSIX only: Windows kills by `taskkill /T` and has no freeze.
 */
const LOOKUPS = [
  { name: "ps available", refusePs: false },
  { name: "ps refused", refusePs: true },
] as const;

/**
 * Whether this host runs `ps` at all. A sandbox (an assistant's own, or a hench
 * gate on macOS) may refuse it, and then the "available" case reads as refused.
 */
const hostPsRuns = process.platform !== "win32" && spawnSync("ps", ["-A", "-o", "pid="]).status === 0;

/** ps refused the way a sandbox refuses it; anything else is the real spawn. */
const refusingPs = ((command: string, ...rest: unknown[]) => {
  if (command === "ps") throw Object.assign(new Error("spawn ps EPERM"), { code: "EPERM" });
  return (spawn as (...a: unknown[]) => ChildProcess)(command, ...rest);
}) as typeof spawn;

describe.skipIf(process.platform === "win32").each(LOOKUPS)("freeze kill of a detached root — $name", ({ refusePs }) => {
  let root: ChildProcess;
  let grandchildPid: number;

  beforeEach(async () => {
    const grandchild = "setInterval(() => {}, 1000);";
    const middle = [
      'const { spawn } = require("child_process");',
      `const g = spawn(process.execPath, ["-e", ${JSON.stringify(grandchild)}], { stdio: ["ignore", "inherit", "ignore"], detached: true });`,
      "process.stdout.write(String(g.pid));",
      "setInterval(() => {}, 1000);",
    ].join("\n");
    root = spawn(process.execPath, ["-e", middle], { stdio: ["ignore", "pipe", "ignore"], detached: true });
    const [chunk] = (await once(root.stdout!, "data")) as [Buffer];
    grandchildPid = Number(chunk.toString());
  });

  afterEach(() => {
    for (const pid of [grandchildPid, root.pid]) {
      try {
        process.kill(pid!, "SIGKILL");
      } catch {
        // Gone, as the test asserts.
      }
    }
  });

  it("finds and kills the grandchild that left the root's group", async () => {
    expect(Number.isInteger(grandchildPid)).toBe(true);
    const pipeEnded = once(root.stdout!, "end");

    const result = await terminateProcessTree(root, { freeze: true, ...(refusePs ? { spawnImpl: refusingPs } : {}) });

    await pipeEnded;
    await vi.waitFor(() => expect(() => process.kill(grandchildPid, 0)).toThrow(), { timeout: 10_000 });
    expect(result.table).toBe("read");
    if (process.platform !== "darwin" || (!refusePs && hostPsRuns)) {
      // ps, or /proc on Linux (read before ps), carries state.
      expect(result).toMatchObject({ failedLookups: [], complete: true });
    } else {
      // lsof (or pgrep) found it, but lists no state: the stop is not confirmed.
      expect(result.failedLookups[0]).toMatchObject({ command: "ps -A -o pid=,ppid=,state=" });
      expect(result).toMatchObject({ stateKnown: false, complete: false });
    }
  });
});
