// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppActs } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { drawOver, gate, named, type Drawn } from "./draw.js";
import { fakeServer, type FakeServer } from "./fake/server.js";
import { enter, pressKey, tabTo, write } from "./keyboard.js";

/*
 * A PAGE THAT IS OPEN STAYS WHAT IT IS, whatever is saved, answered or removed
 * somewhere else, and the same words are saved one time at once.
 */
const VAGUE = "Something nicer", WHO = "Who is it for?", OWN = "Or say it in your own words", AGAIN = "Say it another way";
const HERE = "Weather on the day", SAVED = "These words were saved as", REST = "What else you typed here isn't in it.";

let drawn: Drawn;
afterEach(async () => {
  vi.restoreAllMocks();
  await drawn.close();
  sessionStorage.clear();
});
const main = () => drawn.page.querySelector("main")!;
const heading = () => main().querySelector("h1")!.textContent;
const text = () => main().textContent!;
const field = () => main().querySelector<HTMLTextAreaElement>("textarea")!;
const fields = () => [...main().querySelectorAll("textarea")].map((f) => f.value);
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

/** Saves "Members", and is back on the question while that is on its way. The answer is let go of by what comes back. */
async function backWhileSaving() {
  const held = gate();
  await at("/", fakeServer());
  await write("Describe your request", VAGUE);
  await enter();
  await drawn.press("Members");
  drawn.server.before = (one) => (one.path.endsWith("/act/save") ? held.opened : Promise.resolve());
  await drawn.press("Save for later");
  await drawn.follow("Home");
  await drawn.press("Ask");
  expect(heading()).toBe(WHO);
  return () => act(async () => held.open());
}

describe("a page of words that are saved from another page", () => {
  it.each([
    ["an own answer", async () => { await tabTo(OWN); }, OWN, "Only for guides", WHO],
    ["other words", () => pressKey("Change it"), AGAIN, "Something nicer for guides", "You asked for this already"],
  ])("stays, with its field and its reading, and takes %s", async (_, open, name, words, after) => {
    const answer = await backWhileSaving();
    await open();
    const typing = document.activeElement;
    await answer();
    expect(document.activeElement).toBe(typing);
    expect(heading()).toBe(WHO);
    expect(text()).toContain(SAVED);
    expect(text()).not.toContain(REST);
    expect(button("Discard the rest")).toBeUndefined();
    await write(name, words);
    expect(document.activeElement).toBe(typing);
    expect(fields()).toContain(words);
    expect(text()).toContain(REST);
    expect(await listed()).toContain(words);
    await drawn.follow(VAGUE);
    expect(heading()).toBe(after);
    expect(fields()).toContain(words);
    expect(sent("read")).toHaveLength(2);
  });

  it("goes on from what was read there", async () => {
    const answer = await backWhileSaving();
    await answer();
    await write(OWN, "Only for guides");
    await drawn.press("Answer");
    expect(heading()).toBe("Is this right?");
    expect(sent("read").at(-1)).toEqual({ said: VAGUE, question: WHO, answer: "Only for guides" });
  });

  it("waits with its own save, says that one is on its way, and can still be read on", async () => {
    const answer = await backWhileSaving();
    expect(button("Save it as it is")).toBeUndefined();
    expect(button("Saving…")!.getAttribute("aria-disabled")).toBe("true");
    await drawn.press("Saving…");
    await drawn.press("Visitors");
    expect(heading()).toBe("Is this right?");
    await drawn.press("Saving…");
    await drawn.press("Build now");
    expect(sent("save")).toHaveLength(1);
    await answer();
    await drawn.press("Save for later");
    expect(sent("save").map((s) => s.answer)).toEqual(["Members", "Visitors"]);
  });

  it("can save again after the other save was refused", async () => {
    const answer = await backWhileSaving();
    drawn.server.replies.save = { ok: false, said: "This project's plan could not be read.", ways: [] };
    await answer();
    drawn.server.replies = {};
    await drawn.press("Save it as it is");
    expect(sent("save")).toHaveLength(2);
    expect(heading()).toBe("Pending work");
  });
});

describe("the page of a request that is here already", () => {
  const id = fixture.nodes.find((n) => n.kind === "request" && n.label === HERE)!.id;
  const without = {
    nodes: fixture.nodes.filter((n) => n.id !== id), edges: fixture.edges.filter((e) => ![e.from, e.to].includes(id)),
  };

  /** Saved here, so that the page knows the request without reading. */
  async function savedHere() {
    await at(asked("Let me put a drawing on a walk"), fakeServer());
    await drawn.press("Save for later");
    await at(asked("Let me put a drawing on a walk"));
    expect(heading()).toBe("You asked for this already");
    await drawn.press("Change it");
    await write(AGAIN, "Let me put a dra");
    drawn.server.change(fixture);
    await drawn.look();
  }

  it("is not read again while its words are being changed, though the request was removed", async () => {
    await savedHere();
    expect(document.activeElement).toBe(field());
    expect(field().readOnly).toBe(false);
    expect(heading()).toBe("You asked for this already");
    await write(AGAIN, "");
    expect(field().readOnly).toBe(false);
    await write(AGAIN, "Let me put a map on a walk");
    await drawn.press("Read it again");
    expect(sent("read").map((r) => r.said)).toEqual(["Let me put a drawing on a walk", "Let me put a map on a walk"]);
  });

  it("is read once that field is closed, and the other words can still be brought back", async () => {
    await savedHere();
    await drawn.press("Cancel");
    expect(sent("read")).toHaveLength(2);
    expect(heading()).toBe("Is this right?");
    await drawn.press("Bring it back");
    expect(fields()).toContain("Let me put a dra");
  });

  it("keeps its field when the reading is what said so", async () => {
    await at(asked(HERE), fakeServer());
    await drawn.press("Change it");
    await write(AGAIN, "Weather for the week");
    const typing = field();
    drawn.server.change(without);
    await drawn.look();
    expect(field()).toBe(typing);
    expect(typing.readOnly).toBe(false);
    expect(sent("read")).toHaveLength(1);
  });
});
