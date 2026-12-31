// @vitest-environment jsdom
import "./browser.js";
import axe from "axe-core";
import { afterEach, describe, expect, it } from "vitest";
import type { AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { changed, draw, type Drawn } from "./draw.js";

const PATHS = [
  "/", "/ask", "/ask?said=Something", "/ask?said=Let+me+put+a+drawing+on+a+walk", "/ask?said=Can+I+print+a+walk%3F",
  "/ask/sharing", "/trust", "/building", "/building/photos", "/result/distance", "/result/weather", "/about", "/about/logbook",
  "/about/changes", "/pending", "/health", "/usage", "/computer", "/requests/search",
];

let drawn: Drawn | undefined;
afterEach(async () => {
  await drawn?.close();
  drawn = undefined;
});
const open = async (state: AppState = fixture, path = "/", remembered = {}) => (drawn = await draw(state, path, remembered));
const without = (kind: string, change: Partial<AppState> = {}): AppState => ({
  ...fixture, nodes: fixture.nodes.filter((n) => n.kind !== kind),
  edges: fixture.edges.filter((e) => [e.from, e.to].every((id) => fixture.nodes.find((n) => n.id === id)?.kind !== kind)), ...change,
});

describe("the window", () => {
  it.each(["dark", "light"] as const)("draws the top bar, the sidebar and home from the records, %s", async (scheme) => {
    const { page } = await open(fixture, "/", { scheme });
    expect(page.querySelector(".nx-title")!.textContent).toContain("trailnotes");
    expect(page.querySelector(".nx-side")!.textContent).toContain("Photos on a walk");
    const main = page.querySelector("main")!.textContent!;
    for (const said of ["What do you want to build or change?", "Search the logbook", "Photos on a walk", "Weather on the day"]) {
      expect(main).toContain(said);
    }
  });

  it.each(PATHS)("has one main and one heading at the top of %s", async (path) => {
    const { page } = await open(fixture, path);
    expect(page.querySelectorAll("main")).toHaveLength(1);
    expect(page.querySelectorAll("h1")).toHaveLength(1);
  });

  it("gives everything a name a screen reader can say", async () => {
    const { page } = await open();
    const { violations } = await axe.run(page, { rules: { "color-contrast": { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`)).toEqual([]);
  });

  it("names every page of the sidebar when it is only a rail", async () => {
    const { page } = await open(fixture, "/", { rail: true });
    const names = [...page.querySelectorAll(".nx-side nav a")].map((a) => a.getAttribute("aria-label"));
    expect(names).toEqual(["Home", "About trailnotes", "Pending work", "Project health"]);
  });

  it("changes between dark and light from the status bar", async () => {
    const { buttons, press } = await open();
    await press("Use the light look");
    expect(buttons(".nx-status")).toEqual(["Use the dark look"]);
  });
});

describe("what a page may not say or offer", () => {
  it("draws no button for something this server can't do", async () => {
    const some = await open();
    expect(some.buttons()).toContain("Build it: Search the logbook");
    await some.close();
    const none = await open({ ...fixture, can: [] });
    expect(none.buttons().filter((b) => b.startsWith("Build ") || b === "Ask")).toEqual([]);
    expect(none.page.querySelector("h1")!.textContent).toBe("trailnotes");
  });

  it("says nothing about the plan when nobody recorded how much of it is used", async () => {
    const { page, press } = await open(changed("claude", { used: undefined }), "/", { shown: ["needs", "usage", "building"] });
    expect(page.querySelector(".nx-side")!.textContent).not.toContain("Usage this week");
    await press("Add a section");
    expect(page.querySelector(".nx-picker")!.textContent).not.toContain("Usage this week");
    expect(page.querySelector(".nx-status")!.textContent).not.toContain("plan");
  });

  it("says what could not be read, and calls none of it good news", async () => {
    const said = "The builds could not be read.";
    const { page } = await open(without("request", { gaps: [{ about: "runs", said }, { about: "plan", said: "No plan." }] }));
    const main = page.querySelector("main")!.textContent!;
    expect(main).toContain(said);
    expect(main).not.toContain("Nothing is being built");
    expect(main).not.toContain("Nothing is waiting");
  });

  it("uses none of n-dx's own words for its parts, and no em dash", async () => {
    for (const path of PATHS) {
      const { page, close } = await open(fixture, path);
      const named = [...page.querySelectorAll("[aria-label], [title]")];
      const names = named.map((e) => `${e.getAttribute("aria-label")} ${e.getAttribute("title")}`);
      const said = `${page.textContent} ${names.join(" ")}`;
      expect(said, path).not.toMatch(/—|\b(zone|epic|change record|PRD|worktree|hench|rex|sourcevision)s?\b/i);
      await close();
    }
    drawn = undefined;
  });
});

describe("building from home", () => {
  it("moves the request into the Building column", async () => {
    const { page, press } = await open();
    await press("Build it: Search the logbook");
    expect(page.querySelector('section[aria-label="Building"]')!.textContent).toContain("Search the logbook");
    expect(page.querySelector('section[aria-label="Ideas"]')!.textContent).not.toContain("Search the logbook");
  });
});

describe("the usage section", () => {
  it("says the share, how old it is and nothing about a share or a limit for the project", async () => {
    const { page } = await open(changed("claude", { usedAt: "2026-06-16T09:00:00Z" }), "/", { shown: ["needs", "usage"] });
    expect(page.querySelector(".nx-use")!.textContent).toBe("30% of this week's plan used, recorded yesterday");
    expect(page.querySelector(".nx-status")!.textContent).toContain("30% of this week's plan used, recorded yesterday");
  });

  it("moves up past a section that isn't showing", async () => {
    const { page, press } = await open(changed("claude", { used: undefined }), "/", { shown: ["needs", "usage", "building"] });
    await press("Move Building now up");
    expect([...page.querySelectorAll(".nx-sections h2")].map((h) => h.textContent)).toEqual(["Building now", "Needs you 3"]);
  });
});

describe("the page of a build that failed", () => {
  it("says it failed, and never that it finished", async () => {
    const { page } = await open(changed("photos-run", { state: "finished", took: "9s", seconds: 9, failed: true }), "/runs/photos-run");
    expect(page.querySelector("h1")!.textContent).toBe("Build that failed");
    expect(page.querySelector("main")!.textContent!.toLowerCase()).not.toContain("finished");
  });
});

describe("an idea whose build failed", () => {
  const TROUBLE = "The build stopped before it finished.";

  it("comes before the ones nobody tried yet, and says what went wrong in place of its finish line", async () => {
    const { page, buttons } = await open(changed("export", { trouble: TROUBLE, troubleWhy: "n-dx could not tell why." }));
    const [, card] = [...page.querySelectorAll('section[aria-label="Ideas"] article')];
    expect(card!.textContent).toContain("Print a year of walks");
    expect(card!.textContent).toContain(TROUBLE);
    expect(card!.textContent).toContain("build failed");
    expect(card!.textContent).not.toContain("One page lists every walk of a year");
    expect(buttons('section[aria-label="Ideas"]')).toEqual(["Build it: Print a year of walks", "Build it: Search the logbook"]);
  });
});
