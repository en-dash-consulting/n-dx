// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActReply, AppNode, AppState } from "../src/contract.js";
import { read } from "../src/ui/model.js";
import { reply } from "../src/ui/replies.js";
import { tookOut } from "../src/ui/session.js";
import { buildOf, GOING } from "./builds.js";
import { changed, draw, gate, named, type Drawn } from "./draw.js";
import { GOES_ALONG } from "./fake/asking.js";
import { fakeServer } from "./fake/server.js";
import { pressKey } from "./keyboard.js";

/* A build that was stopped, and what it had done is still in the folder. */

const LEFT = {
  stage: "out", outWas: "building", trouble: "What it had done is still in the folder.",
  troubleWhy: "app.log keeps changing, so it could not be set aside.",
};
const WORDS = "The build was stopped. What it had done is still in the folder. app.log keeps changing, so it could not be set aside.";
const ONCE = "It can carry on once what it had done is set aside.";
/** Trying again can work, or it can't. */
const again = changed("tides", { ...LEFT, stillInFolder: true }, GOING), stuck = changed("tides", LEFT, GOING);
const REFUSED = "The build is stopped. What it had done is still in the folder, because app.log keeps changing.";
const refusal: ActReply = { ok: false, said: REFUSED, ways: [{ label: "Try again", act: "stop-build", args: { id: "tides" } }] };
const PAGES = ["/building/tides", "/result/tides", "/requests/tides", "/pending"];

let drawn: Drawn;
afterEach(() => drawn.close());
const open = async (state: AppState, path: string) => (drawn = await draw(state, path));
const main = () => drawn.page.querySelector("main")!;
const text = () => main().textContent!;
const message = () => drawn.page.querySelector<HTMLElement>(".nx-notices .took");
const alert = () => main().querySelector('[role="alert"]');
const buttons = (within: Element = main()) => [...within.querySelectorAll("button")].map(named);
const click = (within: Element, name: string) => act(async () => {
  [...within.querySelectorAll("button")].find((b) => named(b) === name)!.click();
});
const posts = () => drawn.server.asked.filter((a) => a.method === "POST").map((a) => ({ act: a.path.split("/").at(-1), args: a.body }));
/** Everything that is on the page but what the button says of itself. */
const claims = () => drawn.page.textContent!.replaceAll(GOES_ALONG, "").replaceAll(ONCE, "").replaceAll("could not be set aside", "")
  .replaceAll("Set it aside", "");

describe("what is said of it", () => {
  it.each(PAGES.flatMap((path) => [[path, "again", again], [path, "not again", stuck]] as const))(
    "are its own words, and never that its work is set aside: %s, %s", async (path, _can, state) => {
      await open(state, path);
      expect(text()).toContain(WORDS);
      expect(claims()).not.toMatch(/set aside/i);
    });

  it("is the same in the corner and in the Guide", async () => {
    await open(again, "/");
    await act(async () => tookOut("tides"));
    expect(message()!.textContent).toContain("What it had done is still in the folder. app.log keeps changing");
    expect(claims()).not.toMatch(/set aside/i);
    const shop = read(drawn.store, drawn.live.get().said!);
    expect(reply("Tide times", shop).text).toBe(`“Tide times”: ${WORDS}`);
    expect(reply("What is stopped?", shop).text).toContain(WORDS);
  });

  it("is what it was for a build whose work was set aside", async () => {
    await open(changed("tides", { stage: "out", outWas: "building" }, GOING), "/building/tides");
    expect(text()).toContain("The build was stopped. What it did is set aside, not thrown away.");
    expect(buttons()).toContain("Carry on");
  });
});

describe("“Set it aside”", () => {
  it.each(PAGES)("is in the place of Carry on, and says before it is pressed what goes along: %s", async (path) => {
    await open(again, path);
    const name = path === "/pending" ? "Set it aside: Tide times" : "Set it aside";
    const button = [...main().querySelectorAll("button")].find((b) => named(b) === name)!;
    expect(document.getElementById(button.getAttribute("aria-describedby")!)!.textContent).toBe(GOES_ALONG);
    expect(buttons().join()).not.toContain("Carry on");
    expect(text()).toContain(ONCE);
    await pressKey(name);
    expect(posts()).toEqual([{ act: "stop-build", args: { id: "tides" } }]);
    expect(drawn.store.graph.getNode("tides")).toMatchObject({ stage: "out", outWas: "building" });
    expect(message()!.textContent).toContain("“Tide times” was stopped");
    expect(message()!.textContent).toContain("What it did is set aside, not thrown away.");
    expect(document.activeElement).toBe(message());
    expect(text()).not.toContain("still in the folder");
  });

  it.each(PAGES)("is not there when trying again can't work, and Carry on is as ever: %s", async (path) => {
    await open(stuck, path);
    expect(buttons().join()).not.toContain("Set it aside");
    expect(buttons().join()).toContain("Carry on");
    expect(text()).not.toContain(GOES_ALONG);
  });

  it("is in the corner too, and the message after it is a new one with the keyboard", async () => {
    await open(again, "/");
    await act(async () => tookOut("tides"));
    expect(buttons(message()!)).toEqual(["Set it aside", "OK"]);
    await click(message()!, "Set it aside");
    expect(buttons(message()!)).toEqual(["Carry on", "OK"]);
    expect(document.activeElement).toBe(message());
  });

  it("says nothing of carrying on where the server can't", async () => {
    await open({ ...again, can: ["stop-build"] }, "/result/tides");
    expect(buttons()).toContain("Set it aside");
    expect(text()).not.toMatch(/carry on/i);
  });
});

describe("stopping a build whose work can't be set aside", () => {
  const stop = async (after: AppState, path = "/building/tides") => {
    await open(GOING, path);
    drawn.server.replies["stop-build"] = refusal;
    drawn.server.before = async (one) => { if (one.path.endsWith("/act/stop-build")) drawn.server.change(after); };
    await pressKey("Stop it");
    await drawn.look();
  };

  it.each([["again", again], ["not again", stuck]] as const)("leaves only the refusal of the button: %s", async (_can, after) => {
    await stop(after);
    expect(alert()!.textContent).toBe(`${REFUSED}Try again`);
    expect(buttons()).not.toContain("Stop it");
    expect(buttons()).not.toContain("Set it aside");
    expect(main().querySelector(".nx-head > div")!.textContent).not.toContain("still in the folder");
    expect(named(document.activeElement!)).toBe("Try again");
    expect(message()).toBeNull();
  });

  it("is done with Try again, which says so and gives the keyboard a place", async () => {
    await stop(again);
    drawn.server.replies = {};
    await pressKey("Try again");
    expect(alert()).toBeNull();
    expect(message()!.textContent).toContain("“Tide times” was stopped");
    expect(document.activeElement).toBe(message());
    expect(buttons()).toContain("Carry on");
  });

  it.each([["again", again], ["not again", stuck]] as const)("is said to somebody who left and comes back: %s", async (_can, after) => {
    await open(GOING, "/building/tides");
    const { open: answer, opened } = gate();
    drawn.server.replies["stop-build"] = refusal;
    drawn.server.before = async (one) => {
      if (!one.path.endsWith("/act/stop-build")) return;
      await opened;
      drawn.server.change(after);
    };
    await drawn.press("Stop it");
    await drawn.follow("Home");
    await act(async () => {
      answer();
      await vi.waitFor(() => expect(drawn.store.graph.getNode("tides")).toMatchObject({ stage: "out" }));
    });
    await drawn.look();
    await drawn.follow("Pending work");
    expect(alert()!.textContent).toBe(`${REFUSED}Try again`);
    expect(buttons().join()).not.toContain("Set it aside");
  });

  it("is said once on the page of the result, in the place of the button", async () => {
    await open(again, "/result/tides");
    drawn.server.replies["stop-build"] = refusal;
    await pressKey("Set it aside");
    expect(buttons()).not.toContain("Set it aside");
    expect(text().split("still in the folder")).toHaveLength(2);
    expect(named(document.activeElement!)).toBe("Try again");
  });
});

describe("going on with a build that was stopped", () => {
  const OVER = "What it had done stays in the folder, and counts as your own work from then on.";
  const build = { label: "Build anyway", act: "build-now" as const, args: { id: "tides", without: ["unsaved-work" as const] }, note: OVER };
  const starts = () => {
    drawn.server.replies = { "build-now": { ok: true, id: "tides" }, "carry-on": { ok: true, id: "tides" } };
    drawn.server.before = async (one) => { if (/build-now|carry-on/.test(one.path)) drawn.server.change(GOING); };
  };
  /** Presses it with the keyboard on it, as somebody without a mouse does. */
  const press = async (within: Element, name: string) => {
    const button = [...within.querySelectorAll("button")].find((b) => named(b).startsWith(name))!;
    await act(async () => { button.focus(); button.click(); });
  };
  /** Sets it aside, which can't be done, and builds over it. */
  const buildOver = async (within: () => Element) => {
    const again = { label: "Try again", act: "stop-build" as const, args: { id: "tides" } };
    drawn.server.replies["stop-build"] = { ok: false, said: REFUSED, ways: [again, build] };
    await press(within(), "Set it aside");
    expect(within().querySelector('[role="alert"]')!.textContent).toContain(OVER);
    starts();
    await press(within(), "Build anyway");
    expect(posts().at(-1)).toEqual({ act: "build-now", args: build.args });
    await drawn.look();
  };

  it.each(PAGES)("gives the keyboard a place after “Build anyway”: %s", async (path) => {
    await open(again, path);
    await buildOver(main);
    expect(main().contains(document.activeElement)).toBe(true);
  });

  // Pending work lists only those that left something in the folder.
  it.each(PAGES.slice(0, 3))("gives the keyboard a place after “Carry on”: %s", async (path) => {
    await open(changed("tides", { stage: "out", outWas: "building" }, GOING), path);
    starts();
    await press(main(), "Carry on");
    await drawn.look();
    expect(main().contains(document.activeElement)).toBe(true);
  });

  it("is said in the corner, also when “Build anyway” was pressed there", async () => {
    await open(again, "/");
    await act(async () => tookOut("tides"));
    await buildOver(() => message()!);
    expect(message()!.querySelector("b")!.textContent).toBe("“Tide times” carries on");
    expect(document.activeElement).toBe(message());
  });
});

describe("a build that is refused for what another one left", () => {
  it("sends the way's own args, and says what was done about that request", async () => {
    const map: AppNode = { id: "map", kind: "request", label: "A bigger map", stage: "ready", order: 5, turn: 3 };
    const edges = [...again.edges, { kind: "about" as const, from: "map", to: "logbook" }];
    await open({ ...again, nodes: [...again.nodes, map], edges }, "/requests/map");
    drawn.server.replies["build-now"] = {
      ok: false, said: "The last build of “Tide times” left something in the folder.", needs: "unsaved-work",
      ways: [{ label: "Set it aside", act: "stop-build", args: { id: "tides" }, note: GOES_ALONG }],
    };
    await drawn.press("Build it");
    await click(alert()!, "Set it aside");
    expect(posts().at(-1)).toEqual({ act: "stop-build", args: { id: "tides" } });
    expect(message()!.querySelector("b")!.textContent).toBe("“Tide times” was stopped");
    expect(drawn.page.querySelectorAll(".took")).toHaveLength(1);
    expect(drawn.store.graph.getNode("map")).toMatchObject({ stage: "ready" });
  });

  it("is not said to carry on when that way was pressed in the corner", async () => {
    await open(changed("tides", { stage: "out", outWas: "building" }, GOING), "/");
    await act(async () => tookOut("tides"));
    drawn.server.replies["carry-on"] = {
      ok: false, said: "It is still in the folder.", needs: "unsaved-work",
      ways: [{ label: "Set it aside", act: "stop-build", args: { id: "tides" } }],
    };
    await click(message()!, "Carry on");
    await click(message()!, "Set it aside");
    expect(message()!.querySelector("b")!.textContent).toBe("“Tide times” was stopped");
  });
});

describe("the practice server", () => {
  const send = async (state: AppState, name: string) => {
    const server = fakeServer(state), body = JSON.stringify({ id: "tides" });
    const res = await server.fetch(`/api/app/act/${name}`, { method: "POST", body });
    const now = await (await server.fetch("/api/app/state")).json() as AppState;
    return { reply: await res.json() as ActReply, r: now.nodes.find((n) => n.id === "tides")! };
  };

  it.each(["build-now", "carry-on"])("refuses %s until it is set aside", async (name) => {
    expect((await send(again, name)).reply).toEqual({
      ok: false, said: "What the last build of this had done is still in the folder.", needs: "unsaved-work",
      ways: [{ label: "Set it aside", act: "stop-build", args: { id: "tides" }, note: GOES_ALONG }],
    });
  });

  it("sets it aside on a build that is stopped already, and does nothing when there is nothing", async () => {
    const { r } = await send(again, "stop-build");
    expect(["trouble", "troubleWhy", "stillInFolder"].filter((field) => field in r && r[field] !== undefined)).toEqual([]);
    const bare = buildOf({ request: { stage: "out", outWas: "building" } }), after = await send(bare, "stop-build");
    expect(after.reply.ok).toBe(true);
    expect(after.r).toEqual(bare.nodes.find((n) => n.id === "tides"));
  });
});
