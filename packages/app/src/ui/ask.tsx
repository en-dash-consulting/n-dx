import { Link, useNavigate, useSearchParams } from "@graview/pages";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { AppActs, Asking } from "../contract.js";
import { ActButton } from "./act-button.js";
import { DraftPage } from "./ask-draft.js";
import { Decide, isEditing, NEW, Said, sendNothing, Title, TypedWords, useGoOn, type Field, type StateProps } from "./ask-parts.js";
import { addressOf, ELSE, keyOf, leftOpen, sentAs, typedIn, type Answered, type Typed } from "./asking.js";
import { stoppedLine } from "./build.js";
import { Discarded } from "./discarded.js";
import { useKept, useTab, useWholeTab } from "./kept.js";
import { Button, Go, Page, Panel } from "./kit.js";
import { isLeft, pathOf, useShop, type Ctx, type Req, type Shop } from "./model.js";
import { useWhenDone } from "./on-its-way.js";
import { useAct, Ways, type Acting } from "./refused.js";
import { lackOf } from "./settle.js";
import { NoPlan } from "./unread.js";
import { NotSaved } from "./unsaved-list.js";
import { askNew, discard, entryOf, isChanging, leftIn, saved, savedAs, useTyping, withOwn, type BringBack, type Entry } from "./unsaved.js";
import { ago, brief, NOT_HERE, sentence } from "./words.js";

/*
 * BETWEEN ASKING AND A REQUEST. A mix-up costs nothing here and a whole build
 * later, so each page lets somebody see in a few seconds whether they were
 * understood. Only the server says what was: here is one page for each of the
 * four things a reading can be, one while it reads and one when it can't.
 * What was typed on them is in unsaved.ts, which is what keeps it.
 */
export function Ask({ context }: { context: Ctx }) {
  const shop = useShop(context), tab = useTab(), [query] = useSearchParams(), typed = typedIn(query, tab);
  return typed ? <Asked key={keyOf(typed)} shop={shop} typed={typed} /> : <Start shop={shop} />;
}

/** Nothing was typed yet. */
function Start({ shop }: { shop: Shop }) {
  const [said, type] = useTyping(), go = useNavigate(), tab = useTab(), id = useId();
  const able = shop.can("read") || shop.can("save"), [touched, setTouched] = useState(false);
  const why = "This project can't take new requests right now.";
  // A field with words in it is never taken away, nor one that is being emptied.
  if (!able && !said && !touched) {
    return (
      <Page
        {...NEW} title={<Title>Ask for something</Title>} sub={shop.planless ? undefined : why}
        actions={<Go to="/pending">See pending work</Go>}
      >
        <NoPlan shop={shop} />
        <NotSaved shop={shop} />
      </Page>
    );
  }
  const ask = (e: FormEvent) => {
    e.preventDefault();
    if (able && said.trim()) go(askNew(said.trim(), tab));
  };
  const write = (words: string) => {
    setTouched(true);
    type(words);
  };
  const cant = shop.planless ? NOT_HERE : `${why} What you typed is kept.`;
  const sub = able ? "You see what was understood before anything is saved." : cant;
  return (
    <Page {...NEW} title={<Title>What do you want to build or change?</Title>} sub={sub}>
      <NoPlan shop={shop} />
      <form className="nx-panel" onSubmit={ask}>
        <label htmlFor={id}>Say it in your own words</label>
        <textarea id={id} className="nx-field" rows={5} value={said} onChange={(e) => write(e.target.value)} />
        <div className="nx-actions"><Button look="primary" type="submit" disabled={!able || !said.trim()}>Ask</Button></div>
      </form>
      <NotSaved shop={shop} />
    </Page>
  );
}

/**
 * One thing that was typed: what came of reading it, or the request it became already. Which of the two is settled as the
 * page opens, and only the person changes it: what happens elsewhere is said above it and swaps nothing under somebody
 * who types. The page of the request can show words that are being changed, so those are no reason for the other one.
 */
function Asked({ shop, typed }: { shop: Shop; typed: Typed }) {
  const tab = useWholeTab(), entry = keyOf(typed);
  /** What this page last had. A save can let go of the entry while it is open, and what is typed next goes on from this. */
  const last = useRef<Entry>(undefined), [kept, patch] = useKept<Entry>(entry, last.current ?? entryOf(typed, tab));
  last.current = kept;
  const keep = (some: Partial<Entry>) => patch({ ...some, at: Date.now() });
  const id = savedAs(typed, tab), r = id ? shop.requests.find((x) => x.id === id) : undefined, had = useRef(r);
  if (r) had.current = r;
  const left = leftIn(kept, tab), [field, setField] = useState<Field>({});
  const [at, setAt] = useState<{ have: boolean; back?: BringBack }>(() => ({ have: !!r && left.every((p) => p.of === "words") }));
  // The request is gone, so the words are read after all, once nobody is changing them.
  if (at.have && !r && !isEditing(kept, field) && !field.used && !shop.missing("plan")) setAt({ have: false });
  useEffect(() => {
    // As the page opens, and when the request it showed goes away: what was typed is on the list from here on, whatever
    // becomes of it, and so is the way back.
    if (tab.get(entry) || at.have) return;
    keep({});
    addressOf(typed, tab);
  }, [at.have]);
  const { back } = at, bringBack = () => {
    back?.();
    setAt({ have: false });
  };
  const state = { shop, kept, keep, field, onField: setField };
  const notHere = shop.planless ? <><NoPlan shop={shop} /><p role="status">{NOT_HERE}</p></> : null;
  if (at.have) {
    const since = <>{notHere}{back ? <Discarded onBack={bringBack} /> : null}</>;
    return <Have {...state} locked={false} since={since} r={r ?? had.current} />;
  }
  const drop = () => {
    last.current = undefined;
    setField({});
    setAt({ have: true, back: discard(entry, tab) });
  };
  const more = left.some((p) => p.of !== "words" || p.text !== typed.said);
  return <One {...state} since={r ? <Since r={r} onDrop={more ? drop : undefined} /> : notHere} />;
}

/** These words were saved, by another way than this page. `onDrop`: more was typed here. */
const Since = ({ r, onDrop }: { r: Req; onDrop: (() => void) | undefined }) => (
  <section className="nx-strip" aria-label="Saved in the meantime">
    <p>
      These words were saved as <Link to={pathOf(r)}>“{brief(r.label)}”</Link>. {onDrop ? "What else you typed here isn't in it. " : ""}
      Saving this makes another request.
    </p>
    {onDrop ? <Button small onClick={onDrop}>Discard the rest</Button> : null}
  </section>
);

/** What came of one thing that was typed. It is read once, and a reload finds what was read. */
function One(state: Omit<StateProps, "locked">) {
  const { shop, kept } = state, { typed, reading } = kept, entry = keyOf(typed), about = sentAs(typed);
  const tab = useTab(), go = useNavigate(), place = useRef<HTMLElement>(null);
  /** The server read it and had nothing to say of it. */
  const [nothing, setNothing] = useState(false);
  const acting = useAct({
    about, place, entry, slot: "read", words: typed.said,
    // Kept also when nobody is here anymore, since it was a model call. What was discarded meanwhile stays gone.
    onDone(done) {
      if (done.act === "save") saved(entry, typed, done.args as AppActs["save"], done.id, tab);
      else if (done.reading && tab.get(entry)) tab.set(entry, { ...tab.get<Entry>(entry), reading: done.reading });
    },
  });
  useWhenDone(entry, ({ act, args, id, unbuilt, reading: read }) => {
    if (act !== "save" && act !== "read") return;
    if (act === "read") {
      // A save of the same words can have let go of the entry meanwhile. This page is still open on it, so it keeps its reading.
      if (read && !tab.get(entry)) state.keep({});
      return setNothing(!read);
    }
    // It is saved, and why it isn't being built is said on its own page.
    if (unbuilt) go(`/requests/${id}`, { replace: true });
    else if (args["build"] && id) go(`/building/${id}`, { replace: true });
    else go(id ? `/pending?saved=${encodeURIComponent(id)}` : "/pending", { replace: true });
  });
  const { busy } = acting;
  // Settled as the page opens: a server that can read only later was sent nothing to read. Nor is anything read by itself
  // where a save was left on its way, since that would take the place of its refusal.
  const [reads] = useState(!reading && shop.can("read") && busy?.act !== "save"), first = useRef(reads);
  useEffect(() => {
    if (!first.current) return;
    first.current = false;
    void acting.ask("read", "read", about);
  });
  const all = { ...state, locked: !!busy };
  if (reading?.of === "draft") return <DraftPage {...all} draft={reading.draft} />;
  if (reading?.of === "asking") return <Question {...all} asking={reading.asking} />;
  if (reading?.of === "answer") return <Answer {...all} said={reading.said} />;
  if (reading?.of === "already") return <Have {...all} r={shop.requests.find((x) => x.id === reading.id)} />;
  if (acting.refused) return <NotRead {...all} acting={acting} />;
  if (!reads || nothing || busy?.act === "save") return <AsItIs {...all} />;
  return <BeingRead {...all} />;
}

/** How long it may take before that is said, in milliseconds. */
const SOON = 500;
function BeingRead(state: StateProps) {
  const [slow, setSlow] = useState(false), { kept, field, since } = state;
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SOON);
    return () => clearTimeout(timer);
  }, []);
  return (
    <Page {...NEW} title={<Title>Your request</Title>}>
      {isChanging(kept) || field.cancelled ? <TypedWords {...state} /> : <>{since}<Said {...kept.typed} /></>}
      <p role="status">{slow ? "Reading what you typed. This can take a few seconds." : ""}</p>
    </Page>
  );
}

/* ------------------------------------------------- when it can't be read */

const KEEP = "Keep what you typed";

/** Words that are kept as an idea, with the details left for later. Some projects always go this way, so it reads as any other page. */
function AsItIs(state: StateProps) {
  const sub = state.shop.planless ? undefined : "You can save what you typed as it is, and agree on the details later.";
  return (
    <Page {...NEW} title={<Title>{KEEP}</Title>} sub={sub}>
      <TypedWords {...state} />
      <Decide changing={isChanging(state.kept)}>
        <div className="nx-actions"><SaveAsItIs kept={state.kept} look="primary" /></div>
      </Decide>
    </Page>
  );
}
/** An answer that is typed and not sent is saved too. Without one, the question that is open is, and can be answered later. */
function SaveAsItIs({ kept, look = "" }: { kept: Entry; look?: "" | "primary" }) {
  const tab = useTab(), entry = keyOf(kept.typed), all = withOwn(kept), { typed, reading } = kept;
  const args = all === typed && reading?.of === "asking" ? leftOpen(typed, reading.asking.ask) : sentAs(all);
  return (
    <ActButton
      act="save" args={args} look={look} busy="Saving…" entry={entry} slot="save" words={kept.typed.said}
      onDone={({ act, args, id }) => { if (act === "save") saved(entry, all, args as AppActs["save"], id, tab); }}
    >
      Save it as it is
    </ActButton>
  );
}

function NotRead({ acting, ...state }: StateProps & { acting: Acting }) {
  const { refused } = acting, saves = !!refused?.ways.some((way) => "act" in way && way.act === "save");
  return (
    <Page {...NEW} title={<Title>{saves ? KEEP : "This isn't read yet"}</Title>} sub={refused?.said}>
      <TypedWords {...state} />
      <Decide changing={isChanging(state.kept)}>
        <Ways acting={acting} lead />
        {refused?.unanswered && !saves ? <div className="nx-actions"><SaveAsItIs kept={state.kept} /></div> : null}
      </Decide>
    </Page>
  );
}

/* ---------------------------------------------------- what a reading is */

/** The one thing to know before it can be planned. An answer is read together with what was typed. */
function Question({ asking, ...state }: StateProps & { asking: Asking }) {
  const { shop, kept, keep, locked } = state, go = useGoOn(kept), id = useId(), { typed, answer: own = "" } = kept;
  // An answer goes on with the words as they were, and would leave the new ones behind.
  const changing = isChanging(kept), all = withOwn(kept), theirs = all.answers.slice(typed.answers.length);
  /** What they typed goes along with what they pick, as one answer. */
  const pick = (answer: string) => {
    const beside = theirs.map((own): Answered => ({ ...own, beside: true }));
    go({ ...typed, answers: [...typed.answers, { question: asking.ask, answer, picked: true }, ...beside] });
  };
  const send = (e: FormEvent) => {
    sendNothing(e);
    if (theirs.length && !changing && !locked) go(all);
  };
  return (
    <Page {...NEW} title={<Title>{asking.ask}</Title>} sub={asking.why}>
      <TypedWords {...state} />
      {asking.picks.length ? (
        <div className="nx-options" role="group" aria-label="Pick an answer">
          {asking.picks.map((x) => <button type="button" key={x} disabled={changing || locked} onClick={() => pick(x)}>{x}</button>)}
        </div>
      ) : null}
      <form className="nx-panel" onSubmit={send}>
        <label htmlFor={id}>{asking.picks.length ? "Or say it in your own words" : "Say it in your own words"}</label>
        <textarea id={id} className="nx-field" rows={3} readOnly={locked} value={own} onChange={(e) => keep({ answer: e.target.value })} />
        <div className="nx-actions">
          <Button look="primary" type="submit" disabled={!theirs.length || changing || locked}>Answer</Button>
        </div>
      </form>
      {shop.can("save") || changing ? (
        <Decide said="Not sure yet? You can answer this later." changing={changing}>
          <div className="nx-actions"><SaveAsItIs kept={kept} /></div>
        </Decide>
      ) : null}
    </Page>
  );
}

const BUILDS = { question: "Is this something to build?", answer: "Yes, it's something to build.", picked: true as const };

/** A question wants an answer and not a request. */
function Answer({ said, ...state }: StateProps & { said: string }) {
  const { kept: { typed } } = state, go = useGoOn(state.kept);
  return (
    <Page {...NEW} title={<Title>You asked a question</Title>}>
      <TypedWords {...state} />
      <section className="nx-would"><h2 className="nx-eyebrow">The answer</h2><p>{sentence(said)}</p></section>
      <Decide said="Nothing was saved. If you want something changed, say so." changing={isChanging(state.kept)}>
        <div className="nx-actions">
          <Button onClick={() => go({ ...typed, answers: [...typed.answers, BUILDS] })}>It's something to build</Button>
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
  if (r.standing === "out") {
    return { title: "You asked for this before", said: isLeft(r) ? stoppedLine(r) : "It was set aside.", action: "See the request" };
  }
  if (shop.inFlight.includes(r)) return { title: "This is being built", said: "It was asked for already.", action: "See its build" };
  return { title: "You asked for this already", said: lackOf(shop, r)?.said ?? "It's in your pending work.", action: "See the request" };
}

function Have({ r, ...state }: StateProps & { r: Req | undefined }) {
  const { shop, kept: { typed } } = state, go = useGoOn(state.kept), gone = "It's an older one that isn't listed here.";
  const { title, said, action } = r ? standsAs(shop, r) : { title: "You asked for this already", said: gone, action: "" };
  const question = r ? `Is this the same as “${brief(r.label, 200)}”?` : "Is this the same as an older request?";
  return (
    <Page {...NEW} title={<Title>{title}</Title>} sub={said}>
      <TypedWords {...state} />
      {r ? <Panel title={r.label}>{r.plain ? <p>{r.plain}</p> : null}</Panel> : null}
      <Decide said="If you meant something else, say so." changing={isChanging(state.kept)}>
        <div className="nx-actions">
          <Button onClick={() => go({ ...typed, answers: [...typed.answers, { question, answer: ELSE, picked: true }] })}>
            It's something else
          </Button>
          {r ? <Go look="primary" to={pathOf(r)}>{action}</Go> : <Go look="primary" to="/about/changes">See what changed</Go>}
        </div>
      </Decide>
    </Page>
  );
}
