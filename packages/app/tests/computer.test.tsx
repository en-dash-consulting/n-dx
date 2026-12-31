// @vitest-environment jsdom
import "./browser.js";
import axe from "axe-core";
import { afterEach, describe, expect, it } from "vitest";
import type { AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { changed, draw, type Drawn } from "./draw.js";

let drawn: Drawn;
afterEach(() => drawn?.close());
const open = async (state: AppState = fixture, path = "/computer") => (drawn = await draw(state, path));
const main = () => drawn.page.querySelector("main")!;
const panel = (name: string) => [...main().querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === name)!;
const tiles = () => [...main().querySelectorAll(".nx-tiles > div")]
  .map((t) => ["dd", "dt"].map((part) => t.querySelector(part)!.textContent).join(" "));
const without = (gaps: AppState["gaps"] = []): AppState => ({
  ...fixture, gaps, nodes: fixture.nodes.filter((n) => !["running", "leftover"].includes(n.kind)),
  edges: fixture.edges.filter((e) => e.kind !== "started-by"),
});

describe("what is running", () => {
  it("is listed under what started it, with its memory, port and when it began", async () => {
    await open();
    const [server] = [...panel("Running now").querySelectorAll(".nx-programs > li")];
    expect(server!.querySelector("b")!.textContent).toBe("This app's server");
    expect(server!.querySelector("div")!.textContent).toMatch(/Keeps this project open0\.2 GB · port 4310 · since .+ at \d+:02/);
    expect(server!.querySelector("ul")!.textContent).toBe("The build2 programs · 0.7 GB");
    expect(tiles()).toEqual(["3 programs", "0.9 GB memory in use", "1 port in use", "8 copies of this project"]);
  });

  it("has no total for memory when one program's is not known, and gives the others on their own rows", async () => {
    await open(changed("builder", { memory: undefined }));
    expect(tiles().join()).not.toContain("GB");
    expect(panel("Running now").textContent).toContain("0.2 GB");
  });

  it("lists one that nothing here started beside the others", async () => {
    await open({ ...fixture, edges: fixture.edges.filter((e) => e.kind !== "started-by") });
    expect(main().querySelectorAll(".nx-programs")).toHaveLength(1);
    expect(main().querySelectorAll(".nx-programs > li")).toHaveLength(2);
  });

  it("says what is worth a look and what was left behind", async () => {
    await open(changed("server", { state: "worth a look" }, changed("builder", { state: "left behind" })));
    const said = "2 programs were left behind by something that has ended. 1 thing is worth a look.";
    expect(main().querySelector(".nx-sub")!.textContent).toContain(said);
  });
});

describe("the copies on disk", () => {
  it("each have their own words, and their names on a press", async () => {
    await open();
    const copies = panel("Copies of this project");
    expect(copies.textContent).toContain("This could be the only place that work is.");
    expect(copies.textContent).not.toContain("feat/photos");
    await drawn.press("Show the names: 7 copies of trailnotes with every change saved");
    expect([...copies.querySelectorAll("ul ul li")].map((l) => l.textContent)).toEqual([
      "feat/photos", "feat/miles", "fix/dates", "fix/map", "try/gpx", "and 2 more",
    ]);
  });

  it("are never said or shown to be safe to delete, whatever the record calls them", async () => {
    for (const tier of ["safe", "your call", "left alone"]) {
      await open(changed("saved-copies", { tier }));
      const copies = panel("Copies of this project");
      expect(copies.textContent).not.toMatch(/\bsafe|delet|remov|clean|your call|left alone|worktree/i);
      expect(copies.querySelectorAll(".nx-dot, .nx-chip, .go")).toHaveLength(0);
      await drawn.close();
      // Find opens Graview's own page of a record.
      await open(changed("saved-copies", { tier }), "/leftovers/saved-copies");
      expect(main().textContent).not.toMatch(/\bsafe\b|your call|left alone/i);
      await drawn.close();
    }
    await open();
  });
});

it("has no control that stops a program or deletes anything, with every act this server could offer", async () => {
  await open({
    ...fixture,
    can: [
      "read", "save", "agree", "sort-into", "build-sooner", "build-now", "stop-build", "carry-on", "tick", "keep", "put-back", "bring-back",
      "ask-tweak", "try-it", "stop-trying", "fix-finding", "mark-fine", "limit-week", "correct-project", "correct-part", "add-part",
    ],
  });
  expect(drawn.buttons().filter((b) => !/^Show the names: /.test(b))).toEqual([]);
  expect(main().querySelectorAll("input, select, form")).toHaveLength(0);
  expect([...main().querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Home"]);
});

describe("this computer without its records", () => {
  it("says what could not be read in the place it is about, and counts nothing", async () => {
    const programs = "What n-dx is running on this computer could not all be read.";
    const copies = "The copies of this project on this computer could not be looked for.";
    const ais = "The AIs on this computer could not be looked for.";
    await open(without([programs, copies, ais].map((said) => ({ about: "computer", said }))));
    expect(panel("Running now").querySelector('[role="note"]')!.textContent).toBe(programs);
    expect(panel("Copies of this project").querySelector('[role="note"]')!.textContent).toBe(copies);
    expect(main().textContent).not.toContain(ais);
    expect(tiles()).toEqual([]);
    expect(main().textContent).not.toMatch(/Nothing that|No other copy/);
  });

  it("keeps what is known when only the copies could not be looked for", async () => {
    await open({ ...fixture, gaps: [{ about: "computer", said: "The copies of this project on this computer could not be looked for." }] });
    expect(panel("Running now").querySelector('[role="note"]')).toBeNull();
    expect(panel("Running now").textContent).toContain("The build");
  });

  it("says that nothing runs and no copy was found when that was read", async () => {
    await open(without());
    expect(main().textContent).toContain("Nothing that n-dx started is running.");
    expect(main().textContent).toContain("No other copy was found.");
  });
});

it("gives everything on This computer a name a screen reader can say", async () => {
  await open();
  const { violations } = await axe.run(drawn.page, { rules: { "color-contrast": { enabled: false } } });
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`)).toEqual([]);
});
