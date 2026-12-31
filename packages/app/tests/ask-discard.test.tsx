// @vitest-environment jsdom
import "./browser.js";
import { afterEach, describe, expect, it } from "vitest";
import { fixture } from "../src/source/fixture.js";
import { changed, drawOver, named, type Drawn } from "./draw.js";
import { fakeServer, type FakeServer } from "./fake/server.js";
import { pressKey, write } from "./keyboard.js";

/* DISCARDING WHAT WAS TYPED TAKES ONE PRESS, and so does taking that back for as long as the page is open. */
const VAGUE = "Something nicer", OWN = "Or say it in your own words", DRAWING = "Let me put a drawing on a walk";
const QUESTION = "Should a link stop working after a while?";
const asked = (said: string) => `/ask?${new URLSearchParams({ said })}`;

let drawn: Drawn;
afterEach(async () => {
  await drawn.close();
  sessionStorage.clear();
});
const main = () => drawn.page.querySelector("main")!;
const heading = () => main().querySelector("h1")!.textContent;
const text = () => main().textContent!;
const fields = () => [...main().querySelectorAll<HTMLTextAreaElement>("textarea")].map((f) => f.value);
const list = () => [...main().querySelectorAll(".nx-unsaved li > div")].map((row) => row.textContent);
const reads = () => drawn.server.asked.filter((a) => a.path.endsWith("/act/read")).length;
async function at(path: string, server: FakeServer = drawn.server) {
  if (drawn?.page.isConnected) await drawn.close();
  drawn = await drawOver(server, path);
}

describe("under Not saved yet", () => {
  async function two() {
    await at(asked(VAGUE), fakeServer());
    await write(OWN, "Only for guides");
    await at(asked(DRAWING));
    await write("Line 1", "It can be printed");
    await at("/ask");
    expect(list()).toHaveLength(2);
  }

  it("says so in its place, and the same button brings all of it back without another reading", async () => {
    await two();
    const before = list(), row = before.findIndex((x) => x!.startsWith(VAGUE)), n = reads();
    await pressKey(`Discard: ${VAGUE}`);
    expect(list()[row]).toBe(`Discarded “${VAGUE}”.`);
    expect(list()[1 - row]).toBe(before[1 - row]);
    expect(named(document.activeElement!)).toBe(`Bring it back: ${VAGUE}`);
    await drawn.press(`Bring it back: ${VAGUE}`);
    expect(list()).toEqual(before);
    await drawn.follow(VAGUE);
    expect(fields()).toEqual(["Only for guides"]);
    expect(reads()).toBe(n);
  });

  it("each keeps its place when both are discarded, and is gone once the page is left", async () => {
    await two();
    const [first, second] = list().map((x) => (x!.startsWith(VAGUE) ? VAGUE : DRAWING));
    await drawn.press(`Discard: ${second}`);
    await drawn.press(`Discard: ${first}`);
    expect(list()).toEqual([`Discarded “${first}”.`, `Discarded “${second}”.`]);
    await drawn.press(`Bring it back: ${second}`);
    expect(list()[0]).toBe(`Discarded “${first}”.`);
    await at("/ask");
    expect(list().map((x) => x!.startsWith(second!))).toEqual([true]);
  });

  it("brings back every wording that wasn't listed because another one held it", async () => {
    await at(asked(VAGUE), fakeServer());
    await write(OWN, "Only for guides");
    await drawn.press("Answer");
    await at("/ask");
    const before = { ...sessionStorage };
    expect(list()).toHaveLength(1);
    await drawn.press(`Discard: ${VAGUE}`);
    await drawn.press(`Bring it back: ${VAGUE}`);
    expect({ ...sessionStorage }).toEqual(before);
  });

  it("works for what was typed about a saved request too", async () => {
    await at("/ask/sharing", fakeServer());
    await write(QUESTION, "After a month");
    await at("/ask");
    const before = list();
    await drawn.press("Discard: Share a route by link");
    expect(list()).toEqual(["Discarded “Share a route by link”."]);
    await drawn.press("Bring it back: Share a route by link");
    expect(list()).toEqual(before);
    await at("/ask/sharing");
    expect(fields()).toContain("After a month");
  });
});

describe("on the page it was typed on", () => {
  it("brings back what was typed beside words that were saved another way", async () => {
    await at(asked(VAGUE), fakeServer());
    await drawn.press("Members");
    await write("Line 1", "Members see it first");
    await at(asked(VAGUE));
    await drawn.press("Save it as it is");
    const members = `/ask?${new URLSearchParams([["said", VAGUE], ["question", "Who is it for?"], ["picked", "Members"]])}`;
    await at(members);
    await drawn.press("Discard the rest");
    expect(heading()).toBe("You asked for this already");
    expect(document.activeElement!.textContent).toBe("Bring it back");
    await drawn.press("Bring it back");
    expect(heading()).toBe("Is this right?");
    expect(fields()).toContain("Members see it first");
    await at("/ask");
    expect(text()).toContain("Members see it first");
  });

  /** With a way to tell it is finished, so that only the question is open. */
  const answered = (question?: string) => changed("sharing", { question, done: "The link opens" }).nodes;

  it("brings back an answer beside the one that was typed since", async () => {
    await at("/ask/sharing", fakeServer({ ...fixture, nodes: answered(QUESTION) }));
    await write(QUESTION, "After a month");
    drawn.server.change({ nodes: answered() });
    await drawn.look();
    await drawn.press("Discard it");
    expect(fields()).toEqual([]);
    drawn.server.change({ nodes: answered(QUESTION) });
    await drawn.look();
    await write(QUESTION, "Never");
    await drawn.press("Bring it back");
    expect(fields()).toEqual(["After a month\nNever"]);
    expect(text()).not.toContain("discarded");
  });

  it("brings back everything that was discarded there with one press, also when the request is gone", async () => {
    await at("/ask/sharing", fakeServer());
    await write(QUESTION, "After a month");
    await write("Line 1", "The link opens");
    drawn.server.change({
      nodes: fixture.nodes.filter((n) => n.id !== "sharing"), edges: fixture.edges.filter((e) => ![e.from, e.to].includes("sharing")),
    });
    await drawn.look();
    await drawn.press("Discard it");
    await drawn.press("Discard it");
    expect(heading()).toBe("This request isn't here");
    await drawn.press("Bring it back");
    expect(heading()).toBe("Share a route by link");
    expect(fields()).toEqual(["After a month", "The link opens"]);
  });
});
