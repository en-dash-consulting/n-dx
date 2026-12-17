import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { terminateProcessTree } from "../../src/process-tree.js";

/**
 * With `ps` refused — as a macOS sandbox refuses to exec it, being setuid — a
 * tree kill still finds a descendant that started a process group of its own.
 *
 * Only `ps` is refused, through the injected spawn; every other command runs
 * for real, so the fallback that answers is the host's own: lsof (or pgrep) on
 * macOS, /proc on Linux, which is read before `ps` is ever tried.
 *
 * The root is spawned WITHOUT a group of its own and the grandchild WITH one, so
 * neither a group signal nor the root's death reaches the grandchild: only the
 * process table can. That is the case a refused `ps` used to lose.
 *
 * No clock decides the verdict. The grandchild inherits the root's stdout pipe,
 * so the pipe ends only once both have exited; a surviving grandchild holds it
 * open and the test fails on vitest's timeout.
 *
 * POSIX only: Windows kills by `taskkill /T` and reads no table.
 */
const POLICIES = [
  { name: "sweep", freeze: false },
  { name: "freeze-verify-kill", freeze: true },
] as const;

describe.skipIf(process.platform === "win32").each(POLICIES)("tree kill with ps refused — $name", ({ freeze }) => {
  let root: ChildProcess;
  let grandchildPid: number;

  /** ps refused the way a sandbox refuses it; anything else is the real spawn. */
  const refusePs = ((command: string, ...rest: unknown[]) => {
    if (command === "ps") throw Object.assign(new Error("spawn ps EPERM"), { code: "EPERM" });
    return (spawn as (...a: unknown[]) => ChildProcess)(command, ...rest);
  }) as typeof spawn;

  beforeEach(async () => {
    const grandchild = "setInterval(() => {}, 1000);";
    const middle = [
      'const { spawn } = require("child_process");',
      `const g = spawn(process.execPath, ["-e", ${JSON.stringify(grandchild)}], { stdio: ["ignore", "inherit", "ignore"], detached: true });`,
      "process.stdout.write(String(g.pid));",
      "setInterval(() => {}, 1000);",
    ].join("\n");
    root = spawn(process.execPath, ["-e", middle], { stdio: ["ignore", "pipe", "ignore"] });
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

  it("finds and kills the grandchild that left the group, and says ps failed", async () => {
    expect(Number.isInteger(grandchildPid)).toBe(true);
    const pipeEnded = once(root.stdout!, "end");

    const result = await terminateProcessTree(root, { spawnImpl: refusePs, freeze });

    await pipeEnded;
    expect(result.table).toBe("read");
    if (process.platform === "darwin") {
      expect(result.failedLookups[0]).toEqual({ command: "ps -A -o pid=,ppid=,state=", reason: "EPERM" });
      // lsof and pgrep list no state, so the kill does not claim a confirmed stop.
      expect(result).toMatchObject({ stateKnown: false, complete: false });
    }
  });
});
