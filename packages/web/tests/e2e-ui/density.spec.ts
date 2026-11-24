/**
 * The S / M / L density control changes what is on screen.
 *
 * It writes `data-density` on the root element, and tokens.css rescales the
 * shared type, spacing and tile tokens under it. This spec switches density
 * on one rendered page (as the control does) and measures the same elements
 * each time: text, tile header padding, the tile grid's gap and track, and
 * the document's width, which must stay within the viewport.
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

let fixture: FixtureProject;
let dashboard: RunningDashboard;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  fixture = await createFixtureProject({ sources: true });
  dashboard = await startDashboard(fixture.dir);
});

test.afterAll(async () => {
  await stopDashboardAndWait(dashboard.proc);
  await cleanupFixtureProject(fixture.dir);
});

interface Measure {
  fonts: number[];
  headPadding: number;
  tileGap: number;
  tileUnit: number;
  overflow: number;
}

/** Set the density as the control does, then measure the same nodes. */
async function measureAt(page: Page, density: string): Promise<Measure> {
  return page.evaluate(async (d) => {
    document.documentElement.setAttribute("data-density", d);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const px = (v: string) => parseFloat(v) || 0;
    const nodes = Array.from(document.querySelectorAll("#app *")).slice(0, 2000);
    const grid = document.querySelector(".stage-tiles")!;
    const tile = document.querySelector(".stage-tile")!;
    return {
      fonts: nodes.map((n) => px(getComputedStyle(n).fontSize)),
      headPadding: px(getComputedStyle(document.querySelector(".stage-tile-head")!).paddingLeft),
      tileGap: px(getComputedStyle(grid).columnGap),
      tileUnit: px(getComputedStyle(grid).gridAutoRows),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  }, density);
}

for (const width of [1280, 390]) {
  test(`small, medium and large change type, spacing and tile rows at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${dashboard.baseUrl}/work`, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".stage-tile-head").first()).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState("networkidle");

    const medium = await measureAt(page, "medium");
    const small = await measureAt(page, "small");
    const large = await measureAt(page, "large");

    // The same nodes, in the same order: count those whose text resized.
    const smaller = small.fonts.filter((f, i) => f < medium.fonts[i]!).length;
    const larger = large.fonts.filter((f, i) => f > medium.fonts[i]!).length;
    expect(smaller, "text that shrinks at small density").toBeGreaterThan(20);
    expect(larger, "text that grows at large density").toBeGreaterThan(20);

    expect(small.headPadding).toBeLessThan(medium.headPadding);
    expect(large.headPadding).toBeGreaterThan(medium.headPadding);
    expect(medium.tileGap).toBe(20);
    expect(small.tileGap).toBeLessThan(medium.tileGap);
    expect(large.tileGap).toBeGreaterThan(medium.tileGap);
    expect(medium.tileUnit).toBe(4);
    expect(small.tileUnit).toBeLessThan(medium.tileUnit);
    expect(large.tileUnit).toBeGreaterThan(medium.tileUnit);

    for (const m of [small, medium, large]) expect(m.overflow, "the page scrolls sideways").toBeLessThanOrEqual(0);
  });
}

// A tile shorter than its configured size spans just the tracks its content
// needs (useFitTracks). The track and gap scale with density, so the fit must
// use the live values: measured with medium's 4px / 20px at small density, a
// tile comes out short and clips its content; at large, it gapes.
for (const density of ["small", "large"] as const) {
  test(`fitted stage tiles hug their content after switching to ${density}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${dashboard.baseUrl}/work`, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".stage-tile--fit").first()).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState("networkidle");

    await page.evaluate((d) => document.documentElement.setAttribute("data-density", d), density);
    const fits = () => page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>(".stage-tile--fit")).map((tile) => {
      const body = tile.querySelector<HTMLElement>(".stage-tile-body")!;
      const style = getComputedStyle(body);
      let bottom = body.getBoundingClientRect().top + parseFloat(style.paddingTop);
      for (const child of Array.from(body.children)) {
        const box = child.getBoundingClientRect();
        if (box.height > 0) bottom = Math.max(bottom, box.bottom + (parseFloat(getComputedStyle(child).marginBottom) || 0));
      }
      return {
        tile: tile.dataset.tile,
        // Space between the content's end and the tile's inner bottom edge.
        slack: tile.getBoundingClientRect().bottom - parseFloat(getComputedStyle(tile).borderBottomWidth) - bottom - parseFloat(style.paddingBottom),
        unit: parseFloat(getComputedStyle(tile.parentElement!).gridAutoRows),
      };
    }));
    // The fit settles a frame or two after the restyle.
    await expect.poll(async () => {
      const all = await fits();
      return all.length > 0 && all.every((f) => f.slack >= -1 && f.slack <= f.unit + 1);
    }, { timeout: 5_000 }).toBe(true);
  });
}
