/**
 * The unit-tier guard end to end: a nested vitest run of the fixture unit tier
 * in tests/fixtures/unit-tier-guard/, under the real setup file and the
 * fixture's own register. Each fixture file states what it expects.
 *
 * In-process refusals (spawn, listen, network, sleep) are covered call by call
 * in tests/unit/unit-tier-guard.test.js; this file covers what only a real run
 * shows: the failure reaches vitest's report, a refused spawn the code under
 * test swallows still fails, a registered file passes, and a register row a
 * complete run never needed fails as stale.
 *
 * @see TESTING.md#unit-tier-guard
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeTempDirSync } from "../temp-dir.mjs";

const ROOT = join(import.meta.dirname, "../..");
const FIXTURE = join(ROOT, "tests", "fixtures", "unit-tier-guard");
const VITEST_BIN = join(ROOT, "node_modules", "vitest", "vitest.mjs");
/** Hang guardrail for the nested run; a reading at it means the run was killed. */
const FIXTURE_SPAWN_TIMEOUT_MS = 60_000;

let out;
/** @type {Map<string, { status: string, message: string, failures: string[] }>} */
const byFile = new Map();

beforeAll(() => {
  out = mkdtempSync(join(tmpdir(), "unit-tier-guard-e2e-"));
  const report = join(out, "report.json");
  const env = { ...process.env, NDX_UNIT_TIER_REGISTER: join(FIXTURE, "register.md") };
  delete env.NDX_UNIT_TIER_RECORD;
  const result = spawnSync(
    process.execPath,
    [VITEST_BIN, "run", "--config", join(FIXTURE, "vitest.config.mjs"), "--root", FIXTURE, "--reporter=json", `--outputFile=${report}`],
    { cwd: FIXTURE, encoding: "utf-8", env, timeout: FIXTURE_SPAWN_TIMEOUT_MS },
  );
  expect(result.error, `nested vitest did not finish within ${FIXTURE_SPAWN_TIMEOUT_MS} ms`).toBeUndefined();
  for (const file of JSON.parse(readFileSync(report, "utf-8")).testResults) {
    const name = file.name.split("\\").join("/").replace(/^.*\/tests\/unit\//, "");
    byFile.set(name, {
      status: file.status,
      message: file.message ?? "",
      failures: file.assertionResults.flatMap((a) => a.failureMessages ?? []),
    });
  }
});

afterAll(() => {
  if (out) removeTempDirSync(out);
});

const result = (name) => {
  const r = byFile.get(name);
  expect(r, `no result for ${name}; got ${[...byFile.keys()].join(", ")}`).toBeDefined();
  return { ...r, text: [r.message, ...r.failures].join("\n") };
};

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
});
