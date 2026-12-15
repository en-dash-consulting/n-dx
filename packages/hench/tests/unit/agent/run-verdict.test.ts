import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { classifyRun, countAttempts, TEST_SUITE_ITEM_TITLE } from "../../../src/agent/analysis/run-verdict.js";
import { resolveTestCommand } from "../../../src/tools/test-command-resolver.js";
import {
  formatReviewRepairsUncommittedRefusal,
  formatUncommittedWorkRefusal,
} from "../../../src/agent/lifecycle/uncommitted-work-gate.js";
import { formatUnresolvedMustFixRefusal, type ReviewReport } from "../../../src/agent/analysis/adversarial-review.js";
import type { RunEvent } from "../../../src/store/run-events.js";
import { RUN_VERDICT_CLASSES, type RunRecord, type TestGateResult } from "../../../src/schema/index.js";

/**
 * The run classifier: one fixture per class, a record matching no rule, the
 * attempt cap, and purity. Each fixture carries only the signal its class
 * needs, plus one commit so `no-changes` does not shadow it.
 */

const ROOT = "/repo";
const REX_DIR = ".rex";

function run(over: Partial<RunRecord> = {}): RunRecord {
  return {
    id: "run-1",
    taskId: "task-1",
    taskTitle: "A task",
    startedAt: "2026-10-28T10:00:00.000Z",
    finishedAt: "2026-10-28T10:10:00.000Z",
    status: "failed",
    turns: 4,
    tokenUsage: { input: 10, output: 10 },
    toolCalls: [{ turn: 1, tool: "read_file", input: {}, output: "", durationMs: 1 }],
    model: "sonnet",
    worktreeRoot: ROOT,
    commits: [{ sha: "a".repeat(40), subject: "feat: work" }],
    ...over,
  };
}

function failedGate(digest: string): TestGateResult {
  return { ran: true, passed: false, packages: [], failureDigest: digest };
}

const DIGEST = [
  " FAIL  tests/unit/widget.test.ts > renders",
  "AssertionError: expected 1 to be 2",
  " ❯ tests/unit/widget.test.ts:12:5",
].join("\n");

function classify(r: RunRecord, extra: { events?: RunEvent[]; review?: ReviewReport | null; attempt?: number } = {}) {
  return classifyRun({ run: r, events: extra.events, review: extra.review, attempt: extra.attempt ?? 1, rexDir: REX_DIR });
}

describe("classifyRun — one fixture per class", () => {
  it("test-gate-new: the digest names a file the run changed", () => {
    const d = classify(run({
      testGate: failedGate(DIGEST),
      structuredSummary: {
        filesChanged: ["packages/web/tests/unit/widget.test.ts"],
        filesRead: [], commandsExecuted: [], testsRun: [],
        counts: { filesRead: 0, filesChanged: 1, commandsExecuted: 0, testsRun: 0, toolCallsTotal: 0 },
      },
    }));
    expect(d.class).toBe("test-gate-new");
    expect(d.actions.map((a) => a.kind)).toEqual(["follow-up-run", "re-run"]);
  });

  it("test-gate-new: a file the events say was edited counts as changed", () => {
    const events: RunEvent[] = [
      { kind: "file_edited", at: "2026-10-28T10:01:00.000Z", summary: "Edited widget.test.ts", detail: `${ROOT}/tests/unit/widget.test.ts` },
    ];
    expect(classify(run({ testGate: failedGate(DIGEST) }), { events }).class).toBe("test-gate-new");
  });

  it("test-gate-preexisting: the digest names only tests the run did not edit; nothing asserts it predates the run", () => {
    const d = classify(run({
      testGate: failedGate(DIGEST),
      structuredSummary: {
        filesChanged: ["src/other.ts"],
        filesRead: [], commandsExecuted: [], testsRun: [],
        counts: { filesRead: 0, filesChanged: 1, commandsExecuted: 0, testsRun: 0, toolCallsTotal: 0 },
      },
    }));
    expect(d.class).toBe("test-gate-preexisting");
    expect(d.summary).toBe("The test gate failed in tests this run did not edit (tests/unit/widget.test.ts); not checked on main.");
    expect(d.evidence).toEqual(["Gate failure names only unedited tests: tests/unit/widget.test.ts", "Not checked on main"]);
    expect(d.actions.map((a) => a.kind)).toEqual(["verify-on-main"]);
  });

  it("test-gate-preexisting: a stack frame in unedited source is not listed as a test", () => {
    const digest = `${DIGEST}\n ❯ src/widget.ts:4:1`;
    const d = classify(run({
      testGate: failedGate(digest),
      structuredSummary: {
        filesChanged: ["src/other.ts"],
        filesRead: [], commandsExecuted: [], testsRun: [],
        counts: { filesRead: 0, filesChanged: 1, commandsExecuted: 0, testsRun: 0, toolCallsTotal: 0 },
      },
    }));
    expect(d.class).toBe("test-gate-preexisting");
    expect(d.summary).toContain("in tests this run did not edit (tests/unit/widget.test.ts)");
  });

  it("completion-held: completionHold outcome is not-applied", () => {
    const d = classify(run({ completionHold: { outcome: "not-applied", requestedAt: "2026-10-28T10:05:00.000Z" } }));
    expect(d.class).toBe("completion-held");
    expect(d.actions.map((a) => a.kind)).toEqual(["fresh", "hand-fix"]);
  });

  it("a completionHold that was applied or bypassed is not a hold; the other rules classify the run", () => {
    for (const outcome of ["applied", "bypassed"] as const) {
      expect(classify(run({ completionHold: { outcome } })).class).toBe("unclassified");
      expect(classify(run({ completionHold: { outcome }, status: "timeout" })).class).toBe("budget-timeout");
    }
  });

  it("test-gate-new: an absolute digest path under worktreeRoot matches the changed file", () => {
    const digest = ` FAIL  ${ROOT}/packages/web/tests/unit/viewer/add-item-form.test.ts > adds`;
    const d = classify(run({
      testGate: failedGate(digest),
      structuredSummary: {
        filesChanged: ["packages/web/tests/unit/viewer/add-item-form.test.ts"],
        filesRead: [], commandsExecuted: [], testsRun: [],
        counts: { filesRead: 0, filesChanged: 1, commandsExecuted: 0, testsRun: 0, toolCallsTotal: 0 },
      },
    }));
    expect(d.class).toBe("test-gate-new");
    expect(d.summary).toContain(": packages/web/tests/unit/viewer/add-item-form.test.ts.");
  });

  it("a file the digest names package-relative and repo-relative is listed once, by its longer path", () => {
    const digest = [
      " FAIL  tests/unit/viewer/add-item-form.test.ts > adds",
      " ❯ packages/web/tests/unit/viewer/add-item-form.test.ts:12:5",
    ].join("\n");
    const summary = {
      filesRead: [], commandsExecuted: [], testsRun: [],
      counts: { filesRead: 0, filesChanged: 1, commandsExecuted: 0, testsRun: 0, toolCallsTotal: 0 },
    };
    const full = "packages/web/tests/unit/viewer/add-item-form.test.ts";
    const pre = classify(run({ testGate: failedGate(digest), structuredSummary: { ...summary, filesChanged: ["src/other.ts"] } }));
    expect(pre.class).toBe("test-gate-preexisting");
    expect(pre.summary).toBe(`The test gate failed in tests this run did not edit (${full}); not checked on main.`);
    expect(pre.evidence[0]).toBe(`Gate failure names only unedited tests: ${full}`);
    const fresh = classify(run({ testGate: failedGate(digest), structuredSummary: { ...summary, filesChanged: [full] } }));
    expect(fresh.class).toBe("test-gate-new");
    expect(fresh.summary).toBe(`The test gate failed in files this run changed: ${full}.`);
    expect(fresh.evidence).toEqual([`Gate failure names changed file(s): ${full}`]);
  });

  it("collapsing a package-relative path never hides that the run changed the file it names", () => {
    // Package a prints its failing test package-relative; package b's same-named
    // test appears repo-relative. The short path is a's, which the run changed.
    const digest = [
      " FAIL  tests/unit/foo.test.ts > a",
      " FAIL  packages/b/tests/unit/foo.test.ts > b",
    ].join("\n");
    const d = classify(run({
      testGate: failedGate(digest),
      structuredSummary: {
        filesChanged: ["packages/a/tests/unit/foo.test.ts"],
        filesRead: [], commandsExecuted: [], testsRun: [],
        counts: { filesRead: 0, filesChanged: 1, commandsExecuted: 0, testsRun: 0, toolCallsTotal: 0 },
      },
    }));
    expect(d.class).toBe("test-gate-new");
  });

  it("an absolute Windows digest path under worktreeRoot is reported repo-relative", () => {
    const d = classify(run({
      worktreeRoot: "C:\\repo",
      testGate: failedGate(" FAIL  C:/repo/tests/unit/widget.test.ts > renders"),
      structuredSummary: {
        filesChanged: ["src/other.ts"],
        filesRead: [], commandsExecuted: [], testsRun: [],
        counts: { filesRead: 0, filesChanged: 1, commandsExecuted: 0, testsRun: 0, toolCallsTotal: 0 },
      },
    }));
    expect(d.class).toBe("test-gate-preexisting");
    expect(d.summary).toContain("(tests/unit/widget.test.ts)");
  });

  it("completion-held: gateOnlyRetry is set", () => {
    const d = classify(run({ gateOnlyRetry: { sourceRunId: "run-0", base: "b".repeat(40), commits: [] } }));
    expect(d.class).toBe("completion-held");
  });

  it("review-blocked: the review record counts an unrepaired must-fix", () => {
    const d = classify(run({
      review: {
        model: "opus", resumedSession: false, findingCount: 1, unresolvedCount: 1,
        unrepairedMustFixCount: 1, failedActionCount: 0, fixesApplied: false, reportPath: "/r.json",
      },
    }));
    expect(d.class).toBe("review-blocked");
    expect(d.actions[0]!.kind).toBe("follow-up-run");
  });

  it("review-blocked: the review report holds the finding, which becomes evidence", () => {
    const review: ReviewReport = {
      taskId: "task-1", fixesApplied: false, summary: "",
      findings: [{ title: "Null crash on empty list", location: "src/a.ts:3", severity: "high", verdict: "must-fix", scenario: "[] → throws", action: "failed" }],
    };
    const d = classify(run({ review: { failed: "must-fix-unresolved", detail: "1 open", reportPath: "/r.json" } }), { review });
    expect(d.class).toBe("review-blocked");
    expect(d.evidence).toContain("must-fix: Null crash on empty list (src/a.ts:3)");
  });

  it("claim-lost: claimLost is set", () => {
    const d = classify(run({ claimLost: { at: "2026-10-28T10:03:00.000Z", taskId: "task-1", holderWorktree: "/other" } }));
    expect(d.class).toBe("claim-lost");
    expect(d.actions.map((a) => a.kind)).toEqual(["release-claim", "re-run"]);
  });

  it("readOnlyRefusal is never a class: a cold retry that broke a test it changed is test-gate-new", () => {
    const d = classify(run({
      readOnlyRefusal: { reason: "no edits" },
      testGate: failedGate(DIGEST),
      structuredSummary: {
        filesChanged: ["tests/unit/widget.test.ts"],
        filesRead: [], commandsExecuted: [], testsRun: [],
        counts: { filesRead: 0, filesChanged: 1, commandsExecuted: 0, testsRun: 0, toolCallsTotal: 0 },
      },
    }));
    expect(d.class).toBe("test-gate-new");
    expect(d.evidence).toEqual(["Gate failure names changed file(s): tests/unit/widget.test.ts", "readOnlyRefusal: no edits"]);
  });

  it("readOnlyRefusal alone gives no class; it is one evidence line on whatever the record gives", () => {
    const alone = classify(run({ readOnlyRefusal: { reason: "no edits" } }));
    expect(alone.class).toBe("unclassified");
    expect(alone.evidence.filter((e) => e.startsWith("readOnlyRefusal"))).toEqual(["readOnlyRefusal: no edits"]);
    const timedOut = classify(run({ readOnlyRefusal: { reason: "no edits" }, status: "timeout" }));
    expect(timedOut.class).toBe("budget-timeout");
    expect(timedOut.evidence.at(-1)).toBe("readOnlyRefusal: no edits");
  });

  it("completion-held: both uncommitted-work refusals the completion gate writes are recognised", () => {
    for (const error of [
      formatUncommittedWorkRefusal(["src/a.ts"]),
      formatReviewRepairsUncommittedRefusal(["src/a.ts"], "commit failed", "task-1"),
    ]) {
      const d = classify(run({ error, uncommittedPaths: ["src/a.ts"] }));
      expect(d.class).toBe("completion-held");
      expect(d.evidence).toContain("Uncommitted: src/a.ts");
      expect(d.actions[0]).toEqual({ kind: "clean-tree", label: "Commit or discard the uncommitted paths, then verify" });
    }
  });

  it("an uncommitted-work refusal still wins over the rules after a lost claim", () => {
    const error = formatUncommittedWorkRefusal(["src/a.ts"]);
    const d = classify(run({ error, uncommittedPaths: ["src/a.ts"], status: "timeout", testGate: failedGate(DIGEST) }));
    expect(d.class).toBe("completion-held");
    expect(d.actions[0]!.kind).toBe("clean-tree");
  });

  it("budget-timeout: status timeout or budget_exceeded", () => {
    expect(classify(run({ status: "timeout" })).class).toBe("budget-timeout");
    const d = classify(run({ status: "budget_exceeded" }));
    expect(d.class).toBe("budget-timeout");
    expect(d.actions.map((a) => a.kind)).toEqual(["split-task", "raise-tier"]);
  });

  it("budget-timeout: the brief was too large for the context window", () => {
    expect(classify(run({ error: "Brief too large for configured context window: ~90,000 estimated tokens" })).class)
      .toBe("budget-timeout");
  });

  it("vendor-transient: status error_transient", () => {
    const d = classify(run({ status: "error_transient" }));
    expect(d.class).toBe("vendor-transient");
    expect(d.actions.map((a) => a.kind)).toEqual(["retry-later"]);
  });

  it("vendor-transient: an auth or rate-limit failure category", () => {
    for (const category of ["auth", "rate_limit"]) {
      const r = run({ events: [{ type: "failure", vendor: "claude", turn: 1, timestamp: "t", failure: { category, message: "x" } }] });
      expect(classify(r).class).toBe("vendor-transient");
    }
  });

  it("vendor-transient: with the event pipeline off, run.error that maps to rate_limit or transient_exhausted", () => {
    for (const error of ["HTTP 429 Too Many Requests", "API Error: 529 Overloaded", "You've hit your session limit · resets 3pm"]) {
      const d = classify(run({ error, events: undefined }));
      expect(d.class).toBe("vendor-transient");
      expect(d.actions.map((a) => a.kind)).toEqual(["retry-later"]);
    }
  });

  it("vendor-transient: an auth failure in run.error re-authenticates rather than retrying later", () => {
    const d = classify(run({ error: "HTTP 401 Unauthorized", events: undefined }));
    expect(d.class).toBe("vendor-transient");
    expect(d.evidence).toContain("failure category: auth");
    expect(d.actions.map((a) => a.kind)).toEqual(["re-authenticate"]);
  });

  it("an auth failure still leads with re-authenticate on the last attempt", () => {
    const d = classify(run({ error: "HTTP 401 Unauthorized" }), { attempt: 2 });
    expect(d.actions.map((a) => a.kind)).toEqual(["re-authenticate"]);
  });

  // The Claude CLI's own wording, and the headline the CLI loop writes to
  // run.error when it stops on an auth failure.
  const CLI_AUTH_ERRORS = [
    "Not logged in · Please run /login",
    "Authentication failed for Claude — Invalid or expired credentials. Run claude login.  Verify credentials: ndx auth",
  ];

  it("vendor-transient: the Claude CLI's sign-in failures classify as auth, not unclassified", () => {
    for (const error of CLI_AUTH_ERRORS) {
      const d = classify(run({ error, toolCalls: [], commits: [] }));
      expect(d.class, error).toBe("vendor-transient");
      expect(d.evidence, error).toContain("failure category: auth");
    }
  });

  it("an unconfined run's sign-in failure keeps the re-authenticate action", () => {
    for (const vendorCliSandbox of [undefined, "off", "unavailable"] as const) {
      const d = classify(run({ error: CLI_AUTH_ERRORS[0], vendorCliSandbox }));
      expect(d.actions.map((a) => a.kind)).toEqual(["re-authenticate"]);
      expect(d.summary).not.toContain("sandbox");
    }
  });

  it("a confined run's sign-in failure names the sandbox and the operator's two ways out, not re-authenticate", () => {
    for (const error of CLI_AUTH_ERRORS) {
      for (const attempt of [1, 2]) {
        const d = classify(run({ error, vendorCliSandbox: "confined" }), { attempt });
        expect(d.class).toBe("vendor-transient");
        expect(d.summary).toMatch(/sandboxed vendor CLI could not read its login/);
        expect(d.summary).toContain("CLAUDE_CODE_OAUTH_TOKEN");
        expect(d.summary).toContain("claude setup-token");
        expect(d.summary).toContain("NDX_SANDBOX=off");
        expect(d.evidence).toContain("vendorCliSandbox: confined");
        expect(d.actions.map((a) => a.kind)).toEqual(["sandbox-login"]);
      }
    }
  });

  it("a confined run that failed on rate limits is not blamed on the sandbox", () => {
    const d = classify(run({ error: "429 Too Many Requests", vendorCliSandbox: "confined" }));
    expect(d.summary).not.toContain("sandbox");
    expect(d.actions.map((a) => a.kind)).toEqual(["retry-later"]);
  });

  it("only run.error's first line is read as a vendor error, so a review refusal's detail does not shadow review-blocked", () => {
    const record = { failed: "must-fix-unresolved", detail: "must-fix: rate limit 429 handling is missing", reportPath: "/r.json" } as const;
    const d = classify(run({ error: formatUnresolvedMustFixRefusal(record), review: record }));
    expect(d.class).toBe("review-blocked");
  });

  it("a turn-1 vendor failure with no tool calls and no commits is not no-changes", () => {
    const dead = { turns: 1, toolCalls: [], commits: [] };
    const limit = classify(run({ ...dead, error: "You've hit your session limit · resets 3pm" }));
    expect(limit.class).toBe("vendor-transient");
    const model = classify(run({ ...dead, error: "The model claude-x does not support this model's tools" }));
    expect(model.class).not.toBe("no-changes");
    expect(model.actions.map((a) => a.kind)).not.toContain("tighten-done-when");
  });

  it("no-changes needs a tool call: the summary count counts when no calls are recorded", () => {
    const counts = { filesRead: 0, filesChanged: 0, commandsExecuted: 0, testsRun: 0 };
    const summary = (toolCallsTotal: number) => ({
      filesChanged: [], filesRead: [], commandsExecuted: [], testsRun: [], counts: { ...counts, toolCallsTotal },
    });
    expect(classify(run({ turns: 1, toolCalls: [], commits: [], structuredSummary: summary(0) })).class).toBe("unclassified");
    expect(classify(run({ toolCalls: [], commits: [], structuredSummary: summary(3) })).class).toBe("no-changes");
  });

  it("no-changes: no commits", () => {
    const d = classify(run({ commits: [] }));
    expect(d.class).toBe("no-changes");
    expect(d.actions.map((a) => a.kind)).toEqual(["tighten-done-when"]);
  });

  it("no-changes: only paths under the rex directory changed", () => {
    const d = classify(run({
      structuredSummary: {
        filesChanged: [`${REX_DIR}/changes/x/state.yaml`],
        filesRead: [], commandsExecuted: [], testsRun: [],
        counts: { filesRead: 0, filesChanged: 1, commandsExecuted: 0, testsRun: 0, toolCallsTotal: 0 },
      },
    }));
    expect(d.class).toBe("no-changes");
  });

  it("no-changes uses the rex directory it is given, not a fixed one", () => {
    const r = run({
      structuredSummary: {
        filesChanged: [".ndx/rex/changes/x/state.yaml"],
        filesRead: [], commandsExecuted: [], testsRun: [],
        counts: { filesRead: 0, filesChanged: 1, commandsExecuted: 0, testsRun: 0, toolCallsTotal: 0 },
      },
    });
    expect(classifyRun({ run: r, attempt: 1, rexDir: ".ndx/rex" }).class).toBe("no-changes");
    expect(classify(r).class).toBe("unclassified");
  });

  it("unclassified: a record matching no rule is not guessed at", () => {
    const d = classify(run({ error: "something odd" }));
    expect(d.class).toBe("unclassified");
    expect(d.evidence).toContain("error: something odd");
  });

  it("a cancelled run with no commits is not read as no-changes, and says it was cancelled", () => {
    const d = classify(run({ status: "cancelled", commits: [] }));
    expect(d.class).toBe("unclassified");
    expect(d.summary).toBe("The run was cancelled before it finished.");
    expect(d.actions.map((a) => a.kind)).not.toContain("tighten-done-when");
  });

  it("a record written before commits were recorded is not read as no-changes", () => {
    expect(classify(run({ commits: undefined })).class).toBe("unclassified");
  });

  it("a failed gate with no file in its digest is not guessed at either", () => {
    expect(classify(run({ testGate: failedGate("Process exited with code 1") })).class).toBe("unclassified");
  });

  it("no-test-command: the resolver's own error recommends a PRD item that sets up a test suite", async () => {
    const dir = mkdtempSync(join(tmpdir(), "verdict-no-test-"));
    try {
      const message = await resolveTestCommand({ projectDir: dir, henchDir: join(dir, ".hench"), config: {} }, true)
        .then(() => "", (err: Error) => err.message);
      const d = classify(run({ error: `Test command resolution failed: ${message}` }));
      expect(d.class).toBe("no-test-command");
      expect(d.actions[0]!.kind).toBe("add-prd-item");
      expect(d.actions[0]!.label).toContain(`ndx add "${TEST_SUITE_ITEM_TITLE}"`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("no-test-command keeps the PRD item first on the last attempt: a follow-up run cannot add a command", () => {
    const d = classify(run({ error: "Test command resolution failed: No test command configured and none could be auto-detected.\n…" }), { attempt: 2 });
    expect(d.actions[0]!.kind).toBe("add-prd-item");
  });

  it("every class it returns is a declared class", () => {
    expect(RUN_VERDICT_CLASSES).toContain(classify(run()).class);
  });
});

describe("classifyRun — attempts", () => {
  const timeout = run({ status: "timeout" });
  const held = run({ completionHold: { outcome: "not-applied" } });

  it("at attempt 1 the ranked actions may re-run", () => {
    const d = classify(held, { attempt: 1 });
    expect(d.attempt).toEqual({ n: 1, of: 2 });
    expect(d.actions[0]!.kind).toBe("fresh");
  });

  it("at attempt 2 no action re-runs, and the first is a follow-up fix or a split", () => {
    for (const r of [held, timeout, run({ status: "error_transient" }), run({ claimLost: { at: "t", taskId: "task-1", holderWorktree: "/o" } })]) {
      const d = classify(r, { attempt: 2 });
      expect(d.attempt).toEqual({ n: 2, of: 2 });
      expect(d.actions.some((a) => ["re-run", "fresh", "retry-later"].includes(a.kind))).toBe(false);
      expect(["follow-up-run", "split-task"]).toContain(d.actions[0]!.kind);
    }
  });

  it("caps n at 2", () => {
    expect(classify(timeout, { attempt: 5 }).attempt).toEqual({ n: 2, of: 2 });
  });

  it("countAttempts counts finished, non-completed runs of the same task up to this one", () => {
    const current = run({ id: "r3", startedAt: "2026-10-28T12:00:00.000Z" });
    const runs = [
      run({ id: "r1", startedAt: "2026-10-28T08:00:00.000Z", status: "timeout" }),
      run({ id: "r2", startedAt: "2026-10-28T09:00:00.000Z", status: "completed" }),
      run({ id: "r4", startedAt: "2026-10-28T13:00:00.000Z", status: "failed" }),
      run({ id: "r5", startedAt: "2026-10-28T07:00:00.000Z", taskId: "other" }),
      run({ id: "r6", startedAt: "2026-10-28T07:30:00.000Z", status: "failed", finishedAt: undefined }),
      { ...current },
    ];
    expect(countAttempts(current, runs)).toBe(2);
  });
});

describe("classifyRun — purity", () => {
  it("the module imports no node built-in and reads no clock or process state", () => {
    const source = readFileSync(fileURLToPath(new URL("../../../src/agent/analysis/run-verdict.ts", import.meta.url)), "utf-8");
    expect(source).not.toMatch(/from "node:/);
    expect(source).not.toMatch(/\bDate\b|\bprocess\.|Math\.random/);
  });

  it("returns the same verdict for the same input", () => {
    const r = run({ status: "timeout" });
    expect(classify(r)).toEqual(classify(r));
  });
});
