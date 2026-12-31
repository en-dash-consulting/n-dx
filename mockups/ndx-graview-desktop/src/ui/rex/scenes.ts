import type { Camera, Set3D, Vec } from "./gl.js";
import { drill, flag, hammer, HUE, lens, rex, spark, wrench, type Pose } from "./rex.js";

/*
 * ONE SCENE FOR EACH THING A BUILD DOES, all around the same wall of bricks:
 * looked at, built, drilled into, mended, stamped on, and flagged as saved.
 * What moves on its own is only liveliness. What means something (how many
 * bricks, how deep a drill is, which brick glows) comes from the records.
 */
export type Act = "look" | "build" | "drill" | "fix" | "check" | "undone" | "second" | "test" | "save" | "ready" | "asleep" | "waiting";
export type Mended = "open" | "fixing" | "fixed" | "later" | "not a problem";
export interface Work {
  act: Act;
  /** Bricks laid, of 27. */
  laid: number;
  drills: { done: boolean; failed?: boolean }[];
  problems: { id: string; by: number; state: Mended }[];
  /** Lamps lit, of 12. */
  lamps: number;
}
export interface Cue { t: number; since: number; tilt: [number, number]; still: boolean; age(key: string, on: boolean): number }

const { sin, cos, PI, min, max, abs, exp, floor } = Math;
const hold = (x: number) => min(1, max(0, x));
const ease = (a: number, b: number, x: number) => { const t = hold((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const back = (x: number) => { const t = hold(x) - 1; return 1 + 2.4 * t ** 3 + 1.4 * t * t; };
const mix = (a: Vec, b: Vec, k: number): Vec => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

export const BRICKS = 27, LAMPS = 12;
const W = 4.4, H = 3.2, D = 3.2, X = 9.4;
/** Brick i of the wall: built from the ground up, back row first. */
const slot = (i: number): Vec => [X + ((i % 3) - 1) * W, (floor(i / 9) + 0.5) * H, ((floor(i / 3) % 3) - 1) * D];
const FRONT = (col: number, layer: number) => layer * 9 + 6 + col;
/** Where a problem sits: in the column its reviewer drilled, the first ones highest. */
export const placeOf = (problems: Work["problems"]) => { const seen = new Map<number, number>(); return new Map(problems.map((p) => { const n = seen.get(p.by) ?? 0; seen.set(p.by, n + 1); return [FRONT(p.by % 3, 2 - (n % 3)), p] as const; })); };

const ground = (s: Set3D) => { s.box(0, -0.6, 0, 38, 1.2, 14.5, HUE.teal, { r: 0.5 }); s.box(0, -1.7, 0, 35.5, 1.1, 12.6, HUE.deep, { r: 0.45 }); };
const brick = (s: Set3D, at: Vec, color: Vec, more: { glow?: number; grow?: number; lift?: number; ghost?: number; roll?: number; yaw?: number } = {}) => {
  const k = more.grow ?? 1; s.box(at[0], at[1] + (more.lift ?? 0), at[2], (W - 0.16) * k, (H - 0.14) * k, (D - 0.16) * k, color, { r: 0.32, glow: more.glow ?? 0, ...(more.ghost ? { as: "ghost" as const, alpha: more.ghost } : {}), ...(more.roll ? { roll: more.roll } : {}), ...(more.yaw ? { yaw: more.yaw } : {}) });
};
/** Layers alternate a little, so the wall reads as courses and not one slab. */
const tone = (i: number) => mix(HUE.block, HUE.deep, (floor(i / 9) + (i % 3) + (floor(i / 3) % 3)) % 2 ? 0.32 : 0);
const idle = (c: Cue): Pose => ({ tail: 0.22 * sin(c.t * 1.6), head: 0.04 * sin(c.t * 1.1), blink: c.t % 4.3 > 4.15 ? 1 : 0, lean: 0.015 * sin(c.t * 1.6) });
const wide = (c: Cue, more: Partial<Camera> = {}): Camera => ({ at: [0.6, 6.3, 0], yaw: 0.3 + c.tilt[0] * 0.14 + 0.02 * sin(c.t * 0.4), pitch: 0.25 - c.tilt[1] * 0.08, wide: 43, tall: 27.5, ...more });
const REXX = -8.4;
/** The angle from his hand, at (x, 6.2), to a point: what a tool in it is swung toward. */
const aim = (x: number, to: Vec) => Math.atan2(to[1] - 6.2, max(3, to[0] - x));

function wall(s: Set3D, w: Work, look: (i: number, p: Work["problems"][number] | undefined) => { ghost?: number; color?: Vec; glow?: number; lift?: number; skip?: boolean } = () => ({})) {
  const at = placeOf(w.problems);
  for (let i = 0; i < BRICKS; i += 1) { const p = at.get(i), k = look(i, p); if (!k.skip) brick(s, slot(i), k.color ?? tone(i), k); }
}
/** How a problem's brick looks: orange while it is one, teal once it is mended, back to the wall's own color if it never was. */
const mended = (c: Cue, p: Work["problems"][number]): { color: Vec; glow: number; lift?: number } => {
  const fixed = c.age(`fixed-${p.id}`, p.state === "fixed"), beat = 0.5 + 0.5 * sin(c.t * 3.2 + p.by);
  if (p.state === "fixed") return { color: mix(HUE.pale, HUE.fresh, ease(0, 0.6, fixed)), glow: 0.35 + 0.6 * exp(-fixed * 2.4), lift: 0.5 * sin(PI * hold(fixed / 0.4)) };
  if (p.state === "not a problem") return { color: HUE.block, glow: 0 };
  if (p.state === "later") return { color: HUE.hat, glow: 0.12 };
  return { color: HUE.alarm, glow: 0.4 + 0.3 * beat };
};

const SCENES: Record<Act, (s: Set3D, w: Work, c: Cue) => Camera> = {
  /** The project as it is now, read from end to end. */
  look(s, _, c) {
    const tall = [2, 3, 1, 2], sweep = c.still ? 0.55 : 0.5 - 0.5 * cos(c.t * 0.75), at = 0.6 + sweep * 16.6;
    tall.forEach((n, i) => { for (let k = 0; k < n; k += 1) for (const z of [-1.7, 1.7]) { const x = 2.6 + i * 4.3, near = exp(-((x - at) ** 2) / 5); s.box(x, (k + 0.5) * 3.1, z, 3.6, 2.96, 3.2, mix(i % 2 ? HUE.deep : HUE.block, HUE.fresh, near * 0.85), { r: 0.32, glow: near * 0.4 }); } });
    s.box(at, 5.6, 0, 0.35, 11.2, 9.4, HUE.teal, { r: 0.1, as: "ghost", alpha: 0.75 });
    rex(s, REXX, 0, 0, { ...idle(c), hat: true, lamp: 1, head: -0.1 + 0.14 * sin(c.t * 0.75 + 1.2), arm: 0.3 + 0.08 * sin(c.t * 1.5), lean: -0.05, holds: () => lens(s, 0.35 + 0.1 * sin(c.t * 1.5)) });
    return wide(c);
  },
  /** Finished bricks are changes already written; the teal one is the change in hand. */
  build(s, w, c) {
    const n = min(BRICKS - 1, w.laid), hit = c.still ? 0.2 : (c.t * 1.15) % 1, swing = hit < 0.55 ? ease(0, 0.55, hit) : 1 - ease(0.55, 0.68, hit), strike = hit > 0.68 ? exp(-(hit - 0.68) * 16) : 0;
    for (let i = 0; i < n; i += 1) { const a = c.age(`brick-${i}`, true); brick(s, slot(i), mix(HUE.fresh, tone(i), ease(0.1, 1.2, a)), { glow: 0.5 * (1 - ease(0, 1, a)) }); }
    const to = slot(n), fly = c.age(`next-${n}`, true), k = ease(0, 0.6, fly), from: Vec = [-1.6, 6.4, 3];
    brick(s, [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k + sin(PI * k) * 6 + (k >= 1 ? 0.7 * swing + 0.1 : 0), from[2] + (to[2] - from[2]) * k], HUE.fresh, { glow: 0.3 + strike * 0.5, grow: 0.55 + 0.45 * back(fly / 0.5), roll: (1 - k) * 2.6 });
    if (n < BRICKS - 1) for (let i = n + 1; i < BRICKS; i += 1) if (floor(i / 9) === floor(n / 9)) brick(s, slot(i), HUE.block, { ghost: 0.16 });
    if (!c.still) spark(s, to[0], to[1] + 1.8, to[2] + 1, (hit - 0.68) / 1.15, 7, [HUE.fresh, HUE.pale, HUE.hat], { reach: 3, life: 0.35, size: 0.42, seed: floor(c.t * 1.15) });
    const down = aim(1.2, [min(to[0], X - W / 2), to[1] + H / 2 + 1.6, 0]);
    rex(s, REXX + 2.2, 0, to[2] * 0.6 + 0.6, { ...idle(c), hat: true, lean: 0.09 * swing - 0.05 - 0.05 * strike, head: 0.12 * swing - 0.14, jaw: 0.12 * swing, arm: down * 0.4 + (1.05 - down) * 0.4 * swing, tail: 0.25 * sin(c.t * 7.2) * (0.4 + swing), holds: () => hammer(s, down * 0.6 + (1.05 - down) * 0.6 * swing) });
    return wide(c);
  },
  /** Three fresh reviewers, each going down its own column. A problem lights up where it was found. */
  drill(s, w, c) {
    const depth = w.drills.map((d, i) => { const down = c.still || d.failed ? 0.62 - i * 0.12 : 1 - exp(-c.since / (5 + i * 1.6)); return { deep: d.done ? 1 : down * 0.86, out: d.done ? ease(0, 0.9, c.age(`up-${i}`, true)) : 0 }; });
    wall(s, w, (i, p) => {
      const col = i % 3, row = floor(i / 3) % 3, layer = floor(i / 9), d = depth[col], top = 3 * H - (d?.deep ?? 0) * 8.6;
      if (row === 1 && d) return (layer + 1) * H > top + 0.4 ? { skip: true } : {};
      if (p) { const a = c.age(`found-${p.id}`, true); return { ...mended(c, p), lift: 0.5 * sin(PI * hold(a / 0.4)), glow: 0.45 + 0.5 * exp(-a * 2) + 0.2 * sin(c.t * 3.2) }; }
      return row === 2 ? { ghost: 0.3, color: HUE.block } : {};
    });
    w.drills.forEach((d, i) => {
      const { deep, out } = depth[i]!, x = X + (i - 1) * W, shake = d.done || d.failed || c.still ? 0 : 0.07 * sin(c.t * 61 + i), y = (3 * H - deep * 8.6) * (1 - out) + (3 * H + 0.1) * out + abs(shake);
      if (d.done) for (let k = 0; k < 3; k += 1) s.box(x, 0.3, 0, W - 0.5, 0.5, D - 0.5, HUE.dark, { r: 0.1 });
      drill(s, x + shake, y, 0, d.done || d.failed ? 0.4 : c.t * 17 + i, d.failed ? "stuck" : d.done ? "done" : "going", 4.2);
      rex(s, x - 0.2, y + 6.5, 0, { scale: 0.3, hat: true, turn: { yaw: d.done ? 0.5 * sin(c.t * 1.3 + i) : 0 }, arm: -0.5 + shake * 2, head: d.failed ? -0.4 : d.done ? 0.1 * sin(c.t * 2 + i) : -0.12 + shake * 2, tail: 0.3 * sin(c.t * 5 + i), jaw: d.done ? 0.15 : 0, blink: d.failed || (c.t + i) % 3.7 > 3.55 ? 1 : 0 });
      if (!d.done && !d.failed && !c.still) for (let k = 0; k < 2; k += 1) spark(s, x, max(y, 0.5) + 1, 0.4, ((c.t * 1.3 + k * 0.5 + i * 0.21) % 1) * 0.75, 6, [HUE.block, HUE.deep, HUE.fresh], { reach: 2.6, life: 0.75, size: 0.55, gravity: 9, seed: k * 2 + i });
    });
    rex(s, REXX - 0.8, 0, 0.6, { ...idle(c), hat: true, head: 0.16 + 0.05 * sin(c.t * 1.3), arm: 0.15 + 0.05 * sin(c.t * 2) });
    return wide(c, { at: [0.6, 7.7, 0], tall: 31 });
  },
  /** One fresh session goes round the orange bricks with Hench's wrench. */
  fix(s, w, c) {
    // One session has all of them at once and answers at the end, so which one it is on is only for show.
    const left = [...placeOf(w.problems)].filter(([, p]) => p.state === "fixing" || p.state === "open"), now = left[floor(c.t / 2.8) % max(1, left.length)], pull = c.still ? 0.3 : 0.5 - 0.5 * cos(c.t * 4.4);
    wall(s, w, (i, p) => (p ? { ...mended(c, p), ...(now?.[0] === i ? { lift: 0.18 * pull } : {}) } : {}));
    if (now) { const [x, y, z] = slot(now[0]); if (!c.still) spark(s, x - 1, y + 0.6, z + 1.6, (c.t * 1.4) % 1, 7, [HUE.hat, HUE.pale, HUE.alarm], { reach: 3.2, life: 0.55, size: 0.4, seed: floor(c.t * 1.4) }); }
    const to = now ? slot(now[0]) : slot(FRONT(0, 1)), way = aim(-1, [to[0] - 1, to[1], 0]), near = min(4.4, max(0, to[0] - X + W));
    rex(s, REXX + 0.6 + near * 0.35, 0, 4.4, { ...idle(c), hat: true, lean: -0.08 + 0.04 * pull, head: way * 0.35 - 0.1 * pull, arm: way * 0.5 - 0.1 + 0.3 * pull, tail: 0.2 * sin(c.t * 4.4), holds: () => wrench(s, way * 0.5 - 0.14 + 0.32 * pull) });
    return wide(c);
  },
  /** One last reviewer looks at what the fix changed and nothing else. */
  check(s, w, c) {
    const spots = [...placeOf(w.problems)].filter(([, p]) => p.state === "fixed"), k = spots.length ? floor(c.t / 2.2) % spots.length : 0, on = spots[k]?.[0] ?? FRONT(1, 2);
    wall(s, w, (i, p) => (p?.state === "fixed" ? { color: HUE.fresh, glow: on === i ? 0.75 + 0.2 * sin(c.t * 6) : 0.3 } : p?.state === "later" ? mended(c, p) : { ghost: 0.3, color: HUE.block }));
    const [x, y] = slot(on); rex(s, x - 7.4, max(0, y - 2.8), 5.2, { scale: 0.42, hat: true, lamp: 1, arm: 0.15, head: -0.05 + 0.08 * sin(c.t * 3), tail: 0.3 * sin(c.t * 4), holds: () => lens(s, 0.1 + 0.08 * sin(c.t * 3), 3.4) });
    if (y > 4) s.box(x - 7.4, max(0, y - 2.8) / 2, 5.2, 5.2, max(0.1, y - 2.8), 2.6, HUE.steel, { r: 0.3 });
    rex(s, REXX - 1.4, 0, -0.6, { ...idle(c), hat: true, head: 0.06, arm: 0.1 });
    return wide(c);
  },
  /** The fix came back out: the wall is whole, as the step left it, and what was raised is still marked on it. */
  undone(s, w, c) {
    wall(s, w, (_, p) => (p ? { ...mended(c, p), ...(p.state === "later" ? { lift: 0.12, glow: 0.3 + 0.12 * sin(c.t * 1.6) } : {}) } : {}));
    rex(s, REXX, 0, 2, { ...idle(c), hat: true, head: 0.14 + 0.04 * sin(c.t * 1.1), arm: -0.18, holds: () => wrench(s, -0.3) });
    return wide(c);
  },
  /** The second opinion comes from another AI, so it is another Rex. */
  second(s, w, c) {
    const at = c.still ? 0.4 : 0.5 - 0.5 * cos(c.t * 0.8), y = 2 + at * 6;
    wall(s, w, (i, p) => { const b = slot(i), near = b[2] > 2 ? exp(-((b[1] - y) ** 2 + (b[0] - (X - 2)) ** 2) / 14) : 0, own = p ? mended(c, p) : { color: tone(i), glow: 0 }; return { color: mix(own.color, HUE.cream, near * 0.5), glow: own.glow + near * 0.3 }; });
    rex(s, REXX + 0.8, 0, 3.4, { ...idle(c), other: true, lean: -0.05, head: -0.12 + at * 0.2, arm: -0.1 + at * 0.45, holds: () => lens(s, -0.25 + at * 0.6, 3.2) });
    return wide(c);
  },
  /** He stamps, the wall shakes, and a lamp lights for each group of tests that passes. */
  test(s, w, c) {
    const beat = c.still ? 0.9 : (c.t * 0.62) % 1, up = beat < 0.42 ? sin((beat / 0.42) * PI) * 3.4 : 0, land = beat >= 0.42 ? beat - 0.42 : 1, jolt = c.still ? 0 : exp(-land * 9) * (beat >= 0.42 ? 1 : 0);
    s.at(0, 0, 0, {}, () => wall(s, w, (i, p) => ({ lift: jolt * (0.35 + 0.5 * floor(i / 9)) * abs(sin(land * 40 + i)), ...(p ? { color: mended(c, p).color, glow: mended(c, p).glow * 0.6 } : {}) })));
    for (let i = 0; i < 20; i += 1) { const a = (i / 20) * PI * 2, r = 3 + land * 30; if (beat >= 0.42 && land < 0.34 && !c.still) s.box(REXX + cos(a) * r, 0.35, sin(a) * r * 0.42, 1.1, 0.5, 0.5, HUE.fresh, { r: 0.2, yaw: -a + PI / 2, as: "ghost", alpha: 0.9 * (1 - land / 0.34) }); }
    for (let i = 0; i < LAMPS; i += 1) { const lit = i < w.lamps, a = c.age(`lamp-${i}`, lit), x = -15.4 + i * 2.8; s.box(x, 0.35, 6, 1.5, 0.7, 1.5, HUE.deep, { r: 0.3 }); s.ball(x, 1.2, 6, 1.4 + (lit ? 0.7 * exp(-a * 5) : 0), lit ? HUE.fresh : HUE.dark, { glow: lit ? 0.85 : 0 }); if (lit) s.ball(x, 1.2, 6, 3.6, HUE.teal, { as: "glow", alpha: 0.32 }); }
    rex(s, REXX, up, 0, { ...idle(c), hat: true, lean: up ? 0.12 : -0.06 * jolt, head: up ? 0.2 : -0.12 * jolt, jaw: up ? 0.45 : 0.1, arm: up ? 0.9 : 0.1, tail: 0.3 * sin(c.t * 5) });
    if (!c.still && beat >= 0.42) spark(s, REXX, 0.4, 2, land / 0.62, 9, [HUE.pale, HUE.steel, HUE.teal], { reach: 7, life: 0.55, size: 0.5, gravity: 5 });
    return wide(c, { at: [0.6, 8.3, 0], tall: 31 });
  },
  /** Saved: a flag on top, so there is always a way back to here. */
  save(s, w, c) {
    const up = c.still ? 1 : back((c.since - 0.5) / 0.7), glow = c.still ? 0 : exp(-max(0, c.since - 1) * 1.6) * (c.since > 0.9 ? 0.8 : 0);
    wall(s, w, (i) => ({ color: mix(tone(i), HUE.fresh, glow * 0.7), glow: glow * 0.5 }));
    flag(s, X, 3 * H, 0, c.t, up);
    if (!c.still) spark(s, X, 3 * H + 1, 0, c.since - 1, 12, [HUE.fresh, HUE.hat, HUE.pale, HUE.rex], { reach: 7, life: 1, size: 0.6 });
    rex(s, REXX, 0, 0, { ...idle(c), hat: true, head: 0.16, jaw: 0.14, arm: 0.95 + 0.12 * sin(c.t * 5), tail: 0.32 * sin(c.t * 5) });
    return wide(c, { at: [0.6, 6.9, 0], tall: 28.5 });
  },
  ready(s, w, c) {
    const hop = c.still ? 0 : max(0, sin(c.t * 4.2)) * 2.4;
    wall(s, w, (i) => ({ color: mix(tone(i), HUE.fresh, 0.25 + 0.2 * sin(c.t * 2 - floor(i / 9))), glow: 0.12 }));
    flag(s, X, 3 * H, 0, c.t, 1);
    if (!c.still) for (let k = 0; k < 3; k += 1) { const at = c.t * 0.5 + k / 3; spark(s, X - 9 + k * 9, 16, -2 + k * 2, (at % 1) * 1.9, 12, [HUE.fresh, HUE.hat, HUE.rex, HUE.alarm], { reach: 8, life: 1.7, size: 0.7, gravity: 6, seed: floor(at) * 1.7 + k }); }
    rex(s, REXX, hop, 0, { ...idle(c), hat: true, head: 0.2, jaw: 0.4, arm: 1 + 0.25 * sin(c.t * 8.4), tail: 0.4 * sin(c.t * 8.4) });
    return wide(c, { at: [0.6, 7.3, 0], tall: 29.5 });
  },
  /** Paused: what is built stays built. */
  asleep(s, w, c) {
    const breath = 0.5 + 0.5 * sin(c.t * 1.3);
    for (let i = 0; i < BRICKS; i += 1) if (i < w.laid) brick(s, slot(i), mix(tone(i), HUE.dark, 0.35)); else if (floor(i / 9) === floor(w.laid / 9)) brick(s, slot(i), HUE.block, { ghost: 0.14 });
    s.at(REXX, 0, 0, {}, () => rex(s, 0, 0, 0, { hat: true, blink: 1, head: -0.42 - 0.03 * breath, lean: -0.1 - 0.02 * breath, arm: -0.35, tail: 0.05 * sin(c.t * 0.8) }));
    for (let i = 0; i < 3; i += 1) { const a = c.still ? 0.2 + i * 0.3 : (c.t * 0.28 + i / 3) % 1, k = 0.35 + a * 0.6; s.at(REXX + 8 + a * 4 + sin(a * 6) * 0.6, 13 + a * 8, 0, { scale: k * hold(a * 6) * hold((1 - a) * 4), roll: 0.15 * sin(a * 7) }, () => { s.box(0, 1.6, 0, 3.4, 0.8, 0.8, HUE.pale, { r: 0.2 }); s.box(0, 0, 0, 0.8, 4, 0.8, HUE.pale, { r: 0.2, roll: -0.72 }); s.box(0, -1.6, 0, 3.4, 0.8, 0.8, HUE.pale, { r: 0.2 }); }); }
    return wide(c);
  },
  /** Waiting for a free slot: the plan is there, nothing is laid. */
  waiting(s, _, c) {
    for (let i = 0; i < BRICKS; i += 1) brick(s, slot(i), HUE.block, { ghost: 0.2 + 0.06 * sin(c.t * 1.4 - floor(i / 9)) });
    rex(s, REXX, 0, 0, { ...idle(c), hat: true, head: 0.06 + 0.06 * sin(c.t * 0.7), arm: 0.05, lean: 0.02 });
    return wide(c);
  },
};

/** The small pictures on the row of stages: only the tool or the thing, never Rex. */
export type Sign = "look" | "build" | "review" | "test" | "save";
const SIGNS: Record<Sign, (s: Set3D, c: Cue) => void> = {
  look: (s, c) => s.at(-3.6, -2.7, 0, { yaw: 0.35 * sin(c.t * 0.9) }, () => lens(s, 0.75, 3.1)),
  build: (s, c) => { const up = c.still ? 0 : 0.5 + 0.5 * sin(c.t * 3.4); for (const [x, y, z] of [[-1.7, -2.6, -1.7], [1.7, -2.6, -1.7], [-1.7, -2.6, 1.7], [1.7, -2.6, 1.7], [-1.7, 0.7, -1.7], [1.7, 0.7, -1.7], [-1.7, 0.7, 1.7]] as Vec[]) s.box(x, y, z, 3.2, 3.2, 3.2, y > 0 ? HUE.block : HUE.deep, { r: 0.35 }); s.box(1.7, 1 + up * 2, 1.7, 3.2, 3.2, 3.2, HUE.fresh, { r: 0.35, glow: 0.3 }); },
  review: (s, c) => { for (const x of [-2.6, 2.6]) s.box(x, -3, 0, 2.6, 3.4, 5.4, HUE.block, { r: 0.35 }); s.box(0, -4.2, 0, 2.6, 1, 5.4, HUE.deep, { r: 0.3 }); s.box(2.6, -2.9, 2.2, 2.2, 1.4, 1.2, HUE.alarm, { r: 0.2, glow: 0.6 }); drill(s, 0, -3.6 + (c.still ? 0 : 0.35 * sin(c.t * 3)), 0, c.still ? 0.4 : c.t * 9, "going", 5.4); },
  test: (s, c) => { for (let i = 0; i < 9; i += 1) { const x = ((i % 3) - 1) * 3.1, y = (1 - floor(i / 3)) * 3.1, lit = c.still ? 1 : 0.5 + 0.5 * sin(c.t * 2.4 - i * 0.7); s.box(x, y, -0.6, 2.9, 2.9, 1.4, HUE.deep, { r: 0.35 }); s.ball(x, y, 0.4, 1.9, mix(HUE.dark, HUE.fresh, 0.35 + 0.65 * lit), { glow: 0.2 + 0.7 * lit }); } },
  save: (s, c) => { s.box(-0.4, -3.4, 0, 6.6, 2.8, 5, HUE.block, { r: 0.4 }); flag(s, -2, -2, 0, c.still ? 1 : c.t, 1, 7.4); },
};

export function play(what: { work: Work } | { sign: Sign }, s: Set3D, c: Cue): { cam: Camera; floor: number; shade: number; dim: number } {
  s.begin();
  let cam: Camera, floorAt = -2.3;
  if ("sign" in what) { SIGNS[what.sign](s, c); cam = { at: [0, 0, 0], yaw: 0.5 + c.tilt[0] * 0.5, pitch: 0.36 - c.tilt[1] * 0.3, wide: 12.4, tall: 12.4 }; floorAt = -60; }
  else { cam = SCENES[what.work.act](s, what.work, c); ground(s); }
  s.end();
  return { cam, floor: floorAt, shade: 0.42, dim: "work" in what && what.work.act === "asleep" ? 0.72 : 1 };
}
