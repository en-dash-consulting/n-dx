/**
 * Interaction regression tests for the rendered isometric map.
 *
 * These run the generated page's own script in jsdom and drive it with the
 * event sequence a real browser produces. An earlier version listened on both
 * `pointerup` and `click` while `select()` toggled, so a single physical click
 * fired twice and deselected immediately — the map looked completely inert.
 * Dispatching only `click` did not reproduce it, which is exactly why these
 * tests dispatch the real pair.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { JSDOM } from "jsdom";
import { buildIsoModel } from "../../../src/export/iso-model.js";
import { renderIsoMap } from "../../../src/export/iso-map.js";
import type { IsoFileInput, IsoModelInput } from "../../../src/export/iso-model.js";

function makeInput(over: Partial<IsoModelInput> = {}): IsoModelInput {
  return {
    zones: [
      {
        id: "api", name: "Api", description: "HTTP surface",
        files: ["src/api/a.ts", "src/api/b.ts"], entryPoints: ["src/api/a.ts"],
        cohesion: 0.8, coupling: 0.2,
      },
      {
        id: "core", name: "Core", description: "Business logic",
        files: ["src/core/c.ts", "src/core/d.ts", "src/core/e.ts"],
        entryPoints: ["src/core/c.ts"], cohesion: 0.7, coupling: 0.3,
      },
      {
        id: "db", name: "Db", description: "Persistence",
        files: ["src/db/f.ts"], entryPoints: ["src/db/f.ts"],
        cohesion: 0.9, coupling: 0.1,
      },
    ],
    crossings: [
      { fromZone: "api", toZone: "core" },
      { fromZone: "core", toZone: "db" },
    ],
    files: new Map<string, IsoFileInput>([
      ["src/api/a.ts", { lineCount: 100, kind: "entry" }],
      ["src/api/b.ts", { lineCount: 50, kind: "entry" }],
      ["src/core/c.ts", { lineCount: 400, kind: "logic" }],
      ["src/core/d.ts", { lineCount: 300, kind: "logic" }],
      ["src/core/e.ts", { lineCount: 200, kind: "support" }],
      ["src/db/f.ts", { lineCount: 20, kind: "data" }],
    ]),
    external: [],
    findings: [],
    meta: {
      project: "interaction-fixture", analyzedAt: "2026-01-01T00:00:00.000Z",
      origin: "sourcevision", totalFiles: 6, totalLines: 1070,
    },
    ...over,
  };
}

/** The pair of events a browser fires for one physical click. */
function realClick(win: JSDOM["window"], element: Element): void {
  element.dispatchEvent(new win.Event("pointerup", { bubbles: true }));
  element.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
}

function mount(input: IsoModelInput): JSDOM {
  return new JSDOM(renderIsoMap(buildIsoModel(input)), { runScripts: "dangerously" });
}

describe("iso map interaction", () => {
  let dom: JSDOM;
  let doc: Document;
  let win: JSDOM["window"];

  const heading = () => doc.querySelector("#dossier h3")?.textContent ?? "";
  const panel = () => doc.querySelector("#dossier")!.innerHTML;
  const blocks = () => [...doc.querySelectorAll("#iso .node[role=button]")];
  const edges = () => [...doc.querySelectorAll("#iso .edge")];
  const block = (name: string) =>
    blocks().find((b) => (b.getAttribute("aria-label") ?? "").startsWith(name))!;

  beforeAll(() => {
    dom = mount(makeInput());
    doc = dom.window.document;
    win = dom.window;
  });

  afterAll(() => dom.window.close());

  it("builds a block per zone and a connector per edge", () => {
    expect(blocks()).toHaveLength(3);
    expect(edges()).toHaveLength(2);
  });

  it("shows the overview before anything is selected", () => {
    expect(heading()).toBe("interaction-fixture");
  });

  it("selects a zone on a real click — the pointerup+click pair", () => {
    realClick(win, block("Core"));
    expect(heading()).toBe("Core");
  });

  it("keeps the zone selected when the same block is clicked again", () => {
    realClick(win, block("Core"));
    realClick(win, block("Core"));
    expect(heading()).toBe("Core");
  });

  it("moves the selection between blocks", () => {
    realClick(win, block("Core"));
    realClick(win, block("Api"));
    expect(heading()).toBe("Api");
  });

  it("shows the zone's files, metrics and dependencies", () => {
    realClick(win, block("Core"));
    expect(panel()).toContain("src/core/c.ts");
    expect(panel()).toContain("Imported by");
    expect(panel()).toContain("Imports");
    expect(panel()).toContain("cohesion");
  });

  it("selects a dependency when its connector is clicked", () => {
    realClick(win, edges()[0]);
    expect(heading()).toMatch(/→/);
    expect(panel()).toContain("cross-zone import");
  });

  it("gives every connector a widened transparent hit target", () => {
    for (const edge of edges()) {
      const hit = edge.querySelector("polyline")!;
      expect(hit.getAttribute("stroke")).toBe("transparent");
      expect(Number(hit.getAttribute("stroke-width"))).toBeGreaterThanOrEqual(10);
    }
  });

  it("navigates to a zone from a link in the panel", () => {
    realClick(win, block("Api"));
    const link = doc.querySelector("#dossier [data-goto]") as HTMLElement;
    link.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
    expect(heading()).not.toBe("Api");
  });

  it("opens a dependency from the reference count in a zone panel", () => {
    realClick(win, block("Core"));
    const wire = doc.querySelector("#dossier [data-edge]") as HTMLElement;
    expect(wire).not.toBeNull();
    wire.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
    expect(heading()).toMatch(/→/);
  });

  it("clears the selection on Escape", () => {
    realClick(win, blocks()[0]);
    expect(heading()).not.toBe("interaction-fixture");
    doc.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(heading()).toBe("interaction-fixture");
  });

  it("toggles a legend filter without disturbing the selection", () => {
    realClick(win, block("Core"));
    const legend = doc.querySelector('.lg[data-kind="support"]') as HTMLElement;
    legend.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
    expect(legend.getAttribute("aria-pressed")).toBe("true");
    expect(heading()).toBe("Core");
  });

  it("raises no script errors while loading and interacting", () => {
    const errors: string[] = [];
    win.addEventListener("error", (e) => errors.push(String((e as ErrorEvent).message)));
    realClick(win, blocks()[0]);
    realClick(win, edges()[0]);
    expect(errors).toEqual([]);
  });
});

// ── Accessibility ───────────────────────────────────────────────────────────

describe("iso map accessibility", () => {
  let dom: JSDOM;
  let doc: Document;

  beforeAll(() => {
    dom = mount(makeInput());
    doc = dom.window.document;
  });
  afterAll(() => dom.window.close());

  it("keeps connectors out of the tab order", () => {
    // A real map has hundreds of edges; tabbing through them all would bury the
    // blocks. Every edge stays reachable from either zone's panel instead.
    for (const edge of doc.querySelectorAll("#iso .edge")) {
      expect(edge.getAttribute("tabindex")).toBe("-1");
    }
    const tabbable = doc.querySelectorAll('#iso [tabindex="0"]');
    expect(tabbable.length).toBe(3); // one per zone, nothing else
  });

  it("gives every block an accessible name and pressed state", () => {
    for (const b of doc.querySelectorAll("#iso .node[role=button]")) {
      expect((b.getAttribute("aria-label") ?? "").length).toBeGreaterThan(0);
      expect(b.getAttribute("aria-pressed")).toBe("false");
    }
  });

  it("offers a skip link to the details panel", () => {
    const skip = doc.querySelector("a.skip") as HTMLAnchorElement;
    expect(skip).not.toBeNull();
    expect(skip.getAttribute("href")).toBe("#dossier");
  });

  it("encodes kind with a glyph as well as a colour", () => {
    // Colour alone excludes anyone who cannot separate the hues.
    const glyphs = [...doc.querySelectorAll(".lg .gl")].map((g) => g.textContent);
    expect(glyphs.length).toBeGreaterThan(0);
    expect(glyphs.every((g) => (g ?? "").length > 0)).toBe(true);
  });

  it("honours reduced-motion and colour-scheme preferences in CSS", () => {
    const css = doc.querySelector("style")!.textContent ?? "";
    expect(css).toContain("prefers-reduced-motion");
    expect(css).toContain("prefers-color-scheme: light");
  });

  it("themes the scene through CSS variables rather than baked-in fills", () => {
    // Presentation attributes would beat the media query and strand the map in
    // dark mode for a light-theme reader.
    expect(doc.querySelector(".ground")!.getAttribute("fill")).toBeNull();
    expect(doc.querySelector(".wire")!.getAttribute("stroke")).toBeNull();
  });
});

// ── Call-graph overlay ──────────────────────────────────────────────────────

describe("iso map call overlay", () => {
  it("offers a weight toggle only when call data exists", () => {
    const without = mount(makeInput());
    expect(without.window.document.getElementById("weight")).toBeNull();
    without.window.close();

    const withCalls = mount(makeInput({
      callEdges: [{ fromZone: "api", toZone: "core", weight: 25 }],
    }));
    const btn = withCalls.window.document.getElementById("weight");
    expect(btn).not.toBeNull();
    expect(btn!.textContent).toContain("imports");
    btn!.dispatchEvent(new withCalls.window.MouseEvent("click", { bubbles: true }));
    expect(btn!.getAttribute("aria-pressed")).toBe("true");
    expect(btn!.textContent).toContain("calls");
    withCalls.window.close();
  });

  it("names a call-only edge as an injected seam", () => {
    const dom = mount(makeInput({
      callEdges: [{ fromZone: "db", toZone: "api", weight: 9 }],
    }));
    const doc = dom.window.document;
    const edges = [...doc.querySelectorAll("#iso .edge")];
    const injected = edges.find((e) =>
      (e.getAttribute("aria-label") ?? "").startsWith("Dependency: Db"),
    )!;
    injected.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    expect(doc.querySelector("#dossier")!.innerHTML).toContain("only in the call graph");
    dom.window.close();
  });
});

// ── Escaping ────────────────────────────────────────────────────────────────

describe("iso map escaping", () => {
  it("neutralises markup arriving from analysis data", () => {
    const input = makeInput();
    input.zones[0].name = `<img src=x onerror="boom">`;
    input.zones[0].description = `</script><script>boom()</script>`;
    const html = renderIsoMap(buildIsoModel(input));
    // The model is embedded as JSON, so no raw closing tag may survive.
    expect(html).not.toContain("</script><script>boom");
    const dom = new JSDOM(html, { runScripts: "dangerously" });
    const doc = dom.window.document;
    const target = [...doc.querySelectorAll("#iso .node[role=button]")].find((b) =>
      (b.getAttribute("aria-label") ?? "").includes("img src"),
    )!;
    target.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    // Rendered as text, never as an element.
    expect(doc.querySelector("#dossier img")).toBeNull();
    expect(doc.querySelector("#dossier h3")!.textContent).toContain("<img");
    dom.window.close();
  });
});

/**
 * A declared seam the call graph cannot corroborate must not be drawn as
 * though the analysis proved it. These assert the rendered difference, not
 * just the model field — the class is rebuilt on every redraw, so a static
 * class is easy to lose.
 */
describe("unverified seam rendering", () => {
  const CORROBORATED = {
    fromZone: "core", toZone: "api", callbacks: ["broadcast"],
    verification: {
      status: "verified" as const,
      corroborated: [{ callback: "broadcast", file: "src/api/a.ts", expression: "broadcast" }],
      missing: [],
    },
  };
  const STALE = {
    fromZone: "core", toZone: "db", callbacks: ["onDone", "onFail"],
    verification: {
      status: "unverified" as const,
      corroborated: [],
      missing: ["onDone", "onFail"],
    },
  };

  it("marks the unverified seam and not the corroborated one", () => {
    const dom = mount(makeInput({ seams: [CORROBORATED, STALE] }));
    const doc = dom.window.document;
    expect(doc.querySelectorAll("#iso .wire.seam").length).toBe(2);
    const unverified = doc.querySelectorAll("#iso .wire.seam.unver");
    expect(unverified.length).toBe(1);
    // Distinct stroke pattern, so the two do not read identically.
    expect(unverified[0].getAttribute("stroke-dasharray")).toBe("1 8");
    dom.window.close();
  });

  it("keeps the unverified class through a redraw", () => {
    const dom = mount(makeInput({ seams: [STALE] }));
    const doc = dom.window.document;
    // Selecting a zone triggers the redraw that rebuilds every edge class.
    const node = doc.querySelector("#iso .node[role=button]")!;
    realClick(dom.window, node);
    expect(doc.querySelectorAll("#iso .wire.seam.unver").length).toBe(1);
    dom.window.close();
  });

  it("says the seam is unverified in its panel and names the callback", () => {
    const dom = mount(makeInput({ seams: [STALE] }));
    const doc = dom.window.document;
    const group = [...doc.querySelectorAll("#iso .edge")].find((g) =>
      (g.getAttribute("aria-label") ?? "").startsWith("Unverified runtime seam"),
    )!;
    expect(group).toBeDefined();
    realClick(dom.window, group);
    const panel = doc.querySelector("#dossier")!.textContent ?? "";
    expect(panel).toContain("unverified");
    expect(panel).toContain("onFail");
    // Per-callback evidence line for a callback the call graph never saw.
    expect(panel).toContain("not called anywhere in");
    dom.window.close();
  });

  it("does not call a seam unverified when there was no call graph to check", () => {
    const dom = mount(makeInput({ seams: [{ fromZone: "core", toZone: "api", callbacks: ["broadcast"] }] }));
    const doc = dom.window.document;
    expect(doc.querySelectorAll("#iso .wire.seam").length).toBe(1);
    expect(doc.querySelectorAll("#iso .wire.seam.unver").length).toBe(0);
    dom.window.close();
  });
});

describe("iso map embedded in a host page", () => {
  let dom: JSDOM;
  let doc: Document;
  let win: JSDOM["window"];

  const stage = () => doc.getElementById("stage")!;
  const wheel = (opts: WheelEventInit = {}) => {
    const ev = new win.WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true, ...opts });
    stage().dispatchEvent(ev);
    return ev;
  };
  const post = async (data: unknown) => {
    win.dispatchEvent(new win.MessageEvent("message", { data }));
  };

  beforeAll(() => {
    dom = new JSDOM(renderIsoMap(buildIsoModel(makeInput()), { embed: true }), { runScripts: "dangerously" });
    doc = dom.window.document;
    win = dom.window;
  });

  afterAll(() => dom.window.close());

  it("marks the document embedded and drops the footer", () => {
    expect(doc.documentElement.classList.contains("embed")).toBe(true);
    expect(doc.querySelector("footer.foot")).toBeNull();
  });

  it("keeps the details panel closed until something is selected", () => {
    expect(doc.documentElement.classList.contains("idle")).toBe(true);
    const core = [...doc.querySelectorAll("#iso .node[role=button]")]
      .find((b) => (b.getAttribute("aria-label") ?? "").startsWith("Core"))!;
    core.dispatchEvent(new win.Event("pointerup", { bubbles: true }));
    core.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
    expect(doc.documentElement.classList.contains("idle")).toBe(false);
    doc.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape" }));
    expect(doc.documentElement.classList.contains("idle")).toBe(true);
  });

  it("leaves a plain wheel to the host page and zooms on Ctrl/⌘ + wheel", () => {
    expect(wheel().defaultPrevented).toBe(false);
    expect(wheel({ ctrlKey: true }).defaultPrevented).toBe(true);
    expect(wheel({ metaKey: true }).defaultPrevented).toBe(true);
  });

  it("zooms on a plain wheel once the host turns wheel zoom on, and follows its theme", async () => {
    await post({ type: "ndx-iso", wheelZoom: true, theme: "dark" });
    expect(wheel().defaultPrevented).toBe(true);
    expect(doc.documentElement.getAttribute("data-theme")).toBe("dark");
    await post({ type: "ndx-iso", wheelZoom: false });
    expect(wheel().defaultPrevented).toBe(false);
  });

  it("ignores messages that are not addressed to it", async () => {
    await post({ type: "something-else", wheelZoom: true });
    expect(wheel().defaultPrevented).toBe(false);
  });

  it("selects the zone a host names with focus, and stays put for an id it does not have", async () => {
    doc.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape" }));
    await post({ type: "ndx-iso", focus: "nowhere" });
    expect(doc.documentElement.classList.contains("idle")).toBe(true);
    await post({ type: "ndx-iso", focus: "db" });
    expect(doc.documentElement.classList.contains("idle")).toBe(false);
    expect(doc.querySelector("#dossier h3")?.textContent).toBe("Db");
    await post({ type: "ndx-iso", focus: "api" });
    expect(doc.querySelector("#dossier h3")?.textContent).toBe("Api");
  });

  const badges = () => [...doc.querySelectorAll("#iso .issue-badge")].filter((b) => b.getAttribute("display") !== "none");

  it("puts a ! on the zones the host marks, critical ones in their own colour, and replaces the set each time", async () => {
    expect(badges()).toHaveLength(0);
    await post({ type: "ndx-iso", issues: { db: "crit", api: "warn", nowhere: "warn", core: "bogus" } });
    expect(badges()).toHaveLength(2);
    expect(badges().filter((b) => b.getAttribute("class")!.includes("crit"))).toHaveLength(1);
    expect(badges().every((b) => b.textContent === "!")).toBe(true);
    await post({ type: "ndx-iso", issues: { core: "warn" } });
    expect(badges()).toHaveLength(1);
    // A message without issues leaves them as they are.
    await post({ type: "ndx-iso", wheelZoom: false });
    expect(badges()).toHaveLength(1);
  });

  it("lights the zones a host names and dims the rest, until it sends lit: null", async () => {
    const lit = () => doc.querySelectorAll("#iso .node.lit").length;
    const unlit = () => doc.querySelectorAll("#iso .node[role=button].unlit").length;
    await post({ type: "ndx-iso", lit: ["db"] });
    expect(lit()).toBe(1);
    expect(unlit()).toBeGreaterThan(0);
    await post({ type: "ndx-iso", lit: null });
    expect(lit()).toBe(0);
    expect(doc.querySelectorAll("#iso .node.unlit").length).toBe(0);
  });
});

describe("iso map telling its host what the user picked", () => {
  let dom: JSDOM;
  let doc: Document;
  let win: JSDOM["window"];
  let sent: Array<[unknown, string]>;

  const block = (name: string) => [...doc.querySelectorAll("#iso .node[role=button]")]
    .find((b) => (b.getAttribute("aria-label") ?? "").startsWith(name))!;
  const selects = () => sent.filter(([m]) => (m as { type?: string }).type === "ndx-iso-select").map(([m]) => m);

  function mountEmbedded(embed: boolean): void {
    dom = new JSDOM(renderIsoMap(buildIsoModel(makeInput()), { embed }), { runScripts: "dangerously" });
    doc = dom.window.document;
    win = dom.window;
    sent = [];
    // As if framed: the frame's parent is the host page.
    Object.defineProperty(win, "parent", { configurable: true, get: () => ({ postMessage: (m: unknown, o: string) => sent.push([m, o]) }) });
  }

  afterEach(() => dom.window.close());

  it("posts the zone a user clicks, and still selects it for details", () => {
    mountEmbedded(true);
    realClick(win, block("Db"));
    expect(selects()).toEqual([{ type: "ndx-iso-select", zone: "db" }]);
    expect(doc.querySelector("#dossier h3")?.textContent).toBe("Db");
  });

  it("posts the zone a user picks with Enter", () => {
    mountEmbedded(true);
    block("Api").dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(selects()).toEqual([{ type: "ndx-iso-select", zone: "api" }]);
  });

  it("does not echo a selection the host made with focus", () => {
    mountEmbedded(true);
    win.dispatchEvent(new win.MessageEvent("message", { data: { type: "ndx-iso", focus: "db" } }));
    expect(doc.querySelector("#dossier h3")?.textContent).toBe("Db");
    expect(selects()).toEqual([]);
  });

  it("posts nothing as a page of its own", () => {
    mountEmbedded(false);
    realClick(win, block("Db"));
    expect(selects()).toEqual([]);
    expect(doc.querySelector("#dossier h3")?.textContent).toBe("Db");
  });
});

describe("iso map focus over areas and sub-zones", () => {
  // Two areas. "web" is both an area and its largest zone; "web-a" has its own
  // sub-zones (a depth-2 zone "web-a-x"); "web-b" is a sub-zone of "web".
  const zone = (id: string, files: string[], extra: Partial<IsoModelInput["zones"][number]> = {}) => ({
    id, name: id.toUpperCase(), description: "", files, entryPoints: [files[0]!], cohesion: 0.8, coupling: 0.2, ...extra,
  });
  const webA = zone("web-a", ["w/a1.ts", "w/a2.ts"], { subZones: [zone("web-a-x", ["w/a1.ts"]), zone("web-a-y", ["w/a2.ts"])] });
  const web = zone("web", ["w/a1.ts", "w/a2.ts", "w/b1.ts", "w/b2.ts", "w/c.ts"], { subZones: [webA, zone("web-b", ["w/b1.ts", "w/b2.ts"])] });
  const files = ["w/a1.ts", "w/a2.ts", "w/b1.ts", "w/b2.ts", "w/c.ts", "c/1.ts", "c/2.ts", "d/1.ts"];
  const input = makeInput({
    zones: [web, zone("other", ["w/c.ts"]), zone("core", ["c/1.ts", "c/2.ts"]), zone("db", ["d/1.ts"])],
    crossings: [{ fromZone: "web", toZone: "core" }],
    files: new Map<string, IsoFileInput>(files.map((f) => [f, { lineCount: 100, kind: "logic" }])),
    areas: [{ id: "web", name: "Web area", zones: ["web", "other"] }, { id: "core", name: "Core area", zones: ["core", "db"] }],
  });

  let win: JSDOM["window"];
  let doc: Document;
  const errors: string[] = [];
  const focus = (id: string) => win.dispatchEvent(new win.MessageEvent("message", { data: { type: "ndx-iso", focus: id } }));
  const crumbs = () => doc.getElementById("crumbs")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const selected = () => doc.querySelector("#dossier h3")?.textContent ?? null;

  beforeAll(() => {
    const model = buildIsoModel(input);
    expect(model.level).toBe("areas");
    const dom = new JSDOM(renderIsoMap(model, { embed: true }), { runScripts: "dangerously" });
    win = dom.window;
    doc = win.document;
    win.addEventListener("error", (e) => errors.push(e.message));
  });

  it("opens the area scene for a zone that shares its area's id, and selects the zone, not the area", () => {
    focus("web");
    expect(crumbs()).toContain("Web area");
    expect(selected()).toBe("WEB");
  });

  it("switches scenes for a zone in another area", () => {
    focus("db");
    expect(crumbs()).toContain("Core area");
    expect(selected()).toBe("DB");
  });

  it("expands the parent for a sub-zone, and every ancestor for a zone two levels down", () => {
    focus("web-b");
    expect(crumbs()).toContain("Web area");
    expect(selected()).toBe("WEB-B");
    focus("db");
    focus("web-a-x");
    expect(crumbs()).toContain("Web area");
    expect(selected()).toBe("WEB-A-X");
  });

  it("marks the block that holds a marked zone, at any depth", () => {
    const shown = () => [...doc.querySelectorAll("#iso .issue-badge")].filter((b) => b.getAttribute("display") !== "none").length;
    focus("web");
    win.dispatchEvent(new win.MessageEvent("message", { data: { type: "ndx-iso", issues: { "web-a-x": "warn" } } }));
    expect(shown()).toBeGreaterThan(0);
    win.dispatchEvent(new win.MessageEvent("message", { data: { type: "ndx-iso", issues: {} } }));
    expect(shown()).toBe(0);
  });

  it("takes no message from a window other than the page that frames it", () => {
    focus("db");
    const stranger = new JSDOM("").window;
    win.dispatchEvent(new win.MessageEvent("message", { data: { type: "ndx-iso", focus: "web" }, source: stranger as unknown as MessageEventSource }));
    expect(crumbs()).toContain("Core area");
    expect(selected()).toBe("DB");
    stranger.close();
  });

  it("stays in its scene for an id the map does not draw, a prototype key included, and selects nothing rather than the last zone", () => {
    for (const id of ["nowhere", "constructor", "__proto__", "toString"]) {
      focus("db");
      expect(selected(), id).toBe("DB");
      focus(id);
      expect(crumbs(), id).toContain("Core area");
      expect(selected(), id).not.toBe("DB");
      expect(doc.documentElement.classList.contains("idle"), id).toBe(true);
    }
    expect(errors).toEqual([]);
  });
});

describe("iso map zoom rate", () => {
  /** Zoom level after one wheel event from the fitted view. */
  function zoomAfter(init: WheelEventInit): number {
    const dom = new JSDOM(renderIsoMap(buildIsoModel(makeInput())), { runScripts: "dangerously" });
    const d = dom.window.document;
    d.getElementById("stage")!.dispatchEvent(new dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, ...init }));
    const m = /scale\(([\d.]+)\)/.exec(d.getElementById("camera")?.getAttribute("transform") ?? "");
    dom.window.close();
    return m ? Number(m[1]) : NaN;
  }

  it("zooms a trackpad pinch much harder than the old single rate", () => {
    // A pinch: ctrlKey with a small delta. The old rate gave exp(0.0016 × 8) ≈ 1.013.
    expect(zoomAfter({ deltaY: -8, ctrlKey: true })).toBeGreaterThan(1.09);
  });

  it("zooms a ⌘ + wheel notch a little more than before", () => {
    // The old rate gave exp(0.0016 × 100) ≈ 1.17.
    const k = zoomAfter({ deltaY: -100, metaKey: true });
    expect(k).toBeGreaterThan(1.2);
    expect(k).toBeLessThan(1.4);
  });

  it("never zooms more than 2× in one event", () => {
    expect(zoomAfter({ deltaY: -2000, metaKey: true })).toBeLessThanOrEqual(2);
  });
});

describe("iso map standalone page", () => {
  it("still zooms on a plain wheel and keeps its footer", () => {
    const dom = new JSDOM(renderIsoMap(buildIsoModel(makeInput())), { runScripts: "dangerously" });
    const d = dom.window.document;
    const ev = new dom.window.WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
    d.getElementById("stage")!.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(d.querySelector("footer.foot")).not.toBeNull();
    expect(d.documentElement.classList.contains("embed")).toBe(false);
    dom.window.close();
  });
});
