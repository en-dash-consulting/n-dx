/*
 * WHAT IS ON STAGE IN ONE FRAME. Everything Rex stands on, holds or builds is
 * a rounded box, so a scene is a list of boxes, laid out here as the numbers
 * the studio (gl.ts) draws them from.
 */
export type Vec = [number, number, number];
type Quat = [number, number, number, number];
export interface Turn { yaw?: number; pitch?: number; roll?: number; scale?: number }
export interface Look {
  /** How round its edges are. */
  r?: number;
  glow?: number;
  alpha?: number;
  /** "cells" is one long box that reads as a row of cells. */
  as?: "solid" | "ghost" | "glow" | "cells";
  roll?: number;
  yaw?: number;
  pitch?: number;
}

/** Numbers for each box, and the most boxes there can be. */
export const STRIDE = 17, MOST = 1400;
const AS = { solid: 0, ghost: 1, glow: 2, cells: 3 } as const;
const { sin, cos, min } = Math;

const mul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const turned = ([x, y, z, w]: Quat, v: Vec): Vec => {
  const cx = y * v[2] - z * v[1] + w * v[0], cy = z * v[0] - x * v[2] + w * v[1], cz = x * v[1] - y * v[0] + w * v[2];
  return [v[0] + 2 * (y * cz - z * cy), v[1] + 2 * (z * cx - x * cz), v[2] + 2 * (x * cy - y * cx)];
};
const spin = ({ yaw = 0, pitch = 0, roll = 0 }: Turn): Quat => mul(
  mul([0, sin(yaw / 2), 0, cos(yaw / 2)], [sin(pitch / 2), 0, 0, cos(pitch / 2)]),
  [0, 0, sin(roll / 2), cos(roll / 2)],
);

/** "#6c41f0" as light, not as a screen value. */
export const ink = (hex: string): Vec => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2) as Vec;

/** `at` moves everything drawn inside it. */
export class Set3D {
  data = new Float32Array(MOST * STRIDE);
  /** Solid boxes, and see-through ones after them. */
  n = 0;
  clear = 0;
  private p: Vec = [0, 0, 0];
  private q: Quat = [0, 0, 0, 1];
  private s = 1;
  private see: number[] = [];

  begin() {
    this.n = 0;
    this.see.length = 0;
    this.p = [0, 0, 0];
    this.q = [0, 0, 0, 1];
    this.s = 1;
  }

  at(x: number, y: number, z: number, turn: Turn, draw: () => void) {
    const { p, q, s } = this, v = turned(q, [x * s, y * s, z * s]);
    this.p = [p[0] + v[0], p[1] + v[1], p[2] + v[2]];
    this.q = mul(q, spin(turn));
    this.s = s * (turn.scale ?? 1);
    draw();
    this.p = p;
    this.q = q;
    this.s = s;
  }

  /** A box centered on (x, y, z), w wide, h high and d deep. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: Vec, look: Look = {}) {
    const { r = 0.12, glow = 0, alpha = 1, as = "solid", roll = 0, yaw = 0, pitch = 0 } = look, { p, s } = this;
    if (this.n >= MOST || w <= 0.01 || h <= 0.01 || d <= 0.01 || s <= 0.01) return;
    const v = turned(this.q, [x * s, y * s, z * s]), q = roll || yaw || pitch ? mul(this.q, spin({ roll, yaw, pitch })) : this.q;
    const row = [
      p[0] + v[0], p[1] + v[1], p[2] + v[2], r * s, ...q, (w / 2) * s, (h / 2) * s, (d / 2) * s, alpha, ...color, glow, AS[as],
    ];
    if (as === "ghost" || as === "glow") this.see.push(...row);
    else this.data.set(row, this.n++ * STRIDE);
  }

  ball(x: number, y: number, z: number, size: number, color: Vec, look: Look = {}) {
    this.box(x, y, z, size, size, size, color, { r: size / 2, ...look });
  }

  /** See-through boxes are drawn after the solid ones. */
  end() {
    this.clear = min(this.see.length / STRIDE, MOST - this.n);
    this.data.set(this.see.slice(0, this.clear * STRIDE), this.n * STRIDE);
  }
}
