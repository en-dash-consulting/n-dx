// @vitest-environment jsdom
/**
 * Work's Statistics: the overview figures take the status breakdown's place,
 * and the top is a carousel of burn-down style trend panels — task completion
 * per day or per sprint (Settings' sprint length), run error rate, throughput
 * and tokens per completed task — navigable by keyboard.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import {
  TrendCarousel,
  completionSeries,
  errorRateSeries,
  foldSprints,
  tokensPerTaskSeries,
  type TrendDay,
  type TrendsResponse,
} from "../../../src/viewer/views/work-trends.js";
import { WorkStats } from "../../../src/viewer/views/work-stats.js";

/** `n` days ending 2026-11-30, each from `fill(i)` (i = 0 is the oldest). */
function days(n: number, fill: (i: number) => Partial<TrendDay> = () => ({})): TrendDay[] {
  const end = Date.parse("2026-11-30T00:00:00Z");
  return Array.from({ length: n }, (_, i) => ({
    date: new Date(end - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10),
    tasksCompleted: 0, runsFinished: 0, runsFailed: 0, runsCompleted: 0, tokens: 0,
    ...fill(i),
  }));
}

const trends = (over: Partial<TrendsResponse> = {}): TrendsResponse =>
  ({ generatedAt: "2026-11-30T12:00:00Z", sprintDays: 7, days: days(84, () => ({ tasksCompleted: 1 })), ...over });

describe("the trend model", () => {
  it("folds days into sprints that end today, oldest first, dropping a partial oldest one", () => {
    const sprints = foldSprints(days(10, (i) => ({ tasksCompleted: i })), 4, 6);
    expect(sprints.map((s) => [s.start, s.end, s.tasksCompleted])).toEqual([
      ["2026-11-23", "2026-11-26", 2 + 3 + 4 + 5],
      ["2026-11-27", "2026-11-30", 6 + 7 + 8 + 9],
    ]);
  });

  it("gives completion per day (two weeks) or per sprint (six) of the configured length", () => {
    const t = trends();
    expect(completionSeries(t, "day")).toHaveLength(14);
    const sprint = completionSeries(t, "sprint");
    expect(sprint).toHaveLength(6);
    expect(sprint.every((p) => p.value === 7)).toBe(true);
    expect(completionSeries({ ...t, sprintDays: 14 }, "sprint").every((p) => p.value === 14)).toBe(true);
  });

  it("leaves a gap where there is nothing to divide by", () => {
    const t = trends({ days: days(14, (i) => (i === 13 ? { runsFinished: 4, runsFailed: 1, tasksCompleted: 2, tokens: 1000 } : {})) });
    const errors = errorRateSeries(t);
    expect(errors[0]!.value).toBeNull();
    expect(errors[13]!.value).toBe(25);
    const perTask = tokensPerTaskSeries(t);
    expect(perTask[0]!.value).toBeNull();
    expect(perTask[13]!.value).toBe(500);
  });
});

let root: HTMLDivElement;
let answer: TrendsResponse;

beforeEach(() => {
  answer = trends({ days: days(84, (i) => ({ tasksCompleted: 1, runsFinished: 2, runsFailed: i % 2, runsCompleted: 1, tokens: 100 })) });
  root = document.createElement("div");
  document.body.appendChild(root);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/hench/trends")) return { ok: true, status: 200, json: async () => answer } as Response;
    if (url === "/api/rex/dashboard") {
      return { ok: true, status: 200, json: async () => ({
        title: "PRD", percentComplete: 50,
        stats: { total: 4, completed: 2, inProgress: 1, pending: 1, failing: 0, deferred: 0, blocked: 0, deleted: 0 },
        epics: [], nextTask: null, priorities: { critical: 0, high: 1, medium: 2, low: 1 },
      }) } as Response;
    }
    if (url === "/api/rex/health") return { ok: false, status: 404, json: async () => ({}) } as Response;
    return { ok: true, status: 200, json: async () => ({}) } as Response;
  }));
});

afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  vi.unstubAllGlobals();
});

async function flush(n = 6) {
  for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

const panelIds = () => [...root.querySelectorAll<HTMLElement>(".wt-panel")].map((p) => p.dataset.panel);

describe("the carousel", () => {
  it("is a horizontal carousel of completion, error rate, throughput and tokens per task", async () => {
    await act(async () => { render(h(TrendCarousel, null), root); });
    await flush();
    const region = root.querySelector(".wt")!;
    expect(region.getAttribute("aria-roledescription")).toBe("carousel");
    expect(panelIds()).toEqual(["completion", "error-rate", "throughput", "tokens-per-task"]);
    // Each panel draws its chart and carries a table of the same numbers.
    for (const panel of root.querySelectorAll(".wt-panel")) {
      expect(panel.querySelector("svg.wt-chart")).not.toBeNull();
      expect(panel.querySelector("table.sr-only")).not.toBeNull();
    }
    expect(root.querySelector('[data-panel="error-rate"] .wt-headline')!.textContent).toBe("25%");
  });

  it("toggles task completion between per day and per sprint", async () => {
    await act(async () => { render(h(TrendCarousel, null), root); });
    await flush();
    const panel = () => root.querySelector('[data-panel="completion"]')!;
    const bars = () => panel().querySelectorAll(".wt-mark").length;
    expect(bars()).toBe(14);
    expect(panel().querySelector('[data-bucket="day"]')!.getAttribute("aria-pressed")).toBe("true");
    await act(async () => { panel().querySelector<HTMLButtonElement>('[data-bucket="sprint"]')!.click(); });
    expect(bars()).toBe(6);
    expect(panel().querySelector(".wt-headline")!.textContent).toBe("7 this sprint");
    expect(panel().querySelector(".wt-sub")!.textContent).toContain("7-day sprint");
  });

  it("moves between panels with the arrow keys and the Previous / Next buttons", async () => {
    await act(async () => { render(h(TrendCarousel, null), root); });
    await flush();
    const panels = [...root.querySelectorAll<HTMLElement>(".wt-panel")];
    expect(panels.every((p) => p.tabIndex === 0)).toBe(true);
    panels[0]!.focus();
    act(() => { panels[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(document.activeElement).toBe(panels[1]);
    act(() => { panels[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(document.activeElement).toBe(panels[0]);
    act(() => { root.querySelector<HTMLButtonElement>('[aria-label="Next trend"]')!.click(); });
    expect(document.activeElement).toBe(panels[1]);
  });

  it("draws in theme tokens, so the charts follow light and dark", async () => {
    await act(async () => { render(h(TrendCarousel, null), root); });
    await flush();
    // No literal colour on any mark: every fill and stroke comes from the stylesheet's variables.
    for (const el of root.querySelectorAll(".wt-chart *")) {
      expect(el.getAttribute("fill"), el.tagName).toBeNull();
      expect(el.getAttribute("stroke"), el.tagName).toBeNull();
    }
  });
});

describe("Work's Statistics", () => {
  it("keeps the priority distribution, puts the overview where the status breakdown was, and the progress bar under both", async () => {
    await act(async () => { render(h(WorkStats, null), root); });
    await flush();
    const top = root.querySelector(".work-stats")!.firstElementChild!;
    expect(top.classList.contains("wt")).toBe(true);
    const panels = root.querySelector(".work-stats-panels")!;
    const overview = panels.querySelector(".work-stats-overview")!;
    expect(overview).not.toBeNull();
    // Priority distribution, then the overview figures, then overall progress, in that order.
    const order = [".rex-dash-priority-bars", ".rex-dash-stats", ".rex-dash-progress"]
      .map((sel) => overview.querySelector(sel)!);
    expect(order.every(Boolean)).toBe(true);
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(root.querySelector(".rex-dash-status-item")).toBeNull();
    expect(root.textContent).not.toMatch(/Status breakdown/i);
  });
});
