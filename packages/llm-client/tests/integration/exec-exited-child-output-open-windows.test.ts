import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { removeTempDir } from "../../../../tests/temp-dir.mjs";
import { exec } from "../../src/exec.js";
import { describeIncompleteTreeKill } from "../../src/process-tree.js";
import { exitOnStopFile, stopHelpers } from "../helpers/stop-file.js";
import { boundedLifetime, untilStarted } from "../helpers/until-started.js";

/**
 * Windows: a timeout that finds the command already exited, while a process it
 * started still holds its stdout, must not report the tree as stopped.
 *
 * Windows has no process group to probe, so nothing finds or stops that worker
 * here; the kill used to report `complete` all the same. No shell: node starts
 * the worker with inherited stdio and exits, so this runs on every OS, with
 * `_platform: "win32"` choosing the Windows path.
 *
 * The worker is spawned `detached`. On native Windows libuv puts every
 * non-detached child into the parent's job object with KILL_ON_JOB_CLOSE, so
 * the worker would die with its node parent and close the pipe before the
 * timeout (see exec-timeout-tree-kill.test.ts). `detached` keeps it out of
 * that job. `afterEach` stops every attempt's worker through its stop file,
 * never by its recorded pid: the worker can die on its own once exec closes the
 * pipe, and Windows can then hand that pid to a parallel test's process.
 */
describe("exec timeout after the command exited, output still open — Windows path", () => {
  /** The conclusive attempt's directory; every attempt's is in `dirs`, for cleanup. */
  let dir: string;
  let dirs: string[] = [];
  const TIMEOUT_MS = 1000;
  const TICK_MS = 100;
  /**
   * A slow host can start node too late (twice in a row: parent, then worker)
   * for the worker to record its pid and first tick inside TIMEOUT_MS. That
   * attempt is inconclusive, so it gets one more, in a fresh directory. Both
   * windows leave 12 s of the 16 s limit for the kills and cleanup.
   */
  const WINDOWS_MS = [TIMEOUT_MS, 3000];

  async function freshDir(): Promise<string> {
    const created = await mkdtemp(join(tmpdir(), "exec-exited-output-open-"));
    dirs.push(created);
    // Records its pid, then each tick checks for its stop file, writes a stdout
    // line through the pipe it inherited from its parent, and counts the tick
    // in beat.txt for cleanup to watch.
    await writeFile(
      join(created, "worker.js"),
      [
        "const fs = require('fs');",
        "const path = require('path');",
        boundedLifetime(),
        "fs.writeFileSync(path.join(__dirname, 'pid.txt'), String(process.pid));",
        "let n = 0;",
        "setInterval(() => {",
        `  ${exitOnStopFile()}`,
        "  fs.writeFileSync(path.join(__dirname, 'beat.txt'), String(++n));",
        "  process.stdout.write(`tick ${n}\\n`);",
        `}, ${TICK_MS});`,
      ].join("\n"),
      "utf-8",
    );
    return created;
  }

  beforeEach(async () => {
    dirs = [];
    dir = await freshDir();
  });

  afterEach(async () => {
    // Every directory gets a stop and then a removal attempt, whatever failed
    // before; the first failure is reported at the end.
    const failures: unknown[] = [];
    for (const each of dirs) {
      try {
        await stopHelpers(each, () => readBeat(each), { quietMs: 3 * TICK_MS });
      } catch (error) {
        failures.push(error);
      }
      try {
        await removeTempDir(each);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) throw failures[0];
  });

  function readBeat(from: string): string | null {
    try {
      return readFileSync(join(from, "beat.txt"), "utf-8");
    } catch {
      return null;
    }
  }

  function readPid(from = dir): number | null {
    try {
      const pid = Number.parseInt(readFileSync(join(from, "pid.txt"), "utf-8").trim(), 10);
      return Number.isInteger(pid) ? pid : null;
    } catch {
      return null;
    }
  }

  it("reports the kill as not complete, without claiming a signal", async () => {
    const parent = [
      "const { spawn } = require('child_process');",
      "const path = require('path');",
      "spawn(process.execPath, [path.join(process.cwd(), 'worker.js')], { stdio: 'inherit', detached: true }).unref();",
    ].join("\n");

    // Runs once more, in a fresh directory, only when the worker had not
    // recorded its pid and first tick.
    let attempts = 0;
    const { outcome: result } = await untilStarted({
      windowsMs: WINDOWS_MS,
      attempt: async (timeout) => {
        if (attempts++ > 0) dir = await freshDir();
        return exec(process.execPath, ["-e", parent], { cwd: dir, timeout, _platform: "win32" });
      },
      started: (outcome) => readPid() !== null && outcome.stdout.includes("tick 1"),
    });

    expect(result.exitCode).toBe(null);
    // Not vacuous: the worker ran and wrote through the inherited stdout.
    expect(readPid()).not.toBe(null);
    expect(result.stdout).toContain("tick 1");

    expect(result.treeKill).toMatchObject({ complete: false, exitedWithOutputOpen: true });
    const warning = describeIncompleteTreeKill(result.treeKill);
    expect(warning).not.toBeNull();
    expect(warning).not.toContain("signalled");
  }, TIMEOUT_MS + 15_000);
});
