import { useNavigate, useSearchParams } from "@graview/pages";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { Asking } from "../contract.js";
import { ActButton } from "./act-button.js";
import { DraftPage } from "./ask-draft.js";
import { Decide, NEW, Said, sendNothing, Title, TypedWords, useHere, useLock, useSaved } from "./ask-parts.js";
import { addressOf, answered, ELSE, isChanging, keyOf, savedAs, typedIn, TYPING, type Read, type Typed } from "./asking.js";
import { useKept, useTab } from "./kept.js";
import { Button, Go, Page, Panel } from "./kit.js";
import { pathOf, useShop, type Ctx, type Req, type Shop } from "./model.js";
import { useAct, Ways, type Acting, type Hold } from "./refused.js";
import { lackOf } from "./settle.js";
import { ago, brief, sentence } from "./words.js";

/*
 * BETWEEN ASKING AND A REQUEST. A mix-up costs nothing here and a whole build
 * later, so each page lets somebody see in a few seconds whether they were
 * understood. Only the server says what was: here is one page for each of the
 * four things a reading can be, one while it reads and one when it can't.
 */
export function Ask({ context }: { context: Ctx }) {
  const shop = useShop(context), tab = useTab(), [query] = useSearchParams(), typed = typedIn(query, tab);
  if (!typed) return <Start shop={shop} />;
  const before = savedAs(typed, tab), r = before ? shop.requests.find((x) => x.id === before) : undefined;
  if (r) return <Have key={r.id} shop={shop} typed={typed} r={r} />;
  return <One key={keyOf(typed)} shop={shop} typed={typed} />;
}

/** Nothing was typed yet. */
function Start({ shop }: { shop: Shop }) {
  const [{ said }, keep] = useKept(TYPING, { said: "" }), go = useNavigate(), tab = useTab(), id = useId();
  if (!shop.can("read") && !shop.can("save")) {
    const why = "This project can't take new requests right now.";
    return <Page {...NEW} title={<Title>Ask for something</Title>} sub={why} actions={<Go to="/pending">See pending work</Go>} />;
  }
  const ask = (e: FormEvent) => {
    e.preventDefault();
    if (said.trim()) go(addressOf({ said: said.trim() }, tab));
  };
  return (
    <Page {...NEW} title={<Title>What do you want to build or change?</Title>} sub="You see what was understood before anything is saved.">
      <form className="nx-panel" onSubmit={ask}>
        <label htmlFor={id}>Say it in your own words</label>
        <textarea id={id} className="nx-field" rows={5} value={said} onChange={(e) => keep({ said: e.target.value })} />
        <div className="nx-actions"><Button look="primary" type="submit" disabled={!said.trim()}>Ask</Button></div>
      </form>
    </Page>
  );
}

export interface StateProps {
  shop: Shop; typed: Typed; kept: Read; keep: (patch: Partial<Read>) => void;
  /** Told while a save is on its way, so that nothing is typed that it would let go of. */
  onHold: (why: Hold | undefined) => void;
}

/** What came of one thing that was typed. It is read once, and a reload finds what was read. */
function One({ shop, typed }: { shop: Shop; typed: Typed }) {
  const [kept, keep] = useKept<Read>(keyOf(typed), {}), here = useHere(), saved = useSaved(typed), place = useRef<HTMLElement>(null);
  /** The server read it and had nothing to say of it. */
  const [nothing, setNothing] = useState(false), lock = useLock(keep);
  const acting = useAct({
    about: typed, place, onHold: lock.onHold,
    onDone(done) {
      if (done.act === "save") return saved(done);
      // Somebody who left stopped waiting for it, so a reply that comes late changes nothing.
      if (!here.current) return;
      if (done.reading) keep({ reading: done.reading });
      else setNothing(true);
    },
  });
  // Settled as the page opens: a server that can read only later was sent nothing to read.
  const { reading } = kept, [reads] = useState(!reading && shop.can("read")), first = useRef(reads);
  useEffect(() => {
    if (first.current) void acting.ask("read", "read", typed);
    first.current = false;
  });
  const all = { shop, typed, kept, ...lock };
  if (reading?.of === "draft") return <DraftPage {...all} draft={reading.draft} />;
  if (reading?.of === "asking") return <Question {...all} asking={reading.asking} />;
  if (reading?.of === "answer") return <Answer {...all} said={reading.said} />;
  if (reading?.of === "already") return <Have shop={shop} typed={typed} r={shop.requests.find((x) => x.id === reading.id)} />;
  if (acting.refused) return <NotRead {...all} acting={acting} />;
  if (!reads || nothing) return <AsItIs {...all} />;
  return <Reading typed={typed} />;
}

/** How long it may take before that is said, in milliseconds. */
const SOON = 500;
function Reading({ typed }: { typed: Typed }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SOON);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Page {...NEW} title={<Title>Your request</Title>}>
      <Said {...typed} />
      <p role="status">{slow ? "Reading what you typed. This can take a few seconds." : ""}</p>
    </Page>
  );
}

/* ------------------------------------------------- when it can't be read */

const KEEP = "Keep what you typed";

/** Words that are kept as an idea, with the details left for later. Some projects always go this way, so it reads as any other page. */
function AsItIs({ shop, typed, kept, keep, onHold }: StateProps) {
  return (
    <Page {...NEW} title={<Title>{KEEP}</Title>} sub="You can save what you typed as it is, and agree on the details later.">
      <TypedWords shop={shop} typed={typed} kept={kept} keep={keep} />
      <Decide changing={isChanging(kept, typed)}>
        <div className="nx-actions"><SaveAsItIs typed={typed} look="primary" onHold={onHold} /></div>
      </Decide>
    </Page>
  );
}
const SaveAsItIs = ({ typed, look = "", onHold }: Pick<StateProps, "typed" | "onHold"> & { look?: "" | "primary" }) => (
  <ActButton act="save" args={typed} look={look} busy="Saving…" onDone={useSaved(typed)} onHold={onHold}>Save it as it is</ActButton>
);

function NotRead({ shop, typed, kept, keep, onHold, acting }: StateProps & { acting: Acting }) {
  const { refused } = acting, saves = !!refused?.ways.some((way) => "act" in way && way.act === "save");
  return (
    <Page {...NEW} title={<Title>{saves ? KEEP : "This isn't read yet"}</Title>} sub={refused?.said}>
      <TypedWords shop={shop} typed={typed} kept={kept} keep={keep} />
      <Decide changing={isChanging(kept, typed)}>
        <Ways acting={acting} lead />
        {refused?.unanswered && !saves ? <div className="nx-actions"><SaveAsItIs typed={typed} onHold={onHold} /></div> : null}
      </Decide>
    </Page>
  );
}

/* ---------------------------------------------------- what a reading is */

/** The one thing to know before it can be planned. An answer is read together with what was typed. */
function Question({ shop, typed, kept, keep, onHold, asking }: StateProps & { asking: Asking }) {
  const go = useNavigate(), tab = useTab(), id = useId(), { answer: own = "" } = kept;
  // An answer goes on with the words as they were, and saving those would let go of the new ones.
  const changing = isChanging(kept, typed);
  const say = (words: string) => go(addressOf(answered(typed, asking.ask, words), tab));
  // An answer that is typed and not sent is saved too.
  const all = own.trim() ? answered(typed, asking.ask, own) : typed;
  const send = (e: FormEvent) => {
    sendNothing(e);
    if (own.trim() && !changing) say(own);
  };
  return (
    <Page {...NEW} title={<Title>{asking.ask}</Title>} sub={asking.why}>
      <TypedWords shop={shop} typed={typed} kept={kept} keep={keep} />
      {asking.picks.length ? (
        <div className="nx-options" role="group" aria-label="Pick an answer">
          {asking.picks.map((pick) => <button type="button" key={pick} disabled={changing} onClick={() => say(pick)}>{pick}</button>)}
        </div>
      ) : null}
      <form className="nx-panel" onSubmit={send}>
        <label htmlFor={id}>{asking.picks.length ? "Or say it in your own words" : "Say it in your own words"}</label>
        <textarea id={id} className="nx-field" rows={3} value={own} onChange={(e) => keep({ answer: e.target.value })} />
        <div className="nx-actions"><Button look="primary" type="submit" disabled={!own.trim() || changing}>Answer</Button></div>
      </form>
      {shop.can("save") || changing ? (
        <Decide said="Not sure yet? You can answer this later." changing={changing}>
          <div className="nx-actions"><SaveAsItIs typed={all} onHold={onHold} /></div>
        </Decide>
      ) : null}
    </Page>
  );
}

const BUILDS = { ask: "Is this something to build?", yes: "Yes, it's something to build." };

/** A question wants an answer and not a request. */
function Answer({ shop, typed, kept, keep, said }: StateProps & { said: string }) {
  const go = useNavigate(), tab = useTab();
  return (
    <Page {...NEW} title={<Title>You asked a question</Title>}>
      <TypedWords shop={shop} typed={typed} kept={kept} keep={keep} />
      <section className="nx-would"><h2 className="nx-eyebrow">The answer</h2><p>{sentence(said)}</p></section>
      <Decide said="Nothing was saved. If you want something changed, say so.">
        <div className="nx-actions">
          <Button onClick={() => go(addressOf(answered(typed, BUILDS.ask, BUILDS.yes), tab))}>It's something to build</Button>
          <Go to="/ask">Ask something else</Go>
        </div>
      </Decide>
    </Page>
  );
}

/** How a request stands that is the same thing already, in a title and a line, and what its page is opened with. */
function standsAs(shop: Shop, r: Req): { title: string; said: string; action: string } {
  if (r.standing === "kept") {
    const when = r.keptOn ? `It was kept ${ago(r.keptOn, shop.now)}.` : "It was kept.";
    return { title: "This is done already", said: when, action: "See the result" };
  }
  if (r.standing === "trying") return { title: "This is already built", said: "It's waiting for you to try it.", action: "Look at it" };
  if (r.standing === "out") return { title: "You asked for this before", said: "It was set aside.", action: "See the request" };
  if (shop.inFlight.includes(r)) return { title: "This is being built", said: "It was asked for already.", action: "See its build" };
  return { title: "You asked for this already", said: lackOf(shop, r)?.said ?? "It's in your pending work.", action: "See the request" };
}

function Have({ shop, typed, r }: { shop: Shop; typed: Typed; r: Req | undefined }) {
  const go = useNavigate(), tab = useTab(), gone = "It's an older one that isn't listed here.";
  const { title, said, action } = r ? standsAs(shop, r) : { title: "You asked for this already", said: gone, action: "" };
  const same = r ? `Is this the same as “${brief(r.label, 200)}”?` : "Is this the same as an older request?";
  return (
    <Page {...NEW} title={<Title>{title}</Title>} sub={said}>
      <Said {...typed} />
      {r ? <Panel title={r.label}>{r.plain ? <p>{r.plain}</p> : null}</Panel> : null}
      <Decide said="If you meant something else, say so.">
        <div className="nx-actions">
          <Button onClick={() => go(addressOf(answered(typed, same, ELSE), tab))}>It's something else</Button>
          {r ? <Go look="primary" to={pathOf(r)}>{action}</Go> : <Go look="primary" to="/about/changes">See what changed</Go>}
        </div>
      </Decide>
    </Page>
  );
}
