/**
 * Stage pages at phone width (390 px).
 *
 * The document must not be wider than the viewport on any stage page, and the
 * chrome that used to push it wider stays on screen and clickable: the bottom
 * bar's controls (theme, FAQ, Commands) and the Live tab, which stays pinned
 * at the end of the tab strip while the stage tabs scroll beneath it (shell.css,
 * the 560 px tier). `main` clips overflow, so it is measured too: content cut
 * off inside it does not widen the document but is just as unreachable.
 * Every density (S / M / L, tokens.css) is checked: large spacing must not
 * push a page wider either.
 */

import { test, expect } from "@playwright/test";
import {
  createFixtureProject,
  cleanupFixtureProject,
  startDashboard,
  stopDashboardAndWait,
  type FixtureProject,
  type RunningDashboard,
} from "./helpers/fixture-project.js";

const WIDTH = 390;
const STAGES = ["analyze", "plan", "work", "tune", "live"] as const;
const DENSITIES = ["small", "medium", "large"] as const;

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

for (const density of DENSITIES) for (const stage of STAGES) {
  test(`${stage} does not scroll sideways at ${WIDTH}px (${density} density)`, async ({ page }) => {
    await page.addInitScript((d) => localStorage.setItem("ndx.ui.density", d), density);
    await page.setViewportSize({ width: WIDTH, height: 844 });
    await page.goto(`${dashboard.baseUrl}/${stage}`, { waitUntil: "domcontentloaded" });
    await expect(page.locator('nav[aria-label="View navigation"]')).toHaveCount(1, { timeout: 15_000 });
    await expect(page.locator(".bottombar-controls")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-density", density);
    // The git chip fills in after its fetch and widens the bar; measure after.
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready);

    const m = await page.evaluate(() => {
      const right = (sel: string) => document.querySelector(sel)!.getBoundingClientRect().right;
      const main = document.querySelector("main") as HTMLElement;
      const tabs = document.querySelector(".topnav-tabs")!.getBoundingClientRect();
      const live = document.querySelector(".topnav-tab-live")!.getBoundingClientRect();
      return {
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
        main: main.scrollWidth - main.clientWidth,
        controls: right(".bottombar-controls"),
        commands: right(".bottombar-commands"),
        live: { left: live.left, right: live.right, tabsLeft: tabs.left, tabsRight: tabs.right },
      };
    });
    const at = JSON.stringify(m);

    expect(m.document, `the page scrolls sideways: ${at}`).toBeLessThanOrEqual(m.viewport);
    expect(m.main, `content is cut off at the right of the page: ${at}`).toBeLessThanOrEqual(0);
    expect(m.controls, `the bottom bar controls run off the screen: ${at}`).toBeLessThanOrEqual(m.viewport);
    expect(m.commands).toBeLessThanOrEqual(m.viewport);
    expect(m.live.left, `the Live tab is scrolled out of the tab strip: ${at}`).toBeGreaterThanOrEqual(m.live.tabsLeft);
    expect(m.live.right).toBeLessThanOrEqual(Math.min(m.live.tabsRight, m.viewport));

    // Usable, not just on screen: the Commands button opens its sheet and Live navigates.
    await page.getByRole("button", { name: "Commands", exact: true }).click();
    await expect(page.locator(".bottombar-commands")).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("button", { name: "Commands", exact: true }).click();
    if (stage !== "live") {
      await page.locator("button.topnav-tab-live").click();
      await expect(page).toHaveURL(/\/live$/);
    }
  });
}
