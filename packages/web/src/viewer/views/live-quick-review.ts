/**
 * The running-task page's Quick review: the section on the Review tab (its
 * four stages while the step runs, then what became of the fix and of every
 * finding) and its part of the finished run's summary. Reading is
 * `live-quick-review-model.ts`.
 *
 * @module web/viewer/views/live-quick-review
 */

import { Fragment, h } from "preact";
import type { LiveTaskRun } from "../hooks/index.js";
import {
  quickCostLine,
  quickInterruptedLine,
  quickOutcomeCounts,
  quickOutcomeLabel,
  quickProblems,
  quickProblemsLine,
  quickReportedBy,
  quickReportersLine,
  quickResult,
  quickReviewOf,
  quickReviewPhase,
  quickStageLabel,
  quickStages,
  type QuickFinding,
  type QuickProblem,
  type QuickReview,
} from "./live-quick-review-model.js";
import { severityClass } from "./live-review-model.js";

const STAGE_DOT = { done: "ok", current: "active", pending: "info" } as const;

function Severity({ value }: { value: string | null }) {
  return value ? h("span", { class: `live-sev live-sev-${severityClass(value)}` }, value) : null;
}

function outcomeClass(outcome: string | null): string {
  return outcome === "fixed" ? "live-chip live-finding-action-fixed" : "live-chip";
}

function FindingText({ finding }: { finding: QuickFinding }) {
  return h(Fragment, null,
    finding.location ? h("p", { class: "live-finding-location live-mono" }, finding.location) : null,
    finding.scenario ? h("p", { class: "live-finding-scenario" }, finding.scenario) : null,
    finding.reason ? h("p", { class: "live-finding-note live-muted live-quick-text" }, finding.reason) : null,
  );
}

/** The other reports of a problem, open from the start when they ended differently. */
function Repeats({ problem: { repeats, mixed } }: { problem: QuickProblem }) {
  if (repeats.length === 0) return null;
  return h("details", { class: "live-finding-repeats", open: mixed },
    h("summary", null, `${repeats.length} more ${repeats.length === 1 ? "report" : "reports"} of this problem`),
    h("ul", null, repeats.map((f, i) => h("li", { key: i },
      h(Severity, { value: f.severity }),
      mixed ? h("span", { class: outcomeClass(f.outcome) }, quickOutcomeLabel(f.outcome)) : null,
      h("p", { class: "live-finding-item" }, f.title),
      h(FindingText, { finding: f })))));
}

function ProblemCard({ problem }: { problem: QuickProblem }) {
  const { finding } = problem;
  const reportedBy = quickReportedBy(problem);
  return h("article", { class: "live-finding" },
    h("header", { class: "live-finding-head" },
      h(Severity, { value: finding.severity }),
      h("span", { class: outcomeClass(finding.outcome) }, quickOutcomeLabel(finding.outcome)),
      finding.fromCheck ? h("span", { class: "live-chip" }, "from the check of the fix") : null,
      reportedBy ? h("span", { class: "live-muted" }, reportedBy) : null,
    ),
    h("h4", { class: "live-finding-title" }, finding.title),
    h(FindingText, { finding }),
    h(Repeats, { problem }),
  );
}

function ProblemCards({ problems }: { problems: QuickProblem[] }) {
  return h("div", { class: "live-findings" }, problems.map((p, i) => h(ProblemCard, { key: i, problem: p })));
}

function Findings({ quick }: { quick: QuickReview }) {
  const problems = quickProblems(quick);
  const dropped = problems.filter((p) => p.outcome === "dropped");
  const active = problems.filter((p) => p.outcome !== "dropped");
  return h(Fragment, null,
    active.length > 0 ? h(ProblemCards, { problems: active }) : null,
    dropped.length > 0
      ? h("details", { class: "live-findings-dropped" },
        h("summary", null, `${dropped.length} ${quickOutcomeLabel("dropped")}`),
        h(ProblemCards, { problems: dropped }))
      : null,
  );
}

function Stages({ quick }: { quick: QuickReview }) {
  const rows = quickStages(quick);
  const known = rows.some((r) => r.state === "current");
  return h(Fragment, null,
    h("ol", { class: "live-quick-stages", "aria-label": "Quick review stages" },
      rows.map((row) => h("li", {
        key: row.key,
        class: `live-quick-stage live-quick-stage-${row.state}`,
        "aria-current": row.state === "current" ? "step" : undefined,
      },
        h("span", { class: `live-step-dot live-step-dot-${STAGE_DOT[row.state]}`, "aria-hidden": "true" }),
        h("span", null, row.label, h("span", { class: "sr-only" }, ` (${row.state})`)),
      ))),
    // Announces a change of stage; visible only when the list cannot show it.
    h("p", { class: known ? "sr-only" : "live-review-step", role: "status" }, `Now: ${quickStageLabel(quick)}`),
  );
}

function Notes({ quick }: { quick: QuickReview }) {
  const { failures, omittedFiles, fix } = quick;
  const notes = [...failures];
  if (omittedFiles.length > 0) notes.push(`Left out of the reviewers' diff, which was too long: ${omittedFiles.join(", ")}`);
  if (fix?.undoneValidation) notes.push(`The tests failed again after the undo: ${fix.undoneValidation}`);
  if (fix?.undonePatch) notes.push(`What the undo took out is saved at ${fix.undonePatch}`);
  if (notes.length === 0) return null;
  return h("ul", { class: "live-quick-notes live-quick-text" }, notes.map((note, i) => h("li", { key: i }, note)));
}

function Result({ quick }: { quick: QuickReview }) {
  const { line, reason, warn } = quickResult(quick);
  return h("p", { class: `${warn ? "live-review-reason" : "live-review-step"} live-quick-text`, role: "status" },
    h("strong", null, line), reason ? ` ${reason}` : null);
}

/** The Review tab's Quick review section; nothing for a run without the step. `dead`: see {@link quickReviewPhase}. */
export function QuickReviewSection({ run, dead }: { run: LiveTaskRun; dead: boolean }) {
  const quick = quickReviewOf(run);
  if (!quick) return null;
  const phase = quickReviewPhase(run, quick, dead);
  // The count is only known once every reviewer has answered.
  const reporters = quick.stage === "reviewing" ? null : quickReportersLine(quick);
  const counted = quickProblemsLine(quick);
  return h("section", { class: "live-quick", "aria-labelledby": "lt-quick-h" },
    h("h3", { id: "lt-quick-h", class: "live-side-title" }, "Quick review"),
    phase === "running"
      ? h(Stages, { quick })
      : phase === "interrupted"
        ? h("p", { class: "live-review-reason", role: "status" }, quickInterruptedLine(quick))
        : h(Result, { quick }),
    reporters ? h("p", { class: "live-muted" }, `${reporters}.`) : null,
    // Outcomes are provisional until the step ends.
    phase === "running"
      ? null
      : h(Fragment, null,
        h(Notes, { quick }),
        counted ? h("p", { class: "live-muted" }, `${counted}.`) : null,
        quick.findings.length > 0
          ? h(Findings, { quick })
          : quick.usable ? h("p", { class: "live-muted" }, "The reviewers found nothing.") : null,
        h("p", { class: "live-muted" }, quickCostLine(quick))),
  );
}

/** A problem's outcome, or each of its findings' when they differ, and who reported it. */
function summaryDetail(problem: QuickProblem): string {
  const outcomes = problem.mixed
    ? [problem.finding, ...problem.repeats].map((f) => quickOutcomeLabel(f.outcome)).join(", ")
    : quickOutcomeLabel(problem.outcome);
  const reportedBy = quickReportedBy(problem);
  return reportedBy ? `${outcomes} · ${reportedBy}` : outcomes;
}

/** Quick review in the finished run's "What the review found". */
export function QuickReviewSummary({ run, quick }: { run: LiveTaskRun; quick: QuickReview }) {
  const interrupted = quickReviewPhase(run, quick) === "interrupted";
  const { line, reason } = interrupted ? { line: quickInterruptedLine(quick), reason: null } : quickResult(quick);
  const active = quickProblems(quick).filter((p) => p.outcome !== "dropped");
  const counted = quickProblemsLine(quick);
  return h("div", { class: "live-quick" },
    h("p", { class: "live-review-summary live-quick-text" },
      h("strong", null, "Quick review: "), line, reason ? ` ${reason}` : null),
    counted ? h("p", { class: "live-review-summary live-muted" }, `${counted}.`) : null,
    quick.findings.length > 0
      ? h("p", { class: "live-summary-counts" }, quickOutcomeCounts(quick).map((c) =>
        h("span", { key: c.label, class: outcomeClass(c.outcome) }, `${c.count} ${c.label}`)))
      : null,
    active.length > 0
      ? h("ul", { class: "live-summary-findings", "aria-label": "Quick review findings" }, active.map((p, i) =>
        h("li", { key: i },
          h(Severity, { value: p.finding.severity }),
          h("span", { class: "live-step-summary" }, p.finding.title),
          h("span", { class: "live-step-detail" }, summaryDetail(p)))))
      : null,
  );
}
