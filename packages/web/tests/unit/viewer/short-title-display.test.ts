// @vitest-environment jsdom
/**
 * Outside the open detail panel, items show a short title of ten words or
 * fewer: the stored one, else the title cut to ten words — never the summary.
 * The detail panel keeps the full title. The viewer's truncation is the twin
 * of rex's, and this file holds the two to the same output.
 */
import { describe, it, expect } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { deriveShortTitle as rexDerive } from "@n-dx/rex";
import { deriveShortTitle, MAX_SHORT_TITLE_WORDS } from "../../../src/viewer/components/short-title.js";
import { displayTitle, titleTooltip } from "../../../src/viewer/components/impact-tags.js";
import { RexTaskLink } from "../../../src/viewer/components/rex-task-link.js";
import { TaskDetail } from "../../../src/viewer/components/prd-tree/task-detail.js";
import type { PRDItemData } from "../../../src/viewer/components/prd-tree/types.js";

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

  it("falls back to the title cut to ten words, never the summary", () => {
    expect(displayTitle({ title: LONG, summary: "Lets shoppers pay with one tap." })).toBe("Add the Apple Pay button to the Safari checkout page…");
    expect(displayTitle({ title: "Fix login", summary: "Lets people sign in again." })).toBe("Fix login");
  });

  it("bounds a stored short title written before the ten-word rule", () => {
    expect(displayTitle({ title: "T", shortTitle: LONG })).toBe(deriveShortTitle(LONG));
  });

  it("reads an item with no short title (null, blank or absent) without error", () => {
    expect(displayTitle({ title: "Fix login", shortTitle: null })).toBe("Fix login");
    expect(displayTitle({ title: "Fix login", shortTitle: "  " })).toBe("Fix login");
  });

  it("puts the full title in the tooltip only when something else is shown", () => {
    expect(titleTooltip({ title: LONG })).toBe(LONG);
    expect(titleTooltip({ title: "Fix login" })).toBeUndefined();
  });
});

describe("surfaces", () => {
  it("a task link shows the short title and keeps the full title as its tooltip", () => {
    const root = document.createElement("div");
    act(() => { render(h(RexTaskLink, { task: { id: "t1", title: LONG, status: "pending" } }), root); });
    expect(root.querySelector(".rex-task-link-title")?.textContent).toBe(deriveShortTitle(LONG));
    expect(root.querySelector(".rex-task-link")?.getAttribute("title")).toContain(LONG);
    act(() => { render(h(RexTaskLink, { task: { id: "t1", title: LONG, shortTitle: "Apple Pay", status: "pending" } }), root); });
    expect(root.querySelector(".rex-task-link-title")?.textContent).toBe("Apple Pay");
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
