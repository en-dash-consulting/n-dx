/**
 * The bottom bar at tablet and phone widths with the git chip showing.
 *
 * The chip appears only while the workspace has uncommitted files, so the
 * phone-width suite (390 px, a clean fixture) never sees it. Here the fixture
 * gets an untracked file first. At each width the controls, Commands last,
 * stay on screen, and the uncommitted-files panel the chip opens lies wholly
 * inside the viewport, at the default and the large density.
 */

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import {
  createFixtureProject,
  cleanupFixtureProject,
  startDashboard,
  stopDashboardAndWait,
  type FixtureProject,
  type RunningDashboard,
} from "./helpers/fixture-project.js";

/** Phone, tablet, and either side of the panel's 960px switch to viewport anchoring. */
const WIDTHS = [360, 720, 960, 1000] as const;
const DENSITIES = ["medium", "large"] as const;

let fixture: FixtureProject;
let dashboard: RunningDashboard;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  fixture = await createFixtureProject({ sources: true });
  await writeFile(join(fixture.dir, "uncommitted-note.txt"), "not committed\n");
  dashboard = await startDashboard(fixture.dir);
});

test.afterAll(async () => {
  await stopDashboardAndWait(dashboard.proc);
  await cleanupFixtureProject(fixture.dir);
});

for (const density of DENSITIES) for (const width of WIDTHS) {
  test(`the bottom bar and the uncommitted-files panel fit at ${width}px with the git chip shown (${density} density)`, async ({ page }) => {
    await page.addInitScript((d) => localStorage.setItem("ndx.ui.density", d), density);
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${dashboard.baseUrl}/plan`, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".git-status-toggle")).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready);

    const bar = await page.evaluate(() => {
      const rect = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
      return {
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
        chipLeft: rect(".git-status-chip").left,
        feedback: rect(".bottombar-feedback").right,
        commands: rect(".bottombar-commands").right,
      };
    });
    const at = JSON.stringify(bar);
    expect(bar.document, `the page scrolls sideways: ${at}`).toBeLessThanOrEqual(bar.viewport);
    expect(bar.chipLeft, `the chip runs off the left: ${at}`).toBeGreaterThanOrEqual(0);
    expect(bar.feedback, `Feedback runs off the right: ${at}`).toBeLessThanOrEqual(bar.viewport);
    expect(bar.commands, `Commands runs off the right: ${at}`).toBeLessThanOrEqual(bar.viewport);

    await page.locator(".git-status-toggle").click();
    const panel = page.locator(".git-status-panel");
    await expect(panel).toBeVisible();
    const box = await panel.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, viewport: window.innerWidth };
    });
    const where = JSON.stringify(box);
    expect(box.left, `the panel runs off the left: ${where}`).toBeGreaterThanOrEqual(0);
    expect(box.right, `the panel runs off the right: ${where}`).toBeLessThanOrEqual(box.viewport);
    expect(box.top, `the panel runs off the top: ${where}`).toBeGreaterThanOrEqual(0);

    // Usable at this width: Commands opens its sheet.
    await page.locator(".git-status-close").click();
    await page.getByRole("button", { name: "Commands", exact: true }).click();
    await expect(page.locator(".bottombar-commands")).toHaveAttribute("aria-expanded", "true");
  });
}
