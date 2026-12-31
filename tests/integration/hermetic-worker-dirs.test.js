/**
 * The per-worker directories the hermetic harness creates
 * (tests/hermetic-harness.mjs) exist while the worker runs, belong to that
 * worker alone, and are removed when it exits. Stand-in workers
 * (tests/fixtures/hermetic/) run in child processes so their exit, and two of
 * them sharing a TMPDIR, can be observed.
 *
 * Under vitest a worker is stopped with SIGTERM and its `exit` handler never
 * runs, so the run's globalSetup teardown (tests/setup-hermetic-run.js)
 * removes them. Real vitest runs, each on a TMPDIR of its own, show that.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RUN_ID_ENV, harnessHome, hermeticEnv } from "../hermetic-harness.mjs";
import { removeTempDirSync } from "../temp-dir.mjs";

const ROOT = join(import.meta.dirname, "..", "..");
const FIXTURES = join(import.meta.dirname, "..", "fixtures", "hermetic");
const VITEST = join(ROOT, "node_modules", "vitest", "vitest.mjs");
const WORKER_DIR = /^ndx-(h|test-codex|test-home)-/;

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
    removeTempDirSync(xdg);
  });

  it("keeps the first worker's git config when the second writes different content", () => {
    // One TMPDIR for both: the first passes its own env, the harness's temp
    // TMPDIR included, to the second.
    const status = runFixture("shared-tmpdir-worker.mjs", [], hermeticEnv({ ...process.env, XDG_CONFIG_HOME: xdg }));
    expect(status).toContain("?? .env");
  });
});

/**
 * Run vitest to the end with `tmp` as its temp directory. Resolves with the
 * exit status and output; never rejects on a failing run.
 */
function runVitest(args, { cwd = ROOT, tmp, report }) {
  const env = hermeticEnv({ ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp, NDX_TEST_DIRS_REPORT: report });
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [VITEST, "run", ...args], { cwd, env, windowsHide: true });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, output }));
  });
}

const fixtureRun = (tmp, report) =>
  runVitest(["--config", join(FIXTURES, "vitest.config.mjs"), "worker-dirs"], { tmp, report });

/** Worker temp directories left in `dir`. */
const workerDirsIn = (dir) => readdirSync(dir).filter((name) => WORKER_DIR.test(name));

describe("a real vitest run", () => {
  let tmp;
  /** Directories another run, with another id, left in the same TMPDIR. */
  let foreign;

  beforeEach(() => {
    tmp = realpathSync(mkdtempSync(join(tmpdir(), "ndx-run-dirs-")));
    foreign = ["ndx-h-0123456789ab-x", "ndx-test-codex-0123456789ab-x", "ndx-test-home-0123456789ab-x"];
    for (const name of foreign) mkdirSync(join(tmp, name));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("removes its workers' directories when a root-harness test file ends, and only those", async () => {
    const report = join(tmp, "report.json");
    const { status, output } = await fixtureRun(tmp, report);
    expect(status, output).toBe(0);

    const { runId, dirs } = JSON.parse(readFileSync(report, "utf-8"));
    expect(runId).toMatch(/^[0-9a-f]{12}$/);
    expect(runId).not.toBe(process.env[RUN_ID_ENV]);
    expect(dirs.map((dir) => basename(dir)).every((name) => name.includes(`-${runId}-`))).toBe(true);
    expect(dirs.map((dir) => dirname(dir))).toEqual([tmp, tmp, tmp]);
    expect(dirs.filter((dir) => existsSync(dir))).toEqual([]);
    expect(workerDirsIn(tmp).sort()).toEqual([...foreign].sort());
  });

  it("removes its workers' directories when a package test file ends", async () => {
    const { status, output } = await runVitest(["tests/unit/iac-kinds.test.ts"], {
      cwd: join(ROOT, "packages", "lang-kit"),
      tmp,
      report: join(tmp, "unused.json"),
    });
    expect(status, output).toBe(0);
    expect(output).toMatch(/1 passed/);
    expect(workerDirsIn(tmp).sort()).toEqual([...foreign].sort());
  });

  it("does not disturb a run started at the same time", async () => {
    const reports = [join(tmp, "a.json"), join(tmp, "b.json")];
    const runs = await Promise.all(reports.map((report) => fixtureRun(tmp, report)));
    for (const { status, output } of runs) expect(status, output).toBe(0);

    const [a, b] = reports.map((report) => JSON.parse(readFileSync(report, "utf-8")));
    expect(a.runId).not.toBe(b.runId);
    expect([...a.dirs, ...b.dirs].filter((dir) => existsSync(dir))).toEqual([]);
    expect(workerDirsIn(tmp).sort()).toEqual([...foreign].sort());
  });
});
