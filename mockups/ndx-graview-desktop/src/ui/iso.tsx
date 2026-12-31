import { heightOf, toIso } from "@graview/core/scene";
import type { CSSProperties, ReactNode } from "react";

/*
 * THE ISOMETRIC BOX EVERY PICTURE HERE IS MADE OF, on Graview's own lattice
 * (`toIso`), so a block on the product map leans exactly as one in Graview's
 * city does.
 */
export type Point = readonly [number, number];
export const at = (x: number, y: number, z = 0, cell = 40): Point => {
  const p = toIso(x, y, cell);
  return [p.x, p.y - z];
};
export const pts = (list: readonly Point[]) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
export const tall = (id: string) => heightOf(id);

/** The three faces you see of a box standing at (x, y), w by d, z tall, from the ground at `from`. */
export function faces(x: number, y: number, w: number, d: number, z: number, from = 0, cell = 40) {
  return {
    left: [at(x, y + d, from, cell), at(x + w, y + d, from, cell), at(x + w, y + d, from + z, cell), at(x, y + d, from + z, cell)] as Point[],
    right: [at(x + w, y, from, cell), at(x + w, y + d, from, cell), at(x + w, y + d, from + z, cell), at(x + w, y, from + z, cell)] as Point[],
    roof: [at(x, y, from + z, cell), at(x + w, y, from + z, cell), at(x + w, y + d, from + z, cell), at(x, y + d, from + z, cell)] as Point[],
  };
}
export function Box({ x, y, w, d, z, from = 0, hue, look = "solid", className, style, cell = 40, children }: { x: number; y: number; w: number; d: number; z: number; from?: number; hue: string; look?: "solid" | "ghost"; className?: string; style?: CSSProperties; cell?: number; children?: ReactNode }) {
  const f = faces(x, y, w, d, z, from, cell);
  return (
    <g className={`iso ${look} hue-${hue} ${className ?? ""}`} {...(style ? { style } : {})}>
      <polygon className="left" points={pts(f.left)} />
      <polygon className="right" points={pts(f.right)} />
      <polygon className="roof" points={pts(f.roof)} />
      {children}
    </g>
  );
}

/** Lit windows up a wall: rows that fit the height, so a tall block reads as a building. */
export function Windows({ x, y, w, d, z, side, cell = 40 }: { x: number; y: number; w: number; d: number; z: number; side: "left" | "right"; cell?: number }) {
  const rows = Math.max(0, Math.floor((z - 8) / 11));
  const panes: ReactNode[] = [];
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < 2; c += 1) {
    const a = 0.18 + c * 0.38, b = a + 0.24, low = 6 + r * 11, high = low + 5;
    const p = (t: number, h: number) => (side === "left" ? at(x + w * t, y + d, h, cell) : at(x + w, y + d * (1 - t), h, cell));
    panes.push(<polygon key={`${r}-${c}`} className="pane" points={pts([p(a, low), p(b, low), p(b, high), p(a, high)])} />);
  }
  return <g aria-hidden="true">{panes}</g>;
}
