// @vitest-environment jsdom
import "./browser.js";
import axe from "axe-core";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { storeOf } from "../src/source/store.js";
import { read } from "../src/ui/model.js";
import { reply, suggested } from "../src/ui/replies.js";
import { changed, draw, type Drawn } from "./draw.js";

const shopOf = async (state: AppState = fixture) => read(await storeOf(state), { ...state, heardAt: 0 });
const answer = async (question: string, state?: AppState) => reply(question, await shopOf(state)).text;
const UNKNOWN = "I don't know that one.";
const nothing: AppState = {
  ...fixture, edges: [], can: [], more: {},
  nodes: fixture.nodes.filter((n) => n.kind === "project").map((n) => ({ ...n, summary: undefined })),
};
const unread: AppState["gaps"] = [{ about: "plan", said: "No plan." }, { about: "runs", said: "No builds." }];

describe("the questions the Guide suggests", () => {
  it.each([
    ["the whole project", fixture], ["a project with nothing in it", nothing], ["a server that can do nothing", { ...fixture, can: [] }],
    ["a plan nobody recorded the use of", changed("claude", { used: undefined })],
    ["records that can't be read", { ...nothing, gaps: unread }],
  ])("are all answered for %s", async (_, state) => {
    const shop = await shopOf(state);
    for (const question of suggested(shop)) {
      expect(reply(question, shop).text, question).not.toMatch(/I don't know|I can't|isn't recorded|hasn't been/);
    }
  });

  it("are not about what can't be done or isn't known", async () => {
    expect(suggested(await shopOf())).toEqual([
      "What is this project?", "What is being built?", "Does anything need me?", "How do I undo something?",
    ]);
    expect(suggested(await shopOf({ ...nothing, gaps: unread }))).toEqual([]);
  });
});

describe("what the Guide says", () => {
  it.each([
    ["What is this project?", "A hiking log for a walking club.\n\nIt has 2 parts: Logbook and Routes."],
    ["what is trailnotes", "A hiking log for a walking club."],
    ["What is being built?", "“Photos on a walk”: step 2 of 3 · reviewing."],
    ["Does anything need me?", "Distance in miles is ready to try."],
    ["How much of my plan is used?", "30% of this week's plan used."],
    ["Where is weather on the day?", "“Weather on the day” was kept yesterday. It is only on this computer."],
    ["Is “Search the logbook” done?", "“Search the logbook” is ready to build, in 2 steps."],
    ["What's in the Logbook?", "Logbook: Where a member writes down a walk. It does 1 thing today."],
    ["What is a step?", "A step is one piece of a request."],
    ["What does worktree mean?", "A separate copy of your project"],
    ["Can my customers see my changes?", "n-dx doesn't publish anything, so I can't say who sees a change."],
    ["Is anything stuck?", "No build is stopped."],
  ])("answers %j from the records", async (question, said) => expect(await answer(question)).toContain(said));

  it.each(["Will it rain tomorrow?", "What is the best step to take next?", "Who wrote the login?", "?", "Is it safe?"])(
    "says it doesn't know %j", async (question) => expect(await answer(question)).toContain(UNKNOWN),
  );

  it.each([
    ["What is being built?", "runs"], ["Did a build fail? Is it stuck?", "runs"], ["Does anything need me?", "plan"],
    ["How is the health of the code?", "code"], ["What programs run on this computer?", "computer"],
  ] as const)("says it can't tell %j when that could not be read", async (question, about) => {
    const state: AppState = { ...nothing, gaps: [{ about, said: "It could not be read" }] };
    expect(await answer(question, state)).toBe("I can't tell. It could not be read.");
  });

  it("answers from what was read when only the release checklist or a copy could not be", async () => {
    const gaps: AppState["gaps"] = [{ about: "code", said: "No checklist." }, { about: "computer", said: "No copies." }];
    expect(await answer("How is the health of the code?", { ...fixture, gaps })).toBe("2 things worth fixing.");
    expect(await answer("What programs run on this computer?", { ...fixture, gaps })).toBe("3 programs · 0.9 GB.");
  });

  it("says of a build on another computer where it is, and not that it is stuck", async () => {
    const trouble = "This build was started on another computer.";
    const there = changed("photos", { elsewhere: true, trouble, troubleWhy: "Nobody can tell" });
    expect(await answer("Is anything stuck?", there)).toBe("No build is stopped.");
    expect(await answer("photos on a walk", there)).toBe(
      "The build of “Photos on a walk” was started on another computer. Nobody can tell.",
    );
  });

  it("says why something needs the person, and not only its name", async () => {
    const said = await answer("Does anything need me?", changed("export", { trouble: "The build stopped." }));
    expect(said.split("\n\n")).toContain("Print a year of walks. The build stopped.");
  });

  it("offers no undo where there is no button for it", async () => {
    expect(await answer("How do I undo something?", { ...fixture, can: [] })).toContain("Nothing can be undone from here right now");
  });

  it("uses none of n-dx's own words for its parts", async () => {
    const words = ["request", "step", "finish line", "pending work", "part", "review", "second opinion", "finding", "worktree",
      "leftover", "port"];
    for (const word of words) {
      const said = await answer(`What is a ${word}?`);
      expect(said, word).not.toContain(UNKNOWN);
      expect(said, word).not.toMatch(/—|\b(zone|epic|change record|PRD|worktree|hench|rex|sourcevision)s?\b/i);
    }
  });
});

describe("the Guide's panel", () => {
  let drawn: Drawn;
  afterEach(async () => {
    await drawn.close();
    vi.unstubAllGlobals();
  });
  const guide = () => drawn.page.querySelector<HTMLElement>(".nx-guide")!;

  it("answers a question that is pressed, with links to where it is settled, and gives the keyboard back when it closes", async () => {
    drawn = await draw(fixture);
    await drawn.press("Guide");
    expect(document.activeElement!.id).toBe("guide-ask");
    const { violations } = await axe.run(drawn.page, { rules: { "color-contrast": { enabled: false } } });
    expect(violations.map((v) => v.id)).toEqual([]);
    await drawn.press("Does anything need me?");
    expect([...guide().querySelectorAll(".said")].map((s) => s.className)).toEqual(["said you", "said guide"]);
    expect(guide().querySelector(".ways a")!.getAttribute("href")).toBe("/result/distance");
    expect(drawn.server.asked.every((a) => a.method === "GET")).toBe(true);
    await drawn.press("Close the Guide");
    expect(guide()).toBeNull();
    expect(document.activeElement!.id).toBe("guide-opener");
  });

  it("takes the page's place in a narrow window, and steps aside for the page a link opens", async () => {
    vi.stubGlobal("matchMedia", (media: string) => (
      { media, matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }
    ));
    drawn = await draw(fixture);
    await drawn.press("Guide");
    expect([...drawn.page.querySelectorAll("main")].filter((m) => !m.hidden)).toEqual([guide()]);
    await drawn.press("How do I undo something?");
    await act(async () => guide().querySelector<HTMLElement>(".ways a")!.click());
    expect(guide()).toBeNull();
    expect(drawn.page.querySelector("main")!.hidden).toBe(false);
  });

  const covered = () => document.documentElement.hasAttribute("data-page-covered");
  /** n-dx Desktop asks for the page, because its notification was pressed. */
  const uncover = () => act(async () => void document.dispatchEvent(new Event("ndx-uncover-page")));
  const question = () => guide().querySelector<HTMLInputElement>("#guide-ask")!;
  const type = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(question(), text);
    question().dispatchEvent(new Event("input", { bubbles: true }));
  });

  it("says to the window that it covers the page, and gives way with nothing typed lost", async () => {
    vi.stubGlobal("matchMedia", (media: string) => (
      { media, matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }
    ));
    drawn = await draw(fixture);
    expect(covered()).toBe(false);
    const main = drawn.page.querySelector("main")!, field = main.appendChild(document.createElement("input"));
    field.value = "half a sentence";
    await drawn.press("Guide");
    expect(covered()).toBe(true);
    await type("What is a st");
    await uncover();
    expect([guide(), covered(), main.hidden]).toEqual([null, false, false]);
    expect(drawn.page.contains(field) && field.value).toBe("half a sentence");
    expect(document.activeElement!.id).toBe("guide-opener");
    await drawn.press("Guide");
    expect(question().value).toBe("What is a st");
  });

  it("stays beside the page when there is room for both", async () => {
    drawn = await draw(fixture);
    await drawn.press("Guide");
    await uncover();
    expect([guide() !== null, covered()]).toEqual([true, false]);
  });

  const sidebar = () => drawn.page.querySelector(".nx")!.classList.contains("is-over");

  it("is not alone in that: the whole sidebar lies over a narrow window too, and both give way", async () => {
    vi.stubGlobal("matchMedia", (media: string) => (
      { media, matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }
    ));
    drawn = await draw(fixture);
    const main = drawn.page.querySelector("main")!, field = main.appendChild(document.createElement("input"));
    await drawn.press("Widen the sidebar");
    act(() => field.focus());
    expect([sidebar(), covered(), main.hidden]).toEqual([true, true, false]);
    await uncover();
    expect([sidebar(), covered()]).toEqual([false, false]);
    expect(document.activeElement).toBe(field);

    await drawn.press("Guide");
    await drawn.press("Widen the sidebar");
    await drawn.press("Narrow the sidebar");
    expect([sidebar(), covered()]).toEqual([false, true]);
    await drawn.press("Widen the sidebar");
    await uncover();
    expect([guide(), sidebar(), covered(), main.hidden]).toEqual([null, false, false, false]);
  });

  it("is told apart from a sidebar that has a place of its own", async () => {
    drawn = await draw(fixture);
    await drawn.press("Narrow the sidebar");
    await drawn.press("Widen the sidebar");
    expect(covered()).toBe(false);
  });
});
