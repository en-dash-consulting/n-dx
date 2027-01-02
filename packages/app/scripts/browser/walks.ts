import type { BrowserContext, Locator, Page } from "playwright";
import { APP_STATE_PATH } from "../../src/contract.js";
import { TRUST_ACCEPT_PATH } from "../../src/source/trust.js";
import type { FakeServer } from "../../tests/fake/server.js";
import { BYPASS } from "../../tests/fake/trust.js";
import type { Look } from "./pages.js";
import { wrongIn, type Heard } from "./problems.js";
import { MOUNT } from "./site.js";
import { firstLine, open } from "./visit.js";

/* WAYS THROUGH THE PAGES WITH THE KEYBOARD ALONE. A walk throws where it can't go on. */

interface Walker { page: Page; server: FakeServer; heard: Heard }
export interface Walk { name: string; from: string; go: (walker: Walker) => Promise<void> }

/** More presses of Tab than any page has stops. */
const MOST = 200;

/** Goes to something by Tab. */
export async function reach(page: Page, what: Locator, name: string): Promise<void> {
  await what.waitFor();
  for (let n = 0; n < MOST; n += 1) {
    await page.keyboard.press("Tab");
    if (await what.evaluate((e) => e === document.activeElement)) return;
  }
  throw new Error(`Tab never reaches "${name}"`);
}
/** Goes to something by Tab and presses Enter on it. */
export async function press(page: Page, what: Locator, name: string): Promise<void> {
  await reach(page, what, name);
  await page.keyboard.press("Enter");
}
export const button = (page: Page, name: string) =>
  press(page, page.locator("main").getByRole("button", { name, exact: true }), name);

/** Types into the field on Home and presses Enter in it. */
export async function ask(page: Page, words: string): Promise<void> {
  await reach(page, page.getByLabel("Describe your request"), "Describe your request");
  await page.keyboard.type(words);
  await page.keyboard.press("Enter");
}
export const headed = (page: Page, name: string) =>
  page.locator("main").getByRole("heading", { level: 1, name, exact: true }).waitFor();
/** Saves the draft that is on the page, and finds it in Pending work. */
async function saveDraft(page: Page): Promise<void> {
  await headed(page, "Is this right?");
  await button(page, "Save for later");
  await arrive(page, "/pending", "Pending work");
  await page.getByRole("region", { name: "Just saved" }).waitFor();
}

const follow = (page: Page, name: string) => press(page, page.locator("main").getByRole("link", { name, exact: true }), name);

/** Waits for the page at an address, and for it to say that it is this one. */
export async function arrive(page: Page, path: string, name: string): Promise<void> {
  await page.waitForURL((url) => url.pathname === `${MOUNT}${path}`).catch(() => {
    throw new Error(`it should have led to ${path}, and is at ${new URL(page.url()).pathname}`);
  });
  await page.locator(".nx-trail [aria-current=page]").getByText(name, { exact: true }).waitFor();
}

/** Waits for something to have the keyboard without a press of Tab. */
export async function holds(page: Page, what: Locator, name: string): Promise<void> {
  await what.waitFor();
  const has = await page.waitForFunction((e) => e === document.activeElement, await what.elementHandle(), { timeout: 5000 })
    .then(() => true, () => false);
  if (!has) throw new Error(`"${name}" doesn't have the keyboard`);
}
/** One thing lies over no part of another. */
async function clearOf(one: Locator, other: Locator): Promise<void> {
  const [a, b] = [await one.boundingBox(), await other.boundingBox()];
  if (!a || !b) throw new Error("the message or the decision isn't on the page");
  const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
  if (!apart) throw new Error("the message lies over the decision");
}

const REFUSED = "The last build left changes that are not saved yet.", WAY_ON = "See this computer";
const MAY = "What your project may do";
/** Presses Build on a request of a project nobody allowed yet, and follows the way on. */
async function refusedForTrust(page: Page, server: FakeServer): Promise<void> {
  const ways = [{ label: "See what they allow", open: "/trust" }];
  const said = "This project comes with settings that let the AI do more than usual.";
  server.replies["build-now"] = { ok: false, said, needs: "trust", ways };
  await button(page, "Build it");
  await follow(page, "See what they allow");
  await arrive(page, "/trust", MAY);
  // Until it is there, nothing was read yet.
  await page.getByRole("button", { name: "Allow this project", exact: true }).waitFor();
}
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
    name: "From typing to a saved request", from: "/",
    async go({ page }) {
      await ask(page, "Let me put a drawing on a walk");
      await saveDraft(page);
    },
  },
  {
    name: "To a saved request by way of a question", from: "/",
    async go({ page }) {
      await ask(page, "Something nicer");
      await headed(page, "Who is it for?");
      await button(page, "Members");
      await saveDraft(page);
    },
  },
  {
    name: "To a saved request from an answer", from: "/",
    async go({ page }) {
      await ask(page, "Can I print a walk?");
      await headed(page, "You asked a question");
      await button(page, "It's something to build");
      await saveDraft(page);
    },
  },
  {
    name: "To a saved request from one that is here already", from: "/",
    async go({ page }) {
      await ask(page, "Weather on the day");
      await headed(page, "This is done already");
      await button(page, "It's something else");
      await saveDraft(page);
    },
  },
  {
    name: "An own answer typed under one answer, and another one saved", from: "/",
    async go({ page }) {
      await ask(page, "Something nicer");
      await headed(page, "Who is it for?");
      await button(page, "Members");
      await headed(page, "Is this right?");
      await page.goBack();
      await headed(page, "Who is it for?");
      await reach(page, page.getByLabel("Or say it in your own words"), "Or say it in your own words");
      await page.keyboard.type("Only for guides");
      await page.goForward();
      await saveDraft(page);
      await follow(page, "See what isn't saved");
      await page.getByText("Your answer: “Only for guides”").waitFor();
      await follow(page, "Something nicer");
      await headed(page, "Who is it for?");
      if (await page.getByLabel("Or say it in your own words").inputValue() !== "Only for guides") throw new Error("the answer is gone");
    },
  },
  {
    name: "A save that is answered after somebody left and came back", from: "/",
    async go({ page, server }) {
      await ask(page, "Let me put a drawing on a walk");
      await headed(page, "Is this right?");
      let answer = () => undefined as void;
      const held = new Promise<void>((resolve) => { answer = resolve; });
      server.before = (one) => (one.path.endsWith("/act/save") ? held : Promise.resolve());
      await button(page, "Save for later");
      await page.goBack();
      await headed(page, "What do you want to build or change?");
      await page.goForward();
      await page.locator("main").getByRole("button", { name: "Saving…", exact: true }).waitFor();
      if (await page.getByLabel("Line 1", { exact: true }).isEditable()) throw new Error("a line that is on its way can be changed");
      answer();
      await arrive(page, "/pending", "Pending work");
      await page.getByRole("region", { name: "Just saved" }).waitFor();
    },
  },
  {
    name: "Keeping a result, taking it out and putting it back", from: "/result/distance",
    async go({ page }) {
      await headed(page, "Distance in miles is ready to try");
      await button(page, "Keep it");
      await headed(page, "Distance in miles is kept");
      await button(page, "Undo");
      await holds(page, page.getByRole("button", { name: "Leave it in", exact: true }), "Leave it in");
      await page.keyboard.press("Escape");
      await holds(page, page.locator("main").getByRole("button", { name: "Undo", exact: true }), "Undo");
      await page.keyboard.press("Enter");
      await button(page, "Take it out");
      const out = page.getByRole("article", { name: "“Distance in miles” was taken out", exact: true });
      await holds(page, out, "the message");
      await clearOf(out, page.locator(".nx-decide"));
      await press(page, out.getByRole("button", { name: "Put it back", exact: true }), "Put it back");
      await holds(page, page.getByRole("article", { name: "“Distance in miles” is back", exact: true }), "the message");
      await headed(page, "Distance in miles");
    },
  },
  {
    name: "From Find to a result", from: "/",
    async go({ page }) {
      await page.getByTestId("nav-find").focus();
      await page.keyboard.type("Weather on the day");
      // Home has a link of that name too.
      await page.waitForURL((url) => url.pathname === `${MOUNT}/search`);
      await page.getByTestId("search-heading").getByText("Weather on the day").waitFor();
      await follow(page, "Weather on the day");
      await arrive(page, "/result/weather", "Weather on the day");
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
    name: "Allowing a project, and back to what was being built", from: "/requests/search",
    async go({ page, server }) {
      await refusedForTrust(page, server);
      await button(page, "Allow this project");
      await arrive(page, "/requests/search", "Search the logbook");
      if (server.trust.recorded.length !== 1) throw new Error("it wasn't allowed once");
    },
  },
  {
    name: "Settings that changed while they were read", from: "/requests/search",
    async go({ page, server, heard }) {
      await refusedForTrust(page, server);
      server.trust.change({ findings: [BYPASS] });
      await button(page, "Allow this project");
      await page.getByRole("alert").getByText("These settings changed while you were reading.").waitFor();
      await holds(page, page.locator("h1 .nx-heading"), MAY);
      await page.getByText("The AI never asks before it acts.").waitFor();
      if (server.trust.recorded.length) throw new Error("settings that nobody saw were allowed");
      await button(page, "Allow this project");
      await arrive(page, "/requests/search", "Search the logbook");
      // The refusal is what this is about.
      heard.requests = heard.requests.filter((r) => !r.includes(TRUST_ACCEPT_PATH));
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
  const { page, heard, stopped } = await open(context, origin, { path: one.from }, look);
  try {
    if (stopped.length) return [...wrongIn(heard), ...stopped];
    const lost = await one.go({ page, server, heard }).then(() => [], (why: unknown) => [firstLine(why)]);
    return [...wrongIn(heard), ...lost];
  } finally {
    server.reset();
    await page.close();
  }
}
