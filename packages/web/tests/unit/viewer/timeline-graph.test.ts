// @vitest-environment jsdom
/**
 * The timeline graph's own layout rules: a busy column folds into "+N more",
 * that list opens and closes, the Day/Week switch re-buckets and is remembered,
 * a modified click is left to the browser, and today follows the clock across
 * midnight while the view stays mounted.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { TimelineGraph } from "../../../src/viewer/components/prd-tree/timeline-graph.js";
import type { PRDItemData } from "../../../src/viewer/components/prd-tree/types.js";

let root: HTMLDivElement;

/** Local noon on 2026-12-09, a Wednesday. */
const NOON = new Date(2026, 11, 9, 12, 0, 0).getTime();
const HOUR = 60 * 60 * 1000;

function done(id: string, completedAt: number): PRDItemData {
  return { id, title: `Task ${id}`, level: "task", status: "completed", completedAt: new Date(completedAt).toISOString() } as PRDItemData;
}

/** Five completions on one day, one two days earlier. */
function items(): PRDItemData[] {
  return [{
    id: "e1", title: "Epic", level: "epic", status: "in_progress",
    children: [
      done("a", NOON - 1 * HOUR),
      done("b", NOON - 2 * HOUR),
      done("c", NOON - 3 * HOUR),
      done("d", NOON - 4 * HOUR),
      done("e", NOON - 5 * HOUR),
      done("old", NOON - 48 * HOUR),
    ],
  } as PRDItemData];
}

function mount(onSelectItem = vi.fn(), list = items()) {
  act(() => { render(h(TimelineGraph, { items: list, onSelectItem }), root); });
  return onSelectItem;
}

const labels = () => [...root.querySelectorAll<HTMLAnchorElement>("a.tlg-label")].map((a) => a.textContent);
const more = () => root.querySelector<HTMLButtonElement>("button.tlg-more");
const ticks = () => [...root.querySelectorAll<HTMLElement>(".tlg-tick")].map((t) => t.textContent);
const scaleButton = (label: string) => [...root.querySelectorAll<HTMLButtonElement>(".tlg-scale-btn")].find((b) => b.textContent === label)!;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOON);
  root = document.createElement("div");
  document.body.appendChild(root);
});

afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  vi.useRealTimers();
  localStorage.clear();
});

describe("TimelineGraph", () => {
  it("shows lanes - 1 labels and \"+N more\" for a day busier than its three lanes", () => {
    mount();
    // Day scale has 3 lanes: today shows two titles, then "+3 more" in the last lane.
    expect(labels()).toEqual(["Task old", "Task a", "Task b"]);
    expect(more()?.textContent).toBe("+3 more");
    expect(root.querySelector(".tlg-count")?.textContent).toBe("6 completed");
  });

  it("opens and closes the full list behind \"+N more\"", () => {
    mount();
    expect(more()!.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector(".tlg-expanded")).toBeNull();

    act(() => { more()!.click(); });
    expect(more()!.getAttribute("aria-expanded")).toBe("true");
    const listed = [...root.querySelectorAll(".tlg-expanded-title")].map((a) => a.textContent);
    expect(listed).toEqual(["Task a", "Task b", "Task c", "Task d", "Task e"]);
    expect(root.querySelector(".tlg-expanded-header")?.textContent).toContain("5 completed");

    act(() => { root.querySelector<HTMLButtonElement>(".tlg-expanded-close")!.click(); });
    expect(root.querySelector(".tlg-expanded")).toBeNull();
    expect(more()!.getAttribute("aria-expanded")).toBe("false");

    // Pressing "+N more" again also closes it.
    act(() => { more()!.click(); });
    act(() => { more()!.click(); });
    expect(root.querySelector(".tlg-expanded")).toBeNull();
  });

  it("re-buckets by week and remembers the scale", () => {
    mount();
    expect(ticks()).toHaveLength(3); // Mon 7 … Wed 9
    act(() => { scaleButton("Week").click(); });
    expect(scaleButton("Week").getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("ndx.prd.timeline-scale")).toBe("week");
    // One week holds every completion, and its seven lanes show them all.
    expect(ticks()).toHaveLength(1);
    expect(more()).toBeNull();
    expect(labels()).toEqual(["Task a", "Task b", "Task c", "Task d", "Task e", "Task old"]);

    act(() => { render(null, root); });
    mount();
    expect(scaleButton("Week").getAttribute("aria-pressed")).toBe("true");
  });

  it("opens an item on a plain click, and leaves a modified click to the browser", () => {
    const onSelectItem = mount();
    const link = () => [...root.querySelectorAll<HTMLAnchorElement>("a.tlg-label")].find((a) => a.textContent === "Task a")!;

    for (const mod of [{ metaKey: true }, { ctrlKey: true }]) {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...mod });
      act(() => { link().dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(false);
    }
    expect(onSelectItem).not.toHaveBeenCalled();

    const plain = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    act(() => { link().dispatchEvent(plain); });
    expect(plain.defaultPrevented).toBe(true);
    expect(onSelectItem).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
  });

  it("moves today on at midnight while mounted and idle", () => {
    vi.setSystemTime(new Date(2026, 11, 9, 23, 59, 0));
    mount();
    expect(ticks().at(-1)).toBe("9");
    act(() => { vi.advanceTimersByTime(2 * 60 * 1000); });
    expect(ticks().at(-1)).toBe("10");
  });

  it("catches up when the tab is shown again after the midnight timer was missed", () => {
    vi.setSystemTime(new Date(2026, 11, 9, 23, 0, 0));
    mount();
    expect(ticks().at(-1)).toBe("9");
    // The machine slept: the clock moved on, the timer never fired.
    vi.setSystemTime(new Date(2026, 11, 11, 8, 0, 0));
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(ticks().at(-1)).toBe("11");
  });
});
