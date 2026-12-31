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
  quickReportersLine,
  quickResult,
  quickReviewOf,
  quickReviewPhase,
  quickStageLabel,
  quickStages,
  type QuickFinding,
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

function FindingCard({ finding }: { finding: QuickFinding }) {
  return h("article", { class: "live-finding" },
    h("header", { class: "live-finding-head" },
      h(Severity, { value: finding.severity }),
      h("span", { class: outcomeClass(finding.outcome) }, quickOutcomeLabel(finding.outcome)),
      finding.fromCheck ? h("span", { class: "live-chip" }, "from the check of the fix") : null,
    ),
    h("h4", { class: "live-finding-title" }, finding.title),
    finding.location ? h("p", { class: "live-finding-location live-mono" }, finding.location) : null,
    finding.scenario ? h("p", { class: "live-finding-scenario" }, finding.scenario) : null,
    finding.reason ? h("p", { class: "live-finding-note live-muted live-quick-text" }, finding.reason) : null,
  );
}

function FindingCards({ findings }: { findings: QuickFinding[] }) {
  return h("div", { class: "live-findings" }, findings.map((f, i) => h(FindingCard, { key: i, finding: f })));
}

function Findings({ findings }: { findings: QuickFinding[] }) {
  const dropped = findings.filter((f) => f.outcome === "dropped");
  const active = findings.filter((f) => f.outcome !== "dropped");
  return h(Fragment, null,
    active.length > 0 ? h(FindingCards, { findings: active }) : null,
    dropped.length > 0
      ? h("details", { class: "live-findings-dropped" },
        h("summary", null, `${dropped.length} ${quickOutcomeLabel("dropped")}`),
        h(FindingCards, { findings: dropped }))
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

/** The Review tab's Quick review section; nothing for a run without the step. */
export function QuickReviewSection({ run }: { run: LiveTaskRun }) {
  const quick = quickReviewOf(run);
  if (!quick) return null;
  const phase = quickReviewPhase(run, quick);
  // The count is only known once every reviewer has answered.
  const reporters = quick.stage === "reviewing" ? null : quickReportersLine(quick);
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
        quick.findings.length > 0
          ? h(Findings, { findings: quick.findings })
          : quick.usable ? h("p", { class: "live-muted" }, "The reviewers found nothing.") : null,
        h("p", { class: "live-muted" }, quickCostLine(quick))),
  );
}

/** Quick review in the finished run's "What the review found". */
export function QuickReviewSummary({ run, quick }: { run: LiveTaskRun; quick: QuickReview }) {
  const interrupted = quickReviewPhase(run, quick) === "interrupted";
  const { line, reason } = interrupted ? { line: quickInterruptedLine(quick), reason: null } : quickResult(quick);
  const active = quick.findings.filter((f) => f.outcome !== "dropped");
  return h("div", { class: "live-quick" },
    h("p", { class: "live-review-summary live-quick-text" },
      h("strong", null, "Quick review: "), line, reason ? ` ${reason}` : null),
    quick.findings.length > 0
      ? h("p", { class: "live-summary-counts" }, quickOutcomeCounts(quick).map((c) =>
        h("span", { key: c.label, class: outcomeClass(c.outcome) }, `${c.count} ${c.label}`)))
      : null,
    active.length > 0
      ? h("ul", { class: "live-summary-findings", "aria-label": "Quick review findings" }, active.map((f, i) =>
        h("li", { key: i },
          h(Severity, { value: f.severity }),
          h("span", { class: "live-step-summary" }, f.title),
          h("span", { class: "live-step-detail" }, quickOutcomeLabel(f.outcome)))))
      : null,
  );
}
