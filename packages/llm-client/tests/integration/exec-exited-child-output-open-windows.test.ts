import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { exec } from "../../src/exec.js";
import { describeIncompleteTreeKill } from "../../src/process-tree.js";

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
 * that job; `afterEach` still kills it by its recorded pid.
 */
describe("exec timeout after the command exited, output still open — Windows path", () => {
  let dir: string;
  const TIMEOUT_MS = 1000;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "exec-exited-output-open-"));
    // Records its pid, then writes a stdout line every 100ms through the pipe it
    // inherited from its parent.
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
    if (pid !== null) {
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

  it("reports the kill as not complete, without claiming a signal", async () => {
    const parent = [
      "const { spawn } = require('child_process');",
      "const path = require('path');",
      "spawn(process.execPath, [path.join(process.cwd(), 'worker.js')], { stdio: 'inherit', detached: true }).unref();",
    ].join("\n");

    const result = await exec(process.execPath, ["-e", parent], { cwd: dir, timeout: TIMEOUT_MS, _platform: "win32" });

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
