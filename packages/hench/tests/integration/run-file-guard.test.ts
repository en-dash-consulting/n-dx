/**
 * The run-file guard fails a test file that leaves a run's events file or run
 * log open, and passes one that closes them.
 *
 * Runs a nested vitest on a fixture that opens both files the way hench does
 * and then closes them, closes them in its last hook, or leaks them.
 *
 * @see tests/setup-run-file-guard.ts
 */
import { describe, it, expect, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

const PKG = join(import.meta.dirname, "../..");
const FIXTURE = join(PKG, "tests/fixtures/run-file-guard");
const VITEST = join(PKG, "node_modules/vitest/vitest.mjs");

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeTempDirSync(d);
});

function runFixture(mode: "close" | "late-close" | "leak" | "module-leak") {
  const dir = mkdtempSync(join(tmpdir(), "run-file-guard-"));
  dirs.push(dir);
  const run = spawnSync(process.execPath, [VITEST, "run", "--config", join(FIXTURE, "vitest.config.mjs")], {
    cwd: FIXTURE,
    env: { ...process.env, RUN_FILE_GUARD_MODE: mode, RUN_FILE_GUARD_DIR: dir },
    encoding: "utf-8",
    windowsHide: true,
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

describe("setup-run-file-guard", () => {
  it("fails the file that leaves a run's events file and run log open, naming both", () => {
    const run = runFixture("leak");
    expect(run.status, run.output).toBe(1);
    expect(run.output).toMatch(/run-files\.fixture\.ts left 2 run file\(s\) open/);
    expect(run.output).toMatch(/run-1\.events\.jsonl/);
    expect(run.output).toMatch(/\.run-logs[\\/]run-1\.log/);
  }, 60_000);

  it("fails the file that leaves a run file opened at module scope open, naming it", () => {
    const run = runFixture("module-leak");
    expect(run.status, run.output).toBe(1);
    expect(run.output).toMatch(/run-files\.fixture\.ts left 1 run file\(s\) open/);
    expect(run.output).toMatch(/module\.events\.jsonl/);
  }, 60_000);

  it("passes the file once it closes them", () => {
    const run = runFixture("close");
    expect(run.status, run.output).toBe(0);
  }, 60_000);

  it("waits for streams the file ended in its last hook", () => {
    const run = runFixture("late-close");
    expect(run.status, run.output).toBe(0);
  }, 60_000);
});
