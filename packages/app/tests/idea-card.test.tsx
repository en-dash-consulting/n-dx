// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { changed, draw, gate, type Drawn } from "./draw.js";

/* What becomes of an idea's card on Home once its button was pressed: when it stays, when it goes, and where the keyboard is after. */

const TITLE = "Search the logbook", BUILD = `Build it: ${TITLE}`, DISMISS = `Dismiss ${TITLE}`;
/** The request as it is once something started it. */
const started = (state?: AppState) => changed("search", { stage: "building" }, state);
/** The fixture with this one idea and no other. */
const alone: AppState = {
  ...fixture,
  nodes: fixture.nodes.filter((n) => n.kind !== "request" || n.id === "search" || !["idea", "ready"].includes(String(n["stage"]))),
};
alone.edges = fixture.edges.filter((e) => [e.from, e.to].every((id) => alone.nodes.some((n) => n.id === id)));

let drawn: Drawn;
const column = (name: string) => drawn.page.querySelector(`section[aria-label="${name}"]`)!;
const button = (name: string) => drawn.page.querySelector<HTMLElement>(`button[aria-label="${name}"]`);
const posts = () => drawn.server.asked.filter((a) => a.method === "POST");
const isBuilding = () => vi.waitFor(() => expect(column("Building").textContent).toContain(TITLE));
const press = (name: string) => {
  button(name)!.focus();
  return drawn.press(name);
};
/** Refused by the server, after another window had started the same request. */
const refusedAndMoved = async (state: AppState) => {
  drawn = await draw(state);
  drawn.server.replies["build-now"] = { ok: false, said: "Someone started this already.", ways: [] };
  drawn.server.change(started(state));
  await press(BUILD);
  await isBuilding();
};

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => undefined));
afterEach(async () => {
  await drawn.close();
  vi.restoreAllMocks();
});

describe("a card whose act got no answer", () => {
  /** Does the act and drops the connection before replying. */
  const loseTheReply = () => {
    drawn.server.before = async ({ method }) => {
      if (method !== "POST") return;
      drawn.server.change(started());
      throw new TypeError("Failed to fetch");
    };
  };

  it("goes once a read shows the act was done, so nothing offers to send it again", async () => {
    drawn = await draw(fixture);
    loseTheReply();
    await press(BUILD);
    await isBuilding();
    expect(column("Ideas").textContent).not.toContain(TITLE);
    expect(drawn.page.querySelector('[role="alert"]')).toBeNull();
    expect(posts()).toHaveLength(1);
  });

  it("goes at once when a read had shown the request started before the connection was lost", async () => {
    drawn = await draw(fixture);
    const held = gate();
    drawn.server.before = async ({ method }) => {
      if (method !== "POST") return;
      await held.opened;
      throw new TypeError("Failed to fetch");
    };
    await press(BUILD);
    drawn.server.change(started());
    await drawn.look();
    await act(async () => held.open());
    await vi.waitFor(() => expect(column("Ideas").textContent).not.toContain(TITLE));
  });

  it("goes on saying so while the reads after it show the request where it was", async () => {
    drawn = await draw(fixture);
    drawn.server.before = async ({ method }) => { if (method === "POST") throw new TypeError("Failed to fetch"); };
    await press(BUILD);
    await drawn.look();
    await drawn.look();
    expect(column("Ideas").querySelector('[role="alert"]')!.textContent).toContain("may not have been done");
    expect(button(DISMISS)).toBeNull();
  });
});

describe("Dismiss", () => {
  it("is not offered while the act is on its way, and a refusal that comes later is still said", async () => {
    drawn = await draw(fixture);
    const held = gate();
    drawn.server.before = ({ method }) => (method === "POST" ? held.opened : Promise.resolve());
    drawn.server.replies["build-now"] = { ok: false, said: "It could not start.", ways: [] };
    await press(BUILD);
    drawn.server.change(started());
    await drawn.look();
    expect(column("Building").textContent).toContain(TITLE);
    expect(column("Ideas").textContent).toContain("Starting…");
    expect(button(DISMISS)).toBeNull();
    await act(async () => held.open());
    await vi.waitFor(() => expect(column("Ideas").querySelector('[role="alert"]')!.textContent).toContain("It could not start."));
    expect(button(DISMISS)).not.toBeNull();
  });

  it("goes away again while a way on is being tried", async () => {
    await refusedAndMoved(fixture);
    drawn.server.replies["build-now"] = {
      ok: false, said: "Some work here isn't saved yet.", ways: [{ label: "Build anyway", act: "build-now", args: { id: "search" } }],
    };
    await press(BUILD);
    await vi.waitFor(() => expect(button(DISMISS)).not.toBeNull());
    const held = gate();
    drawn.server.before = ({ method }) => (method === "POST" ? held.opened : Promise.resolve());
    await drawn.press("Build anyway");
    expect(button(DISMISS)).toBeNull();
    await act(async () => held.open());
    await vi.waitFor(() => expect(button(DISMISS)).not.toBeNull());
  });

  it("hands the keyboard to the next card", async () => {
    await refusedAndMoved(fixture);
    await press(DISMISS);
    expect(column("Ideas").textContent).not.toContain(TITLE);
    expect(document.activeElement).toBe(column("Ideas").querySelector("article h3 a"));
  });

  it("hands the keyboard to the heading when no card is left", async () => {
    await refusedAndMoved(alone);
    await press(DISMISS);
    expect(column("Ideas").querySelector("article")).toBeNull();
    expect(document.activeElement).toBe(column("Ideas").querySelector("h2"));
  });
});

describe("a card that goes by itself", () => {
  it("hands the keyboard to the heading and not to another card, where a second press would build that one", async () => {
    drawn = await draw(fixture);
    await press(BUILD);
    await isBuilding();
    await vi.waitFor(() => expect(column("Ideas").textContent).not.toContain(TITLE));
    expect(document.activeElement).toBe(column("Ideas").querySelector("h2"));
  });

  it("leaves the keyboard alone when it was somewhere else", async () => {
    drawn = await draw(fixture);
    await press(BUILD);
    const ask = drawn.page.querySelector<HTMLElement>("#ask")!;
    ask.focus();
    await isBuilding();
    await vi.waitFor(() => expect(column("Ideas").textContent).not.toContain(TITLE));
    expect(document.activeElement).toBe(ask);
  });
});
