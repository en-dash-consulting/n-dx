// @vitest-environment jsdom
import "./browser.js";
import axe from "axe-core";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppActs, AppState, Draft } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { draw, drawOver, gate, type Drawn } from "./draw.js";
import { fakeServer, type FakeServer } from "./fake/server.js";
import { enter, pressKey, tabTo, write } from "./keyboard.js";

const DRAWING = "Let me put a drawing on a walk";
/** What a project's own server can do today. */
const REAL: AppState = { ...fixture, can: ["read", "save", "agree", "sort-into", "build-sooner"] };
const draft: Draft = {
  label: "A drawing on a walk", plain: "A walk can have a drawing.", done: ["A drawing shows", "It can be removed"], plan: ["Add it"],
  part: "logbook",
};

let drawn: Drawn;
afterEach(async () => {
  vi.useRealTimers();
  await drawn.close();
  sessionStorage.clear();
});
const main = () => drawn.page.querySelector("main")!;
const heading = () => main().querySelector("h1")!.textContent;
const text = () => main().textContent!;
const ask = (said: string, state = fixture) => draw(state, `/ask?said=${encodeURIComponent(said)}`).then((d) => (drawn = d));
const over = (server: FakeServer, said = DRAWING) => drawOver(server, `/ask?said=${encodeURIComponent(said)}`).then((d) => (drawn = d));
const sent = <Name extends "read" | "save">(name: Name) =>
  drawn.server.asked.filter((a) => a.path.endsWith(`/act/${name}`)).map((a) => a.body as AppActs[Name]);
const saved = () => main().querySelector('[aria-label="Just saved"]')?.textContent;
const reading = (drafted: Draft, state = fixture) => {
  const server = fakeServer(state);
  server.replies.read = { ok: true, reading: { of: "draft", draft: drafted } };
  return over(server);
};

describe("from typing to a saved request, with the keyboard alone", () => {
  const type = async (words: string) => {
    drawn = await draw(fixture);
    await write("Describe your request", words);
    await enter();
  };
  const save = async () => {
    expect(heading()).toBe("Is this right?");
    await pressKey("Save for later");
    expect(heading()).toBe("Pending work");
    expect(saved()).toMatch(/^Saved/);
    expect(document.activeElement).toBe(main().querySelector("h1"));
  };

  it("goes through a draft", async () => {
    await type(DRAWING);
    expect(document.activeElement!.textContent).toBe("Is this right?");
    await save();
    expect(sent("save")[0]).toMatchObject({ said: DRAWING });
    expect(sent("save")[0]).not.toHaveProperty("build");
  });

  it("goes through a question, answered with a pick", async () => {
    await type("Something nicer");
    expect(heading()).toBe("Who is it for?");
    await pressKey("Members");
    await save();
    const both = { said: "Something nicer", question: "Who is it for?", answer: "Members" };
    expect(sent("read")).toEqual([{ said: "Something nicer" }, both]);
    expect(sent("save")[0]).toMatchObject(both);
  });

  it("goes through a question, answered in their own words", async () => {
    await type("Something nicer");
    await write("Or say it in your own words", "Only for guides");
    await pressKey("Answer");
    await save();
    expect(sent("save")[0]).toMatchObject({ question: "Who is it for?", answer: "Only for guides" });
  });

  it("goes through an answer, when it is something to build after all", async () => {
    await type("Can I print a walk?");
    expect(heading()).toBe("You asked a question");
    expect(text()).toContain("Yes. A member can do that");
    await pressKey("It's something to build");
    await save();
  });

  it("goes through a request that is here already, when it is something else", async () => {
    await type("Weather on the day");
    expect(heading()).toBe("This is done already");
    expect(text()).toContain("It was kept yesterday.");
    expect([...main().querySelectorAll("a")].find((a) => a.textContent === "See the result")!.getAttribute("href")).toBe("/result/weather");
    await pressKey("It's something else");
    await save();
  });
});

describe("what was typed", () => {
  it("is read once, and a reload finds what was read and what was changed", async () => {
    await ask(DRAWING);
    await write("Line 2", "It looks right on paper");
    await write("The part it changes", "routes");
    await drawn.close();
    await ask(DRAWING);
    expect(sent("read")).toEqual([]);
    await pressKey("Save for later");
    expect(sent("save")[0]!.draft).toMatchObject({ done: ["It is on the page of a walk", "It looks right on paper"], part: "routes" });
  });

  it("is still on Home when somebody goes back there, until it is saved", async () => {
    drawn = await draw(fixture);
    await write("Describe your request", DRAWING);
    await drawn.press("Ask");
    await drawn.follow("Home");
    expect(main().querySelector("textarea")!.value).toBe(DRAWING);
    expect(text()).not.toContain("saved yet");
    await drawn.press("Ask");
    expect(sent("read")).toHaveLength(1);
    await drawn.press("Save for later");
    await drawn.follow("Home");
    expect(main().querySelector("textarea")!.value).toBe("");
    expect(text()).not.toContain("saved yet");
  });

  it("is kept for the tab when it is too long for an address, and all of it is sent", async () => {
    const long = `${"A walk can have a drawing on it. ".repeat(110)}The end`;
    drawn = await draw(fixture, "/ask");
    await write("Say it in your own words", long);
    await drawn.press("Ask");
    expect(sent("read")).toEqual([{ said: long }]);
    expect(text()).not.toContain("The end");
    await drawn.press("Show all of it");
    expect(text()).toContain("The end");
  });

  it("is kept as it is being changed, and is read again only when it is sent", async () => {
    await ask(DRAWING);
    await drawn.press("Change it");
    await write("Say it another way", "Let me put a map on a walk");
    await drawn.close();
    await ask(DRAWING);
    expect(main().querySelector<HTMLTextAreaElement>(".nx-said textarea")!.value).toBe("Let me put a map on a walk");
    expect(sent("read")).toEqual([]);
    await drawn.press("Read it again");
    expect(sent("read")).toEqual([{ said: "Let me put a map on a walk" }]);
  });

  it("isn't left behind by an answer while other words are still being typed", async () => {
    await ask("Something nicer");
    await drawn.press("Change it");
    await write("Say it another way", "A nicer page for visitors");
    const answers = () => [...main().querySelectorAll<HTMLButtonElement>(".nx-options button")];
    expect(answers().map((b) => b.disabled)).toEqual([true, true, true]);
    await write("Or say it in your own words", "Visitors");
    await expect(tabTo("Answer")).rejects.toThrow("Tab never reaches");
    expect(text()).toContain("You're still changing your words.");
    await drawn.press("Cancel");
    expect(answers().map((b) => b.disabled)).toEqual([false, false, false]);
    await tabTo("Answer");
  });

  it("works where this browser keeps nothing", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    await ask(DRAWING);
    await write("Line 1", "It is there");
    await pressKey("Save for later");
    expect(sent("save")[0]!.draft!.done[0]).toBe("It is there");
    vi.restoreAllMocks();
  });
});

describe("while it is read", () => {
  it("says so after half a second, and a reply that comes after somebody left is there when they come back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const server = fakeServer(), held = gate();
    server.before = (one) => (one.path.endsWith("/act/read") ? held.opened : Promise.resolve());
    await over(server);
    expect(text()).not.toContain("a few seconds");
    await act(async () => vi.advanceTimersByTime(500));
    expect(main().querySelector('[role="status"]')!.textContent).toBe("Reading what you typed. This can take a few seconds.");
    await drawn.follow("Home");
    await act(async () => held.open());
    expect(heading()).toBe("What do you want to build or change?");
    await drawn.follow("See it");
    await drawn.follow(DRAWING);
    expect(heading()).toBe("Is this right?");
    expect(sent("read")).toHaveLength(1);
  });
});

describe("a draft", () => {
  it.each([[{}], [{ fix: true }], [{ fix: false }]])("goes back with its fix exactly as it came: %j", async (fix) => {
    await reading({ ...draft, ...fix });
    await drawn.press("Save for later");
    expect(sent("save")[0]!.draft).toStrictEqual({ ...draft, ...fix });
  });

  it("has its lines changed, added and taken out, and always at least one", async () => {
    await reading(draft);
    await tabTo("Line 1");
    await enter();
    expect(document.activeElement!.getAttribute("aria-label")).toBe("Line 2");
    await write("Line 2", "  It opens\n large ");
    await drawn.press("Take out line 1");
    await drawn.press("Add a line");
    await drawn.press("Save for later");
    expect(sent("save")[0]!.draft!.done).toEqual(["It opens large", "It can be removed"]);
    await drawn.close();
    sessionStorage.clear();

    await reading({ ...draft, done: ["Only one"] });
    expect(drawn.buttons()).not.toContain("Take out line 1");
    await write("Line 1", " ");
    expect(text()).toContain("Say at least one way to know it's finished.");
    expect([...main().querySelectorAll("button:disabled")].map((b) => b.textContent)).toEqual(["Save for later", "Build now"]);
  });

  it("is saved without a part when they choose none", async () => {
    await reading(draft);
    await write("The part it changes", "");
    await drawn.press("Save for later");
    expect(sent("save")[0]!.draft).not.toHaveProperty("part");
    expect(saved()).toContain("It still has to be put in a part of the project.");
  });

  it("says where it went from the record, and not from the draft", async () => {
    await reading({ ...draft, fix: true });
    await drawn.press("Save for later");
    expect(sent("save")[0]!.draft!.part).toBe("logbook");
    expect(saved()).toContain("It still has to be put in a part of the project.");
    expect(saved()).not.toContain("Logbook");
    await drawn.follow("Choose its part");
    expect(heading()).toBe(draft.label);
  });

  it("goes to its build when it is built now", async () => {
    await ask(DRAWING);
    await drawn.press("Build now");
    expect(sent("save")[0]).toMatchObject({ build: true });
    expect(main().querySelector(".nx-trail [aria-current]")!.textContent).toBe("Let me put a drawing on a walk");
    expect(main().querySelector(".nx-trail")!.textContent).toContain("Builds");
  });

  it("offers only to save once the week's plan is used up", async () => {
    await ask(DRAWING, { ...fixture, nodes: fixture.nodes.map((n) => (n.id === "claude" ? { ...n, used: 1 } : n)) });
    expect(drawn.buttons()).not.toContain("Build now");
    expect(text()).toContain("it can only be saved for now");
  });
});

describe("on a project that can only read, save, agree and sort", () => {
  it("has Save as the main button, and says nothing of building it now", async () => {
    await ask(DRAWING, REAL);
    const [save] = [...main().querySelectorAll(".nx-decide button")];
    expect(save!.textContent).toBe("Save");
    expect(save!.className).toContain("primary");
    expect(text()).not.toMatch(/\bbuild/i);
    await drawn.press("Save");
    expect(saved()).toContain("It's under Logbook. Nothing is missing from it.");
  });

  it("finds the request again on Back, and reads nothing twice", async () => {
    await ask(DRAWING, REAL);
    await drawn.press("Save");
    await drawn.close();
    drawn = await drawOver(drawn.server, `/ask?said=${encodeURIComponent(DRAWING)}`);
    expect(heading()).toBe("You asked for this already");
    expect(sent("read")).toHaveLength(1);
  });

  it("offers no build on any page", async () => {
    const pages = ["/", "/pending", "/ask", "/ask/sharing", "/requests/search", "/requests/sharing", "/building", "/building/photos"];
    for (const path of pages) {
      const { buttons, close } = await draw(REAL, path);
      expect(buttons().filter((b) => /^build/i.test(b) && b !== "Build it sooner"), path).toEqual([]);
      await close();
    }
    drawn = await draw(REAL);
  });
});

describe("the first request of a project with nothing in it", () => {
  it("can be saved for later or built at once", async () => {
    // What the server answers then: routes-app-state.test.ts in the web package.
    const nodes = fixture.nodes.filter((n) => n.kind === "project");
    await ask(DRAWING, { ...fixture, nodes, edges: [], more: {}, can: ["read", "save", "build-now"] });
    expect([...main().querySelectorAll(".nx-decide button")].map((b) => b.textContent)).toEqual(["Save for later", "Build now"]);
  });
});

describe("every state", () => {
  const each = it.each(["Something nicer", DRAWING, "Can I print a walk?", "Weather on the day"]);
  each("has names a screen reader can say: %s", async (said) => {
    await ask(said);
    const { violations } = await axe.run(drawn.page, { rules: { "color-contrast": { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`)).toEqual([]);
  });
});
