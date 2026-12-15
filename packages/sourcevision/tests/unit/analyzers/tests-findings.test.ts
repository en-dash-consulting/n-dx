import { describe, expect, it } from "vitest";
import {
  FINDING_LIST_CAP,
  REDUNDANT_CLUSTERS_PER_ZONE_CAP,
  TESTS_FINDING_PREFIX,
  TESTS_FINDING_PREFIXES,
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

describe("generateTestsFindings: category", () => {
  it("gives every kind the tests category, and Untested its warning", () => {
    const n = UNTESTED_FINDINGS_CAP + 1;
    const fns: Array<[string, string]> = [["src/r.ts", "f"]];
    const testsMap = map(
      [
        ...Array.from({ length: n }, (_, i) => source(`src/u${String(i).padStart(2, "0")}.ts`, ["f"])),
        source("src/deep.ts", ["f"], [{ test: "t/unit/x.test.ts", tier: "unit", depth: 2 }]),
        source("src/every.ts", ["f"], (["unit", "integration", "e2e"] as const).map((tier) => ({ test: `t/${tier}/x.test.ts`, tier, depth: 1 }))),
      ],
      [test("t/unit/r.test.ts", ["src/r.ts"], fns), test("t/unit/r2.test.ts", ["src/r.ts"], fns)],
    );
    const findings = run({ testsMap });
    expect(new Set(findings.map((f) => TESTS_FINDING_PREFIXES.find((p) => f.text.startsWith(p))))).toEqual(new Set(TESTS_FINDING_PREFIXES));
    expect(findings.every((f) => f.category === "tests")).toBe(true);
    expect(withPrefix(findings, `${TESTS_FINDING_PREFIX.untested} `).every((f) => f.severity === "warning")).toBe(true);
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
