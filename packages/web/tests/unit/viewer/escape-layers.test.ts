// @vitest-environment jsdom
/**
 * Escape closes the topmost dashboard layer only: a Reorganize slide-out
 * opened inside the Work page's PRD tools side panel, or inside a full-screen
 * tile, closes alone, and the next Escape closes the layer under it.
 *
 * @see src/viewer/components/use-escape-key.ts
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { StageSidePanels } from "../../../src/viewer/views/stage-side-panels.js";
import { TileGrid } from "../../../src/viewer/views/stage-tiles.js";
import { PrdQuickActions } from "../../../src/viewer/views/rex-dashboard.js";
import { useEscapeKey } from "../../../src/viewer/components/use-escape-key.js";
import { DetailPanel } from "../../../src/viewer/components/detail-panel.js";
import { DeleteConfirmation } from "../../../src/viewer/components/prd-tree/delete-confirmation.js";
import { ZoneSlideout } from "../../../src/viewer/components/zone-slideout.js";
import type { StageSidePanel, StageTile } from "../../../src/viewer/views/stages.js";

let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    String(url).startsWith("/api/rex/reorganize") ? { proposals: [], structural: { proposals: [] }, llm: [] } : {},
  ), { status: 200, headers: { "Content-Type": "application/json" } })));
});

afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  vi.unstubAllGlobals();
});

/** A real key press: it starts at the focused element and bubbles to the window. */
function pressEscape(): void {
  act(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
}

const reorganize = () => root.querySelector(".reorg-panel");
const openReorganize = () => act(() => {
  [...root.querySelectorAll<HTMLButtonElement>(".rex-dash-action-btn")].find((b) => b.textContent!.startsWith("Reorganize"))!.click();
});

describe("Escape and nested layers", () => {
  it("closes the Reorganize slide-out inside the PRD tools side panel first, then the panel", () => {
    const panels: StageSidePanel[] = [{ id: "prd-tools", label: "PRD tools", title: "PRD tools", blurb: "b", view: "prd", panel: "prd-tools" }];
    function Page() {
      const [openId, setOpenId] = useState<string | null>("prd-tools");
      return h(StageSidePanels, {
        stage: "work", panels, openId, onToggle: setOpenId, navigateTo: vi.fn(),
        renderPanel: () => h(PrdQuickActions, { navigateTo: vi.fn() }),
      });
    }
    act(() => { render(h(Page, null), root); });
    const sidePanel = () => root.querySelector(".stage-side-panel");
    expect(sidePanel()).not.toBeNull();
    openReorganize();
    expect(reorganize()).not.toBeNull();

    pressEscape();
    expect(reorganize()).toBeNull();
    expect(sidePanel()).not.toBeNull();

    pressEscape();
    expect(sidePanel()).toBeNull();
  });

  it("closes the Reorganize slide-out inside a full-screen tile first, then the tile", () => {
    const tiles: StageTile[] = [{ view: "prd", panel: "prd-tools", title: "PRD tools" }];
    act(() => {
      render(h(TileGrid, {
        stage: "work",
        tiles,
        tabsOf: (t) => [{ view: t.view }],
        renderView: () => null,
        renderPanel: (_p, opened) => (opened ? h(PrdQuickActions, { navigateTo: vi.fn() }) : h("p", null, "PRD tools")),
        renderSummary: () => null,
      }), root);
    });
    const fullScreen = () => root.querySelector(".stage-tile-fullscreen");
    act(() => { root.querySelector<HTMLButtonElement>('[data-tile="prd-tools"] .stage-tile-head')!.click(); });
    expect(fullScreen()).not.toBeNull();
    openReorganize();
    expect(reorganize()).not.toBeNull();

    pressEscape();
    expect(reorganize()).toBeNull();
    expect(fullScreen()).not.toBeNull();

    pressEscape();
    expect(fullScreen()).toBeNull();
  });

  it("keeps a layer's place when its handler changes on a re-render", () => {
    const outer = vi.fn();
    const inner = vi.fn();
    let rerender!: () => void;
    function Outer({ children }: { children?: preact.ComponentChildren }) {
      const [n, setN] = useState(0);
      rerender = () => setN((x) => x + 1);
      // A fresh closure every render, as most callers pass.
      useEscapeKey(true, () => outer(n));
      return h("div", null, children);
    }
    function Inner() {
      useEscapeKey(true, inner);
      return null;
    }
    act(() => { render(h(Outer, null), root); });
    act(() => { render(h(Outer, null, h(Inner, null)), root); });
    act(() => { rerender(); });
    pressEscape();
    expect(inner).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
  });

  it("leaves every layer open when a handler nearer the target already took the Escape", () => {
    const onEscape = vi.fn();
    function Layer() {
      useEscapeKey(true, onEscape);
      return h("input", { onKeyDown: (e: KeyboardEvent) => { if (e.key === "Escape") e.preventDefault(); } });
    }
    act(() => { render(h(Layer, null), root); });
    root.querySelector("input")!.focus();
    pressEscape();
    expect(onEscape).not.toHaveBeenCalled();
  });
});

describe("Escape and the layers that used to keep their own listeners", () => {
  const tiles: StageTile[] = [{ view: "prd", panel: "prd-tools", title: "PRD tools" }];
  /** A full-screen tile whose content opens `layer` from a button, beside an optional page-level layer. */
  function TileWith({ inner, beside }: { inner: (close: () => void) => preact.ComponentChild; beside?: (close: () => void) => preact.ComponentChild }) {
    const [innerOpen, setInnerOpen] = useState(false);
    const [besideOpen, setBesideOpen] = useState(false);
    return h("div", null,
      h(TileGrid, {
        stage: "work",
        tiles,
        tabsOf: (t) => [{ view: t.view }],
        renderView: () => null,
        renderPanel: (_p, opened) => opened
          ? h("div", null,
              h("button", { class: "open-inner", onClick: () => setInnerOpen(true) }, "inner"),
              h("button", { class: "open-beside", onClick: () => setBesideOpen(true) }, "beside"),
              innerOpen ? inner(() => setInnerOpen(false)) : null)
          : h("p", null, "PRD tools"),
        renderSummary: () => null,
      }),
      beside && besideOpen ? beside(() => setBesideOpen(false)) : null,
    );
  }
  const fullScreen = () => root.querySelector(".stage-tile-fullscreen");
  const openTile = () => act(() => { root.querySelector<HTMLButtonElement>('[data-tile="prd-tools"] .stage-tile-head')!.click(); });
  const press = (cls: string) => act(() => { root.querySelector<HTMLButtonElement>(cls)!.click(); });

  it("closes the detail panel opened from a full-screen tile first, then the tile", () => {
    act(() => {
      render(h(TileWith, {
        inner: () => null,
        beside: (close) => h(DetailPanel, { detail: { type: "generic" as const, title: "Task" }, onClose: close }),
      }), root);
    });
    openTile();
    press(".open-beside");
    expect(root.querySelector(".detail-panel")).not.toBeNull();

    pressEscape();
    expect(root.querySelector(".detail-panel")).toBeNull();
    expect(fullScreen()).not.toBeNull();

    pressEscape();
    expect(fullScreen()).toBeNull();
  });

  it("closes a delete confirmation inside a full-screen tile alone", () => {
    const item = { id: "t1", title: "Task", level: "task", status: "pending" } as unknown as Parameters<typeof DeleteConfirmation>[0]["item"];
    act(() => {
      render(h(TileWith, { inner: (close) => h(DeleteConfirmation, { item, onConfirm: async () => {}, onCancel: close }) }), root);
    });
    openTile();
    press(".open-inner");
    expect(root.querySelector(".delete-modal")).not.toBeNull();

    pressEscape();
    expect(root.querySelector(".delete-modal")).toBeNull();
    expect(fullScreen()).not.toBeNull();
  });

  it("closes a zone slide-out inside a full-screen tile alone", () => {
    const zone = { id: "z1", name: "Zone", description: "", files: [], entryPoints: [], cohesion: 1, coupling: 0 } as unknown as Parameters<typeof ZoneSlideout>[0]["zone"] & object;
    act(() => {
      render(h(TileWith, { inner: (close) => h(ZoneSlideout, { zone, crossings: [], allZones: [zone], onClose: close }) }), root);
    });
    openTile();
    press(".open-inner");
    expect(root.querySelector(".zone-slideout")).not.toBeNull();

    pressEscape();
    expect(root.querySelector(".zone-slideout")).toBeNull();
    expect(fullScreen()).not.toBeNull();
  });
});
