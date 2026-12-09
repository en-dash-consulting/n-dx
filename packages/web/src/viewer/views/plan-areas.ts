/**
 * Plan's product areas: accepted work grouped by the part of the product it
 * changes. One box per area from the product map, listing the open changes
 * that move it (`AreaSection.openChangeIds`) with their stage, priority and
 * assignee from Plan's change summary, in `compareChangeOrder`'s order. A
 * change no area counts is listed under "Not in an area", so nothing open
 * drops out of sight.
 *
 * Above the boxes, For me / Everyone narrows what they list, and so does the
 * stage How work moves focuses (`plan-flow.ts`, `plan-view-state.ts`). Focused
 * on the Inbox, the Inbox's changes lead the page in a section of their own
 * above the areas, which keep listing their work so a change dropped on one
 * shows up there. A tag filter spotlights the areas holding a tagged change
 * and moves the rest to the end, dimmed.
 *
 * Boxes in a row are one height; a box opens its area on a click anywhere
 * outside its change titles, or Enter, and its summary shows three lines at
 * most, the third fading when there is more. A box lists its top three
 * changes and an Expand toggle for the rest.
 *
 * Moving work (`plan-moves.ts`): an Inbox change, from the section or the side
 * panel, dropped on an area is placed there; a placed change dragged from a
 * box goes onto another area or a stage of How work moves. Every row has a
 * "Move to…" menu that does the same from the keyboard.
 *
 * The toolbar ends with the area control (`plan-area-scan.ts`): scan the code
 * for areas, or add one by hand. With no areas the empty state points at it.
 *
 * @module viewer/views/plan-areas
 */

import { h } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { NavigateTo } from "../types.js";
import { AREA_SCAN_LABEL, NEW_AREA_LABEL, displayTitle, isMine, personLabel, titleTooltip, usePeople } from "../components/index.js";
import { useProductRead } from "../hooks/index.js";
import { placementTab } from "../route-state.js";
import { useChangesSummary } from "./changes-summary-context.js";
import { isAppliedUnplaced } from "./inbox-read.js";
import { isMyChange } from "./plan-glance.js";
import { FLOW_STAGES, ScopeToggle, usePlanDragKind } from "./plan-controls.js";
import { moveToArea, moveToStage, type MoveAnswer } from "./plan-moves.js";
import { AreaScanControls } from "./plan-area-scan.js";
import { setPlanView, usePlanView, type PlanStage, type PlanViewState } from "./plan-view-state.js";
import {
  carriesPlanItem, draggedItem, endPlanDrag, startPlanItemDrag, type PlanDragItem,
} from "./plan-placement.js";
import { useOverflowing } from "./stage-tiles.js";
import {
  CHANGE_STAGE_LABELS, changeAssignees, orderChanges,
  type AreaSection, type ChangeRow, type GlanceChange, type OpenChangeStage, type ProductMap,
} from "./product-model.js";

/** How many changes a box lists before its Expand toggle. */
export const AREA_TOP = 3;

export interface AreaBox {
  /** The area's slug; null for the box of changes no area counts. */
  slug: string | null;
  title: string;
  summary?: string;
  changes: GlanceChange[];
  inProgress: number;
  planned: number;
  /** Under a tag filter: whether a change in the box carries the tag. Absent with no tag filter. */
  tagMatch?: boolean;
}

/**
 * The boxes, in the product map's order, then the changes no area counts.
 * `pending` are changes this page just placed, shown in their area until the
 * map's next read lists them.
 */
export function areaBoxes(map: ProductMap, open: readonly GlanceChange[], pending: ReadonlyMap<string, { slug: string; change: GlanceChange }> = new Map()): AreaBox[] {
  const byId = new Map(open.map((c) => [c.id, c]));
  const counted = new Set<string>();
  const box = (slug: string | null, title: string, changes: GlanceChange[], summary?: string): AreaBox => {
    const inProgress = changes.filter((c) => c.stage === "in-progress" || c.stage === "awaiting-apply").length;
    return { slug, title, ...(summary ? { summary } : {}), changes: orderChanges(changes), inProgress, planned: changes.length - inProgress };
  };
  const boxes = map.areas.map((area) => {
    const changes = area.openChangeIds.flatMap((id) => byId.get(id) ?? []);
    for (const [id, p] of pending) {
      if (p.slug === area.slug && !changes.some((c) => c.id === id)) changes.push(p.change);
    }
    for (const c of changes) counted.add(c.id);
    return box(area.slug, area.title, changes, area.summary);
  });
  const rest = open.filter((c) => !counted.has(c.id));
  return rest.length > 0 ? [...boxes, box(null, "Not in an area", rest, "Open changes placed on a top-level constraint, or on nothing yet.")] : boxes;
}

/**
 * Under a tag filter, the areas holding a change with the tag first, marked
 * `tagMatch`, then the rest in their own order, marked not matching. With no
 * tag the boxes come back as they were.
 */
export function focusByTag(boxes: readonly AreaBox[], tag: string | null): AreaBox[] {
  if (!tag) return [...boxes];
  const marked = boxes.map((b) => ({ ...b, tagMatch: b.changes.some((c) => c.tags?.includes(tag) ?? false) }));
  return [...marked.filter((b) => b.tagMatch), ...marked.filter((b) => !b.tagMatch)];
}

/** Every tag on the given changes, sorted. */
export function tagsOf(changes: readonly GlanceChange[]): string[] {
  return [...new Set(changes.flatMap((c) => c.tags ?? []))].sort((a, b) => a.localeCompare(b));
}

/** The open changes the view lets through: yours under For me, and only the focused stage (none for the Inbox). */
export function filterForView(open: readonly GlanceChange[], view: Pick<PlanViewState, "scope" | "stage" | "mode">, me: string | null): GlanceChange[] {
  if (view.stage === "inbox") return [];
  return open.filter((c) =>
    (view.mode === "solo" || view.scope !== "me" || isMyChange(c, me))
    && (view.stage === null || c.stage === view.stage));
}

/** How many of `open` sit in each stage, for How work moves. */
export function stageCounts(open: readonly GlanceChange[]): Record<OpenChangeStage, number> {
  const counts: Record<OpenChangeStage, number> = { proposed: 0, ready: 0, "in-progress": 0, "awaiting-apply": 0 };
  for (const c of open) counts[c.stage]++;
  return counts;
}

/** Open Inbox changes the view lets through: yours under For me (Team), all of them otherwise. */
export function inboxInScope(
  changes: readonly ChangeRow[],
  view: Pick<PlanViewState, "scope" | "mode">,
  me: string | null,
): ChangeRow[] {
  return changes.filter((c) =>
    c.inbox && !isAppliedUnplaced(c)
    && (view.mode === "solo" || view.scope !== "me" || changeAssignees(c).some((a) => isMine(a, me))));
}

/** A just-placed Inbox change as a box lists it, until the summary's next read has it. */
export function glanceOf(row: ChangeRow): GlanceChange {
  return {
    id: row.id,
    ...(row.displayId ? { displayId: row.displayId } : {}),
    title: row.title,
    ...(row.shortTitle ? { shortTitle: row.shortTitle } : {}),
    ...(row.summary ? { summary: row.summary } : {}),
    stage: "proposed",
    ...(row.priority ? { priority: row.priority } : {}),
    ...(row.prioritized ? { prioritized: true } : {}),
    ...(row.assignee ? { assignee: row.assignee } : {}),
    ...(row.taskAssignees ? { taskAssignees: row.taskAssignees } : {}),
    taskCount: row.taskCount,
    completedTaskCount: row.completedTaskCount,
    criteriaGap: row.criteriaGap,
    openBlockers: row.openBlockers,
  };
}

// ── Move to… (the keyboard twin of every drag) ───────────────────────

export interface MoveOption {
  key: string;
  label: string;
  /** The heading the option is grouped under. */
  group: "Stage" | "Product area";
}

/** A row's "Move to…" button and its menu: arrow keys walk it, Escape closes it. */
function MoveMenu({ label, options, onPick }: { label: string; options: readonly MoveOption[]; onPick: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [open]);
  if (options.length === 0) return null;
  const close = () => { setOpen(false); button.current?.focus(); };
  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const groups = (["Stage", "Product area"] as const).filter((g) => options.some((o) => o.group === g));
  return h("span", { class: "plan-move", onClick: (e: MouseEvent) => e.stopPropagation() },
    h("button", {
      type: "button",
      ref: button,
      class: "plan-move-open",
      "aria-haspopup": "menu",
      "aria-expanded": open ? "true" : "false",
      "aria-label": label,
      onClick: () => setOpen(!open),
      onKeyDown: (e: KeyboardEvent) => e.stopPropagation(),
    }, "Move to…"),
    open
      ? h("div", { class: "plan-move-menu", role: "menu", ref: menu, onKeyDown },
          groups.map((g) => h("div", { key: g, class: "plan-move-group", role: "group", "aria-label": g },
            h("span", { class: "plan-move-group-label", "aria-hidden": "true" }, g),
            options.filter((o) => o.group === g).map((o) =>
              h("button", {
                key: o.key,
                type: "button",
                role: "menuitem",
                class: "plan-move-item",
                "data-move": o.key,
                onClick: () => { setOpen(false); onPick(o.key); },
              }, o.label)))))
      : null,
  );
}

/** The stage options a placed change's menu offers: every stage but its own and the Inbox. */
function stageOptions(stage: OpenChangeStage): MoveOption[] {
  return FLOW_STAGES.filter((s) => s.stage !== "inbox" && s.stage !== stage)
    .map((s) => ({ key: `stage:${s.stage}`, label: s.label, group: "Stage" as const }));
}

/** The area options: every area of the map but the one the row sits in. */
function areaOptions(areas: readonly AreaSection[], except: string | null): MoveOption[] {
  return areas.filter((a) => a.slug !== except).map((a) => ({ key: `area:${a.slug}`, label: a.title, group: "Product area" as const }));
}

// ── Rows and boxes ───────────────────────────────────────────────────

function ChangeRowView({ change, onOpen, solo, tag, fromArea, options, onMove }: {
  change: GlanceChange;
  onOpen: () => void;
  solo: boolean;
  tag: string | null;
  fromArea: string | null;
  options: readonly MoveOption[];
  onMove: (item: PlanDragItem, key: string) => void;
}) {
  const who = solo ? undefined : change.assignee ?? change.taskAssignees?.[0];
  const item: PlanDragItem = { kind: "placed", change, fromArea };
  const tagged = tag !== null && (change.tags?.includes(tag) ?? false);
  return h("li", {
    class: tagged ? "plan-area-change plan-area-change--tag" : "plan-area-change",
    "data-change": change.id,
    draggable: true,
    onDragStart: (e: DragEvent) => { e.stopPropagation(); startPlanItemDrag(item, e); },
    onDragEnd: () => endPlanDrag(),
  },
    h("div", { class: "plan-area-change-top" },
      h("button", {
        type: "button",
        class: "plan-area-change-title",
        title: titleTooltip(change),
        onClick: (e: MouseEvent) => { e.stopPropagation(); onOpen(); },
        onKeyDown: (e: KeyboardEvent) => e.stopPropagation(),
      }, displayTitle(change)),
      who ? h("span", { class: "plan-area-who", title: who }, personLabel(who)) : null,
    ),
    h("div", { class: "plan-area-change-meta" },
      change.displayId ? h("span", { class: "plan-glance-id" }, change.displayId) : null,
      change.priority ? h("span", { class: `prd-priority-badge prd-priority-${change.priority}` }, change.priority) : null,
      h("span", { class: `plan-glance-stage plan-glance-stage--${change.stage}` }, CHANGE_STAGE_LABELS[change.stage]),
      h(MoveMenu, { label: `Move ${displayTitle(change)} to…`, options, onPick: (key) => onMove(item, key) }),
    ),
  );
}

/** Three lines of the summary at most; the third fades when there is more, and the whole text is the tooltip. */
function AreaSummary({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const clamped = useOverflowing(ref);
  return h("span", { ref, class: clamped ? "plan-area-summary plan-area-summary--clamped" : "plan-area-summary", title: text }, text);
}

interface AreaBoxProps {
  box: AreaBox;
  solo: boolean;
  tag: string | null;
  /** A Plan item is being dragged: the box shows its drop zone. */
  dragging: boolean;
  areas: readonly AreaSection[];
  onOpenArea: (slug: string) => void;
  onOpenChange: (id: string) => void;
  onDrop: (slug: string) => void;
  onMove: (item: PlanDragItem, key: string) => void;
}

function AreaBoxView({ box, solo, tag, dragging, areas, onOpenArea, onOpenChange, onDrop, onMove }: AreaBoxProps) {
  const [over, setOver] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const slug = box.slug;
  const open = slug ? () => onOpenArea(slug) : undefined;
  const classes = [
    "plan-area",
    slug ? "plan-area--link" : "plan-area--none",
    over ? "plan-area--over" : "",
    box.tagMatch === true ? "plan-area--tag" : box.tagMatch === false ? "plan-area--dim" : "",
  ].filter(Boolean).join(" ");
  const hidden = Math.max(0, box.changes.length - AREA_TOP);
  const listed = expanded ? box.changes : box.changes.slice(0, AREA_TOP);
  const listId = `plan-area-changes-${slug ?? "none"}`;
  return h("section", {
    class: classes,
    "data-area": slug ?? "",
    ...(box.tagMatch !== undefined ? { "data-tag-match": String(box.tagMatch) } : {}),
    "aria-label": slug ? `${box.title}: open the area` : box.title,
    ...(open
      ? {
          tabIndex: 0,
          onClick: open,
          onKeyDown: (e: KeyboardEvent) => {
            if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
            e.preventDefault();
            open();
          },
          onDragOver: (e: DragEvent) => {
            if (!carriesPlanItem(e)) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
            if (!over) setOver(true);
          },
          onDragLeave: (e: DragEvent) => {
            if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setOver(false);
          },
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            setOver(false);
            onDrop(slug!);
          },
        }
      : {}),
  },
    h("div", { class: "plan-area-head" },
      h("span", { class: "plan-area-kicker" }, slug ? "Product area" : "Unplaced"),
      h("h3", { class: "plan-area-title" }, box.title),
      box.summary ? h(AreaSummary, { text: box.summary }) : null,
      h("span", { class: "plan-area-count" }, `${box.inProgress} in progress · ${box.planned} planned`),
    ),
    box.changes.length > 0
      ? h("ul", { class: "plan-area-changes", id: listId },
          listed.map((c) => h(ChangeRowView, {
            key: c.id,
            change: c,
            solo,
            tag,
            fromArea: slug,
            options: [...stageOptions(c.stage), ...areaOptions(areas, slug)],
            onOpen: () => onOpenChange(c.id),
            onMove,
          })))
      : h("p", { class: "plan-area-empty" }, "Nothing here for this view."),
    hidden > 0
      ? h("button", {
          type: "button",
          class: "plan-area-expand",
          "aria-expanded": expanded ? "true" : "false",
          "aria-controls": listId,
          onClick: (e: MouseEvent) => { e.stopPropagation(); setExpanded(!expanded); },
          onKeyDown: (e: KeyboardEvent) => e.stopPropagation(),
        }, expanded ? "Collapse" : `Expand: ${hidden} more`)
      : null,
    slug && dragging
      ? h("div", { class: over ? "plan-area-drop plan-area-drop--over" : "plan-area-drop", "aria-hidden": "true" },
          solo ? "Drop here to plan it in this area" : "Drop here to accept it into this area")
      : null,
  );
}

/** Focused on the Inbox: its changes, above the areas, each draggable onto one. */
function InboxSection({ rows, areas, solo, onOpenChange, onMove }: {
  rows: readonly ChangeRow[];
  areas: readonly AreaSection[];
  solo: boolean;
  onOpenChange: (id: string) => void;
  onMove: (item: PlanDragItem, key: string) => void;
}) {
  return h("section", { class: "plan-inbox-top", "aria-labelledby": "plan-inbox-top-title" },
    h("div", { class: "plan-inbox-top-head" },
      h("h3", { class: "plan-inbox-top-title", id: "plan-inbox-top-title" }, solo ? "Your inbox" : "Inbox"),
      h("span", { class: "plan-inbox-top-hint" }, "Drag a change onto a product area below, or use Move to…, to place it."),
    ),
    rows.length === 0
      ? h("p", { class: "plan-areas-empty" }, "Nothing waits in the Inbox for this view.")
      : h("ul", { class: "plan-inbox-top-list" },
          orderChanges(rows).map((row) => {
            const item: PlanDragItem = { kind: "inbox", changeId: row.id, title: row.title };
            return h("li", {
              key: row.id,
              class: "plan-inbox-top-row",
              "data-change": row.id,
              draggable: true,
              onDragStart: (e: DragEvent) => startPlanItemDrag(item, e),
              onDragEnd: () => endPlanDrag(),
            },
              h("button", { type: "button", class: "plan-area-change-title", title: titleTooltip(row), onClick: () => onOpenChange(row.id) }, displayTitle(row)),
              row.displayId ? h("span", { class: "plan-glance-id" }, row.displayId) : null,
              row.priority ? h("span", { class: `prd-priority-badge prd-priority-${row.priority}` }, row.priority) : null,
              h(MoveMenu, { label: `Place ${displayTitle(row)} in…`, options: areaOptions(areas, null), onPick: (key) => onMove(item, key) }),
            );
          })),
  );
}

/** The tag filter: a select of every tag on the open changes, "All tags" clearing it. */
function TagFilter({ tags, tag }: { tags: readonly string[]; tag: string | null }) {
  if (tags.length === 0 && tag === null) return null;
  return h("label", { class: "plan-tag-filter" },
    h("span", { class: "plan-tag-filter-label" }, "Tag"),
    h("select", {
      class: "plan-tag-filter-select",
      value: tag ?? "",
      onChange: (e: Event) => setPlanView({ tag: (e.currentTarget as HTMLSelectElement).value || null }),
    },
      h("option", { value: "" }, "All tags"),
      tags.map((t) => h("option", { key: t, value: t }, t))),
  );
}

export function PlanAreas({ navigateTo }: { navigateTo: NavigateTo }) {
  const summary = useChangesSummary();
  const product = useProductRead("/api/rex/product", (body) => body.map as ProductMap);
  const changes = useProductRead("/api/rex/changes", (body) => body.changes as ChangeRow[]);
  const view = usePlanView();
  const people = usePeople();
  const dragging = usePlanDragKind() !== null;
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  // Changes this page placed from the Inbox, kept in their area until the reads catch up.
  const [pending, setPending] = useState<ReadonlyMap<string, { slug: string; change: GlanceChange }>>(new Map());
  if (summary.state === "loading" || product.state === "loading") return h("p", { class: "plan-areas-empty", role: "status" }, "Loading…");
  if (summary.state === "error") return h("p", { class: "plan-areas-empty" }, `Could not read the open changes: ${summary.message}`);
  if (product.state === "error") return h("p", { class: "plan-areas-empty" }, `Could not read the product map: ${product.message}`);
  // A v1 tree has no product map; the tile is v2-only, so this is a race with a migration.
  if (summary.state === "v1" || product.state === "v1") return h("p", { class: "plan-areas-empty" }, "Product areas need a v2 PRD.");

  const me = people?.me ?? null;
  const solo = view.mode === "solo";
  const map = product.data;
  const rows = changes.state === "ready" ? changes.data : [];
  const scoped = filterForView(summary.data.open, { ...view, stage: null }, me);
  const inboxFocus = view.stage === "inbox";
  // Focused on the Inbox the areas keep their work, so a change placed from the section lands among it.
  const shown = inboxFocus ? scoped : filterForView(scoped, view, me);
  // A pending change the summary now lists is no longer pending.
  const stillPending = new Map([...pending].filter(([id]) => !summary.data.open.some((c) => c.id === id)));
  const boxes = focusByTag(areaBoxes(map, shown, stillPending), view.tag);
  const inboxRows = inboxFocus
    ? inboxInScope(rows, view, me).filter((r) => !pending.has(r.id))
    : [];

  const report = (answer: MoveAnswer) => {
    if ("choose" in answer) {
      // Nothing on its shortlist sits there: pick a home in placement mode instead.
      navigateTo("product", { tab: placementTab(answer.changeId) });
      return;
    }
    setNote({ text: answer.message, error: !answer.ok });
  };

  const toArea = async (item: PlanDragItem, slug: string) => {
    const area = map.areas.find((a) => a.slug === slug);
    if (!area) return;
    const answer = await moveToArea(item, area, { rows, areas: map.areas, verb: solo ? "plan" : "accept" });
    if ("ok" in answer && answer.ok && item.kind === "inbox") {
      const row = rows.find((r) => r.id === item.changeId);
      if (row) setPending((p) => new Map(p).set(row.id, { slug, change: glanceOf(row) }));
    }
    report(answer);
  };

  const move = (item: PlanDragItem, key: string) => {
    const [kind, value] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
    if (kind === "area") void toArea(item, value);
    else void moveToStage(item, value as PlanStage).then(report);
  };

  const dropOn = (slug: string) => {
    const item = draggedItem();
    endPlanDrag();
    if (item) void toArea(item, slug);
  };

  return h("div", { class: "plan-areas" },
    h("div", { class: "plan-areas-toolbar" },
      h(ScopeToggle, null),
      h(TagFilter, { tags: tagsOf(scoped), tag: view.tag }),
      h("span", { class: "plan-areas-hint" }, "Drag an Inbox item onto an area to plan it."),
      h(AreaScanControls, null),
    ),
    h("p", { class: "plan-areas-intro" }, "Accepted work, grouped by the part of the product it changes. Each box shows what is planned and in progress in that area."),
    note ? h("p", { class: note.error ? "plan-areas-note plan-areas-note--error" : "plan-areas-note", role: note.error ? "alert" : "status" }, note.text) : null,
    inboxFocus
      ? changes.state === "error"
        ? h("p", { class: "plan-areas-note plan-areas-note--error", role: "alert" }, `Could not read the Inbox: ${changes.message}`)
        : h(InboxSection, { rows: inboxRows, areas: map.areas, solo, onOpenChange: (id) => navigateTo("prd", { taskId: id }), onMove: move })
      : null,
    view.scope === "me" && !solo && scoped.length === 0 && summary.data.open.length > 0
      ? h("p", { class: "plan-areas-empty" }, me ? "Nothing open is assigned to you." : "n-dx could not tell who you are; set your git user to see your work.")
      : null,
    boxes.length === 0
      ? h("p", { class: "plan-areas-empty" }, `The product map has no areas yet, so Inbox items have nowhere to go. Press ${AREA_SCAN_LABEL} above to suggest areas from the code, or open its menu and choose ${NEW_AREA_LABEL} to add one by hand.`)
      : h("div", { class: "plan-areas-grid" },
          boxes.map((b) => h(AreaBoxView, {
            key: b.slug ?? "none",
            box: b,
            solo,
            tag: view.tag,
            dragging,
            areas: map.areas,
            onOpenArea: (slug) => navigateTo("product", { tab: `area/${encodeURIComponent(slug)}` }),
            onOpenChange: (id) => navigateTo("prd", { taskId: id }),
            onDrop: dropOn,
            onMove: move,
          })),
        ),
  );
}
