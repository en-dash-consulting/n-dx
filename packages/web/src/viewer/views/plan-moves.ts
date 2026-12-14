/**
 * What a Plan drag or its keyboard twin ("Move to…") does: place an Inbox
 * change on an area, re-place a placed change on another area, or move a
 * placed change to another stage of How work moves.
 *
 * Each move is decided before anything is written. A move the rules do not
 * allow answers `{ refused }` with the reason the page shows, and writes
 * nothing:
 *
 * - **Stages.** A change's stage follows its status, except Proposed and
 *   Ready, which `rex ready` sets from the change's requirements. So a drag
 *   can start work (Proposed or Ready → In progress, status `in_progress`) or
 *   finish it (In progress → Awaiting apply, status `completed`, through rex's
 *   completion as the detail panel does), and nothing else. The write is
 *   `PATCH /api/rex/items/:id`, the dashboard's `update_task_status` path.
 * - **Areas.** A change is placed on a capability, never on an area, so a
 *   drop on an area picks the change's best shortlisted capability in it
 *   (`GET …/placement`). Re-placing a placed change also takes back its
 *   `touches` in the area it came from; an `amends` there is a spec edit a
 *   drag cannot carry, so that move is refused.
 *
 * @module viewer/views/plan-moves
 */

import { AREA_SCAN_POINTER } from "../components/index.js";
import { flowStageLabel } from "./plan-controls.js";
import {
  candidateInArea, fetchCandidates, placeTouches, rowCandidates, unplaceTouches,
  type PlanDragItem,
} from "./plan-placement.js";
import type { PlanStage } from "./plan-view-state.js";
import type { AreaSection, ChangeRow, OpenChangeStage, PlacementCandidate } from "./product-model.js";

/** What the page says after a move: done, refused before any write, failed, or open placement mode. */
export type MoveAnswer =
  | { ok: true; message: string }
  | { ok: false; message: string }
  | { choose: true; changeId: string };

/** A stage move the rules allow, as the status it writes. */
export type StageMove = { status: "in_progress" | "completed" } | { refused: string };

/** Whether moving a change at `from` to `to` is allowed, and the status it writes. */
export function stageMove(from: OpenChangeStage, to: PlanStage): StageMove {
  const label = flowStageLabel(to);
  if (to === from) return { refused: `It is already ${label}.` };
  if (to === "inbox") return { refused: "Placed work does not go back to the Inbox by drag: unplace it from its detail panel." };
  if (to === "proposed" || to === "ready") {
    return { refused: `${label} is set by rex ready from the change's requirements, not by a move.` };
  }
  if (to === "in-progress") {
    return from === "awaiting-apply"
      ? { refused: "It is done and waiting to be applied; reopen it from its detail panel." }
      : { status: "in_progress" };
  }
  // Awaiting apply: only work in progress can be finished.
  return from === "in-progress"
    ? { status: "completed" }
    : { refused: "Only work in progress can be marked done: start it first." };
}

/** The status write behind a stage move. */
async function patchStatus(id: string, status: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const res = await fetch(`/api/rex/items/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (res.ok) return { ok: true };
    const body = await res.json().catch(() => null) as { error?: unknown } | null;
    return { ok: false, message: typeof body?.error === "string" ? body.error : `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

/** Move a dragged item to a stage: refused for an Inbox change, else by {@link stageMove}. */
export async function moveToStage(item: PlanDragItem, to: PlanStage): Promise<MoveAnswer> {
  if (item.kind === "inbox") {
    return to === "inbox"
      ? { ok: false, message: `"${item.title}" is already in the Inbox.` }
      : { ok: false, message: `Place "${item.title}" on a product area first.` };
  }
  const { change } = item;
  const rule = stageMove(change.stage, to);
  if ("refused" in rule) return { ok: false, message: `Cannot move "${change.title}": ${rule.refused}` };
  const answer = await patchStatus(change.id, rule.status);
  return answer.ok
    ? { ok: true, message: `Moved "${change.title}" to ${flowStageLabel(to)}.` }
    : { ok: false, message: `Could not move "${change.title}": ${answer.message}` };
}

/** The ids of an area's nodes: what a change placed "in" it touches or amends. */
function areaNodeIds(area: AreaSection): Set<string> {
  return new Set([area.id, ...area.capabilities.map((c) => c.id)]);
}

/**
 * Why re-placing `row` from `from` to `to` is refused before any write, or
 * null when it may go ahead. `from` null is "Not in an area".
 */
export function areaMoveRefusal(row: ChangeRow | undefined, from: AreaSection | null, to: AreaSection): string | null {
  if (from && from.slug === to.slug) return `It is already in ${to.title}.`;
  if (!from) return null;
  if (!row) return "Its placement could not be read; try again once the page has refreshed.";
  const nodes = areaNodeIds(from);
  const amended = row.amends.find((a) => nodes.has(a.id));
  if (amended) return `It amends "${amended.title}" in ${from.title}, a spec edit a move cannot carry; change it from its detail panel.`;
  if (!row.touches.some((t) => nodes.has(t.id))) {
    return `It reaches ${from.title} through a proposed node, which a move cannot carry; change it from its detail panel.`;
  }
  return null;
}

export interface AreaMoveContext {
  /** The change list's rows, for a placed change's touches and amends. */
  rows: readonly ChangeRow[];
  /** The product map's areas, to find the area a placed change came from. */
  areas: readonly AreaSection[];
  /** The verb a placement reads as: "plan" in Solo, "accept" in Team. */
  verb: "plan" | "accept";
}

/** Place a dragged item on `to`: an Inbox change by its best candidate there, a placed one re-placed. */
export async function moveToArea(item: PlanDragItem, to: AreaSection, ctx: AreaMoveContext): Promise<MoveAnswer> {
  const changeId = item.kind === "inbox" ? item.changeId : item.change.id;
  const title = item.kind === "inbox" ? item.title : item.change.title;
  const from = item.kind === "placed" && item.fromArea ? ctx.areas.find((a) => a.slug === item.fromArea) ?? null : null;
  const row = ctx.rows.find((r) => r.id === changeId);

  if (item.kind === "placed") {
    const refused = areaMoveRefusal(row, from, to);
    if (refused) return { ok: false, message: `Cannot move "${title}": ${refused}` };
  }

  const candidates: readonly PlacementCandidate[] = item.kind === "inbox" && item.row
    ? rowCandidates(item.row)
    : await fetchCandidates(changeId);
  const candidate = candidateInArea(candidates, to.title);
  if (!candidate) {
    // An Inbox change picks its home in placement mode; a placed one says why it stays.
    if (item.kind === "inbox") return { choose: true, changeId };
    return { ok: false, message: `Cannot move "${title}": n-dx found nothing in ${to.title} that fits it; place it from its detail panel. ${AREA_SCAN_POINTER}` };
  }

  const placed = await placeTouches(changeId, candidate.target);
  const verb = ctx.verb === "plan" ? "plan" : "accept";
  if (!placed.ok) return { ok: false, message: `Could not ${item.kind === "inbox" ? verb : "move"} "${title}": ${placed.message}` };
  if (item.kind === "inbox") {
    return { ok: true, message: `${verb === "plan" ? "Planned" : "Accepted"} "${title}" in ${to.title} (${candidate.title}).` };
  }

  // Re-placed: take back its touches in the area it came from.
  if (from && row) {
    const nodes = areaNodeIds(from);
    for (const touched of row.touches.filter((t) => nodes.has(t.id))) {
      const taken = await unplaceTouches(changeId, touched.id);
      if (!taken.ok) {
        return { ok: false, message: `Placed "${title}" in ${to.title}, but could not take it out of ${from.title}: ${taken.message}` };
      }
    }
  }
  return { ok: true, message: `Moved "${title}" to ${to.title} (${candidate.title}).` };
}
