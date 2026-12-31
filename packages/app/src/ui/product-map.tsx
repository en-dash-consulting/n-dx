import { heightOf } from "@graview/core/scene";
import { Link } from "@graview/pages";
import { at, Box, pts } from "./iso.js";
import type { Does, Part } from "./model.js";
import { count } from "./words.js";

/*
 * THE PRODUCT MAP: a plot for each part of the product, a block for each
 * thing it does. Solid works. Amber is going up, as far as its build has got.
 * Teal is finished and waiting to be tried. An outline is planned.
 *
 * Each plot is a picture of its own in a cell of a grid, with its name under
 * it as text of the page. So the rows fit any width, a name wraps as text
 * does and keeps its size, and no plot can stand in front of a name.
 */

/** A side of a plot, on the lattice. */
const SIDE = 3.7;
/** What a plot's picture shows: the plot, its edge below and its tallest block above. */
const VIEW = "-78 -50 156 138";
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
  return (
    <figure className={`nx-map ${small ? "small" : ""}`} aria-hidden="true">
      <div className="plots">
        {parts.map((part) => {
          const look = `plot ${lit === undefined ? "" : lit === part.id ? "lit" : "dim"}`;
          const plot = <Plot part={part} {...(marked ? { marked } : {})} />;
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
function Plot({ part, marked }: { part: Part; marked?: ReadonlySet<string> }) {
  const across = Math.max(3, Math.ceil(Math.sqrt(part.does.length))), cell = SIDE / across, line = (n: number) => (SIDE / 3) * n;
  const blocks = part.does.map((does, i) => ({ does, col: i % across, row: Math.floor(i / across) }))
    // The ones behind first, so the ones in front are drawn over them.
    .sort((a, b) => a.col + a.row - (b.col + b.row));
  return (
    <svg viewBox={VIEW}>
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
        <Block key={does.id} does={does} x={(col + 0.14) * cell} y={(row + 0.14) * cell} w={cell * 0.72} marked={!!marked?.has(does.id)} />
      ))}
    </svg>
  );
}

function Block({ does, x, y, w, marked }: { does: Does; x: number; y: number; w: number; marked: boolean }) {
  // Many blocks are narrow ones, and a narrow one as tall as a wide one would read as a pole.
  const full = (22 + heightOf(does.id) * 22) * Math.max(0.5, (w * 3) / (SIDE * 0.72)), box = { x, y, w, d: w };
  const className = marked ? "marked" : "";
  if (does.state === "planned") return <Box {...box} z={full * 0.7} hue="works" look="ghost" className={className} />;
  if (does.state !== "building") return <Box {...box} z={full} hue={does.state} className={className} />;
  return (
    <>
      <Box {...box} z={full * Math.max(0.12, does.request?.progress ?? 0)} hue="building" className={className} />
      <Box {...box} z={full} hue="building" look="ghost" />
    </>
  );
}
