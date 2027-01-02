// @vitest-environment jsdom
import "./browser.js";
import { afterEach, describe, expect, it } from "vitest";
import type { AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { storeOf } from "../src/source/store.js";
import { read } from "../src/ui/model.js";
import { needs } from "../src/ui/needs.js";
import { reply } from "../src/ui/replies.js";
import { TROUBLED } from "./builds.js";
import { changed, draw, type Drawn } from "./draw.js";

/* Which requests have a number in line, and what is said of the ones n-dx won't start on its own. */

let drawn: Drawn | undefined;
afterEach(async () => {
  await drawn?.close();
  drawn = undefined;
});
const open = async (state: AppState, path = "/pending") => {
  await drawn?.close();
  return (drawn = await draw(state, path));
};
const main = () => drawn!.page.querySelector("main")!;
const row = (id: string) => main().querySelector(`[data-request="${id}"]`)!;
const number = (id: string) => row(id).querySelector("em")!.textContent;
const shopOf = async (state: AppState) => read(await storeOf(state), { ...state, heardAt: 0 });
/** "Print a year of walks" as the server sends one that it would not start. */
const held = (why?: string, fields: Record<string, unknown> = {}) => changed("export", { turn: undefined, held: why, ...fields });
const BUILD = "Build it: Print a year of walks";

const ON_A_PRESS: [string | undefined, string][] = [
  ["failed", "It won't start on its own again."],
  ["put off", "It was put off, so it won't start on its own."],
  ["blocked", "It is marked as blocked, so it won't start on its own."],
  ["nothing to wait for", "What it waited for won't be built anymore, so it won't start on its own."],
];
/** A build of these would be refused, whoever asks for it. */
const NOT_AT_ALL: [string | undefined, string][] = [
  ["waits", "It waits for something that isn't finished yet."],
  ["no part", "It isn't in a part of the project yet, so it can't be built yet."],
  ["no steps", "Every step of it was called off, so there is nothing to build."],
  [undefined, "It has no place in line."],
];
/** One that is in no part can be put in one right there, so those two pages say that instead. */
const PUT_IT_THERE: Record<string, string> = {
  "/pending": "It can be built once it is in a part of the project.",
  "/requests/export": "It still has to be put in a part of the project.",
};
const saidOn = (path: string, why: string | undefined, said: string) => (why === "no part" && PUT_IT_THERE[path]) || said;

describe("the numbers on pending work", () => {
  it("are the turns of the answer, also when others have the ones between", async () => {
    await open(changed("search", { turn: 7 }, changed("export", { turn: 3 })));
    expect([number("search"), number("export"), number("sharing")]).toEqual(["Number 7", "Number 3", ""]);
    await open(changed("search", { turn: 7 }, changed("export", { turn: 3 })), "/requests/search");
    expect(main().querySelector("dl")!.textContent).toContain("Place in line7");
  });

  it("are in that order in the sidebar", async () => {
    drawn = await draw(changed("search", { turn: 7 }, changed("export", { turn: 3 })), "/", { shown: ["ideas"] });
    const lined = [...drawn.page.querySelectorAll(".nx-side a")].map((a) => a.textContent!).filter((said) => said.includes("in line"));
    expect(lined.map((said) => /Number \d+/.exec(said)![0])).toEqual(["Number 3", "Number 7"]);
  });

  it("decide which ideas Home shows first", async () => {
    await open(changed("search", { turn: 7 }, changed("export", { turn: 3 })), "/");
    const cards = [...main().querySelectorAll('section[aria-label="Ideas"] h3')].map((h) => h.textContent);
    expect(cards).toEqual(["Share a route by link", "Print a year of walks", "Search the logbook"]);
  });

  it("go to nothing that was given up on after failing again and again", async () => {
    await open(held("failed", { stuck: true, trouble: "The tests failed." }));
    expect(number("export")).toBe("");
    expect(row("export").textContent).toContain("It won't start on its own again.");
    expect(drawn!.buttons()).toContain(BUILD);
  });

  it("count only what will start as ready", async () => {
    await open(held("put off"));
    expect(main().querySelector(".nx-sub")!.textContent).toBe(
      "3 requests not built yet: 1 is ready to build, 1 won't start on its own and 1 needs an answer.",
    );
    const line = () => main().querySelector('section[aria-label="Ideas"] header p')!.textContent;
    await open(held("put off"), "/");
    expect(line()).toBe("1 is ready to build.");
    await open(changed("search", { stage: "out" }, held("put off")), "/");
    expect(line()).toBe("None will start on its own.");
    await open(changed("search", { stage: "out" }, held("waits")), "/");
    expect(line()).toBe("None is ready to build yet.");
  });

  it("move up once the one before was started", async () => {
    await open(fixture);
    expect([number("search"), number("export")]).toEqual(["Number 1", "Number 2"]);
    await drawn!.press("Build it: Search the logbook");
    expect(number("export")).toBe("Number 1");
  });
});

describe("a request without a number", () => {
  it.each([...ON_A_PRESS, ...NOT_AT_ALL])("that is held by %j says why everywhere it is shown", async (why, said) => {
    await open(held(why));
    expect(number("export")).toBe("");
    expect(row("export").textContent).toContain(saidOn("/pending", why, said));
    await open(held(why), "/requests/export");
    expect(main().textContent).toContain(saidOn("/requests/export", why, said));
    expect(main().textContent).not.toContain("Place in line");
    const { text } = reply("Print a year of walks", await shopOf(held(why)));
    expect(text).toContain(said);
    expect(text).not.toContain("ready to build");
  });

  it.each(ON_A_PRESS)("can still be built by a press when it is held by %j", async (why) => {
    for (const [path, name] of [["/pending", BUILD], ["/", BUILD], ["/requests/export", "Build it"], ["/building/export", "Build it"]]) {
      await open(held(why), path);
      expect(drawn!.buttons(), path).toContain(name);
    }
  });

  it.each(NOT_AT_ALL)("has no button that could only be refused when it is held by %j", async (why) => {
    for (const trouble of [undefined, "The tests failed."]) {
      for (const path of ["/pending", "/", "/requests/export", "/building/export"]) {
        await open(held(why, { trouble }), path);
        expect(drawn!.buttons().filter((b) => b === BUILD || b.startsWith("Build it") && !b.includes(":")), path).toEqual([]);
        expect(main().textContent, path).not.toContain("It goes on with a new build");
      }
    }
  });

  it("is not said to start by itself once what it waits for is kept", async () => {
    const waiting = (why: string) => ({ ...held(why), edges: [...fixture.edges, { kind: "after", from: "export", to: "search" }] });
    await open(waiting("waits"));
    expect(row("export").textContent).toContain("Starts once Search the logbook is kept.");
    await open(waiting("no part"));
    expect(row("export").textContent).toContain("so it can't be built yet. It also waits for Search the logbook.");
    expect(row("export").textContent).not.toContain("once");
    await open(waiting("blocked"));
    expect(row("export").textContent).toContain("so it won't start on its own. It can be built once Search the logbook is kept.");
    expect(drawn!.buttons()).not.toContain(BUILD);
    await open(changed("export", { stuck: true, trouble: "The tests failed." }, waiting("waits")));
    expect(row("export").textContent).toContain("It won't start on its own again. It can be built once Search the logbook is kept.");
    await open(waiting("put off"));
    expect(row("export").textContent).toContain("It can be built once Search the logbook is kept.");
    expect(row("export").textContent).toContain("It was put off, so it won't start on its own.");
  });

  it("doesn't wait for the week to start again", async () => {
    const used = (state: AppState) => changed("claude", { used: 1 }, state);
    const idle = (state: AppState): AppState => ({
      ...state, nodes: state.nodes.map((n) => (["photos", "search"].includes(n.id) ? { ...n, stage: "out" } : n)),
    });
    const titles = async (state: AppState) => needs(await shopOf(state)).map((n) => n.title);
    expect(await titles(used(idle(fixture)))).toContain("This week's Claude plan is used up");
    expect(await titles(used(idle(held("put off"))))).not.toContain("This week's Claude plan is used up");
  });
});

describe("a request that is marked as blocked", () => {
  const ASKED = "This is marked as blocked. Somebody may have done that on purpose.";
  const sent = () => drawn!.server.asked.filter((a) => a.method === "POST").map((a) => a.body);

  it.each([["/pending", BUILD], ["/requests/export", "Build it"]])("is asked about once more before it is built, on %s", async (path, name) => {
    await open(held("blocked"), path);
    await drawn!.press(name);
    expect(main().textContent).toContain(ASKED);
    expect(sent()).toEqual([{ id: "export" }]);
    await drawn!.press("Build it anyway");
    expect(sent().at(-1)).toEqual({ id: "export", without: ["blocked"] });
    expect(main().textContent).not.toContain(ASKED);
  });

  it("is asked about as well on a page that was opened before it was marked", async () => {
    await open(fixture, "/requests/export");
    drawn!.server.change({ nodes: held("blocked").nodes });
    await drawn!.press("Build it");
    expect(main().textContent).toContain(ASKED);
  });

  it("has no button while nobody has said how to tell when it is finished", async () => {
    for (const trouble of [undefined, "The tests failed."]) {
      for (const path of ["/pending", "/requests/export", "/building/export"]) {
        await open(held("blocked", { stage: "idea", done: undefined, trouble }), path);
        expect(drawn!.buttons().filter((b) => b === BUILD || b === "Build it"), path).toEqual([]);
      }
    }
  });
});

describe("a request whose build failed", () => {
  it("is never said to start again, and has a button for that", async () => {
    const failed = held("failed", { trouble: "The tests failed." });
    for (const [path, name] of [["/pending", BUILD], ["/requests/export", "Build it"], ["/building/export", "Build it"]]) {
      await open(failed, path);
      expect(main().textContent, path).toContain("It won't start on its own again.");
      expect(main().textContent, path).toContain("The tests failed.");
      expect(drawn!.buttons(), path).toContain(name);
    }
    expect(reply("Print a year of walks", await shopOf(failed)).text).toBe(
      "The last build of “Print a year of walks” failed. The tests failed. It won't start on its own again.",
    );
  });

  it("says what keeps it from being built after it failed too often", async () => {
    for (const [why, said] of NOT_AT_ALL.filter(([why]) => why)) {
      for (const path of ["/pending", "/requests/export", "/building/export"]) {
        await open(held(why, { stuck: true, trouble: "The tests failed." }), path);
        expect(main().textContent, `${why} on ${path}`).toContain(saidOn(path, why, said));
      }
    }
  });

  it("says so once on its build's page when the records say it too", async () => {
    await open(TROUBLED["stuck"]!, "/building/tides");
    expect(main().textContent!.match(/on its own/g)).toHaveLength(1);
  });
});
