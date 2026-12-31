// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { AppActs, AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { changed, drawOver, gate, named, type Drawn } from "./draw.js";
import { fakeServer, type FakeServer } from "./fake/server.js";
import { pressKey, tabTo, write } from "./keyboard.js";

/* The same claim as ask-lost.test.tsx, for what is typed about a request that is saved already. */
const QUESTION = "Should a link stop working after a while?";
const unfinished: AppState = { ...fixture, edges: fixture.edges.filter((e) => e.from !== "sharing") };
const answeredElsewhere = () => changed("sharing", { question: undefined, answer: "Never" }, unfinished).nodes;

let drawn: Drawn;
afterEach(async () => {
  await drawn.close();
  sessionStorage.clear();
});
const main = () => drawn.page.querySelector("main")!;
const text = () => main().textContent!;
const fields = () => [...main().querySelectorAll("textarea")].map((f) => f.value);
const button = (name: string) => [...main().querySelectorAll("button")].find((b) => named(b) === name);
const sent = <Name extends "agree" | "sort-into">(name: Name) =>
  drawn.server.asked.filter((a) => a.path.endsWith(`/act/${name}`)).map((a) => a.body as AppActs[Name]);

/** Opens an address over the same server in the same tab, as a reload does. */
async function at(path: string, server: FakeServer = drawn.server) {
  if (drawn?.page.isConnected) await drawn.close();
  drawn = await drawOver(server, path);
}
/** What /ask lists. */
async function listed(): Promise<string> {
  await at("/ask");
  return main().querySelector(".nx-unsaved")?.textContent ?? "";
}

describe("what a saved request still lacks", () => {
  it("is still on its way after coming back, and its lines can only be read", async () => {
    await at("/ask/sharing", fakeServer(unfinished));
    await write("Line 1", "The link opens");
    const held = gate();
    drawn.server.before = (one) => (one.path.endsWith("/act/agree") ? held.opened : Promise.resolve());
    await drawn.press("Agree on this");
    await drawn.follow("Pending work");
    await drawn.follow("Answer");
    expect(button("Saving…")).toBeDefined();
    expect(main().querySelector<HTMLTextAreaElement>('[aria-label="Line 1"]')!.readOnly).toBe(true);
    // The other panels are not on their way: they can be typed in, and their buttons wait.
    await write(QUESTION, "After a month");
    expect(button("Answer")!.disabled || button("Answer")!.getAttribute("aria-disabled") === "true").toBe(true);
    await drawn.press("Answer");
    expect(sent("agree")).toHaveLength(1);
    await tabTo(QUESTION);
    const typing = document.activeElement;
    await act(async () => held.open());
    expect(document.activeElement).toBe(typing);
    expect(fields()).toEqual(["After a month"]);
    await at("/ask/sharing");
    expect(fields()).toEqual(["After a month"]);
  });

  it("keeps an answer that was given elsewhere meanwhile, and discards it on a press", async () => {
    await at("/ask/sharing", fakeServer(unfinished));
    await write(QUESTION, "After a mon");
    const field = document.activeElement;
    drawn.server.change({ nodes: answeredElsewhere() });
    await drawn.look();
    expect(text()).toContain("This question isn't open anymore. What you typed here may not be saved.");
    expect(document.activeElement).toBe(field);
    expect(button("Answer")).toBeUndefined();
    await write(QUESTION, "After a month");
    expect(await listed()).toContain("Your answer: “After a month”");
    await at("/ask/sharing");
    await pressKey("Discard it");
    expect(text()).not.toContain(QUESTION);
    expect(document.activeElement).toBe(button("Bring it back"));
  });

  it("keeps an answer under its own question when another one is asked", async () => {
    await at("/ask/sharing", fakeServer(unfinished));
    await write(QUESTION, "After a month");
    drawn.server.change({ nodes: changed("sharing", { question: "Who can open it?" }, unfinished).nodes });
    await drawn.look();
    expect([...main().querySelectorAll("form")].map((f) => [f.querySelector("label")!.textContent, f.querySelector("textarea")!.value]))
      .toEqual([["Who can open it?", ""], [QUESTION, "After a month"]]);
  });

  it("keeps the words and says the refusal of an answer that was given already", async () => {
    await at("/ask/sharing", fakeServer(unfinished));
    await write(QUESTION, "After a month");
    const said = "This request has no question waiting for an answer.";
    drawn.server.replies.agree = { ok: false, said, ways: [{ label: "See pending work", open: "/pending" }] };
    drawn.server.change({ nodes: answeredElsewhere() });
    await drawn.press("Answer");
    expect(main().querySelector('[role="alert"]')!.textContent).toContain(said);
    expect(fields()).toContain("After a month");
    expect(text()).toContain("This question isn't open anymore.");
  });

  it.each([
    ["finish line", async () => { await write("Line 1", "The link opens"); await drawn.press("Agree on this"); },
      { nodes: changed("sharing", { done: "It can be sent" }, unfinished).nodes }, "The link opens"],
    ["answer", async () => { await write(QUESTION, "After a month"); await drawn.press("Answer"); },
      { nodes: changed("sharing", { question: "Who can open it?" }, unfinished).nodes }, "After a month"],
    ["part", async () => { await write("The part it changes", "routes"); await drawn.press("Put it there"); },
      { edges: [...unfinished.edges, { kind: "about" as const, from: "sharing", to: "logbook" }] }, "Routes"],
  ])("keeps the words when somebody settled it another way a moment before: %s", async (_, settle, had, typed) => {
    await at("/ask/sharing", fakeServer(unfinished));
    // The page has not looked again, so nothing on it says so before the press.
    drawn.server.change(had);
    await settle();
    expect(main().querySelector('[role="alert"]')!.textContent).toMatch(/Somebody already|question changed/);
    expect(await listed()).toContain(typed);
  });

  it("keeps what was typed when the request leaves the list", async () => {
    await at("/ask/sharing", fakeServer(unfinished));
    await write("Line 1", "The link opens");
    const field = document.activeElement;
    drawn.server.change({
      nodes: unfinished.nodes.filter((n) => n.id !== "sharing"), edges: unfinished.edges.filter((e) => e.to !== "sharing"),
    });
    await drawn.look();
    expect(document.activeElement).toBe(field);
    expect(fields()).toEqual(["The link opens"]);
    expect(text()).toContain("The request isn't in the list anymore. What you typed isn't in it.");
    await drawn.press("Discard it");
    expect(main().querySelector("h1")!.textContent).toBe("This request isn't here");
  });

  it("keeps the part that was picked in a row of pending work, on both pages", async () => {
    const loose = {
      id: "loose", kind: "request" as const, label: "A loose one", stage: "ready", held: "no part", done: "It works", order: 9,
    };
    await at("/pending", fakeServer({ ...fixture, nodes: [...fixture.nodes, loose] }));
    await write("The part A loose one belongs to", "routes");
    expect(await listed()).toContain("A loose one");
    await drawn.follow("A loose one");
    expect(main().querySelector("select")!.value).toBe("routes");
    await at("/pending");
    await drawn.press("Put it there: A loose one");
    expect(sent("sort-into")).toEqual([{ id: "loose", part: "routes" }]);
    expect(await listed()).toBe("");
  });
});

describe("what the record has as it was typed", () => {
  const COUNTED = "One thing you typed isn't saved yet.";
  /** Nothing about it is called unsent: not on its page, not on the list, not on Home. */
  async function known() {
    expect(text()).not.toMatch(/isn't in it|isn't used|may not be saved/);
    expect(await listed()).toBe("");
    await at("/");
    expect(text()).not.toContain(COUNTED);
  }

  it.each([
    ["the answer", () => write(QUESTION, "After a month"), { question: undefined, answer: "After a month" }],
    ["every line", () => write("Line 1", " The link  opens"), { done: "The link opens" }],
  ])("is not unsent after its reply got lost: %s", async (_, type, had) => {
    await at("/ask/sharing", fakeServer(unfinished));
    await type();
    await at("/");
    expect(text()).toContain(COUNTED);
    drawn.server.change({ nodes: changed("sharing", had, unfinished).nodes });
    await at("/ask/sharing");
    await known();
  });

  it("is not unsent when it is the part", async () => {
    await at("/ask/sharing", fakeServer(unfinished));
    await write("The part it changes", "routes");
    drawn.server.change({ edges: [...unfinished.edges, { kind: "about", from: "sharing", to: "routes" }] });
    await at("/ask/sharing");
    await known();
  });

  it("is unsent when one of the lines is missing", async () => {
    await at("/ask/sharing", fakeServer(unfinished));
    await write("Line 1", "The link opens");
    await drawn.press("Add a line");
    await write("Line 2", "It works on a phone");
    drawn.server.change({ nodes: changed("sharing", { done: "The link opens" }, unfinished).nodes });
    await drawn.look();
    expect(text()).toContain("What you typed isn't in it.");
    expect(await listed()).toContain("It works on a phone");
  });

  it("keeps its panel while somebody types past it", async () => {
    await at("/ask/sharing", fakeServer(unfinished));
    await write("Line 1", "The link");
    const field = document.activeElement;
    drawn.server.change({ nodes: changed("sharing", { done: "The link opens" }, unfinished).nodes });
    await drawn.look();
    await write("Line 1", "The link opens");
    expect(document.activeElement).toBe(field);
    expect(text()).toContain("Somebody said this in the meantime.");
    expect(text()).not.toContain("isn't in it");
    await write("Line 1", "The link opens anywhere");
    expect(text()).toContain("What you typed isn't in it.");
  });

  it("isn't guessed when the record doesn't say what the answer was", async () => {
    await at("/ask/sharing", fakeServer(unfinished));
    await write(QUESTION, "After a month");
    drawn.server.change({ nodes: changed("sharing", { question: undefined }, unfinished).nodes });
    await drawn.look();
    expect(text()).toContain("This question isn't open anymore. What you typed here may not be saved.");
    expect(await listed()).toContain("After a month");
  });
});
