import type { KeyboardEvent } from "react";
import { Box, at } from "./iso.js";
import { count, type Code } from "./model.js";

/*
 * HOW THE CODE IS ORGANIZED: one stack for each group of files, a slab for
 * every four, in three rows. What people see is on top, what everything
 * shares at the bottom, and a road runs to whatever a group relies on. A red
 * road is a loop.
 */
const PLACE: Record<string, readonly [number, number]> = {
  "c-storefront": [0, 0], "c-checkout": [185, 0], "c-accounts": [370, 0], "c-admin": [555, 0],
  "c-catalog": [92, 168], "c-payments": [300, 168], "c-shared": [185, 336], "c-data": [440, 336],
};
const ROWS = ["What people see", "Underneath", "Shared"] as const;
const uses = (parts: number) => (parts === 1 ? "only this part" : `shared by ${parts} parts`);
const S = 1.25, CELL = 44;
const [UX, UY] = at(1, 0, 0, CELL);
/** The grid square whose middle is at this spot on the screen. */
const square = ([px, py]: readonly [number, number]) => ({ x: (py / UY + px / UX) / 2 - S / 2, y: (py / UY - px / UX) / 2 - S / 2 });
/** Out of the side of a stack along the lattice, then down (or up) into the next. */
function road(from: readonly [number, number], to: readonly [number, number], slide: number): string {
  const [ax, ay] = from, [bx, by] = to;
  if (by < ay) return `M${ax - 20} ${ay}C${ax - 34} ${ay - 70} ${bx - 104} ${by + 74} ${bx - 26} ${by + 14}`; // up again: in at the left, clear of the name
  const side = bx + slide >= ax ? 1 : -1;
  return `M${ax} ${ay}C${ax + side * 92} ${ay + 62} ${bx + slide} ${by - 96} ${bx + slide} ${by}`;
}

/** `by` lights up where one part of the product lives: each group it uses, and how many parts use that group. */
export function CodeMap({ code, picked, by, onPick }: { code: Code[]; picked?: string; by?: ReadonlyMap<string, number>; onPick: (id: string) => void }) {
  const known = code.filter((c) => PLACE[c.id]);
  const near = by ? new Set(by.keys()) : picked ? new Set([picked, ...(code.find((c) => c.id === picked)?.relies ?? []), ...(code.find((c) => c.id === picked)?.reliedOn ?? [])]) : null;
  const loops = new Set(known.flatMap((c) => c.relies.filter((to) => code.find((x) => x.id === to)?.relies.includes(c.id)).map((to) => `${c.id}>${to}`)));
  const press = (id: string) => (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(id); } };
  return (
    <svg className="nx-code" viewBox="-250 -98 910 538" role="group" aria-label="How the code is organized">
      {ROWS.map((said, i) => <g key={said} className="row"><rect x="-242" y={i * 168 - 58} width="894" height="136" rx="16" /><text x="-222" y={i * 168 + 5}>{said}</text></g>)}
      <g className="roads" aria-hidden="true">
        {known.flatMap((c) => c.relies.filter((to) => PLACE[to]).map((to) => {
          const loop = loops.has(`${c.id}>${to}`);
          return <path key={`${c.id}>${to}`} className={`${loop ? "loop" : ""} ${by ? (by.has(c.id) && by.has(to) ? "" : "dim") : picked && c.id !== picked && to !== picked ? "dim" : ""}`} d={road(PLACE[c.id]!, PLACE[to]!, loop ? (c.id < to ? 12 : -12) : 0)} />;
        }))}
      </g>
      {[...known].sort((a, b) => PLACE[a.id]![1] - PLACE[b.id]![1]).map((c) => {
        const { x, y } = square(PLACE[c.id]!), slabs = Math.max(2, Math.round(c.files / 4)), z = 5;
        const serious = c.findings.some((f) => f.weight === "serious"), worry = c.findings.length > 0;
        const top = at(x + S / 2, y + S / 2, slabs * z, CELL), foot = at(x + S, y + S, 0, CELL);
        return (
          <g key={c.id} className={`stack ${picked === c.id || by?.has(c.id) ? "on" : ""} ${near && !near.has(c.id) ? "dim" : ""} ${serious ? "serious" : worry ? "worry" : ""}`} role="button" tabIndex={0} aria-pressed={picked === c.id} aria-label={`${c.label}, ${count(c.files, "file")}${by?.has(c.id) ? `, ${uses(by.get(c.id)!)}` : ""}${worry ? ", has something worth fixing" : ""}`} onClick={() => onPick(c.id)} onKeyDown={press(c.id)}>
            <rect className="hit" x={PLACE[c.id]![0] - 62} y={top[1] - 28} width="124" height={foot[1] + 46 - top[1] + 28} />
            <Box x={x - 0.16} y={y - 0.16} w={S + 0.32} d={S + 0.32} z={5} from={-5} hue="ground" cell={CELL} />
            {Array.from({ length: slabs }, (_, n) => <Box key={n} x={x} y={y} w={S} d={S} z={z - 1.2} from={n * z} hue={n === slabs - 1 && worry ? (serious ? "bad" : "building") : "code"} cell={CELL} />)}
            {worry ? <g className="beacon" transform={`translate(${top[0]} ${top[1] - 13})`}><circle className="halo" r="9" /><circle r="9" /><text y="4" textAnchor="middle">!</text></g> : null}
            <text className="name" x={foot[0]} y={foot[1] + 25} textAnchor="middle">{c.label}</text>
            <text className="sub" x={foot[0]} y={foot[1] + 40} textAnchor="middle">{by?.has(c.id) ? uses(by.get(c.id)!) : count(c.files, "file")}</text>
          </g>
        );
      })}
    </svg>
  );
}
