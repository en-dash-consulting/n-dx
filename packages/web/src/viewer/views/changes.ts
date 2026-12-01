/**
 * Changes view — open and shipped work, grouped by planned release and stage.
 *
 * Releases are a field on a change, never a container, so the grouping here
 * is a presentation of `plannedRelease` rather than a tree walk. Releases run
 * newest first, with the unscheduled group on top while it holds open work.
 * Within a release, open stages lead in lifecycle order and applied/shipped
 * changes collapse behind a count; long intents clamp to two lines. An open
 * change's row carries its assignee picker, and the assignee filter (Mine by
 * default when the current user has open work assigned) hides rows only.
 *
 * Driven entirely by its `changes` prop: `product-pages.ts` fetches it from
 * `GET /api/rex/changes`, and tests render it from a fixture.
 */

import { h, Fragment } from "preact";
import { useMemo, useState } from "preact/hooks";
import { ApplyAllBar } from "./apply-all.js";
import type { NavigateTo } from "../types.js";
import type { KnownPerson } from "../external.js";
import {
  AssigneeFilter, AssigneeFilterPending, AssigneePicker, BrandedHeader, DescribeInSidecarButton, ImpactTags, displayTitle,
  pickerChoices, saveAssignee, titleTooltip, useAssigneeFilter, useItemImpacts, usePeople,
  type AssignableRow, type ItemImpact,
} from "../components/index.js";
import {
  CHANGE_STAGE_LABELS,
  CHANGE_STAGE_ORDER,
  changeAssignees,
  groupChangesByRelease,
  isAppliedStage,
  type ChangeRow,
  type OpenChangeStage,
  type ReleaseGroup,
  type StageGroup,
} from "./product-model.js";
import { PrioritizedTag } from "./prioritized-tag.js";
import { DRAG_CHANGE, dragSourceProps, queueDropOutProps } from "./run-queue.js";

// ── Helpers ──────────────────────────────────────────────────────────

function TaskProgress({ change }: { change: ChangeRow }) {
  // The server flags a task-less change rex selects as one unit; a container is not one.
  if (change.runsAsOneTask) return h("span", { class: "ch-progress ch-progress-empty" }, "runs as one task");
  if (change.taskCount === 0) return h("span", { class: "ch-progress ch-progress-empty" }, "no tasks");
  return h("span", { class: "ch-progress" },
    `${change.completedTaskCount}/${change.taskCount} tasks`);
}

/** What the change does to the map: amendments first, then plain touches. */
function MapLinks({ change }: { change: ChangeRow }) {
  if (change.amends.length === 0 && change.touches.length === 0) {
    return h("p", { class: "ch-map-none" }, "Unplaced");
  }
  return h("ul", { class: "ch-map-links" },
    change.amends.map((node) =>
      h("li", { key: `amends-${node.id}`, class: "ch-map-link ch-amends" },
        h("span", { class: `ch-delta ch-delta-${node.delta}` }, node.delta),
        " ",
        node.title,
      ),
    ),
    change.touches.map((node) =>
      h("li", { key: `touches-${node.id}`, class: "ch-map-link ch-touches" },
        h("span", { class: "ch-delta ch-delta-touches" }, "touches"),
        " ",
        node.title,
      ),
    ),
  );
}

/** Open and held: opens the change's detail panel, where it is placed. */
function NeedsPlacement({ change, onSelect }: {
  change: ChangeRow;
  onSelect?: (id: string) => void;
}) {
  if (!onSelect) return h("span", { class: "tag ch-needs-placement" }, "Needs placement");
  return h("button", {
    type: "button",
    class: "tag ch-needs-placement ch-needs-placement-link",
    onClick: () => onSelect(change.id),
  }, "Needs placement");
}

/**
 * Intents longer than this, or with a line break, get a "more" control.
 * Whether text overflows two lines depends on layout the view cannot see
 * before paint, so the control follows the text rather than a measurement.
 */
const INTENT_CLAMP_CHARS = 160;

function intentIsLong(intent: string): boolean {
  return intent.length > INTENT_CLAMP_CHARS || intent.includes("\n");
}

/** The change's intent, clamped to two lines until expanded. */
function Intent({ intent }: { intent: string }) {
  const [expanded, setExpanded] = useState(false);
  if (!intentIsLong(intent)) return h("p", { class: "ch-intent" }, intent);
  return h(Fragment, null,
    h("p", {
      class: expanded ? "ch-intent" : "ch-intent ch-intent-clamped",
      "data-expanded": expanded ? "true" : "false",
    }, intent),
    h("div", { class: "ch-intent-more" },
      h("button", {
        type: "button",
        class: "ch-intent-toggle",
        "aria-expanded": expanded ? "true" : "false",
        onClick: () => setExpanded(!expanded),
      }, expanded ? "less" : "more"),
    ),
  );
}

/** What a row needs to assign its change: the picker's suggestions, the current user, and a save. */
interface Assigning {
  people: readonly KnownPerson[];
  me: string | null;
  onAssign: (id: string, assignee: string) => Promise<void>;
}

function Assignee({ change, assigning }: { change: ChangeRow; assigning: Assigning }) {
  // Applied work is history: its assignee shows, and is not reassigned here.
  if (isAppliedStage(change.stage)) {
    return change.assignee ? h("span", { class: "ch-assignee" }, change.assignee) : null;
  }
  return h(AssigneePicker, {
    itemId: change.id,
    assignee: change.assignee,
    people: assigning.people,
    me: assigning.me,
    onSave: (assignee: string) => assigning.onAssign(change.id, assignee),
  });
}

function Change({ change, onSelect, impact, assigning }: {
  change: ChangeRow;
  onSelect?: (id: string) => void;
  impact?: ItemImpact;
  assigning: Assigning;
}) {
  return h("li", {
    class: "ch-change",
    "data-change-id": change.id,
    "data-stage": change.stage,
    // An open change drags onto the run queue, which lines up its ready tasks.
    ...(isAppliedStage(change.stage) ? {} : dragSourceProps(DRAG_CHANGE, change.id)),
  },
    h("div", { class: "ch-change-head" },
      change.displayId ? h("span", { class: "ch-display-id" }, change.displayId) : null,
      // The short title or plain-language summary leads; the full title is the tooltip and the detail panel's heading.
      onSelect
        ? h("button", {
            type: "button",
            class: "ch-change-link",
            title: titleTooltip(change),
            onClick: () => onSelect(change.id),
          }, displayTitle(change))
        : h("span", { class: "ch-change-title", title: titleTooltip(change) }, displayTitle(change)),
      h(PrioritizedTag, { prioritized: change.prioritized }),
      change.spike ? h("span", { class: "tag ch-spike" }, "Spike") : null,
      change.awaitsPlacement ? h(NeedsPlacement, { change, onSelect }) : null,
      isAppliedStage(change.stage) ? null : h(DescribeInSidecarButton, { changeId: change.id }),
      change.priority ? h("span", { class: "tag ch-priority" }, change.priority) : null,
    ),
    change.intent ? h(Intent, { intent: change.intent }) : null,
    h(MapLinks, { change }),
    h("div", { class: "ch-change-meta" },
      h(TaskProgress, { change }),
      h(ImpactTags, { impact, full: true }),
      change.loe !== undefined ? h("span", { class: "ch-loe" }, `${change.loe}w`) : null,
      h(Assignee, { change, assigning }),
      change.shippedIn ? h("span", { class: "tag ch-shipped-in" }, `shipped in ${change.shippedIn}`) : null,
    ),
  );
}

function Stage({ stage, onSelectChange, assigning }: {
  stage: StageGroup;
  onSelectChange?: (id: string) => void;
  assigning: Assigning;
}) {
  const impacts = useItemImpacts();
  return h("div", { class: "ch-stage", "data-stage": stage.stage },
    h("h4", { class: "ch-stage-header" },
      CHANGE_STAGE_LABELS[stage.stage],
      h("span", { class: "ch-stage-count" }, `${stage.changes.length}`),
    ),
    h("ul", { class: "ch-change-list" },
      stage.changes.map((change) =>
        h(Change, { key: change.id, change, onSelect: onSelectChange, impact: impacts[change.id], assigning })),
    ),
  );
}

/** What a release group shows: open work, applied history, or both. */
type GroupMode = "open" | "applied" | "all";

/**
 * One release. Applied history is a collapsed section whose rows mount only
 * once it is expanded, so a group of 1,241 applied changes costs a button.
 */
function Release({ group, mode, onSelectChange, assigning }: {
  group: ReleaseGroup;
  mode: GroupMode;
  onSelectChange?: (id: string) => void;
  assigning: Assigning;
}) {
  const [showApplied, setShowApplied] = useState(false);
  const open = mode === "applied" ? [] : group.stages.filter((s) => !isAppliedStage(s.stage));
  const applied = mode === "open" ? [] : group.stages.filter((s) => isAppliedStage(s.stage));
  const count = mode === "open" ? group.changeCount - group.appliedCount
    : mode === "applied" ? group.appliedCount : group.changeCount;

  return h("section", {
    class: "ch-release",
    "aria-label": group.label,
    ...(group.release ? { "data-release": group.release } : { "data-release-unscheduled": "true" }),
  },
    h("h3", { class: "section-header" },
      group.label,
      h("span", { class: "ch-release-count" }, `${count}`),
    ),
    open.map((stage) => h(Stage, { key: stage.stage, stage, onSelectChange, assigning })),
    applied.length > 0
      ? h("button", {
          type: "button",
          class: "ch-applied-toggle",
          "aria-expanded": showApplied ? "true" : "false",
          onClick: () => setShowApplied(!showApplied),
        }, `${group.appliedCount} applied ${showApplied ? "▾" : "▸"}`)
      : null,
    showApplied
      ? applied.map((stage) => h(Stage, { key: stage.stage, stage, onSelectChange, assigning }))
      : null,
  );
}

// ── Filters ──────────────────────────────────────────────────────────

const FILTER_STORAGE_KEY = "ndx.changes.filter";
const UNSCHEDULED_FILTER = "unscheduled";
const RELEASE_PREFIX = "release:";
const STAGE_PREFIX = "stage:";
const OPEN_STAGES = CHANGE_STAGE_ORDER.filter((s): s is OpenChangeStage => !isAppliedStage(s));

/** The filter that shows one open stage; Plan's lifecycle strip opens the page on it. */
export function stageFilter(stage: OpenChangeStage): string {
  return `${STAGE_PREFIX}${stage}`;
}

/** The gaps Plan's Specs to tighten tile counts; each opens this page on its changes. */
export type GapKind = "no-criteria" | "task-criteria" | "blocked";

export const GAP_LABELS: Readonly<Record<GapKind, string>> = {
  "no-criteria": "No acceptance criteria",
  "task-criteria": "Tasks without criteria",
  blocked: "Waiting on a blocker",
};

const GAP_PREFIX = "gap:";
const GAP_KINDS = Object.keys(GAP_LABELS) as GapKind[];

export function gapFilter(gap: GapKind): string {
  return `${GAP_PREFIX}${gap}`;
}

function gapOfFilter(filter: string): GapKind | null {
  const name = filter.startsWith(GAP_PREFIX) ? filter.slice(GAP_PREFIX.length) : "";
  return GAP_KINDS.find((g) => g === name) ?? null;
}

/**
 * Whether an open, placed change has the gap. `criteriaGap` on a task-less change
 * is its own missing criteria; on one with tasks it is an open task's.
 */
export function hasGap(change: Pick<ChangeRow, "criteriaGap" | "openBlockers" | "taskCount">, gap: GapKind): boolean {
  if (gap === "blocked") return change.openBlockers > 0;
  return change.criteriaGap && (change.taskCount === 0) === (gap === "no-criteria");
}

function stageOfFilter(filter: string): OpenChangeStage | null {
  const name = filter.startsWith(STAGE_PREFIX) ? filter.slice(STAGE_PREFIX.length) : "";
  return OPEN_STAGES.find((s) => s === name) ?? null;
}

function filterOf(group: ReleaseGroup): string {
  return group.release ? `${RELEASE_PREFIX}${group.release}` : UNSCHEDULED_FILTER;
}

/** The filter a page opens on when nothing else is chosen. */
const DEFAULT_FILTER = "open";

/**
 * The filter the page opens on. A stage or gap filter is a one-shot hand-off
 * (Specs to tighten stores it, then opens the page): it is read once and the
 * remembered value goes back to Open, so the page is not locked to "Waiting on
 * a blocker" on every later visit. Releases, Open and Applied stay remembered.
 */
export function readStoredFilter(): string {
  try {
    const stored = localStorage.getItem(FILTER_STORAGE_KEY) ?? DEFAULT_FILTER;
    if (stageOfFilter(stored) || gapOfFilter(stored)) localStorage.setItem(FILTER_STORAGE_KEY, DEFAULT_FILTER);
    return stored;
  } catch {
    return DEFAULT_FILTER;
  }
}

/** Remember the filter the page opens on next. */
export function storeFilter(value: string): void {
  try {
    localStorage.setItem(FILTER_STORAGE_KEY, value);
  } catch {
    // Storage can be unavailable (private mode, quota); the choice then lasts the session.
  }
}

/**
 * One filter chip. Picking an inactive chip applies it; picking the active one
 * removes it (back to Open), so every filter can be cleared from its own chip.
 * Open is the default and stays pressed when picked again.
 */
function FilterChip({ value, label, count, active, onPick }: {
  value: string;
  label: string;
  count: number;
  active: boolean;
  onPick: (value: string) => void;
}) {
  const removable = active && value !== DEFAULT_FILTER;
  return h("button", {
    type: "button",
    class: active ? "ch-filter ch-filter-active" : "ch-filter",
    "data-filter": value,
    "aria-pressed": active ? "true" : "false",
    title: removable ? `Remove the ${label} filter` : undefined,
    onClick: () => onPick(removable ? DEFAULT_FILTER : value),
  }, label, h("span", { class: "ch-filter-count" }, `${count}`));
}

/** Placed open changes at one stage: what a stage filter lists. */
function atStage(changes: readonly ChangeRow[], stage: OpenChangeStage): ChangeRow[] {
  return changes.filter((c) => c.stage === stage && !c.awaitsPlacement);
}

/** Placed open changes with one gap: what a gap filter lists. */
function withGap(changes: readonly ChangeRow[], gap: GapKind): ChangeRow[] {
  return changes.filter((c) => !isAppliedStage(c.stage) && !c.awaitsPlacement && hasGap(c, gap));
}

/** The open changes the map counts on the area `slug`: its badge's `openChangeIds`. */
export function changesInArea(changes: readonly ChangeRow[], slug: string): ChangeRow[] {
  return changes.filter((c) => c.areas?.some((a) => a.slug === slug));
}

/** The area filter's chip: always active, with its own remove button beside the label. */
function AreaChip({ title, count, onRemove }: { title: string; count: number; onRemove?: () => void }) {
  return h("span", { class: "ch-filter ch-filter-active ch-filter-area", "data-filter": "area" },
    `Area: ${title}`,
    h("span", { class: "ch-filter-count" }, `${count}`),
    onRemove
      ? h("button", {
          type: "button",
          class: "ch-filter-remove",
          "aria-label": `Remove the ${title} area filter`,
          onClick: onRemove,
        }, "×")
      : null,
  );
}

// ── View ─────────────────────────────────────────────────────────────

/** The assignee filter's view of the backlog: open unless applied or shipped. */
export function assignableChanges(changes: readonly ChangeRow[]): AssignableRow[] {
  return changes.map((c) => ({ assignees: changeAssignees(c), open: !isAppliedStage(c.stage) }));
}

export function ChangesView({ changes: allChanges, onSelectChange, area = null, onClearArea, navigateTo, onAssigned }: {
  changes: ChangeRow[];
  /** Reaches Settings → Workflow from the Apply all bar. */
  navigateTo?: NavigateTo;
  /** Opens a change. Omitted, titles render as plain text. */
  onSelectChange?: (id: string) => void;
  /** An area slug (`?area=`): the page lists only that area's open changes. */
  area?: string | null;
  /** Clears the area filter; the chip's remove button and every other chip call it. */
  onClearArea?: () => void;
  /** Reads the changes again after a row's assignee is saved. */
  onAssigned?: () => void;
}) {
  const [stored, setStored] = useState(readStoredFilter);
  const peopleRead = usePeople();
  const assignable = useMemo(() => assignableChanges(allChanges), [allChanges]);
  const assigneeFilter = useAssigneeFilter(assignable, peopleRead);
  const assigning: Assigning = {
    people: useMemo(() => pickerChoices(peopleRead?.people ?? [], allChanges.map((c) => c.assignee)), [peopleRead, allChanges]),
    me: peopleRead?.me ?? null,
    onAssign: async (id, assignee) => { await saveAssignee(id, assignee); onAssigned?.(); },
  };
  // The assignee filter hides rows only: every count and group below is of what it shows.
  const changes = allChanges.filter((c) => assigneeFilter.shows(changeAssignees(c)));
  const groups = groupChangesByRelease(changes);
  const appliedTotal = groups.reduce((n, g) => n + g.appliedCount, 0);
  const openTotal = changes.length - appliedTotal;

  // A remembered release that no longer exists falls back to the default.
  const known = new Set(groupChangesByRelease(allChanges).map(filterOf));
  const inArea = area ? changesInArea(changes, area) : null;
  // The area filter outranks the remembered one; it lives in the address, not storage.
  const stage = inArea ? null : stageOfFilter(stored);
  const gap = inArea ? null : gapOfFilter(stored);
  const filter = inArea ? "area"
    : stage || gap || stored === "open" || stored === "applied" || known.has(stored) ? stored : "open";
  const pick = (value: string) => { setStored(value); storeFilter(value); if (inArea) onClearArea?.(); };
  // Removing the area shows every open change, never whatever filter was remembered before it.
  const removeArea = onClearArea ? () => pick("open") : undefined;
  // Named from the rows; an area with nothing open (or an unknown slug) shows its slug.
  const areaTitle = area ? inArea?.[0]?.areas?.find((a) => a.slug === area)?.title ?? area : null;

  // A stage counts placed changes only: one rex holds for placement is the Inbox's.
  const staged = inArea ? inArea
    : stage ? atStage(changes, stage)
    : gap ? withGap(changes, gap)
    : null;
  const mode: GroupMode = inArea || stage || gap || filter === "open" ? "open" : filter === "applied" ? "applied" : "all";
  const shown = (staged ? groupChangesByRelease(staged) : groups).filter((g) =>
    mode === "open" ? g.appliedCount < g.changeCount
    : mode === "applied" ? g.appliedCount > 0
    : filterOf(g) === filter);

  // A queued task dragged out of the run queue onto this list comes off the queue.
  // A tile action: in Plan's Assign and schedule tile the list is worked in
  // place (filters picked and cleared, rows dragged to the queue) without
  // opening the tile first, so the preview's click shield lets it through.
  return h("div", { class: "ch-container", "data-tile-action": "", ...queueDropOutProps() },
    h("div", { class: "view-header" },
      h(BrandedHeader, { product: "rex", title: "Rex", class: "branded-header-rex" }),
      h("h2", { class: "view-title" }, "Changes"),
    ),
    h("p", { class: "section-sub" },
      "Work grouped by planned release and stage. A release is a field on a change, not a container."),

    // Done and waiting to apply: one step for all of them, and the way to make it automatic.
    // Held in the Inbox, a change is placed before it applies: Apply all leaves it out.
    // Apply all applies every waiting change, whoever it is assigned to.
    h(ApplyAllBar, { waiting: allChanges.filter((c) => c.stage === "awaiting-apply" && !c.awaitsPlacement).length, navigateTo }),

    allChanges.length === 0
      ? h("div", { class: "empty-state", role: "status" },
          "No changes yet. Captured work appears here, grouped by the release it is planned for.")
      // Held until the people list is read: the default (Mine or All) depends on it.
      : assigneeFilter.pending
        ? h(AssigneeFilterPending, null)
      : h(Fragment, null,
          h("div", { class: "ch-filters", role: "group", "aria-label": "Filter changes" },
            h(AssigneeFilter, { state: assigneeFilter }),
            h(FilterChip, { value: "open", label: "Open", count: openTotal, active: filter === "open", onPick: pick }),
            h(FilterChip, { value: "applied", label: "Applied", count: appliedTotal, active: filter === "applied", onPick: pick }),
            inArea && areaTitle ? h(AreaChip, { title: areaTitle, count: inArea.length, onRemove: removeArea }) : null,
            groups.map((g) => h(FilterChip, {
              key: filterOf(g), value: filterOf(g), label: g.label, count: g.changeCount,
              active: filter === filterOf(g), onPick: pick,
            })),
          ),
          // Every stage and gap is a chip of its own, not only the one a link
          // opened the page on: each can be chosen here and removed again.
          h("div", { class: "ch-filters ch-filters-secondary", role: "group", "aria-label": "Filter by stage or gap" },
            OPEN_STAGES.map((s) => h(FilterChip, {
              key: stageFilter(s), value: stageFilter(s), label: CHANGE_STAGE_LABELS[s],
              count: atStage(changes, s).length, active: filter === stageFilter(s), onPick: pick,
            })),
            GAP_KINDS.map((g) => h(FilterChip, {
              key: gapFilter(g), value: gapFilter(g), label: GAP_LABELS[g],
              count: withGap(changes, g).length, active: filter === gapFilter(g), onPick: pick,
            })),
            filter !== DEFAULT_FILTER
              ? h("button", { type: "button", class: "ch-filter-clear", onClick: () => pick(DEFAULT_FILTER) }, "Clear filter")
              : null,
          ),
          shown.length === 0
            ? h("div", { class: "empty-state", role: "status" }, "Nothing matches this filter.")
            : shown.map((group) =>
                h(Release, { key: `${filter}:${filterOf(group)}`, group, mode, onSelectChange, assigning })),
        ),
  );
}
