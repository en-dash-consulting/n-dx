import { describe, expect, it } from "vitest";
import type { TestBehaviorPatternTable } from "@n-dx/lang-kit";
import {
  SourceReach,
  buildTestsMap,
  extractJsTsTestBehaviors,
  testsMapJSON,
  testsPhaseLine,
  tierFromPath,
  untestedSources,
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
    const uses = 'import { start } from "../helpers/h.js";\nstart();';
    expect(behaviorsOf(`vi.mock("node:http");\n${uses}`, helper)).toEqual([["http.createServer", true], ["s.listen", true]]);
    expect(behaviorsOf(uses, helper)).toEqual([["http.createServer", false], ["s.listen", false]]);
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

/** A map built from source texts: every path a test-side file, each `[from, to]` a static import edge. */
function mapOfTexts(texts: Record<string, string>, edges: Array<[string, string]> = [], extra: Record<string, FileTestBehaviors> = {}) {
  const paths = [...Object.keys(texts), ...Object.keys(extra)];
  const behaviors = new Map<string, FileTestBehaviors>([
    ...Object.entries(texts).map(([p, t]) => [p, extractJsTsTestBehaviors(t, p)] as [string, FileTestBehaviors]),
    ...Object.entries(extra),
  ]);
  const map = buildTestsMap({
    files: paths.map((path) => ({ path, role: "test", language: "TypeScript", size: 1, lineCount: 1, hash: "h" }) as FileEntry),
    imports: { edges: edges.map(([from, to]) => ({ from, to, type: "static" as const, symbols: [] })), external: [], summary: {} as Imports["summary"] },
    callGraph: { functions: [], edges: [], summary: {} as CallGraph["summary"] },
    behaviors,
  });
  expect(validateModule("tests", map).ok).toBe(true);
  return map;
}

/** [file:line, kind, mocked, importOnly] per behaviour of `test` in `map`. */
const rows = (map: ReturnType<typeof mapOfTexts>, test: string) =>
  map.tests.find((t) => t.path === test)!.behaviors.map((b) => [`${b.file}:${b.line}`, b.kind, b.mocked, b.importOnly]);

describe("helper uses: only the helper code a test runs counts", () => {
  const H = "tests/helpers/h.ts";
  const W = "tests/helpers/wrap.ts";
  const T = "tests/unit/t.test.ts";
  const helper = [
    'import { spawn } from "node:child_process";',
    "export function harmless() { return 1; }",
    'export function launch() { spawn("x"); }',
    'export class Fixture { start() { spawn("y"); } }',
  ].join("\n");
  const wrap = 'import { launch } from "./h.js";\nexport function go() { launch(); }';
  /** The test imports only the helper its text names: an import edge with no import in the text reads as an alias. */
  const withTest = (test: string) =>
    rows(mapOfTexts({ [T]: test, [H]: helper, [W]: wrap }, [[T, test.includes("wrap.js") ? W : H], [W, H]]), T);

  it("leaves out a helper function the test never calls", () => {
    expect(withTest('import { harmless } from "../helpers/h.js";\nit("a", () => harmless());')).toEqual([]);
  });

  it("keeps one it reaches through a second helper", () => {
    expect(withTest('import { go } from "../helpers/wrap.js";\nit("b", () => go());')).toEqual([[`${H}:3`, "spawn", false, undefined]]);
  });

  it("marks one it only passes as a value importOnly, with no mocked false", () => {
    expect(withTest('import { launch } from "../helpers/h.js";\nit("c", () => register(launch));')).toEqual([[`${H}:3`, "spawn", undefined, true]]);
  });

  it("counts a function handed straight to a hook as called", () => {
    expect(withTest('import { launch } from "../helpers/h.js";\nbeforeEach(launch);')).toEqual([[`${H}:3`, "spawn", false, undefined]]);
  });

  it("counts every method of a class the test creates", () => {
    expect(withTest('import { Fixture } from "../helpers/h.js";\nit("d", () => new Fixture().start());')).toEqual([[`${H}:4`, "spawn", false, undefined]]);
  });

  it("counts code at the top level of a loaded helper as called", () => {
    const boot = 'import { execSync } from "node:child_process";\nexecSync("boot");\nexport const ready = true;';
    const map = mapOfTexts(
      { [T]: 'import { ready } from "../helpers/boot.js";\nit("e", () => expect(ready).toBe(true));', "tests/helpers/boot.ts": boot },
      [[T, "tests/helpers/boot.ts"]],
    );
    expect(rows(map, T)).toEqual([["tests/helpers/boot.ts:2", "spawn", false, undefined]]);
  });

  it("reads a whole-module import used through a named member as a call, and used whole as importOnly", () => {
    expect(withTest('import * as h from "../helpers/h.js";\nit("f", () => h.launch());')).toEqual([[`${H}:3`, "spawn", false, undefined]]);
    expect(withTest('import * as h from "../helpers/h.js";\nit("g", () => use(h));')).toEqual([
      [`${H}:3`, "spawn", undefined, true],
      [`${H}:4`, "spawn", undefined, true],
    ]);
  });

  it("marks a dynamic import not taken apart importOnly, and reads one taken apart", () => {
    expect(withTest('it("h", async () => { await import("../helpers/h.js"); });')).toEqual([
      [`${H}:3`, "spawn", undefined, true],
      [`${H}:4`, "spawn", undefined, true],
    ]);
    expect(withTest('it("i", async () => { const { launch } = await import("../helpers/h.js"); launch(); });'))
      .toEqual([[`${H}:3`, "spawn", false, undefined]]);
  });

  it("follows a re-export to the function it names", () => {
    const index = 'export { launch, harmless } from "./h.js";';
    const map = mapOfTexts(
      { [T]: 'import { harmless } from "../helpers/index.js";\nharmless();', "tests/helpers/index.ts": index, [H]: helper },
      [[T, "tests/helpers/index.ts"], ["tests/helpers/index.ts", H]],
    );
    expect(rows(map, T)).toEqual([]);
  });

  it("still lists a pack behaviour in a helper the test never calls, without mocked or importOnly", () => {
    const map = mapOfTexts({}, [["tests/unit/test_a.py", "tests/helpers/h.py"]], {
      "tests/unit/test_a.py": { source: "pack", facts: [], mocks: [] },
      "tests/helpers/h.py": { source: "pack", facts: [{ kind: "spawn", line: 3, callee: "subprocess.run", module: "subprocess" }], mocks: [] },
    });
    expect(map.tests[0].behaviors).toEqual([{ kind: "spawn", file: "tests/helpers/h.py", line: 3, callee: "subprocess.run", source: "pack" }]);
  });
});

describe("fake timers cover the test or suite they are in", () => {
  const T = "tests/unit/t.test.ts";
  const sleeps = (text: string) => rows(mapOfTexts({ [T]: text }), T).map(([site, kind, mocked]) => [site, kind, mocked]);
  const sleep = (ms: number) => `await new Promise((r) => setTimeout(r, ${ms}));`;

  it("leaves another test's sleep real", () => {
    expect(sleeps([
      'it("a", () => { vi.useFakeTimers(); });',
      `it("b", async () => { ${sleep(10)} });`,
    ].join("\n"))).toEqual([[`${T}:2`, "sleep", false]]);
  });

  it("covers a hook's own describe only", () => {
    expect(sleeps([
      'describe("x", () => {',
      "  beforeEach(() => { vi.useFakeTimers(); });",
      `  it("a", async () => { ${sleep(1)} });`,
      "});",
      `describe("y", () => { it("b", async () => { ${sleep(2)} }); });`,
    ].join("\n"))).toEqual([[`${T}:3`, "sleep", true], [`${T}:5`, "sleep", false]]);
  });

  it("leaves a shared wait real when a test outside the cover uses it, and mocked when none does", () => {
    const wait = "const wait = (ms) => new Promise((r) => setTimeout(r, ms));";
    const inside = 'it("a", async () => { vi.useFakeTimers(); await wait(5); });';
    expect(sleeps([wait, inside, 'it("b", async () => { await wait(5); });'].join("\n"))).toEqual([[`${T}:1`, "sleep", false]]);
    expect(sleeps([wait, inside].join("\n"))).toEqual([[`${T}:1`, "sleep", true]]);
  });

  it("fakes only what toFake lists", () => {
    const calls = `${sleep(5)}\nDate.now();`;
    expect(sleeps(`vi.useFakeTimers({ toFake: ["Date"] });\n${calls}`)).toEqual([[`${T}:2`, "sleep", false], [`${T}:3`, "wall-clock", true]]);
    expect(sleeps(`vi.useFakeTimers({ toFake: ["setTimeout"] });\n${calls}`)).toEqual([[`${T}:2`, "sleep", true], [`${T}:3`, "wall-clock", false]]);
    expect(sleeps(`vi.useFakeTimers({ shouldAdvanceTime: true });\n${calls}`)).toEqual([[`${T}:2`, "sleep", false], [`${T}:3`, "wall-clock", true]]);
  });

  it("fakes only what toFake lists when now pins the clock beside it", () => {
    const pin = 'function pin() { vi.useFakeTimers({ toFake: ["Date"], now: 0 }); }';
    expect(sleeps([pin, 'it("a", () => { pin(); });', `it("b", async () => { ${sleep(5)} });`].join("\n")))
      .toEqual([[`${T}:3`, "sleep", false]]);
  });

  it("leaves sleeps real for shouldAdvanceTime beside toFake, and fakes everything for now alone", () => {
    const test = `it("b", async () => { ${sleep(5)} });`;
    expect(sleeps(`vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });\n${test}`)).toEqual([[`${T}:2`, "sleep", false]]);
    expect(sleeps(`vi.useFakeTimers({ now: 0 });\n${test}`)).toEqual([[`${T}:2`, "sleep", true]]);
  });

  it("covers the whole file from its top", () => {
    expect(sleeps(["vi.useFakeTimers();", `it("a", async () => { ${sleep(5)} });`].join("\n"))).toEqual([[`${T}:2`, "sleep", true]]);
  });

  it("covers a helper's sleep only when every call into it is under the test's fake clock", () => {
    const H = "tests/helpers/wait.ts";
    const helper = "export const pause = () => new Promise((r) => setTimeout(r, 5));";
    const run = (test: string) => rows(mapOfTexts({ [T]: test, [H]: helper }, [[T, H]]), T).map(([site, , mocked]) => [site, mocked]);
    const head = 'import { pause } from "../helpers/wait.js";';
    expect(run(`${head}\nit("a", async () => { vi.useFakeTimers(); await pause(); });`)).toEqual([[`${H}:1`, true]]);
    expect(run(`${head}\nit("a", async () => { vi.useFakeTimers(); await pause(); });\nit("b", async () => { await pause(); });`))
      .toEqual([[`${H}:1`, false]]);
  });

  it("reads a long chain of functions each calling the next twice, finding the last one's sleep covered", () => {
    const n = 24;
    const chain = Array.from({ length: n }, (_, i) => i === n - 1
      ? `async function f${i}() { ${sleep(5)} }`
      : `async function f${i}() { await f${i + 1}(); await f${i + 1}(); }`);
    const text = ["beforeEach(() => { vi.useFakeTimers(); });", ...chain, 'it("a", async () => { await f0(); });'].join("\n");
    expect(sleeps(text)).toEqual([[`${T}:${n + 1}`, "sleep", true]]);
  });

  it("does not reach a beforeAll beside a beforeEach that fakes the clock, which runs first", () => {
    expect(sleeps([
      'describe("x", () => {',
      `  beforeAll(async () => { ${sleep(5)} });`,
      "  beforeEach(() => { vi.useFakeTimers(); });",
      '  it("a", () => {});',
      "});",
    ].join("\n"))).toEqual([[`${T}:2`, "sleep", false]]);
  });

  it("still reaches the suite's tests and hooks from a beforeAll", () => {
    expect(sleeps([
      'describe("x", () => {',
      "  beforeAll(() => { vi.useFakeTimers(); });",
      `  beforeEach(async () => { ${sleep(1)} });`,
      `  it("a", async () => { ${sleep(2)} });`,
      "});",
    ].join("\n"))).toEqual([[`${T}:3`, "sleep", true], [`${T}:4`, "sleep", true]]);
  });

  it("reaches only code after the fake-timer call in its own test or hook body", () => {
    expect(sleeps(`it("a", async () => { ${sleep(5)} vi.useFakeTimers(); });`)).toEqual([[`${T}:1`, "sleep", false]]);
    expect(sleeps(`beforeEach(async () => { ${sleep(5)} vi.useFakeTimers(); });\nit("a", async () => { ${sleep(6)} });`))
      .toEqual([[`${T}:1`, "sleep", false], [`${T}:2`, "sleep", true]]);
  });

  it("fakes Date and performance as separate clocks", () => {
    expect(sleeps('vi.useFakeTimers({ toFake: ["Date"] });\nperformance.now();\nDate.now();'))
      .toEqual([[`${T}:2`, "wall-clock", false], [`${T}:3`, "wall-clock", true]]);
    expect(sleeps('vi.useFakeTimers({ toFake: ["performance"] });\nperformance.now();\nDate.now();'))
      .toEqual([[`${T}:2`, "wall-clock", true], [`${T}:3`, "wall-clock", false]]);
  });

  it("leaves Date real for Jest's doNotFake naming it and for legacy fake timers", () => {
    expect(sleeps('jest.useFakeTimers({ doNotFake: ["Date"] });\nDate.now();')).toEqual([[`${T}:2`, "wall-clock", false]]);
    expect(sleeps(`jest.useFakeTimers({ doNotFake: ["Date"] });\n${sleep(5)}`)).toEqual([[`${T}:2`, "sleep", true]]);
    expect(sleeps("jest.useFakeTimers({ legacyFakeTimers: true });\nDate.now();")).toEqual([[`${T}:2`, "wall-clock", false]]);
  });

  it("leaves sleeps real and Date fake for Jest's advanceTimers, and fakes all for an option it does not read", () => {
    const calls = `${sleep(5)}\nDate.now();`;
    expect(sleeps(`jest.useFakeTimers({ advanceTimers: true });\n${calls}`)).toEqual([[`${T}:2`, "sleep", false], [`${T}:3`, "wall-clock", true]]);
    expect(sleeps(`vi.useFakeTimers({ shouldAdvanceTime: false });\n${calls}`)).toEqual([[`${T}:2`, "sleep", true], [`${T}:3`, "wall-clock", true]]);
    expect(sleeps(`vi.useFakeTimers({ toFake: ["Date"], loopLimit: 10 });\n${calls}`)).toEqual([[`${T}:2`, "sleep", true], [`${T}:3`, "wall-clock", true]]);
  });

  it("adds no cover for advanceTimersByTime", () => {
    expect(sleeps([
      'beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout"] }); });',
      'it("a", () => { vi.advanceTimersByTime(5); Date.now(); });',
    ].join("\n"))).toEqual([[`${T}:2`, "wall-clock", false]]);
  });

  it("does not cover a helper's load-time sleep from the test's top-level fake clock", () => {
    const B = "tests/helpers/boot.ts";
    const boot = "await new Promise((r) => setTimeout(r, 5));\nexport const ready = true;";
    const test = 'import { ready } from "../helpers/boot.js";\nvi.useFakeTimers();\nit("a", () => expect(ready).toBe(true));';
    expect(rows(mapOfTexts({ [T]: test, [B]: boot }, [[T, B]]), T)).toEqual([[`${B}:1`, "sleep", false, undefined]]);
  });
});

describe("a mocked helper file", () => {
  const T = "tests/unit/t.test.ts";
  const U = "tests/unit/u.test.ts";
  const H = "tests/helpers/h.ts";
  const D = "tests/helpers/deep.ts";
  const helper = 'import { deep } from "./deep.js";\nexport function launch() { deep(); }';
  const deep = 'import { spawn } from "node:child_process";\nexport function deep() { spawn("x"); }';
  const build = (test: string) => mapOfTexts(
    { [T]: test, [U]: 'import { launch } from "../helpers/h.js";\nlaunch();', [H]: helper, [D]: deep },
    [[T, H], ...(test.includes("deep.js") ? [[T, D] as [string, string]] : []), [U, H], [H, D]],
  );

  it("marks its behaviours, and those of a helper reached only through it, mocked for this test only", () => {
    const map = build('import { launch } from "../helpers/h.js";\nvi.mock("../helpers/h.js");\nlaunch();');
    expect(rows(map, T)).toEqual([[`${D}:2`, "spawn", true, undefined]]);
    expect(rows(map, U)).toEqual([[`${D}:2`, "spawn", false, undefined]]);
  });

  it("leaves a helper the test also reaches directly with its own result", () => {
    const map = build('import { launch } from "../helpers/h.js";\nimport { deep } from "../helpers/deep.js";\nvi.mock("../helpers/h.js");\nlaunch(); deep();');
    expect(rows(map, T)).toEqual([[`${D}:2`, "spawn", false, undefined]]);
  });

  it("does not take { spy: true } as a mock", () => {
    const map = build('import { launch } from "../helpers/h.js";\nvi.mock("../helpers/h.js", { spy: true });\nlaunch();');
    expect(rows(map, T)).toEqual([[`${D}:2`, "spawn", false, undefined]]);
  });
});

describe("a mocked helper file the test reaches through another helper", () => {
  const T = "tests/unit/t.test.ts";
  const A = "tests/helpers/a.ts";
  const B = "tests/helpers/b.ts";
  const C = "tests/helpers/c.ts";
  const b = 'import { spawn } from "node:child_process";\nexport type B = number;\nexport function start() { spawn("b"); }';
  const head = 'import type { B } from "../helpers/b.js";\nimport { run } from "../helpers/a.js";';
  const viaA = (mock: string, a: string, extra: Record<string, string> = {}, edges: Array<[string, string]> = []) =>
    rows(mapOfTexts({ [T]: `${head}\n${mock}\nrun();`, [A]: a, [B]: b, ...extra }, [[T, A], [A, B], ...edges]), T);

  it("marks the mocked file's behaviours mocked, also when the test imports it only as a type", () => {
    expect(viaA('vi.mock("../helpers/b.js");', 'import { start } from "./b.js";\nexport function run() { start(); }'))
      .toEqual([[`${B}:3`, "spawn", true, undefined]]);
  });

  it("leaves a helper the test also reaches through an unmocked helper with its own result", () => {
    const c = 'import { spawn } from "node:child_process";\nexport function go() { spawn("c"); }';
    const bWithC = `import { go } from "./c.js";\n${b}\nexport function viaB() { go(); }`;
    const a = 'import { viaB } from "./b.js";\nimport { go } from "./c.js";\nexport function run() { viaB(); go(); }';
    expect(rows(mapOfTexts(
      { [T]: `${head}\nvi.mock("../helpers/b.js");\nrun();`, [A]: a, [B]: bWithC, [C]: c },
      [[T, A], [A, B], [A, C], [B, C]],
    ), T)).toEqual([[`${C}:2`, "spawn", false, undefined]]);
  });

  it("does not take { spy: true } on it as a mock", () => {
    expect(viaA('vi.mock("../helpers/b.js", { spy: true });', 'import { start } from "./b.js";\nexport function run() { start(); }'))
      .toEqual([[`${B}:3`, "spawn", false, undefined]]);
  });
});

/**
 * A map built as analyze builds it: a file enters the behaviours map only with
 * facts, mocks or relative imports (`collectTestBehaviors`), so a pure-constants
 * file is in the inventory and absent from the map.
 */
function keptMapOfTexts(texts: Record<string, string>, edges: Array<[string, string]>) {
  const behaviors = new Map<string, FileTestBehaviors>();
  for (const [path, text] of Object.entries(texts)) {
    const b = extractJsTsTestBehaviors(text, path);
    if (b.facts.length > 0 || b.mocks.length > 0 || (b.uses?.specs.size ?? 0) > 0) behaviors.set(path, b);
  }
  return buildTestsMap({
    files: Object.keys(texts).map((path) => ({ path, role: "test", language: "TypeScript", size: 1, lineCount: 1, hash: "h" }) as FileEntry),
    imports: { edges: edges.map(([from, to]) => ({ from, to, type: "static" as const, symbols: [] })), external: [], summary: {} as Imports["summary"] },
    callGraph: { functions: [], edges: [], summary: {} as CallGraph["summary"] },
    behaviors,
  });
}

describe("helper uses: barrels, load-time initializers and object-literal exports", () => {
  const T = "tests/unit/t.test.ts";
  const I = "tests/helpers/index.ts";
  const C = "tests/helpers/consts.ts";
  const S = "tests/helpers/server.ts";
  const M = "tests/helpers/more.ts";
  const H = "tests/helpers/h.ts";
  const server = 'import { spawn } from "node:child_process";\nexport function start() { spawn("x"); }';
  const viaIndex = (index: string) => {
    const texts = { [T]: 'import { start } from "../helpers/index.js";\nit("a", () => start());', [I]: index, [C]: "export const PORT = 4000;", [S]: server, [M]: 'export * from "./consts.js";' };
    const edges: Array<[string, string]> = [[T, I], [I, C], [I, S], [I, M], [M, C]];
    const map = keptMapOfTexts(texts, edges);
    return rows(map, T);
  };
  const started = [[`${S}:2`, "spawn", false, undefined]];

  it.each([
    ["a constants file", "consts"],
    ["a nested barrel", "more"],
  ])("resolves an export * barrel through whichever candidate names the export, %s listed first", (_, first) => {
    expect(viaIndex(`export * from "./${first}.js";\nexport * from "./server.js";`)).toEqual(started);
  });

  it("resolves an export * barrel listing the naming candidate first", () => {
    expect(viaIndex('export * from "./server.js";\nexport * from "./consts.js";')).toEqual(started);
  });

  it("counts a barrel no candidate resolves whole, as importOnly", () => {
    const texts = { [T]: 'import { missing } from "../helpers/index.js";\nit("a", () => missing());', [I]: 'export * from "./server.js";', [S]: server };
    expect(rows(keptMapOfTexts(texts, [[T, I], [I, S]]), T)).toEqual([[`${S}:2`, "spawn", undefined, true]]);
  });

  const head = 'import { spawn } from "node:child_process";';
  const initializers = [
    'export const ready = new Promise((r) => { spawn("boot"); r(1); });',
    'export const ready = [1, 2].map(() => spawn("boot"));',
    'export const ready = (() => spawn("boot"))();',
  ];

  const loaders = [
    ["awaiting it", 'import { ready } from "../helpers/h.js";\nit("a", async () => { await ready; });'],
    ["a side-effect import", 'import "../helpers/h.js";\nit("a", () => {});'],
  ];
  it.each(initializers.flatMap((init) => loaders.map(([how, test]) => [init, how, test])))(
    "runs code in the initializer %s on load, %s",
    (init, _, test) => {
      expect(rows(keptMapOfTexts({ [T]: test, [H]: `${head}\n${init}` }, [[T, H]]), T)).toEqual([[`${H}:2`, "spawn", false, undefined]]);
    },
  );

  const call = 'import { helpers } from "../helpers/h.js";\nit("a", () => helpers.start());';
  const forms = [
    ["shorthand", `${head}\nfunction start() { spawn("x"); }\nexport const helpers = { start };`],
    ["start: start", `${head}\nfunction start() { spawn("x"); }\nexport const helpers = { start: start };`],
    ["an inline arrow", `${head}\nexport const helpers = { start: () => spawn("x") };`],
    ["an inline method", `${head}\nexport const helpers = { start() { spawn("x"); } };`],
  ];

  it.each(forms)("reaches the same-file function a member of an exported object literal names, written as %s", (_, helper) => {
    expect(rows(keptMapOfTexts({ [T]: call, [H]: helper }, [[T, H]]), T)).toEqual([[`${H}:2`, "spawn", false, undefined]]);
  });

  it("reaches only the member called, and every member as importOnly when the object is passed whole", () => {
    const two = `${head}\nexport const helpers = { start() { spawn("x"); }, stop() { spawn("y"); } };`;
    expect(rows(keptMapOfTexts({ [T]: call, [H]: two }, [[T, H]]), T)).toEqual([[`${H}:2`, "spawn", false, undefined]]);
    const passed = 'import { helpers } from "../helpers/h.js";\nit("a", () => use(helpers));';
    expect(rows(keptMapOfTexts({ [T]: passed, [H]: forms[2][1] }, [[T, H]]), T)).toEqual([[`${H}:2`, "spawn", undefined, true]]);
  });
});

describe("a mock covers only what it replaces", () => {
  const T = "tests/unit/t.test.ts";
  const H = "tests/helpers/h.ts";
  const helper = 'import { spawn } from "node:child_process";\nexport function launch() { spawn("x"); }\nexport function other() { return 1; }';
  const withH = (test: string) => rows(mapOfTexts({ [T]: test, [H]: helper }, [[T, H]]), T);
  const head = 'import { launch } from "../helpers/h.js";';

  it("does not take a helper mock whose factory keeps the original as a mock of it", () => {
    const factory = "async (importOriginal) => ({ ...(await importOriginal()), other: vi.fn() })";
    expect(withH(`${head}\nvi.mock("../helpers/h.js", ${factory});\nit("a", () => launch());`)).toEqual([[`${H}:2`, "spawn", false, undefined]]);
    const actual = 'async () => ({ ...(await vi.importActual("../helpers/h.js")), other: vi.fn() })';
    expect(withH(`${head}\nvi.mock("../helpers/h.js", ${actual});\nit("a", () => launch());`)).toEqual([[`${H}:2`, "spawn", false, undefined]]);
    expect(withH(`${head}\nvi.mock("../helpers/h.js", () => ({ launch: vi.fn() }));\nit("a", () => launch());`)).toEqual([[`${H}:2`, "spawn", true, undefined]]);
  });

  it("does not let vi.doMock reach a static import, and lets it reach a later dynamic import in the same body", () => {
    expect(withH(`${head}\nit("a", () => { vi.doMock("../helpers/h.js"); launch(); });`)).toEqual([[`${H}:2`, "spawn", false, undefined]]);
    const dynamic = 'it("a", async () => { vi.doMock("../helpers/h.js"); const { launch } = await import("../helpers/h.js"); launch(); });';
    expect(withH(dynamic)).toEqual([[`${H}:2`, "spawn", true, undefined]]);
  });

  it("runs an automocked helper's load code as real", () => {
    const B = "tests/helpers/boot.ts";
    const boot = 'import { spawn } from "node:child_process";\nspawn("boot");\nexport const ok = 1;';
    const test = 'import { ok } from "../helpers/boot.js";\nvi.mock("../helpers/boot.js");\nit("a", () => expect(ok).toBe(1));';
    expect(rows(mapOfTexts({ [T]: test, [B]: boot }, [[T, B]]), T)).toEqual([[`${B}:2`, "spawn", false, undefined]]);
    expect(withH(`${head}\nvi.mock("../helpers/h.js");\nit("a", () => launch());`)).toEqual([[`${H}:2`, "spawn", true, undefined]]);
  });

  it("resolves a relative module mock from its own file before matching a fact's module", () => {
    const S = "tests/helpers/s.ts";
    const server = 'import { createServer } from "./app.js";\nexport function start() { const s = createServer(); s.listen(0); }';
    const run = (mock: string) => rows(mapOfTexts(
      { [T]: `import { start } from "../helpers/s.js";\n${mock}\nit("a", () => start());`, [S]: server },
      [[T, S]],
    ), T);
    expect(run('vi.mock("./app.js");')).toEqual([[`${S}:2`, "bind", false, undefined]]);
    expect(run('vi.mock("../helpers/app.js");')).toEqual([[`${S}:2`, "bind", true, undefined]]);
  });

  it("does not let a spy cover a call through a promisify wrapper made before it", () => {
    const test = [
      'import * as cp from "node:child_process";',
      'import { promisify } from "node:util";',
      "const execAsync = promisify(cp.exec);",
      'it("a", async () => { vi.spyOn(cp, "exec").mockImplementation(() => {}); await execAsync("ls"); });',
    ].join("\n");
    expect(rows(mapOfTexts({ [T]: test }), T)).toEqual([[`${T}:4`, "spawn", false, undefined]]);
    expect(rows(mapOfTexts({ [T]: test.replace(/vi\.spyOn[^;]*;/, 'vi.mock("node:child_process");') }), T))
      .toEqual([[`${T}:4`, "spawn", true, undefined]]);
  });

  it("reads promisify(require(\"child_process\").exec) as a spawn", () => {
    const test = [
      'const util = require("util");',
      'const execAsync = util.promisify(require("child_process").exec);',
      'it("a", async () => { await execAsync("ls"); });',
    ].join("\n");
    expect(rows(mapOfTexts({ [T]: test }), T)).toEqual([[`${T}:3`, "spawn", false, undefined]]);
  });
});

describe("network calls to this machine", () => {
  const T = "tests/unit/t.test.ts";
  const loopback = (text: string) =>
    mapOfTexts({ [T]: `import http from "node:http";\nimport net from "node:net";\n${text}` }).tests[0].behaviors.map((b) => [b.callee, b.kind, b.loopback]);

  it("marks a literal URL, a template's fixed host, a host property, an assigned name and a local function's return", () => {
    expect(loopback([
      'fetch("http://127.0.0.1:3000/x");',
      "fetch(`http://localhost:${port}/x`);",
      'http.request({ host: "127.0.0.1", port });',
      'const base = "http://[::1]:8080"; fetch(base);',
      'function url() { return "http://localhost/a"; } fetch(url());',
      'net.connect(port, "localhost");',
    ].join("\n"))).toEqual([
      ["fetch", "network", true],
      ["fetch", "network", true],
      ["http.request", "network", true],
      ["fetch", "network", true],
      ["fetch", "network", true],
      ["net.connect", "network", true],
    ]);
  });

  it("keeps a parameter, a name local in one assignment only, a look-alike host and a template-built host as network", () => {
    expect(loopback([
      "function get(u) { return fetch(u); }",
      'let target = "http://127.0.0.1/"; target = "https://example.com/"; fetch(target);',
      'fetch("http://localhost.example.com/");',
      "fetch(`http://${host}/`);",
    ].join("\n"))).toEqual([
      ["fetch", "network", undefined],
      ["fetch", "network", undefined],
      ["fetch", "network", undefined],
      ["fetch", "network", undefined],
    ]);
  });

  it("marks a template that starts with a name holding only local URLs, followed by a path, query, fragment or substitution", () => {
    expect(loopback([
      "let base;",
      'beforeAll(() => { base = `http://127.0.0.1:${port}`; });',
      "it('a', async () => { await fetch(`${base}/x`); });",
      "it('b', async () => { await fetch(`${base}?q`); await fetch(`${base}#f`); await fetch(`${base}`); });",
      "async function serve() { return `http://127.0.0.1:${port}`; }",
      "it('c', async () => { const root = await serve(); await fetch(`${root}${path}`); });",
    ].join("\n"))).toEqual(Array.from({ length: 5 }, () => ["fetch", "network", true]));
  });

  it("keeps a template that starts with a parameter, a name local in one assignment only, or a name followed by host text as network", () => {
    expect(loopback([
      "function get(base) { return fetch(`${base}/x`); }",
      'let mixed = "http://127.0.0.1"; mixed = "https://example.com"; fetch(`${mixed}/x`);',
      'const local = "http://localhost"; fetch(`${local}.example.com/x`);',
    ].join("\n"))).toEqual([
      ["fetch", "network", undefined],
      ["fetch", "network", undefined],
      ["fetch", "network", undefined],
    ]);
  });

  it("follows a name only to its own binding, never to a for…of, destructured or imported one of the same name", () => {
    expect(loopback([
      'import { url as shared } from "./config.js";',
      'import { url } from "./config.js";',
      'it("a", async () => { const url = "http://127.0.0.1:1/x"; await fetch(url); });',
      'it("b", async () => { for (const url of ["https://example.com/"]) await fetch(url); });',
      'it("c", async () => { const { url } = config; await fetch(url); });',
      'it("d", async () => { await fetch(url); });',
      'it("e", async () => { try { x(); } catch (url) { await fetch(url); } await fetch(shared); });',
    ].join("\n"))).toEqual([
      ["fetch", "network", true],
      ["fetch", "network", undefined],
      ["fetch", "network", undefined],
      ["fetch", "network", undefined],
      ["fetch", "network", undefined],
      ["fetch", "network", undefined],
    ]);
  });

  it("keeps ${base}${tail} as network when a known tail extends the host, and loopback when it starts a path or is unknown", () => {
    expect(loopback([
      'const base = "http://localhost";',
      'it("a", async () => { const tail = ".evil.com/x"; await fetch(`${base}${tail}`); });',
      'it("b", async () => { const tail = "/x"; await fetch(`${base}${tail}`); });',
      'it("c", async () => { for (const tail of [".evil.com/x"]) await fetch(`${base}${tail}`); });',
    ].join("\n"))).toEqual([
      ["fetch", "network", undefined],
      ["fetch", "network", true],
      ["fetch", "network", true],
    ]);
  });

  it("judges a request by its options' host or hostname over its URL", () => {
    expect(loopback([
      'http.request("http://localhost/x", { hostname: "example.com" });',
      'http.request("https://example.com/x", { hostname: "127.0.0.1" });',
      'http.request("http://localhost/x", { method: "GET" });',
    ].join("\n"))).toEqual([
      ["http.request", "network", undefined],
      ["http.request", "network", true],
      ["http.request", "network", true],
    ]);
  });
});

describe("sample tests under a fixtures directory", () => {
  const S = "tests/fixtures/app/tests/unit/s.test.ts";
  const T = "tests/unit/t.test.ts";
  /** Sample source code: under a fixtures directory but not test-side. */
  const B = "fixtures/app/src/b.ts";
  const spawns = 'import { execSync } from "node:child_process";\nit("s", () => execSync("x"));';
  const entry = (path: string, role: FileEntry["role"]): FileEntry => ({ path, role, language: "TypeScript", size: 1, lineCount: 1, hash: "h" }) as FileEntry;
  const edge = (from: string, to: string) => ({ from, to, type: "static" as const, symbols: [] });
  const fn = (file: string, name: string) => ({ file, name, qualifiedName: name, line: 1, column: 1, isExported: true });
  const build = (withSample: boolean) => buildTestsMap({
    files: [entry("src/a.ts", "source"), entry(B, "source"), entry(T, "test"), ...(withSample ? [entry(S, "test")] : [])],
    imports: {
      edges: [edge(T, "src/a.ts"), ...(withSample ? [edge(S, "src/a.ts"), edge(S, B)] : [])],
      external: [],
      summary: {} as Imports["summary"],
    },
    callGraph: { functions: [fn("src/a.ts", "a"), fn(B, "b")], edges: [], summary: {} as CallGraph["summary"] },
    behaviors: new Map<string, FileTestBehaviors>([
      [T, extractJsTsTestBehaviors('it("t", () => 1);', T)],
      ...(withSample ? [[S, extractJsTsTestBehaviors(spawns, S)] as [string, FileTestBehaviors]] : []),
    ]),
  });

  it("keeps the entry with fixture: true, in no total, tier or testedBy, and counts it in the summary", () => {
    const map = build(true);
    const without = build(false);
    expect(validateModule("tests", map).ok).toBe(true);
    expect(map.tests.find((t) => t.path === S)).toMatchObject({ fixture: true, behaviors: [{ kind: "spawn", mocked: false }] });
    expect(map.summary).toEqual({ ...without.summary, fixtureTestFiles: 1 });
    expect(map.sources).toEqual(without.sources);
    expect(without.summary.fixtureTestFiles).toBeUndefined();
    expect(testsPhaseLine(map.summary)).toBe("1 test files, 1 of 2 source files reached, 1 sample file under fixtures directories set aside");
    expect(testsPhaseLine(without.summary)).toBe("1 test files, 1 of 2 source files reached");
  });

  it("still gives a real test that imports a sample its spawn", () => {
    const map = mapOfTexts(
      {
        [T]: 'import { run } from "../fixtures/run.js";\nrun();',
        "tests/fixtures/run.ts": 'import { execSync } from "node:child_process";\nexport const run = () => execSync("x");',
      },
      [[T, "tests/fixtures/run.ts"]],
    );
    expect(rows(map, T)).toEqual([["tests/fixtures/run.ts:2", "spawn", false, undefined]]);
  });

  it("does not report a source file under a fixtures directory as untested", () => {
    // src/a.ts is reached; B is reached by no real test but is sample code.
    expect(untestedSources(build(false).sources).map((s) => s.path)).toEqual([]);
  });
});

describe("waits and programs through a wrapper", () => {
  const T = "tests/unit/t.test.ts";
  const kinds = (text: string) => extractJsTsTestBehaviors(text, T).facts.map((f) => [f.kind, f.line]);

  it("counts a timer that resolves through a wrapper unless its handle is kept, and not one that only rejects", () => {
    expect(kinds([
      "await new Promise((resolve) => setTimeout(() => resolve(1), 10));",
      "await new Promise((resolve) => { const t = setTimeout(() => resolve(1), 10); });",
      "await new Promise((_, reject) => setTimeout(() => reject(new Error()), 10));",
      "await new Promise((resolve) => setTimeout(() => { resolve(); }, 10));",
    ].join("\n"))).toEqual([["sleep", 1], ["sleep", 4]]);
  });

  it("reads promisify(exec) at the top of a test file, exec renamed, as a spawn", () => {
    const map = mapOfTexts({ [T]: [
      'import { promisify } from "node:util";',
      'import { exec as execCb } from "node:child_process";',
      "const run = promisify(execCb);",
      'it("t", async () => { await run("git status"); });',
    ].join("\n") });
    expect(rows(map, T)).toEqual([[`${T}:4`, "spawn", false, undefined]]);
  });

  it("reads promisify(execFile) inside a helper function the test calls, and a mock of child_process covers it", () => {
    const H = "tests/helpers/git.ts";
    const helper = [
      'import util from "util";',
      'import { execFile } from "child_process";',
      "export async function git() {",
      "  const ef = util.promisify(execFile);",
      '  await ef("git", []);',
      "}",
    ].join("\n");
    const run = (test: string) => rows(mapOfTexts({ [T]: test, [H]: helper }, [[T, H]]), T);
    expect(run('import { git } from "../helpers/git.js";\nawait git();')).toEqual([[`${H}:5`, "spawn", false, undefined]]);
    expect(run('import { git } from "../helpers/git.js";\nvi.mock("node:child_process");\nawait git();')).toEqual([[`${H}:5`, "spawn", true, undefined]]);
    expect(kinds('import { promisify } from "util";\nimport { exec } from "child_process";\npromisify(exec)("ls");')).toEqual([["spawn", 3]]);
  });

  it("does not read a promisified name from another file, promisify(readFile), or a name also assigned something else", () => {
    expect(kinds('import { run } from "./run.js";\nrun("x");')).toEqual([]);
    expect(kinds('import { promisify } from "util";\nimport { readFile } from "fs";\nconst read = promisify(readFile);\nread("f");')).toEqual([]);
    expect(kinds('import { promisify } from "util";\nimport { exec } from "child_process";\nlet r = promisify(exec);\nr = other;\nr("x");')).toEqual([]);
  });
});
