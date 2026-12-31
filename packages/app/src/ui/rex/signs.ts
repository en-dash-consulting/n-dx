import type { Camera, Light } from "./gl.js";
import { HUE } from "./rex.js";
import { SCENES } from "./scenes.js";
import type { Set3D, Vec } from "./set.js";
import { drill, flag, lens, wrench } from "./tools.js";
import { ground, mix, type Cue, type Work } from "./wall.js";

/* THE SMALL PICTURES ON THE ROW OF STAGES: only the tool or the thing, never Rex. One for each stage. */
export type Sign = "look" | "build" | "review" | "fix" | "check" | "second" | "test" | "save";

const { sin, floor } = Math;
const BLOCKS: Vec[] = [
  [-1.7, -2.6, -1.7], [1.7, -2.6, -1.7], [-1.7, -2.6, 1.7], [1.7, -2.6, 1.7], [-1.7, 0.7, -1.7], [1.7, 0.7, -1.7], [-1.7, 0.7, 1.7],
];

const SIGNS: Record<Sign, (s: Set3D, c: Cue) => void> = {
  look: (s, c) => s.at(-3.6, -2.7, 0, { yaw: 0.35 * sin(c.t * 0.9) }, () => lens(s, 0.75, 3.1)),
  build(s, c) {
    const up = c.still ? 0 : 0.5 + 0.5 * sin(c.t * 3.4);
    for (const [x, y, z] of BLOCKS) s.box(x, y, z, 3.2, 3.2, 3.2, y > 0 ? HUE.block : HUE.deep, { r: 0.35 });
    s.box(1.7, 1 + up * 2, 1.7, 3.2, 3.2, 3.2, HUE.fresh, { r: 0.35, glow: 0.3 });
  },
  review(s, c) {
    for (const x of [-2.6, 2.6]) s.box(x, -3, 0, 2.6, 3.4, 5.4, HUE.block, { r: 0.35 });
    s.box(0, -4.2, 0, 2.6, 1, 5.4, HUE.deep, { r: 0.3 });
    s.box(2.6, -2.9, 2.2, 2.2, 1.4, 1.2, HUE.alarm, { r: 0.2, glow: 0.6 });
    drill(s, 0, -3.6 + (c.still ? 0 : 0.35 * sin(c.t * 3)), 0, c.still ? 0.4 : c.t * 9, "going", 5.4);
  },
  fix: (s, c) => s.at(-3, -2.6, 0, { roll: c.still ? 0 : 0.14 * sin(c.t * 4.4) }, () => wrench(s, 0.75)),
  check(s, c) {
    s.box(1, -0.4, -1.4, 5.4, 5.4, 3, HUE.fresh, { r: 0.4, glow: 0.25 });
    s.at(-4.2, -3.4, 1.4, { yaw: 0.25 * sin(c.t * 0.9) }, () => lens(s, 0.7, 2.4));
  },
  second: (s, c) => s.at(-3.6, -2.7, 0, { yaw: 0.35 * sin(c.t * 0.9) }, () => lens(s, 0.75, 3.1, HUE.other)),
  test(s, c) {
    for (let i = 0; i < 9; i += 1) {
      const x = ((i % 3) - 1) * 3.1, y = (1 - floor(i / 3)) * 3.1, lit = c.still ? 1 : 0.5 + 0.5 * sin(c.t * 2.4 - i * 0.7);
      s.box(x, y, -0.6, 2.9, 2.9, 1.4, HUE.deep, { r: 0.35 });
      s.ball(x, y, 0.4, 1.9, mix(HUE.dark, HUE.fresh, 0.35 + 0.65 * lit), { glow: 0.2 + 0.7 * lit });
    }
  },
  save(s, c) {
    s.box(-0.4, -3.4, 0, 6.6, 2.8, 5, HUE.block, { r: 0.4 });
    flag(s, -2, -2, 0, c.still ? 1 : c.t, 1, 7.4);
  },
};

export type What = { work: Work } | { sign: Sign };

/** Puts one frame of a scene or a sign on the set, and says where to look at it from. */
export function play(what: What, s: Set3D, c: Cue): { cam: Camera; light: Light } {
  s.begin();
  let cam: Camera;
  if ("sign" in what) {
    SIGNS[what.sign](s, c);
    cam = { at: [0, 0, 0], yaw: 0.5 + c.tilt[0] * 0.5, pitch: 0.36 - c.tilt[1] * 0.3, wide: 12.4, tall: 12.4 };
  } else {
    cam = SCENES[what.work.act](s, what.work, c);
    ground(s);
  }
  s.end();
  // A sign floats, so its floor is far below what can be seen.
  return { cam, light: { floor: "sign" in what ? -60 : -2.3, shade: 0.42, dim: "work" in what && what.work.act === "asleep" ? 0.72 : 1 } };
}
