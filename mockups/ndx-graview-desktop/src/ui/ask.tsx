import { useNavigate, useParams, useSearchParams } from "@graview/pages";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { AND, asksUs, missing, sentence } from "../data/asks.js";
import { already, pieces, tooLittle, wantsBetter, waysToBetter, type Piece } from "../data/reading.js";
import { agreed, draftOf, drafts, EXAMPLES, minutes, pricesNow, understand, type Draft } from "../data/words.js";
import { PACE, watch } from "./builder.js";
import { Starts } from "./first-change.js";
import { Button, Chip, Facts, Go, Icon, More, Page, Panel } from "./kit.js";
import { act, again as whenAgain, ago, count, share, useShop, type Ctx, type Req, type ShopWords } from "./model.js";
import { Links } from "./guide.js";
import { ProductMap } from "./product-map.js";
import { reply } from "./replies.js";
import { session, useSession } from "./session.js";
import { behind, Sketch, sketchOf } from "./sketch.js";
import { StageIcon } from "./stage-icon.js";
import { Held } from "./usage.js";

/*
 * BETWEEN ASKING AND BUILDING. A mix-up costs nothing here and a whole build
 * later, so the page has one job: let somebody see in a few seconds whether
 * they were understood. When there is nothing sensible to build yet (too few
 * words, several things at once, something that is here already) it says that
 * and offers the way on, and Build now is not there to be pressed.
 */
const to = (said: string, more = "") => `/ask?say=${encodeURIComponent(said)}${more}`;
/** Words somebody typed get read first. A start they picked was read before it was shown. */
export const readFirst = (said: string) => session.set({ reading: said });

export function Ask({ context }: { context: Ctx }) {
  const shop = useShop(context), [query] = useSearchParams(), s = useSession();
  const known = shop.request(useParams()["id"] ?? ""), again = query.get("say");
  const said = again ?? known?.said ?? EXAMPLES[0]!, mine = !!known || query.has("mine");
  const same = mine ? undefined : already(said, shop), parts = mine || same ? undefined : pieces(said, shop), fresh = parts?.filter((p) => !p.have) ?? [];
  const all = { context, shop, said, ...(known ? { known } : {}) };
  if (s.reading === said) return <Reading {...all} />;
  if (tooLittle(said) && (!known || again)) return <TellMore {...all} />;
  if (asksUs(said) && !mine) return <Question {...all} />;
  if (same) return <Have {...all} r={same} />;
  if (parts && fresh.length !== 1) return <Several {...all} parts={parts} />;
  /** Something is asked for, but one fact is missing: ask for that, and never say the same words back. */
  if (shop.parts.length && (!known || again !== null || known.standing === "question" && !draftOf(known).options?.length) && !parts && !drafts(said, shop)) return <OneThing key={said} {...all} />;
  /** One of several asked for in one sentence stays that one when the sentence is changed. */
  const own = known && again !== null ? pieces(said, shop)?.find((p) => p.d.label === known.label) : undefined;
  const d = known && again === null ? draftOf(known) : understand(own?.said ?? fresh[0]?.said ?? said, shop);
  return <Understood key={`${known?.id}${said}`} {...all} d={d} changed={again !== null} also={parts?.flatMap((p) => p.have ?? []) ?? []} />;
}
interface All { context: Ctx; shop: ShopWords; said: string; known?: Req }
const trailOf = (known?: Req) => [...(known ? [{ label: "Pending work", to: "/pending" }] : []), { label: known ? known.label : "New request" }];

/** What was said, and a way to say it again. */
function Said({ said, known }: { said: string; known?: Req }) {
  const go = useNavigate(), [editing, setEditing] = useState<string | null>(null);
  const say = (e: FormEvent) => { e.preventDefault(); const next = editing?.trim(); setEditing(null); if (!next || next === said) return; readFirst(next); go(known ? `/ask/${known.id}?say=${encodeURIComponent(next)}` : to(next), { replace: true }); };
  return editing === null ? <blockquote className="nx-said"><span className="nx-eyebrow">{known && known.said === said && !known.source.startsWith("You") ? `${known.source.split(" · ")[0]} said` : "You said"}</span><p>{said}</p><Button small look="quiet" onClick={() => setEditing(said)}>Edit</Button></blockquote>
    : <form className="nx-said" onSubmit={say}><label className="sr" htmlFor="again">Say it again</label><input id="again" className="nx-field" autoFocus value={editing} onChange={(e) => setEditing(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setEditing(null); }} /><Button small look="primary" type="submit">Read it again</Button></form>;
}
/** The decision, always in sight, with what it costs beside it. */
const Decide = ({ said, children }: { said: ReactNode; children: ReactNode }) => <footer className="nx-foot nx-decide"><p>{said}</p>{children}</footer>;

/* -------------------------------------------------------- reading it */

function Reading({ shop, said, known }: All) {
  const [at, setAt] = useState(0), steps = ["Reading what you said", shop.parts.length ? `Looking at what ${shop.project.label} already does` : "Thinking about where to start", "Sketching it"];
  useEffect(() => { const t = setTimeout(() => (at + 1 < steps.length ? setAt(at + 1) : session.set({ reading: "" })), 800 / PACE); return () => clearTimeout(t); }, [at, steps.length]);
  return (
    <Page trail={trailOf(known)} title="Reading it">
      <blockquote className="nx-said"><span className="nx-eyebrow">You said</span><p>{said}</p></blockquote>
      <section className="nx-cover reading"><StageIcon kind="ideas" size={150} /><ol role="status">{steps.map((x, i) => <li key={x} className={i < at ? "past" : i === at ? "now" : ""}>{i < at ? <Icon name="check" size={15} /> : <i className={i === at ? "nx-spin" : "ring"} aria-hidden="true" />}{x}</li>)}</ol></section>
    </Page>
  );
}

/* ----------------------------------------------- one thing, understood */

function Understood({ context, shop, said, known, d, changed, also }: All & { d: Draft; changed: boolean; also: Req[] }) {
  const go = useNavigate(), group = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState(0), [own, setOwn] = useState(""), [part, setPart] = useState(known?.part?.id ?? d.part ?? ""), [choosing, setChoosing] = useState(false);
  const [more, setMore] = useState<string[]>([]), [adding, setAdding] = useState<string | null>(null);
  const where = part ? shop.part(part) : undefined, choices = d.options ?? [], other = pick === choices.length, chosen = choices[pick];
  const ready = !d.question || !other || own.trim().length > 0, sketch = d.sketch ? { sketch: d.sketch, sketchSays: chosen?.[2] ?? d.sketchSays ?? [] } : {}, drawn = { label: d.label, ...sketch };
  /** The other things asked for in the same sentence. */
  const rest = known ? shop.pending.filter((r) => r.id !== known.id && r.said && r.said === known.said) : [];
  /** What has to be kept before this can start. */
  const waits = known?.after ? shop.request(known.after.id) : undefined;
  /** What the answer promises, first among the things that get checked. */
  const answered = !d.question ? "" : other ? sentence(own) : chosen?.[3] ?? "", done = [...(answered ? [answered] : []), ...d.done, ...more];
  const finish = (build: boolean) => {
    const answer = d.question ? (other ? own.trim() : chosen![0]) : undefined, extra = { ...sketch, ...(answer ? { answer } : {}), ...(part ? { part } : {}) };
    let id = known?.id;
    if (known) { act(context.store, "agree", { id: known.id, done: done.join(" "), plain: d.plain, plan: d.plan, ...extra, ...(changed ? { label: d.label, said } : {}) }); if (build) act(context.store, "build-now", { id: known.id }); }
    else { act(context.store, "ask", { label: d.label, said, plain: d.plain, done: done.join(" "), adds: d.adds, plan: d.plan, build, ...extra, ...(part ? {} : { newPart: d.newPart, newPartOne: d.newPartOne }) }); id = lastAsked(context); }
    if (build && id) { watch(id); go(`/building/${id}`); } else go(`/pending?saved=${id}`);
  };
  const arrows = (e: KeyboardEvent) => {
    const by = ["ArrowDown", "ArrowRight"].includes(e.key) ? 1 : ["ArrowUp", "ArrowLeft"].includes(e.key) ? -1 : 0; if (!by) return;
    e.preventDefault(); const next = (pick + by + choices.length + 1) % (choices.length + 1); setPick(next); (group.current?.children[next] as HTMLElement | undefined)?.focus();
  };
  const add = (e: FormEvent) => { e.preventDefault(); if (adding?.trim()) setMore([...more, sentence(adding)]); setAdding(adding?.trim() ? "" : null); };
  return (
    <Page trail={trailOf(known)} title="Is this right?">
      <Said said={said} {...(known ? { known } : {})} />
      <div className="nx-would"><span className="mark" aria-hidden="true">dx</span><div><p>{d.plain}</p>{rest.length ? <small>That is one part of it. {rest.map((r) => `“${r.label}”`).join(" and ")} {rest.length > 1 ? "are" : "is"} saved for later.</small> : null}</div></div>
      <div className="nx-mean">
        <figure className="nx-cover"><Sketch large r={drawn} open={!!d.question && other} />
          <figcaption>{behind(drawn) ? "This is behind the scenes. Nothing your customers see changes." : d.sketch === "speed" ? "Nothing looks different. It just opens sooner." : sketchOf(drawn) ? "Roughly like this. Color is what's new." : null}</figcaption>
          <ol className="nx-steps" aria-label="How it gets built">{d.plan.map((x, i) => <li key={x}><i>{i + 1}</i>{x}</li>)}</ol>
        </figure>
        <aside>
          {d.question ? (
            <Panel className="ask" title={d.question} sub="The one thing I need to know first.">
              <div className="nx-options" role="radiogroup" aria-label={d.question} ref={group} onKeyDown={arrows}>
                {[...choices, ["Something else", "Say it in your own words"] as [string, string]].map(([t, sub], i) => <button type="button" role="radio" aria-checked={pick === i} tabIndex={pick === i ? 0 : -1} key={t} onClick={() => setPick(i)}><i /><span><b>{t}</b><small>{sub}</small></span>{i ? null : <em>I'd pick this</em>}</button>)}
              </div>
              {other ? <><label className="sr" htmlFor="own">Your own answer</label><input id="own" className="nx-field" autoFocus value={own} maxLength={120} placeholder="Your own answer" onChange={(e) => setOwn(e.target.value)} /></> : null}
            </Panel>
          ) : null}
          <Panel title="It's done when" sub="The result is checked against this list.">
            <ul className="nx-fits">{done.map((x, i) => <li key={x} className={x === answered ? "yours" : ""}><i className="ring" aria-hidden="true" /><span>{x}{x === answered ? <em>your answer</em> : null}</span>{i >= done.length - more.length ? <button type="button" className="icon" aria-label={`Take off: ${x}`} title="Take it off" onClick={() => setMore(more.filter((m) => m !== x))}><Icon name="close" size={13} /></button> : null}</li>)}</ul>
            {adding === null ? <Button small look="quiet" className="nx-plus" onClick={() => setAdding("")}><Icon name="plus" size={13} /> Add something it must do</Button>
              : <form className="nx-inline" onSubmit={add}><label className="sr" htmlFor="must">Something it must do</label><input id="must" className="nx-field" autoFocus value={adding} maxLength={120} placeholder="It must…" onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setAdding(null); }} /><Button small type="submit">{adding.trim() ? "Add" : "Close"}</Button></form>}
          </Panel>
          {also.map((r) => <p className="nx-aside" key={r.id}><Icon name="check" size={14} /><span><b>{r.label}.</b> {r.standing === "kept" ? `${shop.project.label} already does this, so I left it out.` : "This is already on its way, so I left it out."} <More to={linkTo(r)}>See it</More></span></p>)}
          {shop.first ? null : choosing ? <div className="nx-chips" role="group" aria-label="Where it goes">{shop.parts.map((p) => <button type="button" className="nx-pick" aria-pressed={part === p.id} key={p.id} onClick={() => { setPart(p.id); setChoosing(false); }}>{p.label}</button>)}{d.newPart ? <button type="button" className="nx-pick" aria-pressed={!part} onClick={() => { setPart(""); setChoosing(false); }}>{d.newPart} (new)</button> : null}</div>
            : <p className="nx-aside"><Icon name="about" size={14} /><span>Goes in <b>{where?.label ?? d.newPart ?? "no part yet"}</b>{where || !d.newPart ? null : ", a new part of your project"}. <button type="button" onClick={() => setChoosing(true)}>Change</button></span></p>}
        </aside>
      </div>
      <Held context={context} shop={shop} />
      <Decide said={waits ? <><b>This starts once “{waits.label}” is kept.</b> It builds on it. <More to={linkTo(waits)}>See that one</More></> : shop.stopped ? <>New builds wait until {whenAgain(shop.builder)}. <More to="/usage">See why</More></> : <><b>About {minutes(d.plan.length)} minutes, and about {share(shop.typical)} of this week's plan.</b> Your project is saved first, and you can stop at any time.</>}>
        <Button look={shop.stopped || waits ? "primary" : ""} onClick={() => finish(false)} disabled={!ready}>Save for later</Button><Button look={shop.stopped || waits ? "" : "primary"} onClick={() => finish(true)} disabled={!ready || !!shop.stopped || !!waits}>Build now</Button>
      </Decide>
    </Page>
  );
}
const lastAsked = (context: Ctx) => ([...(context.store as unknown as { graph: { nodesOfKind(kind: string): Iterable<{ id: string }> } }).graph.nodesOfKind("request")].at(-1)?.id);
const linkTo = (r: Req) => ["trying", "arrived", "kept", "out"].includes(r.standing) ? `/result/${r.id}` : ["building", "paused", "queued"].includes(r.standing) ? `/building/${r.id}` : r.standing === "held" ? "/pending" : `/ask/${r.id}`;

/* ------------------------------------------------- too little to go on */

function TellMore({ shop, said, known }: All) {
  const go = useNavigate(), [more, setMore] = useState(""), better = wantsBetter(said), ways = better ? waysToBetter(shop) : [];
  const say = (e: FormEvent) => { e.preventDefault(); const next = more.trim(); if (!next) return; readFirst(next); go(known ? `/ask/${known.id}?say=${encodeURIComponent(next)}` : to(next), { replace: true }); };
  return (
    <Page trail={trailOf(known)} title={better ? "Better how?" : "Tell me a little more"} sub="I'd only be guessing, so I haven't planned anything yet.">
      <blockquote className="nx-said"><span className="nx-eyebrow">You said</span><p>{said}</p></blockquote>
      <form className="nx-ask-more" onSubmit={say}><label className="sr" htmlFor="more">Say a little more</label><input id="more" className="nx-field" autoFocus value={more} placeholder={better ? "What would you notice first if it were better?" : "What should somebody be able to do?"} onChange={(e) => setMore(e.target.value)} /><Button look="primary" type="submit" disabled={!more.trim()}>Read it</Button></form>
      <h2 className="nx-or">{ways.length > 2 ? "Or did you mean one of these? They are already in Pending work." : "Or start with one of these."}</h2>
      {ways.length > 2 ? <div className="nx-starts">{ways.map(({ said: how, r }) => <button type="button" key={r.id} onClick={() => go(`/ask/${r.id}`)}><span aria-hidden="true"><Sketch large r={r} /></span><b>{how}</b><span className="nx-dim">{r.label}</span><span className="nx-chips"><Chip>about {count(r.size, "step")}</Chip>{r.question ? <Chip tone="ask">one question</Chip> : null}</span></button>)}</div> : <Starts shop={shop} />}
    </Page>
  );
}

/* ------------------------------------------------ one fact is missing */

/** The one thing to know before anything can be planned. The answer is added to what was said, so both are read together. */
function OneThing({ context, shop, said, known }: All) {
  const go = useNavigate(), [more, setMore] = useState(""), m = missing(said, pricesNow(shop.kept)), first = said.split(AND)[0]!;
  const answer = (text: string) => { const next = `${first}${AND}${text.trim()}`; if (!text.trim()) return; readFirst(next); go(known ? `/ask/${known.id}?say=${encodeURIComponent(next)}` : to(next), { replace: true }); };
  const later = () => { if (!known) act(context.store, "ask", { label: understand(first, shop).label, said: first, plain: "", done: "", adds: "", question: m.question }); go(`/pending?saved=${known?.id ?? lastAsked(context)}`); };
  return (
    <Page trail={trailOf(known)} title={m.question} sub={m.why}>
      <Said said={said} {...(known ? { known } : {})} />
      <form className="nx-ask-more" onSubmit={(e: FormEvent) => { e.preventDefault(); answer(more); }}><label className="sr" htmlFor="more">{m.question}</label><input id="more" className="nx-field" autoFocus value={more} maxLength={160} placeholder={m.hint} onChange={(e) => setMore(e.target.value)} /><Button look="primary" type="submit" disabled={!more.trim()}>Read it</Button></form>
      {m.picks.length ? <div className="nx-chips" role="group" aria-label="Or pick one">{m.picks.map((x) => <button type="button" className="nx-pick" key={x} onClick={() => answer(x)}>{x}</button>)}</div> : null}
      <figure className="nx-cover">{m.sketch ? <Sketch large open r={{ label: said, sketch: m.sketch, sketchSays: m.sketchSays ?? [] }} /> : <span className="nx-bulb"><StageIcon kind="ideas" size={120} /></span>}<figcaption>{m.sketch ? "This is as far as I got. The question mark is what I need from you." : "Say what somebody would see, or be able to do. One sentence is enough."}</figcaption></figure>
      <Decide said="Nothing is planned or built yet."><Button onClick={later}>Save for later</Button></Decide>
    </Page>
  );
}

/** A question wants an answer, not a build. */
function Question({ shop, said }: All) {
  const go = useNavigate(), a = reply(said, shop);
  return (
    <Page trail={trailOf()} title="You asked a question" sub="So here is the answer. Nothing is planned or built.">
      <Said said={said} />
      <div className="nx-would"><span className="mark" aria-hidden="true">dx</span><div>{a.text.split("\n\n").map((x) => <p key={x}>{x}</p>)}{a.links ? <Links links={a.links} /> : null}</div></div>
      <Decide said="If you want something changed instead, say so."><Button onClick={() => go(to(said, "&mine=1"))}>It's something to build</Button><Button look="primary" onClick={() => { session.set((was) => ({ guide: true, log: [...was.log, { who: "you", text: said }, { who: "guide", ...a }] })); go("/"); }}>Ask the Guide more</Button></Decide>
    </Page>
  );
}

/* ------------------------------------------------ several things at once */

function Several({ context, shop, said, parts }: All & { parts: Piece[] }) {
  const go = useNavigate(), fresh = parts.filter((p) => !p.have), have = parts.filter((p) => p.have), all = fresh.reduce((n, p) => n + minutes(p.d.plan.length), 0);
  const save = () => {
    const made: Record<string, string> = {};
    for (const p of fresh) {
      const { d } = p, before = p.after ? made[p.after] ?? parts.find((x) => x.key === p.after)?.have?.id : undefined;
      if (act(context.store, "ask", { label: d.label, said, plain: d.plain, done: d.done.join(" "), adds: d.adds, plan: d.plan, ...(d.sketch ? { sketch: d.sketch, sketchSays: d.sketchSays ?? [] } : {}), ...(d.part ? { part: d.part } : { newPart: d.newPart, newPartOne: d.newPartOne }), ...(d.question ? { question: d.question } : {}), ...(before ? { after: before } : {}) })) made[p.key] = lastAsked(context)!;
    }
    return Object.values(made);
  };
  return (
    <Page trail={trailOf()} title={fresh.length ? `That's ${count(fresh.length, "thing")}` : "You already have these"} sub={fresh.length ? "I'd build them one at a time, so you can try each one before the next." : "Everything you asked for is here or on its way."}>
      <Said said={said} />
      {fresh.length ? <ol className="nx-several">{fresh.map((p, i) => <li key={p.key}><Sketch large r={{ label: p.d.label, ...(p.d.sketch ? { sketch: p.d.sketch, sketchSays: p.d.sketchSays ?? [] } : {}) }} /><h2><i>{i + 1}</i>{p.d.label}</h2><p>{p.d.plain}</p><div className="nx-chips"><Chip>about {minutes(p.d.plan.length)} minutes</Chip>{p.d.question ? <Chip tone="ask">one question</Chip> : null}{p.after ? <Chip>after number {fresh.findIndex((x) => x.key === p.after) + 1 || "one you have"}</Chip> : null}</div></li>)}</ol> : null}
      {have.map(({ have: r }) => <p className="nx-aside wide" key={r!.id}><Icon name="check" size={15} /><span><b>{r!.label}.</b> {r!.standing === "kept" ? `${shop.project.label} already does this, so there is nothing to build.` : "This is already on its way, so I left it out."} <More to={linkTo(r!)}>See it</More></span></p>)}
      <Decide said={fresh.length ? <><b>About {all} minutes in all.</b> Nothing is built yet. They wait in Pending work, in this order.</> : "Nothing to add."}>
        {fresh.length ? <><Button onClick={() => go(`/pending?saved=${save().join(",")}`)}>Save all {fresh.length} for later</Button><Button look="primary" onClick={() => { const [first] = save(); go(first ? `/ask/${first}` : "/pending"); }}>Start with number 1</Button></> : <Go look="primary" to="/pending">Pending work</Go>}
      </Decide>
    </Page>
  );
}

/* --------------------------------------------------- it is here already */

function Have({ shop, said, r }: All & { r: Req }) {
  const go = useNavigate(), name = shop.project.label, going = ["building", "paused", "queued"].includes(r.standing), open = { to: linkTo(r) };
  const is = r.standing === "kept" ? { title: `${name} already does this`, said: `${r.by ? `${r.by} kept it` : r.from ? `You added it` : "You kept it"} ${ago(r.keptOn)}. There is nothing to build.`, action: "See it" }
    : r.standing === "out" ? { title: r.outWas === "building" ? "You started this, then stopped it" : "You had this, and took it out", said: r.outWas === "building" ? "It can carry on from where it stopped." : "It is set aside as it was. Putting it back builds nothing again.", action: "See it" }
    : r.standing === "arrived" ? { title: `${r.from} already built this`, said: "It is waiting for you to try.", action: "Look at it" }
    : r.standing === "trying" ? { title: "This is already built", said: "It is waiting for you to try, and then to keep it or undo it.", action: "Try it" }
    : going ? { title: "This is being built right now", said: "You'll be told when it's ready.", action: "Watch it" }
    : r.standing === "held" ? { title: `${r.holder} is already on this`, said: `Building it here too would make it twice. It is in Pending work, with ${r.holder}'s name on it.`, action: "Pending work" }
    : { title: "You already have this idea", said: r.question ? "It is in Pending work, with one question to answer." : r.standing === "waiting" ? `It is in Pending work, and starts once “${r.after?.label}” is kept.` : r.standing === "ready" ? "It is in Pending work, ready to build." : "It is in Pending work, and needs a little more from you.", action: "Open it" };
  const adds = r.adds[0]?.id, spot = shop.parts.some((p) => p.does.some((x) => x.id === adds)) ? { does: adds! } : r.part ? { part: r.part.id } : undefined;
  return (
    <Page trail={trailOf()} title={is.title} sub={is.said}>
      <Said said={said} />
      <div className="nx-mean">
        {r.standing === "kept" && spot ? <Panel className="nx-here"><ProductMap parts={shop.parts} {...(r.part ? { lit: r.part.id } : {})} mark={{ ...spot, title: r.label, said: r.part?.label ?? "" }} /></Panel> : <figure className="nx-cover"><Sketch large r={r} /></figure>}
        <aside><Panel title={r.label}><Facts rows={[...(r.done ? [["What it does", agreed(r).map((l) => l.said).join(" ")] as [ReactNode, ReactNode]] : []), ["Asked by", r.source.split(" · ")[0]!.replace("You", r.by ?? "You")], ...(r.part ? [["Part of", r.part.label] as [ReactNode, ReactNode]] : [])]} /></Panel></aside>
      </div>
      <Decide said="If you meant something else, say so, and I'll take it as its own request."><Button onClick={() => go(to(said, "&mine=1"))}>It's something else</Button><Go look="primary" {...open}>{is.action}</Go></Decide>
    </Page>
  );
}
