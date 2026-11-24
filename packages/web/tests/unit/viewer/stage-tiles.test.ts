// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { TileGrid, TILE_GAP_PX, TILE_UNIT_PX, TRACKS_PER_ROW, fitTracks } from "../../../src/viewer/views/stage-tiles.js";
import { STAGES, type StageTile } from "../../../src/viewer/views/stages.js";
import type { ViewId } from "../../../src/viewer/types.js";

const TILES: StageTile[] = [
  { view: "iso-map", panel: "map", title: "Codebase map", cols: 8, rows: 3, chromeless: true },
  { view: "problems" },
  { view: "files", rows: 2 },
  { view: "architecture", tabs: [{ view: "routes" }] },
];

let root: HTMLElement;

function mount(extra: Partial<Parameters<typeof TileGrid>[0]> = {}) {
  act(() => {
    render(h(TileGrid, {
      stage: "analyze",
      tiles: TILES,
      tabsOf: (t) => [{ view: t.view }, ...(t.tabs ?? [])],
      renderView: (v: ViewId) => h("div", { class: `view view-${v}` }, `view:${v}`),
      renderPanel: (p) => h("div", { class: `panel panel-${p}` }),
      renderSummary: (t) => (t.view === "problems" ? h("p", { class: "summary" }, "5 critical") : null),
      ...extra,
    }), root);
  });
}

const tile = (key: string) => root.querySelector<HTMLElement>(`[data-tile="${key}"]`)!;
const head = (key: string) => tile(key).querySelector<HTMLButtonElement>(".stage-tile-head")!;
const dialog = () => root.querySelector<HTMLElement>(".stage-tile-fullscreen");

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
});

afterEach(() => {
  render(null, root);
  root.remove();
});

describe("TileGrid", () => {
  it("spans each tile over its columns and rows", () => {
    mount();
    expect(tile("map").className).toContain("stage-tile--c8");
    expect(tile("map").className).toContain("stage-tile--r3");
    expect(tile("problems").className).toContain("stage-tile--c4 stage-tile--r1");
    expect(tile("files").className).toContain("stage-tile--r2");
  });

  it("draws a band above the grid, outside its fixed rows, with no header to open it", () => {
    mount({ tiles: [{ view: "changes", panel: "plan-glance", title: "At a glance", band: true }, ...TILES] });
    const band = root.querySelector<HTMLElement>(".stage-bands > .stage-band[data-tile='plan-glance']")!;
    expect(band.querySelector(".panel-plan-glance")).not.toBeNull();
    expect(band.querySelector(".stage-tile-head")).toBeNull();
    expect(root.querySelector(".stage-tiles [data-tile='plan-glance']")).toBeNull();
  });

  it("shows a summary where one exists, else the view as a preview", () => {
    mount();
    expect(tile("problems").querySelector(".summary")?.textContent).toBe("5 critical");
    expect(tile("problems").querySelector(".view")).toBeNull();
    expect(tile("files").querySelector(".stage-tile-body--view .view-files")).not.toBeNull();
  });

  it("lets a chromeless panel open its own tile in the modal (the map's Expand)", () => {
    mount({
      renderPanel: (p, opened, grid) => opened
        ? h("div", { class: `panel-${p}-opened` })
        : h("button", { class: `expand-${p}`, onClick: () => grid.openTile(p) }, "Expand"),
    });
    act(() => tile("map").querySelector<HTMLButtonElement>(".expand-map")!.click());
    expect(dialog()!.querySelector(".panel-map-opened")).not.toBeNull();
    expect(dialog()!.querySelector("h2")?.textContent).toBe("Codebase map");
  });

  it("opens a tile at a focus from its panel: the trail names it, the tile step drops it, Esc returns", () => {
    mount({
      renderPanel: (p, opened, grid) => opened
        ? h("div", { class: `panel-${p}-opened`, "data-focus": grid.focus?.id ?? "" })
        : h("button", { class: `open-${p}`, onClick: () => grid.openTile(p, { id: "checkout", label: "Checkout" }) }, "Checkout"),
    });
    const opener = tile("map").querySelector<HTMLButtonElement>(".open-map")!;
    opener.focus();
    act(() => opener.click());
    expect(dialog()!.querySelector("[role=dialog]")?.getAttribute("aria-label")).toBe("Checkout");
    const trail = dialog()!.querySelector(".stage-tile-trail")!;
    expect([...trail.querySelectorAll("button, h2")].map((el) => el.textContent)).toEqual(["← Analysis", "Codebase map", "Checkout"]);
    expect(dialog()!.querySelector<HTMLElement>(".panel-map-opened")?.dataset.focus).toBe("checkout");

    // The tile step keeps the modal open, on the tile as a whole.
    act(() => trail.querySelector<HTMLButtonElement>(".stage-tile-trail-tile")!.click());
    expect(dialog()!.querySelector<HTMLElement>(".panel-map-opened")?.dataset.focus).toBe("");
    expect(dialog()!.querySelector("h2")?.textContent).toBe("Codebase map");

    // Closing hands focus back to the block without scrolling the page.
    const focus = vi.spyOn(opener, "focus");
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(dialog()).toBeNull();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("renders a chromeless tile as its panel alone, with no header to open it", () => {
    mount();
    expect(tile("map").className).toContain("stage-tile--chromeless");
    expect(tile("map").querySelector(".panel-map")).not.toBeNull();
    expect(tile("map").querySelector(".stage-tile-head")).toBeNull();
  });

  it("opens a tile from its header — its one action — and closes with Esc, returning focus", () => {
    mount();
    expect(head("problems").getAttribute("aria-label")).toBe("Open Problems");
    // No separate expand or Open control on the tile itself.
    expect(tile("problems").querySelectorAll("button")).toHaveLength(1);

    head("problems").focus();
    act(() => head("problems").click());
    expect(dialog()!.querySelector("[role=dialog]")?.getAttribute("aria-modal")).toBe("true");
    expect(dialog()!.querySelector(".view-problems")).not.toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close Problems");

    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(head("problems"));
  });

  it("a working tile (opensPage) takes clicks in its body and goes to its view's page from its header", () => {
    const navigateTo = vi.fn();
    const clicked = vi.fn();
    mount({
      tiles: [{ view: "inbox", opensPage: true, rows: 2 }, ...TILES],
      renderView: (v: ViewId) => h("button", { class: `view view-${v}`, onClick: clicked }, `view:${v}`),
      navigateTo,
    });
    // Not a preview: no pointer-events: none class on its body.
    expect(tile("inbox").querySelector(".stage-tile-body--view")).toBeNull();
    act(() => tile("inbox").querySelector<HTMLButtonElement>(".view-inbox")!.click());
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(head("inbox").getAttribute("aria-haspopup")).toBeNull();
    expect(head("inbox").getAttribute("aria-label")).toBe("Open Inbox on its own page");
    act(() => head("inbox").click());
    expect(navigateTo).toHaveBeenCalledWith("inbox");
    expect(dialog()).toBeNull();
    // Any other tile still opens full-screen.
    act(() => head("files").click());
    expect(dialog()).not.toBeNull();
  });

  it("offers no Open ↗ without a navigateTo", () => {
    mount();
    act(() => head("files").click());
    expect([...dialog()!.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Open ↗");
  });

  it("opens a tile's own page from Open ↗ in the modal", () => {
    const calls: unknown[][] = [];
    mount({ navigateTo: (...a) => { calls.push(a); } });
    act(() => head("files").click());
    const open = [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === "Open ↗")!;
    act(() => open.click());
    expect(calls).toEqual([["files"]]);
  });

  it("heads an opened tile with a trail back to the stage, which closes it", () => {
    mount();
    act(() => head("files").click());
    const trail = dialog()!.querySelector(".stage-tile-trail")!;
    expect(trail.querySelector(".stage-tile-trail-back")?.textContent).toBe("← Analysis");
    expect(trail.querySelector("h2")?.textContent).toBe("Files");
    act(() => trail.querySelector<HTMLButtonElement>(".stage-tile-trail-back")!.click());
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(head("files"));
  });

  it("closes when the backdrop is clicked, but not when the modal is", () => {
    mount();
    act(() => head("files").click());
    act(() => dialog()!.querySelector<HTMLElement>(".stage-tile-modal")!.click());
    expect(dialog()).not.toBeNull();
    act(() => dialog()!.click());
    expect(dialog()).toBeNull();
  });

  it("shows a tile's extra views as tabs full-screen, moving with the arrow keys", () => {
    mount();
    act(() => head("architecture").click());
    const tabs = [...dialog()!.querySelectorAll<HTMLButtonElement>("[role=tab]")];
    expect(tabs.map((t) => t.textContent)).toHaveLength(2);
    act(() => tabs[1]!.click());
    expect(dialog()!.querySelector(".view-routes")).not.toBeNull();
    act(() => { tabs[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
  });

  it("leaves room for the open detail panel when full-screen", () => {
    mount({ besideDetail: true });
    act(() => head("files").click());
    expect(dialog()!.className).toContain("stage-tile-fullscreen--beside-detail");
  });

  it("takes the whole page when no detail is open", () => {
    mount();
    act(() => head("files").click());
    expect(dialog()!.className).not.toContain("--beside-detail");
  });
});

describe("a tile with more than it shows", () => {
  /** Makes every tile body report `content` px of content in a `box` px box. */
  function sizeBodies(content: number, box: number) {
    const proto = HTMLElement.prototype;
    const spies = [
      vi.spyOn(proto, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("stage-tile-body") ? content : 0;
      }),
      vi.spyOn(proto, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("stage-tile-body") ? box : 0;
      }),
    ];
    return () => spies.forEach((s) => s.mockRestore());
  }

  const settle = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });

  it("offers Open to see all over its fade, which opens the tile", async () => {
    const restore = sizeBodies(600, 200);
    try {
      mount();
      await settle();
      const more = tile("files").querySelector<HTMLButtonElement>(".stage-tile-more")!;
      expect(more.textContent).toContain("Open to see all");
      expect(more.getAttribute("aria-label")).toBe("Open Files to see everything");
      act(() => more.click());
      expect(dialog()).not.toBeNull();
    } finally {
      restore();
    }
  });

  it("offers nothing when everything fits", async () => {
    const restore = sizeBodies(150, 200);
    try {
      mount();
      await settle();
      expect(root.querySelector(".stage-tile-more")).toBeNull();
    } finally {
      restore();
    }
  });
});

describe("a growing tile (Plan's capture)", () => {
  // jsdom has no layout: give the tile 50px of chrome over a 200px body whose
  // content is 1,000px tall, far past one configured row.
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { cb(0); return 1; });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    vi.spyOn(window, "getComputedStyle").mockImplementation(() => ({ paddingTop: "0px", paddingBottom: "0px", marginBottom: "0px" }) as CSSStyleDeclaration);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const box = (top: number, height: number) => ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
      if (this.classList.contains("stage-tile-body")) return box(50, 200);
      // The body measures its children: the content wrapper around the panel.
      if (this.classList.contains("stage-tile-content") && this.querySelector(".tall")) return box(50, 1000);
      if (this.classList.contains("stage-tile")) return box(0, 250);
      return box(0, 0);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // Plan's product areas: as many boxes as the product has areas.
  const areas = STAGES.plan.modes![0]!.tiles.find((t) => t.panel === "plan-areas")!;
  const span = () => tile("plan-areas").style.gridRow;

  it("spans past its configured row to fit its content", () => {
    mount({ stage: "plan", tiles: [areas], renderPanel: () => h("div", { class: "tall" }) });
    // 50px chrome + 1,000px content + the tile gap, in 4px tracks.
    expect(span()).toBe(`span ${Math.ceil((50 + 1000 + TILE_GAP_PX) / TILE_UNIT_PX)}`);
    expect(Math.ceil((50 + 1000 + TILE_GAP_PX) / TILE_UNIT_PX)).toBeGreaterThan(TRACKS_PER_ROW * (areas.rows ?? 1));
  });

  it("would keep its configured size without the flag", () => {
    mount({ stage: "plan", tiles: [{ ...areas, grow: undefined }], renderPanel: () => h("div", { class: "tall" }) });
    expect(span()).toBe("");
  });
});

describe("fitTracks", () => {
  it("spans the 4px tracks a tile's chrome, content and 20px gap need", () => {
    // 46px head and borders + 162px content + 20px gap = 228px = 57 tracks.
    expect(fitTracks(46, 162, TRACKS_PER_ROW)).toBe(57);
    // Rounds up: never clips its own content.
    expect(fitTracks(46, 163, TRACKS_PER_ROW)).toBe(58);
  });

  it("keeps the configured size (null) once content reaches it, and when nothing is measured", () => {
    expect(fitTracks(46, 232 - 46, TRACKS_PER_ROW)).toBeNull();
    expect(fitTracks(46, 5000, TRACKS_PER_ROW * 2)).toBeNull();
    expect(fitTracks(46, 0, TRACKS_PER_ROW)).toBeNull();
  });

  it("one configured row is 232px of tile plus the gap", () => {
    expect(TRACKS_PER_ROW * TILE_UNIT_PX - TILE_GAP_PX).toBe(232);
  });

  it("tiles sit --tile-gap apart both ways: the column gap and each tile's bottom margin", () => {
    const css = readFileSync(resolve(__dirname, "../../../src/viewer/styles/stage-tiles.css"), "utf-8");
    const grid = /\.stage-tiles\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(grid).toMatch(/column-gap:\s*var\(--tile-gap\)/);
    expect(grid).toMatch(/grid-auto-rows:\s*var\(--tile-unit\)/);
    expect(grid).toMatch(/row-gap:\s*0/);
    const tile = /\.stage-tile\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(tile).toMatch(/margin-bottom:\s*var\(--tile-gap\)/);
  });

  it("the medium-density tokens are the constants the arithmetic falls back to", () => {
    const tokens = readFileSync(resolve(__dirname, "../../../src/viewer/styles/tokens.css"), "utf-8");
    const root = /:root\s*\{([^}]*--tile-gap[^}]*)\}/.exec(tokens)?.[1] ?? "";
    expect(Number(/--tile-gap:\s*(\d+)px/.exec(root)?.[1])).toBe(TILE_GAP_PX);
    expect(Number(/--tile-unit:\s*(\d+)px/.exec(root)?.[1])).toBe(TILE_UNIT_PX);
    expect(TILE_GAP_PX).toBe(20);
  });

  it("measures with the density's track and gap", () => {
    // Small density: 3.5px tracks, 14px gap. 46 + 162 + 14 = 222px = 64 tracks (63.4 rounded up).
    expect(fitTracks(46, 162, 1000, 3.5, 14)).toBe(64);
  });

  it("the stylesheet's row spans are TRACKS_PER_ROW per configured row", () => {
    const css = readFileSync(resolve(__dirname, "../../../src/viewer/styles/stage-tiles.css"), "utf-8");
    // The first rule per size is the wide layout's; a narrow-screen override may shrink r3.
    for (const rows of [1, 2, 3]) {
      const span = new RegExp(String.raw`\.stage-tile--r${rows}\s*\{\s*grid-row:\s*span\s+(\d+)`).exec(css);
      expect(Number(span?.[1]), `r${rows}`).toBe(TRACKS_PER_ROW * rows);
    }
  });
});
