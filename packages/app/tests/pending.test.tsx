// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { AppNode, AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import type { Req } from "../src/ui/model.js";
import { inTurn } from "../src/ui/lanes.js";
import { brief } from "../src/ui/words.js";
import { changed, draw, type Drawn } from "./draw.js";
import { madeUp } from "./made-up.js";

let drawn: Drawn;
afterEach(() => drawn?.close());
const open = async (state: AppState = fixture, path = "/pending") => (drawn = await draw(state, path));
const main = () => drawn.page.querySelector("main")!;
const rows = () => [...main().querySelectorAll(".nx-pending")];
const row = (id: string) => main().querySelector(`[data-request="${id}"]`)!;
const status = () => main().querySelector('[role="status"]')!.textContent;
const set = (selector: string, value: string) => act(async () => {
  const field = main().querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
  const proto = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
});
const request = (id: string, fields: Record<string, unknown>): AppNode => (
  { id, kind: "request", label: `The ${id} one`, stage: "ready", ...fields }
);

describe("a long list of pending work", () => {
  it("shows 30 at a time, and puts the keyboard on the first of the new ones", async () => {
    await open(madeUp({ parts: 1, pending: 73 }));
    expect(rows()).toHaveLength(30);
    expect(status()).toBe("73 requests, the first 30 shown.");
    await drawn.press("Show 30 more");
    expect(rows()).toHaveLength(60);
    expect(document.activeElement!.textContent).toBe("Wish number 30");
    await drawn.press("Show 13 more");
    expect(rows()).toHaveLength(73);
    expect(document.activeElement!.textContent).toBe("Wish number 60");
    expect(status()).toBe("73 requests.");
  });

  it("narrows to words, wherever they are in it, and begins with the first 30 again", async () => {
    await open(madeUp({ parts: 2, pending: 300 }));
    await drawn.press("Show 30 more");
    await set("#find-pending", "wish");
    expect(rows()).toHaveLength(30);
    await set("#find-pending", "SO wish 299");
    expect(rows().map((r) => r.getAttribute("data-request"))).toEqual(["wish-299"]);
    expect(status()).toBe("1 of 300 match.");
    await set("#find-pending", "nothing like it");
    expect(status()).toBe("0 of 300 match.");
  });

  it("narrows to a part from buttons, and from a menu above eight parts", async () => {
    await open(madeUp({ parts: 3, pending: 9 }));
    await drawn.press("Part number 1 (3)");
    expect(rows().map((r) => r.getAttribute("data-request"))).toEqual(["wish-1", "wish-4", "wish-7"]);
    await drawn.close();
    await open(madeUp({ parts: 19, pending: 73 }));
    expect(main().querySelectorAll(".nx-pick")).toHaveLength(0);
    await set("#part-pending", "part-18");
    expect(rows().map((r) => r.getAttribute("data-request"))).toEqual(["wish-18", "wish-37", "wish-56"]);
  });

  it("keeps the part and the words in the address", async () => {
    await open(madeUp({ parts: 2, pending: 40 }), "/pending?part=part-1&words=39");
    expect(rows().map((r) => r.getAttribute("data-request"))).toEqual(["wish-39"]);
  });

  it("has every request once in the list and once on the map, also one in no part or in a part that was left out", async () => {
    const state = changed("routes", { leftOut: true }, { ...fixture, nodes: [...fixture.nodes, request("loose", { stage: "idea" })] });
    for (const path of ["/pending", "/pending?view=map"]) {
      await open(state, path);
      const ids = [...main().querySelectorAll("[data-request]")].map((r) => r.getAttribute("data-request"));
      expect(ids.sort()).toEqual(["export", "loose", "search", "sharing"]);
      expect(main().textContent).toContain("Not sorted yet");
      await drawn.close();
    }
    await open();
  });
});

describe("why a request can't be built yet", () => {
  const state: AppState = {
    ...changed("export", { trouble: "The build stopped", holder: undefined }),
    more: { request: 1696 },
  };
  state.nodes = [
    ...state.nodes, request("later", { done: "It is later" }), request("taken", { holder: "Sam" }), request("loose", { stage: "idea" }),
  ];
  state.edges = [
    ...fixture.edges, { kind: "after", from: "later", to: "sharing" }, { kind: "after", from: "later", to: "search" },
    { kind: "about", from: "later", to: "routes" }, { kind: "about", from: "taken", to: "routes" },
  ];

  it("is counted at the top, with the same numbers as the rows", async () => {
    await open(state);
    expect(main().querySelector(".nx-sub")!.textContent).toBe("6 requests not built yet: 2 are ready to build, 1 needs an answer,"
      + " 1 waits for another, 1 is taken and 1 needs sorting first. The numbered ones build in that order.");
    expect(rows()).toHaveLength(6);
    expect(main().textContent).toContain("1,698 changes kept so far");
  });

  it("is said on its row, with a link to what it waits for", async () => {
    await open(state);
    expect(row("later").textContent).toContain("Starts once Share a route by link and 1 more are kept.");
    expect(row("later").querySelector("p a")!.getAttribute("href")).toBe("/ask/sharing");
    expect(row("taken").textContent).toContain("Sam has this");
    expect(row("loose").textContent).toContain("It can be built once it is in a part of the project.");
  });

  it("is a build that failed when its last one did, and the row leads to that build", async () => {
    await open(state);
    expect(row("export").textContent).toContain("build failed");
    expect(row("export").textContent).toContain("The build stopped");
    expect(row("export").textContent).not.toContain("One page lists every walk");
    expect(row("export").querySelector("h3 a")!.getAttribute("href")).toBe("/building/export");
  });

  it("offers only the acts this server can do", async () => {
    await open({ ...state, can: [] });
    expect(rows().flatMap((r) => [...r.querySelectorAll("button, select")])).toHaveLength(0);
  });
});

describe("a row whose button was pressed", () => {
  it("goes once it is being built, and the keyboard goes to the line over the list", async () => {
    await open();
    row("search").querySelector<HTMLElement>("button")!.focus();
    await drawn.press("Build it: Search the logbook");
    expect(row("search")).toBeNull();
    expect(document.activeElement!.getAttribute("role")).toBe("status");
  });

  it("stays where it was to say why it was refused, until that is dismissed", async () => {
    await open();
    drawn.server.replies["build-now"] = { ok: false, said: "Someone started this already.", ways: [] };
    drawn.server.change(changed("search", { stage: "building" }));
    await drawn.press("Build it: Search the logbook");
    await drawn.look();
    expect(row("search").querySelector('[role="alert"]')!.textContent).toBe("Someone started this already.");
    await drawn.press("Dismiss Search the logbook");
    expect(row("search")).toBeNull();
  });

  it("goes under its part once it was sorted", async () => {
    await open({ ...fixture, can: ["sort-into"], nodes: [...fixture.nodes, request("loose", { stage: "idea" })] });
    await set("#sort-loose", "routes");
    await drawn.press("Put it there: The loose one");
    expect(row("loose").closest("section")!.querySelector("h2")!.textContent).toBe("Routes");
  });

  it("puts back what was set aside", async () => {
    await open({ ...changed("search", { stage: "out", outWas: "trying" }), can: ["bring-back"] });
    expect(row("search")).toBeNull();
    await drawn.press("Set aside · 1Undone, stopped or called off. Putting one back builds nothing again.Show");
    expect(row("search").closest("section")!.textContent).toContain("Set aside");
    await drawn.press("Put it back: Search the logbook");
    expect(main().textContent).not.toContain("Set aside");
    expect(rows()).toHaveLength(2);
  });
});

describe("the order of a lane", () => {
  const r = (id: string, after?: string) => ({ id, waitsFor: after ? [{ id: after }] : [] }) as unknown as Req;
  const said = (items: Req[]) => inTurn(items).map(({ r: { id }, then }) => (then ? `>${id}` : id)).join(" ");

  it("puts what waits right after what it waits for, and loses none that wait for each other", () => {
    expect(said([r("c", "b"), r("b", "a"), r("d"), r("a")])).toBe("d a >b >c");
    expect(said([r("x", "elsewhere"), r("y", "z"), r("z", "y")])).toBe("x y >z");
  });
});

describe("a line that is too long", () => {
  it("is shortened between two words, and never in one", () => {
    expect(brief("one two three four", 12)).toBe("one two…");
    expect(brief("one two, three", 9)).toBe("one two…");
    expect(brief("one two", 7)).toBe("one two");
    expect(brief("One two. Three four five", 14)).toBe("One two.");
    expect(brief("unbreakable", 4)).toBe("unbreakable");
  });
});
