import { useNavigate } from "@graview/pages";
import { useState, type FormEvent, type ReactNode } from "react";
import { readFirst } from "./ask.js";
import { watch } from "./builder.js";
import { SendIt, Starts, startsFor } from "./first-change.js";
import { Button, Chip, Go, Icon, More } from "./kit.js";
import { act, ago, count, keptBy, needs, usedOf, useShop, yours, type Ctx, type Req } from "./model.js";
import { BuildRow } from "./rows.js";
import { useSession } from "./session.js";
import { News, ReplyChip } from "./sent.js";
import { openNeed } from "./shell.js";
import { StageIcon, type Stage } from "./stage-icon.js";
import { Sure, undo } from "./undo.js";
import { Held } from "./usage.js";

/* --------------------------------------------------------------- Home */

export function Home({ context }: { context: Ctx }) {
  const shop = useShop(context), s = useSession(), go = useNavigate();
  const [said, setSaid] = useState("");
  const waiting = needs(shop, s), first = waiting.find((n) => !n.elsewhere);
  const ideas = [...shop.pending.filter((r) => r.standing === "question" && (!shop.mate || yours(r))), ...shop.pending.filter((r) => r.rank)];
  const under = [...shop.inFlight, ...shop.trying, ...shop.arrived], starts = startsFor(shop), fresh = shop.first && (shop.mate ? !under.length : !shop.requests.length);
  const start = (id: string) => { act(context.store, "build-now", { id }); watch(id); };
  const take = (x: string) => { readFirst(x); go(`/ask?say=${encodeURIComponent(x)}`); };
  const ask = (e: FormEvent) => { e.preventDefault(); if (said.trim()) take(said.trim()); };
  return (
    <div className="nx-page nx-home">
      <header className="nx-ask">
        <h1>{fresh ? "What should your first change be?" : "What do you want to build or change?"}</h1>
        <form onSubmit={ask}><label className="sr" htmlFor="ask">Describe your request</label><input id="ask" value={said} autoComplete="off" placeholder={fresh ? "Say what you want, in your own words" : starts[0]} onChange={(e) => setSaid(e.target.value)} /><Button look="primary" type="submit">Ask</Button></form>
        {fresh ? <p>Or start with one of these.</p> : <p>Say it in your own words, or try {starts.slice(0, 2).map((x, i) => <span key={x}>{i ? " or " : ""}<button type="button" onClick={() => take(x)}>{x[0]!.toLowerCase() + x.slice(1)}</button></span>)}.</p>}
      </header>
      {first ? (
        <section className={`nx-strip ${first.tone}`} aria-label="Needs you">
          <span className="nx-eyebrow">Needs you{waiting.length > 1 ? ` · ${waiting.length}` : ""}</span>
          <p><b>{first.title}.</b> {first.body}</p>
          <Button look="primary" onClick={() => openNeed(first, go)}>{first.action}</Button>
        </section>
      ) : null}
      <News shop={shop} quiet={s.quiet} />
      {first?.to === "/usage" ? null : <Held context={context} shop={shop} />}
      {fresh ? <><Starts shop={shop} />{shop.pending.length ? <More to="/pending">See all {shop.pending.length} things in the plan</More> : null}</> : <div className="nx-board">
        <Column kind="ideas" name="Ideas" said="They wait for you." count={shop.pending.length} more={<More to="/pending">See all pending work</More>}>
          {ideas.slice(0, 3).map((r) => <Card key={r.id} r={r} chip={r.standing === "question" ? <Chip tone="ask">needs an answer</Chip> : <Chip>about {count(r.size, "step")}</Chip>} act={r.standing === "question" ? <Go small to={`/ask/${r.id}`}>Answer</Go> : <Button small disabled={!!shop.stopped} onClick={() => start(r.id)}>Build it</Button>} />)}
          {shop.pending.length ? null : <p className="nx-empty">Nothing is waiting. Ideas you save for later land here.</p>}
        </Column>
        <Column kind="building" name="Building" said="It runs on its own." count={under.length} progress={under.length ? under.reduce((n, r) => n + r.progress, 0) / under.length : 0} more={shop.inFlight.length > 1 ? <More to="/building">See all builds</More> : null}>
          {shop.arrived.map((r) => <Card key={r.id} hot r={r} said={r.overlaps[0] ? `It changes the same place as your “${r.overlaps[0].label}”.` : r.testedHere ? "You tried it. Add it, or say what should change." : `${r.from} finished it. Try it, then decide.`} chip={<Chip tone="ask">from {r.from}</Chip>} act={<Go small look="primary" to={`/result/${r.id}`}>{r.testedHere ? "Decide" : "Look at it"}</Go>} />)}
          {shop.trying.map((r) => <Card key={r.id} hot r={r} said="Finished. Try it, then keep it or undo it." chip={<Chip tone="ask">ready to try</Chip>} act={<Go small look="primary" to={`/result/${r.id}`}>Try it</Go>} />)}
          {shop.inFlight.map((r) => <BuildRow key={r.id} r={r} />)}
          {under.length ? null : <p className="nx-empty">Nothing is being built. Pick an idea, or ask for something new.</p>}
        </Column>
        <Column kind="done" name="Done" said="It can still be undone." count={shop.kept.length} more={shop.kept.length > 3 ? <More to="/about/changes">See all {shop.kept.length}</More> : null}>
          {shop.kept.slice(0, 3).map((r) => s.asking === r.id ? <article key={r.id} className="nx-card ask"><Sure context={context} shop={shop} r={r} /></article> : <Card key={r.id} r={r} said={r.by ? `${keptBy(r)}.` : r.from ? `${keptBy(r)}. ${r.from} built it.` : r.reply && r.sentTo ? { added: `Everybody has it. ${r.sentTo} added it.`, asked: `${r.sentTo} asked for a change.`, "left out": `${r.sentTo} left it out.` }[r.reply] : `Kept ${ago(r.keptOn)}. ${shop.mate ? (r.sentTo ? `${r.sentTo} has it to try.` : "It is only in your copy.") : `Used ${usedOf(r)}.`}`} chip={r.reply && !r.from ? <ReplyChip r={r} /> : <Chip tone="go">{r.from ? "added" : "kept"}</Chip>} act={r.by || (r.reply && !r.from) ? <Go small to={`/result/${r.id}`}>Look</Go> : shop.mate && !r.sentTo ? <SendIt context={context} r={r} to={shop.mate} /> : <Button small look="quiet" onClick={() => undo(context, r)}><Icon name="undo" size={13} /> Undo</Button>} />)}
          {shop.kept.length ? null : <p className="nx-empty">Nothing yet. What you keep lands here.</p>}
        </Column>
      </div>}
    </div>
  );
}
function Column({ kind, name, said, count: n, progress, more, children }: { kind: Stage; name: string; said: string; count: number; progress?: number; more?: ReactNode; children: ReactNode }) {
  return <section className={`nx-col ${kind}`} aria-label={name}><header><StageIcon kind={kind} count={n} {...(progress === undefined ? {} : { progress })} size={68} /><div><h2>{name}<em>{n}</em></h2><p>{said}</p></div></header><div className="cards">{children}</div>{more ? <footer>{more}</footer> : null}</section>;
}
function Card({ r, said, chip, act: button, hot }: { r: Req; said?: string; chip: ReactNode; act: ReactNode; hot?: boolean }) {
  return <article className={`nx-card ${hot ? "hot" : ""}`}><b>{r.label}</b><p>{said ?? (r.standing === "question" ? r.question : r.done)}</p><div>{chip}{button}</div></article>;
}
