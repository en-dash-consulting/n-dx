import { Link } from "@graview/pages";
import { Icon } from "./icon.js";
import { pathOf, type Req } from "./model.js";
import type { Group } from "./pages-pending.js";
import { Number, StandingChip } from "./pending-row.js";

/* PENDING WORK AS A MAP: a lane for each part, and what waits for another right after it. */

/**
 * A lane in the order it reads: each request after all in the lane that it
 * waits for. "then" is only for one that waits for the request right before it.
 */
export function inTurn(items: Req[]): { r: Req; then: boolean }[] {
  const line: { r: Req; then: boolean }[] = [], placed = new Set<string>();
  const waits = (r: Req, on: Req | undefined) => r.waitsFor.some((x) => x.id === on?.id);
  const free = (r: Req) => items.every((x) => placed.has(x.id) || !waits(r, x));
  const put = (r: Req) => {
    if (placed.has(r.id)) return;
    placed.add(r.id);
    line.push({ r, then: waits(r, line.at(-1)?.r) });
    for (const next of items) if (waits(next, r) && free(next)) put(next);
  };
  for (const r of items) if (free(r)) put(r);
  // Requests that wait for each other in a ring are never free.
  for (const r of items) put(r);
  return line;
}

export function Lanes({ groups }: { groups: Group[] }) {
  return (
    <div className="nx-lanes">
      {groups.map((g) => (
        <section key={g.id} aria-label={g.name}>
          <h2>{g.name}</h2>
          <ul>
            {inTurn(g.items).map(({ r, then }) => (
              <li key={r.id} data-request={r.id}>
                {then ? <span className="then"><Icon name="right" size={15} />then</span> : null}
                <Link to={pathOf(r)} className={`tile ${r.standing}`}><b><Number r={r} />{r.label}</b><StandingChip r={r} /></Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
