/**
 * Plan's area scan, end to end on a new v2 project: an empty product map
 * points at the scan, the scan proposes areas for review and adds only what
 * is confirmed, and New area adds one by hand.
 *
 * The project is a real `ndx init` with a few source files and no analysis,
 * so the scan takes its folder path. No model call is involved anywhere.
 *
 * Set AREA_SCAN_SHOTS to a directory to keep a screenshot of each state.
 */

import { join } from "node:path";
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
  fixture = await createFixtureProject({ sources: true, v2: true });
  dashboard = await startDashboard(fixture.dir);
});

test.afterAll(async () => {
  await stopDashboardAndWait(dashboard.proc);
  await cleanupFixtureProject(fixture.dir);
});

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env["AREA_SCAN_SHOTS"];
  if (dir) await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true });
}

test("an empty map is filled from a reviewed scan, then by hand", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${dashboard.baseUrl}/plan`, { waitUntil: "domcontentloaded" });

  // Empty map: the empty state names the scan, and the button is there.
  const areas = page.locator(".plan-areas");
  await expect(areas.locator(".plan-areas-empty")).toContainText("Scan code for areas");
  const main = areas.locator(".area-scan-main");
  await expect(main).toBeVisible();
  await areas.scrollIntoViewIfNeeded();
  await shot(page, "1-empty-map");

  // The info hover is reachable by keyboard and names sourcevision scans.
  await areas.locator(".info-tip-btn").focus();
  await expect(areas.locator(".info-tip-bubble")).toBeVisible();
  await expect(areas.locator(".info-tip-bubble")).toContainText("SourceVision scans");
  await expect(areas.locator(".info-tip-bubble")).toHaveCSS("opacity", "1");
  await shot(page, "2-info-hover");

  // Scan: proposals are listed, and nothing is on the map until confirmed.
  await main.click();
  const panel = areas.locator(".area-scan-panel");
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await expect(panel.locator(".area-scan-row").first()).toBeVisible();
  await expect(areas.locator(".plan-areas-grid")).toHaveCount(0);
  await expect(areas.locator(".info-tip-bubble")).toHaveCSS("opacity", "0");
  await shot(page, "3-scan-review");

  const proposed = await panel.locator(".area-scan-title").allTextContents();
  await panel.getByRole("button", { name: /^Add \d+ areas?$/ }).click();
  await expect(areas.locator(".plan-areas-grid")).toBeVisible({ timeout: 15_000 });
  for (const title of proposed) await expect(areas.locator(".plan-areas-grid")).toContainText(title);
  await expect(areas.locator(".area-scan-status")).toContainText("Added");
  await shot(page, "4-areas-added");

  // The page does not scroll sideways with the toolbar's new control.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  // New area, from the caret's menu.
  await areas.locator(".analyze-caret").click();
  await shot(page, "5-menu");
  await areas.getByRole("menuitem", { name: /New area/ }).click();
  const form = areas.locator("form.area-scan-panel");
  await expect(form.locator("input")).toBeFocused();
  await form.locator("input").fill("Billing");
  await form.locator("textarea").fill("Invoices and payments.");
  await shot(page, "6-new-area-form");
  await form.getByRole("button", { name: "Add area" }).click();
  await expect(areas.locator(".plan-areas-grid")).toContainText("Billing", { timeout: 15_000 });
  await expect(form).toHaveCount(0);
  await shot(page, "7-new-area-added");

  // A second scan finds nothing new and says so.
  await main.click();
  await expect(areas.locator(".area-scan-status")).toContainText(/already has every area|found no areas/, { timeout: 15_000 });
  await shot(page, "8-rescan");
});
