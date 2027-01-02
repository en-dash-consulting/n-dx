// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { fixture } from "../src/source/fixture.js";
import { changed, draw, gate, type Drawn } from "./draw.js";
import { pressKey, write } from "./keyboard.js";

/* What is typed about a result: it is kept until it was sent or discarded, whatever becomes of the request. */

const BOX = "What should be different?", WORDS = "Make the miles bigger";
let drawn: Drawn;
afterEach(async () => {
  await drawn.close();
  sessionStorage.clear();
  localStorage.clear();
});
const open = async (path = "/result/distance") => (drawn = await draw(fixture, path));
const main = () => drawn.page.querySelector("main")!;
const box = () => main().querySelector<HTMLTextAreaElement>(".nx-panel textarea");
const text = () => main().textContent!;
const typed = async () => {
  await open();
  await write(BOX, WORDS);
};

describe("a tweak", () => {
  it("is sent with the words, lets go of them and leads to the build", async () => {
    await typed();
    await pressKey("Build the tweak");
    expect(drawn.server.asked.find((a) => a.path.endsWith("/act/ask-tweak"))!.body).toEqual({ id: "distance", said: WORDS });
    expect(main().querySelector(".nx-trail")!.textContent).toBe("Home/Builds/Distance in miles");
    await drawn.follow("Home");
    expect(text()).not.toContain("isn't saved yet");
  });

  it("can only be read while it is on its way", async () => {
    await typed();
    const { open: answer, opened } = gate();
    drawn.server.before = (one) => (one.path.endsWith("/act/ask-tweak") ? opened : Promise.resolve());
    await drawn.press("Build the tweak");
    expect(box()!.readOnly).toBe(true);
    expect(drawn.buttons()).toContain("Starting…");
    await act(async () => { answer(); await opened; });
    await drawn.look();
  });

  it("stays in the box when it is refused", async () => {
    await typed();
    const ways = [{ label: "See builds", open: "/building" }];
    drawn.server.replies["ask-tweak"] = { ok: false, said: "Something else is being built.", ways };
    await drawn.press("Build the tweak");
    expect(box()!.value).toBe(WORDS);
    expect(text()).toContain("Something else is being built.");
  });

  it.each([
    ["kept", { stage: "kept", keptOn: "2026-06-17" }, "This was kept in the meantime."],
    ["undone", { stage: "out", outWas: "trying" }, "This was set aside"],
    ["built again", { stage: "building" }, "This is being built right now"],
  ])("stays when the result is %s meanwhile, and the page says so", async (_, fields, said) => {
    await typed();
    const was = box();
    drawn.server.change(changed("distance", fields));
    await drawn.look();
    expect(box()).toBe(was);
    expect(box()!.value).toBe(WORDS);
    expect(text()).toContain(said);
  });

  it("stays in place, with the keyboard in it, when the app starts and stops and when a tweak is built", async () => {
    await typed();
    const was = box()!;
    was.focus();
    const same = async (button: string | undefined) => {
      await drawn.look();
      expect(box()).toBe(was);
      expect(document.activeElement).toBe(was);
      expect(drawn.buttons().filter((b) => b === "Stop it" || b === "Start it")).toEqual(button ? [button] : []);
    };
    const UP = { state: "running", url: "http://localhost:4000/" } as const;
    drawn.server.app(UP);
    await same("Stop it");
    drawn.server.change({ nodes: changed("distance", { stage: "building" }).nodes });
    drawn.server.app(UP);
    await same("Stop it");
    drawn.server.app({ state: "stopped" });
    await same(undefined);
  });

  it("stays when the request is gone, also after coming back to it", async () => {
    await typed();
    const its = (id: string) => id.startsWith("distance");
    drawn.server.change({
      nodes: fixture.nodes.filter((n) => !its(n.id)), edges: fixture.edges.filter((e) => !its(e.from) && !its(e.to)),
    });
    await drawn.look();
    expect(box()!.value).toBe(WORDS);
    expect(text()).toContain("isn't in the list anymore");
    await drawn.follow("Home");
    await drawn.follow("See it");
    expect(text()).toContain("Distance in miles");
    await drawn.follow("Distance in miles");
    expect(box()!.value).toBe(WORDS);
  });

  it("is listed under what isn't saved, with the way back, and can be discarded and brought back", async () => {
    await typed();
    await drawn.follow("Home");
    await drawn.follow("See it");
    expect(text()).toContain(`Your tweak: “${WORDS}”`);
    expect([...main().querySelectorAll("a")].map((a) => a.getAttribute("href"))).toContain("/result/distance");
    await drawn.press("Discard: Distance in miles");
    expect(text()).not.toContain("Your tweak:");
    await drawn.press("Bring it back: Distance in miles");
    expect(text()).toContain(`Your tweak: “${WORDS}”`);
  });
});
