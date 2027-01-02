// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { follow, LATER, SOON, type Door } from "../src/source/live.js";
import { reloadFor } from "../src/source/reload.js";
import { openRecords } from "../src/source/store.js";
import { changed, draw, drawOver, gate, type Drawn } from "./draw.js";
import { fakeServer, type FakeServer } from "./fake/server.js";

/** The fixture with nothing being built. */
const quiet = changed("photos", { stage: "ready" });
const withApp = (state: string): AppState =>
  ({ ...quiet, nodes: quiet.nodes.map((n) => (n.kind === "project" ? { ...n, tryIt: { state } } : n)) });

let shown: DocumentVisibilityState = "visible";
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => shown });
const turn = (to: DocumentVisibilityState) => {
  shown = to;
  document.dispatchEvent(new Event("visibilitychange"));
};

let drawn: Drawn | undefined;
beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => undefined));
afterEach(async () => {
  await drawn?.close();
  drawn = undefined;
  shown = "visible";
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("when it reads the project", () => {
  let stop = () => undefined as void;
  const start = async (server: FakeServer, door: Partial<Door> = {}) => {
    vi.useFakeTimers();
    const live = follow(await openRecords(), {
      fetch: server.fetch, project: "/p/one", signedOut: () => false, reloadFor: () => false, ...door,
    });
    stop = live.stop;
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    return live;
  };
  afterEach(() => stop());

  it("asks the project's own address, and after that only for what changed", async () => {
    const server = fakeServer();
    await start(server);
    await vi.advanceTimersByTimeAsync(SOON);
    expect(server.asked.map(({ path, tag }) => [path, tag])).toEqual([["/p/one/api/app/state", null], ["/p/one/api/app/state", '"1"']]);
  });

  it.each([
    ["2 seconds while something is being built", fixture, 2_000],
    ["2 seconds while the project's app is starting", withApp("starting"), 2_000],
    ["15 seconds once that app runs", withApp("running"), 15_000],
    ["15 seconds while nothing is", quiet, 15_000],
  ])("waits %s, however often nothing changed", async (_, state, wait) => {
    const server = fakeServer(state);
    await start(server);
    await vi.advanceTimersByTimeAsync(SOON * 3);
    for (let asked = 4; asked < 10; asked++) {
      expect(server.asked).toHaveLength(asked);
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(server.asked).toHaveLength(asked);
      await vi.advanceTimersByTimeAsync(1);
    }
  });

  it("asks three more times soon after the last answer in which something moved, and then less often", async () => {
    const server = fakeServer();
    await start(server);
    await vi.advanceTimersByTimeAsync(SOON * 6);
    expect(server.asked).toHaveLength(7);
    // The build ended, and what the server finds out about it after that is in a later answer.
    server.change(quiet);
    await vi.advanceTimersByTimeAsync(SOON * 4);
    // The first one says that it ended, and only after the third one more is the long wait.
    expect(server.asked).toHaveLength(10);
    await vi.advanceTimersByTimeAsync(LATER - SOON - 1);
    expect(server.asked).toHaveLength(10);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.asked).toHaveLength(11);
    await vi.advanceTimersByTimeAsync(LATER - 1);
    expect(server.asked).toHaveLength(11);
  });

  it("goes back to asking less often also while nothing answers", async () => {
    const server = fakeServer(quiet);
    await start(server);
    server.down = true;
    await vi.advanceTimersByTimeAsync(SOON * 3 + LATER - 1);
    expect(server.asked).toHaveLength(4);
  });

  it("asks nothing while the page is hidden, and at once when it is shown again", async () => {
    const server = fakeServer();
    await start(server);
    turn("hidden");
    await vi.advanceTimersByTimeAsync(LATER * 20);
    expect(server.asked).toHaveLength(1);
    turn("visible");
    expect(server.asked).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(SOON);
    expect(server.asked).toHaveLength(3);
  });

  it("asks nothing after an answer that came once the page was hidden", async () => {
    const server = fakeServer(), held = gate();
    server.before = () => held.opened;
    await start(server);
    turn("hidden");
    held.open();
    await vi.advanceTimersByTimeAsync(LATER * 20);
    expect(server.asked).toHaveLength(1);
  });

  it("does not read a project whose page opens hidden until it is shown", async () => {
    shown = "hidden";
    const server = fakeServer(), live = await start(server);
    await vi.advanceTimersByTimeAsync(LATER);
    expect(server.asked).toHaveLength(0);
    turn("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(live.get().link).toBe("following");
  });

  it("reads once more after a read that was on its way when an act was done", async () => {
    const server = fakeServer(), live = await start(server), held = gate();
    server.before = ({ method }) => (method === "GET" ? held.opened : Promise.resolve());
    await vi.advanceTimersByTimeAsync(SOON);
    const reply = live.send("build-now", { id: "search" });
    await vi.advanceTimersByTimeAsync(0);
    held.open();
    expect(await reply).toEqual({ ok: true, id: "search" });
    expect(server.asked.map((a) => a.method)).toEqual(["GET", "GET", "POST", "GET"]);
    expect(live.store.graph.getNode("search")).toMatchObject({ stage: "building" });
  });

  it("sends the same act once, however many times it is pressed at once", async () => {
    const server = fakeServer(), live = await start(server);
    const [one, two] = await Promise.all([live.send("build-now", { id: "search" }), live.send("build-now", { id: "search" })]);
    expect(one).toBe(two);
    expect(server.asked.filter((a) => a.method === "POST")).toEqual([
      { method: "POST", path: "/p/one/api/app/act/build-now", tag: null, body: { id: "search" } },
    ]);
  });

  it("moves its clock on when a day passes and nothing else changed", async () => {
    const live = await start(async304());
    expect(live.get().said!.now).toBe(fixture.now);
    await vi.advanceTimersByTimeAsync(SOON);
    expect(live.get().said!.now).toBe("2026-06-18T00:01:00.000Z");
  });

  it("stops when the session ends, since the sign-in notice has the page", async () => {
    let ended = false;
    const server = fakeServer(), live = await start(server, {
      fetch: async (...asked) => (ended ? new Response("", { status: 401 }) : server.fetch(...asked)), signedOut: () => ended,
    });
    ended = true;
    await vi.advanceTimersByTimeAsync(LATER * 5);
    expect(live.get().link).toBe("following");
    ended = false;
    await vi.advanceTimersByTimeAsync(LATER * 5);
    expect(server.asked).toHaveLength(1);
  });

  it("reloads for a contract it can't read, and keeps still while it does", async () => {
    const tried: number[] = [], server = fakeServer({ ...fixture, contract: 2 as never });
    const live = await start(server, { reloadFor: (contract) => tried.push(contract) > 0 });
    await vi.advanceTimersByTimeAsync(LATER * 5);
    expect(tried).toEqual([2]);
    expect(server.asked).toHaveLength(1);
    expect(live.get()).toEqual({ link: "opening" });
  });
});

/** A server whose second answer is a 304 from the next day. */
function async304(): FakeServer {
  const server = fakeServer(), first = server.fetch;
  let times = 0;
  server.fetch = async (...asked) => {
    const answer = await first(...asked);
    if (times++ === 0) return answer;
    return new Response(null, { status: 304, headers: { Date: "Thu, 18 Jun 2026 00:01:00 GMT" } });
  };
  return server;
}

describe("a change in the answer", () => {
  it("reaches the page and leaves the typed words, the keyboard's place and the scroll position alone", async () => {
    const { page, server, look } = drawn = await draw(fixture);
    const field = page.querySelector<HTMLTextAreaElement>("#ask")!, main = page.querySelector("main")!;
    await act(async () => {
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "show the wea");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    main.scrollTop = 120;
    server.change(changed("photos", { label: "Pictures on a walk" }));
    await look();
    expect(main.textContent).toContain("Pictures on a walk");
    expect(main.textContent).not.toContain("Photos on a walk");
    expect(page.querySelector("#ask")).toBe(field);
    expect(page.querySelector("main")).toBe(main);
    expect(field.value).toBe("show the wea");
    expect(document.activeElement).toBe(field);
    expect(main.scrollTop).toBe(120);
  });

  it("does not touch a page that nothing changed on", async () => {
    const { page, look } = drawn = await draw(fixture), touched = vi.fn();
    const watch = new MutationObserver(touched);
    watch.observe(page, { subtree: true, childList: true, attributes: true, characterData: true });
    await look();
    watch.disconnect();
    expect(touched).not.toHaveBeenCalled();
  });

  it("takes away what is gone", async () => {
    const { page, server, look } = drawn = await draw(fixture);
    server.change({
      nodes: fixture.nodes.filter((n) => n.id !== "search"), edges: fixture.edges.filter((e) => e.from !== "search"), can: [],
    });
    await look();
    expect(page.textContent).not.toContain("Search the logbook");
    expect(drawn.buttons().filter((b) => b.startsWith("Build "))).toEqual([]);
  });
});

describe("a button that asks for an act", () => {
  const BUILD = "Build it: Search the logbook";
  const card = (of: Drawn) => [...of.page.querySelectorAll(".nx-card")].find((c) => c.textContent!.includes("Search the logbook"))!;

  it("says so while it is on its way, and can't be pressed twice", async () => {
    const { server, press } = drawn = await draw(fixture), held = gate();
    server.before = () => held.opened;
    await press(BUILD);
    const button = card(drawn).querySelector("button")!;
    expect(button.textContent).toBe("Starting…");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    await act(async () => button.click());
    expect(server.asked.filter((a) => a.method === "POST")).toHaveLength(1);
    await act(async () => held.open());
    const building = drawn.page.querySelector('section[aria-label="Building"]')!;
    await vi.waitFor(() => expect(building.textContent).toContain("Search the logbook"));
  });

  it("says why not beside itself, with the ways on as buttons", async () => {
    const { server, press } = drawn = await draw({ ...fixture, can: fixture.can.filter((name) => name !== "bring-back") });
    server.replies["build-now"] = {
      ok: false, said: "Some work here isn't saved yet.", needs: "unsaved-work",
      ways: [
        { label: "Build anyway", act: "build-now", args: { id: "search", without: ["unsaved-work"] } },
        { label: "Put it back", act: "bring-back", args: { id: "search" } },
        { label: "See this computer", open: "/computer" },
      ],
    };
    await press(BUILD);
    const refusal = card(drawn).querySelector('[role="alert"]')!;
    expect(refusal.textContent).toContain("Some work here isn't saved yet.");
    // "bring-back" is not in `can`, so its way on is not drawn.
    expect([...refusal.querySelectorAll("button, a")].map((b) => b.textContent)).toEqual(["Build anyway", "See this computer"]);
    expect(drawn.page.querySelectorAll('[role="alert"]')).toHaveLength(1);

    delete server.replies["build-now"];
    const way = refusal.querySelector("button")!;
    way.focus();
    await press("Build anyway");
    await vi.waitFor(() => expect(drawn!.page.querySelector('[role="alert"]')).toBeNull());
    expect(server.asked.filter((a) => a.method === "POST").at(-1)!.body).toEqual({ id: "search", without: ["unsaved-work"] });
  });

  it("keeps its refusal, and the keyboard's place, while the page goes on changing", async () => {
    const { server, press, look } = drawn = await draw(fixture);
    const again = { label: "Try again", act: "build-now" as const, args: { id: "search" } };
    server.replies["build-now"] = { ok: false, said: "Not right now.", ways: [again] };
    await press(BUILD);
    card(drawn).querySelector<HTMLElement>('[role="alert"] button')!.focus();
    await press("Try again");
    expect(document.activeElement).toBe(card(drawn).querySelector("button"));
    server.change(changed("photos", { label: "Pictures on a walk" }));
    await look();
    expect(card(drawn).textContent).toContain("Not right now.");
  });

  it("offers to try again when nothing answered, and claims nothing about whether it was done", async () => {
    const { server, press } = drawn = await draw(fixture);
    server.down = true;
    await press(BUILD);
    const refusal = card(drawn).querySelector('[role="alert"]')!;
    expect(refusal.textContent).toContain("may not have been done");
    expect([...refusal.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Try again"]);
  });

  it("keeps a refused card in Ideas when the request has moved on, until it is dismissed", async () => {
    const { page, server, press } = drawn = await draw(fixture), ideas = () => page.querySelector('section[aria-label="Ideas"]')!;
    server.replies["build-now"] = { ok: false, said: "Someone started this already.", ways: [] };
    // Another window started it, so the read after the refusal finds it in Building.
    server.change(changed("search", { stage: "building" }));
    await press(BUILD);
    await vi.waitFor(() => expect(page.querySelector('section[aria-label="Building"]')!.textContent).toContain("Search the logbook"));
    expect(ideas().querySelector('[role="alert"]')!.textContent).toContain("Someone started this already.");
    await press("Dismiss Search the logbook");
    expect(ideas().textContent).not.toContain("Search the logbook");
  });

  it("stays on its way after its act was done until a read is answered", async () => {
    const { server, press, look } = drawn = await draw(fixture);
    server.before = async ({ method }) => { server.down = method === "GET"; };
    await press(BUILD);
    await look();
    expect(card(drawn).querySelector("button")!.textContent).toBe("Starting…");
    expect(drawn.page.querySelector('[role="alert"]')).toBeNull();
    server.before = async () => { server.down = false; };
    await look();
    await vi.waitFor(() => expect(drawn!.buttons()).not.toContain(BUILD));
    expect(server.asked.filter((a) => a.method === "POST")).toHaveLength(1);
  });

  it("gives up on an act that is never answered, and offers to try again", async () => {
    const limits: number[] = [], late = new AbortController(), { server, press } = drawn = await draw(fixture);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => (limits.push(ms), late.signal));
    const hung = new Promise<void>((_, no) => late.signal.addEventListener("abort", () => no(late.signal.reason)));
    server.before = ({ method }) => (method === "POST" ? hung : Promise.resolve());
    await press(BUILD);
    expect(card(drawn).querySelector("button")!.textContent).toBe("Starting…");
    expect(limits).toEqual([180_000]);
    await act(async () => late.abort());
    await vi.waitFor(() => expect(card(drawn!).querySelector('[role="alert"]')!.textContent).toContain("may not have been done"));
  });

  it("goes away when the server can't do it any more", async () => {
    const { server, look, buttons } = drawn = await draw(fixture);
    expect(buttons()).toContain(BUILD);
    server.change({ can: ["read"] });
    await look();
    expect(buttons()).not.toContain(BUILD);
  });
});

describe("how it stands with the server", () => {
  const line = () => drawn!.page.querySelector('[role="status"]')!;

  it("is a quiet outline before the first answer", async () => {
    const server = fakeServer(), held = gate();
    server.before = () => held.opened;
    const { page } = drawn = await drawOver(server);
    expect(page.querySelector(".nx-outline")).not.toBeNull();
    expect(page.querySelectorAll("main")).toHaveLength(1);
    expect(page.querySelector("h1")!.textContent).toBe("Opening your project");
    expect(line().textContent).toBe("");
    await act(async () => held.open());
    await vi.waitFor(() => expect(page.querySelector(".nx-board")).not.toBeNull());
    expect(page.querySelector(".nx-outline")).toBeNull();
  });

  it("leaves what was on screen alone when it stops answering, and says in one line that it keeps trying", async () => {
    const { page, server, look, press } = drawn = await draw(fixture), was = page.querySelector("main")!.innerHTML;
    server.down = true;
    await look();
    expect(page.querySelector("main")!.innerHTML).toBe(was);
    expect(line().textContent).toContain("Still trying");
    expect(line().querySelectorAll("span")).toHaveLength(1);
    server.down = false;
    await press("Try now");
    expect(line().textContent).toBe("");
  });

  it("says so over the outline when it never answered", async () => {
    const server = fakeServer();
    server.down = true;
    const { page, look } = drawn = await drawOver(server);
    await look();
    expect(line().textContent).toContain("Your project isn't answering yet. Still trying.");
    expect(page.querySelector(".nx-outline")).not.toBeNull();
  });

  it("asks for an update when a reload did not bring a page that can read the answer", async () => {
    const { page, server, look } = drawn = await draw(fixture);
    server.change({ contract: 2 as never });
    await look();
    expect(line().textContent).toContain("Update n-dx");
    expect(page.querySelector("main")!.textContent).toContain("Photos on a walk");
    server.change({ contract: 1 });
    await look();
    expect(line().textContent).toBe("");
  });

  it("asks for an update over an empty window when it could never read the project", async () => {
    const { page, look } = drawn = await drawOver(fakeServer({ ...fixture, contract: 2 as never }));
    await look();
    expect(page.querySelector("h1")!.textContent).toBe("This page needs an update");
    expect(page.querySelector(".nx-outline")).toBeNull();
  });

  it("reloads once for each contract, and not at all when the browser can't remember that it did", () => {
    // jsdom does not reload; it reports that it was asked to.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect([reloadFor(2), reloadFor(2), reloadFor(3)]).toEqual([true, false, true]);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(reloadFor(4)).toBe(false);
  });
});
