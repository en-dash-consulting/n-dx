import { existsSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type BrowserContext } from "playwright";
import { fakeServer, type FakeServer } from "../../tests/fake/server.js";
import { LOOKS, PAGES, type Look } from "./pages.js";
import { named, verdict } from "./problems.js";
import { answerFrom, MOUNT, serve } from "./site.js";
import { check, checkMoving, cutShort, firstLine } from "./visit.js";
import { OWN_WALKS } from "./walks-own.js";
import { REFUSED_WALKS } from "./walks-refused.js";
import { walk, WALKS } from "./walks.js";

export interface Asked {
  /** The package's folder. */
  root: string;
  /** Only ask for every page and its files, without a browser. */
  listOnly?: boolean;
  /** The browser to start in place of Playwright's own. */
  browserPath?: string | undefined;
}

/** Opens everything, says what is wrong, and answers what to exit with. */
export async function run({ root, listOnly, browserPath }: Asked): Promise<number> {
  const dist = join(root, "dist");
  if (!existsSync(join(dist, "index.html"))) {
    console.error("browser: there is no build. Run `pnpm --filter @n-dx/app build` first.");
    return 1;
  }
  const server = fakeServer(), site = await serve(answerFrom(dist, server), server);
  try {
    if (listOnly) return await list(site.origin);
    const browser = await start(browserPath);
    if (!browser) return 1;
    try {
      return await openAll(browser, site.origin, server);
    } finally {
      await browser.close();
    }
  } finally {
    await site.close();
  }
}

async function start(executablePath: string | undefined): Promise<Browser | undefined> {
  try {
    return await chromium.launch(executablePath ? { executablePath } : {});
  } catch (why) {
    console.error(`browser: no browser started, so nothing was checked. ${firstLine(why)}`);
    console.error("Install Playwright's Chromium, or name a browser by its path in NDX_APP_BROWSER.");
    return undefined;
  }
}

const contextOf = (browser: Browser, { width, height, scheme }: Look, reducedMotion: "reduce" | "no-preference"): Promise<BrowserContext> =>
  browser.newContext({ viewport: { width, height }, colorScheme: scheme, reducedMotion });

/** Exported for the test that breaks a page: any browser, or something that stands in for one. */
export async function openAll(browser: Browser, origin: string, server: FakeServer): Promise<number> {
  let opened = 0, problems = 0;
  /** A page or walk that can't be finished is a problem of its own, and the others are still opened. */
  const tell = async (where: string, finding: Promise<string[]>) => {
    const wrong = await finding.catch((why: unknown) => [cutShort(why)]);
    opened += 1;
    problems += wrong.length;
    console.log(wrong.length ? wrong.map((what) => `✗ ${where}: ${what}`).join("\n") : `✓ ${where}`);
  };
  for (const look of LOOKS) {
    const still = await contextOf(browser, look, "reduce");
    for (const page of PAGES) {
      page.given?.(server);
      await tell(named(page.name, look), check(still, origin, page, look));
      server.reset();
    }
    for (const one of [...WALKS, ...REFUSED_WALKS, ...OWN_WALKS]) await tell(named(one.name, look), walk(still, origin, server, one, look));
    await still.close();
  }
  const look = LOOKS[0]!, build = PAGES.find((p) => p.route === "/building/:id")!;
  const moving = await contextOf(browser, look, "no-preference");
  await tell(named(`${build.name} with motion on`, look), checkMoving(moving, origin, build, look));
  await moving.close();
  const { said, code } = verdict(opened, problems);
  (code ? console.error : console.log)(said);
  return code;
}

/** Asks for every page and the files it names. It can't tell whether a page works. */
async function list(origin: string): Promise<number> {
  let failed = 0;
  for (const { name, path } of PAGES) {
    const address = new URL(`${origin}${MOUNT}${path}`), page = await fetch(address);
    const files = [...(await page.text()).matchAll(/(?:src|href)="([^":]+)"/g)].map((m) => new URL(m[1]!, address));
    const answers = await Promise.all(files.map(async (file) => (await fetch(file)).ok));
    const ok = page.ok && files.length > 0 && answers.every(Boolean);
    if (!ok) failed += 1;
    console.log(`${ok ? "✓" : "✗"} ${name}: ${address.pathname}${address.search}, ${files.length} files`);
  }
  return failed ? 1 : 0;
}
