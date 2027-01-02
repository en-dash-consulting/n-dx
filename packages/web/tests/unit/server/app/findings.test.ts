/**
 * One problem is sent once, however many reviewers raised it.
 *
 * @see src/server/app/findings.ts
 */
import { describe, it, expect } from "vitest";
import { fileNameOf, withoutRepeats, type RecordedFinding } from "../../../../src/server/app/findings.js";

const PRODUCT = "packages/web/src/server/app/product.ts";
const REQUESTS = "packages/web/src/server/app/requests.ts";
const finding = (id: string, reviewer: number | undefined, location?: string, more: Partial<RecordedFinding> = {}): RecordedFinding =>
  ({ id, title: `${id}'s words`, outcome: "fixed", ...(reviewer === undefined ? { check: 1 } : { reviewer }), ...(location ? { location } : {}), ...more });
const ids = (...findings: RecordedFinding[]) => withoutRepeats(findings).map((f) => f.id);

describe("withoutRepeats, with nothing recorded about repeats", () => {
  it("makes two of the six findings run 5540f88d recorded, in the first reviewer's words", () => {
    const kept = withoutRepeats([
      finding("q1", 1, `${PRODUCT}:comingAbilities, isUnderWay, nodesBeingBuilt`),
      finding("q2", 1, `${REQUESTS}:finishLine`),
      finding("q3", 2, `${PRODUCT}:comingAbilities / nodesBeingBuilt / isUnderWay`),
      finding("q4", 2, `${REQUESTS}:finishLine`),
      finding("q5", 3, `${PRODUCT}:comingAbilities`),
      finding("q6", 3, `${REQUESTS}:finishLine`),
    ]);
    expect(kept.map((f) => [f.id, f.reviewer, f.title])).toEqual([["q1", 1, "q1's words"], ["q2", 1, "q2's words"]]);
  });

  it.each<[string, RecordedFinding, RecordedFinding]>([
    ["another file", finding("q1", 1, "a.ts:one"), finding("q2", 2, "b.ts:one")],
    ["another symbol", finding("q1", 1, "a.ts:one"), finding("q2", 2, "a.ts:two")],
    ["another outcome", finding("q1", 1, "a.ts:one"), finding("q2", 2, "a.ts:one", { outcome: "dropped" })],
    ["the same reviewer", finding("q1", 1, "a.ts:one"), finding("q2", 1, "a.ts:one")],
    ["only a line number", finding("q1", 1, "a.ts:12"), finding("q2", 2, "a.ts:12")],
    ["a line range", finding("q1", 1, "a.ts:12-30"), finding("q2", 2, "a.ts:12-30")],
    ["a line and column", finding("q1", 1, "a.ts:12:5"), finding("q2", 2, "a.ts:12:5")],
    ["a line and column in another writing", finding("q1", 1, "a.ts:L12C4"), finding("q2", 2, "a.ts:L12C4")],
    ["no symbol", finding("q1", 1, "a.ts"), finding("q2", 2, "a.ts")],
    ["no location", finding("q1", 1), finding("q2", 2)],
    ["the check of the fix second", finding("q1", 1, "a.ts:one"), finding("q2", undefined, "a.ts:one")],
    ["the check of the fix first", finding("q1", undefined, "a.ts:one"), finding("q2", 2, "a.ts:one")],
  ])("keeps both for %s", (_, a, b) => {
    expect(ids(a, b)).toEqual(["q1", "q2"]);
  });

  it("keeps a reviewer's second finding in a place another reviewer's already folded into", () => {
    expect(ids(finding("q1", 1, "a.ts:one, two"), finding("q2", 2, "a.ts:one"), finding("q3", 2, "a.ts:two"))).toEqual(["q1", "q3"]);
  });

  it("does not compare words: the same title elsewhere is another problem", () => {
    expect(ids(finding("q1", 1, "a.ts:one", { title: "Same" }), finding("q2", 2, "b.ts:two", { title: "Same" }))).toEqual(["q1", "q2"]);
  });
});

describe("withoutRepeats, once a finding names the one it repeats", () => {
  it("follows the record alone, and leaves findings in one place apart", () => {
    expect(ids(
      finding("q1", 1, "a.ts:one"), finding("q2", 2, "b.ts:two", { sameAs: "q1" }), finding("q3", 3, "a.ts:one"),
    )).toEqual(["q1", "q3"]);
  });

  it.each<[string, RecordedFinding]>([
    ["names no finding", finding("q2", 2, "a.ts:one", { sameAs: "q9" })],
    ["ended another way", finding("q2", 2, "a.ts:one", { sameAs: "q1", outcome: "deferred" })],
    ["names itself", finding("q2", 2, "a.ts:one", { sameAs: "q2" })],
    ["came from the check of the fix", finding("q2", undefined, "a.ts:one", { sameAs: "q1" })],
  ])("keeps one that %s", (_, second) => {
    expect(ids(finding("q1", 1, "a.ts:one"), second)).toEqual(["q1", "q2"]);
  });
});

describe("the severity of a problem several reviewers raised", () => {
  const severities = (...findings: RecordedFinding[]) => withoutRepeats(findings).map((f) => [f.id, f.severity]);

  it("is the worst any of them gave it, whichever rule folded them", () => {
    expect(severities(
      finding("q1", 1, "a.ts:one", { severity: "low" }), finding("q2", 2, "a.ts:one", { severity: "critical" }),
      finding("q3", 3, "a.ts:one", { severity: "medium" }),
    )).toEqual([["q1", "critical"]]);
    expect(severities(
      finding("q1", 1, "a.ts:one", { severity: "medium" }), finding("q2", 2, "b.ts:two", { severity: "high", sameAs: "q1" }),
    )).toEqual([["q1", "high"]]);
  });

  it("is not made up when nobody gave a known one, and does not change what was recorded", () => {
    const first = finding("q1", 1, "a.ts:one", { severity: "odd" });
    expect(severities(first, finding("q2", 2, "a.ts:one"))).toEqual([["q1", "odd"]]);
    expect(severities(first, finding("q2", 2, "a.ts:one", { severity: "low" }))).toEqual([["q1", "low"]]);
    expect(first.severity).toBe("odd");
  });
});

it("names a file without its folders", () => {
  expect(fileNameOf(`${PRODUCT}:comingAbilities`)).toBe("product.ts");
  expect(fileNameOf(undefined)).toBeUndefined();
});
