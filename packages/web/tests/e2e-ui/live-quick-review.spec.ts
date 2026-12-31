/**
 * The running-task page's Quick review section in a real browser: it fits a
 * phone, its text has enough contrast in light and dark mode, and its
 * collapsed findings open from the keyboard.
 */

import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import {
  addFixtureTask,
  createFixtureProject,
  cleanupFixtureProject,
  startDashboard,
  stopDashboardAndWait,
  type FixtureProject,
  type RunningDashboard,
} from "./helpers/fixture-project.js";

const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
/** Long enough to overflow a phone if anything fails to wrap it. */
const LONG = "packages/web/src/viewer/views/" + "a-very-long-file-name-".repeat(6) + ".ts:1234";

const QUICK_REVIEW = {
  model: "m", reviews: 3, usable: 2, failures: [`reviewer 3: the reply is saved at /${LONG}`],
  costUsd: 1.16, durationMs: 200_000,
  findings: [
    { id: "q1", title: `Race on save in ${LONG}`, location: LONG, severity: "high", verdict: "must-fix", scenario: "two writers", outcome: "deferred", reason: "the fix was undone: tests failed" },
    { id: "q2", title: "Style", severity: "low", verdict: "not-worth-fixing", scenario: "taste", outcome: "dropped", reason: "a matter of taste" },
  ],
  fix: { vendor: "claude", model: "m", findings: ["q1"], changedFiles: [], undone: `validation failed after the fix: ${LONG}` },
};

let fixture: FixtureProject;
let dashboard: RunningDashboard;
/** Each run has a task of its own, so the page shows it without being told which. */
let taskOf: Record<"done" | "going", string>;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  fixture = await createFixtureProject();
  // The fixture project uses the current directory layout.
  const runs = join(fixture.dir, ".ndx", "hench", "runs");
  await mkdir(runs, { recursive: true });
  taskOf = { done: fixture.taskId, going: addFixtureTask(fixture.dir, fixture.epicId, "E2E Running Task") };
  const base = {
    turns: 3, model: "m", tokenUsage: { input: 1, output: 1 }, startedAt: "2026-10-01T10:00:00.000Z",
  };
  await writeFile(join(runs, "done.json"), JSON.stringify({
    ...base, id: "done", taskId: taskOf.done, taskTitle: "E2E Fixture Task",
    status: "completed", finishedAt: "2026-10-01T10:05:00.000Z", quickReview: QUICK_REVIEW,
  }));
  await writeFile(join(runs, "going.json"), JSON.stringify({
    ...base, id: "going", taskId: taskOf.going, taskTitle: "E2E Running Task",
    // This process stands in for hench: a run with a dead one reads as cut short.
    status: "running", pid: process.pid, lastActivityAt: new Date().toISOString(),
    quickReview: { model: "m", reviews: 3, usable: 0, findings: [], stage: "reviewing" },
  }));
  dashboard = await startDashboard(fixture.dir);
});

test.afterAll(async () => {
  await stopDashboardAndWait(dashboard.proc);
  await cleanupFixtureProject(fixture.dir);
});

for (const colorScheme of ["light", "dark"] as const) for (const run of ["done", "going"] as const) {
  test(`the quick review of a ${run} run fits a phone and is readable (${colorScheme})`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${dashboard.baseUrl}/live/task/${taskOf[run]}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: /^Review/ }).click();
    const section = page.getByRole("region", { name: "Quick review" });
    await expect(section).toBeVisible();

    if (run === "going") {
      await expect(section.locator("[aria-current=step]")).toContainText("Three fresh reviewers read the change.");
    } else {
      await expect(section).toContainText("The fix was undone. The change itself is as it was.");
      // Opened from the keyboard.
      const summary = section.locator("summary");
      await expect(summary).toHaveText("1 not worth fixing");
      await summary.focus();
      await page.keyboard.press("Enter");
      await expect(section.getByText("a matter of taste")).toBeVisible();
    }
    await info.attach("section", { body: await section.screenshot(), contentType: "image/png" });

    const cut = await section.evaluate((el) => {
      const right = window.innerWidth;
      const wide = [...el.querySelectorAll<HTMLElement>("*")]
        .filter((e) => !e.classList.contains("sr-only") && (e.getBoundingClientRect().right > right + 0.5));
      return wide.map((e) => e.className || e.tagName);
    });
    expect(cut, "elements run off the right of the screen").toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    await page.addScriptTag({ path: AXE });
    const violations = await section.evaluate(async (el) => {
      const axe = (window as unknown as { axe: { run: (e: Element) => Promise<{ violations: Array<{ id: string; nodes: Array<{ html: string; failureSummary?: string }> }> }> } }).axe;
      return (await axe.run(el)).violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.html} ${n.failureSummary ?? ""}`).join("\n")}`);
    });
    expect(violations).toEqual([]);
  });
}
