import { describe, expect, it } from "vitest";
import {
  matchTestBehavior,
  typescriptTestBehaviorPatterns as table,
  typescriptTestMockPatterns as mocks,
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
});
