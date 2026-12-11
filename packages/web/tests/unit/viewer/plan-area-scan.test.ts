// @vitest-environment jsdom
/**
 * Plan's area control: the scan (reviewed, or written at once), New area, the
 * info hover, and the places that point at it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AreaScanControls, lookalikeNote, newAreaSidecarPrompt, scanSummary, scannedAreaOrigin } from "../../../src/viewer/views/plan-area-scan.js";
import type { AreaScan, AreaScanOutcome } from "../../../src/viewer/views/area-scan-model.js";
import { TOUR_STEPS, activeTourStep } from "../../../src/viewer/views/plan-tour.js";
import { REFUSAL_HINTS } from "../../../src/viewer/components/prd-tree/change-placement.js";
import { AREA_SCAN_LABEL, NEW_AREA_LABEL, PlanWithSidecarContext } from "../../../src/viewer/components/index.js";
import { getGlossaryDefinition } from "../../../src/viewer/components/glossary-terms.js";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const SCAN: AreaScan = {
  analysisPresent: true,
  basis: "analysis",
  lookalikes: [],
  more: 0,
  analyzedAt: "2026-12-01T00:00:00.000Z",
  areas: [
    { title: "Catalog", summary: "Browsing products.", source: "sourcevision-area", evidence: "catalog", files: 8 },
    { title: "Search", summary: "Finding products.", source: "sourcevision-zone", evidence: "search", files: 1 },
  ],
  skipped: [{ title: "Checkout", duplicateOf: "Checkout" }],
};
const LOOKALIKE = { title: "Web", summary: "The web part.", source: "folder" as const, evidence: "packages/web", files: 3, resembles: "Webhooks" };
const proposed = (scan: AreaScan = SCAN): AreaScanOutcome => ({ layout: "v2", mode: "propose", scan, added: [] });
const added = (title: string) => ({ id: `id-${title}`, title, slug: title.toLowerCase(), capabilityId: `cap-${title}` });

describe("AreaScanControls", () => {
  let root: HTMLDivElement;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    render(null, root);
    root.remove();
    vi.unstubAllGlobals();
  });

  const mount = (sidecar: { plan: (text: string) => void } | null = null) =>
    act(() => {
      const controls = h(AreaScanControls, null);
      render(
        sidecar
          ? h(PlanWithSidecarContext.Provider, { value: { plan: sidecar.plan, planIn: () => {}, reportArea: () => {} } }, controls)
          : controls,
        root,
      );
    });
  const main = () => root.querySelector<HTMLButtonElement>(".area-scan-main")!;
  const click = async (el: Element | null | undefined) => {
    await act(async () => {
      (el as HTMLElement).click();
      // The handlers await a fetch and its body; let both settle inside act.
      await new Promise((done) => setTimeout(done, 0));
    });
  };
  const buttonNamed = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === text);
  const sentBody = (call: number) => JSON.parse(fetchMock.mock.calls[call]![1].body as string);

  it("is a split button with New area in its menu and a keyboard-reachable info hover", () => {
    mount();
    expect(main().textContent).toContain(AREA_SCAN_LABEL);
    const caret = root.querySelector<HTMLButtonElement>(".analyze-caret")!;
    expect(caret.getAttribute("aria-haspopup")).toBe("menu");
    expect(root.querySelector('[role="menu"]')).toBeNull();
    act(() => { caret.click(); });
    expect(caret.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector('[role="menuitem"]')?.textContent).toContain(NEW_AREA_LABEL);
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(root.querySelector('[role="menu"]')).toBeNull();

    // The hover is a real button described by a tooltip that names sourcevision scans.
    const tip = root.querySelector<HTMLButtonElement>(".info-tip-btn")!;
    expect(tip.tagName).toBe("BUTTON");
    const bubble = document.getElementById(tip.getAttribute("aria-describedby")!)!;
    expect(bubble.getAttribute("role")).toBe("tooltip");
    expect(bubble.textContent).toBe(getGlossaryDefinition("area scan"));
    expect(bubble.textContent).toMatch(/SourceVision scans/);
    expect(bubble.textContent).toMatch(/run an analysis first/);
  });

  it("lists what the scan proposes and adds only the areas left ticked", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, proposed()));
    mount();
    await click(main());
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/rex/product/areas/scan");
    const rows = [...root.querySelectorAll(".area-scan-row")];
    expect(rows.map((r) => r.querySelector(".area-scan-title")?.textContent)).toEqual(["Catalog", "Search"]);
    expect(root.querySelector(".area-scan-panel-lead")?.textContent).toContain("Found 2 areas from the SourceVision analysis");
    expect(root.querySelector(".area-scan-panel-lead")?.textContent).toContain("Nothing is added until you confirm");
    // Only the scan has been called: nothing is written before the confirm.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await click(rows[1]!.querySelector("input"));
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { layout: "v2", added: [added("Catalog")], skipped: [] }));
    await click(buttonNamed("Add 1 area"));
    expect(fetchMock.mock.calls[1]![0]).toBe("/api/rex/product/areas");
    expect(sentBody(1)).toEqual({ source: "scan", areas: [{ title: "Catalog", summary: "Browsing products." }] });
    expect(root.querySelector(".area-scan-panel")).toBeNull();
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Added 1 area: Catalog");
  });

  it("cancelling a review writes nothing", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, proposed()));
    mount();
    await click(main());
    await click(buttonNamed("Cancel"));
    expect(root.querySelector(".area-scan-panel")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("loads the next review page without accepting the first page", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, proposed({ ...SCAN, more: 1, nextOffset: 10 })));
    fetchMock.mockResolvedValueOnce(jsonResponse(200, proposed({ ...SCAN, areas: [], lookalikes: [LOOKALIKE] })));
    mount();
    await click(main());
    await click(buttonNamed("Next page"));

    expect(fetchMock.mock.calls[1]).toEqual(["/api/rex/product/areas/scan?offset=10", { method: "GET" }]);
    expect(root.querySelector(".area-scan-title")?.textContent).toBe("Web");
    expect(root.querySelector<HTMLInputElement>(".area-scan-row input")?.checked).toBe(false);
    expect(buttonNamed("Next page")).toBeUndefined();
  });

  it("keeps the ticks an operator changed while paging, and drops them with the review", async () => {
    const first = () => jsonResponse(200, proposed({ ...SCAN, more: 1, nextOffset: 10 }));
    const second = () => jsonResponse(200, proposed({ ...SCAN, areas: [], lookalikes: [LOOKALIKE] }));
    const box = (title: string) =>
      [...root.querySelectorAll(".area-scan-row")]
        .find((r) => r.querySelector(".area-scan-title")?.textContent === title)!
        .querySelector<HTMLInputElement>("input")!;
    fetchMock.mockResolvedValueOnce(first());
    mount();
    await click(main());

    // Page 1: turn a new area down. Page 2: opt a look-alike in.
    await click(box("Search"));
    fetchMock.mockResolvedValueOnce(second());
    await click(buttonNamed("Next page"));
    await click(box("Web"));
    expect(box("Web").checked).toBe(true);

    fetchMock.mockResolvedValueOnce(first());
    await click(buttonNamed("First page"));
    expect(fetchMock.mock.calls[2]).toEqual(["/api/rex/product/areas/scan?offset=0", { method: "GET" }]);
    expect(box("Catalog").checked).toBe(true);
    expect(box("Search").checked).toBe(false);
    expect(buttonNamed("Add 1 area")).toBeDefined();

    fetchMock.mockResolvedValueOnce(second());
    await click(buttonNamed("Next page"));
    expect(box("Web").checked).toBe(true);

    // Add sends what is ticked, not the defaults.
    fetchMock.mockResolvedValueOnce(first());
    await click(buttonNamed("First page"));
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { layout: "v2", added: [added("Catalog")], skipped: [] }));
    await click(buttonNamed("Add 1 area"));
    expect(sentBody(5)).toEqual({ source: "scan", areas: [{ title: "Catalog", summary: "Browsing products." }] });

    // A fresh scan is a new review: the defaults again.
    fetchMock.mockResolvedValueOnce(first());
    await click(main());
    expect(box("Search").checked).toBe(true);
  });

  it("forgets the ticks of a review that was cancelled", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {
      layout: "v2", mode: "write", scan: { ...SCAN, more: 1, nextOffset: 10 }, added: [added("Catalog")],
    }));
    const remaining = () => jsonResponse(200, proposed({ ...SCAN, areas: [], lookalikes: [LOOKALIKE] }));
    fetchMock.mockResolvedValueOnce(remaining());
    mount();
    await click(main());
    await click(buttonNamed("Review remaining areas"));
    await click(root.querySelector(".area-scan-row input"));
    expect(root.querySelector<HTMLInputElement>(".area-scan-row input")?.checked).toBe(true);
    await click(buttonNamed("Cancel"));

    fetchMock.mockResolvedValueOnce(remaining());
    await click(buttonNamed("Review remaining areas"));
    expect(root.querySelector<HTMLInputElement>(".area-scan-row input")?.checked).toBe(false);
  });

  it("opens a read-only review of the remaining results after writing", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {
      layout: "v2", mode: "write", scan: { ...SCAN, more: 1, nextOffset: 10 }, added: [added("Catalog")],
    }));
    fetchMock.mockResolvedValueOnce(jsonResponse(200, proposed({ ...SCAN, areas: [], lookalikes: [LOOKALIKE] })));
    mount();
    await click(main());
    await click(buttonNamed("Review remaining areas"));
    expect(fetchMock.mock.calls[1]).toEqual(["/api/rex/product/areas/scan?offset=0", { method: "GET" }]);
    expect(root.querySelector<HTMLInputElement>(".area-scan-row input")?.checked).toBe(false);
    await click(buttonNamed("Cancel"));
    expect(buttonNamed("Review remaining areas")).toBeDefined();
  });

  it("reports the areas a write-mode scan added, with no review", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { layout: "v2", mode: "write", scan: SCAN, added: [added("Catalog"), added("Search")] }));
    mount();
    await click(main());
    expect(root.querySelector(".area-scan-panel")).toBeNull();
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Added 2 areas: Catalog, Search");
  });

  it("says so when the map already has every area", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, proposed({ ...SCAN, areas: [] })));
    mount();
    await click(main());
    expect(root.querySelector(".area-scan-panel")).toBeNull();
    expect(root.querySelector('[role="status"]')?.textContent).toContain("already has every area");
  });

  it("a failed scan is an alert that says the map was not changed", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(500, { error: "zones.json is unreadable" }));
    mount();
    await click(main());
    const alert = root.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("zones.json is unreadable");
    expect(alert?.textContent).toContain("The product map was not changed.");
    expect(main().disabled).toBe(false);
  });

  it("New area adds one area by hand and keeps the form on a refusal", async () => {
    mount();
    await click(root.querySelector(".analyze-caret"));
    await click(root.querySelector('[role="menuitem"]'));
    const form = root.querySelector<HTMLFormElement>("form.area-scan-panel")!;
    const input = form.querySelector<HTMLInputElement>("input")!;
    expect(document.activeElement).toBe(input);
    expect(buttonNamed("Add area")!.disabled).toBe(true);
    // No Sidecar while web.sidecar is off.
    expect(buttonNamed("Get help in Sidecar")).toBeUndefined();

    await act(async () => { input.value = "Checkout"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    fetchMock.mockResolvedValueOnce(jsonResponse(409, { error: 'The product map already has an area named "Checkout".' }));
    await click(buttonNamed("Add area"));
    expect(sentBody(0)).toEqual({ source: "manual", areas: [{ title: "Checkout" }] });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("already has an area named");
    expect(root.querySelector("form.area-scan-panel")).not.toBeNull();

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { layout: "v2", added: [added("Checkout")], skipped: [] }));
    await click(buttonNamed("Add area"));
    expect(root.querySelector("form.area-scan-panel")).toBeNull();
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Added 1 area: Checkout");
  });

  it("New area offers the Sidecar, sending what is typed so far", async () => {
    const plan = vi.fn();
    mount({ plan });
    await click(root.querySelector(".analyze-caret"));
    await click(root.querySelector('[role="menuitem"]'));
    const input = root.querySelector<HTMLInputElement>("form.area-scan-panel input")!;
    await act(async () => { input.value = "Billing"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(buttonNamed("Get help in Sidecar"));
    expect(plan).toHaveBeenCalledWith(newAreaSidecarPrompt("Billing", ""));
    expect(plan.mock.calls[0]![0]).toContain('"Billing"');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("area scan wording", () => {
  it("names where each proposal came from", () => {
    expect(scannedAreaOrigin(SCAN.areas[0]!)).toBe("SourceVision area catalog, 8 source files");
    expect(scannedAreaOrigin(SCAN.areas[1]!)).toBe("SourceVision zone search, 1 source file");
    expect(scannedAreaOrigin({ title: "Api", summary: "", source: "folder", evidence: "packages/api", files: 4 })).toBe("Folder packages/api, 4 source files");
    expect(scannedAreaOrigin({ title: "Shop", summary: "", source: "project", evidence: ".", files: 0 })).toBe("The whole project");
  });

  it("recommends an analysis when the scan had to read folders", () => {
    const text = scanSummary({ ...SCAN, analysisPresent: false, basis: "folders", areas: [SCAN.areas[0]!], skipped: [] });
    expect(text).toContain("no SourceVision analysis was found");
    expect(text).toContain("Run an analysis first");
  });

  it("does not say an analysis is missing when it is there but its zones are too small", () => {
    const text = scanSummary({ ...SCAN, basis: "folders", skipped: [] });
    expect(text).toContain("no zone in the SourceVision analysis has enough source files");
    expect(text).not.toContain("Run an analysis first");
  });

  it("says how many proposals the cap left for a later scan", () => {
    expect(scanSummary({ ...SCAN, more: 3 })).toContain("3 more left for a later scan");
  });

  it("names the look-alikes a write-mode scan left out", () => {
    expect(lookalikeNote([{ ...LOOKALIKE }])).toBe(" Left out because the map has a similar area: Web (like Webhooks). Add any that is a different part with New area.");
    expect(lookalikeNote([])).toBe("");
  });
});

describe("AreaScanControls: look-alikes", () => {
  let root: HTMLElement;
  const fetchMock = vi.fn();
  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
    vi.unstubAllGlobals();
  });
  const press = async (el: Element | null | undefined) => {
    await act(async () => {
      (el as HTMLElement).click();
      await new Promise((r) => setTimeout(r, 0));
    });
  };

  it("lists a look-alike unticked, naming the area it resembles, and adds it once ticked", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, proposed({ ...SCAN, skipped: [], lookalikes: [LOOKALIKE] })));
    await act(async () => { render(h(AreaScanControls, {}), root); });
    await press(root.querySelector(".area-scan-main"));
    const row = root.querySelector(".area-scan-row--lookalike")!;
    expect(row.textContent).toContain("Looks like Webhooks, which is already on the map.");
    const box = row.querySelector("input") as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(root.textContent).toContain("Add 2 areas");

    await press(box);
    expect(root.textContent).toContain("Add 3 areas");
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { layout: "v2", added: [added("Web")], skipped: [] }));
    await press([...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Add 3")));
    const sent = JSON.parse(fetchMock.mock.calls[1]![1].body as string) as { areas: { title: string }[] };
    expect(sent.areas.map((a) => a.title)).toEqual(["Catalog", "Search", "Web"]);
  });

  it("opens the review for look-alikes alone, with nothing ticked", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, proposed({ ...SCAN, areas: [], skipped: [], lookalikes: [LOOKALIKE] })));
    await act(async () => { render(h(AreaScanControls, {}), root); });
    await press(root.querySelector(".area-scan-main"));
    expect(root.querySelector(".area-scan-panel")!.textContent).toContain("Found no new areas from the SourceVision analysis. 1 more looks like an area already on the map.");
    const add = [...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Add 0")) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
  });

  it("names the look-alikes when a write-mode scan added areas without a review", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { layout: "v2", mode: "write", scan: { ...SCAN, lookalikes: [LOOKALIKE], more: 2 }, added: [added("Catalog")] }));
    await act(async () => { render(h(AreaScanControls, {}), root); });
    await press(root.querySelector(".area-scan-main"));
    const status = root.querySelector(".area-scan-status")!.textContent!;
    expect(status).toContain("Web (like Webhooks)");
    expect(status).toContain("2 more left for a later scan");
  });
});

describe("pointers to the scan", () => {
  it("placement refusals that mean nowhere fits name the scan", () => {
    expect(REFUSAL_HINTS["not-a-target"]).toContain(AREA_SCAN_LABEL);
    expect(REFUSAL_HINTS["not-an-area"]).toContain(AREA_SCAN_LABEL);
    expect(REFUSAL_HINTS["not-an-area"]).toContain(NEW_AREA_LABEL);
  });

  it("the tour's placement step names the scan, and turns to it when there are no areas", () => {
    const step = TOUR_STEPS[3]!;
    expect(step.body).toContain(AREA_SCAN_LABEL);
    expect(step.soloBody).toContain(AREA_SCAN_LABEL);
    expect(activeTourStep(step, () => true)).toBe(step);
    const empty = activeTourStep(step, () => false);
    expect(empty.target).toBe(".area-scan-bar");
    expect(empty.body).toContain("no areas yet");
    expect(empty.body).toContain(AREA_SCAN_LABEL);
    expect(empty.body).toContain(NEW_AREA_LABEL);
    // A step with no fallback is itself whether or not its part is there.
    expect(activeTourStep(TOUR_STEPS[0]!, () => false)).toBe(TOUR_STEPS[0]);
  });
});
