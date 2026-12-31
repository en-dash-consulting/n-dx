import { Link, useSearchParams } from "@graview/pages";
import { useState, type ReactNode } from "react";
import { act, again, count, day, list, needs, runsOut, share, soFar, useShop, type Ctx, type ShopWords } from "./model.js";
import { Bar, Button, Disclosure, More, Page, Panel } from "./kit.js";
import { session, useSession } from "./session.js";
import type { Week } from "../domain/usage.js";

/*
 * THE WEEK'S PLAN, AND WHO IS USING IT. Everything is drawn to one scale, so a
 * handle on a project's lane sits under the same point of the whole plan. A
 * limit is a ceiling and not a reservation: the shares can add up to more
 * than the plan, and the plan still runs out for everybody at once.
 */
const COLORS = ["var(--works)", "var(--code)", "var(--rising)", "var(--new)"];
const color = (i: number) => COLORS[i % COLORS.length]!;
const OUTSIDE = "color-mix(in oklab, var(--dim) 75%, var(--panel))";

/** The whole plan as one bar, a piece for each project and one for everything outside n-dx. */
export function PlanBar({ week }: { week: Week }) {
  const pieces = [...week.projects.map((p, i) => [p.label, p.used, color(i)] as const), [`outside n-dx`, week.outside, OUTSIDE] as const].filter(([, used]) => used > 0);
  return <div className="nx-share" role="img" aria-label={`${share(week.used)} of this week's ${week.ai["label"]} plan used: ${pieces.map(([who, used]) => `${who} ${share(used)}`).join(", ")}`}>{pieces.map(([who, used, fill]) => <i key={who} style={{ width: `${used * 100}%`, background: fill }} />)}</div>;
}

const heard = (id: string) => session.set((was) => ({ quiet: was.quiet.filter((x) => x !== id) }));

/** Said wherever a build could be started, for as long as none can. */
export function Held({ context, shop }: { context: Ctx; shop: ShopWords }) {
  const quiet = useSession().quiet, here = window.location.pathname.endsWith("/usage");
  if (!shop.stopped) return null;
  const { project, builder } = shop, need = needs(shop).find((n) => n.to === "/usage")!, calm = quiet.includes(need.id);
  const spare = shop.assistants.find((a) => a.id !== builder.id && a["state"] === "connected" && shop.week(a.id).used < 1);
  /** Whatever changes the limit also takes back "Wait", so the next time it is reached it is said again. */
  const change = (name: string, args: Record<string, unknown>) => { act(context.store, name, args); heard(need.id); };
  const wait = () => session.set((was) => ({ quiet: [...was.quiet, need.id], notices: was.notices.filter((x) => x !== need.id) }));
  return (
    <section className={`nx-strip ${calm ? "" : "stop"}`} aria-label="New builds are waiting">
      <p>{calm ? <>New builds wait until {again(builder)}.</> : <><b>{need.title}.</b> {need.body}{shop.stopped === "limit" && shop.inFlight.length ? " What is already started will finish." : ""}</>}{shop.stopped === "plan" && spare ? ` ${spare.label} has ${share(1 - shop.week(spare.id).used)} of its week left.` : ""}</p>
      <div className="nx-actions">
        {here ? null : <More to="/usage">See usage</More>}
        {calm ? null : <Button onClick={wait}>Wait until {day(builder)}</Button>}
        {shop.stopped === "limit" ? <Button look={calm ? "" : "primary"} onClick={() => change("allow-more", { id: project.id, by: 0.1 })}>Let it use 10% more this week</Button>
          : spare ? <Button look={calm ? "" : "primary"} onClick={() => change("build-with", { id: project.id, ai: spare.id })}>Build with {spare.label} instead</Button> : null}
      </div>
    </section>
  );
}

/** One line of the picture. With `set`, its handle is the most it may use. */
function Lane({ name, tell, fill, used, most, set, right, whole }: { name: string; tell: (most: number | undefined) => { tone?: string; said: string }; fill?: string; used?: number; most?: number; set?: (most: number | undefined) => void; right: (most: number | undefined) => ReactNode; whole?: ReactNode }) {
  /** Where the handle is while it is held. Letting go is what sets it. */
  const [held, setHeld] = useState<number | null>(null);
  const now = held === null ? most : held >= 100 ? undefined : held / 100, edge = Math.round((now ?? 1) * 100), { tone, said } = tell(now);
  const drop = () => { if (held === null) return; if (now !== most) set?.(now); setHeld(null); };
  return (
    <div className={`nx-lane ${whole ? "whole" : ""} ${tone ?? ""}`}>
      <div className="who">{fill ? <i style={{ background: fill }} /> : null}<span><b>{name}</b><small>{said}</small></span></div>
      <div className="lane">
        {whole ?? <div className="track" style={{ "--c": fill } as never}>
          {set ? <i className="may" style={{ width: `${edge}%` }} /> : null}<i className="did" style={{ width: `${(used ?? 0) * 100}%` }} />
          {set ? <><input type="range" min={0} max={100} step={5} value={edge} aria-label={`The most ${name} can use in a week`} aria-valuetext={now === undefined ? "No limit" : `${edge}% of the week`} onChange={(e) => setHeld(Math.max(5, Number(e.target.value)))} onPointerUp={drop} onKeyUp={drop} onBlur={drop} /><i className="grip" style={{ insetInlineStart: `${edge}%` }} /></> : null}
        </div>}
      </div>
      <div className="much">{right(now)}</div>
    </div>
  );
}

export function Usage({ context }: { context: Ctx }) {
  const shop = useShop(context), [query, setQuery] = useSearchParams(), { project, builder } = shop;
  const week = shop.week(shop.assistants.find((a) => a.id === query.get("ai"))?.id ?? builder.id), ai = week.ai, builds = ai.id === builder.id;
  const out = runsOut(week.used, 1, ai), mine = [...week.builds, ...week.also].sort((a, b) => b.used - a.used), top = mine[0]?.used ?? 1;
  const usual = shop.assistants.find((a) => a.id === "claude")!;
  /** What a project's own share still has room for, in builds, which says more than a percentage does. */
  const room = (p: Week["projects"][number], most: number | undefined) => {
    if (most !== undefined && p.used >= most - 1e-9) return { tone: "stop", said: `Reached its limit. New builds wait until ${day(ai)}.` };
    if (week.used >= 1) return { tone: "", said: "Nothing left on the plan" };
    if (!builds) return { tone: "", said: p.used ? list(week.also.map((u) => u.label)) : "Nothing used" };
    const n = Math.floor((Math.min(most ?? 1, p.used + 1 - week.used) - p.used + 1e-9) / shop.typical), said = `Room for ${n < 1 ? "less than 1 more build" : `about ${count(n >= 20 ? Math.round(n / 5) * 5 : n, "more build")}`}`;
    const hits = most === undefined ? undefined : runsOut(p.used, most, ai);
    return hits ? { tone: "ask", said: `${said}. At this pace it gets there ${hits}.` } : { tone: "", said };
  };
  return (
    <Page trail={[{ label: "Usage this week" }]} title="Usage this week"
      sub={week.used >= 1 ? `Your ${ai["label"]} plan is used up. It starts again ${again(ai)}.` : `${share(week.used)} of your ${ai["label"]} plan is used, and it starts again ${again(ai)}.${builds && shop.stopped ? "" : ` At this pace ${out ? `it runs out ${out}` : `about ${share(Math.min(1, soFar(week.used, ai)))} will be used by then`}.`}`}>
      <Held context={context} shop={shop} />
      {builder.id === usual.id ? null : <section className="nx-strip"><p><b>{project.label} builds with {builder.label} for now.</b> {usual.label} starts again {again(usual)}.</p><Button onClick={() => act(context.store, "build-with", { id: project.id, ai: usual.id })}>Go back to {usual.label}</Button></section>}
      <Panel title="Who is using it" sub="Projects share one plan. Drag a handle to set the most a project can use in a week."
        aside={shop.assistants.length > 1 ? <div className="nx-seg" role="group" aria-label="Plan">{shop.assistants.map((a) => <button type="button" key={a.id} aria-pressed={a.id === ai.id} onClick={() => setQuery({ ai: a.id }, { replace: true })}>{a.label}</button>)}</div> : null}>
        <div className="nx-week">
          <div className="scale" aria-hidden="true"><span />{<ol>{["0", "25%", "50%", "75%", "100%"].map((x) => <li key={x}>{x}</li>)}</ol>}<span /></div>
          <Lane name={`Your ${ai["label"]} plan`} tell={() => ({ said: week.used >= 1 ? "Used up" : `${share(1 - week.used)} left` })} whole={<PlanBar week={week} />} right={() => <b>{share(week.used)} used</b>} />
          {week.projects.map((p, i) => { const its = shop.most(p.id); return <Lane key={p.id} name={p.label} fill={color(i)} used={p.used} {...(its === undefined ? {} : { most: its })} tell={(most) => room(p, most)} set={(to) => { act(context.store, "limit-week", { id: p.id, ...(to === undefined ? {} : { atMost: to }) }); heard("limit"); }}
            right={(most) => <><b>{share(p.used)} used</b><small>{most === undefined ? "no limit" : `of its ${share(most)}`}</small>{shop.more(p.id) && most === its ? <small>{share(shop.more(p.id)!)} more this week</small> : null}</>} />; })}
          <Lane name={`${ai["label"]} outside n-dx`} tell={() => ({ said: "Your chats, and anything else on this plan" })} fill={OUTSIDE} used={week.outside} right={() => <><b>{share(week.outside)} used</b><small>not limited here</small></>} />
        </div>
      </Panel>
      {mine.length ? <Disclosure id="usage-mine" title={`What ${project.label} used it on`} sub="Largest first">
        <ul className="nx-spent">{mine.map((u) => { const r = shop.request(u.id); return <li key={u.id}>{r ? <Link to={["trying", "kept"].includes(r.standing) ? `/result/${r.id}` : ["building", "paused", "queued"].includes(r.standing) ? `/building/${r.id}` : "/pending"}>{u.label}</Link> : <span>{u.label}</span>}<Bar value={u.used / top} label={`${u.label}, beside the largest`} /><b>{(u.used * 100).toFixed(1)}%</b></li>; })}</ul>
      </Disclosure> : null}
      <p className="nx-dim">{ai["label"]} says how much of the plan is used in all. n-dx counts its own builds and puts the rest under “outside n-dx”, so the split is close, not exact. This is your plan: a teammate's builds use theirs.</p>
    </Page>
  );
}
