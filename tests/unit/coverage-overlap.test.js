import { describe, expect, it } from "vitest";
import { overlapReport } from "../../scripts/coverage-overlap.mjs";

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
