import { describe, expect, it } from "vitest";
import {
  FINDING_LIST_CAP,
  REDUNDANT_CLUSTERS_PER_ZONE_CAP,
  TESTS_FINDING_PREFIX,
  TESTS_FINDING_PREFIXES,
  TIER_MISMATCH_BEHAVIORS_CAP,
  TIER_MISMATCH_FINDINGS_CAP,
  UNTESTED_FINDINGS_CAP,
  generateTestsFindings,
  isTestsFinding,
  mergeTestsFindings,
  redundantTestClusters,
  type TestsFindingsInput,
} from "../../../src/analyzers/tests-findings.js";
import { buildTestsMap } from "../../../src/analyzers/tests-map.js";
import type {
  CallGraph,
  Classifications,
  FileEntry,
  Finding,
  Imports,
  SourceTestEntry,
  SourceTestedBy,
  TestBehavior,
  TestEntry,
  TestTier,
  TestsMap,
} from "../../../src/schema/index.js";

const tiers = (): Record<TestTier, number> => ({ unit: 0, integration: 0, e2e: 0, unknown: 0 });

function source(path: string, exports: string[], testedBy: SourceTestedBy[] = [], total = testedBy.length): SourceTestEntry {
  return {
    path,
    testedBy,
    reach: { byDepth: {}, byTier: tiers(), total },
    exportedFunctions: exports.length,
    untestedExports: total === 0 ? [...exports].sort() : [],
  };
}

function test(path: string, files: string[], functions: Array<[string, string]>): TestEntry {
  return {
    path,
    tier: "unit",
    tierSource: "path",
    reaches: {
      files: files.map((p) => ({ path: p, depth: 1 })),
      byDepth: files.length > 0 ? { "1": files.length } : {},
      functions: functions.map(([file, name]) => ({ file, name })),
    },
    behaviors: [],
  };
}

function map(sources: SourceTestEntry[], tests: TestEntry[] = []): TestsMap {
  return {
    schemaVersion: "1.0.0",
    summary: { testFiles: tests.length, sourceFiles: sources.length, sourceFilesReached: 0, byTier: tiers(), pairsByDepth: {} },
    tests,
    sources,
  };
}

const zones = (entries: Record<string, string>) => new Map(Object.entries(entries));
const run = (input: Partial<TestsFindingsInput> & { testsMap: TestsMap }) =>
  generateTestsFindings({ fileToZone: new Map(), ...input });
const withPrefix = (findings: Finding[], prefix: string) => findings.filter((f) => f.text.startsWith(prefix));

describe("generateTestsFindings: untested", () => {
  it("reports a file no test reaches, anchored to its functions and scoped to its zone", () => {
    const findings = run({ testsMap: map([source("src/a.ts", ["beta", "alpha"])]), fileToZone: zones({ "src/a.ts": "core" }) });
    expect(findings).toEqual([{
      type: "anti-pattern",
      pass: 0,
      scope: "core",
      text: "Untested: src/a.ts exports 2 functions no test reaches (alpha, beta)",
      severity: "warning",
      category: "tests",
      related: ["src/a.ts"],
      anchors: [{ file: "src/a.ts", symbol: "alpha" }, { file: "src/a.ts", symbol: "beta" }],
    }]);
  });

  it("skips files with no exported functions and entrypoint, config and types archetypes", () => {
    const classifications = {
      archetypes: [],
      files: [
        { path: "src/main.ts", archetype: "entrypoint", confidence: 1, source: "algorithmic" },
        { path: "src/settings.ts", archetype: "config", confidence: 1, source: "algorithmic" },
        { path: "src/model.ts", archetype: "types", confidence: 1, source: "algorithmic" },
      ],
      summary: { totalClassified: 3, totalUnclassified: 0, byArchetype: {}, bySource: {} },
    } as Classifications;
    const testsMap = map([
      source("src/consts.ts", []),
      source("src/main.ts", ["main"]),
      source("src/settings.ts", ["load"]),
      source("src/model.ts", ["make"]),
    ]);
    expect(run({ testsMap, classifications })).toEqual([]);
  });

  it("does not report a file reached only above depth 1; counts it per zone instead", () => {
    const testsMap = map([
      source("src/deep.ts", ["deep"], [{ test: "tests/unit/x.test.ts", tier: "unit", depth: 2 }]),
      source("src/deeper.ts", ["deeper"], [{ test: "tests/unit/x.test.ts", tier: "unit", depth: 3 }]),
      source("src/direct.ts", ["direct"], [{ test: "tests/unit/x.test.ts", tier: "unit", depth: 1 }]),
    ]);
    const findings = run({ testsMap, fileToZone: zones({ "src/deep.ts": "core", "src/deeper.ts": "core" }) });
    expect(withPrefix(findings, TESTS_FINDING_PREFIX.untested)).toEqual([]);
    expect(withPrefix(findings, TESTS_FINDING_PREFIX.indirect)).toEqual([expect.objectContaining({
      scope: "core",
      severity: "info",
      text: "Reached only indirectly: 2 source files with exported functions are reached by tests only through other files, with no test importing them directly (src/deep.ts, src/deeper.ts)",
      anchors: [{ file: "src/deep.ts" }, { file: "src/deeper.ts" }],
    })]);
  });

  it("caps untested findings by call-graph fan-in and states the uncapped count", () => {
    const n = UNTESTED_FINDINGS_CAP + 3;
    const paths = Array.from({ length: n }, (_, i) => `src/f${String(i).padStart(2, "0")}.ts`);
    // f14 has the most incoming calls, f13 next; the rest have none and tie on path.
    const callGraph = {
      edges: [
        ...Array.from({ length: 3 }, () => ({ callerFile: "src/x.ts", caller: "x", calleeFile: paths[n - 1], callee: "fn", type: "direct" })),
        { callerFile: "src/x.ts", caller: "x", calleeFile: paths[n - 2], callee: "fn", type: "direct" },
        { callerFile: paths[0], caller: "self", calleeFile: paths[0], callee: "fn", type: "direct" },
      ],
    } as unknown as CallGraph;
    const findings = run({ testsMap: map(paths.map((p) => source(p, ["fn"]))), callGraph });
    const untested = withPrefix(findings, TESTS_FINDING_PREFIX.untested);
    expect(untested).toHaveLength(UNTESTED_FINDINGS_CAP);
    expect(untested.slice(0, 3).map((f) => f.related![0])).toEqual([paths[n - 1], paths[n - 2], paths[0]]);
    const [summary] = withPrefix(findings, TESTS_FINDING_PREFIX.untestedSummary);
    expect(summary).toMatchObject({ scope: "global", severity: "info", related: paths.slice(UNTESTED_FINDINGS_CAP - 2, n - 2) });
    expect(summary.text).toBe(`Untested summary: ${UNTESTED_FINDINGS_CAP} of ${n} source files exporting functions no test reaches are shown, most incoming calls first; the other 3 are not (${paths.slice(UNTESTED_FINDINGS_CAP - 2, n - 2).join(", ")})`);
  });

  it("states the same total as tests.json's summary, after the same skips", () => {
    const n = UNTESTED_FINDINGS_CAP + 2;
    const paths = Array.from({ length: n }, (_, i) => `src/f${String(i).padStart(2, "0")}.ts`);
    const file = (path: string) => ({ path, role: "source", language: "TypeScript", size: 1, lineCount: 1, hash: "h" }) as FileEntry;
    const callGraph = {
      functions: [...paths, "src/main.ts"].map((f) => ({ file: f, name: "fn", qualifiedName: "fn", line: 1, column: 1, isExported: true })),
      edges: [],
      summary: {},
    } as unknown as CallGraph;
    // src/main.ts is untested too, but an entrypoint: neither number counts it.
    const classifications = {
      archetypes: [],
      files: [{ path: "src/main.ts", archetype: "entrypoint", confidence: 1, source: "algorithmic" }],
      summary: { totalClassified: 1, totalUnclassified: 0, byArchetype: {}, bySource: {} },
    } as Classifications;
    const testsMap = buildTestsMap({
      files: [...paths, "src/main.ts"].map(file),
      imports: { edges: [], external: [], summary: {} } as unknown as Imports,
      callGraph,
      behaviors: new Map(),
      classifications,
    });
    expect(testsMap.summary.untestedSourceFiles).toBe(n);
    const [summary] = withPrefix(run({ testsMap, callGraph, classifications }), TESTS_FINDING_PREFIX.untestedSummary);
    expect(summary.text).toMatch(new RegExp(`^Untested summary: ${UNTESTED_FINDINGS_CAP} of ${testsMap.summary.untestedSourceFiles} source files `));
  });

  it("caps a long name list in the text and anchors", () => {
    const names = Array.from({ length: FINDING_LIST_CAP + 2 }, (_, i) => `fn${String(i).padStart(2, "0")}`);
    const [finding] = run({ testsMap: map([source("src/big.ts", names)]) });
    expect(finding.text).toMatch(/^Untested: src\/big\.ts exports 12 functions no test reaches \(fn00, .*, fn09, …\)$/);
    expect(finding.anchors).toHaveLength(FINDING_LIST_CAP);
    expect(finding.scope).toBe("global");
  });
});

describe("generateTestsFindings: candidate redundant tests", () => {
  it("clusters two tests with near-identical depth-1 files and functions", () => {
    const fns: Array<[string, string]> = [["src/a.ts", "one"], ["src/a.ts", "two"]];
    const testsMap = map([], [
      test("tests/unit/a.test.ts", ["src/a.ts"], fns),
      test("tests/unit/a-copy.test.ts", ["src/a.ts"], fns),
    ]);
    const findings = run({ testsMap, fileToZone: zones({ "tests/unit/a.test.ts": "core", "tests/unit/a-copy.test.ts": "core" }) });
    expect(findings).toEqual([expect.objectContaining({
      scope: "core",
      severity: "info",
      text: "Candidate redundant tests: tests/unit/a-copy.test.ts, tests/unit/a.test.ts reach near-identical code; check whether they assert different things",
      related: ["tests/unit/a-copy.test.ts", "tests/unit/a.test.ts"],
      anchors: [{ file: "tests/unit/a-copy.test.ts" }, { file: "tests/unit/a.test.ts" }],
    })]);
  });

  it("reports nothing for a normal split: several tests of one module calling different functions", () => {
    const testsMap = map([], [
      test("tests/unit/a-parse.test.ts", ["src/a.ts"], [["src/a.ts", "parse"]]),
      test("tests/unit/a-print.test.ts", ["src/a.ts"], [["src/a.ts", "print"]]),
      test("tests/unit/a-both.test.ts", ["src/a.ts"], [["src/a.ts", "parse"], ["src/a.ts", "print"]]),
    ]);
    expect(run({ testsMap })).toEqual([]);
  });

  it("leaves out tests that reach no function", () => {
    expect(redundantTestClusters([test("t/a.test.ts", ["src/a.ts"], []), test("t/b.test.ts", ["src/a.ts"], [])])).toEqual([]);
  });

  it("aggregates a zone's clusters into one finding above the cap", () => {
    const clusters = REDUNDANT_CLUSTERS_PER_ZONE_CAP + 1;
    const tests = Array.from({ length: clusters }, (_, i) => {
      const fn: Array<[string, string]> = [[`src/m${i}.ts`, "f"]];
      return [test(`t/m${i}-a.test.ts`, [`src/m${i}.ts`], fn), test(`t/m${i}-b.test.ts`, [`src/m${i}.ts`], fn)];
    }).flat();
    const findings = run({ testsMap: map([], tests) });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ scope: "global", severity: "info", related: tests.map((t) => t.path).sort().slice(0, FINDING_LIST_CAP) });
    expect(findings[0].text).toMatch(new RegExp(`^Candidate redundant tests: ${clusters} clusters of tests in this zone reach near-identical code \\(t/m0-a\\.test\\.ts \\+ t/m0-b\\.test\\.ts, `));
  });
});

describe("generateTestsFindings: tier coverage", () => {
  it("counts files imported directly at every tier, one finding per zone, and none per file", () => {
    const every = (path: string) => source(path, ["f"], [
      { test: "t/unit/x.test.ts", tier: "unit", depth: 1 },
      { test: "t/integration/x.test.ts", tier: "integration", depth: 1 },
      { test: "t/e2e/x.test.ts", tier: "e2e", depth: 1 },
    ]);
    const testsMap = map([
      every("src/a.ts"),
      every("src/b.ts"),
      source("src/c.ts", ["f"], [{ test: "t/unit/x.test.ts", tier: "unit", depth: 1 }, { test: "t/e2e/x.test.ts", tier: "e2e", depth: 1 }]),
    ]);
    const findings = run({ testsMap, fileToZone: zones({ "src/a.ts": "core", "src/b.ts": "core" }) });
    expect(findings).toEqual([expect.objectContaining({
      scope: "core",
      severity: "info",
      text: "Tier coverage: 2 source files are imported directly by unit, integration and e2e tests (src/a.ts, src/b.ts)",
    })]);
  });
});

type B = TestBehavior;
const behavior = (kind: B["kind"], line: number, mocked: boolean | undefined, extra: Partial<B> = {}): B => ({
  kind,
  file: "tests/unit/a.test.ts",
  line,
  callee: { spawn: "spawnSync", bind: "server.listen", network: "fetch", sleep: "setTimeout", "wall-clock": "Date.now" }[kind],
  source: mocked === undefined ? "pack" : "builtin",
  ...(mocked === undefined ? {} : { mocked }),
  ...extra,
});
const withBehaviors = (path: string, behaviors: B[], tier: TestTier = "unit"): TestEntry =>
  ({ ...test(path, [], []), tier, behaviors: behaviors.map((b) => ({ ...b, file: b.file === "tests/unit/a.test.ts" ? path : b.file })) });

/** The end of every `Tier mismatch:` warning. */
const ADVICE = "; advice only: the map reads tests and their helpers, not the product code they run";

describe("generateTestsFindings: tier mismatch", () => {
  it("warns once per unit test with a real spawn, bind, network or sleep, naming each and a helper's file", () => {
    const t = withBehaviors("tests/unit/a.test.ts", [
      behavior("spawn", 4, false),
      behavior("network", 9, false, { file: "tests/helpers/http.ts", callee: "fetch" }),
      behavior("wall-clock", 12, false),
    ]);
    const findings = run({ testsMap: map([], [t]), fileToZone: zones({ "tests/unit/a.test.ts": "core" }) });
    expect(withPrefix(findings, TESTS_FINDING_PREFIX.tierMismatch)).toEqual([{
      type: "anti-pattern",
      pass: 0,
      scope: "core",
      text: `Tier mismatch: tests/unit/a.test.ts is a unit test but spawns a process (spawnSync, tests/unit/a.test.ts:4); calls the network (fetch, tests/helpers/http.ts:9)${ADVICE}`,
      severity: "warning",
      category: "tests",
      related: ["tests/unit/a.test.ts", "tests/helpers/http.ts"],
      anchors: [{ file: "tests/unit/a.test.ts" }, { file: "tests/unit/a.test.ts", lineRange: [4, 4] }, { file: "tests/helpers/http.ts", lineRange: [9, 9] }],
    }]);
  });

  it("keeps one finding per test when several share one helper's call, through mergeTestsFindings", () => {
    const helper = { file: "tests/helpers/run-cli.ts", callee: "spawnSync" };
    const paths = ["a", "b", "c", "d"].map((n) => `tests/unit/${n}.test.ts`);
    const tests = paths.map((p) => withBehaviors(p, [behavior("spawn", 5, false, helper)]));
    const merged = mergeTestsFindings([], run({ testsMap: map([], tests), fileToZone: zones(Object.fromEntries(paths.map((p) => [p, "core"]))) }));
    const shown = withPrefix(merged, `${TESTS_FINDING_PREFIX.tierMismatch} `);
    expect(shown.map((f) => f.anchors![0].file)).toEqual(paths);
    expect(shown.every((f) => f.text.includes("tests/helpers/run-cli.ts:5"))).toBe(true);
  });

  it(`keeps ${TIER_MISMATCH_FINDINGS_CAP} and a correct total when more tests share one helper's call`, () => {
    const helper = { file: "tests/helpers/run-cli.ts", callee: "spawnSync" };
    const n = TIER_MISMATCH_FINDINGS_CAP + 4;
    const paths = Array.from({ length: n }, (_, i) => `tests/unit/t${String(i).padStart(2, "0")}.test.ts`);
    const tests = paths.map((p) => withBehaviors(p, [behavior("spawn", 5, false, helper)]));
    const merged = mergeTestsFindings([], run({ testsMap: map([], tests) }));
    expect(withPrefix(merged, `${TESTS_FINDING_PREFIX.tierMismatch} `)).toHaveLength(TIER_MISMATCH_FINDINGS_CAP);
    const summaries = withPrefix(merged, TESTS_FINDING_PREFIX.tierMismatchSummary);
    expect(summaries).toHaveLength(1);
    expect(summaries[0].text).toMatch(new RegExp(`^Tier mismatch summary: ${TIER_MISMATCH_FINDINGS_CAP} of ${n} shown`));
  });

  it("gives no warning for an importOnly behavior, even one marked real", () => {
    const t = withBehaviors("tests/unit/a.test.ts", [behavior("spawn", 4, false, { importOnly: true })]);
    const findings = run({ testsMap: map([], [t]) });
    expect(withPrefix(findings, TESTS_FINDING_PREFIX.tierMismatch)).toEqual([]);
  });

  it("names a bind and a sleep", () => {
    const t = withBehaviors("tests/unit/a.test.ts", [behavior("bind", 2, false), behavior("sleep", 3, false)]);
    const [f] = run({ testsMap: map([], [t]) });
    expect(f.text).toBe(`Tier mismatch: tests/unit/a.test.ts is a unit test but binds a port (server.listen, tests/unit/a.test.ts:2); awaits a real sleep (setTimeout, tests/unit/a.test.ts:3)${ADVICE}`);
  });

  it("reports nothing for mocked behaviours (fake timers included), other tiers, or a test with no behaviours", () => {
    const tests = [
      withBehaviors("tests/unit/mocked.test.ts", (["spawn", "bind", "network", "sleep"] as const).map((k, i) => behavior(k, i + 1, true))),
      // A temp-directory write is not a behaviour: the test has none at all.
      withBehaviors("tests/unit/tmp-write.test.ts", []),
      withBehaviors("tests/integration/real.test.ts", [behavior("spawn", 1, false)], "integration"),
      withBehaviors("tests/unit/clock.test.ts", [behavior("wall-clock", 1, false)]),
    ];
    expect(run({ testsMap: map([], tests) })).toEqual([]);
  });

  it("lists a capped number of behaviours and states the count", () => {
    const n = TIER_MISMATCH_BEHAVIORS_CAP + 2;
    const t = withBehaviors("tests/unit/a.test.ts", Array.from({ length: n }, (_, i) => behavior("spawn", i + 1, false)));
    const [f] = run({ testsMap: map([], [t]) });
    expect(f.anchors).toHaveLength(TIER_MISMATCH_BEHAVIORS_CAP + 1);
    expect(f.text).toMatch(new RegExp(`tests/unit/a\\.test\\.ts:${TIER_MISMATCH_BEHAVIORS_CAP}\\); 2 more not listed, ${n} in all${ADVICE}$`));
  });

  it(`shows at most ${TIER_MISMATCH_FINDINGS_CAP}, most real behaviours first, then path, with the total stated`, () => {
    const n = TIER_MISMATCH_FINDINGS_CAP + 3;
    const paths = Array.from({ length: n }, (_, i) => `tests/unit/t${String(i).padStart(2, "0")}.test.ts`);
    // The last test has three real behaviours and the one before it two; the rest one each.
    const tests = paths.map((p, i) => withBehaviors(p, Array.from({ length: Math.max(1, i - n + 4) }, (_, j) => behavior("spawn", j + 1, false))));
    const findings = run({ testsMap: map([], tests) });
    const shown = withPrefix(findings, `${TESTS_FINDING_PREFIX.tierMismatch} `);
    expect(shown).toHaveLength(TIER_MISMATCH_FINDINGS_CAP);
    expect(shown.slice(0, 3).map((f) => f.related![0])).toEqual([paths[n - 1], paths[n - 2], paths[0]]);
    const [summary] = withPrefix(findings, TESTS_FINDING_PREFIX.tierMismatchSummary);
    const rest = paths.slice(TIER_MISMATCH_FINDINGS_CAP - 2, n - 2);
    expect(summary).toMatchObject({ scope: "global", severity: "info", category: "tests", related: rest });
    expect(summary.text).toBe(`Tier mismatch summary: ${TIER_MISMATCH_FINDINGS_CAP} of ${n} shown, most real spawn, bind, network and sleep calls first; the other 3 unit tests are not (${rest.join(", ")}); the map reads tests and their helpers, not the product code they run, so no finding does not prove a test stays inside the unit tier`);
  });
});

describe("generateTestsFindings: unconfirmed behaviors", () => {
  it("gives a unit test whose behaviours carry no mocked field no warning, only one info line per zone", () => {
    const tests = [
      withBehaviors("tests/unit/a_test.py", [behavior("spawn", 1, undefined), behavior("sleep", 2, undefined)]),
      withBehaviors("tests/unit/b_test.py", [behavior("network", 1, undefined)]),
      withBehaviors("tests/integration/c_test.py", [behavior("network", 1, undefined)], "integration"),
    ];
    const findings = run({ testsMap: map([], tests), fileToZone: zones({ "tests/unit/a_test.py": "py", "tests/unit/b_test.py": "py" }) });
    expect(findings).toEqual([expect.objectContaining({
      scope: "py",
      severity: "info",
      category: "tests",
      text: "Unconfirmed behaviors: 2 unit-tier tests have spawn, network or sleep calls that could not be confirmed as real: they may be mocked, or not that behaviour at all (tests/unit/a_test.py, tests/unit/b_test.py)",
      related: ["tests/unit/a_test.py", "tests/unit/b_test.py"],
    })]);
  });

  it("warns a test with both a false and an absent behaviour for the false ones only", () => {
    const t = withBehaviors("tests/unit/a.test.ts", [behavior("spawn", 1, false), behavior("network", 2, undefined)]);
    const findings = run({ testsMap: map([], [t]) });
    expect(withPrefix(findings, TESTS_FINDING_PREFIX.tierMismatch).map((f) => f.text)).toEqual([
      `Tier mismatch: tests/unit/a.test.ts is a unit test but spawns a process (spawnSync, tests/unit/a.test.ts:1)${ADVICE}`,
    ]);
    expect(withPrefix(findings, TESTS_FINDING_PREFIX.unconfirmed).map((f) => f.text)).toEqual([
      "Unconfirmed behaviors: 1 unit-tier test has network calls that could not be confirmed as real: they may be mocked, or not that behaviour at all (tests/unit/a.test.ts)",
    ]);
  });

  it("gives no finding of any kind for a unit test whose only behaviour is importOnly", () => {
    const t = withBehaviors("tests/unit/a.test.ts", [
      { ...behavior("spawn", 1, undefined), source: "builtin", importOnly: true },
      { ...behavior("sleep", 2, true), importOnly: true },
    ]);
    expect(run({ testsMap: map([], [t]) })).toEqual([]);
  });

  it("still counts a pack behaviour without mocked as unconfirmed", () => {
    const t = withBehaviors("tests/unit/a_test.py", [behavior("spawn", 1, undefined)]);
    expect(withPrefix(run({ testsMap: map([], [t]) }), TESTS_FINDING_PREFIX.unconfirmed)).toHaveLength(1);
  });

  it("gives no finding for a network call to this machine, confirmed or not", () => {
    const t = withBehaviors("tests/unit/a.test.ts", [
      behavior("network", 1, false, { loopback: true }),
      { ...behavior("network", 2, undefined), source: "builtin", loopback: true },
    ]);
    expect(run({ testsMap: map([], [t]) })).toEqual([]);
  });

  it("gives no finding for a sample test under a fixtures directory", () => {
    const t = {
      ...withBehaviors("tests/fixtures/app/tests/unit/s.test.ts", [behavior("spawn", 1, false), behavior("sleep", 2, false, { beforeAssertion: true }), behavior("network", 3, undefined)]),
      fixture: true as const,
    };
    expect(run({ testsMap: map([], [t]) })).toEqual([]);
  });
});

describe("generateTestsFindings: timing", () => {
  it("counts real sleeps before an assertion and real wall-clock values reaching one, per zone, in any tier", () => {
    const tests = [
      withBehaviors("tests/unit/a.test.ts", [
        behavior("sleep", 3, false, { beforeAssertion: true }),
        behavior("sleep", 8, false),
        behavior("sleep", 9, true, { beforeAssertion: true }),
        behavior("wall-clock", 4, false, { asserted: true }),
        behavior("wall-clock", 5, true, { asserted: true }),
      ]),
      withBehaviors("tests/e2e/b.test.ts", [behavior("sleep", 7, false, { beforeAssertion: true }), behavior("wall-clock", 2, false, { asserted: true })], "e2e"),
    ];
    const findings = run({ testsMap: map([], tests), fileToZone: zones({ "tests/unit/a.test.ts": "core", "tests/e2e/b.test.ts": "core" }) });
    expect(withPrefix(findings, TESTS_FINDING_PREFIX.sleepBeforeAssertion)).toEqual([{
      type: "observation",
      pass: 0,
      scope: "core",
      text: "Real sleep before assertion: 2 real sleeps are awaited before an assertion in the same test (tests/unit/a.test.ts:3, tests/e2e/b.test.ts:7)",
      severity: "info",
      category: "tests",
      related: ["tests/unit/a.test.ts", "tests/e2e/b.test.ts"],
      anchors: [{ file: "tests/unit/a.test.ts", lineRange: [3, 3] }, { file: "tests/e2e/b.test.ts", lineRange: [7, 7] }],
    }]);
    expect(withPrefix(findings, TESTS_FINDING_PREFIX.wallClockAssertion).map((f) => f.text)).toEqual([
      "Wall-clock assertion: 2 real wall-clock reads reach an assertion (tests/unit/a.test.ts:4, tests/e2e/b.test.ts:2)",
    ]);
  });

  it("caps the site list and counts one helper call reached by two tests once", () => {
    const helper = { file: "tests/helpers/wait.ts" };
    const many = Array.from({ length: FINDING_LIST_CAP + 1 }, (_, i) => behavior("sleep", i + 1, false, { beforeAssertion: true }));
    const tests = [
      withBehaviors("tests/unit/a.test.ts", [...many, behavior("sleep", 50, false, { ...helper, beforeAssertion: true })]),
      withBehaviors("tests/unit/b.test.ts", [behavior("sleep", 50, false, { ...helper, beforeAssertion: true })]),
    ];
    const [f] = withPrefix(run({ testsMap: map([], tests) }), TESTS_FINDING_PREFIX.sleepBeforeAssertion);
    expect(f.text).toMatch(new RegExp(`^Real sleep before assertion: ${FINDING_LIST_CAP + 2} real sleeps .*, …\\)$`));
    expect(f.anchors).toHaveLength(FINDING_LIST_CAP);
  });
});

describe("generateTestsFindings: category", () => {
  it("gives every kind the tests category, and Untested and Tier mismatch their warning", () => {
    const n = UNTESTED_FINDINGS_CAP + 1;
    const fns: Array<[string, string]> = [["src/r.ts", "f"]];
    const testsMap = map(
      [
        ...Array.from({ length: n }, (_, i) => source(`src/u${String(i).padStart(2, "0")}.ts`, ["f"])),
        source("src/deep.ts", ["f"], [{ test: "t/unit/x.test.ts", tier: "unit", depth: 2 }]),
        source("src/every.ts", ["f"], (["unit", "integration", "e2e"] as const).map((tier) => ({ test: `t/${tier}/x.test.ts`, tier, depth: 1 }))),
      ],
      [
        test("t/unit/r.test.ts", ["src/r.ts"], fns),
        test("t/unit/r2.test.ts", ["src/r.ts"], fns),
        ...Array.from({ length: TIER_MISMATCH_FINDINGS_CAP + 1 }, (_, i) => withBehaviors(`t/unit/s${String(i).padStart(2, "0")}.test.ts`, [
          behavior("spawn", 1, false),
          behavior("network", 2, undefined),
          behavior("sleep", 3, false, { beforeAssertion: true }),
          behavior("wall-clock", 4, false, { asserted: true }),
        ])),
      ],
    );
    const findings = run({ testsMap });
    expect(new Set(findings.map((f) => TESTS_FINDING_PREFIXES.find((p) => f.text.startsWith(p))))).toEqual(new Set(TESTS_FINDING_PREFIXES));
    expect(findings.every((f) => f.category === "tests" && isTestsFinding(f))).toBe(true);
    expect(findings.filter((f) => f.severity === "warning").map((f) => f.text.split(" ")[0])).toEqual([
      ...Array(UNTESTED_FINDINGS_CAP).fill("Untested:"),
      ...Array(TIER_MISMATCH_FINDINGS_CAP).fill("Tier"),
    ]);
  });
});

describe("mergeTestsFindings", () => {
  const other: Finding = { type: "observation", pass: 0, scope: "core", text: "God function: x", severity: "warning", anchors: [{ file: "src/x.ts" }] };
  const testsMap = map([source("src/a.ts", ["fn"]), source("src/b.ts", ["fn"])]);

  it("replaces the previous run's findings instead of duplicating them, and is deterministic", () => {
    const first = mergeTestsFindings([other], run({ testsMap }));
    const second = mergeTestsFindings(first, run({ testsMap }));
    expect(second).toEqual(first);
    expect(first.filter(isTestsFinding).map((f) => f.text)).toEqual([
      "Untested: src/a.ts exports 1 function no test reaches (fn)",
      "Untested: src/b.ts exports 1 function no test reaches (fn)",
    ]);
    expect(first).toContainEqual(other);
  });

  it("removes them when the run has none", () => {
    const first = mergeTestsFindings([other], run({ testsMap }));
    expect(mergeTestsFindings(first, [])).toEqual([other]);
  });

  it("leaves LLM findings that share a prefix alone", () => {
    const llm: Finding = { ...other, pass: 1, text: "Untested: the parser has no tests" };
    expect(isTestsFinding(llm)).toBe(false);
    expect(mergeTestsFindings([llm], [])).toEqual([llm]);
  });
});
