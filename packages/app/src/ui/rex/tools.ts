import { HUE } from "./rex.js";
import type { Set3D, Vec } from "./set.js";

/* What Rex works with. A tool he holds is drawn from his hand, which is at the origin. */

const { sin, cos, exp, max, PI } = Math;

export function hammer(s: Set3D, roll: number) {
  s.at(0, 0, 0, { roll }, () => {
    s.box(3.4, 0, 0, 8, 0.8, 0.8, HUE.wood, { r: 0.25 });
    s.box(7.4, 0, 0, 2.2, 5, 2.6, HUE.steel, { r: 0.35 });
    s.box(7.4, -2.6, 0, 2.6, 0.7, 3, HUE.pale, { r: 0.25 });
  });
}

/** The wrench of n-dx's own logo: steel, a pale edge, and a teal face with two eyes. */
export function wrench(s: Set3D, roll: number) {
  s.at(0, 0, 0, { roll }, () => {
    s.box(2.6, 0, 0, 7.6, 1.5, 1.1, HUE.steel, { r: 0.3 });
    s.box(2.6, 0.55, 0.1, 5.4, 0.35, 1.2, HUE.pale, { r: 0.1 });
    s.box(-1.2, 0, 0, 1.8, 2.2, 1.2, HUE.steel, { r: 0.4 });
    s.box(-1.2, 0, 0, 0.8, 0.9, 1.35, HUE.dark, { r: 0.15 });
    s.box(7.2, 0, 0, 2.6, 3.6, 1.5, HUE.steel, { r: 0.4 });
    s.box(9.2, 1.9, 0, 3.2, 1.3, 1.5, HUE.steel, { r: 0.35 });
    s.box(9, -1.9, 0, 2.8, 1.3, 1.5, HUE.steel, { r: 0.35 });
    s.box(9.4, 2.6, 0, 2.2, 0.4, 1.4, HUE.pale, { r: 0.15 });
    s.box(7.1, 0, 0, 1.9, 2.1, 1.8, HUE.teal, { r: 0.25, glow: 0.25 });
    for (const y of [0.45, -0.45]) s.box(7.3, y, 0.92, 0.4, 0.4, 0.1, HUE.pale, { r: 0.05, glow: 1 });
  });
}

export function lens(s: Set3D, roll: number, size = 3, rim: Vec = HUE.steel) {
  const at = 3.6 + size;
  s.at(0, 0, 0, { roll }, () => {
    s.box(1.6, 0, 0, 4.4, 0.8, 0.8, HUE.wood, { r: 0.3 });
    for (let i = 0; i < 14; i += 1) {
      const a = (i / 14) * PI * 2;
      s.box(at + cos(a) * size, sin(a) * size, 0, 0.75, 1.5, 0.9, rim, { r: 0.3, roll: a });
    }
    s.ball(at, 0, 0, size * 1.9, HUE.fresh, { as: "glow", alpha: 0.5 });
  });
}

export type Drilling = "going" | "done" | "stuck";
const LAMP: Record<Drilling, Vec> = { going: HUE.hat, done: HUE.teal, stuck: HUE.steel };
/** A drill standing on its point at (x, y): the bit turns, and its lamp says whether it is still going. */
export function drill(s: Set3D, x: number, y: number, z: number, turn: number, how: Drilling, bit = 5) {
  const rings = 6;
  s.at(x, y, z, {}, () => {
    for (let i = 0; i < rings; i += 1) {
      const wide = 0.35 + ((i + 0.6) / rings) * 1.5, color = i % 2 ? HUE.steel : HUE.pale;
      s.box(0, (i + 0.5) * (bit / rings), 0, wide, bit / rings + 0.02, wide, color, { r: 0.1, yaw: turn + i * 0.62 });
    }
    s.box(0, bit + 0.9, 0, 2.3, 1.9, 2.3, HUE.dark, { r: 0.4 });
    s.box(0, bit + 0.9, 0, 2.5, 0.6, 2.5, LAMP[how], { r: 0.25, glow: how === "stuck" ? 0 : 0.7 + 0.2 * sin(turn * 0.4) });
    s.box(0, bit + 2.3, 0, 4.2, 0.6, 0.7, HUE.steel, { r: 0.28 });
  });
}

/** `up` is how far it is raised, from 0 to 1. */
export function flag(s: Set3D, x: number, y: number, z: number, t: number, up: number, tall = 7) {
  if (up <= 0) return;
  s.at(x, y, z, {}, () => {
    s.box(0, (tall * up) / 2, 0, 0.45, tall * up, 0.45, HUE.pale, { r: 0.2 });
    s.ball(0, tall * up, 0, 0.9, HUE.hat, { glow: 0.4 });
    for (let i = 0; i < 6; i += 1) {
      const lag = sin(t * 4 - i * 0.8) * 0.13 * i, high = max(0.5, tall * up - 1.7) + lag;
      s.box(0.75 + i * 0.82, high, lag * 1.6, 0.86, 2.7 - i * 0.12, 0.5, HUE.teal, { r: 0.12, glow: 0.22 });
    }
  });
}

export interface Burst { reach?: number; life?: number; size?: number; gravity?: number; seed?: number }
/** `n` bits that fly from (x, y, z), `age` seconds after they left. */
export function spark(s: Set3D, [x, y, z]: Vec, age: number, n: number, colors: Vec[], burst: Burst = {}) {
  const { reach = 4, life = 0.7, size = 0.5, gravity = 7, seed = 0 } = burst;
  if (age < 0 || age > life) return;
  const w = size * (1 - (age / life) ** 2), out = reach * (1 - exp(-4 * age));
  for (let i = 0; i < n; i += 1) {
    const a = i * 2.39996 + seed, up = 0.5 + 0.5 * sin(i * 7.1 + seed), go = out * (0.6 + 0.4 * sin(i * 3.3));
    const color = colors[i % colors.length]!, look = { r: 0.08, glow: 0.5, yaw: a + age * 6, roll: age * 5 };
    s.box(x + cos(a) * go, y + go * up * 1.3 - gravity * age * age, z + sin(a) * go * 0.7, w, w, w, color, look);
  }
}
