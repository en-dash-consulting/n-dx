import type { Camera } from "./gl.js";
import { HUE, rex } from "./rex.js";
import type { Set3D, Vec } from "./set.js";
import { drill, flag, hammer, lens, spark, wrench } from "./tools.js";
import {
  aim, back, brick, BRICKS, D, ease, FRONT, H, hold, idle, LAMPS, layerOf, mended, mix, placeOf, REXX, slot, tone, W, wall, wide, X,
  type Act, type Cue, type Work,
} from "./wall.js";

/*
 * ONE SCENE FOR EACH THING A BUILD DOES, all around the same wall of bricks:
 * looked at, built, drilled into, mended, stamped on, and flagged as saved.
 */
const { sin, cos, PI, min, max, abs, exp, floor } = Math;
const TOP = 3 * H;

export const SCENES: Record<Act, (s: Set3D, w: Work, c: Cue) => Camera> = {
  /** The project as it is now, read from end to end. */
  look(s, _, c) {
    const sweep = c.still ? 0.55 : 0.5 - 0.5 * cos(c.t * 0.75), at = 0.6 + sweep * 16.6;
    [2, 3, 1, 2].forEach((tall, i) => {
      const x = 2.6 + i * 4.3, near = exp(-((x - at) ** 2) / 5), color = mix(i % 2 ? HUE.deep : HUE.block, HUE.fresh, near * 0.85);
      for (let k = 0; k < tall; k += 1) {
        for (const z of [-1.7, 1.7]) s.box(x, (k + 0.5) * 3.1, z, 3.6, 2.96, 3.2, color, { r: 0.32, glow: near * 0.4 });
      }
    });
    s.box(at, 5.6, 0, 0.35, 11.2, 9.4, HUE.teal, { r: 0.1, as: "ghost", alpha: 0.75 });
    rex(s, REXX, 0, 0, {
      ...idle(c), hat: true, lamp: 1, head: -0.1 + 0.14 * sin(c.t * 0.75 + 1.2), arm: 0.3 + 0.08 * sin(c.t * 1.5), lean: -0.05,
      holds: () => lens(s, 0.35 + 0.1 * sin(c.t * 1.5)),
    });
    return wide(c);
  },

  /** Finished bricks are changes already written; the teal one is the change in hand. */
  build(s, w, c) {
    const n = min(BRICKS - 1, w.laid), hit = c.still ? 0.2 : (c.t * 1.15) % 1;
    const swing = hit < 0.55 ? ease(0, 0.55, hit) : 1 - ease(0.55, 0.68, hit), strike = hit > 0.68 ? exp(-(hit - 0.68) * 16) : 0;
    for (let i = 0; i < n; i += 1) {
      const a = c.age(`brick-${i}`, true);
      brick(s, slot(i), mix(HUE.fresh, tone(i), ease(0.1, 1.2, a)), { glow: 0.5 * (1 - ease(0, 1, a)) });
    }
    const to = slot(n), fly = c.age(`next-${n}`, true), k = ease(0, 0.6, fly), way = mix([-1.6, 6.4, 3], to, k);
    const high = way[1] + sin(PI * k) * 6 + (k >= 1 ? 0.7 * swing + 0.1 : 0);
    const look = { glow: 0.3 + strike * 0.5, grow: 0.55 + 0.45 * back(fly / 0.5), roll: (1 - k) * 2.6 };
    brick(s, [way[0], high, way[2]], HUE.fresh, look);
    for (let i = n + 1; i < BRICKS; i += 1) if (layerOf(i) === layerOf(n)) brick(s, slot(i), HUE.block, { ghost: 0.16 });
    if (!c.still) {
      const burst = { reach: 3, life: 0.35, size: 0.42, seed: floor(c.t * 1.15) };
      spark(s, [to[0], to[1] + 1.8, to[2] + 1], (hit - 0.68) / 1.15, 7, [HUE.fresh, HUE.pale, HUE.hat], burst);
    }
    const down = aim(1.2, [min(to[0], X - W / 2), to[1] + H / 2 + 1.6, 0]), raise = (1.05 - down) * swing;
    rex(s, REXX + 2.2, 0, to[2] * 0.6 + 0.6, {
      ...idle(c), hat: true, lean: 0.09 * swing - 0.05 - 0.05 * strike, head: 0.12 * swing - 0.14, jaw: 0.12 * swing,
      arm: down * 0.4 + raise * 0.4, tail: 0.25 * sin(c.t * 7.2) * (0.4 + swing), holds: () => hammer(s, down * 0.6 + raise * 0.6),
    });
    return wide(c);
  },

  /** The fresh reviewers, each going down its own column. A problem lights up where it was found. */
  drill(s, w, c) {
    const depth = w.drills.map((d, i) => {
      const down = c.still || d.failed ? 0.62 - i * 0.12 : 1 - exp(-c.since / (5 + i * 1.6));
      return { deep: d.done ? 1 : down * 0.86, out: d.done ? ease(0, 0.9, c.age(`up-${i}`, true)) : 0 };
    });
    wall(s, w, (i, p) => {
      const row = floor(i / 3) % 3, d = depth[i % 3];
      if (row === 1 && d) return { skip: (layerOf(i) + 1) * H > TOP - d.deep * 8.6 + 0.4 };
      if (p) {
        const a = c.age(`found-${p.id}`, true);
        return { ...mended(c, p), lift: 0.5 * sin(PI * hold(a / 0.4)), glow: 0.45 + 0.5 * exp(-a * 2) + 0.2 * sin(c.t * 3.2) };
      }
      return row === 2 ? { ghost: 0.3, color: HUE.block } : {};
    });
    w.drills.forEach((d, i) => {
      const { deep, out } = depth[i]!, x = X + (i - 1) * W, going = !d.done && !d.failed;
      const shake = going && !c.still ? 0.07 * sin(c.t * 61 + i) : 0, y = (TOP - deep * 8.6) * (1 - out) + (TOP + 0.1) * out + abs(shake);
      if (d.done) for (let k = 0; k < 3; k += 1) s.box(x, 0.3, 0, W - 0.5, 0.5, D - 0.5, HUE.dark, { r: 0.1 });
      drill(s, x + shake, y, 0, going ? c.t * 17 + i : 0.4, d.failed ? "stuck" : d.done ? "done" : "going", 4.2);
      rex(s, x - 0.2, y + 6.5, 0, {
        scale: 0.3, hat: true, turn: { yaw: d.done ? 0.5 * sin(c.t * 1.3 + i) : 0 }, arm: -0.5 + shake * 2,
        head: d.failed ? -0.4 : d.done ? 0.1 * sin(c.t * 2 + i) : -0.12 + shake * 2, tail: 0.3 * sin(c.t * 5 + i), jaw: d.done ? 0.15 : 0,
        blink: d.failed || (c.t + i) % 3.7 > 3.55 ? 1 : 0,
      });
      if (going && !c.still) {
        for (let k = 0; k < 2; k += 1) {
          const age = ((c.t * 1.3 + k * 0.5 + i * 0.21) % 1) * 0.75;
          const burst = { reach: 2.6, life: 0.75, size: 0.55, gravity: 9, seed: k * 2 + i };
          spark(s, [x, max(y, 0.5) + 1, 0.4], age, 6, [HUE.block, HUE.deep, HUE.fresh], burst);
        }
      }
    });
    rex(s, REXX - 0.8, 0, 0.6, { ...idle(c), hat: true, head: 0.16 + 0.05 * sin(c.t * 1.3), arm: 0.15 + 0.05 * sin(c.t * 2) });
    return wide(c, { at: [0.6, 7.7, 0], tall: 31 });
  },

  /** One fresh session goes round the orange bricks with a wrench. It has all of them at once, so which one it is on is only for show. */
  fix(s, w, c) {
    const left = [...placeOf(w.problems)].filter(([, p]) => p.state === "fixing" || p.state === "open").map(([i]) => i);
    const now = left[floor(c.t / 2.8) % max(1, left.length)], pull = c.still ? 0.3 : 0.5 - 0.5 * cos(c.t * 4.4);
    wall(s, w, (i, p) => (p ? { ...mended(c, p), ...(now === i ? { lift: 0.18 * pull } : {}) } : {}));
    if (now !== undefined && !c.still) {
      const [x, y, z] = slot(now), burst = { reach: 3.2, life: 0.55, size: 0.4, seed: floor(c.t * 1.4) };
      spark(s, [x - 1, y + 0.6, z + 1.6], (c.t * 1.4) % 1, 7, [HUE.hat, HUE.pale, HUE.alarm], burst);
    }
    const to = slot(now ?? FRONT(0, 1)), way = aim(-1, [to[0] - 1, to[1], 0]), near = min(4.4, max(0, to[0] - X + W));
    rex(s, REXX + 0.6 + near * 0.35, 0, 4.4, {
      ...idle(c), hat: true, lean: -0.08 + 0.04 * pull, head: way * 0.35 - 0.1 * pull, arm: way * 0.5 - 0.1 + 0.3 * pull,
      tail: 0.2 * sin(c.t * 4.4), holds: () => wrench(s, way * 0.5 - 0.14 + 0.32 * pull),
    });
    return wide(c);
  },

  /** One last reviewer looks at what the fix changed and nothing else. */
  check(s, w, c) {
    const spots = [...placeOf(w.problems)].filter(([, p]) => p.state === "fixed").map(([i]) => i);
    const on = spots[floor(c.t / 2.2) % max(1, spots.length)] ?? FRONT(1, 2);
    wall(s, w, (i, p) => {
      if (p?.state === "fixed") return { color: HUE.fresh, glow: on === i ? 0.75 + 0.2 * sin(c.t * 6) : 0.3 };
      return p?.state === "later" ? mended(c, p) : { ghost: 0.3, color: HUE.block };
    });
    const [x, y] = slot(on), step = max(0, y - 2.8);
    rex(s, x - 7.4, step, 5.2, {
      scale: 0.42, hat: true, lamp: 1, arm: 0.15, head: -0.05 + 0.08 * sin(c.t * 3), tail: 0.3 * sin(c.t * 4),
      holds: () => lens(s, 0.1 + 0.08 * sin(c.t * 3), 3.4),
    });
    if (y > 4) s.box(x - 7.4, step / 2, 5.2, 5.2, max(0.1, step), 2.6, HUE.steel, { r: 0.3 });
    rex(s, REXX - 1.4, 0, -0.6, { ...idle(c), hat: true, head: 0.06, arm: 0.1 });
    return wide(c);
  },

  /** The fix came back out: the wall is whole, as the step left it, and what was raised is still marked on it. */
  undone(s, w, c) {
    wall(s, w, (_, p) => {
      if (!p) return {};
      return { ...mended(c, p), ...(p.state === "later" ? { lift: 0.12, glow: 0.3 + 0.12 * sin(c.t * 1.6) } : {}) };
    });
    rex(s, REXX, 0, 2, { ...idle(c), hat: true, head: 0.14 + 0.04 * sin(c.t * 1.1), arm: -0.18, holds: () => wrench(s, -0.3) });
    return wide(c);
  },

  /** The second opinion comes from another AI, so it is another Rex. */
  second(s, w, c) {
    const at = c.still ? 0.4 : 0.5 - 0.5 * cos(c.t * 0.8), y = 2 + at * 6;
    wall(s, w, (i, p) => {
      const b = slot(i), near = b[2] > 2 ? exp(-((b[1] - y) ** 2 + (b[0] - (X - 2)) ** 2) / 14) : 0;
      const own = p ? mended(c, p) : { color: tone(i), glow: 0 };
      return { color: mix(own.color, HUE.cream, near * 0.5), glow: own.glow + near * 0.3 };
    });
    rex(s, REXX + 0.8, 0, 3.4, {
      ...idle(c), other: true, lean: -0.05, head: -0.12 + at * 0.2, arm: -0.1 + at * 0.45, holds: () => lens(s, -0.25 + at * 0.6, 3.2),
    });
    return wide(c);
  },

  /** He stamps, the wall shakes, and the lamps are lit once the tests passed. */
  test(s, w, c) {
    const beat = c.still ? 0.9 : (c.t * 0.62) % 1, landed = beat >= 0.42, land = landed ? beat - 0.42 : 1;
    const up = landed ? 0 : sin((beat / 0.42) * PI) * 3.4, jolt = c.still || !landed ? 0 : exp(-land * 9);
    wall(s, w, (i, p) => {
      const lift = jolt * (0.35 + 0.5 * layerOf(i)) * abs(sin(land * 40 + i)), own = p && mended(c, p);
      return own ? { lift, color: own.color, glow: own.glow * 0.6 } : { lift };
    });
    if (landed && land < 0.34 && !c.still) {
      for (let i = 0; i < 20; i += 1) {
        const a = (i / 20) * PI * 2, r = 3 + land * 30;
        const look = { r: 0.2, yaw: -a + PI / 2, as: "ghost" as const, alpha: 0.9 * (1 - land / 0.34) };
        s.box(REXX + cos(a) * r, 0.35, sin(a) * r * 0.42, 1.1, 0.5, 0.5, HUE.fresh, look);
      }
    }
    for (let i = 0; i < LAMPS; i += 1) {
      const lit = i < w.lamps, a = c.age(`lamp-${i}`, lit), x = -15.4 + i * 2.8;
      s.box(x, 0.35, 6, 1.5, 0.7, 1.5, HUE.deep, { r: 0.3 });
      s.ball(x, 1.2, 6, 1.4 + (lit ? 0.7 * exp(-a * 5) : 0), lit ? HUE.fresh : HUE.dark, { glow: lit ? 0.85 : 0 });
      if (lit) s.ball(x, 1.2, 6, 3.6, HUE.teal, { as: "glow", alpha: 0.32 });
    }
    rex(s, REXX, up, 0, {
      ...idle(c), hat: true, lean: up ? 0.12 : -0.06 * jolt, head: up ? 0.2 : -0.12 * jolt, jaw: up ? 0.45 : 0.1, arm: up ? 0.9 : 0.1,
      tail: 0.3 * sin(c.t * 5),
    });
    if (!c.still && landed) {
      const burst = { reach: 7, life: 0.55, size: 0.5, gravity: 5 };
      spark(s, [REXX, 0.4, 2], land / 0.62, 9, [HUE.pale, HUE.steel, HUE.teal], burst);
    }
    return wide(c, { at: [0.6, 8.3, 0], tall: 31 });
  },

  /** Saved: a flag on top, so there is always a way back to here. */
  save(s, w, c) {
    const up = c.still ? 1 : back((c.since - 0.5) / 0.7), glow = c.still || c.since <= 0.9 ? 0 : 0.8 * exp(-max(0, c.since - 1) * 1.6);
    wall(s, w, (i) => ({ color: mix(tone(i), HUE.fresh, glow * 0.7), glow: glow * 0.5 }));
    flag(s, X, TOP, 0, c.t, up);
    if (!c.still) {
      spark(s, [X, TOP + 1, 0], c.since - 1, 12, [HUE.fresh, HUE.hat, HUE.pale, HUE.rex], { reach: 7, life: 1, size: 0.6 });
    }
    rex(s, REXX, 0, 0, {
      ...idle(c), hat: true, head: 0.16, jaw: 0.14, arm: 0.95 + 0.12 * sin(c.t * 5), tail: 0.32 * sin(c.t * 5),
    });
    return wide(c, { at: [0.6, 6.9, 0], tall: 28.5 });
  },

  ready(s, w, c) {
    const hop = c.still ? 0 : max(0, sin(c.t * 4.2)) * 2.4;
    wall(s, w, (i) => ({ color: mix(tone(i), HUE.fresh, 0.25 + 0.2 * sin(c.t * 2 - layerOf(i))), glow: 0.12 }));
    flag(s, X, TOP, 0, c.t, 1);
    if (!c.still) {
      for (let k = 0; k < 3; k += 1) {
        const at = c.t * 0.5 + k / 3, from: Vec = [X - 9 + k * 9, 16, -2 + k * 2];
        const burst = { reach: 8, life: 1.7, size: 0.7, gravity: 6, seed: floor(at) * 1.7 + k };
        spark(s, from, (at % 1) * 1.9, 12, [HUE.fresh, HUE.hat, HUE.rex, HUE.alarm], burst);
      }
    }
    rex(s, REXX, hop, 0, {
      ...idle(c), hat: true, head: 0.2, jaw: 0.4, arm: 1 + 0.25 * sin(c.t * 8.4), tail: 0.4 * sin(c.t * 8.4),
    });
    return wide(c, { at: [0.6, 7.3, 0], tall: 29.5 });
  },

  /** Paused: what is built stays built. */
  asleep(s, w, c) {
    const breath = 0.5 + 0.5 * sin(c.t * 1.3);
    for (let i = 0; i < BRICKS; i += 1) {
      if (i < w.laid) brick(s, slot(i), mix(tone(i), HUE.dark, 0.35));
      else if (layerOf(i) === layerOf(w.laid)) brick(s, slot(i), HUE.block, { ghost: 0.14 });
    }
    rex(s, REXX, 0, 0, {
      hat: true, blink: 1, head: -0.42 - 0.03 * breath, lean: -0.1 - 0.02 * breath, arm: -0.35, tail: 0.05 * sin(c.t * 0.8),
    });
    for (let i = 0; i < 3; i += 1) {
      const a = c.still ? 0.2 + i * 0.3 : (c.t * 0.28 + i / 3) % 1, scale = (0.35 + a * 0.6) * hold(a * 6) * hold((1 - a) * 4);
      s.at(REXX + 8 + a * 4 + sin(a * 6) * 0.6, 13 + a * 8, 0, { scale, roll: 0.15 * sin(a * 7) }, () => {
        // the letter z, in three strokes
        for (const y of [1.6, -1.6]) s.box(0, y, 0, 3.4, 0.8, 0.8, HUE.pale, { r: 0.2 });
        s.box(0, 0, 0, 0.8, 4, 0.8, HUE.pale, { r: 0.2, roll: -0.72 });
      });
    }
    return wide(c);
  },

  /** Waiting to begin: the plan is there, nothing is laid. */
  waiting(s, _, c) {
    for (let i = 0; i < BRICKS; i += 1) brick(s, slot(i), HUE.block, { ghost: 0.2 + 0.06 * sin(c.t * 1.4 - layerOf(i)) });
    rex(s, REXX, 0, 0, { ...idle(c), hat: true, head: 0.06 + 0.06 * sin(c.t * 0.7), arm: 0.05, lean: 0.02 });
    return wide(c);
  },
};
