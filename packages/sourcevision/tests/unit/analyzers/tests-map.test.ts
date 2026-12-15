import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { TestBehaviorPatternTable } from "@n-dx/lang-kit";
import {
  PhaseError,
  PhasePrerequsiteError,
  runTestsPhase,
  type AnalyzeContext,
} from "../../../src/cli/commands/analyze-phases.js";
import {
  buildTestsMap,
  extractJsTsTestBehaviors,
  tierFromPath,
  type FileTestBehaviors,
} from "../../../src/analyzers/tests-map.js";
import { NEAREST_TESTS_CAP, type CallGraph, type FileEntry, type Imports, type TestTier } from "../../../src/schema/index.js";
import { validateModule } from "../../../src/schema/validate.js";

describe("tierFromPath", () => {
  const cases: Array<[string, TestTier]> = [
    ["tests/unit/a.test.ts", "unit"],
    ["packages/x/tests/integration/b.test.ts", "integration"],
    ["tests/e2e/c.test.js", "e2e"],
    ["test/e2e/unit/d.test.ts", "unit"],
    ["tests/e2e-ui/nav.spec.ts", "unknown"],
    ["src/unit.test.ts", "unknown"],
    ["tests/helpers/unit", "unknown"],
    ["pkg/integration_test.go", "unknown"],
    ["tests/integration/test_api.py", "integration"],
  ];
  it.each(cases)("%s → %s", (path, tier) => expect(tierFromPath(path)).toBe(tier));
});

describe("extractJsTsTestBehaviors", () => {
  const facts = (text: string, path = "t.test.ts") => extractJsTsTestBehaviors(text, path);

  it("resolves named, aliased, namespace, default and require bindings to their module", () => {
    const got = facts([
      'import { spawn as run } from "node:child_process";',
      'import * as cp from "child_process";',
      'import axios from "axios";',
      'const { execFileSync } = require("child_process");',
      "run('a'); cp.execSync('b'); axios.get('u'); execFileSync('c');",
    ].join("\n"));
    expect(got.facts.map((f) => [f.kind, f.callee, f.module])).toEqual([
      ["spawn", "run", "node:child_process"],
      ["spawn", "cp.execSync", "child_process"],
      ["network", "axios.get", "axios"],
      ["spawn", "execFileSync", "child_process"],
    ]);
    expect(got.source).toBe("builtin");
  });

  it("leaves a local name that shadows nothing it imported alone, and reads globals", () => {
    const got = facts("const execSync = () => 1; execSync(); fetch('u'); new Date(); new Date(0); performance.now();");
    expect(got.facts.map((f) => [f.kind, f.callee])).toEqual([
      ["network", "fetch"],
      ["wall-clock", "new Date"],
      ["wall-clock", "performance.now"],
    ]);
  });

  it("counts a global setTimeout as a sleep only when it resolves an awaited or returned promise", () => {
    const got = facts([
      "setTimeout(() => {}, 5);",
      "await new Promise((r) => setTimeout(r, 5));",
      "const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));",
      "new Promise((r) => setTimeout(r, 5));",
    ].join("\n"));
    expect(got.facts.map((f) => [f.kind, f.line])).toEqual([["sleep", 2], ["sleep", 3]]);
  });

  it("reads the table's mock and fake-timer calls", () => {
    const got = facts('vi.mock("node:net"); vi.useFakeTimers();');
    expect(got.mockedModules).toEqual(["net"]);
    expect(got.fakeTimers).toBe(true);
  });

  it("takes every pattern from the table it is given", () => {
    const table: TestBehaviorPatternTable = { patterns: [{ kind: "network", callee: "ping" }], mockCalls: ["mockIt"], fakeTimerCalls: [] };
    const got = extractJsTsTestBehaviors('ping(); fetch("u"); mockIt("m");', "t.test.ts", table);
    expect(got.facts.map((f) => f.callee)).toEqual(["ping"]);
    expect(got.mockedModules).toEqual(["m"]);
  });
});

describe("runTestsPhase", () => {
  it("fails as an ordinary phase error, removing the old tests.json, when callgraph.json is missing", async () => {
    const absDir = mkdtempSync(join(tmpdir(), "sv-tests-phase-"));
    try {
      const svDir = join(absDir, ".sourcevision");
      mkdirSync(svDir);
      writeFileSync(join(svDir, "inventory.json"), JSON.stringify({ files: [], summary: {} }));
      writeFileSync(join(svDir, "imports.json"), JSON.stringify({ edges: [], external: [], summary: {} }));
      writeFileSync(join(svDir, "tests.json"), "{}");
      const ctx = { absDir, svDir, fullMode: false, fastMode: true, narrate: false, wait: false, tokenUsage: {}, inventoryResult: null } as unknown as AnalyzeContext;

      // A PhasePrerequsiteError would stop a full run; a PhaseError only warns for a non-critical phase.
      const err = await runTestsPhase(ctx).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(PhaseError);
      expect(err).not.toBeInstanceOf(PhasePrerequsiteError);
      expect(existsSync(join(svDir, "tests.json"))).toBe(false);
    } finally {
      rmSync(absDir, { recursive: true, force: true });
    }
  });
});

describe("buildTestsMap", () => {
  const file = (path: string, role: FileEntry["role"] = "source"): FileEntry =>
    ({ path, role, language: "TypeScript", size: 1, lineCount: 1, hash: "h" }) as FileEntry;
  const edge = (from: string, to: string, type: Imports["edges"][number]["type"] = "static") =>
    ({ from, to, type, symbols: [] });
  const imports = (edges: Imports["edges"]): Imports => ({ edges, external: [], summary: {} as Imports["summary"] });
  const fn = (file: string, name: string, isExported = true) =>
    ({ file, name, qualifiedName: name, line: 1, column: 1, isExported });
  const call = (callerFile: string, calleeFile: string | null, callee: string) =>
    ({ callerFile, caller: "<module>", calleeFile, callee, type: "direct" as const, line: 1, column: 1 });
  const graph = (functions: CallGraph["functions"], edges: CallGraph["edges"]): CallGraph =>
    ({ functions, edges, summary: {} as CallGraph["summary"] });

  const files = [
    file("src/a.ts"), file("src/b.ts"), file("src/c.ts"), file("src/types.ts"),
    file("tests/unit/a.test.ts", "test"), file("tests/helpers/h.ts", "test"), file("tests/helpers/deep.ts", "test"),
    file("tests/fixtures/data.json", "test"),
  ];
  const input = {
    files,
    imports: imports([
      edge("tests/unit/a.test.ts", "src/a.ts"),
      edge("tests/unit/a.test.ts", "tests/helpers/h.ts"),
      edge("tests/helpers/h.ts", "tests/helpers/deep.ts"),
      edge("tests/helpers/deep.ts", "src/c.ts"),
      edge("src/a.ts", "src/b.ts"),
      edge("src/b.ts", "src/c.ts"),
      edge("tests/unit/a.test.ts", "src/types.ts", "type"),
    ]),
    callGraph: graph(
      [fn("src/a.ts", "alpha"), fn("src/a.ts", "beta"), fn("src/a.ts", "local", false), fn("src/c.ts", "gamma")],
      [call("tests/unit/a.test.ts", "src/a.ts", "alpha"), call("tests/helpers/h.ts", "src/c.ts", "gamma"), call("src/a.ts", "src/a.ts", "beta")],
    ),
    behaviors: new Map<string, FileTestBehaviors>([
      ["tests/unit/a.test.ts", { source: "builtin", facts: [{ kind: "sleep", line: 3, callee: "setTimeout" }], mockedModules: ["net"], fakeTimers: true }],
      ["tests/helpers/deep.ts", { source: "pack", facts: [{ kind: "network", line: 9, callee: "net.connect", module: "node:net" }], mockedModules: [], fakeTimers: false }],
    ]),
  };

  it("walks helpers without counting them, lists depth 1 and counts the rest of the closure", () => {
    const map = buildTestsMap(input);
    expect(validateModule("tests", map).ok).toBe(true);
    expect(map.tests.map((t) => t.path)).toEqual(["tests/unit/a.test.ts"]);
    const [t] = map.tests;
    expect(t.reaches.files).toEqual([
      { path: "src/a.ts", depth: 1 },
      { path: "src/c.ts", depth: 1 },
    ]);
    expect(t.reaches.byDepth).toEqual({ "1": 2, "2": 1 });
    expect(t.reaches.functions).toEqual([{ file: "src/a.ts", name: "alpha" }, { file: "src/c.ts", name: "gamma" }]);
    const sources = new Map(map.sources.map((s) => [s.path, s]));
    expect(sources.get("src/b.ts")).toMatchObject({
      testedBy: [{ test: "tests/unit/a.test.ts", tier: "unit", depth: 2 }],
      reach: { byDepth: { "2": 1 }, byTier: { unit: 1, integration: 0, e2e: 0, unknown: 0 }, total: 1 },
    });
    expect(sources.get("src/types.ts")).toMatchObject({
      testedBy: [],
      reach: { byDepth: {}, byTier: { unit: 0, integration: 0, e2e: 0, unknown: 0 }, total: 0 },
    });
    expect(sources.get("src/a.ts")).toMatchObject({ exportedFunctions: 2, untestedExports: ["beta"] });
    expect(map.summary).toEqual({
      testFiles: 1,
      sourceFiles: 4,
      sourceFilesReached: 3,
      byTier: { unit: 1, integration: 0, e2e: 0, unknown: 0 },
      pairsByDepth: { "1": 2, "2": 1 },
      untestedSourceFiles: 0,
    });
  });

  describe("nearest tests", () => {
    // src/mid.ts imports src/deep.ts; src/near.ts is imported directly by one test and through mid by others.
    const tests: Array<[string, TestTier]> = [
      ["tests/e2e/a.test.ts", "e2e"],
      ["tests/unknown-a.test.ts", "unknown"],
      ["tests/integration/b.test.ts", "integration"],
      ["tests/unit/z.test.ts", "unit"],
      ["tests/integration/a.test.ts", "integration"],
      ["tests/unit/y.test.ts", "unit"],
      ["tests/e2e/b.test.ts", "e2e"],
    ];
    const nearestInput = {
      files: [file("src/mid.ts"), file("src/deep.ts"), file("src/near.ts"), ...tests.map(([p]) => file(p, "test"))],
      imports: imports([
        edge("src/mid.ts", "src/deep.ts"),
        edge("src/mid.ts", "src/near.ts"),
        edge("tests/e2e/b.test.ts", "src/near.ts"),
        ...tests.map(([p]) => edge(p, "src/mid.ts")),
      ]),
      callGraph: graph([], []),
      behaviors: new Map<string, FileTestBehaviors>(),
    };
    const map = buildTestsMap(nearestInput);
    const sources = new Map(map.sources.map((s) => [s.path, s]));

    it(`lists at most ${NEAREST_TESTS_CAP} minimum-depth tests, unit first, then by path, when no test is direct`, () => {
      expect(validateModule("tests", map).ok).toBe(true);
      expect(sources.get("src/deep.ts")!.testedBy).toEqual([
        { test: "tests/unit/y.test.ts", tier: "unit", depth: 2 },
        { test: "tests/unit/z.test.ts", tier: "unit", depth: 2 },
        { test: "tests/integration/a.test.ts", tier: "integration", depth: 2 },
        { test: "tests/integration/b.test.ts", tier: "integration", depth: 2 },
        { test: "tests/e2e/a.test.ts", tier: "e2e", depth: 2 },
      ]);
      expect(sources.get("src/deep.ts")!.reach).toEqual({
        byDepth: { "2": 7 },
        byTier: { unit: 2, integration: 2, e2e: 2, unknown: 1 },
        total: 7,
      });
    });

    it("lists only the direct tests when there is one, and counts every test in reach", () => {
      expect(sources.get("src/near.ts")).toMatchObject({
        testedBy: [{ test: "tests/e2e/b.test.ts", tier: "e2e", depth: 1 }],
        reach: { byDepth: { "1": 1, "2": 6 }, total: 7 },
      });
      expect(sources.get("src/mid.ts")!.testedBy).toHaveLength(7);
      expect(map.summary.pairsByDepth).toEqual({ "1": 8, "2": 13 });
    });
  });

  it("keys byDepth in numeric order past depth 9", () => {
    const chain = Array.from({ length: 11 }, (_, i) => `src/m${i + 1}.ts`);
    const map = buildTestsMap({
      files: [...chain.map((p) => file(p)), file("tests/unit/t.test.ts", "test")],
      imports: imports([edge("tests/unit/t.test.ts", chain[0]), ...chain.slice(1).map((p, i) => edge(chain[i], p))]),
      callGraph: graph([], []),
      behaviors: new Map(),
    });
    expect(Object.keys(map.tests[0].reaches.byDepth)).toEqual(chain.map((_, i) => String(i + 1)));
  });

  it("is rejected by the schema without a source's reach", () => {
    const map = buildTestsMap(input);
    const { reach: _reach, ...withoutReach } = map.sources[0];
    expect(validateModule("tests", { ...map, sources: [withoutReach, ...map.sources.slice(1)] }).ok).toBe(false);
  });

  it("puts a helper's behaviour on the test, marks the test's mocks and drops sleeps under fake timers", () => {
    const [t] = buildTestsMap(input).tests;
    expect(t.behaviors).toEqual([
      { kind: "network", file: "tests/helpers/deep.ts", line: 9, callee: "net.connect", source: "pack", mocked: true },
    ]);
  });

  it("is the same whatever order its inputs come in", () => {
    const shuffled = {
      ...input,
      files: [...input.files].reverse(),
      imports: imports([...input.imports.edges].reverse()),
      callGraph: graph([...input.callGraph.functions].reverse(), [...input.callGraph.edges].reverse()),
    };
    expect(JSON.stringify(buildTestsMap(shuffled))).toBe(JSON.stringify(buildTestsMap(input)));
  });
});
