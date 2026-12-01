// @vitest-environment jsdom
/**
 * The run queue's drag and drop and its Run button: tasks and changes drag in,
 * queued items drag into order and out again, and Run starts the queue in
 * order, opens Live and leaves the queue as it is.
 *
 * jsdom has no DataTransfer, so a drag is a plain event carrying a stand-in.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import {
  DRAG_CHANGE,
  DRAG_QUEUED,
  DRAG_TASK,
  RunQueuePanel,
  _resetRunQueueForTests,
  placeInOrder,
} from "../../../src/viewer/views/run-queue.js";
import { ChangesView } from "../../../src/viewer/views/changes.js";
import { _primePeopleForTests, _resetPeopleForTests } from "../../../src/viewer/components/assignee.js";
import type { ChangeRow } from "../../../src/viewer/views/product-model.js";

interface Item { taskId: string; addedAt: string; title?: string; status?: string; priority?: string | null; missing?: true }

let root: HTMLDivElement;
let queue: Item[];
let puts: string[][];
let executes: Array<Record<string, unknown>>;
let executeStatus: number;
/** Task ids the execute stub refuses with 409, whatever `executeStatus` says. */
let refusedTasks: Set<string>;

const item = (taskId: string): Item => ({ taskId, addedAt: "2026-11-23T00:00:00Z", title: `Task ${taskId}`, status: "pending", priority: null });

async function flush(n = 6) {
  for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

/** A DataTransfer stand-in: what jsdom lacks. */
function transfer(data: Record<string, string> = {}) {
  const store = { ...data };
  return {
    get types() { return Object.keys(store); },
    getData: (type: string) => store[type] ?? "",
    setData: (type: string, value: string) => { store[type] = value; },
    dropEffect: "none",
    effectAllowed: "all",
  };
}

function fire(target: Element, type: string, dataTransfer: ReturnType<typeof transfer>): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  Object.defineProperty(event, "clientY", { value: 0 });
  act(() => { target.dispatchEvent(event); });
  return event;
}

/** Drag `data` over `target` and drop it there. */
async function dropOn(target: Element, data: Record<string, string>) {
  const dt = transfer(data);
  fire(target, "dragover", dt);
  fire(target, "drop", dt);
  await flush();
}

beforeEach(() => {
  _resetRunQueueForTests();
  queue = [item("a"), item("b"), item("c")];
  puts = [];
  executes = [];
  executeStatus = 200;
  refusedTasks = new Set();
  root = document.createElement("div");
  document.body.appendChild(root);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/hench/queue" && init?.method === "PUT") {
      const ids = (JSON.parse(String(init.body)) as { taskIds: string[] }).taskIds;
      puts.push(ids);
      queue = ids.map((id) => queue.find((q) => q.taskId === id) ?? item(id));
      return { ok: true, status: 200, json: async () => ({ items: queue }) } as Response;
    }
    if (url === "/api/hench/queue") return { ok: true, status: 200, json: async () => ({ items: queue }) } as Response;
    if (url.startsWith("/api/hench/ready")) {
      return { ok: true, status: 200, json: async () => ({ tasks: [
        { id: "x1", title: "X one", change: { id: "chg-x", title: "X" } },
        { id: "y1", title: "Y one", change: { id: "chg-y", title: "Y" } },
        { id: "x2", title: "X two", change: { id: "chg-x", title: "X" } },
      ] }) } as Response;
    }
    if (url === "/api/hench/execute") {
      const sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
      executes.push(sent);
      const status = refusedTasks.has(String(sent.taskId)) ? 409 : executeStatus;
      return { ok: status < 400, status, json: async () => (status < 400 ? { ok: true } : { error: "Paused" }) } as Response;
    }
    return { ok: true, status: 200, json: async () => ({}) } as Response;
  }));
});

afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  _resetRunQueueForTests();
  _resetPeopleForTests();
  vi.unstubAllGlobals();
});

const rows = () => [...root.querySelectorAll<HTMLElement>(".rq-item")].map((r) => r.dataset.taskId);
const rowEl = (id: string) => root.querySelector<HTMLElement>(`.rq-item[data-task-id="${id}"]`)!;

async function mountQueue(navigateTo = vi.fn()) {
  await act(async () => { render(h(RunQueuePanel, { navigateTo }), root); });
  await flush();
  return navigateTo;
}

describe("placeInOrder", () => {
  it("inserts new ids at the index and moves queued ones there", () => {
    expect(placeInOrder(["a", "b", "c"], ["x"], 1)).toEqual(["a", "x", "b", "c"]);
    expect(placeInOrder(["a", "b", "c"], ["x"])).toEqual(["a", "b", "c", "x"]);
    expect(placeInOrder(["a", "b", "c"], ["c"], 0)).toEqual(["c", "a", "b"]);
    expect(placeInOrder(["a", "b", "c"], ["a"], 3)).toEqual(["b", "c", "a"]);
    expect(placeInOrder(["a", "b", "c"], ["a"], 2)).toEqual(["b", "a", "c"]);
  });

  it("is null when nothing would change", () => {
    expect(placeInOrder(["a", "b"], ["a"], 0)).toBeNull();
    expect(placeInOrder(["a", "b"], ["a"], 1)).toBeNull();
    expect(placeInOrder(["a", "b"], [], 1)).toBeNull();
  });
});

describe("dragging into the run queue", () => {
  it("places a dragged task before the row it is dropped on", async () => {
    await mountQueue();
    await dropOn(rowEl("b"), { [DRAG_TASK]: "t9" });
    expect(puts.at(-1)).toEqual(["a", "t9", "b", "c"]);
    expect(rows()).toEqual(["a", "t9", "b", "c"]);
  });

  it("puts a task dropped on an empty queue in it", async () => {
    queue = [];
    await mountQueue();
    await dropOn(root.querySelector(".rq")!, { [DRAG_TASK]: "t1" });
    expect(puts.at(-1)).toEqual(["t1"]);
  });

  it("lines up a dragged change's ready tasks, in order", async () => {
    await mountQueue();
    await dropOn(root.querySelector(".rq")!, { [DRAG_CHANGE]: "chg-x" });
    expect(puts.at(-1)).toEqual(["a", "b", "c", "x1", "x2"]);
  });

  it("says so when a dropped change has nothing ready", async () => {
    await mountQueue();
    await dropOn(root.querySelector(".rq")!, { [DRAG_CHANGE]: "chg-none" });
    expect(puts).toEqual([]);
    expect(root.querySelector(".rq-error")?.textContent).toMatch(/no task ready/);
  });

  it("makes Assign and schedule's open change rows draggable as changes", async () => {
    _primePeopleForTests({ me: null, people: [] });
    const change = { id: "chg-x", title: "X", stage: "ready", amends: [], touches: [], taskCount: 2, completedTaskCount: 0, criteriaGap: false, openBlockers: 0 } as ChangeRow;
    act(() => { render(h(ChangesView, { changes: [change] }), root); });
    const row = root.querySelector<HTMLElement>('[data-change-id="chg-x"]')!;
    expect(row.getAttribute("draggable")).toBe("true");
    const dt = transfer();
    fire(row, "dragstart", dt);
    expect(dt.getData(DRAG_CHANGE)).toBe("chg-x");
  });
});

describe("reordering and dragging out", () => {
  it("reorders by dragging a queued row onto another, and the new order is saved", async () => {
    await mountQueue();
    const dt = transfer();
    fire(rowEl("c"), "dragstart", dt);
    expect(dt.getData(DRAG_QUEUED)).toBe("c");
    fire(rowEl("a"), "dragover", dt);
    fire(rowEl("a"), "drop", dt);
    await flush();
    expect(puts.at(-1)).toEqual(["c", "a", "b"]);
    expect(rows()).toEqual(["c", "a", "b"]);
  });

  it("takes an item off when it is dropped on the drop-out zone", async () => {
    await mountQueue();
    const dt = transfer();
    fire(rowEl("b"), "dragstart", dt);
    const out = root.querySelector(".rq-drop-out")!;
    expect(out).not.toBeNull();
    fire(out, "dragover", dt);
    fire(out, "drop", dt);
    await flush();
    expect(puts.at(-1)).toEqual(["a", "c"]);
  });

  it("takes an item off when it is dropped on Assign and schedule", async () => {
    await mountQueue();
    _primePeopleForTests({ me: null, people: [] });
    const list = document.createElement("div");
    document.body.appendChild(list);
    act(() => { render(h(ChangesView, { changes: [] }), list); });
    await dropOn(list.querySelector(".ch-container")!, { [DRAG_QUEUED]: "a" });
    expect(puts.at(-1)).toEqual(["b", "c"]);
    act(() => { render(null, list); });
    list.remove();
  });
});

describe("the Run button", () => {
  const runButton = () => root.querySelector<HTMLButtonElement>(".rq-run");

  it("is hidden while the queue is empty and shown once it holds an item", async () => {
    queue = [];
    await mountQueue();
    expect(runButton()).toBeNull();
    await dropOn(root.querySelector(".rq")!, { [DRAG_TASK]: "t1" });
    expect(runButton()).not.toBeNull();
  });

  it("starts the queue in order from its first item, opens Live, and keeps the queue", async () => {
    const navigateTo = await mountQueue();
    await act(async () => { runButton()!.click(); });
    await flush();
    // queueOnly confines the run to the queue; the first task starts as a queue pick does.
    expect(executes).toEqual([{ taskId: "a", queueOnly: true, options: { requireUnblocked: true }, mode: "iterations", iterations: 3 }]);
    expect(navigateTo).toHaveBeenCalledWith("live");
    // The panel never rewrites the queue to start it.
    expect(puts).toEqual([]);
    expect(rows()).toEqual(["a", "b", "c"]);
  });

  it("starts a one-item queue as a single run, and skips items gone from the PRD", async () => {
    queue = [{ ...item("gone"), missing: true }, item("b")];
    await mountQueue();
    await act(async () => { runButton()!.click(); });
    await flush();
    expect(executes).toEqual([{ taskId: "b", queueOnly: true, options: { requireUnblocked: true } }]);
  });

  it("starts from the next item when the server refuses the first, so one waiting item does not hold the queue", async () => {
    refusedTasks = new Set(["a"]);
    const navigateTo = await mountQueue();
    await act(async () => { runButton()!.click(); });
    await flush();
    expect(executes.map((e) => e.taskId)).toEqual(["a", "b"]);
    expect(executes.every((e) => e.queueOnly === true)).toBe(true);
    expect(navigateTo).toHaveBeenCalledWith("live");
    expect(puts).toEqual([]);
  });

  it("stays on the page and says why when the start is refused", async () => {
    executeStatus = 409;
    const navigateTo = await mountQueue();
    await act(async () => { runButton()!.click(); });
    await flush();
    // Every item was offered and refused; none was taken off the queue.
    expect(executes.map((e) => e.taskId)).toEqual(["a", "b", "c"]);
    expect(puts).toEqual([]);
    expect(navigateTo).not.toHaveBeenCalled();
    expect(root.querySelector(".rq-error")?.textContent).toBe("Paused");
  });
});

describe("keyboard alternatives", () => {
  it("every row keeps buttons to move it up, down and off the queue", async () => {
    await mountQueue();
    const labels = [...rowEl("b").querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual(expect.arrayContaining(["Move Task b up", "Move Task b down", "Remove Task b from the queue"]));
    expect(root.querySelector(".rq-add-open")).not.toBeNull();
  });
});
