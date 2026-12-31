import { useNavigate } from "@graview/pages";
import { EXAMPLES, minutes, understand } from "../data/words.js";
import { STARTS } from "../data/projects.js";
import { Button, Chip, Go, Icon } from "./kit.js";
import { act, count, type Ctx, type Req, type ShopWords } from "./model.js";
import { session, type Session } from "./session.js";
import { behind, Sketch, sketchOf } from "./sketch.js";

/*
 * THE FIRST CHANGE. Until somebody has kept one result in a project, one line
 * at the top of every page says where they are and what to do next. It is
 * worked out from the records, so it is never a step behind, and it is gone
 * for good once a first result is kept.
 */
const STEPS = ["Ask", "Build", "Try it", "Keep it or undo it"];
export interface Next { at: number; said: string; to: string; action: string; here: boolean }

export function nextFor(shop: ShopWords, path: string, tried: string): Next {
  const done = shop.trying[0], going = shop.inFlight[0];
  if (done) {
    const to = `/result/${done.id}`, used = tried === done.id;
    return { at: used ? 3 : 2, to, action: "Try it", here: path === to, said: path !== to ? `“${done.label}” is built and waiting for you.` : used ? (shop.mate ? `Like it? Keep it. It stays in your copy until you send it to ${shop.mate}.` : "Like it? Keep it. If not, undo it and nothing has changed.") : "This is the real thing, with your change in it. Try it out below." };
  }
  if (going) {
    const to = `/building/${going.id}`;
    return { at: 1, to, action: "Watch it", here: path === to, said: going.standing === "paused" ? "It's paused. What it needs is just below." : `This takes about ${minutes(going.steps.length)} minutes. Watch, or do something else: you'll be told when it's ready.` };
  }
  return path.startsWith("/ask") ? { at: 0, to: path, action: "", here: true, said: "Check that I understood. Nothing is built until you press Build now." } : { at: 0, to: "/", action: "Choose one", here: path === "/", said: "Choose one of these, or say it in your own words." };
}

export function FirstChange({ shop, path, s }: { shop: ShopWords; path: string; s: Session }) {
  const next = nextFor(shop, path, s.tried);
  return (
    <section className="nx-first" aria-label="Your first change">
      <b>Your first change</b>
      <ol>{STEPS.map((x, i) => <li key={x} className={i < next.at ? "past" : i === next.at ? "now" : ""} {...(i === next.at ? { "aria-current": "step" as const } : {})}><i>{i < next.at ? <Icon name="check" size={12} /> : i + 1}</i><span>{x}</span></li>)}</ol>
      <p aria-live="polite">{next.said}</p>
      {next.here ? null : <Go small look="primary" to={next.to}>{next.action}</Go>}
      <button type="button" className="icon" aria-label="Hide these steps" title="Hide these steps" onClick={() => session.set({ alone: true })}><Icon name="close" size={14} /></button>
    </section>
  );
}

export const startsFor = (shop: ShopWords) => STARTS[shop.project.id] ?? EXAMPLES;
export interface Start { said: string; to: string; steps: number; minutes: number; chip?: string; r: Parameters<typeof Sketch>[0]["r"] }
/** Three things worth starting with. A teammate gets what was saved for them, then what is planned and nobody has. */
export function startsOf(shop: ShopWords): Start[] {
  const free = shop.mate ? shop.pending.filter((r) => r.standing === "ready" && r.size && sketchOf(r) && !behind(r)) : [];
  const known = [...free.filter((r) => r.givenBy), ...free.filter((r) => !r.holder).sort((a, b) => a.size - b.size)].slice(0, 2);
  const typed = startsFor(shop).map((said) => ({ said, d: understand(said, shop) })).filter(({ d }) => !shop.requests.some((r) => r.label === d.label)).slice(0, 3 - known.length);
  return [
    ...known.map((r) => ({ said: r.said, to: `/ask/${r.id}`, steps: r.size, minutes: minutes(r.size), r, ...(r.givenBy ? { chip: `${r.givenBy} saved this for you` } : {}) })),
    ...typed.map(({ said, d }, i) => ({ said, to: `/ask?say=${encodeURIComponent(said)}`, steps: d.plan.length, minutes: minutes(d.plan.length), r: { label: d.label, ...(d.sketch ? { sketch: d.sketch, sketchSays: d.sketchSays ?? [] } : {}) }, ...(i || shop.mate ? {} : { chip: "quickest" }) })),
  ];
}
export function Starts({ shop }: { shop: ShopWords }) {
  const go = useNavigate();
  return <div className="nx-starts">{startsOf(shop).map((x) => <button type="button" key={x.to} onClick={() => go(x.to)}><span aria-hidden="true"><Sketch large r={x.r} /></span><b>{x.said}</b><span className="nx-chips">{x.chip ? <Chip tone="go">{x.chip}</Chip> : null}<Chip>{count(x.steps, "step")}</Chip><Chip>about {x.minutes} minutes</Chip></span></button>)}</div>;
}

/** A kept result is only in your copy until it is sent. */
export const SendIt = ({ context, r, to, look }: { context: Ctx; r: Req; to: string; look?: "primary" }) => <Button {...(look ? { look } : { small: true })} onClick={() => act(context.store, "send", { id: r.id, to })}>Send it to {to}</Button>;
/** After the first one: what a person would want next. */
export function WhatNext({ context, shop, r }: { context: Ctx; shop: ShopWords; r: Req }) {
  const { mate } = shop, label = shop.project.label, again = <><h2>Ask for the next thing</h2><p>Small requests are quicker to build and easier to check.</p></>;
  const doors = mate ? [
    r.sentTo ? <><h2><Icon name="check" size={16} /> {r.sentTo} has it to try</h2><p>You'll be told what they decide. Until then it stays in your copy.</p></> : <><h2>Send it to {mate}</h2><p>They can try it, then add it to everybody's {label}.</p><SendIt context={context} r={r} to={mate} look="primary" /></>,
    <>{again}<Go {...(r.sentTo ? { look: "primary" as const } : {})} to="/">Ask for something</Go></>,
  ] : shop.project.id === "sample" ? [
    <><h2>Use it on your own project</h2><p>It works the same way: ask, try it, keep it or undo it.</p><Go look="primary" to="/welcome?way=folder">Choose your project</Go></>,
    <><h2>Keep practicing</h2><p>Nothing here is real, so ask for anything you like.</p><Go to="/">Ask for something else</Go></>,
  ] : [
    <>{again}<Go look="primary" to="/">Ask for something</Go></>,
    <><h2>Look around</h2><p>See what n-dx knows about {label}.</p><Go to="/about">About {label}</Go></>,
  ];
  return <section className="nx-next" aria-label="What next" aria-live="polite">{doors.map((x, i) => <article key={i}>{x}</article>)}</section>;
}
