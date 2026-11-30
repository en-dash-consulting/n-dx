// @vitest-environment jsdom
/**
 * Outside the open detail panel, items show their stored short title (ten
 * words or fewer); an item without one shows its full title, never a cut of
 * it and never the summary. The detail panel keeps the full title. The
 * viewer's rule and its ten-word bound are twins of rex's, and this file
 * holds each pair to the same output.
 */
import { describe, it, expect } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { deriveShortTitle as rexDerive, displayTitle as rexDisplayTitle } from "@n-dx/rex";
import { deriveShortTitle, MAX_SHORT_TITLE_WORDS } from "../../../src/viewer/components/short-title.js";
import { displayTitle, titleTooltip } from "../../../src/viewer/components/impact-tags.js";
import { RexTaskLink } from "../../../src/viewer/components/rex-task-link.js";
import { TaskDetail } from "../../../src/viewer/components/prd-tree/task-detail.js";
import type { PRDItemData } from "../../../src/viewer/components/prd-tree/types.js";
import { AreaCards } from "../../../src/viewer/views/area-cards.js";
import { AREA_DETAIL_FIXTURE } from "../../fixtures/v2-product-map.js";

const LONG = "Add the Apple Pay button to the Safari checkout page for returning shoppers on mobile";

describe("the viewer's short-title truncation", () => {
  it("matches rex's deriveShortTitle", () => {
    const samples = [
      LONG,
      "Short title",
      "  spaced   out    words  ",
      "one two three four five six seven eight nine ten, eleven",
      "one two three four five six seven eight nine — ten eleven",
      "",
      "a b c d e f g h i j",
      "a b c d e f g h i j k",
    ];
    for (const s of samples) expect(deriveShortTitle(s)).toBe(rexDerive(s));
  });

  it("never runs past ten words", () => {
    expect(deriveShortTitle(LONG).split(/\s+/).length).toBeLessThanOrEqual(MAX_SHORT_TITLE_WORDS);
  });
});

describe("displayTitle", () => {
  it("shows the stored short title", () => {
    expect(displayTitle({ title: LONG, shortTitle: "Apple Pay on Safari" })).toBe("Apple Pay on Safari");
  });

  it("falls back to the full title: never a ten-word cut of it, never the summary", () => {
    expect(displayTitle({ title: LONG, summary: "Lets shoppers pay with one tap." })).toBe(LONG);
    expect(displayTitle({ title: "Fix login", summary: "Lets people sign in again." })).toBe("Fix login");
  });

  it("matches rex's displayTitle", () => {
    const samples = [
      { title: LONG },
      { title: LONG, shortTitle: "Apple Pay on Safari" },
      { title: LONG, shortTitle: "   " },
      { title: LONG, shortTitle: `  ${LONG}  ` },
      { title: "Fix login", shortTitle: " Login " },
      { title: "Fix login" },
    ];
    for (const item of samples) expect(displayTitle(item)).toBe(rexDisplayTitle(item));
  });

  it("bounds a stored short title written before the ten-word rule", () => {
    expect(displayTitle({ title: "T", shortTitle: LONG })).toBe(deriveShortTitle(LONG));
  });

  it("reads an item with no short title (null, blank or absent) without error", () => {
    expect(displayTitle({ title: "Fix login", shortTitle: null })).toBe("Fix login");
    expect(displayTitle({ title: "Fix login", shortTitle: "  " })).toBe("Fix login");
    expect(displayTitle({ title: LONG, shortTitle: null })).toBe(LONG);
  });

  it("puts the full title in the tooltip only when something else is shown", () => {
    expect(titleTooltip({ title: LONG, shortTitle: "Apple Pay" })).toBe(LONG);
    expect(titleTooltip({ title: LONG })).toBeUndefined();
    expect(titleTooltip({ title: "Fix login" })).toBeUndefined();
  });
});

describe("surfaces", () => {
  it("a task link shows the short title, else the full title, and keeps the full title as its tooltip", () => {
    const root = document.createElement("div");
    act(() => { render(h(RexTaskLink, { task: { id: "t1", title: LONG, status: "pending" } }), root); });
    expect(root.querySelector(".rex-task-link-title")?.textContent).toBe(LONG);
    expect(root.querySelector(".rex-task-link")?.getAttribute("title")).toContain(LONG);
    act(() => { render(h(RexTaskLink, { task: { id: "t1", title: LONG, shortTitle: "Apple Pay", status: "pending" } }), root); });
    expect(root.querySelector(".rex-task-link-title")?.textContent).toBe("Apple Pay");
    act(() => { render(null, root); });
  });

  it("a task link's context menu names the task as the link does", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const open = (task: { id: string; title: string; shortTitle?: string; status: string }) => {
      act(() => { render(h(RexTaskLink, { task }), root); });
      act(() => { root.querySelector(".rex-task-link")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
      return document.querySelector(".rex-context-menu-title");
    };
    const named = open({ id: "t1", title: LONG, shortTitle: "Apple Pay", status: "pending" });
    expect(named?.textContent).toBe("Apple Pay");
    expect(named?.getAttribute("title")).toBe(LONG);
    act(() => { render(null, root); });
    expect(open({ id: "t2", title: LONG, status: "pending" })?.textContent).toBe(LONG);
    act(() => { render(null, root); });
    root.remove();
  });

  it("an area's change lists show the short title, with the full title as the tooltip", () => {
    const root = document.createElement("div");
    act(() => {
      render(h(AreaCards, {
        area: {
          ...AREA_DETAIL_FIXTURE,
          inbox: [],
          code: [],
          openChanges: [
            { id: "c1", title: LONG, stage: "ready" },
            { id: "c2", title: LONG, shortTitle: "Apple Pay", stage: "ready" },
          ],
          recentlyApplied: [{ id: "a1", title: LONG, shortTitle: "Apple Pay shipped" }],
        },
        onOpenChange: () => {},
      }), root);
    });
    const moving = [...root.querySelectorAll<HTMLElement>('[data-card="moving"] .ch-change-link')];
    expect(moving.map((el) => el.textContent)).toEqual([LONG, "Apple Pay"]);
    // The tooltip is only for a row that shows something other than the title.
    expect(moving.map((el) => el.getAttribute("title"))).toEqual([null, LONG]);
    expect(root.querySelector('[data-card="applied"] .area-card-title-text')?.textContent).toBe("Apple Pay shipped");
    act(() => { render(null, root); });
  });

  it("the open detail panel shows the full title", () => {
    const item: PRDItemData = { id: "t1", title: LONG, status: "pending", level: "task" };
    const root = document.createElement("div");
    act(() => { render(h(TaskDetail, { item, allItems: [item] }), root); });
    expect(root.querySelector(".task-title-display")?.textContent).toContain(LONG);
    act(() => { render(null, root); });
  });
});
