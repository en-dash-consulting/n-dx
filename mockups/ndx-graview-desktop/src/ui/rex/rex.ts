import { ink, type Set3D, type Turn, type Vec } from "./gl.js";

/*
 * REX, FROM HIS OWN PIXELS. This grid is the one the desktop app's icon is
 * drawn from (packages/desktop/scripts/make-icon.mjs), so seen from the side
 * he is the logo. Here each pixel is given a depth and a body part to move with.
 */
export const REX = [
  ".......PPPPP....",
  ".....PPPPPPPPPPP",
  ".....PPP.PPPPPPP",
  "....PPPPPPPPPPPP",
  "....PPPGPGPPPPPP",
  "....PPGGGGGGGGG.",
  ".....PPGGGGGGG..",
  ".....PPPGPPGPPP.",
  "....PPPPGGGPPPP.",
  "PPPPPPPPPGGGPP..",
  "PPPPPPPPPGGGP...",
  "PPPPPPPGGGGGP...",
  ".PPPPPPPGGGPP...",
  "..PPPPPGGGPPP...",
  "....PPPG.PPGGG..",
] as const;

const { sin, max } = Math;
export const HUE = {
  rex: ink("#6c41f0"), teal: ink("#00e5b9"), block: ink("#6b74e8"), deep: ink("#4a51b8"), fresh: ink("#5fe3bd"), alarm: ink("#ff7a45"), hat: ink("#ffb52e"),
  steel: ink("#c7c4cf"), pale: ink("#f2f2fa"), dark: ink("#10142e"), other: ink("#e88a2a"), cream: ink("#ffe3b0"), wood: ink("#b0713f"),
};

type Part = "head" | "jaw" | "body" | "tail" | "arm" | "near" | "far";
const CELLS = REX.flatMap((row, r) => [...row].flatMap((c, col) => {
  if (c === ".") return [];
  const part: Part = r === 14 ? (col < 8 ? "near" : "far") : r >= 7 && col >= 12 && r <= 9 ? "arm" : (r === 5 || r === 6) && c === "G" && col > 6 ? "jaw" : r <= 6 ? "head" : col < 5 ? "tail" : "body";
  const deep = part === "arm" ? 1.6 : part === "near" || part === "far" ? 3 : part === "tail" ? 1.4 + col * 0.75 : part === "jaw" ? 4.6 : part === "head" ? (r === 0 ? 4 : col > 12 ? 5 : 6) : r === 7 ? 5 : 6;
  return [{ x: col - 7.5, y: 14.5 - r, teal: c === "G", part, deep }];
}));
const HINGE: Record<Part, [number, number]> = { head: [-1, 8], jaw: [-1.5, 9.5], body: [0, 0], tail: [-3, 3], arm: [4, 6.8], near: [-2, 1], far: [3, 1] };

export interface Pose {
  turn?: Turn; scale?: number;
  head?: number; jaw?: number; arm?: number; tail?: number; lean?: number; near?: number; far?: number;
  blink?: number; hat?: boolean; lamp?: number; other?: boolean;
  /** Drawn at the end of his arm, with the hand at the origin. */
  holds?: () => void;
}

export function rex(s: Set3D, x: number, y: number, z: number, p: Pose = {}) {
  const skin = p.other ? HUE.other : HUE.rex, belly = p.other ? HUE.cream : HUE.teal;
  const limb = (part: Part, dz: number, roll: number, yaw: number, more?: () => void) => {
    const [hx, hy] = HINGE[part];
    s.at(hx, hy, dz, { roll, yaw }, () => {
      for (const c of CELLS) if (c.part === part) s.box(c.x - hx, c.y - hy, 0, 1.01, 1.01, c.deep, c.teal ? belly : skin, { r: 0.13, as: "cells" });
      more?.();
    });
  };
  s.at(x, y, z, { ...p.turn, scale: p.scale ?? 1 }, () => {
    limb("near", 1.6, 0, 0); limb("far", -1.4, 0, 0);
    s.at(0, 1, 0, { roll: p.lean ?? 0 }, () => s.at(0, -1, 0, {}, () => {
      limb("body", 0, 0, 0);
      limb("tail", 0, 0, p.tail ?? 0);
      limb("arm", -2.7, (p.arm ?? 0) * 0.6, 0);
      limb("arm", 2.9, p.arm ?? 0, 0, p.holds ? () => s.at(3, -0.6, 0.4, { roll: 0 }, p.holds!) : undefined);
      limb("head", 0, p.head ?? 0, 0, () => {
        const [hx, hy] = HINGE.head, open = 1 - (p.blink ?? 0);
        // the mouth's dark inside, then the jaw that opens in front of it
        s.box(3, 1.1, 0, 7, 1.4, 4, HUE.dark, { r: 0.1 });
        s.at(HINGE.jaw[0] - hx, HINGE.jaw[1] - hy, 0, { roll: -(p.jaw ?? 0) }, () => { for (const c of CELLS) if (c.part === "jaw") s.box(c.x - HINGE.jaw[0], c.y - HINGE.jaw[1], 0, 1.01, 1.01, c.deep, belly, { r: 0.13, as: "cells" }); });
        // the pixel the logo leaves out: his eye
        s.box(0.5 - hx, 12.5 - hy, 0, 1.02, 1.02, 5.7, HUE.dark, { r: 0.05 });
        for (const side of [1, -1]) if (open > 0.1) s.box(0.75 - hx, 12.72 - hy, side * 2.88, 0.42, 0.42 * open, 0.12, HUE.pale, { r: 0.05, glow: 1 });
        else s.box(0.5 - hx, 12.2 - hy, side * 2.9, 1, 0.22, 0.12, skin, { r: 0.05 });
        if (p.hat) {
          s.box(2.3 - hx, 15.2 - hy, 0, 8.8, 0.7, 6.6, HUE.hat, { r: 0.3 }); s.box(1.6 - hx, 16.3 - hy, 0, 6.6, 1.8, 5.8, HUE.hat, { r: 0.6 }); s.box(1.5 - hx, 17.6 - hy, 0, 5, 1.2, 4.4, HUE.hat, { r: 0.55 });
          s.box(1.5 - hx, 17.8 - hy, 0, 5.4, 1.2, 1.1, HUE.pale, { r: 0.4 });
          if (p.lamp) { s.box(5.2 - hx, 16.1 - hy, 0, 0.8, 1.5, 1.5, HUE.steel, { r: 0.3 }); s.ball(5.8 - hx, 16.1 - hy, 0, 1.1, HUE.pale, { glow: p.lamp }); s.ball(6.4 - hx, 16.1 - hy, 0, 4.4, HUE.hat, { as: "glow", alpha: 0.55 * p.lamp }); }
        }
      });
    }));
  });
}

/* ------------------------------------------------------------ his tools */

export function hammer(s: Set3D, roll: number) {
  s.at(0, 0, 0, { roll }, () => { s.box(3.4, 0, 0, 8, 0.8, 0.8, HUE.wood, { r: 0.25 }); s.box(7.4, 0, 0, 2.2, 5, 2.6, HUE.steel, { r: 0.35 }); s.box(7.4, -2.6, 0, 2.6, 0.7, 3, HUE.pale, { r: 0.25 }); });
}
/** Hench's wrench, as his logo draws it: steel, a pale edge, and a teal face with two eyes. */
export function wrench(s: Set3D, roll: number) {
  s.at(0, 0, 0, { roll }, () => {
    s.box(2.6, 0, 0, 7.6, 1.5, 1.1, HUE.steel, { r: 0.3 }); s.box(2.6, 0.55, 0.1, 5.4, 0.35, 1.2, HUE.pale, { r: 0.1 });
    s.box(-1.2, 0, 0, 1.8, 2.2, 1.2, HUE.steel, { r: 0.4 }); s.box(-1.2, 0, 0, 0.8, 0.9, 1.35, HUE.dark, { r: 0.15 });
    s.box(7.2, 0, 0, 2.6, 3.6, 1.5, HUE.steel, { r: 0.4 }); s.box(9.2, 1.9, 0, 3.2, 1.3, 1.5, HUE.steel, { r: 0.35 }); s.box(9, -1.9, 0, 2.8, 1.3, 1.5, HUE.steel, { r: 0.35 }); s.box(9.4, 2.6, 0, 2.2, 0.4, 1.4, HUE.pale, { r: 0.15 });
    s.box(7.1, 0, 0, 1.9, 2.1, 1.8, HUE.teal, { r: 0.25, glow: 0.25 }); for (const y of [0.45, -0.45]) s.box(7.3, y, 0.92, 0.4, 0.4, 0.1, HUE.pale, { r: 0.05, glow: 1 });
  });
}
export function lens(s: Set3D, roll: number, size = 3) {
  s.at(0, 0, 0, { roll }, () => {
    s.box(1.6, 0, 0, 4.4, 0.8, 0.8, HUE.wood, { r: 0.3 });
    const at = 3.6 + size; for (let i = 0; i < 14; i += 1) { const a = (i / 14) * Math.PI * 2; s.box(at + Math.cos(a) * size, sin(a) * size, 0, 0.75, 1.5, 0.9, HUE.steel, { r: 0.3, roll: a }); }
    s.ball(at, 0, 0, size * 1.9, HUE.fresh, { as: "glow", alpha: 0.5 });
  });
}
/** A drill standing on its point at (x, y): the bit turns, and its lamp says whether it is still going. */
export function drill(s: Set3D, x: number, y: number, z: number, turn: number, how: "going" | "done" | "stuck", bit = 5) {
  s.at(x, y, z, {}, () => {
    const rings = 6; for (let i = 0; i < rings; i += 1) { const k = (i + 0.6) / rings, wide = 0.35 + k * 1.5; s.box(0, (i + 0.5) * (bit / rings), 0, wide, bit / rings + 0.02, wide, i % 2 ? HUE.steel : HUE.pale, { r: 0.1, yaw: turn + i * 0.62 }); }
    s.box(0, bit + 0.9, 0, 2.3, 1.9, 2.3, HUE.dark, { r: 0.4 }); s.box(0, bit + 0.9, 0, 2.5, 0.6, 2.5, how === "done" ? HUE.teal : how === "stuck" ? HUE.steel : HUE.hat, { r: 0.25, glow: how === "stuck" ? 0 : 0.7 + 0.2 * sin(turn * 0.4) });
    s.box(0, bit + 2.3, 0, 4.2, 0.6, 0.7, HUE.steel, { r: 0.28 });
  });
}
export function flag(s: Set3D, x: number, y: number, z: number, t: number, up: number, tall = 7) {
  if (up <= 0) return;
  s.at(x, y, z, {}, () => {
    s.box(0, (tall * up) / 2, 0, 0.45, tall * up, 0.45, HUE.pale, { r: 0.2 }); s.ball(0, tall * up, 0, 0.9, HUE.hat, { glow: 0.4 });
    for (let i = 0; i < 6; i += 1) { const lag = sin(t * 4 - i * 0.8) * 0.13 * i; s.box(0.75 + i * 0.82, max(0.5, tall * up - 1.7) + lag, lag * 1.6, 0.86, 2.7 - i * 0.12, 0.5, HUE.teal, { r: 0.12, glow: 0.22 }); }
  });
}
export const spark = (s: Set3D, x: number, y: number, z: number, age: number, n: number, colors: Vec[], { reach = 4, life = 0.7, size = 0.5, gravity = 7, seed = 0 } = {}) => {
  if (age < 0 || age > life) return;
  for (let i = 0; i < n; i += 1) {
    const a = i * 2.39996 + seed, up = 0.5 + 0.5 * sin(i * 7.1 + seed), go = reach * (1 - Math.exp(-4 * age)) * (0.6 + 0.4 * sin(i * 3.3));
    const w = size * (1 - (age / life) ** 2); s.box(x + Math.cos(a) * go, y + go * up * 1.3 - gravity * age * age, z + sin(a) * go * 0.7, w, w, w, colors[i % colors.length]!, { r: 0.08, glow: 0.5, yaw: a + age * 6, roll: age * 5 });
  }
};
