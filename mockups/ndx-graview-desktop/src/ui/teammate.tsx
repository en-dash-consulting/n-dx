import { useNavigate } from "@graview/pages";
import { periodOf, say, notYet, useGrow } from "./changes.js";
import { startsOf } from "./first-change.js";
import { Button, Chip, Dot, Go, Icon, More, Page, Panel, Tick } from "./kit.js";
import { ago, count, people, type ShopWords } from "./model.js";
import { ProductMap } from "./product-map.js";
import { session } from "./session.js";
import { Sketch } from "./sketch.js";

/*
 * A TEAMMATE'S FIRST LOOK at a project somebody else set up. Four questions,
 * in the order people ask them: what is this, where do I start, what has been
 * going on, and who has what. It is drawn from the records that came with the
 * folder, and it is there until they start on something of their own.
 */
export function Joined({ shop }: { shop: ShopWords }) {
  const go = useNavigate(), kept = shop.kept, [played, play] = useGrow(kept.length), name = shop.project.label;
  const [first, ...rest] = startsOf(shop), now = played ? kept[kept.length - played] : undefined, since = kept.at(-1)?.keptOn;
  const care = shop.findings.filter((f) => f.state === "open"), rules = shop.parts.flatMap((p) => p.rules);
  return (
    <Page trail={[{ label: `About ${name}` }]} title={`Welcome to ${name}`} sub={shop.project["summary"]} actions={<Button onClick={() => session.set({ guide: true })}>Ask a question</Button>}>
      <div className="nx-join">
        <div className="side"><section className="grow" aria-label={`What ${name} does`}>
          <ProductMap parts={shop.parts} onPart={(id) => go(`/about/${id}`)} {...(played === null ? {} : { hidden: notYet(kept, played) })} {...(now?.part ? { lit: now.part.id } : {})} {...(now?.adds[0] ? { landed: now.adds[0].id } : {})} />
          <div className="bar"><p aria-live="polite">{played === null ? <><b>{shop.mate} started it{since ? ` in ${say(since, { month: "long" })}` : ""}.</b> {count(kept.length, "change")} so far.</> : now ? <><b>{now.label}</b> {say(now.keptOn!, { month: "long", day: "numeric" })} · {played} of {kept.length}</> : <b>Before the first change</b>}</p>
            {kept.length > 1 ? <Button small onClick={() => play(played === null ? 0 : null)}>{played === null ? "Watch it grow" : "Stop"}</Button> : null}</div>
        </section>
        <Panel title="Who has what"><div className="nx-doors">{people(shop).map((p) => <div className="nx-line top" key={p.name}><i className="nx-face" aria-hidden="true">{p.name[0]}</i><span><b>{p.name}</b><small>{p.line}{p.has.length ? ` Has ${p.has.map((r) => `“${r.label}”`).join(" and ")} now.` : ""}</small></span></div>)}</div></Panel></div>
        {first ? <section className="start" aria-label="Where to start">
          <article><Sketch large r={first.r} /><div className="nx-chips">{first.chip ? <Chip tone="go">{first.chip}</Chip> : null}<Chip>{count(first.steps, "step")}</Chip><Chip>about {first.minutes} minutes</Chip></div><h2>{first.said}</h2><Go look="primary" to={first.to}>Start with this</Go></article>
          {rest.length ? <div className="rest"><h3>Or something else</h3>{rest.map((x) => <button type="button" key={x.to} onClick={() => go(x.to)}><span><b>{x.said}</b><small>{count(x.steps, "step")} · about {x.minutes} minutes</small></span><Icon name="right" size={14} /></button>)}<button type="button" onClick={() => go("/")}><span><b>Say it in your own words</b></span><Icon name="right" size={14} /></button></div> : null}
        </section> : null}
      </div>
      <div className="nx-two">
        <Panel title="What changed lately"><div className="nx-doors">{kept.slice(0, 3).map((r) => <div className="nx-line" key={r.id}><Dot tone="go" /><span><b>{r.label}</b><small>{[r.by, periodOf(r.keptOn!) === "This week" ? ago(r.keptOn) : say(r.keptOn!, { month: "long", day: "numeric" })].filter(Boolean).join(" · ")}</small></span></div>)}</div>{kept.length > 3 ? <More to="/about/changes">See all {kept.length}</More> : null}</Panel>
        {rules.length ? <Panel title={`Rules ${name} always keeps`} sub="Every build is held to these, yours too."><ul className="nx-ticks">{rules.map((r) => <Tick key={r.id}>{r.label}</Tick>)}</ul></Panel> : null}
        {care.length ? <Panel title="Where to be careful"><div className="nx-doors">{care.slice(0, 2).map((f) => <div className="nx-line" key={f.id}><Dot tone={f.weight === "serious" ? "stop" : "ask"} /><span><b>{f.label}</b><small>{f.why}</small></span></div>)}</div><More to="/health">{care.length > 2 ? `See all ${care.length}` : "Open Project health"}</More></Panel> : null}
      </div>
    </Page>
  );
}
