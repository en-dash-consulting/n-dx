/**
 * The Inbox's own page, for clearing a backlog: the queue on the left in the
 * Plan section's order (IB7), and the selected change's "Where it goes"
 * section inline on the right. Place & next is the default action; "Place on
 * the map ↗" in the section opens placement mode on the area view (WF1).
 *
 * Keyboard, inactive while typing in a field: J/K move, 1–5 pick a
 * candidate, T/A set touches/amends, Enter places and moves on, S skips
 * (the change stays in the Inbox), N says nothing fits, / searches. Each
 * shortcut presses the control the section renders, so a key does exactly
 * what its button does.
 *
 * The assignee filter narrows the queue (Mine by default when the current user
 * has a change here); the selected change's head carries its assignee picker.
 *
 * Reached from the Plan tile's header, a row's Place (opening on that
 * change) and the bottom-bar Inbox pill. "Place best guesses" above the queue
 * places many at once; the Plan tile's button opens it here.
 *
 * @module viewer/views/inbox-triage
 */

import { h } from "preact";
import { useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  AssigneeFilter, AssigneeFilterPending, AssigneePicker, PlaceWithSidecarContext, StrengthChip,
  pickerChoices, saveAssignee, useAssigneeFilter, usePeople, useProjectStatus,
} from "../components/index.js";
import { ChangePlacementSection, takeTitleFocus } from "../components/prd-tree/change-placement.js";
import type { NavigateTo } from "../types.js";
import { placementTab } from "../route-state.js";
import { AppliedHistory, PlaceBestGuesses, assignableInboxRows, takeInboxSelection } from "./inbox.js";
import { bestGuess, useInbox, type InboxRow } from "./inbox-read.js";
import { Pending, StaleNotice } from "./product-notices.js";
import { changeAssignees, shortChangeId } from "./product-model.js";
import { PrioritizedTag } from "./prioritized-tag.js";
import { displayTitle, titleTooltip } from "../components/index.js";

// ── Shortcuts ────────────────────────────────────────────────────────

/** Input types a person does not type into: shortcuts stay live on them. */
const NON_TEXT_INPUTS = new Set(["radio", "checkbox", "button", "submit", "reset", "range", "color", "file", "image"]);

/** True when `target` takes typed text, so a letter belongs to it. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(target.type);
  return false;
}

export type Shortcut =
  | { kind: "move"; delta: 1 | -1 }
  | { kind: "pick"; n: number }
  | { kind: "relation"; relation: "touches" | "amends" }
  | { kind: "place" }
  | { kind: "skip" }
  | { kind: "nothing-fits" }
  | { kind: "search" };

/** The shortcut a key press means, or null when it is not one or not ours. */
export function shortcutFor(e: Pick<KeyboardEvent, "key" | "target" | "ctrlKey" | "metaKey" | "altKey">): Shortcut | null {
  if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return null;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (key === "Enter") {
    // A focused button or link answers Enter itself.
    const el = e.target instanceof Element ? e.target : null;
    return el?.closest("button, a, summary") ? null : { kind: "place" };
  }
  // The queue is a listbox, so its arrows move too; elsewhere they stay native (radio groups).
  if ((key === "ArrowDown" || key === "ArrowUp") && e.target instanceof Element && e.target.getAttribute("role") === "listbox") {
    return { kind: "move", delta: key === "ArrowDown" ? 1 : -1 };
  }
  if (key >= "1" && key <= "5") return { kind: "pick", n: Number(key) };
  switch (key) {
    case "j": return { kind: "move", delta: 1 };
    case "k": return { kind: "move", delta: -1 };
    case "t": return { kind: "relation", relation: "touches" };
    case "a": return { kind: "relation", relation: "amends" };
    case "s": return { kind: "skip" };
    case "n": return { kind: "nothing-fits" };
    case "/": return { kind: "search" };
    default: return null;
  }
}

/** Shown on the page, in the order the keys are listed in the brief. */
const KEY_HELP: ReadonlyArray<[keys: string[], label: string]> = [
  [["J", "K"], "move"],
  [["1", "5"], "pick"],
  [["T", "A"], "touches / amends"],
  [["↵"], "place & next"],
  [["S"], "skip"],
  [["N"], "nothing fits"],
  [["/"], "search"],
];

function KeyHelp() {
  return h("ul", { class: "inbox-keys", "aria-label": "Keyboard shortcuts" },
    KEY_HELP.map(([keys, label]) =>
      h("li", { key: label },
        keys.map((k, i) => [i ? (label === "pick" ? "–" : "/") : null, h("kbd", { key: k }, k)]),
        ` ${label}`,
      ),
    ),
  );
}

/** Click the first of `selectors` the section renders, when it is enabled. */
function press(scope: HTMLElement, selectors: readonly string[]): void {
  for (const sel of selectors) {
    const el = scope.querySelector<HTMLButtonElement | HTMLInputElement>(sel);
    if (!el) continue;
    if (!el.disabled) el.click();
    return;
  }
}

/**
 * The shortcuts that press a control of the placement section: pick, relation,
 * place, nothing fits and search. True when `shortcut` was one of them. The
 * Inbox page and placement mode share this, so a key does what its button does
 * in both. A pick takes a shortlist row in the compact form and a card in the wide.
 */
export function pressPanelShortcut(scope: HTMLElement | null, shortcut: Shortcut): boolean {
  switch (shortcut.kind) {
    case "pick":
      scope?.querySelectorAll<HTMLInputElement>(".cp-shortlist .cp-target input, .cp-shortlist .cp-card-head input")[shortcut.n - 1]?.click();
      return true;
    case "relation":
      if (scope) press(scope, [`.cp-relation input[value="${shortcut.relation}"]`]);
      return true;
    case "place":
      if (scope) press(scope, [".cp-place-next", ".cp-propose-next", ".cp-place", ".cp-propose-btn"]);
      return true;
    case "nothing-fits":
      if (scope) press(scope, [".cp-nothing-fits"]);
      return true;
    case "search":
      scope?.querySelector<HTMLInputElement>(".cp-search-input:not([disabled])")?.focus();
      return true;
    default:
      return false;
  }
}

/** Listen for the shortcuts while mounted; a dialog over the page owns the keyboard. */
export function useShortcuts(run: (shortcut: Shortcut) => void): void {
  // Bound once; the ref sees this render's state.
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      const shortcut = shortcutFor(e);
      if (!shortcut) return;
      e.preventDefault();
      runRef.current(shortcut);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}

// ── Queue ────────────────────────────────────────────────────────────

const optionId = (id: string) => `inbox-q-${id}`;

function QueueItem({ row, selected, onSelect }: { row: InboxRow; selected: boolean; onSelect: (id: string) => void }) {
  const { change, shortlist } = row;
  const placement = shortlist && "placement" in shortlist ? shortlist.placement : null;
  const guess = placement ? bestGuess(placement) : null;
  const tags = placement?.change.tags ?? [];
  return h("li", {
    id: optionId(change.id),
    role: "option",
    "aria-selected": String(selected),
    class: `inbox-qitem${selected ? " is-selected" : ""}`,
    "data-change-id": change.id,
    onClick: () => onSelect(change.id),
  },
    h("div", { class: "inbox-qitem-title", title: titleTooltip(change) }, displayTitle(change)),
    h("div", { class: "inbox-qitem-meta" },
      h(PrioritizedTag, { prioritized: change.prioritized }),
      guess ? h(StrengthChip, { strength: guess.strength }) : null,
      h("span", { class: "inbox-qitem-tasks" }, `${change.taskCount} task${change.taskCount === 1 ? "" : "s"}`),
      tags.map((tag) => h("span", { key: tag, class: "tag inbox-tag" }, tag)),
    ),
  );
}

// ── Page ─────────────────────────────────────────────────────────────

export function InboxTriagePage({ navigateTo }: { navigateTo?: NavigateTo }) {
  const { load, rows: allRows, applied, refetch } = useInbox();
  const status = useProjectStatus();
  const peopleRead = usePeople();
  const assignable = useMemo(() => assignableInboxRows(allRows), [allRows]);
  const filter = useAssigneeFilter(assignable, peopleRead);
  const people = useMemo(
    () => pickerChoices(peopleRead?.people ?? [], allRows.map((r) => r.change.assignee)),
    [peopleRead, allRows],
  );
  // The queue is the filtered Inbox: J/K, Skip and the first pick follow it.
  // Empty while the people list is read, so the first pick is made from the
  // list as filtered, never from All before it narrows to Mine.
  const rows = useMemo(() => allRows.filter((r) => filter.shows(changeAssignees(r.change))), [allRows, filter.value, peopleRead]);
  // A row's Place on the Plan tile asked for this change.
  const [selected, setSelected] = useState<string | null>(() => takeInboxSelection());
  const [placed, setPlaced] = useState<ReadonlySet<string>>(new Set());
  const listRef = useRef<HTMLUListElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  // Where the selection last sat in the queue: a placed change leaves it,
  // and J then lands on the one that took its slot.
  const lastIndex = useRef(0);

  const order = useMemo(() => rows.map((r) => r.change.id), [rows]);
  const index = selected ? order.indexOf(selected) : -1;
  if (index >= 0) lastIndex.current = index;

  // The first pick waits for every shortlist: until then the order is the read's, not IB7's.
  const ordered = rows.every((r) => r.shortlist);
  useEffect(() => {
    if (selected === null && ordered && order.length) setSelected(order[0]);
  }, [order, ordered, selected]);

  // The Sidecar drawer attaches the selected change (Place lens); null while Sidecar is off.
  const reportSelection = useContext(PlaceWithSidecarContext)?.select;
  useEffect(() => {
    if (!reportSelection) return;
    reportSelection(selected);
    return () => reportSelection(null);
  }, [reportSelection, selected]);

  const select = (id: string) => {
    // The section asks the detail panel to focus the next title; here the
    // queue keeps focus, so the next key press still reaches the page.
    takeTitleFocus(id);
    setSelected(id);
    listRef.current?.focus();
  };

  const step = (delta: 1 | -1) => {
    if (!order.length) return;
    const from = index >= 0 ? index + delta : delta > 0 ? lastIndex.current : lastIndex.current - 1;
    setSelected(order[(from + order.length) % order.length]);
  };

  useShortcuts((shortcut) => {
    switch (shortcut.kind) {
      case "move": step(shortcut.delta); return;
      case "skip": step(1); return;
      default: pressPanelShortcut(detailRef.current, shortcut);
    }
  });

  if (load.state === "v1") return null;
  if (load.state !== "ready") return h(Pending, { load });

  const current = selected ? load.data.find((c) => c.id === selected) : undefined;
  const onWritten = (id: string) => () => {
    setPlaced((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
    refetch();
  };

  return h("div", { class: "inbox-page" },
    h(StaleNotice, { message: load.refreshError }),
    h("nav", { class: "inbox-crumb", "aria-label": "Breadcrumb" },
      navigateTo
        ? h("button", { type: "button", class: "ch-change-link", onClick: () => navigateTo("plan") }, "Plan")
        : "Plan",
      " › ",
      h("b", null, "Inbox"),
      h("span", { class: "inbox-crumb-counts", role: "status" },
        ` · ${allRows.length} to place · ${placed.size} placed this visit`),
    ),
    h(PlaceBestGuesses, { rows, applied, onPlaced: refetch }),
    h("div", { class: "inbox-triage" },
      h("div", { class: "inbox-queue" },
        allRows.length && !filter.pending ? h("div", { class: "inbox-filters" }, h(AssigneeFilter, { state: filter })) : null,
        rows.length
          ? h("ul", {
              ref: listRef,
              class: "inbox-queue-list",
              role: "listbox",
              tabIndex: 0,
              "aria-label": "Changes to place",
              "aria-activedescendant": index >= 0 ? optionId(order[index]) : undefined,
            }, rows.map((row) => h(QueueItem, { key: row.change.id, row, selected: row.change.id === selected, onSelect: select })))
          : allRows.length && filter.pending
            ? h(AssigneeFilterPending, null)
            : h("div", { class: "empty-state inbox-empty", role: "status" },
                allRows.length ? "No Inbox changes match this filter." : "Inbox is empty"),
        h(AppliedHistory, {
          count: status?.rex.inbox?.appliedUnplaced ?? null,
          rows: applied,
          onOpen: navigateTo ? (id: string) => navigateTo("prd", { taskId: id }) : undefined,
        }),
      ),
      h("div", { class: "inbox-detail", ref: detailRef },
        current
          ? [
              h("div", { key: "head", class: "inbox-detail-head" },
                h("span", { class: "ch-display-id" }, shortChangeId(current)),
                h("div", { class: "inbox-detail-title" }, current.title),
                h(AssigneePicker, {
                  key: `assignee:${current.id}`,
                  itemId: current.id,
                  assignee: current.assignee,
                  people,
                  me: peopleRead?.me ?? null,
                  onSave: async (assignee: string) => { await saveAssignee(current.id, assignee); refetch(); },
                }),
                navigateTo
                  ? h("button", {
                      type: "button", class: "ch-change-link inbox-detail-open",
                      onClick: () => navigateTo("prd", { taskId: current.id }),
                    }, "Open in Tasks")
                  : null,
              ),
              h(ChangePlacementSection, {
                key: current.id,
                changeId: current.id,
                changeTitle: current.title,
                onOpenChange: select,
                onWritten: onWritten(current.id),
                onPlaceOnMap: navigateTo ? (id: string) => navigateTo("product", { tab: placementTab(id) }) : undefined,
              }),
              h("div", { key: "bar", class: "inbox-detail-bar" },
                h("button", {
                  type: "button", class: "btn btn-sm inbox-skip",
                  disabled: !order.some((id) => id !== current.id),
                  onClick: () => step(1),
                }, "Skip"),
                h(KeyHelp, null),
              ),
            ]
          : null,
      ),
    ),
  );
}
