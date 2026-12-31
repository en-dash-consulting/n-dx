import { describe, it, expect } from "vitest";
import { floorScopes, globToRegExp, measureScopes, suiteCoverage, testsOutcome } from "../../scripts/lib/coverage-floors.mjs";

const FLOORS = { statements: 80, branches: 70, functions: 75, lines: 80 };
const counts = (covered, total) => ({ covered, total, skipped: 0, pct: total ? (covered * 100) / total : 100 });
const entry = (covered, total) => ({ statements: counts(covered, total), branches: counts(covered, total), functions: counts(covered, total), lines: counts(covered, total) });
const RAN = { ran: true, passed: true, log: "" };

describe("coverage floors", () => {
  it("reads a package's whole-report floors and root's per-glob ones", () => {
    expect(floorScopes(FLOORS)).toEqual([{ scope: "all", floors: FLOORS }]);
    expect(floorScopes({ "packages/core/**": FLOORS })).toEqual([{ scope: "packages/core/**", floors: FLOORS }]);
    expect(floorScopes(undefined)).toEqual([]);
  });

  it("names each metric below its floor with its number and floor", () => {
    const summary = { total: { ...entry(90, 100), branches: counts(60, 100) } };
    const [scope] = measureScopes(FLOORS, summary, "/repo/packages/rex");
    expect(scope.measured).toBe(true);
    expect(scope.below).toEqual([{ metric: "branches", actual: 60, floor: 70 }]);
  });

  it("passes a metric exactly at its floor", () => {
    const summary = { total: entry(80, 100) };
    const [scope] = measureScopes({ ...FLOORS, branches: 80, functions: 80 }, summary, "/r");
    expect(scope.actual).toEqual({ statements: 80, branches: 80, functions: 80, lines: 80 });
    expect(scope.below).toEqual([]);
  });

  it("measures root's glob from the files under it, not the report's total", () => {
    const summary = {
      // The total counts scripts/ too, which is far below the floor.
      total: entry(100, 1000),
      "/repo/packages/core/cli.js": entry(90, 100),
      "/repo/packages/core/lib/x.js": entry(80, 100),
      "/repo/scripts/run.mjs": entry(10, 800),
    };
    const [scope] = measureScopes({ "packages/core/**": FLOORS }, summary, "/repo");
    expect(scope.actual.lines).toBe(85);
    expect(scope.below).toEqual([]);
  });

  it("measures a glob on Windows paths", () => {
    const summary = { total: entry(0, 1), "C:\\repo\\packages\\core\\cli.js": entry(50, 100) };
    const [scope] = measureScopes({ "packages/core/**": FLOORS }, summary, "C:\\repo");
    expect(scope.measured).toBe(true);
    expect(scope.actual.lines).toBe(50);
  });

  it("treats a glob no file falls in as not measured, not as fine", () => {
    const summary = { total: entry(100, 100), "/repo/scripts/a.mjs": entry(100, 100) };
    const record = suiteCoverage({ suite: "root", thresholds: { "packages/core/**": FLOORS }, summary, summaryRoot: "/repo", run: RAN });
    expect(record.measured).toBe(false);
    expect(record.reason).toContain("packages/core/**");
  });

  it("reports a suite with no summary as not measured, with the reason", () => {
    const record = suiteCoverage({ suite: "rex", thresholds: FLOORS, summary: null, summaryRoot: "/r", run: RAN, missingReason: "coverage summary is from an earlier run" });
    expect(record).toMatchObject({ suite: "rex", measured: false, reason: "coverage summary is from an earlier run" });
    expect(record.scopes).toEqual([{ scope: "all", floors: FLOORS, measured: false, actual: null, below: [] }]);
  });

  it("reports a suite without a floor as not measured", () => {
    const record = suiteCoverage({ suite: "x", thresholds: undefined, summary: { total: entry(1, 1) }, summaryRoot: "/r", run: RAN });
    expect(record.measured).toBe(false);
    expect(record.reason).toBe("no coverage floor in its vitest config");
  });

  it("supports a negative floor as the most uncovered items allowed", () => {
    const [scope] = measureScopes({ lines: -5 }, { total: entry(90, 100) }, "/r");
    expect(scope.below).toEqual([{ metric: "lines", actual: 10, floor: -5 }]);
  });

  it("matches globs the way the configs write them", () => {
    expect(globToRegExp("packages/core/**").test("packages/core/a/b.js")).toBe(true);
    expect(globToRegExp("packages/core/**").test("packages/corex/a.js")).toBe(false);
    expect(globToRegExp("src/**/*.{ts,js}").test("src/a.ts")).toBe(true);
    expect(globToRegExp("src/**/*.{ts,js}").test("src/a/b.js")).toBe(true);
    expect(globToRegExp("src/*.ts").test("src/a/b.ts")).toBe(false);
  });
});

describe("tests outcome apart from the floors", () => {
  it("passes a suite that passed and fails one with a failing test", () => {
    expect(testsOutcome({ ran: true, passed: true, log: "", belowFloor: false })).toBe("passed");
    expect(testsOutcome({ ran: true, passed: false, log: "      Tests  2 failed | 10 passed (12)", belowFloor: true })).toBe("failed");
    expect(testsOutcome({ ran: true, passed: false, log: "\u001b[31m Test Files  1 failed\u001b[39m", belowFloor: true })).toBe("failed");
    expect(testsOutcome({ ran: true, passed: false, log: "      Errors  1 error", belowFloor: false })).toBe("failed");
  });

  it("blames the floor when it explains the failure and no test failed", () => {
    const log = "      Tests  12 passed (12)\nERROR: Coverage for lines (50%) does not meet global threshold (60%)";
    expect(testsOutcome({ ran: true, passed: false, log, belowFloor: true })).toBe("passed");
  });

  it("counts an unexplained failure as a test failure, and a suite that never ran as not run", () => {
    expect(testsOutcome({ ran: true, passed: false, log: null, belowFloor: false })).toBe("failed");
    expect(testsOutcome({ ran: false, passed: false, log: null, belowFloor: false })).toBe("not-run");
  });
});
