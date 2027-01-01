/**
 * The runner retry's decisions (scripts/lib/runner-retry.mjs): which jobs were
 * lost for want of a runner, and when a run is re-run, skipped or given up.
 */
import { describe, expect, it } from "vitest";
import {
  CI_GATE_NAME,
  LOST_TEXT,
  MAX_ATTEMPT,
  classifyJob,
  decide,
  escapeMarkdown,
  giveUpComment,
  needsEarlierAttempt,
  newerRuns,
  pullRequestState,
  summaryMarkdown,
} from "../../scripts/lib/runner-retry.mjs";

const PERSON = "The run was canceled by @someone.";
const SUPERSEDED = "Canceling since a higher priority waiting request for CI-refs/pull/1/merge exists";
const TIME_LIMIT = "The job has exceeded the maximum execution time of 30m0s";

const noRunner = { conclusion: "cancelled", runner_name: "", steps: [] };
const ranJob = { conclusion: "cancelled", runner_name: "GitHub Actions 12", steps: [{ name: "Set up job" }] };

const run = (over = {}) => ({
  id: 100,
  run_number: 50,
  run_attempt: 1,
  workflow_id: 9,
  path: ".github/workflows/ci.yml",
  status: "completed",
  event: "pull_request",
  head_branch: "feature",
  head_sha: "abc",
  head_repository: { full_name: "owner/repo", owner: { login: "owner" } },
  html_url: "https://github.com/owner/repo/actions/runs/100",
  ...over,
});
const openPr = { number: 7, state: "open", head: { ref: "feature", sha: "abc", repo: { full_name: "owner/repo" } } };
const lostJobs = [
  { name: "Tests (macOS, web)", kind: "lost" },
  { name: "Build & Validate", kind: "ok" },
];
const state = (over = {}) => ({ run: run(), jobs: lostJobs, pulls: [openPr], runs: [], ...over });

describe("classifyJob", () => {
  it("reads success, skipped and neutral as ok, failure as failed", () => {
    for (const conclusion of ["success", "skipped", "neutral"]) expect(classifyJob({ conclusion })).toBe("ok");
    expect(classifyJob({ conclusion: "failure" })).toBe("failed");
    expect(classifyJob({ conclusion: "timed_out" })).toBe("time-limit");
    expect(classifyJob({ conclusion: null })).toBe("unknown");
  });

  it("tells a lost job from a person's cancel and a newer run's cancel by the annotation alone", () => {
    expect(classifyJob(noRunner, [LOST_TEXT])).toBe("lost");
    expect(classifyJob(noRunner, [PERSON])).toBe("cancelled-by-person");
    expect(classifyJob(noRunner, [SUPERSEDED])).toBe("superseded");
    expect(classifyJob(noRunner, [])).toBe("unknown");
  });

  it("reads a time-limit kill as time-limit, and never calls a job with a runner lost", () => {
    expect(classifyJob(ranJob, [TIME_LIMIT])).toBe("time-limit");
    expect(classifyJob(ranJob, [LOST_TEXT])).toBe("unknown");
  });

  it("looks at earlier attempts only for a runnerless cancelled job with no annotation", () => {
    expect(needsEarlierAttempt(noRunner, [])).toBe(true);
    expect(needsEarlierAttempt(noRunner, [PERSON])).toBe(false);
    expect(needsEarlierAttempt(ranJob, [])).toBe(false);
    expect(needsEarlierAttempt({ conclusion: "failure", steps: [] }, [])).toBe(false);
  });
});

describe("decide", () => {
  it("retries a completed run whose only unsuccessful jobs were lost", () => {
    const d = decide(state());
    expect(d).toMatchObject({ action: "retry", reason: "retry", lost: ["Tests (macOS, web)"], blocking: [] });
    expect(d.pr.number).toBe(7);
  });

  it("does nothing for a run not completed or with no lost job", () => {
    expect(decide(state({ run: run({ status: "in_progress" }) })).reason).toBe("not-completed");
    expect(decide(state({ jobs: [{ name: "a", kind: "failed" }] })).reason).toBe("no-lost-jobs");
  });

  it("never retries beside a real failure, a time limit, a person's cancel, a newer run's cancel or an unknown", () => {
    for (const kind of ["failed", "time-limit", "cancelled-by-person", "superseded", "unknown"]) {
      const d = decide(state({ jobs: [...lostJobs, { name: "Other", kind }] }));
      expect(d, kind).toMatchObject({ action: "skip", reason: "other-jobs-unsuccessful", blocking: [{ name: "Other", kind }] });
    }
  });

  describe("a failed CI Gate", () => {
    const gate = (kind) => ({ name: CI_GATE_NAME, kind });

    it("does not stop a retry beside lost jobs", () => {
      expect(decide(state({ jobs: [...lostJobs, gate("failed")] }))).toMatchObject({ action: "retry", reason: "retry", blocking: [] });
    });

    it("does not hide a real failure, which blocks through its own job", () => {
      const d = decide(state({ jobs: [...lostJobs, { name: "Other", kind: "failed" }, gate("failed")] }));
      expect(d).toMatchObject({ action: "skip", reason: "other-jobs-unsuccessful", blocking: [{ name: "Other", kind: "failed" }] });
    });

    it("alone, with nothing lost, is not retried", () => {
      expect(decide(state({ jobs: [{ name: "Build & Validate", kind: "ok" }, gate("failed")] }))).toMatchObject({
        action: "none",
        reason: "no-lost-jobs",
      });
    });

    it("still blocks when it ended any other way than failed", () => {
      for (const kind of ["cancelled-by-person", "superseded", "time-limit", "unknown"]) {
        const d = decide(state({ jobs: [...lostJobs, gate(kind)] }));
        expect(d, kind).toMatchObject({ action: "skip", reason: "other-jobs-unsuccessful", blocking: [{ name: CI_GATE_NAME, kind }] });
      }
    });
  });

  it("skips a run of a workflow it does not cover, and a non-PR Standalone executables run", () => {
    expect(decide(state({ run: run({ path: ".github/workflows/desktop-release.yml" }) })).reason).toBe("workflow-not-covered");
    const exe = { path: ".github/workflows/standalone-exe.yml" };
    expect(decide(state({ run: run({ ...exe, event: "workflow_dispatch" }) })).reason).toBe("event-not-covered");
    expect(decide(state({ run: run(exe) })).action).toBe("retry");
  });

  it("skips a closed PR, a PR whose head moved, and a branch with no PR", () => {
    expect(decide(state({ pulls: [{ ...openPr, state: "closed" }] })).reason).toBe("pr-closed");
    expect(decide(state({ pulls: [{ ...openPr, head: { ...openPr.head, sha: "def" } }] })).reason).toBe("head-moved");
    expect(decide(state({ pulls: [] })).reason).toBe("pr-not-found");
  });

  it("finds a fork PR by head repository and branch, not by run.pull_requests", () => {
    const fork = { full_name: "someone/repo", owner: { login: "someone" } };
    const forkPr = { ...openPr, number: 8, head: { ...openPr.head, repo: { full_name: "someone/repo" } } };
    const r = run({ head_repository: fork, pull_requests: [] });
    expect(pullRequestState(r, [openPr, forkPr]).pr.number).toBe(8);
    expect(decide(state({ run: r, pulls: [openPr] })).reason).toBe("pr-not-found");
  });

  it("checks the branch tip for any other event", () => {
    const push = run({ event: "push", head_branch: "main" });
    expect(decide(state({ run: push, branchSha: "abc" })).action).toBe("retry");
    expect(decide(state({ run: push, branchSha: "def" })).reason).toBe("head-moved");
    expect(decide(state({ run: push, branchSha: null })).reason).toBe("branch-gone");
  });

  it("skips when a newer real run exists, but not for a newer skipped one", () => {
    const newer = { ...run(), id: 101, run_number: 51, conclusion: null };
    expect(decide(state({ runs: [run(), newer] }))).toMatchObject({ action: "skip", reason: "newer-run" });
    expect(decide(state({ runs: [{ ...newer, conclusion: "skipped" }] })).action).toBe("retry");
  });

  it("counts as newer only the same workflow, event, branch and head repository", () => {
    const base = { ...run(), id: 101, run_number: 51, conclusion: "success" };
    expect(newerRuns(run(), [base])).toHaveLength(1);
    for (const other of [
      { workflow_id: 10 },
      { event: "push" },
      { head_branch: "other" },
      { head_repository: { full_name: "someone/repo" } },
      { run_number: 49 },
    ]) {
      expect(newerRuns(run(), [{ ...base, ...other }]), JSON.stringify(other)).toHaveLength(0);
    }
  });

  describe("a macOS full suite run started by hand", () => {
    const full = (over = {}) => run({ path: ".github/workflows/macos-full.yml", event: "workflow_dispatch", workflow_id: 11, ...over });
    const fullState = (over = {}) => state({ run: full(), pulls: [], branchSha: "abc", ...over });

    it("is retried when only lost jobs are unsuccessful", () => {
      expect(decide(fullState())).toMatchObject({ action: "retry", reason: "retry", lost: ["Tests (macOS, web)"], pr: null });
    });

    it("is not retried beside any other unsuccessful job", () => {
      const d = decide(fullState({ jobs: [...lostJobs, { name: "Full macOS (hench)", kind: "failed" }] }));
      expect(d).toMatchObject({ action: "skip", reason: "other-jobs-unsuccessful" });
    });

    it("is skipped when its branch moved or is gone", () => {
      expect(decide(fullState({ branchSha: "def" })).reason).toBe("head-moved");
      expect(decide(fullState({ branchSha: null })).reason).toBe("branch-gone");
    });

    it("is skipped when a newer run of it exists, without claiming a re-run would cancel that run", () => {
      const newer = { ...full(), id: 101, run_number: 51, conclusion: "success" };
      const d = decide(fullState({ runs: [full(), newer] }));
      expect(d).toMatchObject({ action: "skip", reason: "newer-run" });
      expect(d.message).toContain("run 101");
      expect(d.message).not.toMatch(/cancel/);
    });

    it("gives up at attempt 7", () => {
      expect(decide(fullState({ run: full({ run_attempt: 6 }) })).action).toBe("retry");
      expect(decide(fullState({ run: full({ run_attempt: 7 }) }))).toMatchObject({ action: "give-up", reason: "attempt-limit" });
    });
  });

  it("retries attempt 6 and gives up at attempt 7", () => {
    expect(MAX_ATTEMPT).toBe(7);
    expect(decide(state({ run: run({ run_attempt: 6 }) })).action).toBe("retry");
    expect(decide(state({ run: run({ run_attempt: 7 }) }))).toMatchObject({ action: "give-up", reason: "attempt-limit" });
  });
});

describe("output", () => {
  it("escapes Markdown, HTML, mentions and line breaks", () => {
    expect(escapeMarkdown("a*b_[x](y) <img> @me\nnext")).toBe("a\\*b\\_\\[x\\]\\(y\\) &lt;img&gt; \\@me next");
  });

  it("writes the decision, reason and both job lists to the summary, escaped", () => {
    const d = decide(state({ jobs: [...lostJobs, { name: "Evil *job*", kind: "failed" }] }));
    const md = summaryMarkdown(run(), d);
    expect(md).toContain("`other-jobs-unsuccessful`");
    expect(md).toContain("- Tests \\(macOS, web\\)");
    expect(md).toContain("- Evil \\*job\\*: failed");
  });

  it("starts the give-up comment with the run's marker and names the lost jobs and the command", () => {
    const d = decide(state({ run: run({ run_attempt: 7 }) }));
    const body = giveUpComment("owner/repo", run({ run_attempt: 7 }), d);
    expect(body.startsWith("<!-- ndx-runner-retry run=100 -->\n")).toBe(true);
    expect(body).toContain("- Tests \\(macOS, web\\)");
    expect(body).toContain("This is not a test failure.");
    expect(body).toContain("gh run rerun 100 --failed --repo owner/repo");
  });
});
