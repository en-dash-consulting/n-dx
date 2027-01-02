import type { Locator, Page } from "playwright";
import { fixture } from "../../src/source/fixture.js";
import { COPY, savesUnbuilt, UNSAVED } from "../../tests/fake/unbuilt.js";
import { LEFT } from "./pages.js";
import { arrive, ask, button, headed, holds, press, reach, type Walk } from "./walks.js";

/* WHAT WAS SAVED AND NOT BUILT, A QUESTION THAT CHANGED, AND A STOPPED BUILD THAT LEFT ITS WORK IN THE FOLDER. */

const refusalOn = (page: Page) => page.locator("main").getByRole("alert");
const field = (page: Page, name: string) => page.locator("main").getByLabel(name, { exact: true });

/** The note is on the line of its own button or right under it, before anything else that can be pressed. */
async function belongsTo(way: Locator, note: Locator, next: Locator): Promise<void> {
  const [a, b, c] = [await way.boundingBox(), await note.boundingBox(), await next.boundingBox()];
  if (!a || !b || !c) throw new Error("a way on or its note isn't on the page");
  const beside = b.y < a.y + a.height && b.x >= a.x + a.width, under = b.y >= a.y + a.height - 1 && b.x < a.x + a.width;
  if (!beside && !under) throw new Error("the note is not beside its button or under it");
  if (c.y < Math.max(a.y + a.height, b.y + b.height) - 1) throw new Error("another way on is on the line of the note");
}

export const REFUSED_WALKS: Walk[] = [
  {
    name: "A refusal with a note, and the way on that has it", from: "/requests/search",
    async go({ page, server }) {
      server.replies["build-now"] = UNSAVED("search");
      await button(page, "Build it");
      const way = refusalOn(page).getByRole("button", { name: "Build anyway", description: COPY, exact: true });
      await belongsTo(way, refusalOn(page).getByText(COPY), refusalOn(page).getByRole("button", { name: "Try again", exact: true }));
      server.replies = {};
      await press(page, way, "Build anyway");
      await refusalOn(page).waitFor({ state: "detached" });
    },
  },
  {
    name: "A request that is saved and isn't being built", from: "/",
    async go({ page, server }) {
      await ask(page, "Let me put a drawing on a walk");
      await headed(page, "Is this right?");
      savesUnbuilt(server, "save", UNSAVED, { fields: { question: "Who may draw?" } });
      await button(page, "Build now");
      await page.waitForURL((url) => url.pathname.includes("/requests/"));
      await refusalOn(page).getByText("You have changes in this folder").waitFor();
      server.replies = {};
      const saves = server.asked.filter((one) => one.path.endsWith("/act/save")).length;
      await button(page, "Build anyway");
      await refusalOn(page).waitFor({ state: "detached" });
      if (server.asked.filter((one) => one.path.endsWith("/act/save")).length !== saves) throw new Error("it was saved a second time");
    },
  },
  {
    name: "A question that changed while it was answered", from: "/ask/sharing",
    async go({ page, server, heard }) {
      const old = "Should a link stop working after a while?", now = "Who may open a link?";
      await reach(page, field(page, old), old);
      await page.keyboard.type("After a month");
      server.change({ nodes: fixture.nodes.map((n) => (n.id === "sharing" ? { ...n, question: now } : n)) });
      await button(page, "Answer");
      await field(page, now).waitFor();
      await button(page, "See the question");
      await holds(page, field(page, now), now);
      if (await field(page, now).inputValue()) throw new Error("the new question has an answer already");
      if (await field(page, old).inputValue() !== "After a month") throw new Error("what was typed is gone");
      // The refusal is what this is about.
      heard.requests = heard.requests.filter((r) => !r.includes("/act/agree"));
    },
  },
  {
    name: "Stopping a build that leaves its work in the folder, and setting it aside", from: "/building/photos",
    async go({ page, server }) {
      const said = "The build is stopped. What it had done is still in the folder, because app.log keeps changing.";
      server.before = async (one) => {
        if (!one.path.endsWith("/act/stop-build")) return;
        server.change({ nodes: fixture.nodes.map((n) => (n.id === "photos" ? { ...n, ...LEFT } : n)) });
        server.before = async () => undefined;
      };
      server.replies["stop-build"] = { ok: false, said, ways: [{ label: "Try again", act: "stop-build", args: { id: "photos" } }] };
      await button(page, "Stop it");
      await refusalOn(page).getByText(said).waitFor();
      await page.locator("main").getByRole("button", { name: "Stop it", exact: true }).waitFor({ state: "detached" });
      server.replies = {};
      await button(page, "Try again");
      await holds(page, page.getByRole("article", { name: "“Photos on a walk” was stopped", exact: true }), "the message");
      await arrive(page, "/building/photos", "Photos on a walk");
    },
  },
  {
    name: "Building over what can't be set aside", from: "/requests/photos",
    async go({ page, server }) {
      const photos = (fields: object) => server.change({ nodes: fixture.nodes.map((n) => (n.id === "photos" ? { ...n, ...fields } : n)) });
      photos(LEFT);
      server.replies["stop-build"] = {
        ok: false, said: "The build is stopped. What it had done is still in the folder, because app.log keeps changing.",
        ways: [
          { label: "Try again", act: "stop-build", args: { id: "photos" } },
          { label: "Build anyway", act: "build-now", args: { id: "photos", without: ["unsaved-work"] }, note: COPY },
        ],
      };
      await button(page, "Set it aside");
      server.replies = { "build-now": { ok: true, id: "photos" } };
      server.before = async (one) => { if (one.path.endsWith("/act/build-now")) photos({}); };
      await button(page, "Build anyway");
      await page.locator("main").getByRole("link", { name: "Watch it", exact: true }).waitFor();
      // The button that was pressed is gone, and the next Tab still goes on from the page.
      await holds(page, page.locator("h1 .nx-heading"), "Photos on a walk");
    },
  },
];
