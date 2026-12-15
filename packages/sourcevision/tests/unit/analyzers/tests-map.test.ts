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
  SourceReach,
  buildTestsMap,
  extractJsTsTestBehaviors,
  testsMapJSON,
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

  it("does not count a zero or missing delay as a sleep, but counts a variable or computed one", () => {
    const got = facts([
      'import { setTimeout as sleep } from "node:timers/promises";',
      "await new Promise((r) => setTimeout(r, 0));",
      "await new Promise((r) => setTimeout(r));",
      "await sleep(0);",
      "await sleep();",
      "await new Promise((r) => setTimeout(r, ms));",
      "await sleep(ms * 2);",
      "await sleep(5);",
    ].join("\n"));
    expect(got.facts.map((f) => [f.kind, f.line])).toEqual([["sleep", 6], ["sleep", 7], ["sleep", 8]]);
  });

  it("marks a sleep an assertion follows in the same test body, and only that one", () => {
    const got = facts([
      'import { it, expect } from "vitest";',
      'import { strictEqual } from "node:assert";',
      'it("a", async () => {',
      "  await new Promise((r) => setTimeout(r, 10));",
      "  expect(x).toBe(1);",
      "});",
      'it("b", async () => {',
      "  expect(x).toBe(1);",
      "  await new Promise((r) => setTimeout(r, 10));",
      "});",
      'it.each([1])("c", async () => {',
      "  await new Promise((r) => setTimeout(r, 10));",
      "  strictEqual(x, 1);",
      "});",
      "beforeEach(async () => { await new Promise((r) => setTimeout(r, 10)); });",
    ].join("\n"));
    expect(got.facts.map((f) => [f.line, f.beforeAssertion])).toEqual([[4, true], [9, undefined], [12, true], [15, undefined]]);
  });

  it("marks a wall-clock read whose value reaches an assertion, directly or through variables", () => {
    const got = facts([
      'test("t", async () => {',
      "  const start = Date.now();",
      "  await work();",
      "  const elapsed = performance.now() - start;",
      "  expect(elapsed).toBeLessThan(100);",
      "  expect(new Date().getFullYear()).toBe(2026);",
      "  const id = `run-${Date.now()}`;",
      "  expect(result.ok).toBe(true);",
      "  log({ elapsed: Date.now() });",
      "});",
    ].join("\n"));
    expect(got.facts.map((f) => [f.line, f.asserted])).toEqual([[2, true], [4, true], [6, true], [7, undefined], [9, undefined]]);
  });

  it("reads the table's mock and fake-timer calls", () => {
    const got = facts('vi.mock("node:net"); vi.useFakeTimers();');
    expect(got.mocks).toEqual([{ kind: "module", module: "net" }, { kind: "timers" }]);
  });

  it("takes every pattern from the table it is given", () => {
    const table: TestBehaviorPatternTable = { patterns: [{ kind: "network", callee: "ping" }], mockCalls: ["mockIt"], fakeTimerCalls: [] };
    const got = extractJsTsTestBehaviors('ping(); fetch("u"); mockIt("m");', "t.test.ts", table);
    expect(got.facts.map((f) => f.callee)).toEqual(["ping"]);
    expect(got.mocks).toEqual([{ kind: "module", module: "m" }]);
  });
});

describe("mocked: each mock marks only the behaviour it replaces", () => {
  /** `mocked` per behaviour callee for a one-file test. */
  const mockedByCallee = (text: string): Record<string, boolean | undefined> => {
    const path = "tests/unit/t.test.ts";
    const map = buildTestsMap({
      files: [{ path, role: "test", language: "TypeScript", size: 1, lineCount: 1, hash: "h" } as FileEntry],
      imports: { edges: [], external: [], summary: {} as Imports["summary"] },
      callGraph: { functions: [], edges: [], summary: {} as CallGraph["summary"] },
      behaviors: new Map([[path, extractJsTsTestBehaviors(text, path)]]),
    });
    expect(validateModule("tests", map).ok).toBe(true);
    return Object.fromEntries(map.tests[0].behaviors.map((b) => [b.callee, b.mocked]));
  };
  const net = 'import http from "node:http"; import * as cp from "node:child_process";';
  const calls = 'fetch("u"); http.request("u"); cp.spawn("x"); Date.now(); new Date(); performance.now(); await setTimeout(1);';
  const timers = 'import { setTimeout } from "node:timers/promises";';

  it("writes false for every built-in behaviour no mock replaces", () => {
    expect(mockedByCallee(`${net}${timers}${calls}`)).toEqual({
      fetch: false, "http.request": false, "cp.spawn": false, "Date.now": false,
      "new Date": false, "performance.now": false, setTimeout: false,
    });
  });

  it.each([
    ['vi.stubGlobal("fetch", vi.fn());', ["fetch"]],
    ["globalThis.fetch = vi.fn();", ["fetch"]],
    ["(globalThis as any).fetch = vi.fn();", ["fetch"]],
    ["(global as unknown as { fetch: unknown }).fetch = vi.fn();", ["fetch"]],
    ['window["fetch"] = vi.fn();', ["fetch"]],
    ['vi.stubGlobal("Date", FakeDate);', ["Date.now", "new Date"]],
    ['vi.stubGlobal("performance", { now: () => 0 });', ["performance.now"]],
    ['vi.mock("child_process");', ["cp.spawn"]],
    ['vi.doMock("node:http");', ["http.request"]],
    ['jest.mock("node:child_process");', ["cp.spawn"]],
    ['vi.mock(import("node:child_process"));', ["cp.spawn"]],
    ['vi.mock("node:child_process", { spy: true });', []],
    ['vi.spyOn(cp, "spawn").mockImplementation(() => ({}));', ["cp.spawn"]],
    ['vi.spyOn(cp, "exec").mockReturnValue({});', []],
    ['const s = vi.spyOn(globalThis, "fetch"); s.mockResolvedValueOnce(new Response());', ["fetch"]],
    ['let s; beforeEach(() => { s = jest.spyOn(Date, "now"); }); s.mockReturnValue(0);', ["Date.now"]],
    ['vi.spyOn(cp, "spawn");', []],
    ['const s = vi.spyOn(cp, "spawn"); expect(s).toHaveBeenCalled();', []],
    ["vi.useFakeTimers();", ["Date.now", "new Date", "performance.now", "setTimeout"]],
    ["vi.setSystemTime(0);", ["Date.now", "new Date"]],
  ])("%s marks %j", (mock, marked) => {
    const got = mockedByCallee(`${net}${timers}${mock}\n${calls}`);
    const expected = Object.fromEntries(Object.keys(got).map((c) => [c, (marked as string[]).includes(c)]));
    expect(got).toEqual(expected);
  });
});

describe("mocked: behaviours the analysis cannot confirm", () => {
  const file = (path: string) => ({ path, role: "test", language: "TypeScript", size: 1, lineCount: 1, hash: "h" }) as FileEntry;
  /** [callee, mocked] per behaviour of the test `text`, with `helper` imported by it when given. */
  const behaviorsOf = (text: string, helper?: string): Array<[string, boolean | undefined]> => {
    const test = "tests/unit/t.test.ts";
    const help = "tests/helpers/h.ts";
    const behaviors = new Map([[test, extractJsTsTestBehaviors(text, test)]]);
    if (helper !== undefined) behaviors.set(help, extractJsTsTestBehaviors(helper, help));
    const map = buildTestsMap({
      files: [file(test), ...(helper === undefined ? [] : [file(help)])],
      imports: { edges: helper === undefined ? [] : [{ from: test, to: help, type: "static", symbols: [] }], external: [], summary: {} as Imports["summary"] },
      callGraph: { functions: [], edges: [], summary: {} as CallGraph["summary"] },
      behaviors,
    });
    expect(validateModule("tests", map).ok).toBe(true);
    return map.tests[0].behaviors.map((b) => [b.callee, b.mocked]);
  };

  it("leaves mocked out for .listen on a receiver not known to be a server", () => {
    expect(behaviorsOf([
      'import { createMemoryHistory } from "history";',
      "const history = createMemoryHistory();",
      "history.listen(() => {});",
      "store.listen((s) => s);",
    ].join("\n"))).toEqual([["history.listen", undefined], ["store.listen", undefined]]);
  });

  it("marks .listen on a fake object, or on a server from a mocked module, as mocked", () => {
    expect(behaviorsOf("const server = { listen: vi.fn() };\nserver.listen(3000);")).toEqual([["server.listen", true]]);
    expect(behaviorsOf([
      'import { createServer } from "node:http";',
      'vi.mock("node:http");',
      "const server = createServer(() => {});",
      "server.listen(0);",
    ].join("\n"))).toEqual([["createServer", true], ["server.listen", true]]);
  });

  it("marks a helper's server.listen mocked when the test mocks the module its server came from", () => {
    const helper = 'import http from "node:http";\nexport const start = () => { const s = http.createServer(); s.listen(0); return s; };';
    expect(behaviorsOf('vi.mock("node:http");', helper)).toEqual([["http.createServer", true], ["s.listen", true]]);
    expect(behaviorsOf("", helper)).toEqual([["http.createServer", false], ["s.listen", false]]);
  });

  it("keeps real port openings: an app factory, createServer, express(), a numeric port or { port }", () => {
    expect(behaviorsOf([
      'import { createApp } from "../../src/app.js";',
      'import { createServer } from "node:http";',
      'import express from "express";',
      "const app = createApp();",
      "app.listen(0);",
      "let server;",
      "beforeAll(async () => { server = createServer(handler); await new Promise((r) => server.listen(port, r)); });",
      "express().use(json()).listen(port);",
      "other.listen({ port: 0 });",
      'chatServer().listen(port, "127.0.0.1");',
    ].join("\n"))).toEqual([
      ["app.listen", false],
      ["createServer", false],
      ["server.listen", false],
      ["express().use().listen", false],
      ["other.listen", false],
      ["chatServer().listen", false],
    ]);
  });

  it("does not match a global pattern to a name the file binds: its own fetch, Date or setTimeout", () => {
    expect(behaviorsOf([
      "const fetch = vi.fn();",
      'fetch("u");',
      'function get(fetch) { return fetch("u"); }',
      "it('t', () => { const Date = FakeDate; Date.now(); });",
    ].join("\n"))).toEqual([]);
    // A global the file does not bind is still read.
    expect(behaviorsOf('function get(f) { return f("u"); }\nfetch("u");')).toEqual([["fetch", false]]);
  });

  it("records no network call for undici's MockAgent or axios.isAxiosError, only for request-making exports", () => {
    expect(behaviorsOf([
      'import { MockAgent, setGlobalDispatcher, request } from "undici";',
      'import axios from "axios";',
      "setGlobalDispatcher(new MockAgent());",
      "if (axios.isAxiosError(e)) throw e;",
      'await request("u"); await axios.get("u"); await axios("u");',
    ].join("\n"))).toEqual([["axios", false], ["axios.get", false], ["request", false]]);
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
      ["tests/unit/a.test.ts", {
        source: "builtin",
        facts: [{ kind: "sleep", line: 3, callee: "setTimeout", globalPath: "setTimeout" }, { kind: "network", line: 4, callee: "fetch", globalPath: "fetch" }],
        mocks: [{ kind: "module", module: "net" }, { kind: "timers" }],
      }],
      ["tests/helpers/h.ts", { source: "builtin", facts: [{ kind: "network", line: 2, callee: "net.connect", module: "node:net", resolvedName: "connect" }], mocks: [] }],
      ["tests/helpers/deep.ts", { source: "pack", facts: [{ kind: "network", line: 9, callee: "net.connect", module: "node:net" }], mocks: [] }],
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

  it(`keeps per source only counts and at most ${NEAREST_TESTS_CAP} tests above depth 1, agreeing with every pair kept`, () => {
    const order: TestTier[] = ["unit", "integration", "e2e", "unknown"];
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31);
    const all = Array.from({ length: 20_000 }, (_, i) => ({
      test: `tests/t${next() % 5000}-${i}.test.ts`,
      tier: order[next() % 4],
      depth: 2 + (next() % 4),
    }));
    const acc = new SourceReach();
    let mostKept = 0;
    for (const entry of all) {
      acc.add(entry);
      mostKept = Math.max(mostKept, acc.kept);
    }
    expect(mostKept).toBeLessThanOrEqual(NEAREST_TESTS_CAP + 1);
    // The same answer the whole pair list gave.
    const min = Math.min(...all.map((t) => t.depth));
    const expected = all
      .filter((t) => t.depth === min)
      .sort((a, b) => order.indexOf(a.tier) - order.indexOf(b.tier) || (a.test < b.test ? -1 : a.test > b.test ? 1 : 0))
      .slice(0, NEAREST_TESTS_CAP);
    expect(acc.nearest()).toEqual(expected);
    expect(acc.total).toBe(all.length);
    expect([...acc.byDepth.values()].reduce((a, b) => a + b, 0)).toBe(all.length);

    // A direct test resets the list; every direct test is kept.
    for (let i = 0; i < NEAREST_TESTS_CAP + 3; i++) acc.add({ test: `tests/d${i}.test.ts`, tier: "e2e", depth: 1 });
    expect(acc.nearest()).toHaveLength(NEAREST_TESTS_CAP + 3);
  });

  it("is rejected by the schema without a source's reach", () => {
    const map = buildTestsMap(input);
    const { reach: _reach, ...withoutReach } = map.sources[0];
    expect(validateModule("tests", { ...map, sources: [withoutReach, ...map.sources.slice(1)] }).ok).toBe(false);
  });

  it("puts a helper's behaviour on the test, marks what the test's mocks replace, and leaves pack facts unjudged", () => {
    const [t] = buildTestsMap(input).tests;
    expect(t.behaviors).toEqual([
      { kind: "network", file: "tests/helpers/deep.ts", line: 9, callee: "net.connect", source: "pack" },
      { kind: "network", file: "tests/helpers/h.ts", line: 2, callee: "net.connect", source: "builtin", mocked: true },
      { kind: "sleep", file: "tests/unit/a.test.ts", line: 3, callee: "setTimeout", source: "builtin", mocked: true },
      { kind: "network", file: "tests/unit/a.test.ts", line: 4, callee: "fetch", source: "builtin", mocked: false },
    ]);
  });

  it("writes tests.json with one line per tests[] and sources[] entry, parsing to the map", () => {
    const map = buildTestsMap(input);
    const text = testsMapJSON(map);
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(map)));
    expect(testsMapJSON(buildTestsMap(input))).toBe(text);
    const lines = text.split("\n");
    for (const entry of [...map.tests, ...map.sources]) {
      expect(lines.filter((l) => l.startsWith(`    {"path":${JSON.stringify(entry.path)},`))).toHaveLength(1);
    }
    expect(lines.filter((l) => l.startsWith('    {"path":'))).toHaveLength(map.tests.length + map.sources.length);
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
