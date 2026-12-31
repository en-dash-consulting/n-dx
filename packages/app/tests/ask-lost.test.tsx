// @vitest-environment jsdom
import "./browser.js";
import axe from "axe-core";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppActs } from "../src/contract.js";
import { changed, drawOver, gate, named, type Drawn } from "./draw.js";
import { fakeServer, type FakeServer } from "./fake/server.js";
import { enter, write } from "./keyboard.js";

/*
 * NOTHING THAT WAS TYPED WHILE ASKING IS EVER LOST, whatever is pressed and in
 * whatever order. Each of these is a way a reader lost words. In every one the
 * words end up in what was sent, on the page, or under "Not saved yet".
 */
const VAGUE = "Something nicer", WHO = "Who is it for?", OWN = "Or say it in your own words", DRAWING = "Let me put a drawing on a walk";
const QUESTION = "Should a link stop working after a while?";

let drawn: Drawn;
afterEach(async () => {
  vi.restoreAllMocks();
  await drawn.close();
  sessionStorage.clear();
});
const main = () => drawn.page.querySelector("main")!;
const heading = () => main().querySelector("h1")!.textContent;
const text = () => main().textContent!;
const fields = () => [...main().querySelectorAll<HTMLTextAreaElement | HTMLInputElement>("textarea, input")].map((f) => f.value);
const button = (name: string) => [...main().querySelectorAll("button")].find((b) => named(b) === name);
const waits = (name: string) => button(name)!.disabled || button(name)!.getAttribute("aria-disabled") === "true";
const sent = <Name extends "read" | "save">(name: Name) =>
  drawn.server.asked.filter((a) => a.path.endsWith(`/act/${name}`)).map((a) => a.body as AppActs[Name]);

/** Opens an address over the same server in the same tab, as Back, Forward and a reload do. */
async function at(path: string, server: FakeServer = drawn.server) {
  if (drawn?.page.isConnected) await drawn.close();
  drawn = await drawOver(server, path);
}
const asked = (said: string, ...answers: [string, string][]) =>
  `/ask?${new URLSearchParams([["said", said], ...answers.flatMap(([q, a]) => [["question", q], ["picked", a]])])}`;
const MEMBERS = asked(VAGUE, [WHO, "Members"]), VISITORS = asked(VAGUE, [WHO, "Visitors"]);
/** What /ask lists, by the words it leads to. */
async function listed(): Promise<string> {
  await at("/ask");
  return main().querySelector(".nx-unsaved")?.textContent ?? "";
}
/** Holds back the replies to one act until it is opened. */
function hold(server: FakeServer, name: string) {
  const held = gate();
  server.before = (one) => (one.path.endsWith(`/act/${name}`) ? held.opened : Promise.resolve());
  return async () => {
    server.before = async () => undefined;
    await act(async () => held.open());
  };
}

describe("words that are being changed", () => {
  it("hold back It's something to build, and are what is saved after it", async () => {
    await at(asked("Can I print a walk?"), fakeServer());
    await drawn.press("Change it");
    await write("Say it another way", "Let me print a walk on paper");
    expect(button("It's something to build")).toBeUndefined();
    expect(text()).toContain("You're still changing your words.");
    await drawn.press("Read it again");
    await drawn.press("Save for later");
    expect(sent("save")[0]!.said).toBe("Let me print a walk on paper");
    expect(await listed()).toBe("");
  });

  it("are on the page when the reading says it is here already", async () => {
    const server = fakeServer();
    server.replies.read = { ok: false, said: "A build is using this project's plan right now.", ways: [] };
    await at(asked("Weather on the day"), server);
    await drawn.press("Change it");
    await write("Say it another way", "Weather for the whole week");
    server.replies = {};
    await at(asked("Weather on the day"));
    expect(heading()).toBe("This is done already");
    expect(fields()).toContain("Weather for the whole week");
    expect(button("It's something else")).toBeUndefined();
    await drawn.press("Read it again");
    expect(sent("read").at(-1)).toEqual({ said: "Weather for the whole week" });
  });

  it("aren't closed by the Escape that ends composing a letter", async () => {
    await at(asked(DRAWING), fakeServer());
    await drawn.press("Change it");
    await write("Say it another way", "Let me draw");
    const escape = (isComposing: boolean) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing }));
    });
    await escape(true);
    expect(fields()).toContain("Let me draw");
    await escape(false);
    expect(fields()).not.toContain("Let me draw");
  });

  it("take an unsent answer, their finish lines and their part along, where they can be taken out", async () => {
    await at(asked(VAGUE), fakeServer());
    await write(OWN, "Only for guides");
    await drawn.press("Change it");
    await write("Say it another way", "A nicer page");
    await drawn.press("Read it again");
    expect(sent("read").at(-1)).toEqual({ said: "A nicer page", question: WHO, answer: "Only for guides" });
    await write("Line 1", "Guides see it first");
    await write("The part it changes", "routes");
    await drawn.press("Change it");
    await write("Say it another way", "A much nicer page for a guide");
    await drawn.press("Read it again");
    expect(fields()).toEqual(["It is on the page of a walk", "It looks right on a phone", "Guides see it first"]);
    expect(main().querySelector("select")!.value).toBe("routes");
    await drawn.press("Take out line 3");
    await drawn.press("Save for later");
    expect(await listed()).toContain("Guides see it first");
  });

  it("are found again after another thing was typed on Home", async () => {
    await at("/", fakeServer());
    await write("Describe your request", DRAWING);
    await enter();
    await drawn.follow("Home");
    await write("Describe your request", "Show the tides");
    await at(asked(DRAWING));
    await drawn.press("Change it");
    await write("Say it another way", "Let me put a map on a walk");
    await drawn.press("Read it again");
    await at("/");
    expect(fields()).toEqual(["Show the tides"]);
    expect(text()).toContain("One thing you typed isn't saved yet.");
    await drawn.follow("See it");
    await drawn.follow("Let me put a map on a walk");
    expect(text()).toContain("Let me put a map on a walk");
    expect(sent("read")).toHaveLength(2);
  });
});

describe("what was typed under other answers", () => {
  it("goes along when an answer is picked, under the same question", async () => {
    await at(asked(VAGUE), fakeServer());
    await write(OWN, "Only for guides");
    await drawn.press("Members");
    expect(main().querySelector(".nx-said")!.textContent).toContain(`${WHO}MembersOnly for guides`);
    await drawn.press("Save for later");
    expect(sent("save")[0]).toMatchObject({ said: VAGUE, question: WHO, answer: "Members\nOnly for guides" });
    expect(text()).not.toContain("Some of what you typed");
    expect(await listed()).toBe("");
  });

  it.each([
    ["an own answer", () => write(OWN, "Only for guides"), "Only for guides"],
    ["other words", async () => {
      await drawn.press("Change it");
      await write("Say it another way", "Only for guides, please");
    }, "Only for guides, please"],
  ])("survives the save of another one: %s", async (_, type, words) => {
    await at(asked(VAGUE), fakeServer());
    await drawn.press("Members");
    await at(asked(VAGUE));
    await type();
    await at(MEMBERS);
    await drawn.press("Save for later");
    expect(text()).toContain("Some of what you typed isn't in it.");
    await drawn.follow("See what isn't saved");
    expect(main().querySelector(".nx-unsaved")!.textContent).toContain(words);
    await drawn.follow(VAGUE);
    expect([...fields(), text()].join()).toContain(words);
  });

  it.each([
    ["Visitors", "Save for later"], [undefined, "Save it as it is"],
  ])("survives as a changed line when %s is pressed instead and saved", async (pick, save) => {
    await at(asked(VAGUE), fakeServer());
    await drawn.press("Members");
    await write("Line 1", "Members see it first");
    await at(asked(VAGUE));
    if (pick) await drawn.press(pick);
    await drawn.press(save);
    expect(text()).toContain("Some of what you typed isn't in it.");
    expect(await listed()).toContain("Members see it first");
    await at(MEMBERS);
    expect(heading()).toBe("Is this right?");
    expect(text()).toContain("What else you typed here isn't in it.");
    expect(fields()).toContain("Members see it first");
    await drawn.press("Let go of the rest");
    expect(heading()).toBe("You asked for this already");
    expect(await listed()).toBe("");
  });

  it("isn't listed for an answer that was only picked", async () => {
    await at(asked(VAGUE), fakeServer());
    await drawn.press("Visitors");
    await at(asked(VAGUE));
    await drawn.press("Members");
    await drawn.press("Save for later");
    expect(await listed()).toBe("");
    await at(VISITORS);
    expect(heading()).toBe("You asked for this already");
  });
});

describe("a save that is on its way", () => {
  /** Saves from Home, leaves, and comes back while it is on its way. */
  const leaveAndComeBack = async (press: string) => {
    await drawn.press(press);
    await drawn.follow("Home");
    await drawn.press("Ask");
  };

  it("is still on its way after coming back, its fields can only be read, and its reply goes on from there", async () => {
    await at("/", fakeServer());
    await write("Describe your request", DRAWING);
    await enter();
    const open = hold(drawn.server, "save");
    await leaveAndComeBack("Save for later");
    expect(button("Saving…")).toBeDefined();
    expect([...main().querySelectorAll("textarea")].map((f) => f.readOnly)).toEqual([true, true]);
    expect(main().querySelector("select")!.disabled).toBe(true);
    expect(waits("Add a line") && waits("Build now") && waits("Change it")).toBe(true);
    await drawn.press("Build now");
    await open();
    expect(heading()).toBe("Pending work");
    expect(sent("save")).toHaveLength(1);
    expect(await listed()).toBe("");
  });

  it("lets go of its own words when nobody is there, and Back finds the request", async () => {
    await at("/", fakeServer());
    await write("Describe your request", DRAWING);
    await enter();
    const open = hold(drawn.server, "save");
    await drawn.press("Save for later");
    await drawn.follow("Home");
    await open();
    expect(heading()).toBe("What do you want to build or change?");
    expect(fields()).toEqual([""]);
    await at(asked(DRAWING));
    expect(heading()).toBe("You asked for this already");
  });

  it("lets go only of what it sent, when a line was changed after a reload", async () => {
    await at(asked(DRAWING), fakeServer());
    await write("Line 1", "It shows");
    const open = hold(drawn.server, "save");
    await drawn.press("Save for later");
    await at(asked(DRAWING));
    await write("Line 1", "It shows in color");
    await open();
    expect(await listed()).toContain("Your finish line: “It shows in color”");
    await at(asked(DRAWING));
    expect(fields()).toContain("It shows in color");
    expect(text()).toContain("What else you typed here isn't in it.");
  });

  it("holds back every answer while it is saved as it is", async () => {
    await at("/", fakeServer());
    await write("Describe your request", VAGUE);
    await enter();
    const open = hold(drawn.server, "save");
    await leaveAndComeBack("Save it as it is");
    expect(waits("Members") && waits("Answer")).toBe(true);
    await drawn.press("Members");
    expect(sent("read")).toHaveLength(1);
    await open();
    expect(heading()).toBe("Pending work");
  });

  it("says a refusal that came while nobody was there", async () => {
    await at("/", fakeServer());
    await write("Describe your request", DRAWING);
    await enter();
    await write("Line 1", "It shows");
    const open = hold(drawn.server, "save");
    drawn.server.replies.save = { ok: false, said: "This project's plan could not be read.", ways: [] };
    await drawn.press("Save for later");
    await drawn.follow("Home");
    await open();
    await drawn.press("Ask");
    expect(main().querySelector('[role="alert"]')!.textContent).toContain("could not be read");
    expect(fields()).toContain("It shows");
  });

  it("waits for a reading that was asked for first, so what comes of it can be typed in", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const server = fakeServer();
    server.before = async (one) => { if (one.path.endsWith("/act/read")) throw new TypeError("Failed to fetch"); };
    await at(asked(DRAWING), server);
    expect(button("Save it as it is")).toBeDefined();
    const open = hold(server, "read");
    await drawn.press("Try again");
    await drawn.press("Save it as it is");
    expect(sent("save")).toEqual([]);
    await open();
    await write("Line 1", "It shows");
    expect(sent("save")).toEqual([]);
    await at(asked(DRAWING));
    expect(fields()).toContain("It shows");
  });
});

describe("the field on Home", () => {
  it("asks on Enter, and begins a line on Shift and Enter", async () => {
    await at("/", fakeServer());
    await write("Describe your request", "Show the tides\nof the day");
    const key = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true });
    await act(async () => void document.activeElement!.dispatchEvent(key));
    expect(key.defaultPrevented).toBe(false);
    expect(sent("read")).toEqual([]);
    await enter();
    expect(sent("read")).toEqual([{ said: "Show the tides\nof the day" }]);
  });

  it("stays while words are in it, though nothing can be asked right now", async () => {
    await at("/", fakeServer());
    await write("Describe your request", DRAWING);
    drawn.server.change({ can: [] });
    await drawn.look();
    expect(fields()).toEqual([DRAWING]);
    expect(text()).toContain("Asking isn't possible right now.");
    await at("/ask");
    expect(fields()).toEqual([DRAWING]);
  });
});

describe("a browser that can't keep something", () => {
  it("says that a reload would lose it, and shows no older version after one", async () => {
    await at(asked(DRAWING), fakeServer());
    await write("Line 1", "An older line");
    expect(text()).not.toContain("A reload would lose it.");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    await write("Line 1", "The newest line");
    expect(text()).toContain("This browser can't keep what you typed. A reload would lose it.");
    vi.restoreAllMocks();
    await at(asked(DRAWING));
    expect(fields()).not.toContain("An older line");
  });

  it("makes no address the server would refuse", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    const long = "A walk can have a drawing. ".repeat(200).trim();
    await at("/ask", fakeServer());
    await write("Say it in your own words", long);
    await drawn.press("Ask");
    expect(sent("read")).toEqual([{ said: long }]);
    await drawn.follow("Home");
    await write("Describe your request", "Something else entirely");
    await drawn.follow("See it");
    const links = [...main().querySelectorAll(".nx-unsaved a")].map((a) => a.getAttribute("href")!);
    expect(links).toHaveLength(1);
    expect(links[0]!.length).toBeLessThan(4_000);
  });
});

describe("every place that keeps something", () => {
  it("has names a screen reader can say", async () => {
    const names = async () => {
      const { violations } = await axe.run(drawn.page, { rules: { "color-contrast": { enabled: false } } });
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`)).toEqual([]);
    };
    await at(asked(VAGUE), fakeServer());
    await drawn.press("Members");
    await write("Line 1", "Members see it first");
    await at(asked(VAGUE));
    await drawn.press("Save it as it is");
    await names();
    await at(MEMBERS);
    await names();
    await at("/ask/sharing");
    await write(QUESTION, "After a month");
    drawn.server.change({ nodes: changed("sharing", { question: undefined }).nodes });
    await drawn.look();
    await names();
    await at("/ask");
    expect(main().querySelectorAll(".nx-unsaved li")).toHaveLength(2);
    await names();
  });
});

describe("two questions", () => {
  it("show every answer under its own question, and go in one answer with the newest first", async () => {
    const path = asked(DRAWING, [WHO, "Members"], ["How big?", "Small"]);
    await at(path, fakeServer());
    expect([...main().querySelectorAll(".nx-said > div")].map((d) => d.textContent)).toEqual([`${WHO}Members`, "How big?Small"]);
    expect(sent("read")).toEqual([{ said: DRAWING, question: "How big?", answer: `Small\n\n${WHO}\nMembers` }]);
  });
});
