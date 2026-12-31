import { Box, at } from "./iso.js";
import type { CodeGroup } from "./model.js";
import { count } from "./words.js";

/*
 * HOW THE CODE IS ORGANIZED: a stack for each group of files, taller for more
 * files, with the worst thing found in it on its top slab. Whole stacks in
 * that color would be most of the map: something was found in 17 of the 26
 * groups of one real project.
 *
 * As on the product map, each stack is a picture of its own in a cell of a
 * grid and its name is text of the page under it. So 40 of them fit any width
 * and no name can lie over another. There are no roads between them: what a
 * group relies on lights up when it is picked, and the list says it by name.
 */
const S = 2, SLAB = 7, MOST_SLABS = 9;
const VIEW = "-48 -76 96 128";
type Look = "bad" | "building" | "works";
const LOOKS: Record<Look, string> = { bad: "Something serious", building: "Something worth a look", works: "Nothing listed" };
const TIERS: [CodeGroup["tier"], string][] = [
  ["seen", "What people see"], ["underneath", "Underneath"], ["shared", "Shared by the others"], [undefined, "Everything else"],
];

const lookOf = ({ findings }: CodeGroup): Look =>
  (findings.some((f) => f.weight === "serious") ? "bad" : findings.length ? "building" : "works");
/** One slab more each time the files double: a group of 300 stands beside a group of 2 and both can be read. */
const slabsOf = ({ files }: CodeGroup) => Math.min(MOST_SLABS, 1 + Math.round(Math.log2(files)));

export function CodeMap({ groups, picked, onPick }: { groups: CodeGroup[]; picked?: CodeGroup; onPick: (id: string) => void }) {
  const near = picked && new Set([picked, ...picked.relies, ...picked.reliedOn].map((g) => g.id));
  const rows = TIERS.map(([tier, name]) => ({ name, of: groups.filter((g) => g.tier === tier) })).filter((row) => row.of.length);
  const looks = (Object.keys(LOOKS) as Look[]).filter((look) => groups.some((g) => lookOf(g) === look));
  return (
    <div className="nx-code">
      {rows.map(({ name, of }) => (
        <section key={name} aria-label={name}>
          {rows.length > 1 ? <h3>{name}</h3> : null}
          <ul>
            {of.map((g) => (
              <li key={g.id}><Stack g={g} on={g.id === picked?.id} dim={!!near && !near.has(g.id)} onPick={() => onPick(g.id)} /></li>
            ))}
          </ul>
        </section>
      ))}
      <p className="nx-legend">{looks.map((look) => <span key={look}><i className={look} aria-hidden="true" />{LOOKS[look]}</span>)}</p>
    </div>
  );
}

function Stack({ g, on, dim, onPick }: { g: CodeGroup; on: boolean; dim: boolean; onPick: () => void }) {
  const look = lookOf(g), slabs = slabsOf(g), [x, top] = at(S / 2, S / 2, slabs * SLAB), found = g.findings.length;
  const serious = g.findings.filter((f) => f.weight === "serious").length;
  return (
    <button type="button" className={`stack ${dim ? "dim" : ""}`} aria-pressed={on} onClick={onPick}>
      <svg viewBox={VIEW} aria-hidden="true">
        <Box x={-0.2} y={-0.2} w={S + 0.4} d={S + 0.4} z={4} from={-4} hue="ground" />
        {Array.from({ length: slabs }, (_, n) => (
          <Box key={n} x={0} y={0} w={S} d={S} z={SLAB - 1.5} from={n * SLAB} hue={n === slabs - 1 ? look : "works"} />
        ))}
        {look === "works" ? null : (
          <g className={`beacon ${look}`} transform={`translate(${x} ${top - 6})`}>
            <circle r="9" /><text y="4.5" textAnchor="middle">!</text>
          </g>
        )}
      </svg>
      <b>{g.label}</b>
      <small>{count(g.files, "file")}</small>
      {found ? <span className="sr">{`, ${count(found, "thing")} worth fixing${serious ? `, ${serious} serious` : ""}`}</span> : null}
    </button>
  );
}
