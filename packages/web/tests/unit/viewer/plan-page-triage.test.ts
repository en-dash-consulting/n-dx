// @vitest-environment jsdom
/**
 * Plan page: inbox triage, tag focus, compact areas, drag and drop, and the
 * Open changes rows (PRD change fa6b3c57). One block per task:
 *
 * - the Inbox on top when the Inbox filter is on, dragged onto an area to place it;
 * - the tag filter spotlighting matching areas and dimming the rest;
 * - Specs to tighten gone from Plan;
 * - the top three changes per area, with Expand / Collapse;
 * - dragging placed changes between stages and areas, with a Move to… menu;
 * - a one-line description and a primary action on each Open changes row.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PlanAreas, AREA_TOP, areaBoxes, focusByTag, tagsOf } from "../../../src/viewer/views/plan-areas.js";
import { PlanFlow } from "../../../src/viewer/views/plan-flow.js";
import { ChangesSummaryProvider } from "../../../src/viewer/views/changes-summary-context.js";
import { ChangesGlance, primaryAction, rowDescription } from "../../../src/viewer/views/changes-glance.js";
import { areaMoveRefusal, moveToArea, stageMove } from "../../../src/viewer/views/plan-moves.js";
import { endPlanDrag, startPlanItemDrag } from "../../../src/viewer/views/plan-placement.js";
import { _resetPlanViewForTests, setPlanView } from "../../../src/viewer/views/plan-view-state.js";
import { STAGES } from "../../../src/viewer/views/stages.js";
import { _primePeopleForTests, _resetPeopleForTests } from "../../../src/viewer/components/assignee.js";
import { resetImpactCacheForTests } from "../../../src/viewer/components/impact-tags.js";
import type { AreaSection, ChangeRow, ChangeSummary, GlanceChange, ProductMap } from "../../../src/viewer/views/product-model.js";

const ME = "Ann <ann@x.io>";

const glance = (id: string, extra: Partial<GlanceChange> = {}): GlanceChange => ({
  id, title: `Change ${id}`, stage: "proposed", taskCount: 1, completedTaskCount: 0, criteriaGap: false, openBlockers: 0, ...extra,
});

const area = (slug: string, title: string, openChangeIds: string[], capIds: string[] = [`cap-${slug}`]): AreaSection => ({
  id: `area-${slug}`, slug, title, openChangeIds,
  capabilities: capIds.map((id) => ({ id, title: id }) as unknown as AreaSection["capabilities"][number]),
});

const row = (id: string, extra: Partial<ChangeRow> = {}): ChangeRow => ({
  id, title: `Change ${id}`, stage: "proposed", amends: [], touches: [], taskCount: 0, completedTaskCount: 0, criteriaGap: false, openBlockers: 0, ...extra,
});

let OPEN: GlanceChange[];
let MAP: ProductMap;
let ROWS: ChangeRow[];
let root: HTMLDivElement;
let fetchSpy: ReturnType<typeof vi.fn>;
/** Answers a test overrides: url (and method) → [status, body]. */
let overrides: Map<string, [number, unknown]>;

const shortlist = (pairs: Array<[string, string]>) => ({
  layout: "v2", change: { id: "x", title: "x", status: "pending", taskCount: 0 }, relation: "touches", relationRule: "r", tied: false,
  shortlist: pairs.map(([target, areaTitle]) => ({ target, type: "capability", title: target, area: areaTitle, criteria: [], score: 5, strength: "strong", reasons: [] })),
});

async function flush(n = 6) {
  for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

beforeEach(() => {
  localStorage.clear();
  _resetPlanViewForTests();
  _primePeopleForTests({ me: ME, people: [] });
  OPEN = [
    glance("c1", { tags: ["mobile"], priority: "high" }),
    glance("c2", { stage: "ready" }),
    glance("c3", { stage: "in-progress" }),
    glance("c4"),
    glance("c5", { tags: ["billing"] }),
  ];
  MAP = {
    areas: [
      area("checkout", "Checkout", ["c1", "c2", "c3", "c4"]),
      area("search", "Search", []),
      area("billing", "Billing", ["c5"]),
    ],
    constraints: [],
  };
  ROWS = [
    row("in1", { inbox: true, needsPlacement: true, priority: "high" }),
    row("in2", { inbox: true, needsPlacement: true }),
    row("c1", { touches: [{ id: "cap-checkout", title: "Cap checkout" }] }),
    row("c5", { amends: [{ id: "cap-billing", title: "Invoices", delta: "modified" }] }),
  ];
  overrides = new Map();
  root = document.createElement("div");
  document.body.appendChild(root);
  fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const o = overrides.get(`${method} ${url}`);
    if (o) return { ok: o[0] < 400, status: o[0], json: async () => o[1] } as Response;
    const summary: ChangeSummary = { inbox: 2, inboxInStage: 0, stages: { proposed: 2, ready: 1, "in-progress": 1, "awaiting-apply": 0 }, open: OPEN, next: null };
    const body = url === "/api/rex/changes/summary" ? { layout: "v2", summary }
      : url === "/api/rex/product" ? { layout: "v2", map: MAP }
      : url === "/api/rex/changes" ? { layout: "v2", changes: ROWS }
      : url.endsWith("/placement") ? shortlist([["cap-search", "Search"], ["cap-checkout", "Checkout"]])
      : method === "POST" ? { change: "x", target: "cap", relation: "touches" }
      : method === "PATCH" ? { ok: true }
      : {};
    return { ok: true, status: 200, json: async () => body } as Response;
  });
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  endPlanDrag();
  act(() => { render(null, root); });
  root.remove();
  _resetPeopleForTests();
  _resetPlanViewForTests();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function mount(navigateTo = vi.fn(), withFlow = false) {
  await act(async () => {
    render(h(ChangesSummaryProvider, null, h("div", null, withFlow ? h(PlanFlow, null) : null, h(PlanAreas, { navigateTo }))), root);
  });
  await flush();
  return navigateTo;
}

const box = (slug: string) => root.querySelector<HTMLElement>(`.plan-area[data-area="${slug}"]`)!;
const boxIds = (slug: string) => [...box(slug).querySelectorAll<HTMLElement>(".plan-area-change")].map((e) => e.dataset.change);
const calls = (suffix: string, method: string) =>
  fetchSpy.mock.calls.filter(([url, init]) => String(url).endsWith(suffix) && (init?.method ?? "GET") === method);
const note = () => root.querySelector(".plan-areas-note")?.textContent;
const drop = async (el: HTMLElement) => {
  await act(async () => { el.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true })); });
  await flush(3);
};

// ── 86c79414: the Inbox on top, dragged onto an area ─────────────────

describe("Inbox items on top of Plan", () => {
  it("renders the Inbox in a section above every product area while the Inbox filter is on", async () => {
    await mount();
    expect(root.querySelector(".plan-inbox-top")).toBeNull();
    act(() => { setPlanView({ stage: "inbox" }); });
    const section = root.querySelector(".plan-inbox-top")!;
    expect([...section.querySelectorAll<HTMLElement>(".plan-inbox-top-row")].map((e) => e.dataset.change)).toEqual(["in1", "in2"]);
    // Before the first area in document order.
    expect(section.compareDocumentPosition(root.querySelector(".plan-area")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a drop on an area places the change there through place_change's route, and it moves out of the Inbox", async () => {
    await mount();
    act(() => { setPlanView({ stage: "inbox" }); });
    act(() => { startPlanItemDrag({ kind: "inbox", changeId: "in1", title: "Change in1" }, new Event("dragstart") as DragEvent); });
    await drop(box("search"));
    const [place] = calls("/api/rex/changes/in1/place", "POST");
    expect(JSON.parse(String(place![1]!.body))).toEqual({ target: "cap-search", relation: "touches" });
    expect(root.querySelector('.plan-inbox-top-row[data-change="in1"]')).toBeNull();
    expect(boxIds("search")).toEqual(["in1"]);
    expect(note()).toContain("in Search");
  });

  it("a failed placement says so and leaves the change in the Inbox", async () => {
    overrides.set("POST /api/rex/changes/in1/place", [422, { error: "not a live capability" }]);
    await mount();
    act(() => { setPlanView({ stage: "inbox" }); });
    act(() => { startPlanItemDrag({ kind: "inbox", changeId: "in1", title: "Change in1" }, new Event("dragstart") as DragEvent); });
    await drop(box("search"));
    expect(root.querySelector(".plan-areas-note--error")?.textContent).toBe('Could not accept "Change in1": not a live capability');
    expect(root.querySelector('.plan-inbox-top-row[data-change="in1"]')).not.toBeNull();
    expect(boxIds("search")).toEqual([]);
  });

  it("places from the keyboard through Place in…", async () => {
    await mount();
    act(() => { setPlanView({ stage: "inbox" }); });
    const rowEl = root.querySelector<HTMLElement>('.plan-inbox-top-row[data-change="in2"]')!;
    act(() => { rowEl.querySelector<HTMLButtonElement>(".plan-move-open")!.click(); });
    await act(async () => { rowEl.querySelector<HTMLButtonElement>('[data-move="area:checkout"]')!.click(); });
    await flush(3);
    expect(calls("/api/rex/changes/in2/place", "POST")).toHaveLength(1);
  });
});

// ── 38c007f7: tag focus ───────────────────────────────────────────────

describe("the tag filter", () => {
  it("lists the open changes' tags, matching areas first and marked, the rest after and dimmed", () => {
    expect(tagsOf(OPEN)).toEqual(["billing", "mobile"]);
    const boxes = areaBoxes(MAP, OPEN);
    expect(focusByTag(boxes, null).map((b) => [b.slug, b.tagMatch])).toEqual([["checkout", undefined], ["search", undefined], ["billing", undefined]]);
    expect(focusByTag(boxes, "billing").map((b) => [b.slug, b.tagMatch])).toEqual([["billing", true], ["checkout", false], ["search", false]]);
  });

  it("highlights and reorders on the page, and clearing it restores the order and styling", async () => {
    await mount();
    const order = () => [...root.querySelectorAll<HTMLElement>(".plan-area")].map((e) => e.dataset.area);
    expect(order()).toEqual(["checkout", "search", "billing"]);
    const select = root.querySelector<HTMLSelectElement>(".plan-tag-filter-select")!;
    act(() => { select.value = "billing"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(order()).toEqual(["billing", "checkout", "search"]);
    expect(box("billing").classList.contains("plan-area--tag")).toBe(true);
    expect(box("checkout").classList.contains("plan-area--dim")).toBe(true);
    act(() => { select.value = ""; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(order()).toEqual(["checkout", "search", "billing"]);
    expect(root.querySelector(".plan-area--tag, .plan-area--dim")).toBeNull();
  });

  it("dims by background and text tone, never by opacity, so text keeps its contrast in both themes", () => {
    const css = readFileSync(resolve(__dirname, "../../../src/viewer/styles/stage-tiles.css"), "utf8");
    const rules = css.split("\n").filter((l) => /\.plan-area--(dim|tag)\b/.test(l));
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule).not.toMatch(/opacity|filter:/);
      // Colours are theme tokens, which PALETTE.md holds to contrast in light and dark.
      expect(rule).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i);
    }
  });
});

// ── 8d5a935b: Specs to tighten is gone ────────────────────────────────

describe("Specs to tighten", () => {
  it("is not a Plan side panel, and its view and route-only code are gone", () => {
    expect(STAGES.plan.sidePanels?.map((p) => p.id)).not.toContain("spec-gaps");
    expect(JSON.stringify(STAGES)).not.toMatch(/tighten/i);
    expect(existsSync(resolve(__dirname, "../../../src/viewer/views/spec-gaps.ts"))).toBe(false);
    const registry = readFileSync(resolve(__dirname, "../../../src/viewer/views/view-registry.ts"), "utf8");
    expect(registry).not.toMatch(/spec-gaps|SpecGaps/);
  });
});

// ── 0b0b4618: top three per area ──────────────────────────────────────

describe("the top three per area", () => {
  it("lists three in order, then Expand names the rest and toggles to Collapse with aria-expanded", async () => {
    await mount();
    expect(boxIds("checkout")).toEqual(["c1", "c2", "c3"].slice(0, AREA_TOP));
    const toggle = box("checkout").querySelector<HTMLButtonElement>(".plan-area-expand")!;
    expect(toggle.textContent).toBe("Expand: 1 more");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBe(box("checkout").querySelector("ul")!.id);
    act(() => { toggle.click(); });
    expect(boxIds("checkout")).toEqual(["c1", "c2", "c3", "c4"]);
    expect(toggle.textContent).toBe("Collapse");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    act(() => { toggle.click(); });
    expect(boxIds("checkout")).toHaveLength(3);
  });

  it("draws no toggle on an area with three or fewer, and the toggle does not open the area", async () => {
    const navigateTo = await mount();
    expect(box("billing").querySelector(".plan-area-expand")).toBeNull();
    act(() => { box("checkout").querySelector<HTMLButtonElement>(".plan-area-expand")!.click(); });
    expect(navigateTo).not.toHaveBeenCalled();
  });
});

// ── 6e342bbc: drag between stages and areas ──────────────────────────

describe("moving placed changes", () => {
  it("allows only the stage moves a status write makes, with a reason for each refusal", () => {
    expect(stageMove("proposed", "in-progress")).toEqual({ status: "in_progress" });
    expect(stageMove("ready", "in-progress")).toEqual({ status: "in_progress" });
    expect(stageMove("in-progress", "awaiting-apply")).toEqual({ status: "completed" });
    expect(stageMove("proposed", "ready")).toMatchObject({ refused: expect.stringContaining("rex ready") });
    expect(stageMove("proposed", "awaiting-apply")).toMatchObject({ refused: expect.stringContaining("start it first") });
    expect(stageMove("ready", "ready")).toMatchObject({ refused: "It is already Ready." });
    expect(stageMove("ready", "inbox")).toMatchObject({ refused: expect.stringContaining("Inbox") });
  });

  it("a drop on a stage writes the status through the item route", async () => {
    await mount(vi.fn(), true);
    act(() => { startPlanItemDrag({ kind: "placed", change: OPEN[1]!, fromArea: "checkout" }, new Event("dragstart") as DragEvent); });
    const target = root.querySelector<HTMLElement>('.plan-flow-stage[data-stage="in-progress"]')!.parentElement!;
    await drop(target);
    const [patch] = calls("/api/rex/items/c2", "PATCH");
    expect(JSON.parse(String(patch![1]!.body))).toEqual({ status: "in_progress" });
    expect(root.querySelector(".plan-flow-note")?.textContent).toBe('Moved "Change c2" to In progress.');
  });

  it("refuses a drop the rules do not allow, visibly and without a write", async () => {
    await mount(vi.fn(), true);
    act(() => { startPlanItemDrag({ kind: "placed", change: OPEN[0]!, fromArea: "checkout" }, new Event("dragstart") as DragEvent); });
    await drop(root.querySelector<HTMLElement>('.plan-flow-stage[data-stage="ready"]')!.parentElement!);
    expect(root.querySelector(".plan-flow-note--error")?.getAttribute("role")).toBe("alert");
    expect(root.querySelector(".plan-flow-note--error")?.textContent).toContain("rex ready");
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === "PATCH" || init?.method === "POST")).toBe(false);
  });

  it("re-places a change on another area: placed on its candidate there, its touches in the old one taken back", async () => {
    await mount();
    act(() => { startPlanItemDrag({ kind: "placed", change: OPEN[0]!, fromArea: "checkout" }, new Event("dragstart") as DragEvent); });
    await drop(box("search"));
    expect(JSON.parse(String(calls("/api/rex/changes/c1/place", "POST")[0]![1]!.body))).toEqual({ target: "cap-search", relation: "touches" });
    expect(JSON.parse(String(calls("/api/rex/changes/c1/unplace", "POST")[0]![1]!.body))).toEqual({ target: "cap-checkout" });
    expect(note()).toBe('Moved "Change c1" to Search (cap-search).');
  });

  it("refuses moving a change that amends a node in its area, or onto its own area, before any write", () => {
    const billing = MAP.areas[2]!;
    const search = MAP.areas[1]!;
    expect(areaMoveRefusal(ROWS[3], billing, search)).toContain('amends "Invoices"');
    expect(areaMoveRefusal(ROWS[2], MAP.areas[0]!, MAP.areas[0]!)).toBe("It is already in Checkout.");
    expect(areaMoveRefusal(ROWS[2], MAP.areas[0]!, search)).toBeNull();
  });

  it("refuses an area with nothing on the shortlist for a placed change, without a write", async () => {
    overrides.set("GET /api/rex/changes/c1/placement", [200, shortlist([["cap-x", "Elsewhere"]])]);
    const answer = await moveToArea({ kind: "placed", change: OPEN[0]!, fromArea: "checkout" }, MAP.areas[1]!, { rows: ROWS, areas: MAP.areas, verb: "accept" });
    expect(answer).toMatchObject({ ok: false, message: expect.stringContaining("found nothing in Search") });
    expect(calls("/place", "POST")).toHaveLength(0);
  });

  it("offers every drag as a Move to… menu, opened and walked from the keyboard", async () => {
    await mount();
    const rowEl = box("checkout").querySelector<HTMLElement>('.plan-area-change[data-change="c2"]')!;
    expect(rowEl.getAttribute("draggable")).toBe("true");
    const open = rowEl.querySelector<HTMLButtonElement>(".plan-move-open")!;
    expect(open.getAttribute("aria-haspopup")).toBe("menu");
    act(() => { open.click(); });
    expect(open.getAttribute("aria-expanded")).toBe("true");
    const items = [...rowEl.querySelectorAll<HTMLElement>(".plan-move-item")].map((b) => b.dataset.move);
    expect(items).toEqual(["stage:proposed", "stage:in-progress", "stage:awaiting-apply", "area:search", "area:billing"]);
    expect(document.activeElement).toBe(rowEl.querySelector('[data-move="stage:proposed"]'));
    act(() => { rowEl.querySelector(".plan-move-menu")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(document.activeElement).toBe(rowEl.querySelector('[data-move="stage:in-progress"]'));
    await act(async () => { (document.activeElement as HTMLButtonElement).click(); });
    await flush(3);
    expect(JSON.parse(String(calls("/api/rex/items/c2", "PATCH")[0]![1]!.body))).toEqual({ status: "in_progress" });
    // Escape closes and returns focus.
    act(() => { open.click(); });
    act(() => { rowEl.querySelector(".plan-move-menu")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(rowEl.querySelector(".plan-move-menu")).toBeNull();
    expect(document.activeElement).toBe(open);
  });
});

// ── 9cf8df90: Open changes rows ───────────────────────────────────────

describe("Open changes rows", () => {
  beforeEach(() => { resetImpactCacheForTests(); });

  it("describe a change by its summary, else its intent's line, else not at all", () => {
    expect(rowDescription({ title: "T", shortTitle: "Short", summary: "What it does" })).toBe("What it does");
    // A row is named by its short title, else its title, never its summary.
    expect(rowDescription({ title: "T", summary: "What it does", description: "Why we do it" })).toBe("What it does");
    // The summary only repeats the name: the intent's line says more.
    expect(rowDescription({ title: "T", summary: "T", description: "Why we do it" })).toBe("Why we do it");
    expect(rowDescription({ title: "T" })).toBeNull();
  });

  it("offer one action that fits each stage", () => {
    expect(primaryAction("proposed").label).toBe("Review");
    expect(primaryAction("ready").label).toBe("Start work");
    expect(primaryAction("in-progress").label).toBe("Watch");
    expect(primaryAction("awaiting-apply").label).toBe("Review & apply");
  });

  it("render the description and the action, and a row with neither summary nor description cleanly", async () => {
    OPEN = [
      glance("d1", { shortTitle: "Gift cards", summary: "Pay with a gift card", stage: "ready" }),
      glance("d2"),
    ];
    const navigateTo = vi.fn();
    await act(async () => { render(h(ChangesSummaryProvider, null, h(ChangesGlance, { navigateTo })), root); });
    await flush();
    const [first, second] = [...root.querySelectorAll<HTMLElement>(".cg-row")];
    expect(first!.querySelector(".cg-desc")?.textContent).toBe("Pay with a gift card");
    expect(second!.querySelector(".cg-desc")).toBeNull();
    expect(second!.querySelector(".cg-title")?.textContent).toBe("Change d2");
    act(() => { first!.querySelector<HTMLButtonElement>(".cg-primary")!.click(); });
    expect(navigateTo).toHaveBeenCalledWith("tune");
    act(() => { second!.querySelector<HTMLButtonElement>(".cg-primary")!.click(); });
    expect(navigateTo).toHaveBeenCalledWith("prd", { taskId: "d2" });
  });
});
