// @vitest-environment jsdom
import "./browser.js";
import axe from "axe-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AppEdge, AppNode, AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { changed, draw, named, type Drawn } from "./draw.js";

let drawn: Drawn;
afterEach(() => drawn?.close());
const open = async (state: AppState = fixture, path = "/health") => (drawn = await draw(state, path));
const main = () => drawn.page.querySelector("main")!;
const title = () => main().querySelector("h1")!.textContent;
const findings = () => [...main().querySelectorAll(".nx-finding h3")].map((h) => h.textContent);
const stacks = () => [...main().querySelectorAll<HTMLButtonElement>(".stack")];
const release = () => [...main().querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === "Ready to release?");
const CARE = ["code", "finding", "check"];
/** The invented project with other records about its code. */
const withCode = (nodes: AppNode[], edges: AppEdge[] = [], change: Partial<AppState> = {}): AppState => ({
  ...fixture,
  nodes: [...fixture.nodes.filter((n) => !CARE.includes(n.kind)), ...nodes],
  edges: [...fixture.edges.filter((e) => !["found-in", "relies-on", "lives-in"].includes(e.kind)), ...edges],
  ...change,
});
const group = (i: number, fields: Partial<AppNode> = {}): AppNode => (
  { id: `g${i}`, kind: "code", label: `Group number ${i}`, files: i + 1, tier: "underneath", order: i, ...fields }
);
const finding = (i: number, fields: Partial<AppNode> = {}): AppNode => ({
  id: `f${i}`, kind: "finding", label: `Finding number ${i}`, why: `Reason ${i}.`, fix: "Remove it, or use it.",
  weight: "worth a look", state: "open", ...fields,
});
const times = <T,>(n: number, one: (i: number) => T) => Array.from({ length: n }, (_, i) => one(i));
/** As large as a real one: 40 groups, 25 findings with one serious, and 19 that are not listed. */
const large = () => withCode(
  [...times(40, (i) => group(i)), ...times(25, (i) => finding(i, i === 20 ? { weight: "serious" } : {}))],
  [...times(25, (i) => ({ kind: "found-in", from: `f${i}`, to: `g${i % 17}` })), { kind: "relies-on", from: "g0", to: "g1" }],
  { more: { finding: 19 }, gaps: [{ about: "code", said: "What this project has in place for a release is not known." }] },
);

describe("what is worth fixing", () => {
  it("counts the ones that are listed, says how many aren't, and shows five with the serious one first", async () => {
    await open(large());
    expect(title()).toBe("25 things worth fixing");
    expect(main().querySelector(".nx-sub")!.textContent).toBe("1 is serious. 19 more things worth fixing aren't listed here.");
    expect(findings()).toHaveLength(5);
    expect(findings()[0]).toBe("Finding number 20 serious");
    await drawn.press("Show all 25");
    expect(findings()).toHaveLength(25);
  });

  it("says why each one matters, and what to do on a press and not ten times over", async () => {
    await open(large());
    await drawn.press("Show all 25");
    for (const i of [0, 7, 24]) expect(main().textContent).toContain(`Reason ${i}.`);
    expect(main().textContent).not.toContain("Remove it, or use it.");
    await drawn.press("What to do: Finding number 3");
    expect(main().textContent!.split("Remove it, or use it.")).toHaveLength(2);
  });

  it("claims nothing the records don't have", async () => {
    await open(large());
    expect(main().textContent).not.toMatch(/\bago\b|analyzed|part of/i);
  });

  it("offers Fix it and It's fine only when this server can do them", async () => {
    await open(large());
    expect(drawn.buttons().filter((b) => /^(Fix|It's fine)/.test(b))).toEqual([]);
    await drawn.close();
    await open({ ...fixture, can: ["mark-fine"] });
    expect(drawn.buttons().filter((b) => /^(Fix|It's fine)/.test(b))).toHaveLength(2);
  });

  it("says a finding is being fixed, with a way to its build, and keeps the keyboard in the list", async () => {
    await open({ ...fixture, can: ["fix-finding", "mark-fine"] });
    await drawn.press("Fix it: The logbook page does five jobs");
    const row = [...main().querySelectorAll(".nx-finding")].find((r) => r.textContent!.includes("five jobs"))!;
    expect(row.textContent).toContain("being fixed");
    expect(row.querySelector("a")!.getAttribute("href")).toMatch(/^\/building\//);
    expect(title()).toBe("1 thing worth fixing");
    expect(document.activeElement!.id).toBe("findings-title");
  });

  it("leaves what was marked as fine out of the count and off the map", async () => {
    await open({ ...fixture, can: ["mark-fine"] });
    await drawn.press("It's fine: Saving a walk and drawing it rely on each other");
    expect(title()).toBe("1 thing worth fixing");
    expect(findings().at(-1)).toContain("Saving a walk");
    expect(main().textContent).toContain("marked as fine");
    expect(named(stacks()[1]!)).toBe("Walks11 files");
  });

  it("stays to say why it was refused", async () => {
    await open({ ...fixture, can: ["mark-fine"] });
    drawn.server.replies["mark-fine"] = { ok: false, said: "The code is being read right now.", ways: [] };
    await drawn.press("It's fine: The logbook page does five jobs");
    expect(main().querySelector('[role="alert"]')!.textContent).toBe("The code is being read right now.");
  });
});

describe("the map of the code", () => {
  it("has every one of 40 groups by name, with the ones that need work marked in words too", async () => {
    await open(large());
    expect(stacks()).toHaveLength(40);
    expect(stacks().map((s) => s.querySelector("b")!.textContent)).toEqual(times(40, (i) => `Group number ${i}`));
    expect(named(stacks()[3]!)).toBe("Group number 34 files, 2 things worth fixing, 1 serious");
    expect(named(stacks()[30]!)).toBe("Group number 3031 files");
    expect(main().querySelector(".nx-code .nx-legend")!.textContent).toBe("Something seriousSomething worth a lookNothing listed");
  });

  it("colors only the top of a stack by what was found in it", async () => {
    await open(large());
    const slabs = (n: number) => [...stacks()[n]!.querySelectorAll(".iso:not(.hue-ground)")];
    const colors = (n: number) => slabs(n).map((slab) => /hue-(\w+)/.exec(slab.getAttribute("class")!)![1]);
    expect(new Set(colors(3).slice(0, -1))).toEqual(new Set(["works"]));
    expect(colors(3).at(-1)).toBe("bad");
    expect(new Set(colors(30))).toEqual(new Set(["works"]));
  });

  /*
   * jsdom lays nothing out. What keeps two names apart is that each is text of its own cell in a grid, in the page's
   * flow, and can wrap anywhere, so it can be no wider than its cell at any width.
   */
  it("keeps every name inside its own cell, so no two can overlap", async () => {
    await open(large());
    for (const stack of stacks()) {
      expect(stack.closest("li")!.querySelectorAll("b")).toHaveLength(1);
      expect(stack.querySelector("svg b, svg .name")).toBeNull();
    }
    const css = readFileSync(join(import.meta.dirname, "../src/ui/css/care.css"), "utf-8");
    const rule = (selector: string) => css.split(`\n${selector} {`)[1]!.split("}")[0]!;
    expect(rule(".nx-code ul")).toMatch(/display: grid; grid-template-columns: repeat\(auto-fill, minmax\([\d.]+rem, 1fr\)\)/);
    expect(rule(".nx-code li")).toContain("min-width: 0");
    expect(rule(".nx-code .stack b")).toMatch(/display: block;.*overflow-wrap: anywhere/);
    expect(css.match(/\.nx-code[^{]*\{[^}]*(?:position: absolute|nowrap|margin[^:]*: -)/g)).toBeNull();
  });

  it("shows what a group relies on and what was found in it when it is picked", async () => {
    await open();
    await drawn.press("Walks11 files, 1 thing worth fixing, 1 serious");
    const list = main().querySelector(".nx-findings")!;
    expect(document.activeElement!.textContent).toBe("Walks");
    expect(list.textContent).toContain("Relies onNothing on this map");
    expect(list.textContent).toContain("Relied on byPages");
    expect(findings()).toEqual(["Saving a walk and drawing it rely on each other serious"]);
    await drawn.press("Show all the code");
    expect(findings()).toHaveLength(2);
  });

  it("opens at a group from its address, and picks one from a finding", async () => {
    await open(fixture, "/health?code=walks-code");
    expect(stacks().map((s) => s.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
    await drawn.press("Pages");
    expect(stacks().map((s) => s.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
  });

  it("says how many groups aren't on it", async () => {
    await open({ ...large(), more: { code: 3 } });
    expect(main().textContent).toContain("3 more groups aren't shown.");
  });
});

describe("the release checklist", () => {
  it("shows what is missing, folds away what is in place, and never says the project is ready", async () => {
    await open();
    expect(release()!.textContent).toContain("1 of 2 things to have before a release is in place.");
    expect(release()!.textContent).toContain("A way to take a release back");
    expect(release()!.textContent).not.toContain("Automatic tests");
    await drawn.press("Show what is in place");
    expect(release()!.textContent).toContain("Automatic tests");
    expect(release()!.textContent).not.toMatch(/(?:is|are) ready/);
  });

  it("says in its own place that it is not known, and the code stays", async () => {
    const said = "What this project has in place for a release is not known.";
    await open(large());
    expect(release()!.textContent).toContain(said);
    expect(main().textContent!.split(said)).toHaveLength(2);
    expect(drawn.page.querySelector(".nx-side")!.textContent).not.toContain("can't be read");
  });
});

describe("project health without its records", () => {
  it("says the code could not be read, and nothing that sounds like good news", async () => {
    const said = "What is known about the code could not be read.";
    await open(withCode([], [], { gaps: [{ about: "code", said }] }));
    expect(title()).toBe("Project health");
    expect(main().textContent!.split(said)).toHaveLength(2);
    expect(main().textContent).not.toMatch(/nothing/i);
    expect(release()).toBeUndefined();
  });

  it("does without a why, a fix, a kind of group and a line about it", async () => {
    await open(withCode(
      [group(0, { tier: undefined }), finding(0, { why: undefined, fix: undefined })], [{ kind: "found-in", from: "f0", to: "g0" }],
    ), "/health?code=g0");
    expect(findings()).toEqual(["Finding number 0"]);
    expect(main().textContent).not.toMatch(/undefined|What to do/);
  });

  it("says that nothing needs fixing only when nothing was left out", async () => {
    await open(withCode([group(0)]));
    expect(title()).toBe("Nothing needs fixing right now");
    await drawn.close();
    await open(withCode([group(0)], [], { more: { finding: 2 } }));
    expect(title()).toBe("Project health");
    expect(main().textContent).not.toContain("Nothing worth fixing was found");
  });
});

it("gives everything on Project health a name a screen reader can say", async () => {
  await open(changed("walk-loop", {}, { ...fixture, can: ["fix-finding", "mark-fine"] }));
  const { violations } = await axe.run(drawn.page, { rules: { "color-contrast": { enabled: false } } });
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`)).toEqual([]);
});
