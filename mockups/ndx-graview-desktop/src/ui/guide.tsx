import { useNavigate } from "@graview/pages";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { STORIES, understand } from "../data/words.js";
import { watch } from "./builder.js";
import { Button, Chip, Go, Icon, More } from "./kit.js";
import { act, again, type Ctx, type Need, type ShopWords } from "./model.js";
import { reply, type Link as Way } from "./replies.js";
import { BuildRow } from "./rows.js";
import { session, useSession, type Said } from "./session.js";
import { openNeed } from "./shell.js";
import { PlanBar } from "./usage.js";

/*
 * THE GUIDE: one place that explains, beside whatever you were looking at.
 * When an AI is blocked its answers come from the records alone, so it still
 * works at the moment it is needed most.
 */
const ASKS = ["What is this project?", "Can my customers see my changes?", "How do I undo something?", "Does anything need me?"];
/** The places an answer ends at. On a narrow window the Guide covers the page, so it steps aside. */
export const Links = ({ links }: { links: Way[] }) => <div className="ways" onClick={() => { const s = session.get(); if (s.wide || s.narrow) session.set({ guide: false, wide: false }); }}>{links.map((x) => <Go small key={x.to} to={x.to}>{x.label}</Go>)}</div>;

const PAST: Record<"wording" | "start", Said[]> = {
  wording: [{ who: "you", text: "What should the contact page say at the top?" }, { who: "guide", text: "“Questions about an order, or a cake for Saturday? Write to us.” It says who it is for and what to ask.\n\nIt is already on the Contact page that is ready to try." }],
  start: [{ who: "you", text: "How do I get something built?" }, { who: "guide", text: "Say it on Home in one sentence. You check what was understood, press Build now, and try the result when it is ready.\n\nNothing becomes part of your project until you press Keep it." }],
};

export function GuidePanel({ context, shop, waiting }: { context: Ctx; shop: ShopWords; waiting: Need[] }) {
  const s = useSession();
  const go = useNavigate();
  const [text, setText] = useState("");
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [s.log.length]);
  const blocked = shop.builder["state"] !== "connected";
  const put = (i: number, patch: Partial<Said>) => session.set((was) => ({ log: was.log.map((x, n) => (n === i ? { ...x, ...patch } : x)) }));
  const ask = (q: string) => {
    if (!q.trim()) return;
    const said = reply(q, shop, waiting.length);
    session.set((was) => ({ log: [...was.log, { who: "you", text: q }, { who: "guide", ...said }] }));
    setText("");
  };
  const take = (i: number, about: string, n: number) => {
    const way = STORIES[about]!.ways[n]!;
    const [what, state] = way.does.split(":");
    if (what) act(context.store, "set-assistant", { id: what, state: state! });
    put(i, { used: way.label });
    session.set((was) => ({ log: [...was.log, { who: "you", text: way.label }, { who: "guide", text: way.said }] }));
  };
  const start = (i: number, said: string, build: boolean) => {
    const d = understand(said, shop);
    act(context.store, "ask", { label: d.label, said, plain: d.plain, done: d.done.join(" "), adds: d.adds, plan: d.plan, build, ...(d.sketch ? { sketch: d.sketch, sketchSays: d.sketchSays ?? [] } : {}), ...(d.part ? { part: d.part } : { newPart: d.newPart, newPartOne: d.newPartOne }) });
    const made = [...(context.store as any).graph.nodesOfKind("request")].at(-1)?.id as string | undefined;
    if (build && made) watch(made);
    put(i, { used: build ? "Building started" : "Saved as an idea" });
  };

  const page = s.wide || s.narrow, Tag = page ? "main" : "aside", Name = page ? "h1" : "b"; // it covers the page, so it is the page
  return (
    <Tag className="nx-guide" {...(page ? {} : { "aria-label": "Guide" })}>
      {s.wide ? <div className="past"><Button small onClick={() => session.set({ log: [] })}><Icon name="plus" size={13} /> New conversation</Button><span className="nx-eyebrow">Today</span><button type="button" aria-current="true">{s.log.find((x) => x.who === "you")?.text ?? (s.log.length ? "Why did my build stop?" : "New conversation")}</button><button type="button" onClick={() => session.set({ log: PAST.wording })}>Wording for the contact page</button><span className="nx-eyebrow">Yesterday</span><button type="button" onClick={() => session.set({ log: PAST.start })}>Getting started with the sample</button></div> : null}
      <div className="talk">
        <header><Icon name="guide" /><Name>Guide</Name><Chip tone={blocked ? "ask" : ""}>{blocked ? "Built-in answers" : `Answering with ${shop.builder.label}`}</Chip><i />
          <button type="button" className="icon" aria-label={s.wide ? "Make the Guide smaller" : "Make the Guide full size"} onClick={() => session.set({ wide: !s.wide })}><Icon name="wide" size={15} /></button>
          <button type="button" className="icon" aria-label="Close the Guide" onClick={() => session.set({ guide: false, wide: false })}><Icon name="close" size={16} /></button></header>
        <div className="log" ref={log} aria-live="polite">
          {s.log.length === 0 ? <div className="hello"><span className="mark">dx</span><h2>How can I help with {shop.project.label}?</h2><p>Ask what is happening, why something stopped, or say what you want built.</p><div>{ASKS.map((q) => <button type="button" key={q} onClick={() => ask(q)}>{q}</button>)}</div></div> : null}
          {s.log.map((m, i) => {
            const story = m.about ? STORIES[m.about] : undefined;
            const d = m.card === "draft" ? understand(m.draft!, shop) : null;
            return (
              <div key={i} className={`said ${m.who}`}>
                {(story?.text ?? m.text).split("\n\n").map((p) => <p key={p}>{p}</p>)}
                {story && !m.used ? <div className="ways">{story.ways.map((w, n) => <Button key={w.label} look={w.primary ? "primary" : ""} onClick={() => take(i, m.about!, n)}>{w.label}</Button>)}</div> : null}
                {m.card === "builds" ? <div className="card">{shop.inFlight.map((r) => <BuildRow key={r.id} r={r} />)}</div> : null}
                {m.card === "needs" ? <div className="card">{waiting.map((n) => <button type="button" key={n.id} className={`nx-need ${n.tone}`} onClick={() => openNeed(n, go)}><b>{n.title}</b><small>{n.body}</small></button>)}</div> : null}
                {m.card === "usage" ? <div className="card"><PlanBar week={shop.plan} /><More to="/usage">See who used it</More></div> : null}
                {m.links ? <Links links={m.links} /> : null}
                {d ? <div className="card draft"><span className="nx-eyebrow">In plain terms</span><p>{d.plain}</p><span className="nx-eyebrow">Done when</span><ul className="nx-ticks">{d.done.map((x) => <li key={x}><Icon name="check" size={14} /><span>{x}</span></li>)}</ul>{m.used ? <Chip tone="go">{m.used}</Chip> : <div className="nx-actions"><Button small look="primary" disabled={!!shop.stopped} onClick={() => start(i, m.draft!, true)}>Build now</Button><Button small onClick={() => start(i, m.draft!, false)}>Save as idea</Button></div>}{shop.stopped && !m.used ? <small>New builds wait until {again(shop.builder)}.</small> : null}</div> : null}
              </div>
            );
          })}
        </div>
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); ask(text); }}><label className="sr" htmlFor="guide-ask">Ask the Guide</label><input id="guide-ask" value={text} placeholder="Ask, or say what you want built" autoComplete="off" onChange={(e) => setText(e.target.value)} /><Button look="primary" type="submit">Send</Button></form>
      </div>
    </Tag>
  );
}
