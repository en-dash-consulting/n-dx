import { useNavigate, useParams, useSearchParams } from "@graview/pages";
import { useState } from "react";
import { agreed, checking, FIRST_PAGE, pricesNow } from "../data/words.js";
import { SendIt, WhatNext } from "./first-change.js";
import { finishBuild, watch, watching } from "./builder.js";
import { Button, Chip, Disclosure, Facts, Go, Icon, Page, Panel, Tick } from "./kit.js";
import { act, checksOf, count, countText, leftIn, ofPlan, reviewed, SLOTS, today, useShop, type Ctx, type Req, type ShopWords, whoSees } from "./model.js";
import { ProductMap } from "./product-map.js";
import { began, Story } from "./story.js";
import { RexScene } from "./rex/scene.js";
import { BuildRow } from "./rows.js";
import { session, useSession } from "./session.js";
import { Reply, SeeAs, Sent } from "./sent.js";
import { ShopPreview } from "./shop-preview.js";
import { Sketch } from "./sketch.js";
import { Plan, Watching, workOf } from "./stages.js";
import { backLabel, putBack, Sure, takeOut, undo, wasOut } from "./undo.js";
import { Held } from "./usage.js";

const Gone = () => <Page trail={[{ label: "Not found" }]} title="Nothing lives here any more"><Go to="/">Go to Home</Go></Page>;

/* --------------------------------------------------------- All builds */

export function Builds({ context }: { context: Ctx }) {
  const shop = useShop(context);
  const stop = () => takeOut(context, shop.inFlight);
  return (
    <Page trail={[{ label: "Building now" }]} title="Building now" sub={shop.inFlight.length ? `${countText(shop)}. Up to ${SLOTS} run at a time, each on its own copy of your project.` : "Nothing is being built."} actions={shop.inFlight.length ? <Button onClick={stop}>Stop all</Button> : <Go look="primary" to="/pending">Pick something to build</Go>}>
      <div className="nx-builds">{shop.inFlight.map((r) => <BuildRow key={r.id} r={r} full />)}</div>
      {shop.trying.length + shop.arrived.length ? <Panel title="Finished, waiting for you">{[...shop.arrived, ...shop.trying].map((r) => <div className="nx-line" key={r.id}><b>{r.label}{r.from ? ` from ${r.from}` : ""}</b><Go small look="primary" to={`/result/${r.id}`}>Try it</Go></div>)}</Panel> : null}
    </Page>
  );
}

/* ---------------------------------------------------------- One build */

export function Building({ context }: { context: Ctx }) {
  const shop = useShop(context), go = useNavigate();
  const r = shop.request(useParams()["id"] ?? "");
  const [seen, setSeen] = useState<string | null>(null);
  if (!r) return <Gone />;
  if (["trying", "arrived", "kept"].includes(r.standing)) return (
    <Page trail={[{ label: "Building now", to: "/building" }, { label: r.label }]} title={`${r.label} is built`} sub={`${count(r.steps.length, "step")} finished. ${reviewed(r)}.`} actions={<Go look="primary" to={`/result/${r.id}`}>Try it</Go>}><section className="nx-watch"><div className="box tall"><RexScene work={workOf(r, undefined)} /></div></section></Page>
  );
  if (!["building", "paused", "queued"].includes(r.standing)) return <Page trail={[{ label: r.label }]} title={r.label} sub="This is not being built. Your project is exactly as it was." actions={<Button look="primary" disabled={!!shop.stopped} onClick={() => { act(context.store, "build-now", { id: r.id }); watch(r.id); }}>Build now</Button>}><Held context={context} shop={shop} /></Page>;
  const paused = r.standing === "paused", working = r.steps.find((s) => s.state === "working") ?? r.steps[0]!, shown = r.steps.find((s) => s.id === seen && s.state === "done") ?? working;
  return (
    <Page trail={[{ label: "Building now", to: "/building" }, { label: r.label }]} title={r.label}
      chips={<><Chip tone={paused ? "stop" : r.standing === "queued" ? "" : "go"}>{paused ? "paused" : r.standing === "queued" ? "waiting for a free slot" : "building now"}</Chip><Chip>{r.ai.label}</Chip>{r.from ? <Chip>from {r.from}</Chip> : null}</>}
      actions={<Button onClick={() => { takeOut(context, [r]); go(r.from ? `/result/${r.id}` : "/"); }} title={r.from ? `Goes back to what ${r.from} sent` : "Puts your project back to the save point taken before this started. It can carry on later."}>Stop</Button>}>
      {paused ? <section className="nx-strip stop"><span className="nx-eyebrow">Needs you</span><p><b>{shop.week(r.ai.id).used >= 1 ? `This week's ${r.ai.label} plan is used up` : `${r.ai.label} ${r.ai["state"] === "signed out" ? "was signed out" : "is at its limit"}`}.</b> This build is paused and your work so far is kept.</p>{shop.week(r.ai.id).used >= 1 ? <Go look="primary" to="/usage">See options</Go> : <Button look="primary" onClick={() => session.set({ guide: true, log: [{ who: "guide", text: "", about: r.ai.id }] })}>Get help</Button>}</section> : null}
      <div className="nx-split">
        <Watching r={r} seen={shown} live={shown === working} back={() => setSeen(null)} />
        <aside className="nx-side-card plan">
          <h2>{count(r.steps.length, "step")}</h2>
          <Plan r={r} seen={shown.id} onSee={setSeen} />
          <b>You don't need to stay.</b>
          <p>This keeps going if you close the window. You'll be told when it's ready, or if it needs you.</p>
          <Facts rows={[["Used so far", r.standing === "queued" ? "Nothing yet" : ofPlan(r.used || 0.001)], r.from ? ["Where", "In a separate copy. Yours isn't touched."] : ["Save point", r.standing === "queued" ? "Taken when it starts" : `${began(r) ?? "Taken"}. Stopping puts your project back to it.`], ["Done when", r.done]]} />
          {r.standing === "building" ? <div className="nx-protos">{watching(r.id) ? null : <button type="button" className="nx-proto" onClick={() => { watch(r.id); setSeen(null); session.set({}); }}>Prototype: play it from here</button>}<button type="button" className="nx-proto" onClick={() => finishBuild(r.id)}>Prototype: finish this now</button></div> : null}
        </aside>
      </div>
    </Page>
  );
}

/* ------------------------------------------------------------- Result */

/** Undone or stopped: what it was, and the way back. */
function Out({ context, shop, r }: { context: Ctx; shop: ShopWords; r: Req }) {
  const go = useNavigate(), stopped = r.outWas === "building";
  return (
    <Page trail={[{ label: "Pending work", to: "/pending" }, { label: r.label }]} title={`${r.label} ${stopped ? "is stopped" : "is out"}`} sub={`${wasOut(r)} ${shop.project.label} is as it was without it.`}
      actions={<><Go to={`/ask/${r.id}`}>Build it differently</Go><Button look="primary" disabled={stopped && !!shop.stopped} onClick={() => { putBack(context, [r]); if (stopped) go(`/building/${r.id}`); }}>{backLabel(r)}</Button></>}>
      <Held context={context} shop={shop} />
      <figure className="nx-cover"><Sketch large r={r} /></figure>
    </Page>
  );
}

/** The list the build was agreed on, and who can say each line is true. A tick is only for a test. */
function Agreed({ r, onLook }: { r: Req; onLook: () => void }) {
  const lines = agreed(r), [seen, setSeen] = useState<number[]>([]), yours = lines.filter((l) => l.by === "you").length;
  if (!lines.length) return null;
  return (
    <Panel title="It's done when" sub={yours ? "The list you agreed. Tests check what they can, and the rest is yours to look at." : "The list you agreed, checked line by line."}>
      <ul className="nx-fits agreed">{lines.map((l, i) => <li key={l.said} className={l.by === "test" ? "go" : l.by === "you" ? "you" : "ask"}>
        {l.by === "you" ? <label><input type="checkbox" checked={seen.includes(i)} onChange={() => { onLook(); setSeen(seen.includes(i) ? seen.filter((n) => n !== i) : [...seen, i]); }} /><span>{l.said}<small>yours to check</small></span></label>
          : <><Icon name={l.by === "test" ? "check" : "alert"} size={16} /><span>{l.said}<small>{l.by === "test" ? "a test checks this" : "not yet"}</small></span></>}</li>)}</ul>
    </Panel>
  );
}
/** Said wherever something is kept, so nobody thinks their customers have it already. */
const Seen = ({ shop, r }: { shop: ShopWords; r: Req }) => { const { lead, rest } = whoSees(shop, r); return <p className="nx-seen"><Icon name="eye" size={16} /><span><b>{lead}</b> {rest}</span></p>; };

export function Result({ context }: { context: Ctx }) {
  const shop = useShop(context), go = useNavigate(), [query, setQuery] = useSearchParams();
  const r = shop.request(useParams()["id"] ?? "");
  const [tweak, setTweak] = useState<string | null>(null);
  const [ticked, setTicked] = useState<number[]>([]), s = useSession();
  if (!r) return <Gone />;
  if (r.standing === "out") return <Out context={context} shop={shop} r={r} />;
  if (r.from && r.standing !== "kept" && !["building", "paused", "queued"].includes(r.standing)) return <Sent context={context} shop={shop} r={r} />;
  if (!["trying", "kept"].includes(r.standing)) return <Page trail={[{ label: r.label }]} title={`${r.label} isn't built`} sub="Your project is exactly as it was. The request is waiting in Pending work." actions={<><Go to="/pending">Pending work</Go><Go look="primary" to="/">Go to Home</Go></>} />;
  const kept = r.standing === "kept", c = shop.project.id === "new" && shop.parts[0]?.id === r.part?.id && r.label === "Your first page" ? FIRST_PAGE : checking(r, pricesNow(r.standing === "kept" ? shop.kept.slice(shop.kept.indexOf(r) + 1) : shop.kept)), bad = !!r.trouble, left = kept ? [] : leftIn(r), went = checksOf(r);
  const keep = () => { act(context.store, "keep", { id: r.id, on: today }); setQuery({ kept: "1" }); };
  const undone = () => go("/"), undoIt = () => undo(context, r, undone), sure = s.asking === r.id ? <section className="nx-strip ask"><Sure context={context} shop={shop} r={r} then={undone} /></section> : null;
  if (kept && query.get("kept")) {
    const added = r.adds[0], name = shop.project.label, one = shop.kept.filter((x) => !x.by).length === 1 && r.steps.length <= r.size && shop.project["firstKept"] === today;
    const stays = r.from ? `It is part of everybody's ${name} from now on, and ${r.from} was told.` : shop.mate ? (r.sentTo ? `${r.sentTo} has it to try.` : `It is in your copy of ${name}. ${shop.mate} doesn't have it yet.`) : `It is part of ${name} from now on.`;
    return (
      <Page trail={[{ label: r.label }]} title={one ? "Your first change is kept" : added && r.part ? ((shop.parts.find((p) => p.id === r.part!.id)?.does.length ?? 0) > 1 ? `${r.part.label} just grew` : `${r.part.label} is a new part of ${name}`) : `${r.label} is kept`} sub={one ? `“${r.label}” ${shop.mate ? stays.replace("It is", "is") : `is part of ${name} from now on.`} You can still undo it whenever you like.` : added ? `${added.label}. ${stays}` : stays} actions={<><Button onClick={undoIt} {...(r.from ? { title: "Takes it out for everybody" } : {})}><Icon name="undo" size={14} /> Undo</Button>{one ? null : <>{shop.mate && !r.sentTo ? <SendIt context={context} r={r} to={shop.mate} look="primary" /> : null}<Go {...(shop.mate && !r.sentTo ? {} : { look: "primary" as const })} to="/">Go to Home</Go></>}</>}>
        {sure}
        <Seen shop={shop} r={r} />
        <ProductMap parts={shop.parts} {...(added ? { landed: added.id } : {})} {...(r.part ? { lit: r.part.id } : {})} onPart={(id) => go(`/about/${id}`)} />
        {one ? <WhatNext context={context} shop={shop} r={r} /> : null}
        {r.from || r.sentTo ? <SeeAs as={r.from ?? r.sentTo!} r={r} /> : null}
      </Page>
    );
  }
  const used = () => { if (shop.first) session.set({ tried: r.id }); };
  return (
    <Page trail={[{ label: r.label }]} title={kept ? r.label : bad ? `${r.label} needs one thing first` : `${r.label} is ready to try`}
      chips={<Chip tone={kept ? "go" : went.tone}><Icon name={kept || went.tone === "go" ? "check" : "alert"} size={13} />{kept ? (r.by ? `Kept by ${r.by}` : r.from ? `Added, from ${r.from}` : r.reply === "added" ? "Everybody has it" : r.reply ? "Kept, in your copy only" : r.sentTo ? `Kept, and sent to ${r.sentTo}` : shop.mate ? "Kept, in your copy only" : "Kept") : went.said}</Chip>}
      actions={kept ? <><Button onClick={undoIt} {...(r.by || r.reply === "added" && !r.from ? { title: "Takes it out of your copy only" } : r.from ? { title: "Takes it out for everybody" } : {})}><Icon name="undo" size={14} /> {r.by || (r.reply === "added" && !r.from) ? "Undo in my copy" : "Undo"}</Button>{shop.mate && !r.by && !r.sentTo ? <SendIt context={context} r={r} to={shop.mate} look="primary" /> : null}</> : <><Button onClick={undoIt} title="Puts your project back exactly as it was. You can put this back later.">Undo</Button><Button disabled={!!shop.stopped} onClick={() => setTweak(tweak === null ? "" : null)}>Ask for a tweak</Button><Button look={bad || left.length ? "" : "primary"} onClick={keep}>{bad || left.length ? "Keep it anyway" : "Keep it"}</Button></>}>
      {sure}
      {kept ? <Reply context={context} shop={shop} r={r} /> : <Held context={context} shop={shop} />}
      <Seen shop={shop} r={r} />
      {bad ? <section className="nx-strip ask"><p><b>{r.trouble}</b> {r.troubleWhy}</p><Button look="primary" disabled={!!shop.stopped} onClick={() => { act(context.store, "ask-tweak", { id: r.id, tweak: "Add an email address to the settings", leftovers: true }); watch(r.id); go(`/building/${r.id}`); }}>Fix it</Button></section> : null}
      {left.length && !bad ? <section className="nx-strip ask"><p><b>{count(left.length, "problem was", "problems were")} left for you.</b> {left.map((p) => `${p.label}.`).join(" ")}</p><Button look="primary" disabled={!!shop.stopped} onClick={() => { act(context.store, "ask-tweak", { id: r.id, tweak: `Fix what the reviews left`, leftovers: true }); watch(r.id); go(`/building/${r.id}`); }}>{left.length > 1 ? "Fix them" : "Fix it"}</Button></section> : null}
      {tweak !== null ? <form className="nx-strip" onSubmit={(e) => { e.preventDefault(); if (!tweak.trim()) return; act(context.store, "ask-tweak", { id: r.id, tweak: tweak.trim().slice(0, 78) }); watch(r.id); go(`/building/${r.id}`); }}><label className="sr" htmlFor="tweak">What should be different?</label><input id="tweak" className="nx-field" autoFocus value={tweak} placeholder="What should be different? For example: make the button bigger" onChange={(e) => setTweak(e.target.value)} /><Button look="primary" type="submit">Build the tweak</Button></form> : null}
      <div className="nx-try">
        <div className="nx-tried"><ShopPreview request={r} shop={shop} onUse={used} />
          <Panel title="What changed"><ul className="nx-ticks">{c.changed.map(([x, y]) => <Tick key={x}><b>{x}</b> <span className="nx-dim">{y}</span></Tick>)}</ul></Panel></div>
        <aside>
          <Agreed r={r} onLook={used} />
          {c.steps.length ? <Panel title="How to check it" sub="Written for this change."><ol className="nx-checks">{c.steps.map(([x, y], i) => <li key={x}><label><input type="checkbox" checked={ticked.includes(i)} onChange={() => { used(); setTicked(ticked.includes(i) ? ticked.filter((n) => n !== i) : [...ticked, i]); }} /><span>{x}{y ? <small>{y}</small> : null}</span></label></li>)}</ol></Panel> : null}
        </aside>
      </div>
      <Disclosure id="result-details" title="How this came together" sub={r.by ? "Who asked for it, and what was done" : "Who built it, what the reviews caught and what it used"}>
        <Story r={r} saves={shop.saves(r.id).reduce((n, x) => n + x.saves.length, 0)} />
      </Disclosure>
    </Page>
  );
}
