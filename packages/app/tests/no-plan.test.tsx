// @vitest-environment jsdom
import "./browser.js";
import axe from "axe-core";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { AppGap, AppState, Planless } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { draw, type Drawn } from "./draw.js";
import { PLANLESS, withoutPlan } from "./made-up.js";

/* A project that isn't set up, has no plan or has an older one: what each page says, and where it goes on. */

let drawn: Drawn;
afterEach(async () => {
  await drawn.close();
  localStorage.clear();
  sessionStorage.clear();
});
const open = async (state: AppState, path = "/") => (drawn = await draw(state, path));
const main = () => drawn.page.querySelector("main")!;
const text = () => main().textContent!;
const notes = () => [...main().querySelectorAll('[role="note"] p')].map((n) => n.textContent);
const ways = () => [...main().querySelectorAll('[role="note"] a')].map((a) => [a.textContent, a.getAttribute("href")]);
const type = (words: string) => act(async () => {
  const field = main().querySelector("textarea")!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, words);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});

const KINDS = Object.keys(PLANLESS) as Planless[];
const WAY = { "not set up": ["Set it up", "/#get-started"], "no plan": ["Open the dashboard", "/"], "older plan": ["Open the dashboard", "/plan"] };
const GONE = ["/requests/x", "/building/x", "/result/x", "/ask/x", "/about/x"];
const PATHS = ["/", "/about", "/about/changes", "/pending", "/ask", "/ask?said=Show%20the%20tides", ...GONE];
const NOT_HERE = "Asking isn't possible in this project. What you typed is kept.";

describe.each(KINDS)("a project with this said of its plan: %s", (why) => {
  it.each(PATHS)("says so on %s, once, with the way on, and never that the plan can't be read", async (path) => {
    await open(withoutPlan(why), path);
    expect(notes()).toEqual([PLANLESS[why]]);
    expect(ways()).toEqual([WAY[why]]);
    expect(drawn.page.textContent).not.toMatch(/right now|(plan|waiting|kept) can't be read/);
    const { violations } = await axe.run(drawn.page, { rules: { "color-contrast": { enabled: false } } });
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  it("has nothing on a page that is about the plan alone", async () => {
    await open(withoutPlan(why));
    expect(main().querySelector(".nx-board")).toBeNull();
    await drawn.follow("Pending work");
    expect(main().querySelector(".nx-empty")).toBeNull();
    await drawn.follow(`About ${fixture.nodes.find((n) => n.kind === "project")!.label}`);
    expect(text()).not.toContain("What changed lately");
  });

  it("neither draws nor offers what is next and what was kept in the sidebar", async () => {
    await open(withoutPlan(why));
    await drawn.press("Add a section");
    const side = drawn.page.querySelector(".nx-side")!.textContent;
    expect(side).toContain("This computer");
    expect(side).not.toMatch(/Up next|Recently kept/);
  });
});

describe("words that were typed before the plan was gone", () => {
  it.each(["/", "/ask", "/ask/sharing", "/result/distance"])("stay on %s, and it says why", async (path) => {
    await open(fixture, path);
    await type("Show the tides");
    drawn.server.change(withoutPlan("no plan"));
    await drawn.look();
    expect([...main().querySelectorAll("textarea")].map((f) => f.value)).toContain("Show the tides");
    expect(text()).toContain(NOT_HERE);
    expect(text()).not.toMatch(/possible right now|plan can't be read/);
  });

  it("stay on the page of what was asked, which says so beside them", async () => {
    await open(withoutPlan("older plan"), "/ask?said=Show%20the%20tides");
    expect(text()).toContain("Show the tides");
    expect(text()).toContain(NOT_HERE);
    expect(text()).not.toContain("You can save what you typed");
  });
});

describe("a plan that can't be read", () => {
  const broken = (why?: string): AppState => (
    { ...withoutPlan("no plan"), gaps: [{ about: "plan", said: "This project's plan could not be read.", ...(why ? { why } : {}) } as AppGap] }
  );
  it.each([["as before", undefined], ["also with a word these pages don't know", "on the moon"]])("is said %s", async (_, why) => {
    await open(broken(why));
    expect([...main().querySelectorAll('[role="note"]')].map((n) => n.textContent)).toEqual(["This project's plan could not be read."]);
    expect(main().querySelector(".nx-board")!.textContent).toContain("The plan can't be read right now.");
    expect(ways()).toEqual([]);
    await drawn.press("Add a section");
    expect(drawn.page.querySelector(".nx-side")!.textContent).toContain("Up next");
    for (const path of GONE) {
      await drawn.close();
      await open(broken(why), path);
      expect(text()).toContain("The plan can't be read right now.");
    }
  });
});
