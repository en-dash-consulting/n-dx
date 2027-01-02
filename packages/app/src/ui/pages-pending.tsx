import { Link, useSearchParams } from "@graview/pages";
import { useLayoutEffect, useRef, useState, type Ref } from "react";
import { useHeld, usePlace } from "./held.js";
import { Button, Disclosure, Dot, Go, More, Page, Panel, useFew } from "./kit.js";
import { Lanes } from "./lanes.js";
import { isLeft, pathOf, useShop, type Ctx, type Part, type Req, type Shop, type Standing } from "./model.js";
import { PendingRow, type RowProps } from "./pending-row.js";
import { lackOf } from "./settle.js";
import { Unread } from "./unread.js";
import { NotInIt } from "./unsaved-list.js";
import { ago, count, figure, list } from "./words.js";

/*
 * EVERYTHING STILL TO COME, in the parts it changes. A real project has 73 of
 * these and could have 300, so the list is searched, narrowed to a part and
 * read 30 at a time. Which part and which words are in the address.
 */
const AT_A_TIME = 30;
/** More parts than this are a menu: as buttons they would take several lines. */
const MOST_PICKS = 8;
/** The part of a request that is in none, in the address. No record has this id. */
const NO_PART = "-";
const partOf = (r: Req) => r.part?.id ?? NO_PART;

export interface Group { id: string; name: string; items: Req[] }
/** The requests under their parts, in the plan's order, and the ones in no part last. */
export function groupsOf(parts: Part[], items: Req[]): Group[] {
  return [...parts.map((p) => ({ id: p.id, name: p.label })), { id: NO_PART, name: "Not sorted yet" }]
    .map((g) => ({ ...g, items: items.filter((r) => partOf(r) === g.id) })).filter((g) => g.items.length);
}

/** Every word that was typed is somewhere in what the request says. */
const matches = (find: string) => {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  return (r: Req) => {
    const said = [r.label, r.plain, ...r.done].join(" ").toLowerCase();
    return words.every((word) => said.includes(word));
  };
};

/** "52 are ready to build, 16 wait for another and 4 are taken": why the others can't be built yet. */
export function standingLine(pending: Req[]): string {
  const kinds: [Standing, string, string][] = [
    ["ready", "is ready to build", "are ready to build"], ["parked", "won't start on its own", "won't start on their own"],
    ["question", "needs an answer", "need an answer"],
    ["waiting", "waits for another", "wait for another"], ["held", "is taken", "are taken"],
    ["shape", "needs a finish line", "need a finish line"], ["sort", "needs sorting first", "need sorting first"],
  ];
  return list(kinds.flatMap(([standing, one, many]) => {
    const n = pending.filter((r) => r.standing === standing).length;
    return n ? [`${figure(n)} ${n === 1 ? one : many}`] : [];
  }));
}

export function Pending({ context }: { context: Ctx }) {
  const shop = useShop(context), { pending, out } = shop, [held, hold] = useHeld(), { place, dropped } = usePlace<HTMLParagraphElement>();
  /** A list with the rows whose button has something to say where they were, though the request moved on. */
  const still = (now: Req[], here: (r: Req) => boolean) => {
    const moved = [...held.values()].map((h) => h.r).filter((was) => {
      const is = shop.requests.find((r) => r.id === was.id);
      return is?.standing !== was.standing || is.part?.id !== was.part?.id;
    });
    const rows = [...now.filter((r) => !moved.some((was) => was.id === r.id)), ...moved.filter(here)];
    return { moved, rows: rows.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)) };
  };
  const { moved, rows } = still(pending, (r) => r.standing !== "out"), gone = still(out, (r) => r.standing === "out").rows;
  /** One whose work is still in the folder is not set aside, and is in view until it is. */
  const left = gone.filter(isLeft), aside = gone.filter((r) => !isLeft(r));
  const row = (r: Req): RowProps => (
    { shop, r, dropped, hold, dismissible: moved.includes(r) && held.get(r.id)?.why === "refused" }
  );
  const ranked = pending.filter((r) => r.rank).length > 1 ? " The numbered ones build in that order." : "";
  return (
    <Page
      trail={[{ label: "Pending work" }]} title="Pending work"
      actions={shop.can("read") ? <Go look="primary" to="/">Add an idea</Go> : null}
      sub={pending.length ? `${count(pending.length, "request")} not built yet: ${standingLine(pending)}.${ranked}` : undefined}
    >
      <Unread shop={shop} about={["plan"]} />
      <JustSaved shop={shop} />
      {shop.inFlight.length ? <More to="/building">{count(shop.inFlight.length, "more is", "more are")} being built</More> : null}
      {left.length ? <Panel title="Stopped"><div>{left.map((r) => <PendingRow key={r.id} {...row(r)} />)}</div></Panel> : null}
      {aside.length ? <SetAside shop={shop} rows={aside} row={row} /> : null}
      {rows.length ? <Waiting shop={shop} rows={rows} row={row} place={place} /> : shop.planless ? null : (
        <p className="nx-empty" ref={place} tabIndex={-1}>
          {shop.missing("plan") ? "What is waiting can't be read right now." : "Nothing is waiting to be built."}
        </p>
      )}
      <KeptSoFar shop={shop} />
    </Page>
  );
}

/**
 * The request somebody just saved, over the list it can be far down in. What is said of it comes from its record,
 * since the server can have saved it without the part the draft named.
 */
function JustSaved({ shop }: { shop: Shop }) {
  const [query] = useSearchParams(), saved = query.get("saved"), r = shop.pending.find((x) => x.id === saved);
  if (!r) return null;
  const lacks = lackOf(shop, r), fine = `${r.part ? `It's under ${r.part.label}. ` : ""}Nothing is missing from it.`;
  return (
    <section className="nx-strip saved" aria-label="Just saved">
      <div>
        <h2>Saved</h2>
        <p><Link to={pathOf(r)}>{r.label}</Link></p>
        <p className="nx-dim">{lacks?.said ?? fine}</p>
        <NotInIt id={r.id} />
      </div>
      {lacks?.way ? <Go look="primary" to={lacks.way.to}>{lacks.way.action}</Go> : null}
    </section>
  );
}

/** Closed, because a real one can be months old and what is waiting comes first. The records don't say who set one aside. */
function SetAside({ shop, rows, row }: { shop: Shop; rows: Req[]; row: (r: Req) => RowProps }) {
  const { few, more } = useFew("set-aside-all", rows, 5);
  // A build that was stopped is carried on with, which does build. Its own line says so.
  const back = shop.can("bring-back") && rows.some((r) => r.outWas !== "building") ? " Putting one back builds nothing again." : "";
  return (
    <Disclosure id="set-aside" title={`Set aside · ${rows.length}`} sub={`Undone, stopped or called off.${back}`}>
      <h2 className="sr">Set aside</h2>
      <div>{few.map((r) => <PendingRow key={r.id} {...row(r)} />)}</div>
      {more}
    </Disclosure>
  );
}

function KeptSoFar({ shop }: { shop: Shop }) {
  const kept = shop.kept.length + shop.more("request"), last = shop.kept[0];
  if (!kept) return null;
  return (
    <Panel>
      <ul className="nx-doors">
        <li>
          <Dot />
          <span>
            <b>{count(kept, "change")} kept so far</b>
            {last?.keptOn ? <small>The latest is “{last.label}”, {ago(last.keptOn, shop.now)}.</small> : null}
          </span>
          <More to="/about/changes">See what changed</More>
        </li>
      </ul>
    </Panel>
  );
}

interface WaitingProps {
  shop: Shop;
  rows: Req[];
  row: (r: Req) => RowProps;
  /** Where the keyboard goes from a row that left. */
  place: Ref<HTMLParagraphElement>;
}
function Waiting({ shop, rows, row, place }: WaitingProps) {
  const [query, setQuery] = useSearchParams(), picked = query.get("part") ?? "", map = query.get("view") === "map";
  /** A part that is no longer in the plan narrows nothing. */
  const part = picked === NO_PART || shop.written.some((p) => p.id === picked) ? picked : "";
  // Kept here too: the address follows a moment later, and a field that waited for it would lose letters.
  const words = query.get("words") ?? "", [find, setFind] = useState(words);
  /** What was typed and is not in the address yet. Words that come from anywhere else, such as a link, go in the field. */
  const typed = useRef<string[]>([]);
  useLayoutEffect(() => {
    const mine = typed.current.indexOf(words);
    typed.current = mine < 0 ? [] : typed.current.slice(mine + 1);
    if (mine < 0) setFind(words);
  }, [words]);
  const say = (key: string, value: string) => setQuery((was) => {
    const next = new URLSearchParams(was);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });

  const asked = JSON.stringify([part, find]), [read, setRead] = useState({ asked, most: AT_A_TIME });
  /** Other words or another part start from the first 30 again. */
  const most = read.asked === asked ? read.most : AT_A_TIME;
  const all = groupsOf(shop.written, rows.filter((r) => !part || partOf(r) === part).filter(matches(find))).flatMap((g) => g.items);
  const shown = all.slice(0, most), left = all.length - shown.length, groups = groupsOf(shop.written, shown);

  /** The first of the rows that were just asked for takes the keyboard: the button that asked can be gone. */
  const lists = useRef<HTMLDivElement>(null), from = useRef("");
  useLayoutEffect(() => {
    if (from.current) lists.current?.querySelector<HTMLElement>(`[data-request="${CSS.escape(from.current)}"] a`)?.focus();
    from.current = "";
  }, [most]);
  const showMore = () => {
    from.current = all[most]!.id;
    setRead({ asked, most: most + AT_A_TIME });
  };
  const which = part || find.trim() ? `${figure(all.length)} of ${figure(rows.length)} match` : count(rows.length, "request");
  return (
    <>
      <div className="nx-tools">
        <div className="nx-seg" role="group" aria-label="View">
          <button type="button" aria-pressed={!map} onClick={() => say("view", "")}>List</button>
          <button type="button" aria-pressed={map} onClick={() => say("view", "map")}>Map</button>
        </div>
        <PartPicker parts={shop.written} rows={rows} part={part} onPick={(id) => say("part", id)} />
        <label className="sr" htmlFor="find-pending">Search pending work</label>
        <input
          id="find-pending" type="search" className="nx-field" value={find} placeholder="Search" autoComplete="off"
          onChange={(e) => {
            const next = e.target.value.trim();
            setFind(e.target.value);
            if (next !== (typed.current.at(-1) ?? words)) typed.current.push(next);
            say("words", next);
          }}
        />
      </div>
      <p className="nx-dim" role="status" ref={place} tabIndex={-1}>{which}{left ? `, the first ${figure(shown.length)} shown` : ""}.</p>
      <div className="nx-groups" ref={lists}>
        {map ? (shown.length ? <Panel><Lanes groups={groups} /></Panel> : null) : groups.map((g) => (
          <Panel key={g.id} title={g.name}><div>{g.items.map((r) => <PendingRow key={r.id} {...row(r)} />)}</div></Panel>
        ))}
      </div>
      {left ? <div className="nx-actions"><Button onClick={showMore}>Show {figure(Math.min(left, AT_A_TIME))} more</Button></div> : null}
    </>
  );
}

function PartPicker({ parts, rows, part, onPick }: { parts: Part[]; rows: Req[]; part: string; onPick: (id: string) => void }) {
  // The one that is picked stays in the list when its last request leaves.
  const choices = [...parts.map((p) => ({ id: p.id, name: p.label })), { id: NO_PART, name: "Not sorted yet" }]
    .map((c) => ({ ...c, n: rows.filter((r) => partOf(r) === c.id).length })).filter((c) => c.n || c.id === part);
  if (choices.length > MOST_PICKS) {
    return (
      <>
        <label className="sr" htmlFor="part-pending">Part of the product</label>
        <select id="part-pending" className="nx-field" value={part} onChange={(e) => onPick(e.target.value)}>
          <option value="">All parts</option>
          {choices.map((c) => <option key={c.id} value={c.id}>{`${c.name} (${c.n})`}</option>)}
        </select>
      </>
    );
  }
  return (
    <div className="nx-chips" role="group" aria-label="Part of the product">
      <button type="button" className="nx-pick" aria-pressed={!part} onClick={() => onPick("")}>All parts</button>
      {choices.map((c) => (
        <button key={c.id} type="button" className="nx-pick" aria-pressed={part === c.id} onClick={() => onPick(c.id)}>
          {`${c.name} (${c.n})`}
        </button>
      ))}
    </div>
  );
}
