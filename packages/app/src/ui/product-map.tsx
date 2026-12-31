import { heightOf } from "@graview/core/scene";
import { Link } from "@graview/pages";
import type { CSSProperties } from "react";
import { at, Box, pts, Windows } from "./iso.js";
import type { Does, Part } from "./model.js";
import { count } from "./words.js";

/*
 * THE PRODUCT MAP: a plot for each part of the product, a block for each
 * thing it does. Solid works. Amber is going up, as far as its build has got.
 * Teal with a check is finished and waiting to be tried. An outline is planned.
 *
 * Each plot is a picture of its own in a cell of a grid, with its name under
 * it as text of the page. So the rows fit any width, a name wraps as text
 * does and keeps its size, and no plot can stand in front of a name.
 */

/** A side of a plot, on the lattice. */
const SIDE = 3.7;
/** What a plot's picture shows: the plot, its edge below and its tallest block above, with room for a check over that. */
const VIEW = "-78 -60 156 148", WITH_CHECKS = "-78 -76 156 164";
/** Blocks this many in a row are wide enough for windows and a check. Up to nine on a plot are. */
const WIDE = 3;
/** Up to so many plots are drawn larger, in one row; up to so many more, a little larger. */
const FEW = 4, SOME = 10;
/** More plots than this are too many to take in, and the list under the map says the same. */
export const MOST_PLOTS = 24;
const SAID: Record<Does["state"], string> = { works: "Works", building: "Being built", trying: "Ready to try", planned: "Planned" };
const STATES = Object.keys(SAID) as Does["state"][];

/** The things a part does, and what is still to come, in a few words. */
export function doesLine({ does }: Part): string {
  const is = (...of: Does["state"][]) => does.filter((d) => of.includes(d.state)).length;
  const going = is("building", "trying"), planned = is("planned");
  return [does.length ? count(does.length, "thing") : "Nothing yet", going ? `${going} under way` : "", planned ? `${planned} planned` : ""]
    .filter(Boolean).join(" · ");
}

interface MapProps {
  parts: Part[];
  /** The one part to light. The others step back. */
  lit?: string;
  /** Things to mark, by id. */
  marked?: ReadonlySet<string>;
  /** Pictures only, beside words that name the part. */
  small?: boolean;
}
/**
 * Every part, or nothing when there are too many. It is hidden from a screen
 * reader and the keyboard, because the words and links beside it say all of it.
 */
export function ProductMap({ parts, lit, marked, small }: MapProps) {
  if (!parts.length || parts.length > MOST_PLOTS) return null;
  const states = STATES.filter((state) => parts.some((p) => p.does.some((d) => d.state === state)));
  const size = small ? "" : parts.length <= FEW ? "few" : parts.length <= SOME ? "some" : "";
  return (
    <figure className={`nx-map ${small ? "small" : ""}`} aria-hidden="true">
      <div className={`plots ${size}`} style={{ "--plots": parts.length } as CSSProperties}>
        {parts.map((part) => {
          const look = `plot ${lit === undefined ? "" : lit === part.id ? "lit" : "dim"}`;
          const plot = <Plot part={part} view={states.includes("trying") ? WITH_CHECKS : VIEW} {...(marked ? { marked } : {})} />;
          if (small) return <span key={part.id} className={look}>{plot}</span>;
          return (
            <Link key={part.id} to={`/about/${part.id}`} tabIndex={-1} className={look}>
              {plot}<b>{part.label}</b><small>{doesLine(part)}</small>
            </Link>
          );
        })}
      </div>
      {states.length ? (
        <figcaption className="nx-legend">
          {states.map((state) => <span key={state}><i className={state} />{SAID[state]}</span>)}
        </figcaption>
      ) : null}
    </figure>
  );
}

/** One part: its ground, and a block for each thing, as large as that many allow. */
function Plot({ part, view, marked }: { part: Part; view: string; marked?: ReadonlySet<string> }) {
  const across = Math.max(WIDE, Math.ceil(Math.sqrt(part.does.length))), cell = SIDE / across, line = (n: number) => (SIDE / 3) * n;
  const blocks = part.does.map((does, i) => ({ does, col: i % across, row: Math.floor(i / across) }))
    // The ones behind first, so the ones in front are drawn over them.
    .sort((a, b) => a.col + a.row - (b.col + b.row));
  return (
    <svg viewBox={view}>
      <Box x={0} y={0} w={SIDE} d={SIDE} z={9} from={-9} hue="ground" />
      <g className="lattice">
        {[1, 2].map((n) => (
          <g key={n}>
            <polyline points={pts([at(line(n), 0), at(line(n), SIDE)])} />
            <polyline points={pts([at(0, line(n)), at(SIDE, line(n))])} />
          </g>
        ))}
      </g>
      {blocks.map(({ does, col, row }) => (
        <Block
          key={does.id} does={does} x={(col + 0.14) * cell} y={(row + 0.14) * cell} w={cell * 0.72}
          wide={across === WIDE} marked={!!marked?.has(does.id)}
        />
      ))}
    </svg>
  );
}

interface BlockProps { does: Does; x: number; y: number; w: number; wide: boolean; marked: boolean }
function Block({ does, x, y, w, wide, marked }: BlockProps) {
  // Many blocks are narrow ones, and a narrow one as tall as a wide one would read as a pole.
  const full = wide ? 30 + heightOf(does.id) * 32 : (22 + heightOf(does.id) * 22) * Math.max(0.5, (w * 3) / (SIDE * 0.72));
  const box = { x, y, w, d: w }, [left, top] = at(x + w / 2, y + w / 2, full);
  const className = marked ? "marked" : "";
  if (does.state === "planned") return <Box {...box} z={full * 0.7} hue="works" look="ghost" className={className} />;
  const z = does.state === "building" ? full * Math.max(0.12, does.request?.progress ?? 0) : full;
  return (
    <>
      <Box {...box} z={z} hue={does.state} className={className} />
      {wide ? <Windows {...box} z={z} /> : null}
      {does.state === "building" ? <Box {...box} z={full} hue="building" look="ghost" /> : null}
      {wide && does.state === "trying" ? (
        <g className="check" transform={`translate(${left} ${top - 13})`}><circle r="8.5" /><path d="M-3.6 .2L-1 2.8 3.8-2.6" /></g>
      ) : null}
    </>
  );
}
