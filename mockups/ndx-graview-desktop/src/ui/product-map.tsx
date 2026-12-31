import { useGraview, type ViewComponent, type ViewProps } from "@graview/react";
import { useState, type KeyboardEvent } from "react";
import type { Shop } from "../domain/schema.js";
import { Box, Windows, at, faces, pts, tall } from "./iso.js";
import { count, read, type Does, type PartNode } from "./model.js";

/*
 * THE PRODUCT MAP: a plot for each part of the product, a block for each
 * thing it does. Solid works. Amber is going up, as far as its build has got.
 * Teal is finished and waiting to be tried. An outline is planned. Keeping a
 * result drops its block into place (`landed`).
 *
 * Registered as one of the app's views, so it is a place in Graview as well as
 * a picture on these pages.
 */
const SIDE = 3.7;
/** How far apart two plots stand on the screen: far enough that the one in front never covers a name. */
const STEP = 188, DROP = 82;
const SAID: Record<Does["state"], string> = { works: "Works", building: "Being built", planned: "Planned", trying: "Ready to try" };

/** One block, or one whole part, with its name standing over it. */
export interface Mark { does?: string; part?: string; title: string; said: string }

export function ProductMap({ parts, landed, lit, onPart, quiet, hidden, mark }: { parts: PartNode[]; landed?: string; lit?: string; onPart?: (id: string) => void; quiet?: boolean; /** Blocks that are not there yet. Their places stay empty. */ hidden?: ReadonlySet<string>; mark?: Mark }) {
  const [over, setOver] = useState<{ x: number; y: number; does: Does } | null>(null);
  const [ux, uy] = at(1, 0);
  const spot = (i: number) => { const right = (i * STEP) / ux, down = ((i % 2) * DROP) / uy; return { x: (down + right) / 2, y: (down - right) / 2 }; };
  const last = Math.max(0, parts.length - 1), half = SIDE * ux;
  const left = -half - 24, right = last * STEP + half + 24, top = -96, foot = (last ? DROP : 0) + SIDE * 2 * uy + (quiet ? 16 : 58);
  const box = { x: left, y: top, w: right - left, h: foot - top };
  const place = (s: { x: number; y: number }, does: Does, j: number) => ({ does, x: s.x + 0.3 + (j % 3) * 1.12, y: s.y + 0.5 + Math.floor(j / 3) * 1.65, w: 0.88, d: 0.88, full: does.state === "planned" ? 22 : 34 + tall(does.id) * 30 + (j % 3) * 9 });
  const roofOf = (b: ReturnType<typeof place>) => at(b.x + b.w / 2, b.y + b.d / 2, b.full);
  const over100 = ([x, y]: readonly [number, number] | number[]) => ({ left: `${((x! - box.x) / box.w) * 100}%`, top: `${((y! - box.y) / box.h) * 100}%` });
  /** Where the marked thing is: over its block, or over the middle of its part. */
  const marked = (() => {
    const i = parts.findIndex((p) => p.id === mark?.part || p.does.some((d) => d.id === mark?.does)); if (!mark || i < 0) return null;
    const s = spot(i), j = parts[i]!.does.findIndex((d) => d.id === mark.does);
    return over100(j < 0 ? at(s.x + SIDE / 2, s.y + SIDE / 2, 78) : roofOf(place(s, parts[i]!.does[j]!, j)));
  })();
  const press = (id: string) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPart?.(id); }
  };

  return (
    <figure className={`nx-map ${quiet ? "quiet" : ""} ${mark || hidden ? "named" : ""}`}>
      <div className="nx-map-stage">
        <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} role="group" aria-label={`Product map: ${parts.map((p) => `${p.label}, ${count(p.does.length, "thing")}`).join("; ")}`}>
          {quiet ? null : <Ground {...box} ux={ux} uy={uy} />}
          {parts.map((part, i) => ({ part, s: spot(i) })).sort((a, b) => a.s.x + a.s.y - (b.s.x + b.s.y)).map(({ part, s }) => {
            const dim = lit && lit !== part.id;
            const blocks = part.does.map((does, j) => place(s, does, j)).filter((b) => !hidden?.has(b.does.id)).sort((a, b) => a.x + a.y - (b.x + b.y));
            const front = at(s.x + SIDE, s.y + SIDE);
            return (
              <g key={part.id} className={`plot ${dim ? "dim" : ""} ${onPart ? "press" : ""}`} {...(onPart ? { role: "link", tabIndex: 0, onClick: () => onPart(part.id), onKeyDown: press(part.id) } : { role: "img" })} aria-label={`${part.label}: ${part.does.map((x) => `${x.label}, ${SAID[x.state].toLowerCase()}`).join("; ")}`}>
                <Box x={s.x} y={s.y} w={SIDE} d={SIDE} z={9} from={-9} hue="ground" />
                {[1, 2].map((n) => <g key={n} className="lattice"><polyline points={pts([at(s.x + (SIDE / 3) * n, s.y), at(s.x + (SIDE / 3) * n, s.y + SIDE)])} /><polyline points={pts([at(s.x, s.y + (SIDE / 3) * n), at(s.x + SIDE, s.y + (SIDE / 3) * n)])} /></g>)}
                {blocks.map((b) => {
                  const going = b.does.state === "building";
                  const z = going ? Math.max(6, b.full * Math.max(b.does.progress, 0.12)) : b.full;
                  const roof = roofOf(b);
                  const landing = landed === b.does.id;
                  return (
                    <g key={`${b.does.id}${landing ? "-landing" : ""}`} className={`block ${b.does.state} ${landing ? "landing" : ""} ${mark?.does === b.does.id ? "marked" : ""}`} onPointerEnter={() => setOver({ x: ((roof[0] - box.x) / box.w) * 100, y: ((roof[1] - box.y) / box.h) * 100, does: b.does })} onPointerLeave={() => setOver(null)}>
                      {landing ? <ellipse className="ring" cx={at(b.x + b.w / 2, b.y + b.d / 2)[0]} cy={at(b.x + b.w / 2, b.y + b.d / 2)[1]} rx="26" ry="13" /> : null}
                      <g className="body">
                        {b.does.state === "planned" ? <Box x={b.x} y={b.y} w={b.w} d={b.d} z={z} hue="works" look="ghost" /> : (
                          <>
                            <polygon className="shade" points={pts([at(b.x + b.w, b.y), at(b.x + b.w + 0.42, b.y + 0.12), at(b.x + b.w + 0.42, b.y + b.d + 0.12), at(b.x + b.w, b.y + b.d)])} />
                            <Box x={b.x} y={b.y} w={b.w} d={b.d} z={z} hue={b.does.state} />
                            <Windows x={b.x} y={b.y} w={b.w} d={b.d} z={z} side="left" />
                            <Windows x={b.x} y={b.y} w={b.w} d={b.d} z={z} side="right" />
                          </>
                        )}
                        {going ? <Rising {...b} /> : null}
                        {b.does.state === "trying" ? <g className="flag" transform={`translate(${roof[0]} ${roof[1] - 15})`}><circle r="8.500" /><path d="M-3.600 .2L-1 2.800 3.800-2.600" /></g> : null}
                      </g>
                    </g>
                  );
                })}
                {quiet ? null : <g className="sign" transform={`translate(${front[0]} ${front[1] + 27})`}>
                  <text className="name" textAnchor="middle">{part.label}</text>
                  <text className="sub" textAnchor="middle" y="16">{hidden && !blocks.length ? "" : count(blocks.length, "thing")}{part.does.some((x) => x.state === "building" || x.state === "trying") ? " · work under way" : ""}</text>
                </g>}
              </g>
            );
          })}
        </svg>
        {marked && mark && !over ? <div className="nx-tip marked" key={mark.title} style={marked}><b>{mark.title}</b><span>{mark.said}</span></div> : null}
        {over ? <div className="nx-tip" style={{ left: `${over.x}%`, top: `${over.y}%` }}><b>{over.does.label}</b><span>{SAID[over.does.state]}</span></div> : null}
      </div>
      {quiet ? null : <Legend />}
    </figure>
  );
}

/** The lattice everything stands on, fading out before the edge of the picture. */
function Ground({ x, y, w, h, ux, uy }: { x: number; y: number; w: number; h: number; ux: number; uy: number }) {
  const slope = uy / ux, step = uy * SIDE, lines: string[] = [];
  for (let c = y - w * slope; c < y + h + w * slope; c += step) lines.push(`M${x} ${c}l${w} ${w * slope}`, `M${x} ${c}l${w} ${-w * slope}`);
  return (
    <g className="ground" aria-hidden="true">
      <defs><radialGradient id="fade"><stop offset="0.35" stopColor="#fff" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient><mask id="ground"><rect x={x} y={y} width={w} height={h} fill="url(#fade)" /></mask></defs>
      <path d={lines.join("")} mask="url(#ground)" />
    </g>
  );
}

/** The outline a block is growing into, and the light that climbs it. */
function Rising({ x, y, w, d, full }: { x: number; y: number; w: number; d: number; full: number }) {
  const line = faces(x, y, w, d, full);
  return (
    <g className="rising" aria-hidden="true">
      <polygon points={pts(line.left)} /><polygon points={pts(line.right)} /><polygon points={pts(line.roof)} />
      <polygon className="scan" style={{ ["--climb" as string]: `${-full}px` }} points={pts([at(x, y), at(x + w, y), at(x + w, y + d), at(x, y + d)])} />
    </g>
  );
}

export const Legend = () => (
  <figcaption className="nx-legend">
    <span><i className="works" />Works</span><span><i className="building" />Being built</span><span><i className="trying" />Ready to try</span><span><i className="planned" />Planned</span>
  </figcaption>
);

/** The same map as one of Graview's places: /places/product-map, and beside any part in its city. */
export const ProductMapView = ((_: ViewProps<Shop>) => {
  const { store } = useGraview<Shop>();
  return <div className="nx-place"><ProductMap parts={read(store as never).parts} /></div>;
}) as unknown as ViewComponent<Shop>;
