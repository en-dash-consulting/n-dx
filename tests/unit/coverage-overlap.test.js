import { describe, expect, it } from "vitest";
import { MAX_UNIT_SOURCES, overlapReport, wideUnitTests } from "../../scripts/coverage-overlap.mjs";

/** `count` consecutive lines starting at `from`. */
const lines = (from, count) => Array.from({ length: count }, (_, i) => from + i);

describe("overlapReport", () => {
  it("buckets each covered line by how many test files cover it", () => {
    const report = overlapReport({
      "a.test.js": { "src/x.js": [1, 2, 3] },
      "b.test.js": { "src/x.js": [2, 3], "src/y.js": [1] },
      "c.test.js": { "src/x.js": [3] },
    });
    expect(report.coveredLines).toBe(4);
    expect(report.byCoveringFiles).toEqual({ "1": 2, "2-4": 2, "5-9": 0, "10+": 0 });
  });

  it("names test files that cover no line another file does not also cover", () => {
    const report = overlapReport({
      "wide.test.js": { "src/x.js": [1, 2, 3, 4] },
      "narrow.test.js": { "src/x.js": [2, 3] },
      "unique.test.js": { "src/x.js": [5] },
      "empty.test.js": {},
    });
    expect(report.noUniqueLine).toEqual([{ test: "narrow.test.js", lines: 2 }]);
  });

  it("pairs test files whose covered lines are at least 90% identical", () => {
    const report = overlapReport(
      {
        "a.test.js": { "src/x.js": lines(1, 100) },
        "b.test.js": { "src/x.js": lines(1, 95) },
        "c.test.js": { "src/x.js": lines(1, 80) },
      },
      { minLines: 30 },
    );
    expect(report.nearDuplicates).toEqual([{ a: "b.test.js", b: "a.test.js", similarity: 0.95, lines: 95 }]);
  });

  it("skips pairs below the minimum footprint", () => {
    const report = overlapReport(
      { "a.test.js": { "src/x.js": [1, 2] }, "b.test.js": { "src/x.js": [1, 2] } },
      { minLines: 30 },
    );
    expect(report.nearDuplicates).toEqual([]);
  });

  it("counts every test file, including ones that covered nothing", () => {
    expect(overlapReport({ "a.test.js": {}, "b.test.js": { "s.js": [1] } }).testFiles).toBe(2);
  });
});

describe("wideUnitTests", () => {
  const sources = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`src/f${i}.js`, [1]]));

  it("lists unit test files executing more source files than the limit, widest first", () => {
    const wide = wideUnitTests(
      {
        "tests/unit/a.test.js": sources(4),
        "tests/unit/b.test.js": sources(3),
        "packages/x/tests/unit/c.test.ts": sources(6),
        "tests/integration/d.test.js": sources(9),
      },
      { maxSources: 3 },
    );
    expect(wide).toEqual([
      { test: "packages/x/tests/unit/c.test.ts", sources: 6 },
      { test: "tests/unit/a.test.js", sources: 4 },
    ]);
  });

  it("lists a batch of test files when any of them is a unit test", () => {
    expect(wideUnitTests({ "tests/e2e/a.test.js,tests/unit/b.test.js": sources(2) }, { maxSources: 1 })).toHaveLength(1);
  });

  it(`defaults the limit to ${MAX_UNIT_SOURCES}`, () => {
    expect(wideUnitTests({ "tests/unit/a.test.js": sources(MAX_UNIT_SOURCES) })).toEqual([]);
    expect(wideUnitTests({ "tests/unit/a.test.js": sources(MAX_UNIT_SOURCES + 1) })).toHaveLength(1);
  });
});
