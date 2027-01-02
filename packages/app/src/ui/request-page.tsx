import { Link, useParams } from "@graview/pages";
import { useRef, type ReactNode, type RefObject } from "react";
import { ActButton } from "./act-button.js";
import { Title } from "./ask-parts.js";
import { againLine, besideOwn, setsAside, stoppedLine } from "./build.js";
import { Icon } from "./icon.js";
import { Chip, Facts, Go, Page, Panel, useFew } from "./kit.js";
import { canBuild, isLeft, pathOf, useShop, type Ctx, type Req, type Shop } from "./model.js";
import { NotSaved } from "./not-saved.js";
import { building, useStanding } from "./on-its-way.js";
import { OwnFiles } from "./own-files.js";
import { lackOf } from "./settle.js";
import { StopButton, useToldOf } from "./stopped.js";
import { PutBack } from "./undo.js";
import { NoPlan } from "./unread.js";
import { ago, count, figure, goneLine, sentence, standingOf, whereItIs, whereOf, whyNotInLine } from "./words.js";

/*
 * A REQUEST'S OWN PAGE: what it is, when it is finished, and what stands
 * between it and a build. It is at Graview's address for the record, so Find
 * opens it too. A field that is missing leaves nothing behind, not even its
 * label.
 */
const PENDING = { label: "Pending work", to: "/pending" }, CHANGED = { label: "What changed", to: "/about/changes" };
/** What is shown before the rest is asked for. One real request has 151 finish lines and 49 steps. */
const LINES = 3, STEPS = 6;

export function RequestPage({ context }: { context: Ctx }) {
  const shop = useShop(context), id = useParams()["id"], r = shop.requests.find((x) => x.id === id);
  if (!r) {
    const gone = "It may have been removed, or it is an older one that isn't listed.";
    return (
      <Page
        narrow trail={[PENDING, { label: "Not here" }]} title="This request isn't here"
        sub={goneLine(shop, gone)} actions={<Go to="/pending">See pending work</Go>}
      >
        <NoPlan shop={shop} />
      </Page>
    );
  }
  return <Request key={r.id} shop={shop} r={r} />;
}

function Request({ shop, r }: { shop: Shop; r: Req }) {
  const heading = useRef<HTMLSpanElement>(null), told = useToldOf(r).left;
  const { said, tone } = standingOf(r), trouble = r.standing === "out" || r.elsewhere ? undefined : r.trouble;
  /** Pending work again after a build that failed. Anywhere else, trouble doesn't change where it stands. */
  const failed = (r.standing === "ready" || r.standing === "parked") && trouble;
  const facts = factsOf(shop, r), left = isLeft(r) && !told ? stoppedLine(besideOwn(r)) : "";
  const again = r.standing === "out" || setsAside(r) ? `${left} ${againLine(shop, r)}`.trim() : "";
  const lacks = r.standing === "question" ? undefined : lackOf(shop, r);
  // The way to its part says already that it is in none.
  const why = r.standing === "sort" && lacks?.way ? "" : whyNotInLine(r);
  return (
    <Page
      narrow trail={[r.standing === "kept" ? CHANGED : PENDING, { label: r.label }]} sub={r.plain}
      title={<Title ref={heading}>{r.label}</Title>}
      chips={r.elsewhere ? <Chip>{whereOf(r)}</Chip> : <Chip tone={failed ? "stop" : tone}>{failed ? "build failed" : said}</Chip>}
      actions={<Acts shop={shop} r={r} heading={heading} />}
    >
      {trouble ? <Settle tone="stop" said={trouble} to={pathOf(r)} action="Look at it" /> : null}
      {r.standing === "question" ? <Settle tone="ask" said={r.question!} to={pathOf(r)} action="Answer" /> : null}
      {again ? <p className="nx-strip">{again}</p> : null}
      {lacks?.way ? <Settle tone="ask" said={lacks.said} {...lacks.way} /> : null}
      {why ? <div className="nx-strip"><p>{why}</p></div> : null}
      <OwnFiles shop={shop} r={r} />
      <NotSaved r={r} />
      {facts.length ? <Panel><Facts rows={facts} /></Panel> : null}
      {r.done.length ? <FinishLines r={r} /> : null}
      <Steps r={r} />
    </Page>
  );
}

const Settle = ({ tone, said, to, action }: { tone: "ask" | "stop"; said: string; to: string; action: string }) => (
  <div className={`nx-strip ${tone}`}><p>{sentence(said)}</p><Go to={to}>{action}</Go></div>
);

/** Only what is recorded, each with its label. */
function factsOf(shop: Shop, r: Req): [string, ReactNode][] {
  const { part, after, holder, rank, keptOn } = r, first = after && shop.requests.find((x) => x.id === after.id);
  const rows: [string, ReactNode][] = [];
  if (part) rows.push(["Changes", <Link to={`/about/${part.id}`}>{part.label}</Link>]);
  if (first) rows.push(["Waits for", <Link to={pathOf(first)}>{first.label}</Link>]);
  if (holder) rows.push(["Who has it", holder]);
  if (rank) rows.push(["Place in line", figure(rank)]);
  if (keptOn) rows.push(["Kept", ago(keptOn, shop.now)]);
  if (r.standing === "kept" && whereItIs(r)) rows.push(["Where it is", whereItIs(r)]);
  return rows;
}

/** The act that fits where it stands. The rest are on the page of its build or its result. */
function Acts({ shop, r, heading }: { shop: Shop; r: Req; heading: RefObject<HTMLSpanElement | null> }) {
  const entry = building(r.id), { sending, refused } = useStanding(entry), had = useRef(false), last = refused["build-now"]?.refusal;
  if (canBuild(r)) had.current = true;
  /** The button stays while it has something to say, though the request has moved on. */
  const here = canBuild(r) || (had.current && (sending?.slot === "build-now" || (!!last && !last.unanswered)));
  return (
    <>
      {/* Always here: why a build didn't start is said on this page also when the request can't be built right now. */}
      <ActButton
        act="build-now" args={{ id: r.id }} look="primary" busy="Starting…" disabled={shop.stopped} entry={entry}
        slot="build-now" offered={here && !setsAside(r)} {...(here ? {} : { place: heading })}
      >
        Build it
      </ActButton>
      {/* One that is set aside has it with Carry on, and one that is being built is stopped on its build's page. */}
      {shop.pending.includes(r) ? <StopButton r={r} look="primary" /> : null}
      {r.rank && r.rank > 1 ? <ActButton act="build-sooner" args={{ id: r.id }} busy="Moving…">Build it sooner</ActButton> : null}
      {here ? null : <Elsewhere shop={shop} r={r} />}
    </>
  );
}
/** What there is to do with one that can't be built right now. */
function Elsewhere({ shop, r }: { shop: Shop; r: Req }) {
  if (r.standing === "trying" || r.standing === "kept") return <Go to={pathOf(r)}>See the result</Go>;
  if (shop.inFlight.includes(r)) return <Go to={pathOf(r)}>{r.trouble ? "See its build" : "Watch it"}</Go>;
  return r.standing === "out" ? <PutBack shop={shop} r={r} /> : null;
}

function FinishLines({ r }: { r: Req }) {
  const { few, more } = useFew(`done-${r.id}`, r.done, LINES);
  return (
    <Panel title="It's finished when">
      <ul className="nx-lines">{few.map((line, i) => <li key={i}><i aria-hidden="true">·</i><span>{line}</span></li>)}</ul>
      {more}
    </Panel>
  );
}

/** Its steps by name, from the first that isn't done. Before it has any of its own, the ones it would be built in. */
function Steps({ r }: { r: Req }) {
  const steps = r.steps.length ? r.steps : (r.plan ?? []).map((label, i) => ({ id: String(i), label, state: "next" }));
  const done = steps.filter((s) => s.state === "done").length, next = steps.findIndex((s) => s.state !== "done");
  const { few, start, more } = useFew(`steps-${r.id}`, steps, STEPS, Math.max(0, next));
  if (!steps.length) return null;
  return (
    <Panel title={`${count(steps.length, "step")}${done ? `, ${done === steps.length ? "all" : figure(done)} done` : ""}`}>
      <ol className="nx-lines" start={start + 1}>
        {few.map((s, i) => (
          <li key={s.id}>
            {s.state === "done" ? <Icon name="check" size={15} /> : <i aria-hidden="true">{start + i + 1}</i>}
            <span>{s.label}{s.state === "done" ? <span className="sr">, done</span> : null}</span>
          </li>
        ))}
      </ol>
      {more}
    </Panel>
  );
}
