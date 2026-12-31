import { describe, it, expect } from "vitest";

/** What a quick reviewer is shown, and how its reply is read. */

import {
  assembleQuickReviewDiff,
  buildQuickFixMessage,
  QUICK_FIX_PROMPT,
  describeUnusableReply,
  extractReplyJson,
  formatQuickReviewFindings,
  formatRunQuickReviewStatus,
  pairDiffWithNames,
  readQuickFixAnswer,
  readQuickReviewReply,
  settleQuickFix,
  splitGitDiff,
} from "../../../src/agent/analysis/quick-review.js";
import type { RunQuickReviewFinding, RunQuickReviewRecord } from "../../../src/schema/index.js";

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

  it("counts each outcome", () => {
    const lines = formatRunQuickReviewStatus({
      ...base,
      omittedFiles: ["big.ts"],
      findings: [
        { id: "q1", reviewer: 1, title: "A", severity: "high", verdict: "must-fix", scenario: "s", outcome: "deferred", reason: "r" },
        { id: "q2", reviewer: 2, title: "B", severity: "low", verdict: "not-worth-fixing", scenario: "s", outcome: "dropped", reason: "r" },
      ],
    });
    expect(lines[0]).toBe("Quick review: 2 finding(s) from 3 of 3 reviewer(s) (m) — 0 fixed, 1 deferred, 1 dropped");
    expect(lines.join("\n")).not.toMatch(/reported only|not fixed/);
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
      expect.stringMatching(/^Quick review: 1 finding\(s\) from 3 of 3 reviewer\(s\) \(m\) — 0 fixed, 1 deferred, 0 dropped/),
      "        Cost: $0.46, 3 call(s), 31000 in / 2400 out tokens, 42.3s",
      "        Deferred findings: hench review pending run-9",
    ]);
  });

  it("prints the fix session, its files and its share of the cost", () => {
    const lines = formatRunQuickReviewStatus({
      ...base,
      findings: [
        { id: "q1", reviewer: 1, title: "A", severity: "high", verdict: "must-fix", scenario: "s", outcome: "fixed", reason: "r" },
      ],
      spend: { turns: 3, input: 300, output: 30, cacheCreationInput: 0, cacheReadInput: 0 },
      costUsd: 0.5,
      fix: {
        vendor: "claude", model: "fx", findings: ["q1"], changedFiles: ["src/a.ts"],
        spend: { turns: 4, input: 1000, output: 100, cacheCreationInput: 0, cacheReadInput: 0 },
      },
    }, "run-9");
    expect(lines).toEqual([
      "Quick review: 1 finding(s) from 3 of 3 reviewer(s) (m) — 1 fixed, 0 deferred, 0 dropped",
      "        Fix session (claude, fx) changed 1 file(s): src/a.ts",
      "        Cost: $0.50, 3 call(s), 300 in / 30 out tokens, fix 4 turn(s), 1000 in / 100 out tokens",
    ]);
  });

  it("prints the repair and each check of the fix, and counts the check's findings apart", () => {
    const lines = formatRunQuickReviewStatus({
      ...base,
      findings: [
        { id: "q1", reviewer: 1, title: "A", severity: "high", verdict: "must-fix", scenario: "s", outcome: "fixed", reason: "r" },
        { id: "q2", check: 1, title: "B", severity: "high", verdict: "must-fix", scenario: "s", outcome: "fixed", reason: "r" },
      ],
      fix: {
        vendor: "claude", model: "fx", findings: ["q1"], changedFiles: ["src/a.ts"],
        repair: { after: "check", changedFiles: ["src/a.ts"] },
        checks: [{ findings: ["q2"], passed: false }, { findings: [], notRun: "a cost limit was reached" }],
      },
    }, "run-9");
    expect(lines).toEqual([
      "Quick review: 1 finding(s) from 3 of 3 reviewer(s), 1 from the check of the fix (m) — 2 fixed, 0 deferred, 0 dropped",
      "        Fix session (claude, fx) changed 1 file(s): src/a.ts",
      "        Repair after the check changed 1 file(s)",
      "        ⚠ Check of the fix: must-fix problems found (reported q2)",
      "        ⚠ The fix was not checked: a cost limit was reached. Validation passed with it.",
    ]);
  });

  const reported = (
    id: string, outcome: RunQuickReviewFinding["outcome"], sameAs?: string, check?: number,
  ): RunQuickReviewFinding => ({
    id, ...(check ? { check } : { reviewer: 1 }), title: id, severity: "high", verdict: "must-fix", scenario: "s",
    outcome, reason: "r", ...(sameAs ? { sameAs } : {}),
  });

  it("counts six findings that are two problems as two, and still prints all six", () => {
    const record: RunQuickReviewRecord = {
      ...base,
      findings: [
        reported("q1", "fixed"), reported("q2", "fixed"), reported("q3", "fixed", "q1"),
        reported("q4", "dropped", "q2"), reported("q5", "fixed", "q1"), reported("q6", "fixed", "q2"),
      ],
    };
    const counts = "2 problem(s) in 6 finding(s) from 3 of 3 reviewer(s)";
    expect(formatRunQuickReviewStatus(record)[0]).toBe(`Quick review: ${counts} (m) — 2 fixed, 0 deferred, 0 dropped`);
    const lines = formatQuickReviewFindings(record);
    expect(lines[0]).toBe(`${counts}: 2 fixed, 0 deferred, 0 dropped`);
    expect(lines.filter((l) => l.startsWith("•"))).toHaveLength(6);
    expect(lines.join("\n")).toContain("q4 — reviewer 1, same problem as q2");
  });

  it("counts a problem as deferred when any report of it is, and the check's repeats apart", () => {
    const [line] = formatRunQuickReviewStatus({
      ...base,
      findings: [
        reported("q1", "fixed"), reported("q2", "deferred", "q1"), reported("q3", "dropped", "q9"),
        reported("q4", "fixed", undefined, 1), reported("q5", "fixed", "q4", 1),
      ],
    });
    expect(line).toBe("Quick review: 2 problem(s) in 3 finding(s) from 3 of 3 reviewer(s), " +
      "1 problem(s) in 2 finding(s) from the check of the fix (m) — 1 fixed, 1 deferred, 1 dropped");
  });

  it("says when the fix session could not start", () => {
    const lines = formatRunQuickReviewStatus({
      ...base,
      findings: [
        { id: "q1", reviewer: 1, title: "A", severity: "high", verdict: "must-fix", scenario: "s", outcome: "deferred", reason: "r" },
      ],
      fix: { vendor: "codex", model: "fx", findings: ["q1"], changedFiles: [], notStarted: "a cost limit was reached" },
    }, "run-9");
    expect(lines[1]).toBe(
      "        ⚠ The fix session (codex, fx) could not start: a cost limit was reached. Its 1 finding(s) are deferred.",
    );
    expect(lines.at(-1)).toBe("        Deferred findings: hench review pending run-9");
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

describe("the fix session's prompt, message and answer", () => {
  const finding = (id: string, extra: Partial<RunQuickReviewFinding> = {}): RunQuickReviewFinding => ({
    id, reviewer: 1, title: `title ${id}`, severity: "high", verdict: "must-fix", scenario: `scenario ${id}`,
    outcome: "deferred", reason: "no fix session settled it", ...extra,
  });

  it("is the trial prompt, plus sameAs", () => {
    const prompt = QUICK_FIX_PROMPT;
    expect(prompt).toMatch(/^You are the engineer who wrote this change\. Reviewers sent you findings\. Fix the ones that are right\./);
    expect(prompt).toContain('When two findings describe the same problem, fix it once and give the later one the number of the earlier one as "sameAs".');
    expect(prompt).toContain("You can read, search and edit files in the current folder. You cannot run commands.");
    expect(prompt).toMatch(/When done, answer with one JSON object and nothing else:\n\{"results":\[\{"n":<finding number>,"action":"fixed"\|"skipped","reason":"<one sentence>","sameAs":<number of the earlier finding[^>]*>\}\]\}$/);
  });

  it("reads sameAs, and ignores one that is not an earlier finding's number", () => {
    const entries = [undefined, 1, 3, 9, 0, 1.5, "1", -1].map((sameAs, i) => ({ n: i + 1, action: "fixed", sameAs }));
    const answer = readQuickFixAnswer(JSON.stringify({ results: entries }))!;
    expect(answer.size).toBe(8);
    expect([...answer].filter(([, r]) => "sameAs" in r)).toEqual([[2, { action: "fixed", sameAs: 1 }]]);
  });

  it("records the first finding of a chain, and keeps it when a repair answers again", () => {
    const given = [finding("q2"), finding("q4"), finding("q5")];
    const settle = (resettle: boolean, ...results: object[]) => settleQuickFix({
      given, resettle, changedFiles: ["a.ts"], answer: readQuickFixAnswer(JSON.stringify({ results })),
    });
    settle(false, { n: 3, action: "skipped", reason: "as 2", sameAs: 2 }, { n: 1, action: "fixed" }, { n: 2, action: "fixed", sameAs: 1 });
    expect(given.map((f) => [f.sameAs, f.outcome])).toEqual([[undefined, "fixed"], ["q2", "fixed"], ["q2", "dropped"]]);
    settle(true, { n: 2, action: "skipped", reason: "taken out" }, { n: 3, action: "fixed", sameAs: 1 });
    expect(given.map((f) => [f.sameAs, f.outcome])).toEqual([[undefined, "fixed"], ["q2", "dropped"], ["q2", "fixed"]]);
  });

  it("numbers the findings from 1 and sends nothing else", () => {
    const message = buildQuickFixMessage([
      finding("q2", { location: "src/a.ts:f", expected: "e" }),
      finding("q5", { verdict: "should-fix", severity: "medium" }),
    ]);
    expect(message).toBe([
      "1. [high/must-fix] title q2",
      "   Location: src/a.ts:f",
      "   Scenario: scenario q2",
      "   Expected: e",
      "",
      "2. [medium/should-fix] title q5",
      "   Scenario: scenario q5",
      "",
    ].join("\n"));
  });

  it("reads results by number, skipping malformed entries and keeping the first per number", () => {
    const answer = readQuickFixAnswer('Done.\n```json\n{"results":[{"n":1,"action":"fixed","reason":"guarded"},' +
      '{"n":1,"action":"skipped","reason":"dup"},{"n":2,"action":"maybe"},{"n":"3","action":"fixed"},' +
      '{"n":4,"action":"skipped"}]}\n```');
    expect(answer).toEqual(new Map([
      [1, { action: "fixed", reason: "guarded" }],
      [4, { action: "skipped" }],
    ]));
    expect(readQuickFixAnswer("I fixed everything.")).toBeNull();
    expect(readQuickFixAnswer('{"findings":[]}')).toBeNull();
  });

  it("settles each finding: fixed, dropped with the reason, or deferred with why", () => {
    const given = [finding("q1"), finding("q2"), finding("q3"), finding("q4")];
    settleQuickFix({
      given,
      answer: new Map([
        [1, { action: "fixed", reason: "added the guard" }],
        [2, { action: "skipped", reason: "intended: the caller checks it" }],
        [4, { action: "fixed", reason: "x" }],
      ]),
      changedFiles: ["src/a.ts"],
    });
    expect(given.map((f) => [f.outcome, f.reason])).toEqual([
      ["fixed", "added the guard"],
      ["dropped", "the fix session skipped it: intended: the caller checks it"],
      ["deferred", "the fix session's answer left it out"],
      ["fixed", "x"],
    ]);
  });

  it("defers a skipped finding the session gave no reason for, rather than dropping it", () => {
    const given = [finding("q1"), finding("q2")];
    settleQuickFix({
      given,
      answer: readQuickFixAnswer('{"results":[{"n":1,"action":"skipped"},{"n":2,"action":"skipped","reason":"  "}]}'),
      changedFiles: [],
    });
    for (const f of given) {
      expect(f).toMatchObject({ outcome: "deferred", reason: "the fix session skipped it without giving a reason" });
    }
  });

  it("never records a finding as fixed from an unreadable answer, or when no file changed", () => {
    const unread = [finding("q1")];
    settleQuickFix({ given: unread, answer: null, unreadable: "it gave none", changedFiles: ["src/a.ts"] });
    expect(unread[0]).toMatchObject({ outcome: "deferred", reason: "the fix session's answer could not be read: it gave none" });

    const unchanged = [finding("q1")];
    settleQuickFix({ given: unchanged, answer: new Map([[1, { action: "fixed", reason: "done" }]]), changedFiles: [] });
    expect(unchanged[0]).toMatchObject({ outcome: "deferred", reason: "the fix session said it fixed it, but changed no file: done" });
  });
});
