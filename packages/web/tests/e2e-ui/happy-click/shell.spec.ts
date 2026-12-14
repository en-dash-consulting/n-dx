/**
 * Happy-click: the shell chrome, Home and the four stage pages.
 *
 * Top-nav tabs, the Home stage cards, the previous/next stage links, every
 * stage section's expand/tab/open controls, the bottom bar (commands sheet,
 * settings, theme), the FAQ, the search overlay, the page guide and the
 * Live peek. Each click is followed by the assertion that says it worked:
 * a URL, an `aria-*` state, a mounted element, a persisted preference.
 */

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import {
  createFixtureProject,
  cleanupFixtureProject,
  startDashboard,
  stopDashboardAndWait,
  type FixtureProject,
  type RunningDashboard,
} from "../helpers/fixture-project.js";
import { trackConsoleErrors } from "../helpers/console-errors.js";

const STAGES = ["analyze", "plan", "work", "tune"] as const;
const STAGE_LABEL: Record<(typeof STAGES)[number], string> = { analyze: "Analysis", plan: "Plan", work: "Work", tune: "Tune" };

let fixture: FixtureProject;
let dashboard: RunningDashboard;

test.beforeAll(async () => {
  fixture = await createFixtureProject({ sources: true });
  dashboard = await startDashboard(fixture.dir);
});

test.afterAll(async () => {
  await stopDashboardAndWait(dashboard.proc);
  await cleanupFixtureProject(fixture.dir);
});

async function gotoView(page: Page, path: string): Promise<void> {
  await page.goto(`${dashboard.baseUrl}/${path}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator('nav[aria-label="View navigation"]')).toHaveCount(1, { timeout: 10_000 });
}

test("top-nav tabs and the brand switch stages and Home", async ({ page }) => {
  const tracker = trackConsoleErrors(page);
  await gotoView(page, "home");
  for (const stage of STAGES) {
    await page.locator(`button.topnav-tab[data-stage="${stage}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/${stage}$`));
    await expect(page.locator(".topnav-tab.active .topnav-tab-label")).toHaveText(STAGE_LABEL[stage]);
    await expect(page.locator(`main .stage-page[data-stage="${stage}"]`)).toHaveCount(1);
  }
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.locator(".stage-card")).toHaveCount(STAGES.length);
  expect(tracker.errors).toEqual([]);
});

test("Home stage cards open their stage", async ({ page }) => {
  const tracker = trackConsoleErrors(page);
  for (const stage of STAGES) {
    await gotoView(page, "home");
    await page.locator(`button.stage-card[data-stage="${stage}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/${stage}$`));
    await expect(page.locator(`main .stage-page[data-stage="${stage}"]`)).toHaveCount(1);
  }
  expect(tracker.errors).toEqual([]);
});

test("previous/next stage links step and wrap through the four stages", async ({ page }) => {
  const tracker = trackConsoleErrors(page);
  await gotoView(page, "analyze");
  const order = ["plan", "work", "tune", "analyze"];
  for (const next of order) {
    await page.locator("button.stage-link-next").click();
    await expect(page).toHaveURL(new RegExp(`/${next}$`));
  }
  await page.locator("button.stage-link-prev").click();
  await expect(page).toHaveURL(/\/tune$/);
  await expect(page.locator("button.stage-link-prev")).toHaveAttribute("aria-label", "Previous stage: Work");
  expect(tracker.errors).toEqual([]);
});

// Tune is a lead plus tiles, with no collapsible sections to click.
for (const stage of STAGES.filter((s) => s !== "tune")) {
  test(`${stage} stage: every section expands, tabs switch, Open deep-links`, async ({ page }) => {
    test.setTimeout(60_000);
    const tracker = trackConsoleErrors(page);
    await gotoView(page, stage);

    const sections = page.locator("main section.stage-section:not(.stage-section--plain)");
    await expect(sections.first()).toBeVisible({ timeout: 10_000 });
    const count = await sections.count();
    expect(count, `${stage} should have collapsible sections`).toBeGreaterThan(0);

    for (let i = 0; i < count; i++) {
      const section = sections.nth(i);
      const view = (await section.getAttribute("data-view")) ?? "";
      const toggle = section.locator("button.stage-section-toggle");
      const wasOpen = (await toggle.getAttribute("aria-expanded")) === "true";

      // Expand (or collapse-then-expand) so the body, tabs and Open exist.
      if (!wasOpen) await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(section.locator(".stage-section-body")).toHaveCount(1);

      const tabs = section.locator('[role="tab"]');
      for (let t = 0; t < (await tabs.count()); t++) {
        await tabs.nth(t).click();
        await expect(tabs.nth(t)).toHaveAttribute("aria-selected", "true");
      }

      const expand = section.locator("button.stage-section-expand");
      if (await expand.count()) {
        await expand.click();
        await expect(expand).toHaveAttribute("aria-expanded", "true");
        await expand.click();
        await expect(expand).toHaveAttribute("aria-expanded", "false");
      }

      // Collapse and check the preference survives a reload.
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await page.reload({ waitUntil: "domcontentloaded" });
      const after = page.locator(`main section.stage-section[data-view="${view}"] button.stage-section-toggle`);
      await expect(after).toHaveAttribute("aria-expanded", "false", { timeout: 10_000 });
      await after.click();
      await expect(after).toHaveAttribute("aria-expanded", "true");

      // Open ↗ deep-links to the section's current view, which is a real route.
      const open = page.locator(`main section.stage-section[data-view="${view}"] button.stage-section-open`);
      const label = (await open.getAttribute("aria-label")) ?? "";
      await open.click();
      await expect(page).not.toHaveURL(new RegExp(`/${stage}$`));
      expect(label).toMatch(/^Open .* on its own page$/);
      await gotoView(page, stage);
    }
    expect(tracker.errors).toEqual([]);
  });
}

test("bottom bar: commands sheet, settings overlay, theme toggle persists", async ({ page }) => {
  const tracker = trackConsoleErrors(page);
  await gotoView(page, "work");

  const commands = page.locator(".bottombar-commands");
  await commands.click();
  await expect(page.locator("#commands-sheet")).toBeVisible();
  await expect(commands).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: "Close commands" }).click();
  await expect(page.locator("#commands-sheet")).toBeHidden();

  await page.locator(".bottombar-settings").click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await page.getByRole("button", { name: "Close settings" }).click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
  await expect(page).toHaveURL(/\/work$/);

  const theme = page.getByRole("group", { name: "Theme" });
  await theme.locator('button[data-theme-pref="dark"]').click();
  await expect(page.locator("html")).toHaveAttribute("data-theme-pref", "dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(theme.locator('button[data-theme-pref="dark"]')).toHaveAttribute("aria-pressed", "true");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute("data-theme-pref", "dark", { timeout: 10_000 });
  await theme.locator('button[data-theme-pref="system"]').click();
  await expect(page.locator("html")).toHaveAttribute("data-theme-pref", "system");
  expect(tracker.errors).toEqual([]);
});

test("FAQ opens, sections expand one at a time, and it closes", async ({ page }) => {
  const tracker = trackConsoleErrors(page);
  await gotoView(page, "plan");
  await page.getByRole("button", { name: "Open help and FAQ" }).click();
  const faq = page.getByRole("dialog", { name: "Help and FAQ" });
  await expect(faq).toBeVisible();
  const headers = faq.locator("button.faq-section-header");
  const n = await headers.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    await headers.nth(i).click();
    await expect(headers.nth(i)).toHaveAttribute("aria-expanded", "true");
    await expect(faq.locator(".faq-section-items")).toHaveCount(1);
  }
  await faq.getByRole("button", { name: "Close FAQ" }).click();
  await expect(faq).toHaveCount(0);
  expect(tracker.errors).toEqual([]);
});

test("Feedback opens, holds an empty report back, fills both links, and closes", async ({ page }) => {
  const tracker = trackConsoleErrors(page);
  await gotoView(page, "plan");
  await page.getByRole("button", { name: "Send feedback" }).click();
  const dialog = page.getByRole("dialog", { name: "Send feedback" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Title")).toBeFocused();

  // An incomplete report puts no URL on the page, so a middle-click or
  // "Open link in new tab" has nothing to carry off: the actions are buttons.
  const noUrl = dialog.locator('[href*="github.com"], [href^="mailto:"]');
  await expect(noUrl).toHaveCount(0);
  await dialog.getByRole("button", { name: "Open GitHub issue" }).click({ button: "middle" });
  await dialog.getByRole("button", { name: "Open GitHub issue" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Add a title.");
  await expect(dialog.getByLabel("Title")).toBeFocused();
  expect(page.context().pages()).toHaveLength(1);
  await dialog.getByLabel("Title").fill("E2E feedback title");
  await expect(noUrl).toHaveCount(0);

  await dialog.getByLabel("Change request").check();
  await dialog.getByLabel("Details").fill("E2E feedback details");
  const github = dialog.getByRole("link", { name: "Open GitHub issue" });
  // Measured as the browser serialises it, which is what the length limit is about.
  const issue = new URL(await github.evaluate((a) => (a as HTMLAnchorElement).href));
  expect(issue.hostname).toBe("github.com");
  expect(issue.searchParams.get("title")).toBe("E2E feedback title");
  expect(issue.searchParams.get("labels")).toBe("enhancement");
  expect(issue.searchParams.get("body")).toContain("E2E feedback details");
  await expect(dialog.getByRole("link", { name: "Send by email" })).toHaveAttribute("href", /^mailto:.+subject=.*E2E%20feedback%20title/);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send feedback" })).toBeFocused();
  expect(tracker.errors).toEqual([]);
});

test("Feedback keeps the draft when a selection in Details is dragged out onto the backdrop", async ({ page }) => {
  await gotoView(page, "plan");
  await page.getByRole("button", { name: "Send feedback" }).click();
  const dialog = page.getByRole("dialog", { name: "Send feedback" });
  const details = dialog.getByLabel("Details");
  await details.fill("Text to select and drag out of the dialog");
  const box = (await details.boundingBox())!;
  const modal = (await dialog.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 10);
  await page.mouse.down();
  // Out past the dialog's left edge, onto the backdrop, and release there.
  await page.mouse.move(Math.max(2, modal.x - 10), box.y + 10, { steps: 8 });
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await expect(details).toHaveValue("Text to select and drag out of the dialog");

  // A click that starts and ends on the backdrop still closes it.
  await page.mouse.click(Math.max(2, modal.x - 10), Math.max(2, modal.y - 10));
  await expect(dialog).toHaveCount(0);
});

test("Feedback shows why a send did nothing on a phone-sized screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await gotoView(page, "plan");
  await page.getByRole("button", { name: "Send feedback" }).click();
  const dialog = page.getByRole("dialog", { name: "Send feedback" });
  await dialog.getByLabel("Title").fill("A title");
  await dialog.getByLabel("Details").blur();
  await dialog.getByRole("button", { name: "Open GitHub issue" }).click();
  const status = dialog.getByRole("status");
  await expect(status).toHaveText("Add some details.");
  await expect(status).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByLabel("Details")).toBeFocused();
  await expect(dialog.getByLabel("Details")).toBeInViewport();
});

test("search overlay finds the fixture task and opens it in Tasks", async ({ page }) => {
  const tracker = trackConsoleErrors(page);
  await gotoView(page, "analyze");
  await page.getByRole("button", { name: "Search files, zones and tasks" }).click();
  const input = page.locator("input.search-overlay-input");
  await expect(input).toBeVisible();
  await expect(input).toBeFocused();
  await input.fill("E2E Fixture Task");
  const result = page.getByRole("option", { name: /E2E Fixture Task/ }).first();
  await expect(result).toBeVisible({ timeout: 10_000 });
  await result.click();
  await expect(page).toHaveURL(/\/prd/);
  expect(tracker.errors).toEqual([]);
});

test("the page guide opens and closes", async ({ page }) => {
  const tracker = trackConsoleErrors(page);
  await gotoView(page, "prd");
  await page.getByRole("button", { name: "View guide for this page" }).click();
  const guide = page.getByRole("dialog", { name: /^Guide: / });
  await expect(guide).toBeVisible();
  await guide.getByRole("button", { name: "Close guide" }).click();
  await expect(guide).toHaveCount(0);
  expect(tracker.errors).toEqual([]);
});

test("the Live tab peeks on hover and navigates on click", async ({ page }) => {
  const tracker = trackConsoleErrors(page);
  await gotoView(page, "analyze");
  const liveTab = page.locator("button.topnav-tab-live");
  await liveTab.hover();
  await expect(page.locator("#live-peek")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await liveTab.click();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.locator('nav[aria-label="Running now"]')).toHaveCount(1);
  expect(tracker.errors).toEqual([]);
});


test("top bar preserves brand and project at intermediate widths", async ({ page }) => {
  await gotoView(page, "home");
  await page.locator(".breadcrumb-project").evaluate((el) => { el.textContent = "A particularly long project name for layout coverage"; });
  for (const width of [1024, 1150, 1280, 1400]) {
    await page.setViewportSize({ width, height: 900 });
    const sizes = await page.evaluate(() => ({
      bar: document.querySelector(".topnav")!.getBoundingClientRect().width,
      brand: document.querySelector(".topnav-brand")!.getBoundingClientRect().width,
      project: document.querySelector(".project-context")!.getBoundingClientRect().width,
      page: document.documentElement.scrollWidth,
    }));
    expect(sizes.bar).toBeLessThanOrEqual(width);
    expect(sizes.page).toBeLessThanOrEqual(width);
    expect(sizes.brand).toBeGreaterThanOrEqual(100);
    expect(sizes.project).toBeGreaterThanOrEqual(100);
  }
});


test("floating notices and expanded panels share vertical space at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoView(page, "home");
  await page.locator(".status-dock").evaluate((stack) => {
    stack.replaceChildren();
    for (const className of ["refresh-toast", "rex-toast", "audit-toast", "wf-toast", "hench-template-toast", "polling-suspension-indicator"]) {
      const notice = document.createElement("div");
      notice.className = className;
      notice.textContent = "A status message with enough text to wrap on a narrow screen";
      stack.append(notice);
    }
  });
  const boxes = await page.locator(".status-dock > *").evaluateAll((items) => items.map((item) => {
    const rect = item.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
  }));
  for (let i = 0; i < boxes.length; i++) {
    expect(boxes[i]!.left).toBeGreaterThanOrEqual(0);
    expect(boxes[i]!.right).toBeLessThanOrEqual(390);
    expect(boxes[i]!.bottom).toBeLessThan(804);
    if (i > 0) expect(boxes[i]!.bottom).toBeLessThanOrEqual(boxes[i - 1]!.top);
  }
});

test("the uncommitted-files panel stays inside the viewport at phone width", async ({ page }) => {
  await writeFile(join(fixture.dir, "uncommitted-panel-probe.txt"), "probe\n");
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoView(page, "home");
  await page.locator(".bottombar .git-status-toggle").click({ timeout: 30_000 });
  const panel = page.locator(".bottombar .git-status-panel");
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
});

test("a status-dock notice does not cover the uncommitted-files panel's commit controls at phone width", async ({ page }) => {
  await writeFile(join(fixture.dir, "uncommitted-panel-probe.txt"), "probe\n");
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoView(page, "home");
  await page.locator(".bottombar .git-status-toggle").click({ timeout: 30_000 });
  const commit = page.locator(".bottombar .git-status-panel .git-commit-btn");
  await expect(commit).toBeVisible();
  // A tall notice, so the dock reaches over the panel's lower part.
  await page.locator(".status-dock").evaluate((stack) => {
    const notice = document.createElement("div");
    notice.className = "refresh-toast";
    notice.dataset["probe"] = "covering-notice";
    notice.style.minHeight = "400px";
    notice.style.width = "340px";
    notice.textContent = "A status message shown while the panel is open";
    // The dock stacks upward from its first child: this one sits lowest.
    stack.prepend(notice);
  });
  const hit = await commit.evaluate((button) => {
    const rect = button.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const notice = document.querySelector('.status-dock > [data-probe="covering-notice"]')!.getBoundingClientRect();
    return {
      overlaps: x >= notice.left && x <= notice.right && y >= notice.top && y <= notice.bottom,
      topmost: document.elementFromPoint(x, y) === button,
    };
  });
  // The notice sits under the button's centre, and the button still paints over it.
  expect(hit.overlaps).toBe(true);
  expect(hit.topmost).toBe(true);
});

test("a zone slideout opened over the open uncommitted-files panel covers it", async ({ page }) => {
  await writeFile(join(fixture.dir, "uncommitted-panel-probe.txt"), "probe\n");
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoView(page, "zones");
  await page.getByRole("button", { name: "Switch to table view" }).click();
  const row = page.locator("tr.zone-table-row").first();
  await expect(row).toBeVisible({ timeout: 10_000 });
  await page.locator(".bottombar .git-status-toggle").click({ timeout: 30_000 });
  const panel = page.locator(".bottombar .git-status-panel");
  await expect(panel).toBeVisible();
  await row.click();
  const slideout = page.locator("aside.zone-slideout");
  await expect(slideout).toBeVisible();
  // Let the slide-in transition finish, so the slideout sits at its final place.
  await expect.poll(() => slideout.evaluate((el) => Math.round(el.getBoundingClientRect().right))).toBe(1280);
  const hit = await panel.evaluate((panelEl) => {
    const p = panelEl.getBoundingClientRect();
    const s = document.querySelector("aside.zone-slideout")!.getBoundingClientRect();
    const left = Math.max(p.left, s.left);
    const right = Math.min(p.right, s.right);
    const top = Math.max(p.top, s.top);
    const bottom = Math.min(p.bottom, s.bottom);
    if (left >= right || top >= bottom) return { overlaps: false, slideoutOnTop: false };
    const at = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return { overlaps: true, slideoutOnTop: !!at?.closest("aside.zone-slideout") };
  });
  // The panel and the slideout share an area, and the slideout paints over it there.
  expect(hit.overlaps).toBe(true);
  expect(hit.slideoutOnTop).toBe(true);
});
