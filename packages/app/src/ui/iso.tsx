import { toIso } from "@graview/core/scene";

/*
 * THE ISOMETRIC BOX EVERY PICTURE HERE IS MADE OF, on Graview's own lattice
 * (`toIso`), so a block leans exactly as one in Graview's city does.
 */
export type Point = readonly [number, number];
export const at = (x: number, y: number, z = 0, cell = 40): Point => {
  const p = toIso(x, y, cell);
  return [p.x, p.y - z];
};
export const pts = (list: readonly Point[]) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");

export interface BoxProps {
  x: number; y: number;
  /** Its footprint, and how tall it is. */
  w: number; d: number; z: number;
  /** How far off the ground it stands. */
  from?: number;
  cell?: number;
  /** One of the `hue-` classes in css/drawings.css. */
  hue: string;
  look?: "solid" | "ghost";
  className?: string;
}

/** The three faces you see of a box standing at (x, y). */
export function Box({ x, y, w, d, z, from = 0, cell = 40, hue, look = "solid", className = "" }: BoxProps) {
  const corner = (dx: number, dy: number, up: number) => at(x + dx, y + dy, from + up, cell);
  return (
    <g className={`iso ${look} hue-${hue} ${className}`}>
      <polygon className="left" points={pts([corner(0, d, 0), corner(w, d, 0), corner(w, d, z), corner(0, d, z)])} />
      <polygon className="right" points={pts([corner(w, 0, 0), corner(w, d, 0), corner(w, d, z), corner(w, 0, z)])} />
      <polygon className="roof" points={pts([corner(0, 0, z), corner(w, 0, z), corner(w, d, z), corner(0, d, z)])} />
    </g>
  );
}
