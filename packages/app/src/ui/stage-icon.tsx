import { createElement, type CSSProperties } from "react";
import "./drop-in/stage-icon.js";
import { Box } from "./iso.js";
import { useSession } from "./session.js";

/*
 * JEREMY'S THREE STAGE ICONS. His file (drop-in/stage-icon.js) is used as he
 * wrote it but for one line, marked "n-dx", which keeps the tops of the icons
 * on a screen that is not Retina. A newer one replaces it whole, with that
 * line. The drawings below are what he calls the children: shown only where
 * the computer has no WebGL2.
 *
 * On white his bulb looks pale, so in the light theme it alone is a deeper
 * orange. The colors go on `style` because that is what his icon watches: it
 * repaints when the theme changes.
 */
export type Stage = "ideas" | "building" | "done";
const DEEPER = { "--stage-color": "#e8701a", "--stage-accent": "#ffb52e" } as CSSProperties;

export interface StageIconProps { kind: Stage; count?: number; progress?: number; size?: number }
export function StageIcon({ kind, count, progress, size = 64 }: StageIconProps) {
  const { scheme } = useSession();
  const style = { width: size, height: size, ...(kind === "ideas" && scheme === "light" ? DEEPER : {}) };
  return createElement(
    "stage-icon",
    { kind, count, progress, style, "aria-hidden": "true" },
    <svg className={`nx-stage ${kind}`} viewBox="-40 -46 80 80" width={size} height={size} aria-hidden="true">
      {kind === "building" ? <Cube progress={progress ?? 0} /> : kind === "ideas" ? <Bulb /> : <Coin key={count} />}
    </svg>,
  );
}

const SPOTS = [0, 1].flatMap((z) => [0, 1].flatMap((y) => [0, 1].map((x) => ({ x, y, z }))));

/** Eight blocks, as many of them solid as there is progress. */
function Cube({ progress }: { progress: number }) {
  const filled = Math.round(progress * SPOTS.length);
  return (
    <g transform="translate(0 -14)">
      {SPOTS.map((s, i) => {
        const newest = i === filled - 1;
        return (
          <Box
            key={i} className={newest ? "newest" : ""} x={s.x * 0.53} y={s.y * 0.53} w={0.5} d={0.5} z={18} from={s.z * 19 - 14} cell={52}
            hue={newest ? "trying" : "works"} look={i < filled ? "solid" : "ghost"}
          />
        );
      })}
    </g>
  );
}

const Bulb = () => (
  <g>
    <circle className="halo" cy="-13" r="25" />
    <path className="glass" d="M0-38a22 22 0 00-13 39.700c3 2.500 4 5 4 8.300H9c0-3.300 1-5.800 4-8.300A22 22 0 000-38z" />
    <path className="shine" d="M-13-20a14 14 0 019-10" />
    <path className="spark" d="M0-28l3.200 8.200L11-17l-7.800 2.900L0-6l-3.200-8.100L-11-17l7.800-2.800z" />
    <path className="base" d="M-8 14H8M-7 19H7M-4 24h8" />
  </g>
);

const Coin = () => (
  <g className="coin">
    <ellipse className="under" cx="4" cy="-5" rx="25" ry="25" />
    <circle className="face" cy="-8" r="25" />
    <circle className="rim" cy="-8" r="19.500" />
    <path className="mark" d="M-9.500-8l6.500 6.500L10-14.500" />
  </g>
);
