import { useSearchParams } from "@graview/pages";
import { Go, More, Page, useFew } from "./kit.js";
import { useShop, type Ctx, type Req, type Shop } from "./model.js";
import { ProductMap } from "./product-map.js";
import { Unread } from "./unread.js";
import { count, dayOf, figure, inShort, periodOf, weekdayOf, whereItIs } from "./words.js";

/*
 * WHAT CHANGED, AND WHEN. The days with nothing in them are left out, and the
 * one that is picked is shown where it landed on the product map.
 */

/** What is shown of a day before the rest is asked for. Fourteen were kept on one real day. */
const A_DAY = 5;

interface Day { on: string; items: Req[] }
/** Newest first: a heading for each stretch of time that has something in it, and its days. */
export function periods(kept: Req[], now: string): { name: string; days: Day[] }[] {
  const all: { name: string; days: Day[] }[] = [];
  for (const r of kept) {
    const on = r.keptOn ?? "", name = on ? periodOf(on, now) : "No day recorded";
    if (all.at(-1)?.name !== name) all.push({ name, days: [] });
    const { days } = all.at(-1)!;
    if (days.at(-1)?.on !== on) days.push({ on, items: [] });
    days.at(-1)!.items.push(r);
  }
  return all;
}

/** How many were kept and since when, and how many of them are here. Home says the same numbers. */
export function keptLine(shop: Shop): string {
  const older = shop.more("request"), first = shop.project?.["firstKept"], here = shop.kept.length;
  const kept = `${count(here + older, "change")} kept${first ? ` since ${dayOf(String(first), shop.now)}` : ""}`;
  if (!older) return `${kept}.`;
  const rest = count(older, "older one isn't", "older ones aren't");
  if (!here) return `${kept}, and ${rest} listed here.`;
  return `${kept}: the newest ${figure(here)} ${here === 1 ? "is" : "are"} listed here, and ${rest}.`;
}

export function Changes({ context }: { context: Ctx }) {
  const shop = useShop(context), { kept, project } = shop, [query, setQuery] = useSearchParams();
  const trail = [{ label: project ? `About ${project.label}` : "About this project", to: "/about" }, { label: "What changed" }];
  if (!kept.length) {
    const none = "Nothing has been kept yet. Once you keep a result, it shows up here.";
    const sub = shop.more("request") ? keptLine(shop) : shop.missing("plan") ? undefined : none;
    return (
      <Page trail={trail} title="What changed" sub={sub} actions={<Go to="/">Go to Home</Go>}><Unread shop={shop} about={["plan"]} /></Page>
    );
  }
  const picked = kept.find((r) => r.id === query.get("change")) ?? kept[0]!;
  /** In the address, so a link opens on it. */
  const pick = (id: string) => setQuery((was) => {
    const next = new URLSearchParams(was);
    next.set("change", id);
    return next;
  }, { replace: true });
  return (
    <Page trail={trail} title="What changed" sub={`${keptLine(shop)} Pick one to see where it landed.`}>
      <Unread shop={shop} about={["plan"]} />
      <div className="nx-changes">
        <div className="list">
          {periods(kept, shop.now).map(({ name, days }) => (
            <section key={name} aria-label={name}>
              <h2>{name}</h2>
              {days.map((day) => <OneDay key={day.on} shop={shop} day={day} picked={picked.id} onPick={pick} />)}
            </section>
          ))}
        </div>
        <Landed shop={shop} r={picked} />
      </div>
    </Page>
  );
}

function OneDay({ shop, day, picked, onPick }: { shop: Shop; day: Day; picked: string; onPick: (id: string) => void }) {
  const { few, more } = useFew(`day-${day.on}`, day.items, A_DAY);
  /** The one that is picked is always in the list, also when it is past the first five. */
  const past = day.items.find((r) => r.id === picked && !few.includes(r));
  return (
    <div className="day">
      {day.on ? <h3><time dateTime={day.on}>{weekdayOf(day.on, shop.now)}</time></h3> : null}
      <ul>
        {(past ? [...few, past] : few).map((r) => (
          <li key={r.id}>
            <button type="button" aria-pressed={r.id === picked} onClick={() => onPick(r.id)}>
              <b>{r.label}</b>{inShort(r) ? <span>{inShort(r)}</span> : null}{r.part ? <small>{r.part.label}</small> : null}
            </button>
          </li>
        ))}
      </ul>
      {more}
    </div>
  );
}

/** The one that is picked, and its part on the map. A block is marked only when the request names what it added. */
function Landed({ shop, r }: { shop: Shop; r: Req }) {
  const when = r.keptOn ? `Kept ${dayOf(r.keptOn, shop.now)}` : "Kept";
  /** A part that was left out has no place on the map. */
  const part = shop.parts.find((p) => p.id === r.part?.id);
  return (
    <aside aria-label="Where it landed">
      <article aria-live="polite">
        <h2>{r.label}</h2>
        <p>{[when, r.part?.label].filter(Boolean).join(" · ")}</p>
        {whereItIs(r) ? <p>{whereItIs(r)}</p> : null}
        <More to={`/requests/${r.id}`}>See the request</More>
      </article>
      {part ? <ProductMap small parts={shop.parts} lit={part.id} marked={new Set(r.adds.map((a) => a.id))} /> : null}
    </aside>
  );
}
