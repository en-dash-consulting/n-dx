// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { GOING } from "./builds.js";
import { changed, draw, gate, named, type Drawn } from "./draw.js";
import { enter, pressKey, tabTo } from "./keyboard.js";

/* Taking a result out, and putting it back. */

let drawn: Drawn;
afterEach(() => drawn.close());
const open = async (state: AppState = fixture, path = "/result/weather") => (drawn = await draw(state, path));
const main = () => drawn.page.querySelector("main")!;
const heading = () => main().querySelector("h1")!.textContent;
const question = () => main().querySelector('[role="group"]');
const message = () => drawn.page.querySelector<HTMLElement>(".nx-notices .took");
const at = () => named(document.activeElement!);
const escape = () => act(async () => {
  document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
});
/** A button of the message, which has the keyboard, so its buttons are the next stops. */
const inMessage = async (name: string) => {
  expect(document.activeElement).toBe(message());
  const button = [...message()!.querySelectorAll("button")].find((b) => b.textContent === name)!;
  await act(async () => button.focus());
  await enter();
};
const sent = () => drawn.server.asked.filter((a) => a.method === "POST").map((a) => a.path.split("/").at(-1));

describe("with the keyboard alone", () => {
  it("a result is kept, taken out and put back", async () => {
    await open(fixture, "/result/distance");
    await pressKey("Keep it");
    expect(heading()).toBe("Distance in miles is kept");
    await pressKey("Undo");
    expect(at()).toBe("Leave it in");
    await pressKey("Take it out");
    expect(heading()).toBe("Distance in miles is set aside");
    await inMessage("Put it back");
    expect(message()!.querySelector("b")!.textContent).toBe("“Distance in miles” is back");
    expect(document.activeElement).toBe(message());
    expect(heading()).toBe("Distance in miles");
    expect(drawn.store.graph.getNode("distance")).toMatchObject({ stage: "kept" });
    expect(sent()).toEqual(["keep", "put-back", "bring-back"]);
    await inMessage("OK");
    expect(message()).toBeNull();
    expect(document.activeElement).toBe(main());
  });
});

describe("the question before a kept change is taken out", () => {
  it("is where Undo was, says what comes out, and sends nothing by itself", async () => {
    await open();
    const place = main().querySelector(".nx-decide")!;
    await drawn.press("Undo");
    expect(place.contains(question())).toBe(true);
    expect(question()!.textContent).toContain("Take “Weather on the day” out?");
    expect(question()!.textContent).toContain("You can put it back later.");
    expect(sent()).toEqual([]);
  });

  it.each(["Escape", "Leave it in"])("gives the keyboard back to Undo on %s", async (how) => {
    await open();
    await pressKey("Undo");
    if (how === "Escape") await escape();
    else await pressKey(how);
    expect(question()).toBeNull();
    expect(at()).toBe("Undo");
  });

  it("is the only thing to answer right after keeping it", async () => {
    await open(fixture, "/result/distance");
    await drawn.press("Keep it");
    const bar = () => [...main().querySelectorAll(".nx-decide :is(button, a)")].map((b) => b.textContent);
    expect(bar()).toEqual(["Undo", "Go to Home"]);
    await drawn.press("Undo");
    expect(bar()).toEqual(["Leave it in", "Take it out"]);
    await drawn.press("Leave it in");
    expect(bar()).toEqual(["Undo", "Go to Home"]);
  });

  it("closes when the person goes to another page", async () => {
    await open();
    await drawn.press("Undo");
    await drawn.follow("Home");
    await drawn.follow("Weather on the day");
    expect(heading()).toBe("Weather on the day");
    expect(question()).toBeNull();
  });

  it("is not asked of a result nobody kept", async () => {
    await open(fixture, "/result/distance");
    await drawn.press("Undo");
    expect(sent()).toEqual(["put-back"]);
    expect(message()!.querySelector("b")!.textContent).toBe("“Distance in miles” was undone");
  });
});

describe("an undo that is refused", () => {
  it.each([["/result/weather", ["Undo", "Take it out"]], ["/result/distance", ["Undo"]]])(
    "on %s is said where the button was, and nothing else changes", async (path, presses) => {
      await open(fixture, path);
      const before = heading(), agreed = main().querySelector(".nx-agreed")!.textContent;
      drawn.server.replies["put-back"] = {
        ok: false, said: "Later changes rely on this one, so it can't be taken out cleanly.",
        ways: [{ label: "See what changed", open: "/about/changes" }],
      };
      for (const name of presses) await drawn.press(name);
      const said = main().querySelector('.nx-decide [role="alert"]')!;
      expect(said.textContent).toContain("Later changes rely on this one");
      expect([heading(), main().querySelector(".nx-agreed")!.textContent]).toEqual([before, agreed]);
      expect(message()).toBeNull();
      // Nothing beside it promises that it can be undone later.
      expect(main().textContent).not.toContain("You can undo it later");
    });
});

describe("the message in the corner", () => {
  const takeOut = async () => {
    await drawn.press("Undo");
    await drawn.press("Take it out");
  };

  it("waits for the records", async () => {
    await open();
    const { open: answer, opened } = gate();
    drawn.server.before = (one) => (one.path.endsWith("/act/put-back") ? opened : Promise.resolve());
    await takeOut();
    expect(message()).toBeNull();
    expect(heading()).toBe("Weather on the day");
    await act(async () => { answer(); await opened; });
    await drawn.look();
    expect(message()!.textContent).toContain("“Weather on the day” was taken out");
  });

  it("stays on other pages until it is answered", async () => {
    await open();
    await takeOut();
    await drawn.follow("Home");
    await drawn.look();
    expect(message()).not.toBeNull();
    await drawn.press("Leave it out");
    expect(message()).toBeNull();
    expect(drawn.store.graph.getNode("weather")).toMatchObject({ stage: "out" });
  });

  it("leaves the keyboard to somebody who is typing", async () => {
    await open(fixture, "/result/distance");
    const { open: answer, opened } = gate();
    drawn.server.before = (one) => (one.path.endsWith("/act/put-back") ? opened : Promise.resolve());
    await drawn.press("Undo");
    const box = await tabTo("What should be different?");
    await act(async () => { answer(); await opened; });
    await drawn.look();
    expect(message()).not.toBeNull();
    expect(document.activeElement).toBe(box);
  });

  it("goes when it was put back somewhere else", async () => {
    await open();
    await takeOut();
    drawn.server.change(fixture);
    await drawn.look();
    expect(message()).toBeNull();
  });

  it("says a refusal to put it back, and stays", async () => {
    await open();
    await takeOut();
    drawn.server.replies["bring-back"] = { ok: false, said: "It no longer fits.", ways: [{ label: "See pending work", open: "/pending" }] };
    await inMessage("Put it back");
    expect(message()!.querySelector('[role="alert"]')!.textContent).toContain("It no longer fits.");
  });

  it("offers no way back the server doesn't have", async () => {
    await open({ ...fixture, can: ["put-back"] });
    await takeOut();
    expect([...message()!.querySelectorAll("button")].map(named)).toEqual(["Leave it out"]);
  });
});

describe("a build that is stopped", () => {
  it("stops at once, and can carry on from the message", async () => {
    await open(GOING, "/building/tides");
    await drawn.press("Stop it");
    expect(sent()).toEqual(["stop-build"]);
    expect(message()!.textContent).toContain("“Tide times” was stopped");
    expect(main().querySelector(".nx-head")!.textContent).toContain("The build was stopped.");
    expect(main().textContent).not.toMatch(/paused/i);
    await inMessage("Carry on");
    expect(drawn.store.graph.getNode("tides")).toMatchObject({ stage: "building" });
    expect(message()!.textContent).toContain("“Tide times” carries on");
    expect(message()!.textContent).toContain("The unfinished step starts again from the beginning.");
  });

  it.each([["/building/tides", "main"], ["/result/tides", ".nx-decide"], ["/requests/tides", "main"], ["/pending", "main"]])(
    "says beside Carry on that its unfinished step starts again, and only where that button is: %s", async (path, place) => {
      const said = "“Carry on” starts the unfinished step again from the beginning.";
      const stopped = changed("tides", { stage: "out", outWas: "building" }, GOING);
      await open(stopped, path);
      const closed = "Set aside · 1Undone, stopped or called off.Show";
      if (path === "/pending") await drawn.press(closed);
      expect(drawn.page.querySelector(place)!.textContent).toContain(said);
      await drawn.close();
      await open({ ...stopped, can: stopped.can.filter((name) => name !== "carry-on") }, path);
      if (path === "/pending") await drawn.press(closed);
      expect(drawn.page.textContent).not.toContain("Carry on");
    });

  it("can't be stopped or carried on from here when it is on another computer", async () => {
    for (const fields of [{ elsewhere: true }, { elsewhere: true, stage: "out", outWas: "building" }]) {
      await open(changed("tides", fields, GOING), "/building/tides");
      expect(drawn.buttons().filter((b) => /stop it|carry on/i.test(b))).toEqual([]);
      await drawn.close();
    }
    await open(changed("tides", { elsewhere: true, stage: "out", outWas: "building" }, GOING), "/result/tides");
    expect(drawn.buttons()).not.toContain("Carry on");
  });
});
