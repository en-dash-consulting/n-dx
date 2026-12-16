import { describe, it, expect } from "vitest";
import { isGeneratedCriterion, mergeGeneratedCriteria, testFindingCriteria, testFindingSubject } from "../../../src/analyze/test-finding-criteria.js";

const reach = (file: string) =>
  testFindingCriteria({ text: `Untested: ${file} exports 1 function no test reaches (x)` })[0];
const exercise = (what: string) => `A named existing test or a new one exercises ${what}`;

describe("isGeneratedCriterion and mergeGeneratedCriteria", () => {
  const generated = testFindingCriteria({ text: "Untested: src/p.ts exports 2 functions no test reaches (a, b)" });

  it("recognises every generated line and no hand-written one", () => {
    for (const line of [
      ...generated,
      "tests/unit/s.test.ts no longer spawns a process at the unit tier, or moves to tests/integration",
    ]) expect(isGeneratedCriterion(line), line).toBe(true);
    for (const line of [
      "Parsing an empty file returns no tokens",
      "Tests exercise parseConfig",
      "Tests reach src/p.ts",
      "Tests exercise the error path of a",
    ]) expect(isGeneratedCriterion(line), line).toBe(false);
  });

  it("replaces a list of only generated lines, or none", () => {
    expect(mergeGeneratedCriteria([generated[2], generated[0]], generated)).toEqual(generated);
    expect(mergeGeneratedCriteria(undefined, generated)).toEqual(generated);
    expect(mergeGeneratedCriteria([], generated)).toEqual(generated);
  });

  it("keeps a hand-written list whole and adds only missing generated lines", () => {
    const mine = ["Parsing an empty file returns no tokens", generated[1]];
    expect(mergeGeneratedCriteria(mine, generated)).toEqual([...mine, generated[0], generated[2]]);
  });
});

describe("testFindingCriteria", () => {
  it("names the untested file and each export from the anchors, then counts the rest", () => {
    expect(testFindingCriteria({
      text: "Untested: src/p.ts exports 7 functions no test reaches (a, b, c, d, e, f, g)",
      related: ["src/p.ts"],
      anchors: ["a", "b", "c", "d", "e", "f", "g"].map((symbol) => ({ file: "src/p.ts", symbol })),
    })).toEqual([
      reach("src/p.ts"),
      ...["a", "b", "c", "d", "e"].map(exercise),
      exercise("2 more untested exports of src/p.ts"),
    ]);
  });

  it("prefers the anchors over the text", () => {
    expect(testFindingCriteria({
      text: "Untested: src/p.ts exports 1 function no test reaches (fromText)",
      anchors: [{ file: "src/p.ts", symbol: "fromAnchor" }],
    })).toEqual([reach("src/p.ts"), exercise("fromAnchor")]);
  });

  it("falls back to the text, counting exports the capped list leaves out", () => {
    expect(testFindingCriteria({
      text: "Untested: src/q.ts exports 12 functions no test reaches (one, two, …)",
    })).toEqual([
      reach("src/q.ts"),
      exercise("one"),
      exercise("two"),
      exercise("10 more untested exports of src/q.ts"),
    ]);
  });

  it("asks first for an existing test, including one through a spawned CLI, since the finding is static", () => {
    expect(reach("src/p.ts")).toBe("An existing test that already covers src/p.ts, including through a spawned CLI, is named; if none does, a test reaches it");
    expect(exercise("parse")).toBe("A named existing test or a new one exercises parse");
  });

  it("gives the same criteria for a tier mismatch ending with sourcevision's advice-only note", () => {
    const text = "Tier mismatch: tests/unit/s.test.ts is a unit test but spawns a process (spawn, tests/helpers/run.ts:12), binds a port (listen, tests/unit/s.test.ts:30)";
    const advice = "; advice only: the map reads tests and their helpers, not the product code they run";
    expect(testFindingCriteria({ text: `${text}${advice}` })).toEqual(testFindingCriteria({ text }));
    expect(testFindingCriteria({ text: `${text}${advice}` })).toEqual([
      "tests/unit/s.test.ts no longer spawns a process at the unit tier, or moves to tests/integration",
      "tests/unit/s.test.ts no longer binds a port at the unit tier, or moves to tests/integration",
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

  it("reads only known behavior phrases, never the parentheses of a chained callee", () => {
    expect(testFindingCriteria({
      text: "Tier mismatch: tests/unit/app.test.ts is a unit test but binds a port (express().use(x).listen, tests/unit/app.test.ts:9); calls the network (fetch, tests/unit/app.test.ts:12)",
    })).toEqual([
      "tests/unit/app.test.ts no longer binds a port at the unit tier, or moves to tests/integration",
      "tests/unit/app.test.ts no longer calls the network at the unit tier, or moves to tests/integration",
    ]);
    expect(testFindingCriteria({ text: "Tier mismatch: tests/unit/a.test.ts is a unit test but juggles (x, a:1)" })).toEqual([]);
  });

  it("reads the kind and subject file from the text alone", () => {
    expect(testFindingSubject("Untested: src/v1.ts exports 2 functions no test reaches (a, b)")).toEqual({ kind: "untested", file: "src/v1.ts" });
    expect(testFindingSubject("Tier mismatch: tests/unit/s.test.ts is a unit test but spawns a process (spawn, x:1)"))
      .toEqual({ kind: "tier-mismatch", file: "tests/unit/s.test.ts" });
    expect(testFindingSubject("Untested summary: 12 of 20 source files …")).toBeUndefined();
    expect(testFindingSubject("God object detected")).toBeUndefined();
  });

  it("returns nothing for any other finding, the untested summary included", () => {
    expect(testFindingCriteria({ text: "Untested summary: 12 of 20 source files …" })).toEqual([]);
    expect(testFindingCriteria({ text: "God object detected" })).toEqual([]);
    expect(testFindingCriteria({})).toEqual([]);
  });
});
