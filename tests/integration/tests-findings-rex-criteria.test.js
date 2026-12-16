/**
 * rex reads the tests-map findings sourcevision really writes.
 *
 * sourcevision writes `Untested:` and `Tier mismatch:` findings into
 * zones.json; rex recommend turns them into acceptance criteria by parsing
 * that text and the anchors, with no sourcevision import. This test feeds
 * findings sourcevision's own code produced (behaviours extracted from test
 * source, the map built, the findings generated) to rex's reader, so a change
 * to either side's wording fails here rather than silently yielding no
 * criteria.
 *
 * Runs against the built dist/ artifacts.
 *
 * @see packages/sourcevision/src/analyzers/tests-findings.ts
 * @see packages/rex/src/analyze/test-finding-criteria.ts
 */

import { beforeAll, describe, expect, it } from "vitest";

let sv;
let rex;

beforeAll(async () => {
  const map = await import("../../packages/sourcevision/dist/analyzers/tests-map.js");
  const findings = await import("../../packages/sourcevision/dist/analyzers/tests-findings.js");
  sv = { ...map, ...findings };
  rex = await import("../../packages/rex/dist/analyze/test-finding-criteria.js");
});

const file = (path, role = "source") => ({ path, role, language: "TypeScript", size: 1, lineCount: 1, hash: "h" });
const emptyImports = (edges = []) => ({ edges, external: [], summary: {} });

/** Findings sourcevision generates for unit tests given as source text, and helpers they import. */
function findingsFor(tests, helpers = {}, sources = [], callGraph = { functions: [], edges: [], summary: {} }) {
  const all = { ...tests, ...helpers };
  const behaviors = new Map(Object.entries(all).map(([path, text]) => [path, sv.extractJsTsTestBehaviors(text, path)]));
  const edges = Object.keys(tests).flatMap((t) => Object.keys(helpers).map((h) => ({ from: t, to: h, type: "static", symbols: [] })));
  const testsMap = sv.buildTestsMap({
    files: [...Object.keys(all).map((p) => file(p, "test")), ...sources.map((p) => file(p))],
    imports: emptyImports(edges),
    callGraph,
    behaviors,
  });
  return sv.generateTestsFindings({ testsMap, fileToZone: new Map(), callGraph });
}

const byPrefix = (findings, prefix) => findings.filter((f) => f.text.startsWith(prefix));

describe("rex criteria from sourcevision's tests findings", () => {
  it("reads a tier mismatch with one behaviour", () => {
    const [f] = findingsFor({
      "tests/unit/one.test.ts": 'import { spawnSync } from "node:child_process";\nit("x", () => { spawnSync("git"); });',
    });
    expect(f.text).toMatch(/^Tier mismatch: /);
    expect(rex.testFindingCriteria(f)).toEqual([
      "tests/unit/one.test.ts no longer spawns a process at the unit tier, or moves to tests/integration",
    ]);
  });

  it("reads a tier mismatch with several behaviours, one in a helper, past the listed cap", () => {
    const calls = Array.from({ length: 6 }, (_, i) => `server${i}.listen(0);`).join("\n");
    const [f] = byPrefix(findingsFor(
      { "tests/unit/many.test.ts": `import { run } from "../helpers/run.js";\nit("x", async () => {\n${calls}\nawait fetch("http://example.test");\nawait run();\n});` },
      { "tests/helpers/run.ts": 'import { execFile } from "node:child_process";\nexport const run = () => execFile("git");' },
    ), "Tier mismatch: ");
    expect(f.text).toContain("(execFile, tests/helpers/run.ts:2)");
    expect(f.text).toMatch(/; 3 more not listed, 8 in all; advice only: the map reads tests and their helpers, not the product code they run$/);
    expect(rex.testFindingCriteria(f)).toEqual([
      "tests/unit/many.test.ts no longer spawns a process at the unit tier, or moves to tests/integration",
      "tests/unit/many.test.ts no longer binds a port at the unit tier, or moves to tests/integration",
    ]);
    expect(rex.testFindingCriteria(f).every(rex.isGeneratedCriterion)).toBe(true);
  });

  it("knows every unit-tier behavior phrase sourcevision writes", () => {
    expect(rex.UNIT_TIER_BEHAVIORS).toEqual(sv.UNIT_TIER_BEHAVIOR_PHRASES);
  });

  it("reads a tier mismatch whose callee is a chain of calls", () => {
    const [f] = findingsFor({
      "tests/unit/app.test.ts": 'import express from "express";\nit("x", () => { express().use(x).listen(0); });',
    });
    expect(f.text).toMatch(/^Tier mismatch: .* binds a port \(express\(\)\.use\(\)\.listen, /);
    expect(rex.testFindingCriteria(f)).toEqual([
      "tests/unit/app.test.ts no longer binds a port at the unit tier, or moves to tests/integration",
    ]);
  });

  it("reads an untested finding, its first criterion a check for an existing test", () => {
    const callGraph = {
      functions: ["parse", "print"].map((name) => ({ file: "src/p.ts", name, qualifiedName: name, line: 1, column: 1, isExported: true })),
      edges: [],
      summary: {},
    };
    const [f] = byPrefix(findingsFor({}, {}, ["src/p.ts"], callGraph), "Untested: ");
    expect(rex.testFindingCriteria(f)).toEqual([
      "An existing test that already covers src/p.ts, including through a spawned CLI, is named; if none does, a test reaches it",
      "A named existing test or a new one exercises parse",
      "A named existing test or a new one exercises print",
    ]);
  });

  it("yields no criteria from either summary finding", () => {
    const n = sv.UNTESTED_FINDINGS_CAP + 1;
    const callGraph = {
      functions: Array.from({ length: n }, (_, i) => ({ file: `src/f${i}.ts`, name: "fn", qualifiedName: "fn", line: 1, column: 1, isExported: true })),
      edges: [],
      summary: {},
    };
    const tests = Object.fromEntries(Array.from({ length: sv.TIER_MISMATCH_FINDINGS_CAP + 1 }, (_, i) => [
      `tests/unit/t${i}.test.ts`,
      'import { spawn } from "node:child_process";\nspawn("x");',
    ]));
    const findings = findingsFor(tests, {}, callGraph.functions.map((f) => f.file), callGraph);
    const summaries = [...byPrefix(findings, "Untested summary:"), ...byPrefix(findings, "Tier mismatch summary:")];
    expect(summaries).toHaveLength(2);
    for (const s of summaries) expect(rex.testFindingCriteria(s)).toEqual([]);
  });
});
