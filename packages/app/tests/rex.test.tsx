// @vitest-environment jsdom
import "./browser.js";
import { readFileSync } from "node:fs";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppState } from "../src/contract.js";
import { MOST, Set3D } from "../src/ui/rex/set.js";
import { play, type Sign } from "../src/ui/rex/signs.js";
import { BRICKS, type Act, type Work } from "../src/ui/rex/wall.js";
import { buildOf, GOING, TROUBLED } from "./builds.js";
import type { Drawn } from "./draw.js";

/*
 * Rex on a page, with a studio that only counts what it is asked to draw.
 * jsdom has no WebGL2, so what the picture looks like is not tested here.
 */
let drawn: Drawn | undefined, frames: FrameRequestCallback[] = [], clock = 0;
afterEach(async () => {
  await drawn?.close();
  drawn = undefined;
  vi.doUnmock("../src/ui/rex/gl.js");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

/** Opens the page of a build where pictures can be drawn. `less` is somebody who asked for less motion. */
async function watch(state: AppState, { less = false, calm = false } = {}) {
  frames = [];
  clock = 0;
  vi.resetModules();
  // Before what is put in place below, or the app would load it again over that.
  await import("./browser.js");
  const draws = vi.fn();
  const studio = { gl: { isContextLost: () => false }, surface: document.createElement("canvas"), draw: draws };
  vi.doMock("../src/ui/rex/gl.js", () => ({ theStudio: () => studio }));
  vi.stubGlobal("matchMedia", (media: string) => ({
    media, matches: less && media.includes("reduced-motion"), addEventListener: () => undefined, removeEventListener: () => undefined,
  }));
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private tell: (list: { target: Element; isIntersecting: boolean }[]) => void) {}
    observe(target: Element) { this.tell([{ target, isIntersecting: true }]); }
    unobserve() {}
    disconnect() {}
  });
  const pen = { clearRect: () => undefined, drawImage: () => undefined };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) => (kind === "2d" ? pen : null)) as never);
  vi.spyOn(HTMLCanvasElement.prototype, "clientWidth", "get").mockReturnValue(300);
  vi.spyOn(HTMLCanvasElement.prototype, "clientHeight", "get").mockReturnValue(200);
  const { draw } = await import("./draw.js");
  drawn = await draw(state, "/building/tides", { calm });
  return draws;
}
/** Lets time pass, one frame after another. */
const pass = async (n: number) => {
  for (let i = 0; i < n; i += 1) {
    clock += 20;
    const due = frames;
    frames = [];
    await act(async () => due.forEach((frame) => frame(clock)));
  }
};

const OVER = buildOf({ request: { stage: "kept" }, steps: [{ state: "done", stage: "saving", stages: ["saving"] }] });

describe("Rex on a build's page", () => {
  it("moves while the build goes on, until he is asked to hold still", async () => {
    const draws = await watch(GOING);
    await pass(5);
    const early = draws.mock.calls.length;
    await pass(5);
    expect(draws.mock.calls.length).toBeGreaterThan(early);
    await drawn!.press("Hold the picture still");
    await pass(3);
    const held = draws.mock.calls.length;
    await pass(5);
    expect(draws.mock.calls.length).toBe(held);
    expect(drawn!.buttons()).toContain("Let the picture move");
  });

  it.each([
    ["for somebody who asked for less motion", GOING, true], ["when the build failed", TROUBLED["failed"]!, false],
    ["when the build is stuck", TROUBLED["stuck"]!, false], ["when nobody hears from the build", TROUBLED["quiet"]!, false],
    ["when the build is on another computer", TROUBLED["elsewhere"]!, false], ["when the build is paused", TROUBLED["paused"]!, false],
    ["when the build waits for its turn", TROUBLED["queued"]!, false],
    ["when the build is over", OVER, false],
  ])("is drawn and holds still %s", async (_, state, less) => {
    const draws = await watch(state, { less });
    await pass(3);
    const first = draws.mock.calls.length;
    expect(first).toBeGreaterThan(0);
    await pass(10);
    expect(draws.mock.calls.length).toBe(first);
    expect(frames).toHaveLength(0);
    expect(drawn!.buttons()).not.toContain("Hold the picture still");
  });
});

describe("a scene", () => {
  const still = { t: 1.4, since: 1000, tilt: [0, 0] as [number, number], still: true, age: (_: string, on: boolean) => (on ? 1000 : 0) };
  const ACTS: Act[] = ["look", "build", "drill", "fix", "check", "undone", "second", "test", "save", "ready", "asleep", "waiting"];
  const SIGNS: Sign[] = ["look", "build", "review", "fix", "check", "second", "test", "save"];
  const work = (act: Act, more: Partial<Work> = {}): Work => ({ act, laid: BRICKS, drills: [], problems: [], lamps: 0, ...more });
  const boxes = (what: Parameters<typeof play>[0], cue: Parameters<typeof play>[2] = still) => {
    const set = new Set3D();
    play(what, set, cue);
    const used = set.data.slice(0, (set.n + set.clear) * 17);
    return { n: set.n + set.clear, finite: used.every(Number.isFinite), data: used };
  };

  it.each(ACTS)("of %s can be drawn with nothing recorded and with everything", (kind) => {
    const problems = (["open", "fixing", "fixed", "later", "not a problem"] as const).map((state, i) => ({ id: `${i}`, by: i % 3, state }));
    const drills = [{ done: true }, { done: false }, { done: false, failed: true }];
    for (const each of [work(kind, { laid: 0 }), work(kind, { drills, problems })]) {
      const { n, finite } = boxes({ work: each });
      expect(n).toBeGreaterThan(0);
      expect(n).toBeLessThan(MOST);
      expect(finite).toBe(true);
    }
  });

  it.each(ACTS)("of %s is the same frame every time it holds still", (kind) => {
    expect(boxes({ work: work(kind) }).data).toEqual(boxes({ work: work(kind) }).data);
  });

  it("has a drill for each reviewer and none when nobody reviewed", () => {
    const with_ = (n: number) => boxes({ work: work("drill", { drills: Array.from({ length: n }, () => ({ done: false })) }) }).n;
    expect(with_(1)).toBeGreaterThan(with_(0));
    expect(with_(3)).toBeGreaterThan(with_(2));
  });

  it.each(SIGNS)("has a small picture of %s", (sign) => {
    expect(boxes({ sign })).toMatchObject({ finite: true });
  });
});

it("animates nothing in the styles of a build outside what asks about motion first", () => {
  const css = readFileSync("src/ui/css/build.css", "utf8");
  const [before] = css.split("@media (prefers-reduced-motion: no-preference)");
  expect(before).not.toMatch(/animation|transition/);
});
