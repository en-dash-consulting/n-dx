// @vitest-environment jsdom
import "./browser.js";
import { afterEach, describe, expect, it } from "vitest";
import type { AgreedLine, AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { buildOf, type MadeBuild } from "./builds.js";
import { changed, draw, type Drawn } from "./draw.js";

/* The page of a result: what it says, and what can be pressed on it. Taking things out is in undo.test.tsx. */

let drawn: Drawn;
afterEach(() => drawn.close());
const open = async (state: AppState, path = "/result/tides") => (drawn = await draw(state, path));
const main = () => drawn.page.querySelector("main")!;
const text = () => main().textContent!;
const heading = () => main().querySelector("h1")!.textContent;
const chips = () => [...main().querySelectorAll("header .nx-chip")].map((c) => c.textContent);
const panel = (title: string) => [...main().querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === title);
const sentTo = (name: string) => drawn.server.asked.filter((a) => a.path.endsWith(`/act/${name}`)).map((a) => a.body);

/** Opens the story of the build. It is no act. */
const STORY = "How it came togetherShow";
const test = (said: string): AgreedLine => ({ said, by: "test" });
const yours = (said: string, seen?: boolean): AgreedLine => ({ said, by: "you", ...(seen ? { seen } : {}) });
const LINES = [test("High tide is on the page"), yours("It reads well on a phone")];
const result = (request: Record<string, unknown> = {}, more: MadeBuild = {}) =>
  buildOf({ steps: [{ state: "done", label: "Show the tides" }], ...more, request: { stage: "trying", lines: LINES, ...request } });
const withApp = (tryIt: Record<string, unknown> | undefined, state = result()): AppState =>
  ({ ...state, nodes: state.nodes.map((n) => (n.kind === "project" ? { ...n, tryIt } : n)) });

describe("the header", () => {
  it("says all checks passed only when a test checked every line", async () => {
    await open(result({ lines: [test("One"), test("Two")] }));
    expect(heading()).toBe("Tide times is ready to try");
    expect(chips()).toContain("all checks passed");
    expect(main().querySelector('[role="checkbox"]')).toBeNull();
  });

  it.each<[string, AgreedLine[], string]>([
    ["one is the person's", LINES, "1 for you to check"],
    ["the person ticked it", [test("One"), yours("Two", true)], "you checked the rest"],
    ["one isn't so yet", [test("One"), { said: "Two", by: "not yet" }], "1 line isn't so yet"],
  ])("doesn't say it when %s", async (_, lines, said) => {
    await open(result({ lines }));
    expect(chips()).toContain(said);
    expect(text()).not.toContain("all checks passed");
  });

  it("doesn't say it with something wrong, or before anybody said who checks a line", async () => {
    await open(result({ lines: [test("One")], trouble: "Some tests do not pass." }));
    expect(text()).not.toContain("all checks passed");
    await drawn.close();
    await open(result({ lines: undefined, done: "One\nTwo" }));
    expect(chips()).toContain("2 for you to check");
    expect(text()).not.toContain("A test checks this");
  });
});

describe("a line that was agreed", () => {
  const boxes = () => [...main().querySelectorAll('[role="checkbox"]')];

  it("is the person's to tick and to untick, unless a test checks it", async () => {
    await open(result());
    expect(boxes().map((b) => b.textContent)).toEqual(["It reads well on a phone"]);
    await drawn.press("It reads well on a phone");
    expect(sentTo("tick")).toEqual([{ id: "tides", line: 1, seen: true }]);
    expect(boxes()[0]!.getAttribute("aria-checked")).toBe("true");
    expect(chips()).toContain("you checked the rest");
    await drawn.press("It reads well on a phone");
    expect(boxes()[0]!.getAttribute("aria-checked")).toBe("false");
  });

  it("says who checks it: under each line where a test checks some, and once above them where none does", async () => {
    await open(result());
    const list = () => panel("It's done when")!.textContent!;
    expect(list()).toContain("Tests check what they can. The rest is yours to look at in your own app.");
    expect(list()).toContain("Yours to check");
    await drawn.close();
    await open(result({ lines: [yours("One"), yours("Two", true)] }));
    expect(list()).toContain("No passing test is recorded for this, so it is yours to look at in your own app.");
    expect(list()).not.toContain("Yours to check");
    expect(list()).toContain("You checked this");
  });

  it("stays as it was when the tick is refused, and says so there", async () => {
    await open(result());
    drawn.server.replies.tick = { ok: false, said: "That line was changed.", ways: [{ label: "See pending work", open: "/pending" }] };
    await drawn.press("It reads well on a phone");
    expect(boxes()[0]!.getAttribute("aria-checked")).toBe("false");
    expect(boxes()[0]!.closest("li")!.querySelector('[role="alert"]')!.textContent).toContain("That line was changed.");
  });
});

describe("with nothing in can", () => {
  it.each([
    ["trying", "Tide times is ready to try"], ["kept", "Tide times"], ["out", "Tide times is set aside"],
  ])("a result that is %s has no button, and shows all there is to know", async (stage, title) => {
    const state = result(
      { stage, where: "here", ...(stage === "out" ? { outWas: "kept" } : {}), trouble: undefined },
      { runs: [{ saves: [{ label: "Put the tides on the page", ref: "abc" }] }], state: { can: [] } },
    );
    await open(withApp({ state: "stopped" }, state));
    expect(heading()).toBe(title);
    expect(drawn.buttons()).toEqual(["See what was asked for", "See its build", STORY]);
    const ways = [...main().querySelectorAll("header a.nx-btn")].map((a) => a.getAttribute("href"));
    expect(ways).toEqual(["/requests/tides", "/building/tides"]);
    expect(panel("It's done when")!.textContent).toContain("High tide is on the page");
    expect(panel("What changed")!.textContent).toContain("Put the tides on the page");
    expect(text()).toContain("Where it is");
    expect(text()).toContain(stage === "out" ? "It isn't part of your project right now" : "computer");
    expect(main().querySelector(".nx-decide")).toBeNull();
  });
});

describe("what is wrong", () => {
  const TROUBLE = { trouble: "Some tests do not pass", troubleWhy: "They fail in files the build changed" };

  it("comes before keeping it, which is then keeping it anyway", async () => {
    await open(result(TROUBLE));
    expect(heading()).toBe("Tide times needs one thing first");
    const strip = main().querySelector('section[aria-label="What is wrong"]')!;
    expect(strip.textContent).toContain("Some tests do not pass. They fail in files the build changed.");
    expect(strip.compareDocumentPosition(main().querySelector(".nx-decide")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(drawn.buttons()).toContain("Keep it anyway");
    expect(drawn.buttons()).not.toContain("Keep it");
  });

  it("is asked to be fixed with one press, which leads to the build", async () => {
    await open(result(TROUBLE));
    await drawn.press("Ask for it to be fixed");
    expect(sentTo("ask-tweak")).toEqual([{ id: "tides", said: "Fix what went wrong: Some tests do not pass." }]);
    expect(main().querySelector(".nx-trail")!.textContent).toBe("Home/Builds/Tide times");
  });

  it("is a result that isn't saved yet, which one press saves", async () => {
    await open(result({ notSaved: true, trouble: "What was built isn't saved in the project yet.", troubleWhy: "n-dx ended before it was saved." }));
    expect(main().querySelector('section[aria-label="What is wrong"]')!.textContent)
      .toContain("What was built isn't saved in the project yet. n-dx ended before it was saved.");
    for (const never of ["Ask for it to be fixed", "Set it aside"]) expect(drawn.buttons()).not.toContain(never);
    await drawn.press("Save it");
    expect(sentTo("carry-on")).toEqual([{ id: "tides" }]);
    expect(main().querySelector('section[aria-label="What is wrong"]')).toBeNull();
    expect(heading()).toBe("Tide times is ready to try");
  });

  it("is what the reviews left too, each with why", async () => {
    const problems = [
      { label: "The hour is wrong in winter", state: "later", why: "It needs a list of time zones." },
      { label: "A typo", state: "fixed" }, { label: "A slow page", state: "open" },
    ];
    await open(result({}, { steps: [{ state: "done", reviews: [{ label: "Reads it fresh", problems }] }] }));
    const left = panel("The reviews left 2 problems")!;
    expect(left.textContent).toContain("The hour is wrong in winter");
    expect(left.textContent).toContain("It needs a list of time zones.");
    expect(left.textContent).not.toContain("A typo");
    await drawn.press("Ask for them to be fixed");
    expect(sentTo("ask-tweak")).toEqual([{
      id: "tides", said: "Fix what the reviews left: The hour is wrong in winter. A slow page.",
    }]);
  });
});

describe("trying it", () => {
  const link = () => [...main().querySelectorAll("a")].find((a) => a.textContent === "Open it in your browser");

  it("offers nothing to open where the project has no app to start", async () => {
    await open(result());
    expect(panel("Try it")).toBeUndefined();
    expect(text()).toContain("Yours to check");
  });

  it("starts the app, says it is starting, and stops it again", async () => {
    await open(withApp({ state: "stopped" }));
    await drawn.press("Start it");
    expect(sentTo("try-it")).toEqual([{ id: "tides" }]);
    expect(panel("Try it")!.textContent).toContain("Your app is starting.");
    expect(drawn.buttons()).not.toContain("Start it");
    await drawn.look();
    expect(link()!.getAttribute("href")).toBe("http://localhost:4000/");
    await drawn.press("Stop it");
    expect(drawn.buttons()).toContain("Start it");
  });

  it("is above what was agreed", async () => {
    await open(withApp({ state: "stopped" }));
    const agreed = main().querySelector(".nx-agreed")!;
    expect(panel("Try it")!.compareDocumentPosition(agreed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says why it isn't running, with a way to try again and one to what the app wrote", async () => {
    await open(withApp({ state: "failed", said: "Something else uses its port" }));
    expect(panel("Try it")!.textContent).toContain("Your app isn't running. Something else uses its port.");
    expect(drawn.buttons()).toContain("Try again");
    const output = [...panel("Try it")!.querySelectorAll("a")].find((a) => a.textContent === "See what your app said")!;
    // The dashboard opens its run control for it: `packages/web/src/viewer/components/run-command-control.ts`.
    expect(output.getAttribute("href")).toBe("/?run=output");
  });

  it.each(["stopped", "failed", "starting", "running"])("offers nothing the server can't do while it is %s", async (state) => {
    await open({ ...withApp({ state }), can: [] });
    expect([...panel("Try it")!.querySelectorAll("button")]).toEqual([]);
  });

  it("still says why it wasn't started once the project's app isn't offered anymore", async () => {
    await open(withApp({ state: "stopped" }));
    drawn.server.replies["try-it"] = {
      ok: false, needs: "trust", said: "Nobody has agreed to that yet.", ways: [{ label: "See what they allow", open: "/trust" }],
    };
    drawn.server.before = async ({ method }) => { if (method === "POST") drawn.server.change(result()); };
    await drawn.press("Start it");
    await drawn.look();
    expect(panel("Try it")!.textContent).toContain("Nobody has agreed to that yet.");
    await drawn.follow("See what they allow");
    expect(heading()).not.toContain("Tide times");
  });

  it("opens it in the browser and never in the page, which the server's page rules refuse", async () => {
    await open(withApp({ state: "running", url: "http://localhost:4000/walks" }));
    expect([link()!.getAttribute("href"), link()!.target]).toEqual(["http://localhost:4000/walks", "_blank"]);
    expect(main().querySelector("iframe")).toBeNull();
    expect(text()).toContain("Your app is running. It opens in your browser.");
  });

  it.each([
    "https://trailnotes.example", "http://localhost.example:4000", "file:///etc/hosts", "http://192.168.0.9:4000", "javascript:alert(1)",
    window.location.origin, "not an address", undefined,
  ])("never opens an address that isn't an app on this computer: %s", async (url) => {
    await open(withApp({ state: "running", ...(url ? { url } : {}) }));
    expect(main().querySelector('a[target="_blank"]')).toBeNull();
    expect(text()).toContain("Your app is running, but it didn't say where to open it on this computer.");
  });
});

describe("an app that runs", () => {
  const UP = { state: "running", url: "http://localhost:4000/" };
  const noPlan = (): AppState => ({
    ...withApp(UP, buildOf({ request: { id: "other", stage: "ready" } })), gaps: [{ about: "plan", said: "The plan could not be read." }],
  });

  it.each<[string, AppState]>([
    ["while a tweak is built", withApp(UP, result({ stage: "building" }))],
    ["when it was set aside", withApp(UP, result({ stage: "out", outWas: "trying" }))],
    ["when it was never built", withApp(UP, result({ stage: "ready" }))],
    ["when the request isn't there", withApp(UP, buildOf({ request: { id: "other", stage: "ready" } }))],
    ["when the plan can't be read", noPlan()],
  ])("can be stopped, and only that, %s", async (_, state) => {
    await open(state);
    expect(panel("Your app")!.textContent).toContain("Your app is running.");
    await drawn.press("Stop it");
    expect(sentTo("stop-trying")).toEqual([{}]);
    // It isn't started from here: there is no result to try.
    expect(panel("Your app")).toBeUndefined();
    expect(drawn.buttons()).not.toContain("Start it");
  });

  it("keeps its button when the request leaves the list while the page is open", async () => {
    await open(withApp(UP));
    drawn.server.change(noPlan());
    await drawn.look();
    expect(text()).toContain("This request isn't in the list anymore.");
    expect(drawn.buttons()).toContain("Stop it");
  });

  it("has no button where the server can't stop it", async () => {
    await open({ ...withApp(UP, result({ stage: "building" })), can: [] });
    expect(panel("Your app")).toBeUndefined();
  });

  it("says there why it could not be stopped", async () => {
    await open(withApp(UP, result({ stage: "building" })));
    drawn.server.replies["stop-trying"] = {
      ok: false, said: "Part of your app is still running.", ways: [{ label: "Try again", act: "stop-trying", args: {} }],
    };
    await drawn.press("Stop it");
    expect(panel("Your app")!.querySelector('[role="alert"]')!.textContent).toContain("Part of your app is still running.");
  });

  it("says nothing of a start that was refused before the tweak was built", async () => {
    await open(withApp({ state: "stopped" }));
    drawn.server.replies["try-it"] = { ok: false, said: "Nobody has agreed to that yet.", ways: [] };
    await drawn.press("Start it");
    for (const stage of ["building", "trying"]) {
      drawn.server.change(result({ stage }));
      await drawn.look();
      expect(panel("Try it")).toBeUndefined();
    }
  });
});

describe("where it is", () => {
  it.each([
    [{ where: "here" }, /only on this computer/i], [{ where: "pushed" }, /shared copy/i],
    [{ where: "unknown" }, /isn't known/i], [{}, /isn't known/i],
  ])("%j", async (fields, said) => {
    await open(result({ stage: "kept", ...fields }));
    expect(text()).toMatch(said);
    expect(text()).not.toMatch(/customers|visitors|live|published/i);
  });
});

describe("a request that moves on while its page is open", () => {
  it("is followed when somebody keeps it elsewhere, and a press that came too late is refused in words", async () => {
    await open(result());
    drawn.server.change(result({ stage: "building" }));
    await drawn.press("Keep it");
    await drawn.look();
    expect(main().querySelector('[role="alert"]')!.textContent).toContain("Only a finished result can be kept.");
    drawn.server.change(result({ stage: "kept", keptOn: "2026-06-17" }));
    await drawn.look();
    expect(heading()).toBe("Tide times");
    expect(drawn.buttons()).toContain("Undo");
  });

  it("stays on the page when it leaves the list, with nothing to press", async () => {
    await open(result());
    drawn.server.change(buildOf({ request: { id: "other", stage: "ready" } }));
    await drawn.look();
    expect(text()).toContain("This request isn't in the list anymore.");
    expect(text()).toContain("High tide is on the page");
    expect(drawn.buttons()).toEqual(["See pending work", STORY]);
  });

  it("isn't here when it never was", async () => {
    await open(fixture, "/result/long-gone");
    expect(heading()).toBe("This result isn't here");
  });
});

describe("keeping it", () => {
  it("says so on the page and shows where it landed, with Undo in reach", async () => {
    await open(fixture, "/result/distance");
    await drawn.press("Keep it");
    expect(heading()).toBe("Distance in miles is kept");
    expect(panel("Where it landed")!.textContent).toContain("Routes");
    expect(drawn.buttons()).toContain("Undo");
  });

  it("says what is so when it was kept before", async () => {
    await open(fixture, "/result/weather");
    expect(text()).toContain("It was kept yesterday.");
    expect(panel("Where it landed")).toBeUndefined();
  });

  it("calls only the first one the first", async () => {
    const state = changed("distance", {}, { ...fixture, more: {} }), gone = ["weather", "sign-in"];
    const nodes = state.nodes.filter((n) => !gone.includes(n.id)).map((n) => (n.kind === "project" ? { ...n, firstKept: undefined } : n));
    await open({ ...state, nodes, edges: state.edges.filter((e) => !gone.includes(e.from) && !gone.includes(e.to)) } as AppState,
      "/result/distance");
    await drawn.press("Keep it");
    expect(heading()).toBe("Your first change is kept");
  });
});
