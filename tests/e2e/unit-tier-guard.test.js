/**
 * The unit-tier guard end to end: a nested vitest run of the fixture unit tier
 * in tests/fixtures/unit-tier-guard/, under the real setup file and the
 * fixture's own register. Each fixture file states what it expects.
 *
 * In-process refusals (spawn, listen, network, sleep) are covered call by call
 * in tests/unit/unit-tier-guard.test.js; this file covers what only a real run
 * shows: the failure reaches vitest's report, a refused spawn the code under
 * test swallows still fails, a registered file passes, and a register row a
 * complete run never needed fails as stale. A second fixture,
 * tests/fixtures/unit-tier-guard-leak/, runs files in path order in one shared
 * worker, each leaker leaving work that the next file sets off by resolving a
 * promise: the failure names the file that started the work.
 *
 * @see TESTING.md#unit-tier-guard
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compare, rewriteRows, summarise } from "../../scripts/unit-tier-register.mjs";
import { removeTempDirSync } from "../temp-dir.mjs";

const ROOT = join(import.meta.dirname, "../..");
const FIXTURE = join(ROOT, "tests", "fixtures", "unit-tier-guard");
const LEAK_FIXTURE = join(ROOT, "tests", "fixtures", "unit-tier-guard-leak");
const LEAK_REL = "tests/fixtures/unit-tier-guard-leak/tests";
const VITEST_BIN = join(ROOT, "node_modules", "vitest", "vitest.mjs");
/** Hang guardrail for the nested run; a reading at it means the run was killed. */
const FIXTURE_SPAWN_TIMEOUT_MS = 60_000;

let out;
/** @type {Map<string, { status: string, message: string, failures: string[] }>} */
let byFile;
/** The leak fixture's results, keyed by path under its tests/ (`unit/b-runs.case.js`). */
let leakByFile;
/** The leak fixture's recording, one parsed JSON line each. */
let leakRecording;

/**
 * Run a fixture's vitest config and return its results, keyed by path under
 * the fixture's `tests/<tier>/` (`strip` names how much of the path to drop).
 */
function runFixture(dir, strip, label, env = {}) {
  const report = join(out, `${label}.json`);
  const fullEnv = { ...process.env, NDX_UNIT_TIER_REGISTER: join(dir, "register.md"), ...env };
  if (!env.NDX_UNIT_TIER_RECORD) delete fullEnv.NDX_UNIT_TIER_RECORD;
  const result = spawnSync(
    process.execPath,
    [VITEST_BIN, "run", "--config", join(dir, "vitest.config.mjs"), "--root", dir, "--reporter=json", `--outputFile=${report}`],
    { cwd: dir, encoding: "utf-8", env: fullEnv, timeout: FIXTURE_SPAWN_TIMEOUT_MS },
  );
  expect(result.error, `nested vitest (${label}) did not finish within ${FIXTURE_SPAWN_TIMEOUT_MS} ms`).toBeUndefined();
  const files = new Map();
  for (const file of JSON.parse(readFileSync(report, "utf-8")).testResults) {
    files.set(file.name.split("\\").join("/").replace(strip, ""), {
      status: file.status,
      message: file.message ?? "",
      failures: file.assertionResults.flatMap((a) => a.failureMessages ?? []),
    });
  }
  return files;
}

beforeAll(() => {
  out = mkdtempSync(join(tmpdir(), "unit-tier-guard-e2e-"));
  byFile = runFixture(FIXTURE, /^.*\/tests\/unit\//, "report");
  leakByFile = runFixture(LEAK_FIXTURE, /^.*\/unit-tier-guard-leak\/tests\//, "leak");
  const log = join(out, "leak-record.jsonl");
  runFixture(LEAK_FIXTURE, /^.*\/unit-tier-guard-leak\/tests\//, "leak-record", { NDX_UNIT_TIER_RECORD: log });
  leakRecording = readFileSync(log, "utf-8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
});

afterAll(() => {
  if (out) removeTempDirSync(out);
});

const lookup = (files, name) => {
  const r = files.get(name);
  expect(r, `no result for ${name}; got ${[...files.keys()].join(", ")}`).toBeDefined();
  return { ...r, text: [r.message, ...r.failures].join("\n") };
};
const result = (name) => lookup(byFile, name);
const leakResult = (name) => lookup(leakByFile, name);

describe("unit-tier guard in a real run", () => {
  it("fails a unit test that starts a process, naming the rule and the way out", () => {
    const r = result("spawns.case.js");
    expect(r.status).toBe("failed");
    expect(r.text).toMatch(/Unit-tier rule: a test in tests\/unit\/ must not spawn a process \(spawns-process/);
    expect(r.text).toMatch(/Move the test to tests\/integration\//);
  });

  it("fails a git spawn even when the code under test swallows the refusal", () => {
    const r = result("swallowed.case.js");
    expect(r.status).toBe("failed");
    expect(r.text).toMatch(/must not spawn a process \(here git\) \(spawns-git: execFileSync\(git --version\)\)/);
  });

  it("fails an awaited real sleep", () => {
    const r = result("sleeps.case.js");
    expect(r.status).toBe("failed");
    expect(r.text).toMatch(/must not wait on a real sleep \(sleeps: 1 ms, never cancelled\)/);
  });

  it("fails a promise-settling timer a beforeAll never cancels, at the end of the file", () => {
    const r = result("hook-sleep.case.js");
    expect(r.status).toBe("failed");
    expect(r.text).toMatch(/sleeps: 1 ms, never cancelled/);
  });

  it("passes a limit that ran out and was cancelled by the file's own afterEach", () => {
    expect(result("limit.case.js").status).toBe("passed");
  });

  it("keeps a sleeps row whose file's own code writes a wait the run never reached", () => {
    expect(result("code-wait.case.js").status).toBe("passed");
  });

  it("passes a test that reads and writes under its own temp directory", () => {
    expect(result("temp-dir.case.js").status).toBe("passed");
  });

  it("passes a registered file doing what its row allows", () => {
    expect(result("registered.case.js").status).toBe("passed");
  });

  it("fails a register row that a complete, passing run never needed", () => {
    const r = result("stale.case.js");
    expect(r.status).toBe("failed");
    expect(r.text).toMatch(/lists tests\/fixtures\/unit-tier-guard\/tests\/unit\/stale\.case\.js for sleeps.*Remove the row/s);
  });

  it("does not call a row stale when the offending test was skipped", () => {
    expect(result("stale-skipped.case.js").status).toBe("passed");
  });

  it("blames the file itself, as a unit test to move, for its own spawn", () => {
    const r = result("spawns.case.js");
    expect(r.text).toMatch(/tests\/unit\/spawns\.case\.js is a unit test/);
    expect(r.text).not.toMatch(/started it|not known/);
  });

  it("calls the starter of a spawn in top-level code unknown, naming the file only as the one running", () => {
    const r = result("top-level.case.js");
    expect(r.status).toBe("failed");
    expect(r.text).toMatch(/must not spawn a process \(spawns-process/);
    expect(r.text).toMatch(/while tests\/fixtures\/unit-tier-guard\/tests\/unit\/top-level\.case\.js was running, and the file that started it is not known/);
    expect(r.text).toMatch(/top-level code or imports.*or work an earlier file in the same worker left running/s);
    expect(r.text).not.toMatch(/is a unit test/);
  });
});

describe("unit-tier guard: work one file leaves for the next in a shared worker", () => {
  const owner = (name) => `${LEAK_REL}/${name}`;

  it("fails the running file for a spawn an integration file left, naming the integration file to fix", () => {
    expect(leakResult("integration/a-leaks.case.js").status).toBe("passed");
    const r = leakResult("unit/b-runs.case.js");
    expect(r.status).toBe("failed");
    expect(r.text).toMatch(/must not spawn a process \(spawns-process/);
    expect(r.text).toContain(`${owner("integration/a-leaks.case.js")} started it, and it ran while ${owner("unit/b-runs.case.js")} was running`);
    expect(r.text).toContain(`Fix ${owner("integration/a-leaks.case.js")}:`);
    expect(r.text).not.toMatch(/is a unit test|Move the test/);
  });

  it("fails a registered running file for a spawn and a timer a unit file left, without counting them as its own", () => {
    expect(leakResult("unit/c-leaks.case.js").status).toBe("passed");
    const r = leakResult("unit/d-runs.case.js");
    expect(r.status).toBe("failed");
    const leaker = owner("unit/c-leaks.case.js");
    expect(r.failures).toHaveLength(2);
    expect(r.failures[0]).toMatch(/spawns-process: spawnSync/);
    expect(r.failures[1]).toMatch(/sleeps: 1 ms, never cancelled/);
    for (const failure of r.failures) {
      expect(failure).toContain(`${leaker} started it`);
      expect(failure).toContain(`Fix ${leaker}:`);
    }
    expect(r.text).not.toMatch(/KEPT-ALIVE/);
  });

  it("records a leaked call with its owner, and the recorder reports it as a leak with no row", () => {
    const leaked = leakRecording.filter((rec) => rec.reason);
    expect(leaked.map(({ file, owner, reason }) => ({ file, owner, reason }))).toEqual([
      { file: owner("unit/b-runs.case.js"), owner: owner("integration/a-leaks.case.js"), reason: "spawns-process" },
      { file: owner("unit/d-runs.case.js"), owner: owner("unit/c-leaks.case.js"), reason: "spawns-process" },
      { file: owner("unit/d-runs.case.js"), owner: owner("unit/c-leaks.case.js"), reason: "sleeps" },
    ]);
    const summary = summarise(leakRecording.map((rec) => JSON.stringify(rec)).join("\n"));
    const fixtureFiles = ["integration/a-leaks.case.js", "unit/b-runs.case.js", "unit/c-leaks.case.js", "unit/d-runs.case.js"].map(owner);
    for (const file of fixtureFiles) expect([...(summary.files.get(file)?.reasons ?? [])]).toEqual([]);
    expect(summary.leaks).toHaveLength(3);
    expect(summary.leaks.map(({ owner: o, file, reason }) => ({ file, owner: o, reason }))).toEqual(leaked.map(({ file, owner: o, reason }) => ({ file, owner: o, reason })));
    const diff = compare(summary, [], process.platform);
    expect(diff.unregistered).toEqual([]);
    expect(rewriteRows([], diff, summary, process.platform)).toEqual([]);
  });
});
