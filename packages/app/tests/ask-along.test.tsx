// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppActs } from "../src/contract.js";
import { drawOver, named, type Drawn } from "./draw.js";
import { fakeServer, type FakeServer } from "./fake/server.js";
import { enter, pressKey, write } from "./keyboard.js";

/*
 * WHAT GOES ALONG FROM ONE WORDING TO THE NEXT COUNTS ONCE, where it went. What
 * is saved is never listed as not saved, and what was only left behind still is.
 */
const VAGUE = "Something nicer", WHO = "Who is it for?", OWN = "Or say it in your own words", AGAIN = "Say it another way";
const ONE = "Let me put a drawing on a walk", OTHER = "Let me put a map on a walk", THIRD = "Let me put a photo on a walk";
const LINE = "It is on the page of a walk", ELSE = "No, it's something else.";

let drawn: Drawn;
afterEach(async () => {
  vi.restoreAllMocks();
  await drawn.close();
  sessionStorage.clear();
});
const main = () => drawn.page.querySelector("main")!;
const heading = () => main().querySelector("h1")!.textContent;
const text = () => main().textContent!;
const fields = () => [...main().querySelectorAll("textarea")].map((f) => f.value);
const part = () => main().querySelector("select")!.value;
const button = (name: string) => [...main().querySelectorAll("button")].find((b) => named(b) === name);
const sent = <Name extends "read" | "save">(name: Name) =>
  drawn.server.asked.filter((a) => a.path.endsWith(`/act/${name}`)).map((a) => a.body as AppActs[Name]);
async function at(path: string, server: FakeServer = drawn.server) {
  if (drawn?.page.isConnected) await drawn.close();
  drawn = await drawOver(server, path);
}
const asked = (said: string) => `/ask?${new URLSearchParams({ said })}`;
async function listed(): Promise<string> {
  await at("/ask");
  return main().querySelector(".nx-unsaved")?.textContent ?? "";
}
async function reword(words: string) {
  await drawn.press("Change it");
  await write(AGAIN, words);
  await drawn.press("Read it again");
}
/** Saves, and nothing that was typed is left over. */
async function saveAll() {
  await drawn.press("Save for later");
  expect(text()).not.toContain("Some of what you typed");
  expect(await listed()).toBe("");
}

describe("words that are extended where they were asked", () => {
  const askHome = async (words: string) => {
    await write("Describe your request", words);
    await enter();
  };

  it.each([`${ONE} in color`, `In color: ${ONE.toLowerCase()}.`])("on Home go on from there, as Change it does: %s", async (words) => {
    await at("/", fakeServer());
    await askHome(ONE);
    await write("Line 1", "It shows");
    await drawn.follow("Home");
    await askHome(words);
    expect(fields()).toContain("It shows");
    await saveAll();
    await at("/");
    expect(text()).not.toContain("saved yet");
  });

  it("on the page for asking do too, with an answer that isn't sent yet", async () => {
    await at("/ask", fakeServer());
    await write("Say it in your own words", VAGUE);
    await drawn.press("Ask");
    await write(OWN, "Only for guides");
    await at("/ask");
    await write("Say it in your own words", `${VAGUE} for the hut`);
    await drawn.press("Ask");
    expect(sent("read").at(-1)).toEqual({ said: `${VAGUE} for the hut`, question: WHO, answer: "Only for guides" });
    await saveAll();
  });

  it("go on from what they were changed into since", async () => {
    await at("/", fakeServer());
    await askHome(ONE);
    await reword(OTHER);
    await drawn.follow("Home");
    expect(fields()).toEqual([OTHER]);
    await askHome(`${OTHER} in color`);
    await saveAll();
  });

  it("are another idea when a word of the old ones is gone", async () => {
    await at("/", fakeServer());
    await askHome(ONE);
    await drawn.follow("Home");
    await askHome("Let me put a drawing on a map in color");
    await drawn.press("Save for later");
    expect(await listed()).toContain(ONE);
  });
});

describe("a line and a part that went along", () => {
  async function gone() {
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => (now += 1));
    await at(asked(ONE), fakeServer());
    await write("Line 1", "It shows");
    await write("The part it changes", "routes");
    await reword(OTHER);
    expect([fields()[2], part()]).toEqual(["It shows", "routes"]);
  }

  it("can be changed there, and nothing is left over", async () => {
    await gone();
    await write("Line 3", "It shows in color");
    await write("The part it changes", "logbook");
    await saveAll();
  });

  it("are changed there also after going back and on again", async () => {
    await gone();
    await write("Line 3", "It shows in color");
    await at(asked(ONE));
    expect(fields()[0]).toBe("It shows");
    await write("Line 2", "It is big");
    await reword(OTHER);
    expect(fields()).toEqual([LINE, "It looks right on a phone", "It shows in color", "It is big"]);
    await saveAll();
  });

  it("count at the first words again when something is typed there since", async () => {
    await gone();
    await at(asked(ONE));
    await write("Line 2", "It is big");
    await at(asked(OTHER));
    await drawn.press("Save for later");
    const left = await listed();
    expect(left).toContain("It is big");
    expect(left).not.toContain("It shows");
  });

  it("come back with the entry they went to when that was discarded", async () => {
    await gone();
    await at("/ask");
    const before = main().querySelector(".nx-unsaved")!.textContent;
    await drawn.press(`Discard: ${OTHER}`);
    await drawn.press(`Bring it back: ${OTHER}`);
    expect(main().querySelector(".nx-unsaved")!.textContent).toBe(before);
    await drawn.follow(OTHER);
    expect([fields()[2], part()]).toEqual(["It shows", "routes"]);
    await saveAll();
  });

  it("go along anew after the entry they went to was discarded for good", async () => {
    await gone();
    await at("/ask");
    await drawn.press(`Discard: ${OTHER}`);
    await at(asked(ONE));
    await write("Line 1", "It shows");
    await reword(OTHER);
    expect(fields()).toContain("It shows");
  });

  it("are not left over from either of two first words that were changed into the same ones", async () => {
    await at(asked(ONE), fakeServer());
    await write("Line 1", "It shows");
    await reword(THIRD);
    await at(asked(OTHER));
    await write("Line 1", "It can be printed");
    await reword(THIRD);
    expect(fields().slice(2)).toEqual(["It shows", "It can be printed"]);
    await write("Line 4", "It can be printed in color");
    await saveAll();
  });
});

describe("the same question asked twice", () => {
  const same = { of: "asking" as const, asking: { ask: WHO, why: "It matters.", picks: ["Members", "Visitors"] } };

  it("has two answers, and only what was typed beside a pick belongs to it", async () => {
    const server = fakeServer();
    server.replies.read = { ok: true, reading: same };
    await at(asked(VAGUE), server);
    await drawn.press("Members");
    await write(OWN, "Only for guides");
    server.replies = {};
    await drawn.press("Visitors");
    const answers = { before: [{ question: WHO, answer: "Members" }], question: WHO, answer: "Visitors\nOnly for guides" };
    expect(sent("read").at(-1)).toEqual({ said: VAGUE, ...answers });
    expect([...main().querySelectorAll(".nx-said > div")].map((d) => d.textContent))
      .toEqual([`${WHO}Members`, `${WHO}VisitorsOnly for guides`]);
    await saveAll();
    expect(sent("save")[0]).toMatchObject(answers);
  });

  it("is told apart from an answer beside the pick in what is kept", async () => {
    const reads = async (names: [string, string][]) => {
      await at(`/ask?${new URLSearchParams([["said", ONE], ...names])}`);
      return sent("read").at(-1);
    };
    drawn = await drawOver(fakeServer());
    expect(await reads([["question", WHO], ["picked", "Members"], ["beside", "Guides"]]))
      .toEqual({ said: ONE, question: WHO, answer: "Members\nGuides" });
    expect(await reads([["question", WHO], ["picked", "Members"], ["question", WHO], ["answer", "Guides"]]))
      .toEqual({ said: ONE, before: [{ question: WHO, answer: "Members" }], question: WHO, answer: "Guides" });
  });

  it("is two rounds when it is something else twice", async () => {
    const server = fakeServer();
    server.replies.read = { ok: true, reading: { of: "already", id: "search" } };
    await at(asked(ONE), server);
    await drawn.press("It's something else");
    await drawn.press("It's something else");
    const { question, answer, before } = sent("read").at(-1)!;
    expect(answer).toBe(ELSE);
    expect(before).toEqual([{ question, answer: ELSE }]);
  });
});

describe("other words that are cancelled", () => {
  const escape = () => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));

  it.each([["Cancel", () => pressKey("Cancel")], ["Escape", escape]])("by %s can be brought back", async (_, close) => {
    await at(asked(ONE), fakeServer());
    await pressKey("Change it");
    await write(AGAIN, OTHER);
    await close();
    expect(fields()).not.toContain(OTHER);
    expect(document.activeElement).toBe(button("Change it"));
    expect(text()).toContain("What you typed was discarded.");
    await pressKey("Bring it back");
    expect(fields()).toContain(OTHER);
    expect(document.activeElement).toBe(main().querySelector("textarea"));
    expect(text()).not.toContain("discarded");
  });

  it("are not spoken of when nothing else was typed", async () => {
    await at(asked(ONE), fakeServer());
    await drawn.press("Change it");
    await drawn.press("Cancel");
    expect(text()).not.toContain("discarded");
    expect(button("Bring it back")).toBeUndefined();
  });
});

describe("words that were changed and saved", () => {
  it("aren't listed again by opening the field and closing it", async () => {
    await at(asked(ONE), fakeServer());
    await reword(OTHER);
    await drawn.press("Save for later");
    await at(asked(OTHER));
    expect(heading()).toBe("You asked for this already");
    await drawn.press("Change it");
    await drawn.press("Cancel");
    expect(await listed()).toBe("");
  });
});
