/**
 * Decisions for the runner retry (.github/workflows/runner-retry.yml): whether
 * a completed run of a covered workflow lost jobs only because GitHub found no runner for them,
 * and whether to re-run it. Pure: no I/O. scripts/ci-runner-retry.mjs reads
 * the GitHub API, waits and writes; everything it decides comes from here.
 */

/** The annotation GitHub leaves on a job it cancelled for want of a runner. */
export const LOST_TEXT = "The job was not acquired by Runner of type hosted";

/** The last run attempt a retry may start; manual re-runs count. */
export const MAX_ATTEMPT = 7;

/** How long to wait between the first decision and the re-check before a re-run. */
export const WAIT_MS = 10 * 60 * 1000;

/** The workflows retried, by path; `events` limits which runs of it. */
export const COVERED_WORKFLOWS = {
  ".github/workflows/ci.yml": { name: "CI", events: null },
  // A manual run of it can attach files to a release: never re-run one.
  ".github/workflows/standalone-exe.yml": { name: "Standalone executables", events: ["pull_request"] },
  // Started only by hand; it reads and publishes nothing.
  ".github/workflows/macos-full.yml": { name: "macOS full suite", events: null },
};

/**
 * The check name of ci.yml's summary job. A failed one does not block a retry:
 * it only repeats the results of the jobs it needs, so a real failure still
 * blocks through its own job, and rerun-failed-jobs re-runs the gate too. A
 * gate that ended any other way still blocks.
 */
export const CI_GATE_NAME = "CI Gate";

const OK_CONCLUSIONS = new Set(["success", "skipped", "neutral"]);

/** The hidden marker that ties a give-up comment to its run. */
export const commentMarker = (runId) => `<!-- ndx-runner-retry run=${runId} -->`;

/** Cancelled before any runner took it: no runner name and no steps. */
export function hasNoRunner(job) {
  return job.conclusion === "cancelled" && !job.runner_name && !(job.steps?.length > 0);
}

/** What a cancelled job's annotation messages say happened to it. */
export function kindFromAnnotations(messages) {
  if (messages.some((m) => m.includes(LOST_TEXT))) return "lost";
  if (messages.some((m) => m.includes("has exceeded the maximum execution time"))) return "time-limit";
  if (messages.some((m) => m.includes("The run was canceled by @"))) return "cancelled-by-person";
  if (messages.some((m) => m.includes("Canceling since a higher priority waiting request"))) return "superseded";
  return "unknown";
}

/**
 * True when a job's own annotations cannot decide it and an earlier attempt's
 * copy of it should be read: GitHub carries an unre-run job into the next
 * attempt with a new id and no annotations.
 */
export const needsEarlierAttempt = (job, messages) => hasNoRunner(job) && messages.length === 0;

/**
 * One job's kind: `ok`, `lost`, `failed`, `time-limit`, `cancelled-by-person`,
 * `superseded` or `unknown`. `messages` are its annotations (or those of its
 * copy in an earlier attempt).
 */
export function classifyJob(job, messages = []) {
  if (OK_CONCLUSIONS.has(job.conclusion)) return "ok";
  if (job.conclusion === "failure") return "failed";
  if (job.conclusion === "timed_out") return "time-limit";
  if (job.conclusion !== "cancelled") return "unknown";
  const kind = kindFromAnnotations(messages);
  // A job that had a runner was not lost, whatever it says.
  return kind === "lost" && !hasNoRunner(job) ? "unknown" : kind;
}

const KIND_TEXT = {
  failed: "failed",
  "time-limit": "hit its time limit",
  "cancelled-by-person": "was cancelled by a person",
  superseded: "was cancelled by a newer run",
  unknown: "did not succeed for an unrecognised reason",
};
export const kindText = (kind) => KIND_TEXT[kind] ?? kind;

const result = (action, reason, message, extra = {}) => ({ action, reason, message, lost: [], blocking: [], ...extra });

const isFailedGate = (job) => job.name === CI_GATE_NAME && job.kind === "failed";

/**
 * The decision from the run and its classified jobs alone (`{ name, kind }`),
 * or null when it depends on the branch, the PR and newer runs.
 */
export function decideFromJobs(run, jobs) {
  const covered = COVERED_WORKFLOWS[run.path];
  if (!covered) return result("none", "workflow-not-covered", `Runs of ${run.path} are not retried.`);
  if (covered.events && !covered.events.includes(run.event)) {
    return result("none", "event-not-covered", `${covered.name} runs from a ${run.event} event are not retried.`);
  }
  if (run.status !== "completed") return result("none", "not-completed", "The run has not completed.");
  const lost = jobs.filter((j) => j.kind === "lost").map((j) => j.name);
  if (lost.length === 0) return result("none", "no-lost-jobs", "No job was lost for lack of a runner.");
  const blocking = jobs.filter((j) => j.kind !== "ok" && j.kind !== "lost" && !isFailedGate(j)).map(({ name, kind }) => ({ name, kind }));
  if (blocking.length > 0) {
    return result("skip", "other-jobs-unsuccessful", "Other jobs did not succeed, so a person has to look at this run.", { lost, blocking });
  }
  return { lost };
}

/**
 * The open PR this pull_request run belongs to, matched by head repository
 * and branch (run.pull_requests is empty for forks), and whether the run is
 * still its head.
 */
export function pullRequestState(run, pulls) {
  const headRepo = run.head_repository?.full_name;
  const mine = pulls.filter((p) => p.head?.ref === run.head_branch && p.head?.repo?.full_name === headRepo);
  const open = mine.find((p) => p.state === "open");
  if (!open) return { outdated: mine.length > 0 ? "pr-closed" : "pr-not-found", pr: mine[0] ?? null };
  if (open.head.sha !== run.head_sha) return { outdated: "head-moved", pr: open };
  return { outdated: null, pr: open };
}

/** Runs of the same workflow, head repository, branch and event started after `run`, except skipped ones. */
export function newerRuns(run, runs) {
  return runs.filter(
    (r) =>
      r.id !== run.id &&
      r.workflow_id === run.workflow_id &&
      r.event === run.event &&
      r.head_branch === run.head_branch &&
      r.head_repository?.full_name === run.head_repository?.full_name &&
      r.run_number > run.run_number &&
      r.conclusion !== "skipped",
  );
}

const OUTDATED_TEXT = {
  "pr-not-found": "No pull request was found for the run's branch.",
  "pr-closed": "The pull request is closed.",
  "head-moved": "The run is no longer for the head commit of its branch.",
  "branch-gone": "The run's branch no longer exists.",
};

/**
 * The full decision. `state` is `{ run, jobs, pulls, branchSha, runs }`:
 * `pulls` for a pull_request run, `branchSha` (null when the branch is gone)
 * for any other, and `runs` the workflow's recent runs on the branch.
 */
export function decide({ run, jobs, pulls = [], branchSha = null, runs = [] }) {
  const early = decideFromJobs(run, jobs);
  if (early.action) return early;
  const { lost } = early;

  let pr = null;
  let outdated;
  if (run.event === "pull_request") {
    ({ outdated, pr } = pullRequestState(run, pulls));
  } else {
    outdated = branchSha === null ? "branch-gone" : branchSha !== run.head_sha ? "head-moved" : null;
  }
  if (outdated) return result("skip", outdated, OUTDATED_TEXT[outdated], { lost, pr });

  const newer = newerRuns(run, runs);
  if (newer.length > 0) {
    return result("skip", "newer-run", `A newer run of this workflow exists (run ${newer[0].id}), so this one is not re-run.`, { lost, pr });
  }
  if (run.run_attempt >= MAX_ATTEMPT) {
    return result("give-up", "attempt-limit", `GitHub had no runner for these jobs in attempt ${run.run_attempt}; retries stop at attempt ${MAX_ATTEMPT}.`, { lost, pr });
  }
  return result("retry", "retry", `Only jobs without a runner were lost; re-running them as attempt ${run.run_attempt + 1}.`, { lost, pr });
}

/** Text safe to put in Markdown or a comment: one line, nothing that formats, links or mentions. */
export function escapeMarkdown(text) {
  return String(text)
    .replace(/[\r\n]+/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_{}[\]()#+\-.!|~@])/g, "\\$1");
}

/** One line for the log: a value from the API can never start a workflow command. */
export const oneLine = (text) => String(text).replace(/[\r\n]+/g, " ");

/** The Markdown written to $GITHUB_STEP_SUMMARY. */
export function summaryMarkdown(run, decision, { dryRun = false } = {}) {
  const lines = [
    `## Runner retry for run ${Number(run.id)}, attempt ${Number(run.run_attempt)}`,
    "",
    `- Branch: ${escapeMarkdown(run.head_branch ?? "")}`,
    `- Decision: ${escapeMarkdown(decision.action)}${dryRun ? " (dry run: nothing written)" : ""}`,
    `- Reason: \`${decision.reason}\``,
    "",
    escapeMarkdown(decision.message),
  ];
  if (decision.lost.length > 0) {
    lines.push("", "Jobs lost for lack of a runner:", ...decision.lost.map((n) => `- ${escapeMarkdown(n)}`));
  }
  if (decision.blocking.length > 0) {
    lines.push("", "Other jobs that did not succeed:", ...decision.blocking.map((j) => `- ${escapeMarkdown(j.name)}: ${kindText(j.kind)}`));
  }
  return `${lines.join("\n")}\n`;
}

/** The give-up comment on the PR; its first line is the marker a later give-up finds. */
export function giveUpComment(repo, run, decision) {
  return [
    commentMarker(run.id),
    `**CI could not get a runner.** In [run ${Number(run.id)}](${run.html_url}), attempt ${Number(run.run_attempt)}, GitHub never found a runner for these jobs:`,
    "",
    ...decision.lost.map((n) => `- ${escapeMarkdown(n)}`),
    "",
    `This is not a test failure. ${escapeMarkdown(decision.message)}`,
    "",
    "To try again:",
    "",
    "```sh",
    `gh run rerun ${Number(run.id)} --failed --repo ${repo}`,
    "```",
    "",
  ].join("\n");
}
