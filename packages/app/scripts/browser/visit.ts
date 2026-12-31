import type { AxeResults, RunOptions } from "axe-core";
import { createRequire } from "node:module";
import type { BrowserContext, Page } from "playwright";
import type { Look, Opened } from "./pages.js";
import { lookAt, noteControls, stillUnreached } from "./probe.js";
import { wrongIn, wrongWith, type Heard, type Violation } from "./problems.js";
import { MOUNT } from "./site.js";

/* OPENING ONE PAGE, and everything that is looked at once it is drawn. */

const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
/** How long a page may take to be drawn, or anything on it to appear, in milliseconds. */
const PATIENCE = 10_000;
/** How long the pictures of a build are watched. */
const WATCHED = 3_000;
const NEVER_DRAWN = "it was never drawn";

/** `stopped` says why the page can't be looked at, and is empty when it can. */
export interface Visit { page: Page; heard: Heard; stopped: string[] }

/** Playwright adds a log of its own after the first line. */
export const firstLine = (why: unknown) => (why instanceof Error ? why.message : String(why)).split("\n")[0]!;
export const cutShort = (why: unknown) => `the check could not go on: ${firstLine(why)}`;

/** Hears everything that goes wrong on a page. `threw` settles with its first error. */
function listenTo(page: Page): { heard: Heard; threw: Promise<false> } {
  const heard: Heard = { errors: [], console: [], requests: [] }, at = (url: string) => new URL(url).pathname;
  const threw = new Promise<false>((resolve) => {
    page.on("pageerror", (why) => {
      heard.errors.push(firstLine(why));
      resolve(false);
    });
  });
  page.on("console", (m) => {
    // A request that failed is on the console too, there without its address.
    if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) heard.console.push(firstLine(m.text()));
  });
  page.on("requestfailed", (r) => void heard.requests.push(`${r.method()} ${at(r.url())}, ${r.failure()?.errorText ?? "no answer"}`));
  page.on("response", (r) => {
    if (r.status() >= 400) heard.requests.push(`${r.request().method()} ${at(r.url())}, ${r.status()}`);
  });
  return { heard, threw };
}

async function openOver(page: Page, over: Opened["over"]): Promise<void> {
  if (over === "find") {
    await page.getByTestId("nav-find").fill("walk");
    await page.getByTestId("search-heading").waitFor();
  }
  if (over === "guide") {
    await page.getByRole("button", { name: "Guide", exact: true }).click();
    await page.locator(".nx-guide").waitFor();
  }
}

type Where = Pick<Opened, "path" | "over">;

/**
 * Opens a page and waits until it shows the project. One that throws before that is not waited for.
 * What was heard is answered even when opening fails, since it is often the reason.
 */
export async function open(context: BrowserContext, origin: string, { path, over }: Where, { scheme }: Look): Promise<Visit> {
  const page = await context.newPage(), { heard, threw } = listenTo(page);
  page.setDefaultTimeout(PATIENCE);
  try {
    await page.goto(`${origin}${MOUNT}${path}${path.includes("?") ? "&" : "?"}theme=${scheme}`, { waitUntil: "networkidle" });
    // The outline that stands there before the first answer has `aria-busy`. A missing main area or h1 is for `lookAt` to find.
    const there = page.locator(".nx:not([aria-busy])").first().waitFor({ state: "attached" }).then(() => true, () => false);
    if (!await Promise.race([there, threw])) return { page, heard, stopped: [NEVER_DRAWN] };
    await openOver(page, over);
    return { page, heard, stopped: [] };
  } catch (why) {
    return { page, heard, stopped: [cutShort(why)] };
  }
}

async function violationsOn(page: Page): Promise<Violation[]> {
  await page.addScriptTag({ path: AXE });
  return page.evaluate(async () => {
    const { axe } = globalThis as unknown as { axe: { run: (what: Document, how: RunOptions) => Promise<AxeResults> } };
    const values = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"];
    const { violations } = await axe.run(document, { runOnly: { type: "tag", values } });
    return violations.map(({ id, help, nodes }) => ({ id, help, where: nodes.slice(0, 3).map((n) => n.target.join(" ")) }));
  });
}

/** Presses Tab until every control was reached, or twice around the page when some never are. */
async function unreachedOn(page: Page): Promise<string[]> {
  const most = await page.evaluate(noteControls) * 2 + 20;
  for (let pressed = 1; pressed <= most; pressed += 1) {
    await page.keyboard.press("Tab");
    if (pressed % 10 === 0 && !(await page.evaluate(stillUnreached)).length) return [];
  }
  return page.evaluate(stillUnreached);
}

/** Everything that is wrong with one page in one look. */
export async function check(context: BrowserContext, origin: string, opened: Opened, look: Look): Promise<string[]> {
  const { page, heard, stopped } = await open(context, origin, opened, look);
  try {
    if (stopped.length) return [...wrongIn(heard), ...stopped];
    const facts = await page.evaluate(lookAt), violations = await violationsOn(page), unreached = await unreachedOn(page);
    return [...wrongIn(heard), ...wrongWith({ ...facts, violations, unreached })];
  } catch (why) {
    return [...wrongIn(heard), cutShort(why)];
  } finally {
    await page.close();
  }
}

/** What goes wrong while a page's pictures move. Only the errors count: a page that moves is no page to measure. */
export async function checkMoving(context: BrowserContext, origin: string, opened: Opened, look: Look): Promise<string[]> {
  const { page, heard, stopped } = await open(context, origin, opened, look);
  try {
    if (!stopped.length) await page.waitForTimeout(WATCHED);
    return [...wrongIn(heard), ...stopped];
  } catch (why) {
    return [...wrongIn(heard), cutShort(why)];
  } finally {
    await page.close();
  }
}
