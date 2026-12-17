import { it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { exec } from "../../src/exec.js";
import { describeIncompleteTreeKill } from "../../src/process-tree.js";
import { describeEachNeedsPosixShell } from "../helpers/posix-shell.js";

/**
 * A timeout must stop a background worker whose shell has already exited.
 *
 * `sh -c 'node worker.js &'` exits at once, but the worker inherits its stdout,
 * so exec sees `exit` and never `close`, and its timeout fires with the direct
 * child already gone. The tree kill used to read that as "nothing to do",
 * report `complete`, and leave the worker writing. Without job control the
 * worker stays in the shell's process group, which is what the kill now probes.
 *
 * POSIX only: Windows has no process group to probe, and its exited-child case
 * is handled separately.
 */
const POLICIES = [
  { name: "default sweep", freeze: false },
  { name: "freeze-verify-kill (BETA)", freeze: true },
] as const;

describeEachNeedsPosixShell(POLICIES)("exec timeout after the shell exited — $name", ({ freeze }) => {
  let dir: string;
  const TIMEOUT_MS = 1000;
  /** The timeout, plus the kill's own SIGTERM and SIGKILL waits (5s each at most). */
  const TEST_BUDGET_MS = TIMEOUT_MS + 15_000;
  /** Bounded wait for a killed pid to finish exiting: 80 polls of 25ms, 2s at most. */
  const EXIT_POLLS = 80;
  const EXIT_POLL_MS = 25;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "exec-exited-leader-"));
    // Records its pid, then writes a stdout line every 100ms through the pipe it
    // inherited from the shell.
    await writeFile(
      join(dir, "worker.js"),
      [
        "const fs = require('fs');",
        "const path = require('path');",
        "fs.writeFileSync(path.join(__dirname, 'pid.txt'), String(process.pid));",
        "let n = 0;",
        "setInterval(() => process.stdout.write(`tick ${++n}\\n`), 100);",
      ].join("\n"),
      "utf-8",
    );
  });

  afterEach(async () => {
    const pid = readPid();
    if (pid !== null && isAlive(pid)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // already gone
      }
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  function readPid(): number | null {
    try {
      const pid = Number.parseInt(readFileSync(join(dir, "pid.txt"), "utf-8").trim(), 10);
      return Number.isInteger(pid) ? pid : null;
    } catch {
      return null;
    }
  }

  function isAlive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  it.skipIf(process.platform === "win32")("kills the worker and reports the kill as not complete", async () => {
    const result = await exec("sh", ["-c", "node worker.js &"], { cwd: dir, timeout: TIMEOUT_MS, freeze });

    expect(result.exitCode).toBe(null);
    // Not vacuous: the worker ran and wrote through the inherited stdout.
    const pid = readPid();
    expect(pid).not.toBe(null);
    expect(result.stdout).toContain("tick 1");

    expect(result.treeKill).toMatchObject({ complete: false, leaderExited: true });

    // The kill resolves once probing the group fails, but on macOS a killed
    // process leaves its group before its pid stops answering (`ps` shows it
    // exiting, `E`). So wait briefly for the exit to finish; a worker that
    // survived the kill still answers after the wait and fails here.
    for (let poll = 0; poll < EXIT_POLLS && isAlive(pid!); poll++) {
      await new Promise((resolve) => setTimeout(resolve, EXIT_POLL_MS));
    }
    expect(isAlive(pid!)).toBe(false);
  }, TEST_BUDGET_MS);

  /**
   * A worker started `detached` is in a process group of its own, so the exited
   * parent's group is empty while the worker still holds its stdout. Nothing
   * can find it: the kill must say so, not report success.
   */
  it.skipIf(process.platform === "win32")("reports a worker outside the group as not stopped, without claiming a signal", async () => {
    await writeFile(
      join(dir, "launcher.js"),
      [
        "const { spawn } = require('child_process');",
        "const path = require('path');",
        "spawn(process.execPath, [path.join(__dirname, 'worker.js')], { detached: true, stdio: 'inherit' }).unref();",
      ].join("\n"),
      "utf-8",
    );

    const result = await exec(process.execPath, ["launcher.js"], { cwd: dir, timeout: TIMEOUT_MS, freeze });

    const pid = readPid();
    try {
      expect(result.exitCode).toBe(null);
      // Not vacuous: the worker ran and wrote through the inherited stdout.
      expect(pid).not.toBe(null);
      expect(result.stdout).toContain("tick 1");

      expect(result.treeKill).toMatchObject({ complete: false, outputHeldOutsideGroup: true });
      const warning = describeIncompleteTreeKill(result.treeKill);
      expect(warning).not.toBe(null);
      expect(warning).not.toContain("signalled");
      // Nothing could reach it, so it is still running.
      expect(isAlive(pid!)).toBe(true);
    } finally {
      if (pid !== null && isAlive(pid)) process.kill(pid, "SIGKILL");
    }
  }, TEST_BUDGET_MS);
});
