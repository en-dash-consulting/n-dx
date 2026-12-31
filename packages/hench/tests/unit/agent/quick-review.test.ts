import { describe, it, expect } from "vitest";

/** What a quick reviewer is shown, and how its reply is read. */

import {
  assembleQuickReviewDiff,
  describeUnusableReply,
  extractReplyJson,
  formatRunQuickReviewStatus,
  pairDiffWithNames,
  readQuickReviewReply,
  splitGitDiff,
} from "../../../src/agent/analysis/quick-review.js";
import type { RunQuickReviewRecord } from "../../../src/schema/index.js";

describe("splitGitDiff / pairDiffWithNames", () => {
  const diff = [
    "diff --git a/src/a.ts b/src/a.ts",
    "index 1..2 100644",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1 +1,2 @@",
    " a",
    "+diff --git a/not-a-file.ts b/not-a-file.ts",
    "diff --git \"a/say \\\"hi\\\".ts\" \"b/say \\\"hi\\\".ts\"",
    "deleted file mode 100644",
    "--- \"a/say \\\"hi\\\".ts\"",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-x",
    "diff --git a/my spec.test.ts b/my spec.test.ts",
    "--- a/my spec.test.ts\t",
    "+++ b/my spec.test.ts\t",
    "@@ -1 +1 @@",
    "-SECRET",
    "+SECRET 2",
    "",
  ].join("\n");

  it("splits at each header line, never at a content line", () => {
    const texts = splitGitDiff(diff);
    expect(texts).toHaveLength(3);
    expect(texts[0]).toContain("+diff --git a/not-a-file.ts");
    expect(texts[2]!.endsWith("+SECRET 2\n")).toBe(true);
  });

  it("takes each name from the listing as it is, so a test file with a space is named and not shown", () => {
    const entries = pairDiffWithNames(splitGitDiff(diff), ["src/a.ts", 'say "hi".ts', "my spec.test.ts"]);
    expect(entries.map((e) => [e.path, e.test])).toEqual([
      ["src/a.ts", false], ['say "hi".ts', false], ["my spec.test.ts", true],
    ]);
    expect(entries[2]).not.toHaveProperty("text");
  });

  it("marks every file unread when the listing and the patch disagree, rather than misname one", () => {
    const entries = pairDiffWithNames(splitGitDiff(diff), ["src/a.ts", "b.ts"]);
    expect(entries).toEqual([
      { path: "src/a.ts", test: false, unread: true },
      { path: "b.ts", test: false, unread: true },
    ]);
    expect(assembleQuickReviewDiff(entries).unreadFiles).toEqual(["b.ts", "src/a.ts"]);
  });
});

describe("assembleQuickReviewDiff", () => {
  it("names test files without their contents", () => {
    const scope = assembleQuickReviewDiff([
      { path: "tests/a.test.ts", test: true, text: "SECRET TEST BODY" },
      { path: "src/a.ts", test: false, text: "diff a\n" },
    ]);
    expect(scope.testFiles).toEqual(["tests/a.test.ts"]);
    expect(scope.diff).toBe("diff a\n");
    expect(scope.diff).not.toContain("SECRET TEST BODY");
  });

  it("cuts an over-long diff between files and names what it left out", () => {
    const scope = assembleQuickReviewDiff([
      { path: "a.ts", test: false, text: "a".repeat(40) },
      { path: "b.ts", test: false, text: "b".repeat(40) },
      { path: "c.ts", test: false, text: "c".repeat(10) },
      { path: "d.ts", test: false },
    ], 60);
    expect(scope.files).toEqual(["a.ts", "c.ts"]);
    expect(scope.omittedFiles).toEqual(["b.ts", "d.ts"]);
    // Whole files only: each file's text is either all there or absent.
    expect(scope.diff).toBe(`${"a".repeat(40)}\n${"c".repeat(10)}\n`);
  });
});

describe("extractReplyJson / readQuickReviewReply", () => {
  const body = '{"findings":[{"title":"T","severity":"high","verdict":"should-fix","scenario":"s"}],"summary":"x"}';

  it.each([
    ["bare JSON", body],
    ["a fenced block", `Here it is:\n\`\`\`json\n${body}\n\`\`\`\nDone.`],
    ["prose around it", `My answer: ${body} -- end`],
  ])("finds the object in %s", (_label, text) => {
    expect(extractReplyJson(text)).not.toBeNull();
    const findings = readQuickReviewReply(text, 2);
    expect(findings).toEqual([
      expect.objectContaining({ title: "T", reviewer: 2, verdict: "should-fix", outcome: "deferred" }),
    ]);
  });

  it("refuses a reply with no report in it", () => {
    expect(readQuickReviewReply("No findings, looks fine.", 1)).toBeNull();
    expect(readQuickReviewReply('{"summary":"no findings array"}', 1)).toBeNull();
  });

  it.each([
    ["a string", '["must fix incorrect result"]'],
    ["one good and one bad entry", '[{"title":"T","scenario":"s"},"must fix"]'],
    ["an empty object", "[{}]"],
    ["blank text", '[{"title":" ","scenario":""}]'],
    ["null", "[null]"],
    ["a list", '[["T"]]'],
  ])("refuses a reply whose findings hold %s, and says why", (_label, findings) => {
    const text = `{"findings":${findings},"summary":"x"}`;
    expect(readQuickReviewReply(text, 1)).toBeNull();
    expect(describeUnusableReply(text)).toMatch(/an entry of findings was malformed/);
  });

  it("reads an empty findings array as a clean review, and an entry with only a scenario as a finding", () => {
    expect(readQuickReviewReply('{"findings":[],"summary":"x"}', 1)).toEqual([]);
    expect(readQuickReviewReply('{"findings":[{"scenario":"s"}]}', 1)).toEqual([expect.objectContaining({ scenario: "s" })]);
    expect(describeUnusableReply("no JSON")).toMatch(/expected one JSON object with a findings array/);
  });

  it("drops what the reviewer judged not worth fixing, and never carries an action", () => {
    const [f] = readQuickReviewReply(
      '{"findings":[{"title":"T","severity":"low","verdict":"not-worth-fixing","scenario":"s"}],"summary":"x"}', 1,
    )!;
    expect(f!.outcome).toBe("dropped");
    expect(f).not.toHaveProperty("action");
  });
});

describe("formatRunQuickReviewStatus", () => {
  const base: RunQuickReviewRecord = { model: "m", reviews: 3, usable: 3, findings: [] };

  it("prints nothing when the step was off", () => {
    expect(formatRunQuickReviewStatus(undefined)).toEqual([]);
  });

  it("says the quick review did not run", () => {
    expect(formatRunQuickReviewStatus({ ...base, usable: 0, notRun: "none of the 3 reviewer(s) returned a usable report" }))
      .toEqual(["Quick review: ⚠ DID NOT RUN — none of the 3 reviewer(s) returned a usable report"]);
  });

  it.each([["that ran", {}], ["that did not run", { notRun: "every changed file may hold changes from before the run" }]])(
    "names the files from before the run in a step %s", (_label, extra) => {
      const lines = formatRunQuickReviewStatus({ ...base, ...extra, preRunFiles: ["src/mine.ts", "b.ts"] });
      expect(lines).toContain(
        "        2 file(s) left out of the diff, which may hold changes from before the run: src/mine.ts, b.ts",
      );
    });

  it("counts outcomes and says findings are reported only", () => {
    const lines = formatRunQuickReviewStatus({
      ...base,
      omittedFiles: ["big.ts"],
      findings: [
        { id: "q1", reviewer: 1, title: "A", severity: "high", verdict: "must-fix", scenario: "s", outcome: "deferred", reason: "r" },
        { id: "q2", reviewer: 2, title: "B", severity: "low", verdict: "not-worth-fixing", scenario: "s", outcome: "dropped", reason: "r" },
      ],
    });
    expect(lines[0]).toMatch(/2 finding\(s\) from 3 of 3 reviewer\(s\) \(m\) — 1 deferred, 1 dropped; reported only, not fixed/);
    expect(lines[1]).toMatch(/big\.ts/);
    expect(lines[2]).toMatch(/Deferred findings: hench review pending <run-id>/);
  });

  it("prints what the step cost, and where its deferred findings are listed", () => {
    const lines = formatRunQuickReviewStatus({
      ...base,
      findings: [
        { id: "q1", reviewer: 1, title: "A", severity: "high", verdict: "must-fix", scenario: "s", outcome: "deferred", reason: "r" },
      ],
      spend: { turns: 3, input: 30_000, output: 2_400, cacheCreationInput: 0, cacheReadInput: 1_000 },
      costUsd: 0.4567,
      durationMs: 42_310,
    }, "run-9");
    expect(lines).toEqual([
      expect.stringMatching(/^Quick review: 1 finding\(s\) from 3 of 3 reviewer\(s\) \(m\) — 1 deferred, 0 dropped/),
      "        Cost: $0.46, 3 call(s), 31000 in / 2400 out tokens, 42.3s",
      "        Deferred findings: hench review pending run-9",
    ]);
  });

  it("prints the cost of a step whose reviewers spent tokens but reported nothing usable", () => {
    expect(formatRunQuickReviewStatus({
      ...base, usable: 0, notRun: "none of the 3 reviewer(s) returned a usable report",
      spend: { turns: 3, input: 300, output: 30, cacheCreationInput: 0, cacheReadInput: 0 }, costUsd: 0.01, durationMs: 1000,
    })).toEqual([
      "Quick review: ⚠ DID NOT RUN — none of the 3 reviewer(s) returned a usable report",
      "        Cost: $0.01, 3 call(s), 300 in / 30 out tokens, 1.0s",
    ]);
  });
});
