// @vitest-environment jsdom
import "./browser.js";
import axe from "axe-core";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { AppNode, AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { changed, draw, type Drawn } from "./draw.js";
import { madeUp } from "./made-up.js";

/* About, a part and What changed. */

let drawn: Drawn;
afterEach(() => drawn.close());
const open = async (state: AppState = fixture, path = "/about") => (drawn = await draw(state, path));
const main = () => drawn.page.querySelector("main")!;
const text = () => main().textContent!;
const sub = () => main().querySelector(".nx-sub")?.textContent;
const all = (selector: string) => [...main().querySelectorAll(selector)];
const type = (field: Element, value: string) => act(async () => {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});

describe("every one of these pages", () => {
  const PATHS = ["/about", "/about/part-0", "/about/changes", "/pending", "/pending?view=map"];
  it.each([0, 1, 24].flatMap((parts) => PATHS.map((path) => [path, parts] as const)))("draws %s with %i parts", async (path, parts) => {
    await open(madeUp({ parts, abilities: 7, pending: parts * 2, kept: parts * 3 }), path);
    expect(all("h1")).toHaveLength(1);
    expect(text()).not.toMatch(/undefined|NaN|isn't ready yet/);
    const { violations } = await axe.run(drawn.page, { rules: { "color-contrast": { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`)).toEqual([]);
  });

  it.each(["/about", "/about/changes", "/pending"])("says on %s that the plan can't be read, and calls nothing empty", async (path) => {
    await open({ ...madeUp({}), gaps: [{ about: "plan", said: "The plan has a mistake in it." }] }, path);
    expect(text()).toContain("The plan has a mistake in it.");
    expect(text()).not.toMatch(/Nothing has been kept|Nothing is waiting|No part of/);
  });
});

describe("the map", () => {
  const names = () => all(".nx-map .plot b").map((b) => b.textContent);

  it("draws every part up to 24, with a block for everything each one does", async () => {
    await open(madeUp({ parts: 24, abilities: 41 }));
    expect(names()).toEqual(Array.from({ length: 24 }, (_, i) => `Part number ${i}`));
    for (const plot of all(".nx-map .plot")) expect(plot.querySelectorAll(".iso:not(.hue-ground)")).toHaveLength(41);
  });

  it("gives way to the list above 24, which has every part on a press", async () => {
    await open(madeUp({ parts: 25, abilities: 1 }));
    expect(all(".nx-map")).toHaveLength(0);
    await drawn.press("Show all 25");
    expect(all(".nx-parts li")).toHaveLength(25);
  });

  it("keeps every block on its own plot and in the picture, however many there are", async () => {
    for (const abilities of [1, 9, 41, 150]) {
      await open(madeUp({ parts: 1, abilities }));
      const view = main().querySelector(".nx-map svg")!.getAttribute("viewBox")!.split(" ").map(Number);
      const [x, y, w, h] = view as [number, number, number, number];
      const points = all(".nx-map polygon").flatMap((p) => p.getAttribute("points")!.split(" ").map((at) => at.split(",").map(Number)));
      for (const [px, py] of points) {
        expect(px! >= x && px! <= x + w && py! >= y && py! <= y + h, `${abilities} blocks: ${px},${py}`).toBe(true);
      }
      await drawn.close();
    }
    await open();
  });

  it("marks what is ready to try with a check, and gives blocks windows only where they are wide enough", async () => {
    const trying = (abilities: number): AppState => {
      const made = madeUp({ parts: 1, abilities });
      const adds = made.nodes.filter((n) => n.kind === "ability").map(({ id }) => ({ kind: "adds", from: "wish", to: id }));
      const wish: AppNode = { id: "wish", kind: "request", label: "All of it", stage: "trying" };
      return { ...made, nodes: [...made.nodes, wish], edges: [...made.edges, ...adds] };
    };
    for (const [abilities, checks] of [[9, 9], [10, 0]] as const) {
      await open(trying(abilities));
      expect(all(".nx-map .check")).toHaveLength(checks);
      expect(all(".nx-map .pane").length > 0).toBe(checks > 0);
      await drawn.close();
    }
    await open();
  });

  it("is only a picture of the list: no stop for the keyboard, and nothing for a screen reader", async () => {
    await open();
    expect(main().querySelector(".nx-map")!.getAttribute("aria-hidden")).toBe("true");
    expect(all(".nx-map a").map((a) => a.getAttribute("href"))).toEqual(all(".nx-parts a").map((a) => a.getAttribute("href")));
    expect(all(".nx-map a:not([tabindex='-1'])")).toHaveLength(0);
  });
});

describe("About", () => {
  it("counts what the answer holds", async () => {
    await open(madeUp({ parts: 19, abilities: 18, pending: 73, kept: 199, older: 1696 }));
    expect(text()).toContain("19 parts");
    expect(main().querySelector(".nx-parts small")!.textContent).toBe("18 things · 1 planned");
    await drawn.press("How n-dx keeps track of thisThe records behind this page. You don't need them to use n-dx.Show");
    expect(text()).toContain("19 parts, 342 things they do and 0 rules.");
    expect(text()).toContain("272 requests and 1,696 older ones that aren't listed.");
  });

  it("opens the records behind it", async () => {
    await open();
    await drawn.press("How n-dx keeps track of thisThe records behind this page. You don't need them to use n-dx.Show");
    for (const to of all(".nx-disclosed a").map((a) => a.getAttribute("href")!)) {
      await drawn.close();
      await open(fixture, to);
      expect(main().querySelector("h1")!.textContent).toMatch(/Parts of the product|Requests|Groups of code/);
    }
  });

  it("has no row for what nobody recorded, and says nothing of the code when it wasn't read", async () => {
    await open(madeUp({ parts: 2 }));
    expect(text()).not.toMatch(/Who uses it|Where it runs|careful|Written by/);
  });

  it("says that the code can't be read where that is so, and not when only something beside it is missing", async () => {
    const gaps: AppState["gaps"] = [{ about: "code", said: "The release checklist is not known." }];
    await open({ ...fixture, gaps });
    expect(text()).not.toContain("The release checklist is not known.");
    await drawn.close();
    await open({ ...fixture, gaps, nodes: fixture.nodes.filter((n) => n.kind !== "code" && n.kind !== "finding"), edges: [] });
    expect(text()).toContain("The release checklist is not known.");
  });

  it("shortens what a part is for between two words", async () => {
    await open(changed("logbook", { one: "Every walk anybody took is written down here ".repeat(20) }));
    expect(main().querySelector(".nx-parts span")!.textContent).toBe(
      "Every walk anybody took is written down here Every walk anybody took is written down here…",
    );
  });
});

describe("a part's page", () => {
  it("shows a dozen of the things it does, and all of them on a press", async () => {
    await open(madeUp({ parts: 1, abilities: 41, pending: 16 }), "/about/part-0");
    expect(text()).toContain("What it does · 40");
    expect(text()).toContain("Still to come · 1");
    expect(all(".nx-does li")).toHaveLength(13);
    await drawn.press("Show all 40");
    expect(all(".nx-does li")).toHaveLength(41);
    await drawn.follow("See 16 pending");
    expect(all(".nx-pending")).toHaveLength(16);
  });

  it("says the first of a long description, and the rest on a press", async () => {
    const one = "A walk is written down. Version 1.1.0 added photos. A third thing is so. A fourth is too.";
    await open(changed("logbook", { one }), "/about/logbook");
    expect(sub()).toContain("Version 1.1.0 added photos.");
    expect(sub()).not.toContain("A third thing");
    await drawn.press("Show the rest");
    expect(sub()).toContain(one);
  });

  it("leads from what is being added to its build", async () => {
    await open(fixture, "/about/logbook");
    expect(main().querySelector(".nx-does a")!.getAttribute("href")).toBe("/building/photos");
    expect(text()).toContain("A private walk is never shown to anybody else");
  });
});

describe("correcting", () => {
  const acts = ["correct-project", "correct-part", "add-part"] as const;
  const posts = () => drawn.server.asked.filter((a) => a.method === "POST").map((a) => a.body);

  it("is offered only when the server can do it, even by address", async () => {
    await open(fixture, "/about?correct=1");
    expect(drawn.buttons()).not.toContain("Correct something");
    expect(all(".nx-correct")).toHaveLength(0);
    drawn.server.change({ can: ["correct-part"] });
    await drawn.look();
    expect(text()).toContain("Its parts");
    expect(text()).not.toContain("Something is missing");
  });

  it("changes a line, and gives the keyboard back", async () => {
    await open({ ...fixture, can: [...acts] });
    await drawn.press("Correct something");
    await drawn.press("Change what it is");
    await type(main().querySelector("textarea")!, " A log of walks. ");
    await drawn.press("Save");
    expect(posts()).toEqual([{ field: "summary", said: "A log of walks." }]);
    expect(main().querySelector(".row p")!.textContent).toBe("A log of walks.");
    expect(document.activeElement!.getAttribute("aria-label")).toBe("Change what it is");
  });

  it("leaves a part out and puts it back with one button, which keeps the keyboard", async () => {
    await open({ ...fixture, can: [...acts] }, "/about?correct=1");
    const button = main().querySelector<HTMLElement>('[aria-label="It doesn\'t have this: Routes"]')!;
    button.focus();
    await drawn.press("It doesn't have this: Routes");
    expect(document.activeElement!.getAttribute("aria-label")).toBe("Put it back: Routes");
    await drawn.press("Put it back: Routes");
    expect(posts()).toEqual([{ id: "routes", leftOut: true }, { id: "routes", leftOut: false }]);
  });

  it("adds a part that is missing, and keeps what was typed when that is refused", async () => {
    await open({ ...fixture, can: [...acts] }, "/about?correct=1");
    await drawn.press("Something is missing");
    const [name] = all("form input"), [what] = all("form textarea");
    await type(name!, "Weather");
    await type(what!, "What the day was like.");
    drawn.server.replies["add-part"] = { ok: false, said: "There is one already.", ways: [] };
    await drawn.press("Save");
    expect(main().querySelector('[role="alert"]')!.textContent).toBe("There is one already.");
    expect((name as HTMLInputElement).value).toBe("Weather");
    drawn.server.replies = {};
    await drawn.press("Save");
    expect(all("form")).toHaveLength(0);
    expect(all(".row > b").map((b) => b.textContent)).toContain("Weather");
  });
});

describe("What changed", () => {
  const rows = () => all(".nx-changes li b").map((b) => b.textContent);

  it("says how many were kept and since when, how many are listed, and how many aren't", async () => {
    await open(madeUp({ parts: 3, kept: 199, older: 1696 }), "/about/changes");
    expect(sub()).toBe("1,895 changes kept since February 11, 2025: the newest 199 are listed here, and 1,696 older ones aren't."
      + " Pick one to see where it landed.");
    expect(text()).not.toContain("Show all 1,895");
  });

  it("shows five of a day, and all of that day on a press", async () => {
    await open(madeUp({ parts: 1, kept: 14 }), "/about/changes");
    expect(rows()).toEqual([0, 1, 2, 3, 4, 7, 8, 9, 10, 11].map((i) => `Kept number ${i}`));
    await drawn.press("Show all 7");
    expect(rows()).toHaveLength(12);
  });

  it("puts each under the stretch of time it was kept in", async () => {
    const on = (id: string, keptOn?: string): AppNode => ({ id, kind: "request", label: id, stage: "kept", ...(keptOn ? { keptOn } : {}) });
    const nodes = [on("a", "2026-06-15"), on("b", "2026-06-14"), on("c", "2026-06-01"), on("d", "2025-12-30"), on("e")];
    await open({ ...madeUp({}), nodes: [...madeUp({}).nodes, ...nodes] }, "/about/changes");
    expect(all(".nx-changes .list h2").map((h) => h.textContent)).toEqual([
      "This week", "Last week", "June", "December 2025", "No day recorded",
    ]);
  });

  it("says what changed for a person under each name: the first sentence, or else the first finish line", async () => {
    await open(changed("weather", { plain: "You can see the weather. It is saved with the walk." }), "/about/changes");
    expect(all(".nx-changes li span").map((s) => s.textContent)).toEqual(["You can see the weather.", "A code by mail signs a member in"]);
  });

  it("lights the part of the one that is picked, and marks only what the request says it added", async () => {
    const state = { ...fixture, edges: [...fixture.edges, { kind: "adds", from: "sign-in", to: "write-walk" }] };
    await open(state, "/about/changes");
    expect(all(".plot.lit")).toHaveLength(1);
    expect(all(".marked")).toHaveLength(0);
    await act(async () => (all(".nx-changes li button")[1] as HTMLElement).click());
    expect(main().querySelector("aside h2")!.textContent).toBe("Sign in with a code");
    expect(all(".marked")).toHaveLength(1);
    await drawn.follow("See the request");
    expect(main().querySelector("h1")!.textContent).toBe("Sign in with a code");
  });
});
