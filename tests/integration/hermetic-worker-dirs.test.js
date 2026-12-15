/**
 * The per-worker directories the hermetic harness creates
 * (tests/hermetic-harness.mjs) exist while the worker runs, belong to that
 * worker alone, and are removed when it exits. Stand-in workers
 * (tests/fixtures/hermetic/) run in child processes so their exit, and two of
 * them sharing a TMPDIR, can be observed.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { harnessHome, hermeticEnv } from "../hermetic-harness.mjs";

const FIXTURES = join(import.meta.dirname, "..", "fixtures", "hermetic");

/** Run a stand-in worker to completion and return its stdout. */
function runFixture(name, args = [], env = hermeticEnv()) {
  return execFileSync(process.execPath, [join(FIXTURES, name), ...args], { env, encoding: "utf-8", windowsHide: true });
}

describe("per-worker harness directories", () => {
  it("gives the worker an empty CODEX_HOME of its own and removes it on exit", () => {
    const report = JSON.parse(runFixture("worker-dirs.mjs"));
    expect(report.codexHomeExists).toBe(true);
    expect(report.codexHome).not.toBe(process.env.CODEX_HOME);
    expect(existsSync(report.codexHome)).toBe(false);
  });

  it("writes the worker's git config inside its own harness root and removes it on exit", () => {
    const report = JSON.parse(runFixture("worker-dirs.mjs"));
    expect(report.gitConfigExists).toBe(true);
    expect(report.gitConfig).not.toBe(process.env.GIT_CONFIG_GLOBAL);
    const root = dirname(dirname(report.gitConfig));
    expect(basename(root)).toMatch(/^ndx-h-/);
    expect(dirname(root)).toBe(realpathSync(report.tmpdir));
    expect(existsSync(root)).toBe(false);
  });
});

describe("two harness instances on one TMPDIR", () => {
  let xdg;

  beforeEach(() => {
    // The ignore file both instances see, made here rather than read from the
    // machine: git falls back to it whenever core.excludesFile is unset.
    xdg = mkdtempSync(join(harnessHome().tmp, "ndx-shared-xdg-"));
    mkdirSync(join(xdg, "git"));
    writeFileSync(join(xdg, "git", "ignore"), ".env\n");
  });

  afterEach(() => {
    rmSync(xdg, { recursive: true, force: true });
  });

  it("keeps the first worker's git config when the second writes different content", () => {
    // One TMPDIR for both: the first passes its own env, the harness's temp
    // TMPDIR included, to the second.
    const status = runFixture("shared-tmpdir-worker.mjs", [], hermeticEnv({ ...process.env, XDG_CONFIG_HOME: xdg }));
    expect(status).toContain("?? .env");
  });
});
