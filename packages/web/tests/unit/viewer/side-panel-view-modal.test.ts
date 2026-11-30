// @vitest-environment jsdom
/**
 * A side panel's full-screen control opens its view in a modal over the
 * current page instead of navigating: a click outside or Escape closes it and
 * leaves the page as it was, focus is trapped while open and restored after,
 * and the view's standalone page keeps resolving as a deep link.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { StagePage } from "../../../src/viewer/views/stage-pages.js";
import { STAGES } from "../../../src/viewer/views/stages.js";
import { buildValidViews } from "../../../src/shared/index.js";
import type { NavigateTo, ViewId } from "../../../src/viewer/types.js";

describe("side panel full-screen modal", () => {
  let root: HTMLDivElement;
  let navigateTo: ReturnType<typeof vi.fn<NavigateTo>>;

  beforeEach(async () => {
    root = document.createElement("div");
    document.body.appendChild(root);
    navigateTo = vi.fn<NavigateTo>();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response));
    await act(async () => {
      render(h("div", null,
        h("button", { type: "button", class: "outside" }, "Behind"),
        h(StagePage, {
          stage: "plan",
          validViews: buildValidViews(null),
          navigateTo,
          renderView: (view: ViewId) => h("div", { class: "rendered-view", "data-rendered": view },
            h("button", { type: "button", class: "view-first" }, "First"),
            h("button", { type: "button", class: "view-last" }, "Last")),
          renderSidePanel: (p) => h("div", { "data-side": p.id }, h("button", { type: "button" }, "In panel")),
        }),
      ), root);
    });
    // Project status answers after mount; let it land inside act.
    for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); });
  });

  afterEach(() => {
    act(() => { render(null, root); });
    root.remove();
    vi.unstubAllGlobals();
  });

  const tab = () => root.querySelector<HTMLButtonElement>('.stage-side-tab[data-panel="plan-health"]')!;
  const fullScreen = () => root.querySelector<HTMLButtonElement>(".stage-side-open")!;
  const modal = () => root.querySelector<HTMLElement>(".side-view-modal");
  const openModal = () => {
    act(() => { tab().click(); });
    fullScreen().focus();
    act(() => { fullScreen().click(); });
  };

  it("opens the panel's view in a modal over the page rather than navigating", () => {
    openModal();
    expect(navigateTo).not.toHaveBeenCalled();
    expect(modal()?.getAttribute("role")).toBe("dialog");
    expect(modal()?.getAttribute("aria-modal")).toBe("true");
    expect(modal()?.querySelector('.rendered-view[data-rendered="validation"]')).not.toBeNull();
    // The page and its panel stay mounted underneath.
    expect(root.querySelector(".stage-page-main")).not.toBeNull();
    expect(root.querySelector(".stage-side-panel")).not.toBeNull();
    expect(document.activeElement?.classList.contains("side-view-modal-title")).toBe(true);
  });

  it("closes on a click outside and returns focus to the control, with the panel still open", () => {
    openModal();
    act(() => { root.querySelector<HTMLElement>(".side-view-modal-scrim")!.click(); });
    expect(modal()).toBeNull();
    expect(root.querySelector(".stage-side-panel")).not.toBeNull();
    expect(document.activeElement).toBe(fullScreen());
  });

  it("closes on Escape alone, leaving the panel open; a second Escape closes the panel", () => {
    openModal();
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(modal()).toBeNull();
    expect(root.querySelector(".stage-side-panel")).not.toBeNull();
    expect(document.activeElement).toBe(fullScreen());
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector(".stage-side-panel")).toBeNull();
  });

  it("traps focus: Tab wraps at the ends, and focus that lands behind it comes back", () => {
    openModal();
    const last = modal()!.querySelector<HTMLButtonElement>(".view-last")!;
    last.focus();
    act(() => { modal()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(modal()!.querySelector(".side-view-modal-page"));
    act(() => { modal()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(last);
    act(() => { root.querySelector<HTMLButtonElement>(".outside")!.focus(); });
    expect(document.activeElement?.classList.contains("side-view-modal-title")).toBe(true);
    // The panel behind is not a way out either.
    act(() => { root.querySelector<HTMLButtonElement>(".stage-side-close")!.focus(); });
    expect(document.activeElement?.classList.contains("side-view-modal-title")).toBe(true);
  });

  it("still reaches the standalone page from the modal", () => {
    openModal();
    act(() => { root.querySelector<HTMLButtonElement>(".side-view-modal-page")!.click(); });
    expect(navigateTo).toHaveBeenCalledWith("validation");
    expect(modal()).toBeNull();
    expect(root.querySelector(".stage-side-panel")).toBeNull();
  });

  it("every side panel's view is still a valid deep-link target", () => {
    const valid = buildValidViews(null);
    const views = Object.values(STAGES).flatMap((s) => (s.sidePanels ?? []).map((p) => p.view));
    expect(views.length).toBeGreaterThan(0);
    for (const view of views) expect(valid.has(view)).toBe(true);
  });
});
