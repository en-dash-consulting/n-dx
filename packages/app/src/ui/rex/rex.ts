import { ink, type Set3D, type Turn } from "./set.js";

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

/** The colors of the logo and of what he works with. They are his own in dark and in light. */
export const HUE = {
  rex: ink("#6c41f0"), teal: ink("#00e5b9"), block: ink("#6b74e8"), deep: ink("#4a51b8"), fresh: ink("#5fe3bd"),
  alarm: ink("#ff7a45"), hat: ink("#ffb52e"), steel: ink("#c7c4cf"), pale: ink("#f2f2fa"), dark: ink("#10142e"),
  other: ink("#e88a2a"), cream: ink("#ffe3b0"), wood: ink("#b0713f"),
};

type Part = "head" | "jaw" | "body" | "tail" | "arm" | "near" | "far";
function partAt(row: number, col: number, teal: boolean): Part {
  if (row === 14) return col < 8 ? "near" : "far";
  if (row >= 7 && row <= 9 && col >= 12) return "arm";
  if ((row === 5 || row === 6) && teal && col > 6) return "jaw";
  if (row <= 6) return "head";
  return col < 5 ? "tail" : "body";
}
function depthOf(part: Part, row: number, col: number): number {
  switch (part) {
    case "arm": return 1.6;
    case "near": case "far": return 3;
    case "tail": return 1.4 + col * 0.75;
    case "jaw": return 4.6;
    case "head": return row === 0 ? 4 : col > 12 ? 5 : 6;
    default: return row === 7 ? 5 : 6;
  }
}
const CELLS = REX.flatMap((line, row) => [...line].flatMap((c, col) => {
  if (c === ".") return [];
  const teal = c === "G", part = partAt(row, col, teal);
  return [{ x: col - 7.5, y: 14.5 - row, teal, part, deep: depthOf(part, row, col) }];
}));
const HINGE: Record<Part, [number, number]> = {
  head: [-1, 8], jaw: [-1.5, 9.5], body: [0, 0], tail: [-3, 3], arm: [4, 6.8], near: [-2, 1], far: [3, 1],
};

export interface Pose {
  turn?: Turn;
  scale?: number;
  head?: number;
  jaw?: number;
  arm?: number;
  tail?: number;
  lean?: number;
  /** 1 is shut. */
  blink?: number;
  hat?: boolean;
  /** The lamp on his hat. */
  lamp?: number;
  /** Another AI, in other colors. */
  other?: boolean;
  /** Drawn at the end of his arm, with the hand at the origin. */
  holds?: () => void;
}

export function rex(s: Set3D, x: number, y: number, z: number, p: Pose = {}) {
  const skin = p.other ? HUE.other : HUE.rex, belly = p.other ? HUE.cream : HUE.teal;
  const cells = (part: Part) => {
    const [hx, hy] = HINGE[part];
    for (const c of CELLS) {
      if (c.part === part) s.box(c.x - hx, c.y - hy, 0, 1.01, 1.01, c.deep, c.teal ? belly : skin, { r: 0.13, as: "cells" });
    }
  };
  const limb = (part: Part, dz: number, roll: number, yaw: number, more?: () => void) => {
    const [hx, hy] = HINGE[part];
    s.at(hx, hy, dz, { roll, yaw }, () => {
      cells(part);
      more?.();
    });
  };
  const upper = () => {
    limb("body", 0, 0, 0);
    limb("tail", 0, 0, p.tail ?? 0);
    limb("arm", -2.7, (p.arm ?? 0) * 0.6, 0);
    limb("arm", 2.9, p.arm ?? 0, 0, p.holds ? () => s.at(3, -0.6, 0.4, {}, p.holds!) : undefined);
    limb("head", 0, p.head ?? 0, 0, () => {
      face(s, p, () => cells("jaw"));
      if (p.hat) hat(s, p.lamp ?? 0);
    });
  };
  s.at(x, y, z, { ...p.turn, scale: p.scale ?? 1 }, () => {
    limb("near", 1.6, 0, 0);
    limb("far", -1.4, 0, 0);
    s.at(0, 1, 0, { roll: p.lean ?? 0 }, () => s.at(0, -1, 0, {}, upper));
  });
}

/** His mouth and his eyes, around the head's hinge. */
function face(s: Set3D, { blink = 0, jaw = 0, other }: Pose, drawJaw: () => void) {
  const [hx, hy] = HINGE.head, open = 1 - blink;
  // the mouth's dark inside, then the jaw that opens in front of it
  s.box(3, 1.1, 0, 7, 1.4, 4, HUE.dark, { r: 0.1 });
  s.at(HINGE.jaw[0] - hx, HINGE.jaw[1] - hy, 0, { roll: -jaw }, drawJaw);
  // the pixel the logo leaves out: his eye
  s.box(0.5 - hx, 12.5 - hy, 0, 1.02, 1.02, 5.7, HUE.dark, { r: 0.05 });
  for (const side of [1, -1]) {
    if (open > 0.1) s.box(0.75 - hx, 12.72 - hy, side * 2.88, 0.42, 0.42 * open, 0.12, HUE.pale, { r: 0.05, glow: 1 });
    else s.box(0.5 - hx, 12.2 - hy, side * 2.9, 1, 0.22, 0.12, other ? HUE.other : HUE.rex, { r: 0.05 });
  }
}

function hat(s: Set3D, lamp: number) {
  const [hx, hy] = HINGE.head;
  s.box(2.3 - hx, 15.2 - hy, 0, 8.8, 0.7, 6.6, HUE.hat, { r: 0.3 });
  s.box(1.6 - hx, 16.3 - hy, 0, 6.6, 1.8, 5.8, HUE.hat, { r: 0.6 });
  s.box(1.5 - hx, 17.6 - hy, 0, 5, 1.2, 4.4, HUE.hat, { r: 0.55 });
  s.box(1.5 - hx, 17.8 - hy, 0, 5.4, 1.2, 1.1, HUE.pale, { r: 0.4 });
  if (!lamp) return;
  s.box(5.2 - hx, 16.1 - hy, 0, 0.8, 1.5, 1.5, HUE.steel, { r: 0.3 });
  s.ball(5.8 - hx, 16.1 - hy, 0, 1.1, HUE.pale, { glow: lamp });
  s.ball(6.4 - hx, 16.1 - hy, 0, 4.4, HUE.hat, { as: "glow", alpha: 0.55 * lamp });
}
