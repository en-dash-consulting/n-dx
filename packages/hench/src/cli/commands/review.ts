/**
 * `hench review` — inspect what an adversarial review pass left behind.
 *
 * Today it has one subcommand, `pending`, which lists the findings a
 * reviewed run parked instead of dropping — autonomous or attended, since the
 * reviewer is headless either way. The review pass's findings carry `f` ids;
 * the quick review step's (`.hench/reviews/<run-id>-quick.json`) carry `q` ids. The command exists because the
 * review pass's own output is mid-run: by the time a `--loop` batch finishes,
 * the findings from run three are several test gates and two commit prompts up
 * the scrollback, and before the deferral mechanism they existed nowhere else
 * at all.
 *
 * Read-only by design. Capturing a finding into the PRD is a decision with a
 * parent, a level, and a duplicate check behind it — the `/ndx-adversarial-review`
 * skill already owns that judgement, and a `--capture-all` flag here would be a
 * second, worse copy of it that writes PRD items without ever asking what they
 * belong under.
 *
 * @module hench/cli/commands/review
 */

import { loadRun } from "../../store/runs.js";
import { resolveHenchPaths } from "../../store/paths.js";
import { CLIError } from "../errors.js";
import { result, warn } from "../output.js";
import {
  readReviewReport,
  reviewReportPath,
  deferredFindings,
  formatDeferredFindings,
} from "../../agent/analysis/adversarial-review.js";
import {
  deferredQuickProblems,
  formatDeferredQuickFindings,
  quickReviewReportPath,
  readQuickReviewReport,
} from "../../agent/analysis/quick-review.js";
import type { DeferredQuickProblem } from "../../agent/analysis/quick-review.js";
import type { RunQuickReviewRecord, RunRecord } from "../../schema/index.js";

/** Subcommands `hench review` understands. */
const REVIEW_SUBCOMMANDS = ["pending"] as const;

export async function cmdReview(
  dir: string,
  positional: string[],
  flags: Record<string, string>,
): Promise<void> {
  const [subcommand, runId] = positional;

  if (!subcommand) {
    throw new CLIError(
      "Missing subcommand.",
      `Usage: hench review pending <run-id> [dir]`,
    );
  }
  if (!(REVIEW_SUBCOMMANDS as readonly string[]).includes(subcommand)) {
    throw new CLIError(
      `Unknown review subcommand: ${subcommand}`,
      `Known subcommands: ${REVIEW_SUBCOMMANDS.join(", ")}`,
    );
  }
  if (!runId) {
    throw new CLIError(
      "Missing run ID.",
      "Usage: hench review pending <run-id> [dir]\nRun 'hench status' to list recent runs.",
    );
  }

  await cmdReviewPending(dir, runId, flags);
}

async function cmdReviewPending(
  dir: string,
  runId: string,
  flags: Record<string, string>,
): Promise<void> {
  const henchDir = resolveHenchPaths(dir).henchDir;
  const run = await loadRun(henchDir, runId);

  // Three states that must not be confused, because only one of them means
  // "nothing to capture": the run was never reviewed, the reviewer failed, and
  // the reviewer ran clean. Reporting all three as an empty list would let a
  // review that never happened read as a review that found nothing — the exact
  // ambiguity `--review` exists to remove.
  if (!run.review && !run.quickReview) {
    throw new CLIError(
      `Run ${run.id} was not reviewed.`,
      "Only runs started with --review or --quick-review have findings to defer.",
    );
  }

  const quick = run.quickReview ? await readQuickPending(henchDir, run.id, run.quickReview) : undefined;
  if (!run.review) {
    // Quick review alone: its section is the whole answer.
    if (flags.format === "json") {
      result(JSON.stringify({ runId: run.id, taskId: run.taskId, quick: quick!.json }, null, 2));
      return;
    }
    for (const line of quick!.lines) result(line);
    return;
  }

  // A review pass that cannot be listed still leaves the quick findings worth
  // showing; without a quick review its error is the answer.
  let pass: ReviewPending;
  try {
    pass = await readReviewPending(henchDir, run.id, run.review);
  } catch (err) {
    if (!quick || !(err instanceof CLIError)) throw err;
    if (flags.format === "json") {
      result(JSON.stringify({
        runId: run.id, taskId: run.taskId, reviewError: err.message, quick: quick.json,
      }, null, 2));
      return;
    }
    warn(`${err.message}${err.suggestion ? ` ${err.suggestion}` : ""}`);
    for (const line of quick.lines) result(line);
    return;
  }

  if (flags.format === "json") {
    result(
      JSON.stringify(
        {
          runId: run.id,
          taskId: run.taskId,
          reportPath: pass.reportPath,
          deferred: pass.deferred.map(({ id, finding }) => ({ id, ...finding })),
          ...(quick ? { quick: quick.json } : {}),
        },
        null,
        2,
      ),
    );
    return;
  }

  for (const line of formatDeferredFindings(run.id, pass.reportPath, pass.deferred)) result(line);
  if (quick) {
    result("");
    for (const line of quick.lines) result(line);
  }
}

interface ReviewPending {
  reportPath: string;
  deferred: ReturnType<typeof deferredFindings>;
}

interface QuickPending {
  lines: string[];
  json: { reportPath?: string; notRun?: string; source: "report" | "run-record"; deferred: DeferredQuickProblem[] };
}

/**
 * The quick review's deferred findings: from its report file, or from the run
 * record when the file cannot be read (the record holds the same findings).
 */
async function readQuickPending(
  henchDir: string,
  runId: string,
  record: RunQuickReviewRecord,
): Promise<QuickPending> {
  const canonicalPath = quickReviewReportPath(henchDir, runId);
  let reportPath = canonicalPath;
  let outcome = await readQuickReviewReport(canonicalPath);
  if (!outcome.ok && record.reportPath && record.reportPath !== canonicalPath) {
    const stored = await readQuickReviewReport(record.reportPath);
    if (stored.ok) {
      reportPath = record.reportPath;
      outcome = stored;
    }
  }
  const findings = outcome.ok ? outcome.report.findings : record.findings ?? [];
  const deferred = deferredQuickProblems(findings);
  const json: QuickPending["json"] = {
    // Only a file that was read is named: a step that found nothing writes none.
    ...(outcome.ok ? { reportPath } : {}),
    ...(record.notRun ? { notRun: record.notRun } : {}),
    source: outcome.ok ? "report" : "run-record",
    deferred,
  };
  if (record.notRun && findings.length === 0) {
    return { json, lines: [`Quick review for run ${runId} did not run: ${record.notRun}.`] };
  }
  if (!outcome.ok && findings.length === 0) {
    return {
      json,
      lines: [
        `The quick reviewers found nothing in run ${runId}, so no report was written.`,
        "Quick review record: the run record",
      ],
    };
  }
  const recordLabel = outcome.ok ? reportPath : `the run record (${outcome.detail})`;
  return { json, lines: formatDeferredQuickFindings(runId, recordLabel, findings) };
}

async function readReviewPending(
  henchDir: string,
  runId: string,
  review: NonNullable<RunRecord["review"]>,
): Promise<ReviewPending> {
  // A failed review that kept its report (a pair review that ended with must-fix
  // findings open) still has findings to list.
  if (review.failed !== undefined && !review.reportPath) {
    throw new CLIError(`Run ${runId} has no review report (${review.failed}).`, review.detail);
  }

  // Resolve from the project in hand first, and use the path the run recorded
  // only when nothing is there.
  //
  // The preference used to run the other way, on the reasoning that a stored
  // path protects a project that has moved on disk. It does the opposite:
  // `reportPath` is absolute, so a move is precisely the case where it is
  // stale, and the command failed with "Could not read the review report" for
  // a report sitting in the new `.hench/reviews/` under its own name. Reports
  // are keyed by run id in a fixed subdirectory, so the canonical location is
  // derivable wherever the project now lives.
  //
  // The stored path is still worth a fallback: it is the only way to find a
  // report a future layout or an operator moved somewhere else, and it costs
  // one `readFile` on a path that was going to be read anyway.
  const canonicalPath = reviewReportPath(henchDir, runId);
  let reportPath = canonicalPath;
  let outcome = await readReviewReport(reportPath);
  // Why both details are kept: the canonical read is tried first, so when it
  // misses and the stored path holds a *malformed* report, reporting only the
  // first outcome says "no report" and sends the operator looking for a file
  // that is sitting right there, unusable. The two reads fail for different
  // reasons at different paths, and only naming both says which is which.
  let storedDetail: string | undefined;
  if (!outcome.ok && review.reportPath && review.reportPath !== canonicalPath) {
    const stored = await readReviewReport(review.reportPath);
    if (stored.ok) {
      reportPath = review.reportPath;
      outcome = stored;
    } else {
      storedDetail = stored.detail;
    }
  }

  if (!outcome.ok) {
    throw new CLIError(
      `Could not read the review report for run ${runId}.`,
      // Each detail already names its own path and reason, so the two read as
      // one account of what was tried.
      storedDetail ? `${outcome.detail} ${storedDetail}` : outcome.detail,
    );
  }

  return { reportPath, deferred: deferredFindings(outcome.report) };
}
