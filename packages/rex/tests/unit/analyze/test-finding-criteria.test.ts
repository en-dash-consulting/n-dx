import { describe, it, expect } from "vitest";
import { testFindingCriteria } from "../../../src/analyze/test-finding-criteria.js";

describe("testFindingCriteria", () => {
  it("names the untested file and each export from the anchors, then counts the rest", () => {
    expect(testFindingCriteria({
      text: "Untested: src/p.ts exports 7 functions no test reaches (a, b, c, d, e, f, g)",
      related: ["src/p.ts"],
      anchors: ["a", "b", "c", "d", "e", "f", "g"].map((symbol) => ({ file: "src/p.ts", symbol })),
    })).toEqual([
      "Tests reach src/p.ts",
      "Tests exercise a",
      "Tests exercise b",
      "Tests exercise c",
      "Tests exercise d",
      "Tests exercise e",
      "Tests exercise 2 more untested exports of src/p.ts",
    ]);
  });

  it("prefers the anchors over the text", () => {
    expect(testFindingCriteria({
      text: "Untested: src/p.ts exports 1 function no test reaches (fromText)",
      anchors: [{ file: "src/p.ts", symbol: "fromAnchor" }],
    })).toEqual(["Tests reach src/p.ts", "Tests exercise fromAnchor"]);
  });

  it("falls back to the text, counting exports the capped list leaves out", () => {
    expect(testFindingCriteria({
      text: "Untested: src/q.ts exports 12 functions no test reaches (one, two, …)",
    })).toEqual([
      "Tests reach src/q.ts",
      "Tests exercise one",
      "Tests exercise two",
      "Tests exercise 10 more untested exports of src/q.ts",
    ]);
  });

  it("names the unit test and each behavior of a tier mismatch", () => {
    expect(testFindingCriteria({
      text: "Tier mismatch: tests/unit/s.test.ts is a unit test but spawns a process (spawn, tests/helpers/run.ts:12), binds a port (listen, tests/unit/s.test.ts:30), spawns a process (execFile, tests/unit/s.test.ts:40)",
    })).toEqual([
      "tests/unit/s.test.ts no longer spawns a process at the unit tier, or moves to tests/integration",
      "tests/unit/s.test.ts no longer binds a port at the unit tier, or moves to tests/integration",
    ]);
  });

  it("returns nothing for any other finding, the untested summary included", () => {
    expect(testFindingCriteria({ text: "Untested summary: 12 of 20 source files …" })).toEqual([]);
    expect(testFindingCriteria({ text: "God object detected" })).toEqual([]);
    expect(testFindingCriteria({})).toEqual([]);
  });
});
