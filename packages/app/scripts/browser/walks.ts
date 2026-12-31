import type { BrowserContext, Locator, Page } from "playwright";
import { APP_STATE_PATH } from "../../src/contract.js";
import type { FakeServer } from "../../tests/fake/server.js";
import type { Look } from "./pages.js";
import { wrongIn, type Heard } from "./problems.js";
import { MOUNT } from "./site.js";
import { firstLine, open } from "./visit.js";

/* WAYS THROUGH THE PAGES WITH THE KEYBOARD ALONE. A walk throws where it can't go on. */

interface Walker { page: Page; server: FakeServer; heard: Heard }
export interface Walk { name: string; from: string; go: (walker: Walker) => Promise<void> }

/** More presses of Tab than any page has stops. */
const MOST = 200;

/** Goes to something by Tab and presses Enter on it. */
async function press(page: Page, what: Locator, name: string): Promise<void> {
  await what.waitFor();
  for (let n = 0; n < MOST; n += 1) {
    await page.keyboard.press("Tab");
    if (await what.evaluate((e) => e === document.activeElement)) return page.keyboard.press("Enter");
  }
  throw new Error(`Tab never reaches "${name}"`);
}

const follow = (page: Page, name: string) => press(page, page.locator("main").getByRole("link", { name, exact: true }), name);

/** Waits for the page at an address, and for it to say that it is this one. */
async function arrive(page: Page, path: string, name: string): Promise<void> {
  await page.waitForURL((url) => url.pathname === `${MOUNT}${path}`).catch(() => {
    throw new Error(`it should have led to ${path}, and is at ${new URL(page.url()).pathname}`);
  });
  await page.locator(".nx-trail [aria-current=page]").getByText(name, { exact: true }).waitFor();
}

const REFUSED = "The last build left changes that are not saved yet.", WAY_ON = "See this computer";
/** The names of the cards on Home. */
const cards = async (page: Page) => (await page.locator("main h3").allTextContents()).join("\n");

export const WALKS: Walk[] = [
  {
    name: "Opening a request from Home", from: "/",
    async go({ page }) {
      await follow(page, "Search the logbook");
      await arrive(page, "/requests/search", "Search the logbook");
    },
  },
  {
    name: "Opening a build from Builds", from: "/building",
    async go({ page }) {
      await follow(page, "Photos on a walk");
      await arrive(page, "/building/photos", "Photos on a walk");
    },
  },
  {
    name: "A refusal and its way on", from: "/requests/search",
    async go({ page, server }) {
      server.replies["build-now"] = { ok: false, said: REFUSED, ways: [{ label: WAY_ON, open: "/computer" }] };
      const button = page.locator("main").getByRole("button", { name: "Build it", exact: true });
      await press(page, button, "Build it");
      // Beside the button, not somewhere else on the page.
      await button.locator("xpath=..").getByRole("alert").getByText(REFUSED).waitFor();
      await follow(page, WAY_ON);
      await arrive(page, "/computer", "This computer");
    },
  },
  {
    name: "The server goes away and comes back", from: "/",
    async go({ page, server, heard }) {
      const before = await cards(page), line = page.locator(".nx-line");
      const same = async (when: string) => {
        if (!before || await cards(page) !== before) throw new Error(`${when}, Home no longer shows what it showed`);
      };
      server.down = true;
      await line.getByText("Your project isn't answering.").waitFor();
      await same("With the server away");
      // Pressed while it is still away, since the button goes with the sentence once an answer comes.
      await press(page, line.getByRole("button", { name: "Try now" }), "Try now");
      server.down = false;
      await page.locator(".nx-line:empty").waitFor({ state: "attached" });
      await same("With the server back");
      // Nobody was there to answer these.
      heard.requests = heard.requests.filter((r) => !r.includes(APP_STATE_PATH));
    },
  },
];

/** Everything that went wrong on one walk. The server is left as it was. */
export async function walk(context: BrowserContext, origin: string, server: FakeServer, one: Walk, look: Look): Promise<string[]> {
  const { page, heard, drawn } = await open(context, origin, { path: one.from }, look);
  try {
    if (!drawn) return [...wrongIn(heard), "it was never drawn"];
    const stopped = await one.go({ page, server, heard }).then(() => [], (why: unknown) => [firstLine(why)]);
    return [...wrongIn(heard), ...stopped];
  } finally {
    server.down = false;
    server.replies = {};
    await page.close();
  }
}
