/**
 * Dragging on Plan: an Inbox change onto a product area to place it, or a
 * placed change onto another area or a stage of How work moves
 * (`plan-moves.ts` holds what each drop does and refuses).
 *
 * A placement records a `touches` through the same route placement mode uses
 * (`POST /api/rex/changes/:id/place`), rex's `place_change` rule; an `amends`
 * needs the statement or criteria it changes, which only the placement form
 * can collect. The server announces `rex:prd-changed`, so the Inbox and the
 * area boxes read again on their own.
 *
 * A drag carries the change id in the event (`PLAN_DRAG_TYPE`) and the item
 * itself in a module-level note, which the drop reads; `plan-drag` window
 * events tell the page a drag is under way (the side panel steps aside, drop
 * zones show) and of which kind.
 *
 * @module viewer/views/plan-placement
 */

import type { InboxRow } from "./inbox-read.js";
import type { GlanceChange, PlacementCandidate } from "./product-model.js";

/** The data type a dragged Plan item carries: the change id. */
export const PLAN_DRAG_TYPE = "application/x-ndx-change";

/** The window event a drag start and end dispatch; `detail.active` says which, `detail.kind` what is dragged. */
export const PLAN_DRAG_EVENT = "ndx:plan-drag";

/**
 * What is being dragged. An Inbox change (from the side panel, whose row has
 * read its shortlist, or from Plan's own Inbox section, which has not), or a
 * placed change from the area box it was picked up in (`fromArea`; null for
 * "Not in an area").
 */
export type PlanDragItem =
  | { kind: "inbox"; changeId: string; title: string; row?: InboxRow }
  | { kind: "placed"; change: GlanceChange; fromArea: string | null };

export type PlanDragKind = PlanDragItem["kind"];

export type PlaceAnswer = { ok: true } | { ok: false; message: string };

async function answerOf(res: Response): Promise<PlaceAnswer> {
  if (res.ok) return { ok: true };
  const body = await res.json().catch(() => null) as { error?: unknown } | null;
  return { ok: false, message: typeof body?.error === "string" ? body.error : `HTTP ${res.status}` };
}

async function post(url: string, body: unknown): Promise<PlaceAnswer> {
  try {
    return await answerOf(await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }));
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

/** Record a `touches` placement of `changeId` on `target`. */
export function placeTouches(changeId: string, target: string): Promise<PlaceAnswer> {
  return post(`/api/rex/changes/${encodeURIComponent(changeId)}/place`, { target, relation: "touches" });
}

/** Take back `changeId`'s `touches` of `target`. */
export function unplaceTouches(changeId: string, target: string): Promise<PlaceAnswer> {
  return post(`/api/rex/changes/${encodeURIComponent(changeId)}/unplace`, { target });
}

/** The shortlist a row has read, best first; empty while it loads or when it failed. */
export function rowCandidates(row: InboxRow): readonly PlacementCandidate[] {
  return row.shortlist && "placement" in row.shortlist ? row.shortlist.placement.shortlist : [];
}

/** Read a change's shortlist from the server; empty when it cannot be read. */
export async function fetchCandidates(changeId: string): Promise<readonly PlacementCandidate[]> {
  try {
    const res = await fetch(`/api/rex/changes/${encodeURIComponent(changeId)}/placement`);
    if (!res.ok) return [];
    const body = await res.json() as { shortlist?: unknown };
    return Array.isArray(body.shortlist) ? body.shortlist as PlacementCandidate[] : [];
  } catch {
    return [];
  }
}

/** The best candidate that sits in the named area, or null when the shortlist has none there. */
export function candidateInArea(candidates: readonly PlacementCandidate[], areaTitle: string): PlacementCandidate | null {
  return candidates.find((c) => c.area === areaTitle) ?? null;
}

/** The item being dragged, while a drag is in flight. */
let dragged: PlanDragItem | null = null;

export function draggedItem(): PlanDragItem | null {
  return dragged;
}

/** The Inbox row being dragged from the side panel, while one is. */
export function draggedRow(): InboxRow | null {
  return dragged?.kind === "inbox" ? dragged.row ?? null : null;
}

function announce(kind: PlanDragKind | null): void {
  window.dispatchEvent(new CustomEvent(PLAN_DRAG_EVENT, { detail: { active: kind !== null, kind } }));
}

/** A drag starts: note the item, carry its id, and tell the page. */
export function startPlanItemDrag(item: PlanDragItem, e: DragEvent): void {
  dragged = item;
  const id = item.kind === "inbox" ? item.changeId : item.change.id;
  const title = item.kind === "inbox" ? item.title : item.change.title;
  try {
    e.dataTransfer?.setData(PLAN_DRAG_TYPE, id);
    e.dataTransfer?.setData("text/plain", title);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  } catch { /* a synthetic event without a data transfer still drags by the note */ }
  announce(item.kind);
}

/** A side-panel Inbox row's drag starts. */
export function startPlanDrag(row: InboxRow, e: DragEvent): void {
  startPlanItemDrag({ kind: "inbox", changeId: row.change.id, title: row.change.title, row }, e);
}

/** The drag ends, dropped or not. */
export function endPlanDrag(): void {
  dragged = null;
  announce(null);
}

/** Whether a drag event carries a Plan item (its data types are readable before the drop). */
export function carriesPlanItem(e: DragEvent): boolean {
  const types = e.dataTransfer?.types;
  return dragged !== null || (!!types && Array.from(types).includes(PLAN_DRAG_TYPE));
}
