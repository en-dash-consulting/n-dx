// @vitest-environment jsdom
import "./browser.js";
import { afterEach, describe, expect, it } from "vitest";
import type { ActReply, AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { changed, draw, drawOver, type Drawn } from "./draw.js";
import { fakeServer } from "./fake/server.js";
import { pressKey, write } from "./keyboard.js";

const REAL: AppState = { ...fixture, can: ["read", "save", "agree", "sort-into", "build-sooner"] };
const QUESTION = "Should a link stop working after a while?";
/** The invented project with "search" in no part. */
const unsorted = (state: AppState): AppState => {
  const loose = changed("search", { turn: undefined, held: "no part" }, state);
  return { ...loose, edges: loose.edges.filter((e) => e.from !== "search" || e.kind !== "about") };
};

let drawn: Drawn;
afterEach(async () => {
  await drawn.close();
  sessionStorage.clear();
});
const open = async (state: AppState, path: string) => (drawn = await draw(state, path));
const main = () => drawn.page.querySelector("main")!;
const text = () => main().textContent!;
const heading = () => main().querySelector("h1")!.textContent;
const sub = () => main().querySelector(".nx-sub")!.textContent;
const sent = (act: string) => drawn.server.asked.filter((a) => a.path.endsWith(`/act/${act}`)).map((a) => a.body);

describe("a project where nothing may be read", () => {
  const SAID = "Let me put a drawing on a walk";
  const never: ActReply = {
    ok: false,
    said: "Claude can't read requests on this computer yet. You can save what you typed as it is, and agree on the details later.",
    ways: [{ label: "Save it as it is", act: "save", args: { said: SAID } }, { label: "See pending work", open: "/pending" }],
  };
  /** Nothing on the page looks or sounds like something went wrong. */
  const calm = () => {
    expect(text()).not.toMatch(/fail|wrong|error|problem|sorry|couldn't/i);
    expect(main().querySelector('.stop, [role="alert"]')).toBeNull();
  };

  it("keeps what was typed, and it is agreed on and sorted afterwards, with nothing read", async () => {
    const server = fakeServer(REAL);
    server.replies.read = never;
    drawn = await drawOver(server, `/ask?said=${encodeURIComponent(SAID)}`);
    calm();
    expect(heading()).toBe("Keep what you typed");
    expect([...main().querySelectorAll(".nx-btn.primary")].map((b) => b.textContent)).toEqual(["Save it as it is"]);

    await pressKey("Save it as it is");
    calm();
    expect(text()).toContain("It's only kept for now: nobody has said yet how to tell when it's finished.");
    await pressKey("Agree on the details");
    calm();
    expect(heading()).toBe(SAID);
    expect(sub()).toBe("A few things are still missing. You can settle them in any order.");

    await write("Line 1", "A drawing shows on the walk");
    await pressKey("Agree on this");
    expect(document.activeElement!.textContent).toBe(SAID);
    expect(sub()).toBe("One thing is still missing.");
    await write("The part it changes", "logbook");
    await pressKey("Put it there");
    calm();
    expect(sub()).toBe("Nothing is missing from this request.");
    expect(sent("read")).toHaveLength(1);
    await pressKey("See the request");
    expect(text()).toContain("A drawing shows on the walk");
    expect(text()).toContain("Logbook");
  });

  it("asks for nothing when reading is not something its server does", async () => {
    await open({ ...REAL, can: ["save", "agree", "sort-into"] }, `/ask?said=${encodeURIComponent(SAID)}`);
    calm();
    expect(sent("read")).toEqual([]);
    await drawn.press("Save it as it is");
    expect(sent("save")).toEqual([{ said: SAID }]);
  });
});

describe("a request that waits for something", () => {
  it("is answered, and shows what is missing after that", async () => {
    await open(REAL, "/ask/sharing");
    expect(main().querySelector("label")!.textContent).toBe(QUESTION);
    await write(QUESTION, "After a month");
    await pressKey("Answer");
    expect(sent("agree")).toEqual([{ id: "sharing", question: QUESTION, answer: "After a month" }]);
    expect(text()).not.toContain(QUESTION);
    expect(text()).toContain("How will you know it's finished?");
  });

  it("still has the question that was left for later, after a reload, and takes its answer", async () => {
    const server = fakeServer(REAL), WHO = "Who is it for?";
    drawn = await drawOver(server, "/ask?said=Something%20nicer");
    expect(text()).toContain("Not sure yet? You can answer this later.");
    await pressKey("Save it as it is");
    expect(sent("save")).toEqual([{ said: "Something nicer", question: WHO }]);
    const { id } = [...drawn.store.graph.allNodes()].find((n) => "said" in n && n.said === "Something nicer")!;
    await drawn.close();
    drawn = await drawOver(server, "/pending");
    expect(text()).toContain(WHO);
    await drawn.close();
    drawn = await drawOver(server, `/ask/${id}`);
    await write(WHO, "Only for guides");
    await pressKey("Answer");
    expect(sent("agree")).toEqual([{ id, question: WHO, answer: "Only for guides" }]);
    expect(text()).not.toContain(WHO);
  });

  it("offers everything a fix can be of, once the likeliest are not it", async () => {
    const state = unsorted(REAL), titles = Array.from({ length: 9 }, (_, i) => `Thing ${i + 1}`);
    const nodes = titles.map((label, i) => ({ id: `thing-${i}`, kind: "ability" as const, label, state: "works", order: 90 + i }));
    const edges = nodes.map(({ id }) => ({ kind: "ability-of" as const, from: id, to: "logbook" }));
    const fuller = { ...state, nodes: [...state.nodes, ...nodes], edges: [...state.edges, ...edges] };
    await open(changed("search", { said: "Search is broken" }, fuller), "/ask/search");
    await write("The part it changes", "logbook");
    await drawn.press("Put it there");
    expect(drawn.buttons()).not.toContain("Thing 9");
    await drawn.press(drawn.buttons().find((name) => name.startsWith("See all"))!);
    expect(drawn.buttons()).toEqual(expect.arrayContaining(titles));
    await drawn.press("Thing 9");
    expect(sent("sort-into").at(-1)).toEqual({ id: "search", part: "logbook", fixes: "thing-8" });
    expect(sub()).toBe("Nothing is missing from this request.");
  });
  it("keeps what was typed through a reload", async () => {
    await open(REAL, "/ask/sharing");
    await write(QUESTION, "After a month");
    await write("Line 1", "The link opens the route");
    await drawn.close();
    await open(REAL, "/ask/sharing");
    expect([...main().querySelectorAll("textarea")].map((t) => t.value)).toEqual(["After a month", "The link opens the route"]);
  });

  it("says so when there is nothing to settle, and leads to the request", async () => {
    await open(REAL, "/ask/search");
    expect(sub()).toBe("Nothing is missing from this request.");
    await drawn.follow("See the request");
    expect(main().querySelector(".nx-trail [aria-current]")!.textContent).toBe("Search the logbook");
  });

  it("says so when this server can settle none of it", async () => {
    await open({ ...REAL, can: ["read"] }, "/ask/sharing");
    expect(sub()).toContain("it can't be settled here right now");
    expect(drawn.buttons()).toEqual(["See the request"]);
  });

  it("says when it isn't here", async () => {
    await open(REAL, "/ask/nobody");
    expect(heading()).toBe("This request isn't here");
  });
});

describe("the page of a request that isn't settled", () => {
  it.each([
    ["Choose its part", unsorted(REAL)],
    ["Agree on the details", unsorted(changed("search", { stage: "idea", done: undefined }, REAL))],
    ["Say when it's finished", changed("search", { stage: "idea", done: undefined }, REAL)],
  ])("has a button for what is missing: %s", async (action, state) => {
    await open(state, "/requests/search");
    expect(drawn.buttons()).toEqual([action]);
    await drawn.follow(action);
    expect(main().querySelectorAll("form, .nx-panel").length).toBeGreaterThan(0);
    expect(sub()).toContain("still missing");
  });

  it("has none when this server can't settle it", async () => {
    await open({ ...unsorted(REAL), can: ["read"] }, "/requests/search");
    expect(drawn.buttons()).toEqual([]);
  });

  it("is reached from pending work, where a missing finish line has a button too", async () => {
    await open(changed("search", { stage: "idea", done: undefined }, REAL), "/pending");
    await drawn.follow("Say when it's finished");
    expect(heading()).toBe("Search the logbook");
  });
});
