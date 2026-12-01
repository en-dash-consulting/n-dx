/**
 * Plan › Create's How work moves band: the Inbox, then the stages a placed
 * open change moves through, each with its count under For me / Everyone, and
 * each a button that focuses the product areas and the Inbox panel on it
 * (`plan-controls.ts`, `plan-view-state.ts`), and a drop target that moves a
 * placed change dragged onto it to that stage (`plan-moves.ts`).
 *
 * The stage counts come from Plan's one change summary; the Inbox count from
 * the change list, whose rows carry the assignees For me needs. An applied
 * change still flagged for placement is history, not Inbox work, and is not
 * counted (`isAppliedUnplaced`).
 *
 * @module viewer/views/plan-flow
 */

import { h } from "preact";
import { useState } from "preact/hooks";
import { usePeople } from "../components/index.js";
import { useProductRead } from "../hooks/index.js";
import { useChangesSummary } from "./changes-summary-context.js";
import { HowWorkMoves } from "./plan-controls.js";
import { moveToStage } from "./plan-moves.js";
import { draggedItem, endPlanDrag } from "./plan-placement.js";
import { filterForView, inboxInScope, stageCounts } from "./plan-areas.js";
import { usePlanView, type PlanStage } from "./plan-view-state.js";
import type { ChangeRow } from "./product-model.js";

/** Re-exported: the Inbox section on the areas tile reads the same rule. */
export { inboxInScope };

export function PlanFlow() {
  const summary = useChangesSummary();
  const changes = useProductRead("/api/rex/changes", (body) => body.changes as ChangeRow[]);
  const view = usePlanView();
  const people = usePeople();
  const me = people?.me ?? null;
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  // A placed change dropped on a stage moves there, or says why it cannot.
  const dropOn = async (stage: PlanStage) => {
    const item = draggedItem();
    endPlanDrag();
    if (!item) return;
    const answer = await moveToStage(item, stage);
    if ("choose" in answer) return;
    setNote({ text: answer.message, error: !answer.ok });
  };
  // The tile is v2-only; a v1 answer is a race with a migration.
  if (summary.state === "v1" || changes.state === "v1") return null;
  const counts: Record<PlanStage, number> | null = summary.state === "ready" && changes.state === "ready"
    ? {
        inbox: inboxInScope(changes.data, view, me).length,
        ...stageCounts(filterForView(summary.data.open, { ...view, stage: null }, me)),
      }
    : null;
  // A failed read says so; the stages still focus the page without their counts.
  const error = summary.state === "error"
    ? `Could not read the stage counts: ${summary.message}`
    : changes.state === "error"
      ? `Could not read the Inbox count: ${changes.message}`
      : null;
  return h(HowWorkMoves, { counts, error, note, onDropStage: (stage) => void dropOn(stage) });
}
