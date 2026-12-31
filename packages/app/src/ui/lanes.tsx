import { Link } from "@graview/pages";
import { Icon } from "./icon.js";
import { pathOf, type Req } from "./model.js";
import type { Group } from "./pages-pending.js";
import { Number, StandingChip } from "./pending-row.js";

/* PENDING WORK AS A MAP: a lane for each part, and what waits for another right after it. */

/** A lane in the order it reads: each request, then the ones in the lane that wait for it. */
export function inTurn(items: Req[]): { r: Req; then: boolean }[] {
  const line: { r: Req; then: boolean }[] = [], placed = new Set<string>();
  const follows = (r: Req) => items.some((x) => x.id === r.after?.id);
  const put = (r: Req, then: boolean) => {
    if (placed.has(r.id)) return;
    placed.add(r.id);
    line.push({ r, then });
    for (const next of items) if (next.after?.id === r.id) put(next, true);
  };
  for (const r of items) if (!follows(r)) put(r, false);
  // Requests that wait for each other in a ring follow nothing that is placed.
  for (const r of items) put(r, false);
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
