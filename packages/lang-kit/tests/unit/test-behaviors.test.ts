import { describe, expect, it } from "vitest";
import {
  matchTestBehavior,
  typescriptTestBehaviorPatterns as table,
  typescriptTestMockPatterns as mocks,
  typescriptTestTimingPatterns as timing,
  type TestBehaviorCall,
} from "../../src/index.js";

const kindOf = (call: Omit<TestBehaviorCall, "line">) => matchTestBehavior(table, { line: 1, ...call })?.kind;

describe("matchTestBehavior with the TypeScript table", () => {
  it("yields the fact a pack emits: kind, line, callee as written, module and awaited", () => {
    expect(matchTestBehavior(table, { line: 7, callee: "cp.execSync", module: "node:child_process" }))
      .toEqual({ kind: "spawn", line: 7, callee: "cp.execSync", module: "node:child_process" });
    expect(matchTestBehavior(table, { line: 3, callee: "sleep", module: "timers/promises", resolvedName: "setTimeout", awaited: true }))
      .toEqual({ kind: "sleep", line: 3, callee: "sleep", module: "timers/promises", awaited: true });
  });

  it("finds spawns through child_process names, aliases and execa", () => {
    for (const name of ["spawn", "exec", "execFile", "fork", "spawnSync", "execSync", "execFileSync"]) {
      expect(kindOf({ callee: name, module: "child_process" })).toBe("spawn");
    }
    expect(kindOf({ callee: "run", module: "node:child_process", resolvedName: "spawn" })).toBe("spawn");
    expect(kindOf({ callee: "$", module: "execa" })).toBe("spawn");
  });

  it("finds binds: createServer on net, http, https and any .listen", () => {
    expect(kindOf({ callee: "http.createServer", module: "node:http" })).toBe("bind");
    expect(kindOf({ callee: "net.createServer", module: "net" })).toBe("bind");
    expect(kindOf({ callee: "server.listen" })).toBe("bind");
    expect(kindOf({ callee: "app.listen", module: "express" })).toBe("bind");
  });

  it("finds network calls: fetch, http(s) request/get, net.connect, undici, axios", () => {
    expect(kindOf({ callee: "fetch" })).toBe("network");
    expect(kindOf({ callee: "https.get", module: "https" })).toBe("network");
    expect(kindOf({ callee: "http.request", module: "node:http" })).toBe("network");
    expect(kindOf({ callee: "net.connect", module: "net" })).toBe("network");
    expect(kindOf({ callee: "request", module: "undici" })).toBe("network");
    expect(kindOf({ callee: "axios.get", module: "axios" })).toBe("network");
    expect(kindOf({ callee: "axios", module: "axios", resolvedName: "default" })).toBe("network");
  });

  it("matches only the undici and axios exports that make a request", () => {
    expect(kindOf({ callee: "new MockAgent", module: "undici", resolvedName: "MockAgent" })).toBeUndefined();
    expect(kindOf({ callee: "setGlobalDispatcher", module: "undici" })).toBeUndefined();
    expect(kindOf({ callee: "axios.isAxiosError", module: "axios" })).toBeUndefined();
    expect(kindOf({ callee: "axios.create", module: "axios" })).toBeUndefined();
    expect(kindOf({ callee: "undici.fetch", module: "undici" })).toBe("network");
    expect(kindOf({ callee: "axios.post", module: "axios" })).toBe("network");
  });

  it("counts setTimeout as a sleep only when awaited or from timers/promises", () => {
    expect(kindOf({ callee: "setTimeout", awaited: true })).toBe("sleep");
    expect(kindOf({ callee: "setTimeout" })).toBeUndefined();
    expect(kindOf({ callee: "setTimeout", module: "node:timers/promises" })).toBe("sleep");
  });

  it("finds wall-clock reads, but not new Date with an argument", () => {
    expect(kindOf({ callee: "Date.now" })).toBe("wall-clock");
    expect(kindOf({ callee: "performance.now" })).toBe("wall-clock");
    expect(kindOf({ callee: "new Date", argumentCount: 0 })).toBe("wall-clock");
    expect(kindOf({ callee: "new Date", argumentCount: 1 })).toBeUndefined();
  });

  it("matches a global pattern only when the callee is not bound to a module", () => {
    expect(kindOf({ callee: "fetch", module: "./fake-fetch.js" })).toBeUndefined();
  });

  it("does not treat fake-timer calls as behaviours and names them and the mock calls", () => {
    expect(kindOf({ callee: "vi.useFakeTimers" })).toBeUndefined();
    expect(kindOf({ callee: "vi.advanceTimersByTime" })).toBeUndefined();
    expect(table.fakeTimerCalls).toContain("vi.useFakeTimers");
    expect(table.mockCalls).toEqual(expect.arrayContaining(["vi.mock", "jest.mock"]));
  });
});

describe("typescriptTestMockPatterns (experimental, outside the pack contract)", () => {
  it("is a separate table, so the pack contract's table keeps its own fields", () => {
    expect(Object.keys(table).sort()).toEqual(["fakeTimerCalls", "mockCalls", "patterns"]);
    expect(mocks.spyCalls).toEqual(["vi.spyOn", "jest.spyOn"]);
    expect(mocks.globalObjects).toEqual(["globalThis", "global", "window"]);
  });

  it("names each spy replacement with its Once form", () => {
    for (const m of ["mockImplementation", "mockReturnValue", "mockResolvedValue", "mockRejectedValue"]) {
      expect(mocks.spyReplacements).toEqual(expect.arrayContaining([m, `${m}Once`]));
    }
    expect(mocks.spyReplacements).toHaveLength(8);
  });

  it("names calls that make fakes and the server and app factories whose .listen binds", () => {
    expect(mocks.mockValueCalls).toEqual(expect.arrayContaining(["vi.fn", "jest.fn"]));
    for (const name of ["createServer", "createSecureServer", "express", "fastify", "createApp", "buildServer", "startServer"]) {
      expect(mocks.serverFactory.test(name), name).toBe(true);
    }
    for (const name of ["createMemoryHistory", "createStore", "useHistory", "listen"]) {
      expect(mocks.serverFactory.test(name), name).toBe(false);
    }
  });

  it("names the toFake option and the timers that fake sleeps and clock reads", () => {
    expect(mocks.fakeTimerOptions).toEqual({ option: "toFake", sleep: ["setTimeout"], wallClock: ["Date", "performance"] });
  });

  it("names now as the option that only pins the fake clock beside toFake", () => {
    expect(mocks.fakeTimerClockStartOptions).toEqual(["now"]);
  });

  it("names performance as a clock of its own, and the Jest and Vitest options that leave timers or clocks real", () => {
    expect(mocks.performanceClock).toEqual({ name: "performance", callees: ["performance.now"], module: "perf_hooks" });
    expect(mocks.fakeTimerExcludeOption).toBe("doNotFake");
    expect(mocks.fakeTimerLegacyOption).toBe("legacyFakeTimers");
    expect(mocks.fakeTimerAdvanceOptions).toEqual(["shouldAdvanceTime", "advanceTimers"]);
  });

  it("names only the calls that install a fake clock, not those that advance one", () => {
    expect(table.fakeTimerCalls).toEqual(["vi.useFakeTimers", "jest.useFakeTimers"]);
  });

  it("names promisify from util and the child_process functions it turns into a spawn, outside the contract's table", () => {
    expect(mocks.promisify).toEqual({ module: "util", callee: "promisify", wraps: { module: "child_process", callees: ["exec", "execFile"] } });
    expect(table.patterns.some((p) => p.callee === "promisify")).toBe(false);
  });

  it("names the module mocks that are not hoisted and the calls a factory loads the real module with", () => {
    expect(mocks.deferredMockCalls).toEqual(["vi.doMock", "jest.doMock"]);
    expect(table.mockCalls).toEqual(expect.arrayContaining(mocks.deferredMockCalls));
    expect(mocks.actualImportCalls).toEqual(["vi.importActual", "jest.requireActual"]);
  });
});

describe("typescriptTestTimingPatterns (experimental, outside the pack contract)", () => {
  it("names each setTimeout form's delay argument; the pack contract's table and fact keep their fields", () => {
    expect(timing.sleepDelays).toEqual([
      { module: "timers/promises", callee: "setTimeout", delayArgument: 0 },
      { callee: "setTimeout", delayArgument: 1 },
    ]);
    expect(Object.keys(table).sort()).toEqual(["fakeTimerCalls", "mockCalls", "patterns"]);
    // A zero delay is the consumer's rule: the contract's matcher still matches it, with no new field.
    expect(matchTestBehavior(table, { line: 1, callee: "setTimeout", awaited: true, argumentCount: 2 }))
      .toEqual({ kind: "sleep", line: 1, callee: "setTimeout", awaited: true });
  });

  it("names beforeAll as the hook that runs once before every per-test hook", () => {
    expect(timing.onceBeforeHookCalls).toEqual(["beforeAll"]);
    expect(timing.hookCalls).toEqual(expect.arrayContaining([...timing.onceBeforeHookCalls]));
  });

  it("names test bodies and assertions", () => {
    expect(timing.testCalls).toEqual(["it", "test"]);
    expect(timing.hookCalls).toEqual(["beforeEach", "afterEach", "beforeAll", "afterAll"]);
    expect(timing.suiteCalls).toEqual(["describe"]);
    expect(timing.assertionCalls).toEqual(["expect", "assert"]);
    expect(timing.assertionModules).toEqual(["assert", "assert/strict"]);
  });
});
