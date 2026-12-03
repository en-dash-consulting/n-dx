/**
 * The Workflow settings page lays its fields out as a responsive grid of
 * compact cards (hench-config.css, cli-timeout.css): several columns on a
 * desktop, one at phone width, never wider than the screen. A tag list spans
 * the full row. The single-column layout it replaced is put back by an
 * injected rule to measure how much vertical scrolling the grid saves.
 */

import { test, expect, type Page } from "@playwright/test";
import {
  createFixtureProject,
  cleanupFixtureProject,
  startDashboard,
  stopDashboardAndWait,
  type FixtureProject,
  type RunningDashboard,
} from "./helpers/fixture-project.js";

const GRIDS = ".hench-config-fields, .ct-field-list";

let fixture: FixtureProject;
let dashboard: RunningDashboard;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  fixture = await createFixtureProject();
  dashboard = await startDashboard(fixture.dir);
});

test.afterAll(async () => {
  await stopDashboardAndWait(dashboard.proc);
  await cleanupFixtureProject(fixture.dir);
});

async function openWorkflow(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto(`${dashboard.baseUrl}/workflow`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".hench-config-field").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".ct-field").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

/** Distinct column offsets used by the cards in each field grid. */
function columnsPerGrid(page: Page): Promise<number[]> {
  return page.evaluate((sel) => Array.from(document.querySelectorAll(sel)).map((grid) => {
    const lefts = new Set(Array.from(grid.children).map((c) => Math.round(c.getBoundingClientRect().left)));
    return lefts.size;
  }), GRIDS);
}

test("fields form a multi-column grid at 1440x900 and the page is much shorter", async ({ page }) => {
  await openWorkflow(page, 1440, 900);

  const columns = await columnsPerGrid(page);
  expect(Math.max(...columns), `columns per grid: ${columns}`).toBeGreaterThanOrEqual(2);

  // A tag list spans its grid's full width.
  const wide = await page.evaluate(() => {
    const field = document.querySelector(".hench-config-field--wide");
    if (!field) return null;
    return { field: field.getBoundingClientRect().width, grid: field.parentElement!.getBoundingClientRect().width };
  });
  if (wide) expect(wide.field).toBeCloseTo(wide.grid, 0);

  const height = () => page.evaluate(() => document.querySelector(".workflow-container")!.getBoundingClientRect().height);
  const grid = await height();
  await page.addStyleTag({ content: `${GRIDS} { display: flex !important; flex-direction: column !important; }` });
  const singleColumn = await height();
  expect(grid, `grid ${grid}px vs single column ${singleColumn}px`).toBeLessThan(singleColumn * 0.8);
});

for (const theme of ["light", "dark"] as const) {
  test(`one column and no sideways scroll at 390px (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("sv-theme", t), theme);
    await openWorkflow(page, 390, 844);

    const columns = await columnsPerGrid(page);
    expect(Math.max(...columns), `columns per grid: ${columns}`).toBe(1);

    const m = await page.evaluate((sel) => {
      const content = document.querySelector(".settings-overlay-content") as HTMLElement | null;
      const cards = Array.from(document.querySelectorAll(`${sel.split(",").map((s) => `${s.trim()} > *`).join(",")}`));
      return {
        document: document.documentElement.scrollWidth - window.innerWidth,
        content: content ? content.scrollWidth - content.clientWidth : 0,
        cardRight: Math.max(...cards.map((c) => c.getBoundingClientRect().right)),
        viewport: window.innerWidth,
      };
    }, GRIDS);
    const at = JSON.stringify(m);
    expect(m.document, at).toBeLessThanOrEqual(0);
    expect(m.content, at).toBeLessThanOrEqual(0);
    expect(m.cardRight, at).toBeLessThanOrEqual(m.viewport);
  });
}

// A long description shows two lines in its card and the whole text once the
// card is being edited, so a keyboard user reaches all of it.
test("a long field description is clamped to two lines and unclamps while its card has focus", async ({ page }) => {
  await openWorkflow(page, 1440, 900);
  const clamped = await page.evaluate(() => {
    const descs = Array.from(document.querySelectorAll<HTMLElement>(".hench-config-field-desc, .ct-field-desc"));
    const i = descs.findIndex((d) => d.scrollHeight > d.clientHeight + 1);
    if (i < 0) return null;
    descs[i]!.setAttribute("data-probe", "clamped");
    return { lines: getComputedStyle(descs[i]!).webkitLineClamp };
  });
  expect(clamped, "no description is clamped at 1440px").not.toBeNull();
  expect(clamped!.lines).toBe("2");

  const desc = page.locator('[data-probe="clamped"]');
  const card = desc.locator("xpath=ancestor::div[contains(@class,'hench-config-field') or contains(@class,'ct-field')][1]");
  await card.locator("input, select, textarea, button").first().focus();
  await expect.poll(() => desc.evaluate((d) => d.scrollHeight - d.clientHeight)).toBeLessThanOrEqual(1);
});
