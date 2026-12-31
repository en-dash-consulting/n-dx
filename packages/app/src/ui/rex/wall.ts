import type { Camera } from "./gl.js";
import { HUE, type Pose } from "./rex.js";
import type { Set3D, Vec } from "./set.js";

/*
 * THE WALL OF BRICKS EVERY SCENE IS AROUND, and what a scene is drawn from.
 * What means something in a picture (how many bricks, which drill is done,
 * which brick glows) comes from the records. The rest is only liveliness.
 */
export type Act =
  | "look" | "build" | "drill" | "fix" | "check" | "undone" | "second" | "test" | "save" | "ready" | "asleep" | "waiting";
export type Mended = "open" | "fixing" | "fixed" | "later" | "not a problem";
export interface Mark { id: string; /** The reviewer that raised it, from 0. */ by: number; state: Mended }
export interface Work {
  act: Act;
  /** Bricks laid, of BRICKS. */
  laid: number;
  drills: { done: boolean; failed?: boolean }[];
  problems: Mark[];
  /** Lamps lit, of LAMPS. */
  lamps: number;
}
export interface Cue {
  t: number;
  /** Seconds since this act began. */
  since: number;
  tilt: [number, number];
  still: boolean;
  /** Seconds since something became true. */
  age(key: string, on: boolean): number;
}

const { sin, PI, min, max, exp, floor } = Math;
export const hold = (x: number) => min(1, max(0, x));
export const ease = (a: number, b: number, x: number) => {
  const t = hold((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Goes a little past 1 and comes back to it. */
export const back = (x: number) => {
  const t = hold(x) - 1;
  return 1 + 2.4 * t ** 3 + 1.4 * t * t;
};
export const mix = (a: Vec, b: Vec, k: number): Vec => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

export const BRICKS = 27, LAMPS = 12;
/** A brick's size, and where the wall's middle is. */
export const W = 4.4, H = 3.2, D = 3.2, X = 9.4;
export const layerOf = (i: number) => floor(i / 9);
/** Brick i of the wall: built from the ground up, back row first. */
export const slot = (i: number): Vec => [X + ((i % 3) - 1) * W, (layerOf(i) + 0.5) * H, ((floor(i / 3) % 3) - 1) * D];
export const FRONT = (col: number, layer: number) => layer * 9 + 6 + col;

/** Where a problem sits: in the column its reviewer drilled, the first ones highest. */
export function placeOf(problems: Mark[]): Map<number, Mark> {
  const seen = new Map<number, number>();
  return new Map(problems.map((p) => {
    const n = seen.get(p.by) ?? 0;
    seen.set(p.by, n + 1);
    return [FRONT(p.by % 3, 2 - (n % 3)), p] as const;
  }));
}

export function ground(s: Set3D) {
  s.box(0, -0.6, 0, 38, 1.2, 14.5, HUE.teal, { r: 0.5 });
  s.box(0, -1.7, 0, 35.5, 1.1, 12.6, HUE.deep, { r: 0.45 });
}

export interface Brick { glow?: number; grow?: number; lift?: number; ghost?: number; roll?: number }
export function brick(s: Set3D, [x, y, z]: Vec, color: Vec, { glow = 0, grow = 1, lift = 0, ghost, roll = 0 }: Brick = {}) {
  const look = { r: 0.32, glow, roll, ...(ghost ? { as: "ghost" as const, alpha: ghost } : {}) };
  s.box(x, y + lift, z, (W - 0.16) * grow, (H - 0.14) * grow, (D - 0.16) * grow, color, look);
}
/** Layers alternate a little, so the wall reads as courses and not one slab. */
export const tone = (i: number) => mix(HUE.block, HUE.deep, (layerOf(i) + (i % 3) + (floor(i / 3) % 3)) % 2 ? 0.32 : 0);

/** What is different about brick i, when a problem is in it or not. */
export type BrickLook = (i: number, problem: Mark | undefined) => Brick & { color?: Vec; skip?: boolean };
export function wall(s: Set3D, w: Work, look: BrickLook) {
  const at = placeOf(w.problems);
  for (let i = 0; i < BRICKS; i += 1) {
    const { skip, color, ...rest } = look(i, at.get(i));
    if (!skip) brick(s, slot(i), color ?? tone(i), rest);
  }
}

/** How a problem's brick looks: orange while it is one, teal once it is mended, the wall's own color if it never was. */
export function mended(c: Cue, p: Mark): { color: Vec; glow: number; lift?: number } {
  const fixed = c.age(`fixed-${p.id}`, p.state === "fixed");
  switch (p.state) {
    case "fixed": return {
      color: mix(HUE.pale, HUE.fresh, ease(0, 0.6, fixed)), glow: 0.35 + 0.6 * exp(-fixed * 2.4), lift: 0.5 * sin(PI * hold(fixed / 0.4)),
    };
    case "not a problem": return { color: HUE.block, glow: 0 };
    case "later": return { color: HUE.hat, glow: 0.12 };
    default: return { color: HUE.alarm, glow: 0.55 + 0.15 * sin(c.t * 3.2 + p.by) };
  }
}

/** Where he stands. */
export const REXX = -8.4;
export const idle = (c: Cue): Pose => ({
  tail: 0.22 * sin(c.t * 1.6), head: 0.04 * sin(c.t * 1.1), blink: c.t % 4.3 > 4.15 ? 1 : 0, lean: 0.015 * sin(c.t * 1.6),
});
export const wide = (c: Cue, more: Partial<Camera> = {}): Camera => ({
  at: [0.6, 6.3, 0], yaw: 0.3 + c.tilt[0] * 0.14 + 0.02 * sin(c.t * 0.4), pitch: 0.25 - c.tilt[1] * 0.08, wide: 43, tall: 27.5, ...more,
});
/** The angle from his hand, at (x, 6.2), to a point: what a tool in it is swung toward. */
export const aim = (x: number, to: Vec) => Math.atan2(to[1] - 6.2, max(3, to[0] - x));
