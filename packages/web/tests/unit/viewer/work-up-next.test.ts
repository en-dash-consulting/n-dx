// @vitest-environment jsdom
/**
 * Work › Now's Up next: the tasks Live lists as Up next (the live feed's
 * `queue.next`), each with Start work and Add to queue, a queued one showing
 * that instead. Live keeps its own Up next; this does not replace it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { LiveNextTask } from "../../../src/viewer/hooks/use-live.js";

const NEXT: LiveNextTask[] = [
  { id: "t1", title: "First task", status: "pending", priority: "high", epicChain: [], rowText: "First task · in Change one" },
  { id: "t2", title: "Second task", status: "pending", priority: null, epicChain: [] },
];
let snapshot: Record<string, unknown> | null = null;

vi.mock("../../../src/viewer/hooks/index.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useLive: () => snapshot };
});

const { WorkUpNext } = await import("../../../src/viewer/views/work-now.js");
const { STAGES } = await import("../../../src/viewer/views/stages.js");
const { _resetRunQueueForTests, DRAG_TASK, DRAG_QUEUED } = await import("../../../src/viewer/views/run-queue.js");

let root: HTMLDivElement;
let queue: Array<{ taskId: string; addedAt: string; title?: string }>;
let puts: string[][];

async function flush(n = 6) {
  for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

beforeEach(() => {
  _resetRunQueueForTests();
  snapshot = { generatedAt: "2026-11-30T00:00:00Z", machine: {}, recent: [], runs: [], queue: { next: NEXT, starting: [], queued: [] } };
  queue = [{ taskId: "t2", addedAt: "2026-11-30T00:00:00Z", title: "Second task" }];
  puts = [];
  root = document.createElement("div");
  document.body.appendChild(root);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/hench/queue" && init?.method === "PUT") {
      const ids = (JSON.parse(String(init.body)) as { taskIds: string[] }).taskIds;
      puts.push(ids);
      queue = ids.map((id) => ({ taskId: id, addedAt: "2026-11-30T00:00:00Z" }));
      return { ok: true, status: 200, json: async () => ({ items: queue }) } as Response;
    }
    if (url === "/api/hench/queue") return { ok: true, status: 200, json: async () => ({ items: queue }) } as Response;
    return { ok: true, status: 200, json: async () => ({}) } as Response;
  }));
});

afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  _resetRunQueueForTests();
  vi.unstubAllGlobals();
});

async function mount(navigateTo = vi.fn()) {
  await act(async () => { render(h(WorkUpNext, { navigateTo }), root); });
  await flush();
  return navigateTo;
}

const row = (id: string) => root.querySelector<HTMLElement>(`.wun-item[data-task-id="${id}"]`)!;

describe("Work › Now's Up next", () => {
  it("is a tile on Work › Now", () => {
    const now = STAGES.work.modes!.find((m) => m.id === "now")!;
    expect(now.tiles.some((t) => t.panel === "work-up-next" && t.title === "Up next")).toBe(true);
  });

  it("lists the same tasks Live shows, in its order and words", async () => {
    await mount();
    expect([...root.querySelectorAll<HTMLElement>(".wun-item")].map((r) => r.dataset.taskId)).toEqual(["t1", "t2"]);
    expect(row("t1").querySelector(".wun-title")!.textContent).toBe("First task · in Change one");
  });

  it("gives each task a Start work action", async () => {
    await mount();
    for (const id of ["t1", "t2"]) {
      const start = [...row(id).querySelectorAll("button")].find((b) => b.textContent === "Start work");
      expect(start, id).toBeDefined();
    }
  });

  it("adds a task to the end of the run queue", async () => {
    await mount();
    await act(async () => { row("t1").querySelector<HTMLButtonElement>(".wun-queue")!.click(); });
    await flush();
    expect(puts.at(-1)).toEqual(["t2", "t1"]);
    // Once queued the row says so, with no second add.
    expect(row("t1").querySelector(".wun-queue")).toBeNull();
    expect(row("t1").querySelector(".wun-queued")!.textContent).toContain("Queued");
  });

  it("shows a queued task as queued rather than offering a duplicate add", async () => {
    await mount();
    expect(row("t2").querySelector(".wun-queue")).toBeNull();
    expect(row("t2").querySelector(".wun-queued")).not.toBeNull();
  });

  it("rows drag as tasks, and a queued task dropped here comes off the queue", async () => {
    await mount();
    expect(row("t1").getAttribute("draggable")).toBe("true");
    const store: Record<string, string> = {};
    const dt = {
      get types() { return Object.keys(store); },
      getData: (t: string) => store[t] ?? "",
      setData: (t: string, v: string) => { store[t] = v; },
      dropEffect: "none", effectAllowed: "all",
    };
    const fire = (el: Element, type: string) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, "dataTransfer", { value: dt });
      act(() => { el.dispatchEvent(e); });
    };
    fire(row("t1"), "dragstart");
    expect(dt.getData(DRAG_TASK)).toBe("t1");

    for (const k of Object.keys(store)) delete store[k];
    store[DRAG_QUEUED] = "t2";
    fire(root.querySelector(".wun")!, "dragover");
    fire(root.querySelector(".wun")!, "drop");
    await flush();
    expect(puts.at(-1)).toEqual([]);
  });

  it("says when nothing is actionable", async () => {
    snapshot = { ...snapshot!, queue: { next: [], starting: [], queued: [] } };
    await mount();
    expect(root.textContent).toContain("Nothing actionable in the PRD.");
  });
});
