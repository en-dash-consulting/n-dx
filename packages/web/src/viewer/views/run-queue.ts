/**
 * The planned run queue: tasks lined up, in order, for the agent to run next
 * (`GET`/`PUT /api/hench/queue`, saved in the hench directory). `ndx work`
 * takes the first one that can run before its own pick, and takes it off.
 *
 * One store per page shares the queue between its panels (Work › Now, Plan ›
 * Preparation) and Ready to run's "Add to queue". It reads again when a run
 * starts or ends, since a run takes its item off the queue.
 *
 * Every change is made to the queue as last read and saved with that order as
 * its `base`; the server refuses a save whose base is stale (another window,
 * or `ndx work` taking an item) and answers with the queue as it stands,
 * which the store then shows. A queue that could not be read is unknown, not
 * empty: nothing is changed until it has been read.
 *
 * @module viewer/views/run-queue
 */

import { h } from "preact";
import { useEffect, useId, useState } from "preact/hooks";
import type { NavigateTo } from "../types.js";
import { useHenchRunsLiveRefresh } from "../hooks/index.js";
import { displayTitle, titleTooltip } from "../components/index.js";
import { MAX_DASHBOARD_ITERATIONS } from "../external.js";

export interface QueueItem {
  taskId: string;
  addedAt: string;
  title?: string;
  /** Shown in place of the title when set; else the title is shown. */
  shortTitle?: string;
  status?: string;
  priority?: string | null;
  /** No longer in the PRD: `ndx work` will drop it. */
  missing?: true;
}

interface QueueState {
  items: QueueItem[] | null;
  error: string | null;
}

let state: QueueState = { items: null, error: null };
const listeners = new Set<(s: QueueState) => void>();
let inflight: Promise<void> | null = null;

function publish(next: QueueState): void {
  state = next;
  for (const listener of listeners) listener(state);
}

/** Read the queue from the server (one read at a time, shared by every panel). */
export function refreshRunQueue(): Promise<void> {
  inflight ??= (async () => {
    try {
      const res = await fetch("/api/hench/queue");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json() as { items?: QueueItem[] };
      publish({ items: Array.isArray(body.items) ? body.items : [], error: null });
    } catch (err) {
      // The queue stays unknown (or as last read): an empty list here would let the next add replace it.
      publish({ items: state.items, error: `Could not read the run queue: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** The note shown when a save was refused because the queue had changed. */
export const QUEUE_CHANGED_NOTE = "The run queue changed while you were editing it (another window, or a run took an item). Here it is now; try again.";

/** Save `taskIds` as the queue's order over `base`, the order last read; the answer is the queue as saved. */
export async function saveRunQueue(taskIds: readonly string[], base: readonly string[]): Promise<boolean> {
  try {
    const res = await fetch("/api/hench/queue", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskIds, base }),
    });
    const body = await res.json().catch(() => null) as { items?: QueueItem[]; error?: string } | null;
    if (res.status === 409 && Array.isArray(body?.items)) {
      publish({ items: body!.items!, error: QUEUE_CHANGED_NOTE });
      return false;
    }
    if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
    publish({ items: Array.isArray(body?.items) ? body!.items! : [], error: null });
    return true;
  } catch (err) {
    publish({ items: state.items, error: `Could not save the run queue: ${err instanceof Error ? err.message : String(err)}` });
    return false;
  }
}

/**
 * Change the queue: `next` turns the order as last read into the new one (null
 * for no change). Reads the queue first when it is not known yet, and changes
 * nothing when it still cannot be read.
 */
async function changeRunQueue(next: (order: string[]) => string[] | null): Promise<boolean> {
  if (state.items === null) await refreshRunQueue();
  if (state.items === null) return false;
  const base = state.items.map((i) => i.taskId);
  const order = next([...base]);
  return order === null ? true : saveRunQueue(order, base);
}

/** Put a task at the end of the queue (no-op when it is already on it). */
export function addToRunQueue(taskId: string): Promise<boolean> {
  return changeRunQueue((order) => (order.includes(taskId) ? null : [...order, taskId]));
}

/** Move the item at `index` up (-1) or down (+1). */
export function moveInRunQueue(index: number, by: -1 | 1): Promise<boolean> {
  return changeRunQueue((order) => {
    const to = index + by;
    if (to < 0 || to >= order.length) return null;
    [order[index], order[to]] = [order[to]!, order[index]!];
    return order;
  });
}

export function removeFromRunQueue(taskId: string): Promise<boolean> {
  return changeRunQueue((order) => (order.includes(taskId) ? order.filter((id) => id !== taskId) : null));
}

/**
 * The order with `taskIds` placed at `index` (the end when omitted): ones not
 * yet queued are inserted there, ones already queued move there. Null when the
 * order would not change. `index` counts positions in `order` as it was.
 */
export function placeInOrder(order: readonly string[], taskIds: readonly string[], index?: number): string[] | null {
  const moving = new Set(taskIds);
  if (moving.size === 0) return null;
  const at = Math.max(0, Math.min(index ?? order.length, order.length));
  // Positions before the insertion point that the moving items vacate.
  const shift = order.slice(0, at).filter((id) => moving.has(id)).length;
  const rest = order.filter((id) => !moving.has(id));
  const next = [...rest.slice(0, at - shift), ...moving, ...rest.slice(at - shift)];
  return next.join("\n") === order.join("\n") ? null : next;
}

/** Put `taskIds` at `index` in the queue (the end when omitted), moving any already on it. */
export function placeInRunQueue(taskIds: readonly string[], index?: number): Promise<boolean> {
  return changeRunQueue((order) => placeInOrder(order, taskIds, index));
}

// ── Drag and drop ──────────────────────────────────────────────────
//
// Native HTML5 drag and drop. Three payloads: a task to add (Up next, Ready
// to run), a change whose ready tasks to add (Assign and schedule), and an
// item already queued (to reorder it, or to drop it out of the queue). Every
// drag has a keyboard twin: Add to queue, the ↑ ↓ buttons and ✕.

export const DRAG_TASK = "application/x-ndx-task";
export const DRAG_CHANGE = "application/x-ndx-change";
export const DRAG_QUEUED = "application/x-ndx-queued";

/** Whether a drag carries `type` (types are readable during dragover; data is not). */
export function dragHas(e: DragEvent, type: string): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes(type);
}

/** Start a drag carrying one payload (plus its id as plain text). */
export function startDrag(e: DragEvent, type: string, id: string): void {
  if (!e.dataTransfer) return;
  e.dataTransfer.setData(type, id);
  e.dataTransfer.setData("text/plain", id);
  e.dataTransfer.effectAllowed = type === DRAG_QUEUED ? "move" : "copyMove";
}

/** Props that make an element draggable with one payload. */
export function dragSourceProps(type: string, id: string): { draggable: true; onDragStart: (e: DragEvent) => void } {
  return { draggable: true, onDragStart: (e: DragEvent) => startDrag(e, type, id) };
}

/** Accept a queued item dragged over an area outside the queue. */
function allowDropOut(e: DragEvent): void {
  if (!dragHas(e, DRAG_QUEUED)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
}

/** Take a queued item dropped outside the queue off it. */
function dropOut(e: DragEvent): void {
  const id = e.dataTransfer?.getData(DRAG_QUEUED);
  if (!id) return;
  e.preventDefault();
  void removeFromRunQueue(id);
}

/**
 * Props for an area outside the queue that takes a queued item dropped on it
 * off the queue (Assign and schedule, Up next): dragging out of the queue.
 */
export function queueDropOutProps(): { onDragOver: (e: DragEvent) => void; onDrop: (e: DragEvent) => void } {
  return { onDragOver: allowDropOut, onDrop: dropOut };
}

/** The ready tasks of one change, in the order the ready list gives them. */
export async function readyTasksOfChange(changeId: string): Promise<string[]> {
  const res = await fetch("/api/hench/ready?all=1");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json() as { tasks?: Array<{ id: string; change?: { id: string } | null }> };
  return (body.tasks ?? []).filter((t) => t.change?.id === changeId).map((t) => t.id);
}

// ── Run ────────────────────────────────────────────────────────────

/**
 * Start the queue in order: `ndx work --task=<first> --auto --queue-only
 * [--iterations=<n>]` through the same execute route as every dashboard start.
 *
 * `--queue-only` is what makes this the queue's run and not a general one:
 * hench takes the first task off the queue as it starts it, takes each later
 * task from the queue, and ends the run when nothing queued can run, never
 * falling back to the PRD's own next task. An item that cannot run now
 * (blocked, deferred, held elsewhere) stays queued.
 *
 * The first task is started as hench's own queue pick would be, refusing one
 * that is still blocked. When the server refuses an item the next is tried,
 * so one waiting item at the head does not hold the rest; nothing is taken
 * off the queue by a refusal.
 */
export async function startRunQueue(items: readonly QueueItem[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const runnable = items.filter((i) => !i.missing);
  if (runnable.length === 0) return { ok: false, error: "Nothing in the queue can run: every item is gone from the PRD." };
  const count = Math.min(runnable.length, MAX_QUEUE_ITERATIONS);
  let lastError = "Could not start the queue";
  for (const item of runnable) {
    try {
      const res = await fetch("/api/hench/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId: item.taskId,
          queueOnly: true,
          options: { requireUnblocked: true },
          ...(count > 1 ? { mode: "iterations", iterations: count } : {}),
        }),
      });
      if (res.ok) return { ok: true };
      const body = await res.json().catch(() => null) as { error?: string } | null;
      lastError = body?.error ?? `Could not start the queue (HTTP ${res.status})`;
      // Only a refusal of this item moves on; a server fault would repeat.
      if (res.status !== 409 && res.status !== 400 && res.status !== 404) break;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Could not start the queue" };
    }
  }
  return { ok: false, error: lastError };
}

/** The most tasks one Run click commits to: the dashboard's iterations cap. */
export const MAX_QUEUE_ITERATIONS = MAX_DASHBOARD_ITERATIONS;

/** The queue, read once per page and kept current across its panels. */
export function useRunQueue(): QueueState {
  const [view, setView] = useState<QueueState>(state);
  useEffect(() => {
    listeners.add(setView);
    setView(state);
    if (state.items === null) void refreshRunQueue();
    return () => { listeners.delete(setView); };
  }, []);
  // A run starting takes its item off the queue.
  useHenchRunsLiveRefresh(refreshRunQueue);
  return view;
}

/** Forget the shared queue. Tests only. */
export function _resetRunQueueForTests(): void {
  state = { items: null, error: null };
  inflight = null;
}

interface ReadyOption { id: string; title: string }

/** The ready tasks not yet queued, read when the add picker opens. */
function AddPicker({ queued, onDone }: { queued: ReadonlySet<string>; onDone: () => void }) {
  const [options, setOptions] = useState<ReadyOption[] | null>(null);
  const [choice, setChoice] = useState("");
  useEffect(() => {
    let live = true;
    void fetch("/api/hench/ready?all=1")
      .then((res) => (res.ok ? res.json() : { tasks: [] }))
      .then((body: { tasks?: Array<{ id: string; title: string; shortTitle?: string }> }) => {
        if (live) setOptions((body.tasks ?? []).map((t) => ({ id: t.id, title: displayTitle(t) })));
      })
      .catch(() => { if (live) setOptions([]); });
    return () => { live = false; };
  }, []);
  const left = (options ?? []).filter((o) => !queued.has(o.id));
  return h("div", { class: "rq-add" },
    options === null
      ? h("span", { class: "rq-note", role: "status" }, "Loading ready tasks…")
      : left.length === 0
        ? h("span", { class: "rq-note" }, "Every ready task is already queued.")
        : [
            h("select", {
              key: "s",
              class: "rq-select",
              "aria-label": "Ready task to add",
              value: choice,
              onChange: (e: Event) => setChoice((e.target as HTMLSelectElement).value),
            }, h("option", { value: "" }, "Choose a ready task…"), left.map((o) => h("option", { key: o.id, value: o.id }, o.title))),
            h("button", {
              key: "a",
              type: "button",
              class: "prep-btn prep-btn-primary",
              disabled: !choice,
              onClick: async () => { if (choice && await addToRunQueue(choice)) { setChoice(""); onDone(); } },
            }, "Add"),
          ],
    h("button", { type: "button", class: "prep-btn", onClick: onDone }, "Close"),
  );
}

/**
 * Where a drop over the list lands: before the row under the pointer, or after
 * it when the pointer is in the row's lower half; the end below every row.
 */
function dropIndex(e: DragEvent, count: number): number {
  const row = (e.target as Element | null)?.closest?.("[data-queue-index]");
  if (!row) return count;
  const index = Number(row.getAttribute("data-queue-index"));
  const box = row.getBoundingClientRect();
  return box.height > 0 && e.clientY > box.top + box.height / 2 ? index + 1 : index;
}

/** The Queue panel: the lined-up tasks, reorderable by drag or buttons, with an add picker and Run. */
export function RunQueuePanel({ navigateTo }: { navigateTo: NavigateTo }) {
  const { items, error } = useRunQueue();
  const [adding, setAdding] = useState(false);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [draggingQueued, setDraggingQueued] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  // The panel can show twice at once (a tile and its full-screen copy): ids stay unique.
  const introId = useId();
  const queued = new Set((items ?? []).map((i) => i.taskId));
  const count = items?.length ?? 0;
  const accepts = (e: DragEvent) => dragHas(e, DRAG_TASK) || dragHas(e, DRAG_CHANGE) || dragHas(e, DRAG_QUEUED);

  const onDragOver = (e: DragEvent) => {
    if (items === null || !accepts(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = dragHas(e, DRAG_QUEUED) ? "move" : "copy";
    const at = dropIndex(e, count);
    if (at !== dropAt) setDropAt(at);
  };
  const onDrop = async (e: DragEvent) => {
    if (items === null || !accepts(e)) return;
    e.preventDefault();
    const at = dropIndex(e, count);
    setDropAt(null);
    setDraggingQueued(false);
    setDropError(null);
    const task = e.dataTransfer?.getData(DRAG_QUEUED) || e.dataTransfer?.getData(DRAG_TASK);
    if (task) { await placeInRunQueue([task], at); return; }
    const change = e.dataTransfer?.getData(DRAG_CHANGE);
    if (!change) return;
    try {
      const tasks = await readyTasksOfChange(change);
      if (tasks.length === 0) setDropError("That change has no task ready to run yet.");
      else await placeInRunQueue(tasks, at);
    } catch (err) {
      setDropError(`Could not read the change's ready tasks: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const onDragLeave = (e: DragEvent) => {
    // Leaving for a child is not leaving the panel.
    if (!(e.currentTarget as Element).contains(e.relatedTarget as Node | null)) setDropAt(null);
  };

  const run = async () => {
    if (!items || items.length === 0) return;
    setRunning(true);
    setRunError(null);
    const started = await startRunQueue(items);
    setRunning(false);
    if (started.ok) navigateTo("live");
    else setRunError(started.error);
  };

  return h("div", {
    class: dropAt !== null ? "rq rq--drop" : "rq",
    onDragOver, onDrop, onDragLeave,
  },
    h("div", { class: "rq-head" },
      h("p", { class: "rq-intro", id: introId }, "The agent runs these next, top first, before its own pick. Drag tasks in, out or into order."),
      // Shown only while there is something to run; Run hands off to Live and leaves the queue as it is.
      count > 0
        ? h("button", {
            type: "button",
            class: "prep-btn prep-btn-primary rq-run",
            disabled: running,
            onClick: run,
            title: `Run the ${count === 1 ? "queued task" : `${count} queued tasks`} in order`,
          }, running ? "Starting…" : "Run")
        : null,
    ),
    error ? h("p", { class: "rq-error", role: "alert" }, error) : null,
    dropError ? h("p", { class: "rq-error", role: "alert" }, dropError) : null,
    runError ? h("p", { class: "rq-error", role: "alert" }, runError) : null,
    items === null
      ? (error ? null : h("p", { class: "rq-note", role: "status" }, "Loading…"))
      : items.length === 0
        ? h("p", { class: dropAt !== null ? "rq-note rq-drop-target" : "rq-note" }, "Nothing queued. Drag a task or change here, add a ready task below, or use Add to queue in Up next.")
        : h("ol", { class: "rq-list", "aria-label": "Run queue", "aria-describedby": introId },
            items.map((item, index) => h("li", {
              key: item.taskId,
              class: [
                "rq-item",
                item.missing ? "rq-item--missing" : "",
                dropAt === index ? "rq-item--drop-before" : "",
                dropAt === items.length && index === items.length - 1 ? "rq-item--drop-after" : "",
              ].filter(Boolean).join(" "),
              "data-task-id": item.taskId,
              "data-queue-index": index,
              draggable: true,
              onDragStart: (e: DragEvent) => { startDrag(e, DRAG_QUEUED, item.taskId); setDraggingQueued(true); },
              onDragEnd: () => { setDraggingQueued(false); setDropAt(null); },
            },
              h("span", { class: "rq-pos", "aria-hidden": "true" }, String(index + 1)),
              h("div", { class: "rq-main" },
                item.missing
                  ? h("span", { class: "rq-title" }, item.taskId)
                  : h("button", { type: "button", class: "rq-title", title: item.title && titleTooltip({ ...item, title: item.title }), onClick: () => navigateTo("prd", { taskId: item.taskId }) }, item.title ? displayTitle({ ...item, title: item.title }) : item.taskId),
                h("span", { class: "rq-meta" },
                  item.missing
                    ? "No longer in the PRD; the next run drops it"
                    : [item.status ?? "", item.priority ? ` · ${item.priority}` : ""].join("")),
              ),
              h("div", { class: "rq-actions" },
                h("button", { type: "button", class: "rq-btn", disabled: index === 0, "aria-label": `Move ${item.title ?? item.taskId} up`, title: "Move up", onClick: () => void moveInRunQueue(index, -1) }, "↑"),
                h("button", { type: "button", class: "rq-btn", disabled: index === items.length - 1, "aria-label": `Move ${item.title ?? item.taskId} down`, title: "Move down", onClick: () => void moveInRunQueue(index, 1) }, "↓"),
                h("button", { type: "button", class: "rq-btn", "aria-label": `Remove ${item.title ?? item.taskId} from the queue`, title: "Remove", onClick: () => void removeFromRunQueue(item.taskId) }, "✕"),
              ),
            )),
          ),
    // Dragging out: drop a queued item here (or on Up next, or Assign and schedule) to take it off.
    draggingQueued
      ? h("div", {
          class: "rq-drop-out",
          // Its own handlers, not the panel's: a drop here takes the item off rather than placing it.
          onDragOver: (e: DragEvent) => { e.stopPropagation(); allowDropOut(e); setDropAt(null); },
          onDrop: (e: DragEvent) => { e.stopPropagation(); dropOut(e); setDraggingQueued(false); setDropAt(null); },
        }, "Drop here to take it off the queue")
      : null,
    adding
      ? h(AddPicker, { queued, onDone: () => setAdding(false) })
      : h("button", { type: "button", class: "prep-btn rq-add-open", onClick: () => setAdding(true) }, "+ Add a ready task"),
  );
}
