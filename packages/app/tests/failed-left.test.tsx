// @vitest-environment jsdom
import "./browser.js";
import { afterEach, describe, expect, it } from "vitest";
import type { ActReply, AppState } from "../src/contract.js";
import { buildOf } from "./builds.js";
import { changed, draw, named, type Drawn } from "./draw.js";
import { GOES_ALONG } from "./fake/asking.js";
import { pressKey, tabTo } from "./keyboard.js";

/* A build that failed by itself and left its work in the folder: that is set aside before it can be built again. */

const TROUBLE = "Some tests do not pass.", ONCE = "It can be built again once what it had done is set aside.";
/** What the plan says of such a one: it has its turn again, or it was put off because it failed. */
const PLAN = [["with a turn", { turn: 1 }], ["that was put off", { held: "failed" }]] as const;
const inAPart = (state: AppState): AppState =>
  ({ ...state, edges: [...state.edges, { kind: "about", from: "tides", to: state.nodes.find((n) => n.kind === "part")!.id }] });
const failedWith = (plan: object) => inAPart(buildOf({
  request: { stage: "ready", trouble: TROUBLE, troubleWhy: "They fail in files the build changed.", ...plan },
  steps: [{ stage: "testing", stages: ["building", "testing"] }], runs: [{ failed: true }],
}));
/** Each page, what its buttons say, and whether it has room for the line about building again. */
const PAGES = [
  { path: "/building/tides", aside: "Set it aside", build: "Build it again", line: true },
  { path: "/requests/tides", aside: "Set it aside", build: "Build it", line: true },
  { path: "/pending", aside: "Set it aside: Tide times", build: "Build it: Tide times", line: true },
  { path: "/", aside: "Set it aside: Tide times", build: "Build it: Tide times", line: false },
];

let drawn: Drawn;
afterEach(() => drawn.close());
const open = async (state: AppState, path: string) => (drawn = await draw(state, path));
const main = () => drawn.page.querySelector("main")!;
const alert = () => main().querySelector('[role="alert"]');
const buttons = () => [...main().querySelectorAll("button")].map(named);
const posts = () => drawn.server.asked.filter((a) => a.method === "POST").map((a) => ({ act: a.path.split("/").at(-1), args: a.body }));

describe.each(PLAN)("“Set it aside” on a build that failed, %s", (_, plan) => {
  const failed = failedWith(plan), left = changed("tides", { stillInFolder: true }, failed);

  it.each(PAGES)("is in the place of building it, which comes back after: $path", async ({ path, aside, build, line }) => {
    await open(left, path);
    expect(buttons()).not.toContain(build);
    expect(main().textContent!.includes(ONCE)).toBe(line);
    const button = await tabTo(aside);
    expect(document.getElementById(button.getAttribute("aria-describedby")!)!.textContent).toBe(GOES_ALONG);
    await pressKey(aside);
    expect(posts()).toEqual([{ act: "stop-build", args: { id: "tides" } }]);
    expect(drawn.store.graph.getNode("tides")).toMatchObject({ stage: "ready", trouble: TROUBLE });
    expect(buttons()).not.toContain(aside);
    expect(main().textContent).not.toContain(ONCE);
    expect(drawn.page.querySelector(".took")).toBeNull();
    expect(drawn.page.textContent).not.toMatch(/was stopped/);
    expect(main().contains(document.activeElement)).toBe(true);
    await pressKey(build);
    expect(drawn.store.graph.getNode("tides")).toMatchObject({ stage: "building" });
  });

  it.each(PAGES)("isn't there when it left nothing: $path", async ({ path, aside, build }) => {
    await open(failed, path);
    expect(buttons()).toContain(build);
    expect(buttons()).not.toContain(aside);
    expect(main().textContent).not.toContain(ONCE);
  });

  it.each(PAGES)("says a refusal once, in its place: $path", async ({ path, aside }) => {
    await open(left, path);
    const said = "It can't be set aside, because app.log keeps changing.";
    const again: ActReply = {
      ok: false, said, needs: "unsaved-work", ways: [{ label: "Try again", act: "stop-build", args: { id: "tides" } }],
    };
    drawn.server.replies["stop-build"] = again;
    await pressKey(aside);
    expect(alert()!.textContent).toBe(`${said}Try again`);
    expect(buttons()).not.toContain(aside);
    // What went wrong with the build is another matter, and still said.
    expect(main().textContent).toContain(TROUBLE);
    drawn.server.replies = {};
    await pressKey("Try again");
    expect(alert()).toBeNull();
    expect(buttons().join()).toMatch(/Build it/);
  });

  it.each(PAGES)("is one button when building was refused for what was left meanwhile: $path", async ({ path, build }) => {
    await open(failed, path);
    drawn.server.replies["build-now"] = {
      ok: false, said: "What the last build had done is still in the folder.", needs: "unsaved-work",
      ways: [{ label: "Set it aside", act: "stop-build", args: { id: "tides" }, note: GOES_ALONG }],
    };
    drawn.server.change(left);
    await pressKey(build);
    await drawn.look();
    expect(buttons().filter((name) => name.startsWith("Set it aside"))).toEqual(["Set it aside"]);
    drawn.server.replies = {};
    await pressKey("Set it aside");
    expect(buttons()).toContain(build);
  });
});
