// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { fixture } from "../src/source/fixture.js";
import { drawOver, gate, named, type Drawn } from "./draw.js";
import { fakeServer, type FakeServer } from "./fake/server.js";
import { COPY, savesUnbuilt, UNSAVED } from "./fake/unbuilt.js";
import { pressKey, tabTo, write } from "./keyboard.js";

/* What was sent is saved, and only its build didn't start: a refusal that has an `id`. */

const SAID = "Let me put a drawing on a walk", WHY = "You have changes in this folder that aren't saved yet.";
const ASK = `/ask?said=${encodeURIComponent(SAID)}`, TWEAK = "What should be different?";

let drawn: Drawn;
afterEach(async () => {
  await drawn.close();
  sessionStorage.clear();
  localStorage.clear();
});
const over = async (server: FakeServer, path: string) => {
  drawn = await drawOver(server, path);
  await drawn.look();
};
const main = () => drawn.page.querySelector("main")!;
const heading = () => main().querySelector("h1")!.textContent;
const alert = () => main().querySelector('[role="alert"]');
const posts = () => drawn.server.asked.filter((a) => a.method === "POST").map((a) => ({ act: a.path.split("/").at(-1), args: a.body }));
const saves = () => posts().filter((p) => p.act === "save" || p.act === "ask-tweak");
const made = () => [...drawn.store.graph.nodesOfKind("request")].filter((r) => !fixture.nodes.some((n) => n.id === r.id));
const click = (within: Element, name: string) => act(async () => {
  [...within.querySelectorAll("button")].find((b) => named(b) === name)!.click();
});
const notSaved = async () => {
  await drawn.close();
  await over(fakeServer(), "/ask");
  return main().textContent!.includes("Not saved yet");
};

describe("a request that was saved and isn't being built", () => {
  const build = async (options: Parameters<typeof savesUnbuilt>[3] = {}) => {
    const server = fakeServer();
    savesUnbuilt(server, "save", UNSAVED, options);
    await over(server, ASK);
    await drawn.press("Build now");
  };

  it("says why on its own page, with the ways on, and nothing that was sent is left as not saved", async () => {
    await build();
    expect(main().querySelector(".nx-trail [aria-current]")!.textContent).toBe(heading());
    expect(heading()).toBe(made()[0]!["label"]);
    // "Not saved yet" in the reason is about other files, so it says first that this is saved.
    expect(alert()!.querySelector("p")!.textContent).toBe(`What you asked for is saved, but it isn't being built yet. ${WHY}`);
    expect([...alert()!.querySelectorAll("button")].map(named)).toEqual(["Build anyway", "Try again"]);
    expect(drawn.buttons()).not.toContain("Build now");
    expect(await notSaved()).toBe(false);
  });

  it("says so also when it has no button to build it", async () => {
    await build({ fields: { question: "Who may draw?" } });
    expect(drawn.buttons()).not.toContain("Build it");
    expect(alert()!.textContent).toContain(WHY);
    await click(alert()!, "Try again");
    expect(posts().at(-1)).toEqual({ act: "build-now", args: { id: made()[0]!.id } });
  });

  const WAYS = ["Build anyway", "Try again"];
  it.each(WAYS)("makes no second request on “%s”, and a second refusal takes the place of the first", async (way) => {
    await build();
    const [{ id } = { id: "" }] = made();
    const ways = [{ label: way, act: "build-now" as const, args: { id } }];
    drawn.server.replies["build-now"] = { ok: false, said: "The tests can't be run.", ways };
    await click(alert()!, way);
    expect(main().querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(alert()!.textContent).toBe(`The tests can't be run.${way}`);
    drawn.server.replies = {};
    await click(alert()!, way);
    expect(alert()).toBeNull();
    expect(drawn.store.graph.getNode(id)).toMatchObject({ stage: "building" });
    expect(made()).toHaveLength(1);
    expect(saves()).toHaveLength(1);
  });

  /** Leaves while the save is on its way. Its answer comes when somebody is on Home. */
  const leave = async () => {
    const server = fakeServer(), { open, opened } = gate();
    savesUnbuilt(server, "save");
    const saving = server.before;
    server.before = async (one) => {
      if (one.path.endsWith("/act/save")) await opened;
      await saving(one);
    };
    await over(server, ASK);
    await drawn.press("Build now");
    await drawn.follow("Home");
    const before = heading();
    await act(async () => {
      open();
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    });
    expect(heading()).toBe(before);
    expect(drawn.page.textContent).not.toContain(WHY);
    await drawn.follow("Pending work");
    return String(made()[0]!["label"]);
  };

  it("doesn't move somebody who left, and waits on the request until it was read", async () => {
    const label = await leave();
    await drawn.follow(label);
    expect(alert()!.textContent).toContain(WHY);
    await drawn.follow("Pending work");
    await drawn.follow(label);
    expect(alert()).toBeNull();
  });

  it("is no longer said once it was built from somewhere else", async () => {
    const label = await leave();
    await drawn.press(`Build it: ${label}`);
    expect(drawn.store.graph.getNode(made()[0]!.id)).toMatchObject({ stage: "building" });
    await drawn.follow("Home");
    await drawn.follow(label);
    expect(heading()).toBe(label);
    expect(alert()).toBeNull();
  });

  it("counts as saved also when a way on sent it", async () => {
    const server = fakeServer();
    server.replies.save = {
      ok: false, said: "A build is using this project's plan right now.", needs: "busy",
      ways: [{ label: "Try again", act: "save", args: { said: SAID, build: true } }],
    };
    await over(server, ASK);
    await drawn.press("Build now");
    expect(alert()!.textContent).toContain("A build is using");
    savesUnbuilt(server, "save");
    await click(alert()!, "Try again");
    expect(alert()!.textContent).toContain(WHY);
    expect(heading()).toBe(made()[0]!["label"]);
  });
});

describe("a refusal without an id", () => {
  it("saved nothing: every word and every way on is where it was", async () => {
    const server = fakeServer();
    const { id: _, ...nothing } = UNSAVED("x");
    server.replies.save = nothing;
    await over(server, ASK);
    await write("Line 1", "It shows on the map");
    await drawn.press("Build now");
    expect(heading()).toBe("Is this right?");
    expect(main().querySelector<HTMLTextAreaElement>('[aria-label="Line 1"]')!.value).toBe("It shows on the map");
    expect(drawn.buttons()).toEqual(expect.arrayContaining(["Build now", "Build anyway", "Try again"]));
    expect(await notSaved()).toBe(true);
  });

  it("whose way on sets aside another request lets go of no tweak and leads nowhere", async () => {
    const server = fakeServer();
    server.replies["ask-tweak"] = {
      ok: false, said: "Another build left something in the folder.", needs: "unsaved-work",
      ways: [{ label: "Set it aside", act: "stop-build", args: { id: "photos" }, note: "It is kept." }],
    };
    await over(server, "/result/distance");
    await write(TWEAK, "Make it bigger");
    await drawn.press("Build the tweak");
    await click(alert()!, "Set it aside");
    expect(posts().at(-1)).toEqual({ act: "stop-build", args: { id: "photos" } });
    expect(main().querySelector<HTMLTextAreaElement>(".nx-panel textarea")!.value).toBe("Make it bigger");
    expect(heading()).toBe("Distance in miles is ready to try");
    expect(drawn.page.querySelector(".took b")!.textContent).toBe("“Photos on a walk” was stopped");
  });
});

describe("a tweak that was saved and isn't being built", () => {
  it("leads to the request, which says why, and is not asked for again", async () => {
    const server = fakeServer();
    savesUnbuilt(server, "ask-tweak");
    await over(server, "/result/distance");
    await write(TWEAK, "Make it bigger");
    await pressKey("Build the tweak");
    expect(heading()).toBe("Distance in miles");
    expect(alert()!.textContent).toContain(WHY);
    expect(drawn.buttons()).not.toContain("Build the tweak");
    await click(alert()!, "Build anyway");
    expect(saves()).toHaveLength(1);
    expect(await notSaved()).toBe(false);
  });
});

describe("a way on with a note", () => {
  it("has it beside its own button before it is pressed, and as its description", async () => {
    const server = fakeServer();
    server.replies["build-now"] = UNSAVED("search");
    await over(server, "/requests/search");
    await pressKey("Build it");
    const way = await tabTo("Build anyway"), other = await tabTo("Try again");
    const note = document.getElementById(way.getAttribute("aria-describedby")!)!;
    expect(note.textContent).toBe(COPY);
    expect(note.parentElement).toBe(way.parentElement);
    expect(note.parentElement!.contains(other)).toBe(false);
    expect(other.hasAttribute("aria-describedby")).toBe(false);
    expect(posts()).toHaveLength(1);
  });

  it("has it also where the ways are what the page is for", async () => {
    const server = fakeServer();
    server.replies.read = {
      ok: false, said: "This can't be read yet.", ways: [{ label: "Save it as it is", act: "save", args: { said: SAID }, note: COPY }],
    };
    await over(server, ASK);
    const way = await tabTo("Save it as it is");
    expect(document.getElementById(way.getAttribute("aria-describedby")!)!.textContent).toBe(COPY);
  });

  it("has none on the page when it isn't drawn", async () => {
    const server = fakeServer({ ...fixture, can: ["build-now"] });
    server.replies["build-now"] = {
      ok: false, said: "Not now.", ways: [{ label: "Set it aside", act: "stop-build", args: { id: "search" }, note: COPY }],
    };
    await over(server, "/requests/search");
    await drawn.press("Build it");
    expect(alert()!.textContent).toBe("Not now.");
  });
});
