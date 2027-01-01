// @vitest-environment jsdom
import "./browser.js";
import axe from "axe-core";
import { afterEach, describe, expect, it } from "vitest";
import type { AppState } from "../src/contract.js";
import { STAGE } from "../src/domain/schema.js";
import { fixture } from "../src/source/fixture.js";
import { buildOf, GOING, TROUBLED, withAi, type MadeReview } from "./builds.js";
import { changed, draw, named, type Drawn } from "./draw.js";

let drawn: Drawn | undefined;
afterEach(async () => {
  await drawn?.close();
  drawn = undefined;
});
const open = async (state: AppState = fixture, path = "/building/tides", remembered = {}) => {
  await drawn?.close();
  return (drawn = await draw(state, path, remembered));
};
const main = () => drawn!.page.querySelector("main")!;
const text = () => main().textContent!;
const title = () => main().querySelector("h1")!.textContent!;
const stages = () => [...main().querySelectorAll("[data-stage]")].map((x) => x.getAttribute("data-stage"));
const stage = (name: string) => main().querySelector(`[data-stage="${name}"]`)!;
const all = (within: string) => [...main().querySelectorAll(within)].map((x) => x.textContent);
const times = (words: string) => text().split(words).length - 1;

describe("the stages of a step", () => {
  const NAMES = ["Looking", "Building", "Reviewing", "Fixing", "Checking the fix", "Second opinion", "Testing", "Saving"];
  it.each(STAGE.map((one, i) => [one, NAMES[i]!] as const))("draws %s by its name when it is the only one recorded", async (one, name) => {
    await open(buildOf({ request: { stage: "ready" }, steps: [{ state: "done", stage: one, stages: [one] }] }));
    expect(stages()).toEqual([one]);
    expect(stage(one).querySelector("b")!.textContent).toBe(name);
  });

  it("are the recorded ones in order, with no place for one that was not", async () => {
    const step = { state: "done", stage: "saving", stages: ["looking", "building", "saving"] };
    await open(buildOf({ request: { stage: "trying" }, steps: [step] }));
    expect(stages()).toEqual(["looking", "building", "saving"]);
    expect(all("[data-stage] small")).toEqual(["done", "done", "done"]);
    expect(text()).not.toMatch(/review|tested|testing/i);
  });

  it("have the one a build just got to, before that is recorded, and only that one is going on", async () => {
    await open(buildOf({ steps: [{ state: "working", stage: "testing", stages: ["looking", "building"] }], runs: [{ state: "working" }] }));
    expect(stages()).toEqual(["looking", "building", "testing"]);
    expect(all("[data-stage] small")).toEqual(["done", "done", "now"]);
    expect(main().querySelectorAll("[aria-current=step]")).toHaveLength(1);
  });

  it("are not made up for a step that is still to come", async () => {
    await open(fixture, "/building/photos");
    expect(main().querySelector("[data-step]")!.getAttribute("data-step")).toBe("photos-2");
    expect(stages()).toEqual(["looking", "building", "reviewing"]);
    expect(all(".nx-plan li small")).toEqual(["done", "reviewing", "to come"].map((x, i) => (i ? x : "saved")));
    expect([...main().querySelectorAll(".nx-plan button")]).toHaveLength(2);
    await drawn!.press(named(main().querySelector(".nx-plan button")!));
    expect(stages()).toEqual(["looking", "building", "reviewing", "testing", "saving"]);
    expect(text()).toContain("It took about 4 minutes.");
    await drawn!.press("Back to where the build is");
    expect(stages()).toEqual(["looking", "building", "reviewing"]);
  });
});

describe("the reviewers of a step", () => {
  const step = (reviews: MadeReview[], fields = {}) => buildOf({
    request: { stage: "trying" },
    steps: [{ state: "done", stage: "saving", stages: ["building", "reviewing", "saving"], reviews, ...fields }],
  });

  it("are as many as were recorded, each with what it raised and what became of it", async () => {
    await open(step([
      { label: "Reviewer 1", problems: [{ state: "fixed" }, { state: "later" }] },
      { label: "Reviewer 2" },
      { label: "Reviewer 3", state: "failed" },
      { label: "Check of the fix", reads: "the fix" },
      { label: "Second opinion", reads: "everything" },
    ]));
    expect(all("[data-review] b")).toEqual(["Reviewer 1", "Reviewer 2", "Reviewer 3", "Check of the fix", "Second opinion"]);
    expect(all("[data-review] small")).toEqual([
      "raised 2 problems: 1 fixed and 1 left for later", "raised nothing", "never answered", "raised nothing",
      "finished reading everything",
    ]);
    expect(all("h3")).toEqual(["Quick review", "What they raised", "Second opinion"]);
  });

  it("are not there, and leave no empty place, when nobody reviewed it", async () => {
    await open(step([], { stages: ["building", "saving"] }));
    expect(main().querySelectorAll("[data-review], .nx-readers, .nx-problems, [data-moment=review]")).toHaveLength(0);
    expect(text()).not.toMatch(/review/i);
  });

  it("are counted while they read", async () => {
    const reviews = [1, 2, 3].map((n) => ({ label: `Reviewer ${n}`, state: "reading" }));
    await open(buildOf({ steps: [{ state: "working", stage: "reviewing", reviews }], runs: [{ state: "working" }] }));
    expect(main().querySelector("h2")!.textContent).toBe("Reviewing. Three fresh reviewers read the change.");
    expect(all("[data-review] small")).toEqual(Array(3).fill("reading the change"));
  });

  it.each([
    ["open", "not settled yet"], ["fixing", "being fixed"], ["fixed", "fixed"], ["later", "left for later"],
    ["not a problem", "not worth fixing"],
  ])("say what became of a problem that is %s", async (state, said) => {
    const reviews = [{ label: "Reviewer 1", problems: [{ label: "It rings twice", state, where: "bell.ts", why: "It was the clock" }] }];
    await open(buildOf({ steps: [{ state: "working", stage: "fixing", reviews }], runs: [{ state: "working" }] }));
    const problem = main().querySelector("[data-problem]")!;
    expect(problem.querySelector(".nx-chip")!.textContent).toBe(said);
    expect(problem.querySelector("b")!.textContent).toBe("It rings twice");
    expect(problem.querySelector("small")!.textContent).toBe("Reviewer 1 · bell.ts");
    expect(problem.querySelector("details")!.open).toBe(false);
    expect(problem.querySelector("details p")!.textContent).toBe("It was the clock.");
  });

  it("have nothing to press on a problem nobody gave a reason for", async () => {
    await open(step([{ label: "Reviewer 1", problems: [{ label: "It rings twice" }] }]));
    expect(main().querySelector("[data-problem]")!.querySelectorAll("details, summary, button, p")).toHaveLength(0);
    expect(main().querySelector("[data-problem] small")!.textContent).toBe("Reviewer 1");
  });

  it("show the first three problems, and all of them on a press", async () => {
    await open(step([{ label: "Reviewer 1", problems: Array.from({ length: 32 }, () => ({})) }]));
    expect(main().querySelectorAll("[data-problem]")).toHaveLength(3);
    await drawn!.press("Show all 32");
    expect(main().querySelectorAll("[data-problem]")).toHaveLength(32);
  });

  it("say when a fix was undone, and when nobody checked one", async () => {
    const fixed = { label: "Reviewer 1", problems: [{ state: "fixed" }] };
    await open(step([fixed]));
    expect(text()).toContain("Kept, but nobody checked the fix.");
    await open(step([fixed, { label: "Check of the fix", reads: "the fix", state: "failed" }]));
    expect(text()).toContain("Kept, but nobody checked the fix.");
    await open(step([fixed, { label: "Check of the fix", reads: "the fix" }]));
    expect(text()).not.toContain("nobody checked");
    await open(step([{ label: "Reviewer 1", problems: [{}] }], { undone: "The tests did not pass with the fix in" }));
    expect(text()).toContain("The fix was undone. The change itself is as it was. The tests did not pass with the fix in.");
  });
});

describe("a build that isn't going on", () => {
  it.each([
    ["failed", "Tide times: the build failed", "Some tests do not pass with this change. They fail in files the build changed."],
    ["stuck", "Tide times: the build is stuck", "It has gone wrong 3 times in a row"],
    ["quiet", "Tide times: no word from the build", "The build has gone quiet. It is still running, but"],
    ["elsewhere", "Tide times", "This build was started on another computer. n-dx can't tell from here"],
    ["paused", "Tide times: the build is paused", "Claude was signed out."],
    ["queued", "Tide times: the build is waiting for its turn", "It hasn't started yet. It starts when its turn comes."],
  ])("says it is %s in the title when that is a trouble, and why once", async (which, said, why) => {
    await open(TROUBLED[which]);
    expect(title()).toBe(said);
    expect(main().querySelector(".nx-sub")!.textContent).toContain(why);
    expect(times(why)).toBe(1);
  });

  it.each(["failed", "stuck", "quiet", "elsewhere", "paused", "queued"])("draws nothing of a %s one as going on now", async (which) => {
    await open(TROUBLED[which]);
    expect(main().querySelectorAll("[aria-current=step], .nx-clock, .nx-plan .working, .nx-stages .now")).toHaveLength(0);
    expect(text()).not.toMatch(/so far|going on now|building now/i);
  });

  it("opens the step that stopped, and says where", async () => {
    await open(TROUBLED["failed"]);
    expect(main().querySelector("h2")!.textContent).toBe("Stopped while testing");
    expect(all("[data-stage] small")).toEqual(["done", "done", "stopped here"]);
    expect(all("[data-run] .nx-chip")).toEqual(["failed"]);
  });

  it("offers only what the server can do", async () => {
    const offered = async (which: string, can: AppState["can"]) => {
      await open({ ...TROUBLED[which]!, can });
      return drawn!.buttons("main .nx-head");
    };
    const every: AppState["can"] = ["build-now", "stop-build", "carry-on"];
    expect(await offered("failed", every)).toEqual(["Build it again"]);
    expect(await offered("quiet", every)).toEqual(["Stop it"]);
    expect(await offered("paused", every)).toEqual(["Carry on", "Stop it"]);
    for (const which of Object.keys(TROUBLED)) expect(await offered(which, [])).toEqual([]);
  });

  it("says what will let it go on when there is no button for it", async () => {
    await open({ ...TROUBLED["failed"]!, can: [] });
    expect(text()).toContain("It goes on with a new build.");
    expect(drawn!.buttons()).toContain("Open the dashboard");
    await open({ ...TROUBLED["paused"]!, can: [] });
    expect(text()).toContain("It can go on once Claude is signed in again.");
    await open({ ...withAi({ state: "at its limit", until: "14:00" }, TROUBLED["paused"]!), can: [] });
    expect(text()).toContain("It can go on once Claude can be used again, at 14:00.");
    await open({ ...TROUBLED["quiet"]!, can: [] });
    expect(text()).toContain("This page shows it as soon as the build reports something.");
  });

  it("is not said to be going on elsewhere in the window either", async () => {
    await open(TROUBLED["quiet"], "/");
    expect(drawn!.page.querySelector(".nx-side")!.textContent).toContain("No word from it");
    expect(drawn!.page.textContent).not.toContain("1 building");
    expect(main().querySelector(".nx-build")!.textContent).not.toContain("Changed 3 files");
  });

  it("is nothing for the person to settle when another computer builds it", async () => {
    // Its own AI being signed out here says nothing about a build there.
    const there = withAi({ state: "signed out" }, { ...TROUBLED["elsewhere"]!, can: ["build-now", "stop-build", "carry-on"] });
    await open(there, "/");
    const card = main().querySelector(".nx-build")!, side = drawn!.page.querySelector(".nx-side")!.textContent!;
    expect(card.textContent).toContain("This build was started on another computer.");
    expect(card.matches(".paused, :has(.stop)")).toBe(false);
    expect(side).toContain("On another computer");
    expect(side).not.toContain("This build was started");
    await open(there);
    expect(drawn!.buttons("main .nx-head")).toEqual([]);
    expect(main().querySelectorAll(".nx-strip, .stop, .nx-stages .here")).toHaveLength(0);
    expect(main().querySelector(".nx-head .nx-chip")!.textContent).toBe("on another computer");
    await open(there, "/requests/tides");
    expect(main().querySelectorAll(".nx-strip")).toHaveLength(0);
    expect(drawn!.buttons("main .nx-head")).toEqual(["See its build"]);
    await open(there, "/building");
    expect(main().querySelector(".nx-sub")!.textContent).toBe("1 on another computer.");
  });

  it("stays to say why it could not be started again", async () => {
    await open(TROUBLED["failed"]);
    drawn!.server.replies["build-now"] = { ok: false, said: "Someone started this already.", ways: [] };
    drawn!.server.change(GOING);
    await drawn!.press("Build it again");
    expect(main().querySelector("[role=alert]")!.textContent).toBe("Someone started this already.");
  });
});

describe("a build that is going on", () => {
  it("has its request's name for a title, and counts minutes from when it began", async () => {
    await open(GOING);
    expect(title()).toBe("Tide times");
    expect(main().querySelector(".nx-clock")!.textContent).toBe("9 minutes so far");
    expect(text()).toContain("Changed 3 files.");
    expect(all("[data-run] .nx-chip")).toEqual(["going on now"]);
  });

  it("says that nobody has to stay, and only while it goes on", async () => {
    await open(GOING);
    expect(times("You don't need to stay.")).toBe(1);
    for (const which of Object.keys(TROUBLED)) {
      await open(TROUBLED[which]);
      expect(times("You don't need to stay.")).toBe(0);
    }
  });

  it.each([[5, "5"], [6, "3"], [7, "4"], [8, "4"]])("shares its row between %s stages, %s in each", async (n, across) => {
    await open(buildOf({ request: { stage: "ready" }, steps: [{ state: "done", stage: "saving", stages: STAGE.slice(0, n) }] }));
    expect(main().querySelector<HTMLElement>(".nx-stages")!.style.getPropertyValue("--across")).toBe(across);
  });

  it("keeps its log one press away, with each time once", async () => {
    await open(GOING);
    expect(main().querySelector(".nx-log")).toBeNull();
    await drawn!.press(named(main().querySelector(".nx-disclosure button")!));
    expect(main().querySelector(".nx-log")!.textContent).toBe("09:33:10building: Changed 3 files");
  });

  it("says why there is no log only when it has a stage and logs could not be read", async () => {
    const gaps: AppState["gaps"] = [{ about: "logs", said: "Some logs could not be read." }];
    const step = { state: "working", stage: "building" };
    await open(buildOf({ steps: [step], state: { gaps } }));
    expect(times("Some logs could not be read.")).toBe(1);
    await open(buildOf({ steps: [{ ...step, log: ["building: Changed one file"] }], state: { gaps } }));
    expect(times("Some logs could not be read.")).toBe(0);
    await open(buildOf({ steps: [{ state: "working" }], state: { gaps } }));
    expect(times("Some logs could not be read.")).toBe(0);
  });
});

describe("the builds of one request", () => {
  const saves = [{ label: "Ring the bell", ref: "abc12345" }];
  const state = buildOf({
    request: { stage: "kept", said: "tell me the tides", where: "pushed" },
    steps: [
      { state: "done", stage: "saving", stages: ["building", "testing", "saving"],
        reviews: [{ label: "Reviewer 1", problems: [{ state: "fixed" }] }] },
      { state: "done", stage: "saving", stages: ["building", "saving"] },
    ],
    runs: [
      { startedAt: "2026-06-15T09:00:00Z", seconds: 50, failed: true }, { startedAt: "2026-06-16T09:00:00Z", seconds: 720, saves },
      { startedAt: "2026-06-14T09:00:00Z", seconds: 60 },
    ],
  });

  it("are listed newest first, with how long each took and how it ended", async () => {
    await open(state);
    expect([...main().querySelectorAll("[data-run]")].map((x) => x.getAttribute("data-run"))).toEqual(["run-1", "run-0", "run-2"]);
    expect(all("[data-run] > .nx-dim")).toEqual(["about 12 minutes", "50 seconds", "60 seconds"]);
    expect(all("[data-run] .nx-chip")).toEqual(["saved", "failed", "ended"]);
    expect(all("[data-run] summary")).toEqual(["Saved abc12345"]);
    expect(main().querySelector<HTMLDetailsElement>("[data-run] details")!.open).toBe(false);
  });

  it("are told as a story of what is recorded", async () => {
    await open(state);
    expect(all("[data-moment] p")).toEqual([
      "It was asked for. “tell me the tides”",
      "It was built in 2 steps. “Piece number 1” and “Piece number 2”. It took about 14 minutes, over 3 builds.",
      "Reviewers raised 1 problem. 1 fixed.",
      "It was tested. In 1 of its 2 steps.",
      "It is saved as one change. It is on your project's shared copy.",
    ]);
  });

  it.each([
    ["Claude built it in one step", [{ by: "claude" }, { by: "claude" }]],
    ["It was built in one step", [{ by: "claude" }, { by: "codex" }]],
    ["It was built in one step", [{ by: "claude" }, {}]],
    ["It was built in one step", [{}, { by: "claude" }]],
  ])("say %j by what every one of them recorded: %j", async (said, by) => {
    // The first one here is the newest.
    const runs = by.map((run, i) => ({ ...run, startedAt: `2026-06-1${6 - i}T09:00:00Z` }));
    await open(buildOf({ request: { stage: "kept" }, steps: [{ state: "done" }], runs }));
    expect(all("[data-moment] p")).toEqual([`${said}. “Piece number 1”.`]);
  });

  it("leave out of the story what nobody recorded", async () => {
    await open(buildOf({ request: { stage: "kept" }, steps: [{ state: "done" }], runs: [{}] }));
    expect(all("[data-moment] p")).toEqual(["It was built in one step. “Piece number 1”."]);
  });
});

describe("the page of builds", () => {
  it("lists what is being built, what went wrong and what waits to be tried", async () => {
    await open(changed("export", { trouble: "The build stopped" }), "/building");
    expect([...main().querySelectorAll(".nx-builds h3 a, .nx-rows a")].map((a) => a.getAttribute("href"))).toEqual([
      "/building/photos", "/building/export", "/result/distance",
    ]);
    expect(main().querySelector(".nx-sub")!.textContent).toBe("1 building.");
    expect(all(".nx-rows li > [aria-hidden]")).toEqual(["Look at it", "Try it"]);
    const { violations } = await axe.run(main(), { rules: { "color-contrast": { enabled: false } } });
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  it("has one line with a way to stop an app that runs, also when the plan can't be read", async () => {
    const line = () => [...main().querySelectorAll(".nx-strip")].find((s) => s.textContent!.includes("Your app"));
    await open(fixture, "/building");
    expect(line()).toBeUndefined();
    drawn!.server.app({ state: "starting" });
    await drawn!.look();
    expect(line()!.textContent).toBe("Your app is starting.Stop your app");
    drawn!.server.change({
      nodes: fixture.nodes.filter((n) => n.kind === "project"), edges: [], gaps: [{ about: "plan", said: "The plan could not be read." }],
    });
    drawn!.server.app({ state: "running" });
    await drawn!.look();
    expect(line()!.textContent).toBe("Your app is running.Stop your app");
    await drawn!.press("Stop your app");
    expect(drawn!.server.asked.some((a) => a.path.endsWith("/act/stop-trying"))).toBe(true);
    expect(line()).toBeUndefined();
  });

  it("says nothing is being built only when that could be read", async () => {
    await open(buildOf({ request: { stage: "ready" } }), "/building");
    expect(text()).toContain("Nothing is being built right now.");
    const gaps: AppState["gaps"] = [{ about: "runs", said: "The builds could not be read." }];
    await open(buildOf({ request: { stage: "ready" }, state: { gaps } }), "/building");
    expect(text()).not.toContain("Nothing is being built");
    expect(text()).toContain("The builds could not be read.");
  });

  it("says when a build isn't there", async () => {
    await open(fixture, "/building/gone");
    expect(title()).toBe("This build isn't here");
  });
});

it.each([...Object.keys(TROUBLED), "going"])("is readable by a screen reader and in plain words: %s", async (which) => {
  await open(TROUBLED[which] ?? GOING);
  const { violations } = await axe.run(main(), { rules: { "color-contrast": { enabled: false } } });
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`)).toEqual([]);
  const names = ["aria-label", "title"].flatMap((x) => [...main().querySelectorAll(`[${x}]`)].map((e) => e.getAttribute(x)));
  expect(`${text()} ${names.join(" ")}`).not.toMatch(/\brex\b|hench|sourcevision|worktree|\bPRD\b|\bepic\b|\bzone\b|—/i);
});
