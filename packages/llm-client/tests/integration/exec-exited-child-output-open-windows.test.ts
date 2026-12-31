import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { exec } from "../../src/exec.js";
import { describeIncompleteTreeKill } from "../../src/process-tree.js";
import { exitOnStopFile, stopHelpers } from "../helpers/stop-file.js";
import { boundedLifetime } from "../helpers/until-started.js";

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
 * that job. `afterEach` stops it through its stop file, never by its recorded
 * pid: the worker can die on its own once exec closes the pipe, and Windows can
 * then hand that pid to a parallel test's process.
 */
describe("exec timeout after the command exited, output still open — Windows path", () => {
  let dir: string;
  const TIMEOUT_MS = 1000;
  const TICK_MS = 100;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "exec-exited-output-open-"));
    // Records its pid, then each tick checks for its stop file, writes a stdout
    // line through the pipe it inherited from its parent, and counts the tick
    // in beat.txt for cleanup to watch.
    await writeFile(
      join(dir, "worker.js"),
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
  });

  afterEach(async () => {
    try {
      await stopHelpers(dir, readBeat, { quietMs: 3 * TICK_MS });
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  function readBeat(): string | null {
    try {
      return readFileSync(join(dir, "beat.txt"), "utf-8");
    } catch {
      return null;
    }
  }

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
