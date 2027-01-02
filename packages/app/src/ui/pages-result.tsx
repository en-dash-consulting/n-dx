import { Link, useNavigate, useParams } from "@graview/pages";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActButton, type Hold } from "./act-button.js";
import { Agreed } from "./agreed.js";
import { Decide, Title } from "./ask-parts.js";
import { againLine, besideOwn, outcomeOf, setsAside } from "./build.js";
import { Chip, Disclosure, Facts, Go, Page, Panel, Tick, useFew } from "./kit.js";
import { useShop, type Ctx, type Req, type Shop } from "./model.js";
import { useWhenDone } from "./on-its-way.js";
import { OwnFiles } from "./own-files.js";
import { ProductMap } from "./product-map.js";
import { changedIn, checksOf, fixLeft, fixTrouble, headOf, leftIn, viewOf, type View } from "./result.js";
import { useToldOf } from "./stopped.js";
import { Story, storyOf } from "./story.js";
import { TryItPanel } from "./try-it.js";
import { NO_PLAN, Tweak } from "./tweak.js";
import { PutBack, Undo, waitsForPlan } from "./undo.js";
import { NoPlan, Unread } from "./unread.js";
import { tweaking } from "./unsaved.js";
import { count, goneLine, list, sentence, standingOf, whereItIs } from "./words.js";

/*
 * THE RESULT OF A REQUEST: what was agreed next to what the build made, and
 * the decision about it. It is one page before and after that decision, and of
 * something that was set aside, so whatever happens to the request elsewhere
 * is said here and takes nothing off the page.
 */
const PENDING = { label: "Pending work", to: "/pending" }, CHANGED = { label: "What changed", to: "/about/changes" };
const BUILDS = { label: "Builds", to: "/building" };
/** What is shown of what the build saved before the rest is asked for. */
const SAVES = 5;

export function Result({ context }: { context: Ctx }) {
  const shop = useShop(context), id = useParams()["id"] ?? "";
  return <Opened key={id} shop={shop} id={id} now={shop.requests.find((x) => x.id === id)} />;
}

function Opened({ shop, id, now }: { shop: Shop; id: string; now: Req | undefined }) {
  /** What the page showed last, for when the request leaves the list while it is open. */
  const last = useRef(now);
  if (now) last.current = now;
  const r = last.current;
  if (r) return <One shop={shop} r={r} gone={!now} />;
  const gone = "It may have been removed, or it is an older one that isn't listed.";
  return (
    <Page
      narrow trail={[BUILDS, { label: "Not here" }]} title="This result isn't here"
      sub={goneLine(shop, gone)} actions={<Go to="/about/changes">See what changed</Go>}
    >
      <NoPlan shop={shop} />
      <TryItPanel shop={shop} r={undefined} />
      {/* Always here: it draws nothing without words, and what was discarded can only be brought back while it stays. */}
      <Tweak gone shop={shop} r={nobody(id)} />
    </Page>
  );
}
/** Stands in for a request that isn't there, so that what was typed about it can still be read. */
const nobody = (id: string): Req => (
  { id, label: "", stage: "", standing: "shape", done: [], adds: [], waitsFor: [], steps: [], runs: [], at: 0, progress: 0, now: "" }
);

function One({ shop, r, gone }: { shop: Shop; r: Req; gone: boolean }) {
  const go = useNavigate(), view = viewOf(r), [kept, setKept] = useState(false), just = kept && view === "kept";
  /** Whether there was a result to look at since the page opened. */
  const had = useRef(false);
  if (view !== "other") had.current = true;
  // What was kept, taken out and put back was not kept a moment ago.
  useEffect(() => { if (view === "out" || view === "other") setKept(false); }, [view]);
  // Why the build of a tweak that was saved didn't start is said on the request's own page.
  useWhenDone(tweaking(r.id), ({ act, unbuilt }) => { if (act === "ask-tweak") go(`/${unbuilt ? "requests" : "building"}/${r.id}`); });
  // What a refusal says is not said a second time.
  const { title, sub: line } = headOf(shop, r, just), sub = useToldOf(r).left ? r.plain : line;
  const at = view === "kept" ? CHANGED : view === "trying" ? BUILDS : PENDING;
  return (
    <Page
      trail={[at, { label: r.label }]} title={<Title key={view}>{title}</Title>} sub={sub} chips={<Chips r={r} view={view} />}
      actions={gone ? <Go to="/pending">See pending work</Go> : (
        <><Go to={`/requests/${r.id}`}>See what was asked for</Go><Go to={`/building/${r.id}`}>See its build</Go></>
      )}
    >
      {gone ? <p className="nx-strip" role="status">This request isn't in the list anymore. This is what was here last.</p> : null}
      <NoPlan shop={shop} />
      <Unread shop={shop} about={["runs"]} />
      {view === "trying" && r.trouble && !gone ? <Trouble shop={shop} r={besideOwn(r)} /> : null}
      <OwnFiles shop={shop} r={r} gone={gone} />
      {just ? <Landed shop={shop} r={r} /> : null}
      <Body shop={shop} r={r} view={view} gone={gone} had={had.current} />
      {gone ? null : <Decision shop={shop} r={r} view={view} just={just} onKeep={setKept} />}
    </Page>
  );
}

function Chips({ r, view }: { r: Req; view: View }) {
  if (view === "trying" && r.trouble) return <Chip tone="stop">something is wrong</Chip>;
  const { said, tone } = standingOf(r), checks = view === "trying" ? checksOf(r) : undefined;
  return <><Chip tone={tone}>{said}</Chip>{checks ? <Chip tone={checks.tone}>{checks.said}</Chip> : null}</>;
}

/** The same pieces in the same places however it stands, so the box somebody types in is never taken from under them. */
function Body({ shop, r, view, gone, had }: { shop: Shop; r: Req; view: View; gone: boolean; had: boolean }) {
  const open = (view === "trying" || view === "kept") && !gone;
  return (
    <>
      <TryItPanel shop={shop} r={open ? r : undefined} />
      <div className="nx-two">
        <div className="nx-stack">
          <Agreed shop={shop} r={r} gone={gone} />
          {open ? <Left shop={shop} r={r} /> : null}
          <Tweak shop={shop} r={r} gone={gone} />
        </div>
        <div className="nx-stack">{had ? <><WhatChanged r={r} /><About r={r} /></> : null}</div>
      </div>
      {storyOf(r).length ? <Disclosure id={`story-${r.id}`} title="How it came together"><Story r={r} /></Disclosure> : null}
    </>
  );
}

/* ----------------------------------------------- what was wrong, or was left */

/** Asks for one more step in the person's name. The same thing isn't asked for from two buttons at once. */
const FixIt = ({ shop, r, slot, said, children }: { shop: Shop; r: Req; slot: string; said: string; children: ReactNode }) => (
  <ActButton
    act="ask-tweak" args={{ id: r.id, said }} look={slot === "trouble" ? "primary" : ""} busy="Starting…" disabled={shop.stopped}
    entry={tweaking(r.id)} slot={slot}
  >
    {children}
  </ActButton>
);

const Trouble = ({ shop, r }: { shop: Shop; r: Req }) => (
  <section className="nx-strip stop" aria-label="What is wrong">
    <p><b>{sentence(r.trouble!)}</b> {sentence(r.troubleWhy ?? "")}</p>
    {r.notSaved ? (
      <ActButton act="carry-on" args={{ id: r.id }} look="primary" busy="Saving it…">Save it</ActButton>
    ) : (
      <>
        <FixIt shop={shop} r={r} slot="trouble" said={fixTrouble(r)}>Ask for it to be fixed</FixIt>
        {shop.stopped && shop.can("ask-tweak") ? <p>{NO_PLAN}</p> : null}
      </>
    )}
  </section>
);

function Left({ shop, r }: { shop: Shop; r: Req }) {
  const left = leftIn(r);
  if (!left.length) return null;
  return (
    <Panel title={`The reviews left ${count(left.length, "problem")}`} sub="The build went on without fixing what is here.">
      <ul className="nx-left">
        {left.map((p) => (
          <li key={p.id}>
            <b>{p.label}</b><small>{[outcomeOf(p, false).said, p.where].filter(Boolean).join(" · ")}</small>{p.why ? <p>{p.why}</p> : null}
          </li>
        ))}
      </ul>
      <div className="nx-actions">
        <FixIt shop={shop} r={r} slot="left" said={fixLeft(left)}>Ask for {left.length > 1 ? "them" : "it"} to be fixed</FixIt>
      </div>
    </Panel>
  );
}

/* --------------------------------------------------- what it did, and where */

function WhatChanged({ r }: { r: Req }) {
  const { few, more } = useFew(`changed-${r.id}`, changedIn(r), SAVES);
  return (
    <Panel title="What changed">
      {few.length ? (
        <ul className="nx-lines">
          {few.map(({ said, note }, i) => <Tick key={i}>{said}{note ? <span className="nx-dim"> {sentence(note)}</span> : null}</Tick>)}
        </ul>
      ) : <p className="nx-dim">What the build changed isn't recorded.</p>}
      {more}
    </Panel>
  );
}

function About({ r }: { r: Req }) {
  const rows: [string, ReactNode][] = [];
  if (r.part) rows.push(["Changes", <Link to={`/about/${r.part.id}`}>{r.part.label}</Link>]);
  if (r.standing !== "out") rows.push(["Where it is", whereItIs(r) || "That isn't known right now."]);
  // Where the finished steps of a build that was stopped are is said at the top, with what became of the rest.
  else if (r.outWas !== "building") rows.push(["Where it is", "Set aside. It isn't part of your project right now."]);
  return rows.length ? <Panel><Facts rows={rows} /></Panel> : null;
}

/** Where it landed on the product map. The words say it too, since the map is a picture and a large project has none. */
function Landed({ shop, r }: { shop: Shop; r: Req }) {
  const part = shop.parts.find((p) => p.id === r.part?.id), adds = r.adds.map((a) => a.label);
  if (!part) return null;
  return (
    <Panel title="Where it landed">
      <p>
        It is in <Link className="nx-inline" to={`/about/${part.id}`}>{part.label}</Link>.
        {adds.length ? ` It does this now: ${sentence(list(adds))}` : ""}
      </p>
      <ProductMap parts={shop.parts} lit={part.id} marked={new Set(r.adds.map((a) => a.id))} />
    </Panel>
  );
}

/* ------------------------------------------------------------- the decision */

type Press = "keep" | "undo" | "back";
/** What can be pressed about it. Each fits a view, and each is drawn only when the server can do it. */
function pressesOf(shop: Shop, r: Req, view: View): Press[] {
  switch (view) {
    case "trying": return [...(shop.can("keep") ? ["keep" as const] : []), ...(shop.can("put-back") ? ["undo" as const] : [])];
    case "kept": return shop.can("put-back") ? ["undo"] : [];
    case "out": {
      const back = setsAside(r) ? "stop-build" : r.outWas === "building" ? "carry-on" : "bring-back";
      return !r.elsewhere && shop.can(back) ? ["back"] : [];
    }
    default: return [];
  }
}

interface DecisionProps { shop: Shop; r: Req; view: View; just: boolean; onKeep: (kept: boolean) => void }
/** In view however long the page is. What was pressed stays while it has something to say, though the request has moved on. */
function Decision({ shop, r, view, just, onKeep }: DecisionProps) {
  const [held, setHeld] = useState<{ press: Press; why: Hold }>(), [asking, setAsking] = useState(false), fit = pressesOf(shop, r, view);
  const hold = (press: Press) => (why: Hold | undefined) => {
    setHeld(why && { press, why });
    if (press === "keep" && why) onKeep(why === "sending");
  };
  const drawn = (press: Press) => fit.includes(press) || held?.press === press;
  /** One decision at a time. */
  const waits = (press: Press) => held?.why === "sending" && held.press !== press;
  if (!fit.length && !held && !just) return null;
  // Not beside a refusal, which can say that it can't be undone.
  const later = view === "trying" && drawn("undo") && held?.why !== "refused";
  const said = later ? "You can undo it later, too." : waitsForPlan(shop, r) ? NO_PLAN : againLine(shop, r);
  return (
    <Decide said={said}>
      <div className="nx-actions">
        {drawn("undo") ? <Undo shop={shop} r={r} disabled={waits("undo")} onHold={hold("undo")} onAsk={setAsking} /> : null}
        {drawn("keep") ? (
          <ActButton
            act="keep" args={{ id: r.id }} look={r.trouble ? "" : "primary"} busy="Keeping it…" disabled={waits("keep")}
            offered={view === "trying"} onHold={hold("keep")}
          >
            {r.trouble ? "Keep it anyway" : "Keep it"}
          </ActButton>
        ) : null}
        {drawn("back") ? <PutBack shop={shop} r={r} look="primary" onHold={hold("back")} /> : null}
        {just && !asking ? <Go look="primary" to="/">Go to Home</Go> : null}
      </div>
    </Decide>
  );
}
