import { useNavigate, useParams, useSearchParams } from "@graview/pages";
import { useState } from "react";
import { watch } from "./builder.js";
import { Lanes, STANDING } from "./drawings.js";
import { Button, Chip, Disclosure, Dot, Facts, Go, Icon, More, Page, Panel, Tick } from "./kit.js";
import { act, ago, count, healthLine, useShop, yours, type Ctx, type Req, type ShopWords } from "./model.js";
import { ProductMap } from "./product-map.js";
import { session, useSession } from "./session.js";
import { behind, Sketch, SketchKey, sketchOf } from "./sketch.js";
import { Joined } from "./teammate.js";
import { backLabel, putBack, wasOut } from "./undo.js";
import { Held } from "./usage.js";

/* -------------------------------------------------------------- About */

export function About({ context }: { context: Ctx }) {
  const shop = useShop(context), s = useSession(), go = useNavigate();
  const [query, setQuery] = useSearchParams(), correcting = query.has("correct"), correct = (on: boolean) => setQuery(on ? { correct: "1" } : {}, { replace: true });
  const own = s.first === "owner", lately = shop.kept.slice(0, 4), care = shop.findings.filter((f) => f.state === "open");
  const ask = () => session.set((was) => ({ guide: true, first: "", log: was.log }));
  const abilities = shop.parts.reduce((n, p) => n + p.does.length, 0), rules = shop.parts.reduce((n, p) => n + p.rules.length, 0);
  if (shop.mate && shop.first && !shop.inFlight.length && !shop.trying.length) return <Joined shop={shop} />;
  return (
    <Page trail={[{ label: `About ${shop.project.label}` }]} title={shop.project.label} sub={correcting ? "Change what is wrong. It changes how n-dx describes your project, never the code." : shop.project["summary"]} actions={correcting ? <Button look="primary" onClick={() => { if (own) act(context.store, "confirm-project", { id: shop.project.id, by: "you today" }); session.set({ first: "" }); correct(false); }}>{own ? "Looks right now" : "Done"}</Button> : own ? null : <><Button onClick={() => correct(true)}>Correct something</Button><Button look="primary" onClick={ask}>Ask about it</Button></>}>
      {correcting ? <Correct context={context} shop={shop} /> : own ? (
        <section className="nx-strip hello"><p><b>Does this look right?</b> n-dx uses it to work out where each request belongs, so it is worth a minute now.</p>
          <div className="nx-actions"><Button onClick={() => correct(true)}>Something is wrong</Button><Button look="primary" onClick={() => { act(context.store, "confirm-project", { id: shop.project.id, by: "you today" }); session.set({ first: "" }); go("/"); }}>Looks right</Button></div></section>
      ) : null}
      {correcting ? null : <>
      {shop.parts.length ? <ProductMap parts={shop.parts} onPart={(id) => go(`/about/${id}`)} /> : <Panel><p className="nx-dim">There is nothing here yet. The first change you keep adds the first part.</p></Panel>}
      <div className="nx-parts">{shop.parts.map((p) => {
        const going = p.does.filter((d) => d.state === "building" || d.state === "trying").length, planned = p.does.filter((d) => d.state === "planned").length;
        return <button type="button" key={p.id} onClick={() => go(`/about/${p.id}`)}><b>{p.label}</b><span>{p.one}</span><small>{count(p.does.length, "thing")}{going ? ` · ${going} under way` : ""}{planned ? ` · ${planned} planned` : ""}</small></button>;
      })}</div>
      {own ? null : (
        <div className="nx-two">
          <Panel title="What changed lately">{lately.length ? <div className="nx-doors">{lately.map((r) => <div className="nx-line" key={r.id}><Dot tone="go" /><span><b>{r.label}</b><small>{[r.part?.label, r.by, `kept ${ago(r.keptOn)}`].filter(Boolean).join(" · ")}</small></span></div>)}</div> : <p className="nx-dim">Nothing has been kept yet.</p>}{shop.kept.length > lately.length ? <More to="/about/changes">See all {shop.kept.length}</More> : null}</Panel>
          <Panel title="Where to be careful">{care.length ? <><div className="nx-doors">{care.slice(0, 2).map((f) => <div className="nx-line" key={f.id}><Dot tone={f.weight === "serious" ? "stop" : "ask"} /><span><b>{f.label}</b><small>{f.why}</small></span></div>)}</div><More to="/health">{care.length > 2 ? `See all ${care.length} in Project health` : "Open Project health"}</More></> : <p className="nx-dim">{healthLine(shop)}.</p>}</Panel>
        </div>
      )}
      <Panel><Facts rows={[["Who uses it", shop.project["users"]], ["Where it runs", shop.project["runsOn"]], ["Written by", s.first === "owner" ? "n-dx, from the code, just now" : `n-dx, from the code${shop.requests.length ? " and the plan" : ""}.${shop.project["checkedBy"] ? ` Checked by ${shop.project["checkedBy"]}.` : ""}`]]} /></Panel>
      <Disclosure id="records" title="How n-dx keeps track of this" sub="The records behind this page. You don't need them to use n-dx.">
        <div className="nx-doors">
          <Door to="/parts-of-the-product" title="The plan" sub={`${shop.parts.length} parts, ${abilities} things the product does, ${rules} rules and every request made so far.`} />
          <Door to="/requests" title="Every request" sub={`${shop.requests.length} of them, with who asked, when it counts as done and what it used.`} />
          <Door to="/groups-of-code" title="The code analysis" sub={`${shop.files} files in ${shop.code.length} groups, what relies on what, and every finding.`} />
        </div>
      </Disclosure></>}
    </Page>
  );
}

/** Everything n-dx wrote about the project, each line with a way to put it right. */
function Correct({ context, shop }: { context: Ctx; shop: ShopWords }) {
  const { project } = shop, [open, setOpen] = useState(""), [gone, setGone] = useState(""), fix = (what: string) => (value: string) => act(context.store, "correct-project", { id: project.id, [what]: value });
  const line = { open, setOpen };
  return (
    <>
      <Panel title="The project"><div className="nx-correct">
        <Line {...line} id="summary" name="What it is" value={project["summary"]} onSave={fix("summary")} />
        <Line {...line} id="users" name="Who uses it" value={project["users"]} onSave={fix("users")} />
        <Line {...line} id="runsOn" name="Where it runs" value={project["runsOn"]} onSave={fix("runsOn")} />
      </div></Panel>
      <Panel title="Its parts" sub="Every request goes in one of these, so their names should be the ones you would use." aside={<Button small onClick={() => setOpen("new")}><Icon name="plus" size={13} /> Something is missing</Button>}><div className="nx-correct">
        {open === "new" ? <PartForm save="Add it" onClose={() => setOpen("")} onSave={(v) => act(context.store, "add-part", v)} /> : null}
        {shop.parts.map((p) => open === p.id ? <PartForm key={p.id} label={p.label} one={p.one} save="Save" onClose={() => setOpen("")} onSave={(v) => act(context.store, "correct-part", { id: p.id, ...v })} />
          : <div className="row" key={p.id}><b>{p.label}</b><p>{p.one}</p><div className="do"><Button small aria-label={`Change ${p.label}`} onClick={() => setOpen(p.id)}>Change</Button><Button small look="quiet" aria-label={`${project.label} doesn't have ${p.label}`} onClick={() => { act(context.store, "correct-part", { id: p.id, leftOut: true }); setGone(p.id); }}>It doesn't have this</Button></div></div>)}
        {shop.leftOut.map((p) => <div className="row gone" key={p.id}><b>{p.label}</b><p role={gone === p.id ? "status" : undefined}>Left out. The code n-dx read it from has not changed.</p><div className="do"><Button small aria-label={`Put ${p.label} back`} onClick={() => act(context.store, "correct-part", { id: p.id, leftOut: false })}>Put it back</Button></div></div>)}
      </div></Panel>
    </>
  );
}
function Line({ id, name, value, open, setOpen, onSave }: { id: string; name: string; value: string; open: string; setOpen: (id: string) => void; onSave: (value: string) => void }) {
  const [text, setText] = useState(value), close = () => { setText(value); setOpen(""); };
  if (open !== id) return <div className="row"><b>{name}</b><p>{value}</p><div className="do"><Button small aria-label={`Change ${name.toLowerCase()}`} onClick={() => { setText(value); setOpen(id); }}>Change</Button></div></div>;
  return <form className="row edit" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onSave(text.trim()); setOpen(""); } }}><label htmlFor={`c-${id}`}><b>{name}</b></label><textarea id={`c-${id}`} className="nx-field" autoFocus rows={value.length > 90 ? 3 : 1} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") close(); }} /><div className="do"><Button small look="primary" type="submit" disabled={!text.trim()}>Save</Button><Button small onClick={close}>Cancel</Button></div></form>;
}
function PartForm({ label = "", one = "", save, onSave, onClose }: { label?: string; one?: string; save: string; onSave: (v: { label: string; one: string }) => void; onClose: () => void }) {
  const [v, set] = useState({ label, one }), esc = (e: { key: string }) => { if (e.key === "Escape") onClose(); };
  return <form className="row edit part" onSubmit={(e) => { e.preventDefault(); onSave({ label: v.label.trim(), one: v.one.trim() }); onClose(); }}><div><label htmlFor="p-label">What you call it</label><input id="p-label" className="nx-field" autoFocus maxLength={60} value={v.label} onChange={(e) => set({ ...v, label: e.target.value })} onKeyDown={esc} /></div><div><label htmlFor="p-one">What it is for</label><input id="p-one" className="nx-field" maxLength={300} value={v.one} placeholder="One sentence" onChange={(e) => set({ ...v, one: e.target.value })} onKeyDown={esc} /></div><div className="do"><Button small look="primary" type="submit" disabled={!v.label.trim() || !v.one.trim()}>{save}</Button><Button small onClick={onClose}>Cancel</Button></div></form>;
}
const Door = ({ to, title, sub }: { to: string; title: string; sub: string }) => <div className="nx-line"><span><b>{title}</b><small>{sub}</small></span><More to={to}>Open</More></div>;

/* ----------------------------------------------------------- One part */

export function Part({ context }: { context: Ctx }) {
  const shop = useShop(context), part = shop.part(useParams()["part"] ?? "");
  if (!part) return <Page trail={[{ label: `About ${shop.project.label}`, to: "/about" }, { label: "Not found" }]} title="There is no such part" />;
  const said = { works: null, building: <Chip tone="ask">being built</Chip>, trying: <Chip tone="ask">ready to try</Chip>, planned: <Chip>planned</Chip> };
  const planned = shop.pending.filter((r) => r.part?.id === part.id).length;
  return (
    <Page trail={[{ label: `About ${shop.project.label}`, to: "/about" }, { label: part.label }]} title={part.label} sub={part.one} actions={<>{planned ? <Go to={`/pending?part=${part.id}`}>See {planned} pending</Go> : null}<Go look="primary" to="/">Ask for a change here</Go></>}>
      <div className="nx-part">
        <div className="map"><ProductMap quiet parts={[part]} /></div>
        <div>
          <Panel title="What it does"><ul className="nx-does">{part.does.map((d) => <li key={d.id}><i className={d.state} /><span>{d.label}</span>{said[d.state]}{d.state === "trying" && d.request ? <More to={`/result/${d.request.id}`}>Try it</More> : d.state === "building" && d.request ? <More to={`/building/${d.request.id}`}>Watch</More> : null}</li>)}</ul></Panel>
          {part.rules.length ? <Panel title="Rules it always keeps"><ul className="nx-ticks">{part.rules.map((r) => <Tick key={r.id}>{r.label}</Tick>)}</ul></Panel> : null}
        </div>
      </div>
      <Disclosure id={`part-${part.id}`} title="In the plan and in the code" sub="The records behind this part">
        <div className="nx-doors"><Door to={`/parts-of-the-product/${part.id}`} title={`The part “${part.label}”`} sub={`${part.does.length} things it does and ${part.rules.length} rules, each with its own record.`} /><Door to={part.lives.length ? `/health?part=${part.id}` : "/health"} title="Where it lives in the code" sub={part.lives.map((c) => c.label).join(", ") || "Nothing is built yet."} /></div>
      </Disclosure>
    </Page>
  );
}

/* ------------------------------------------------------- Pending work */

export function Pending({ context }: { context: Ctx }) {
  const shop = useShop(context), [query, setQuery] = useSearchParams(), [find, setFind] = useState("");
  const saved = (query.get("saved") ?? "").split(",").flatMap((id) => shop.pending.find((r) => r.id === id) ?? []);
  const map = query.get("view") === "map", part = query.get("part") ?? "";
  const say = (patch: Record<string, string>) => { const next = new URLSearchParams(query); for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k); setQuery(next, { replace: true }); };
  const shown = [...shop.pending, ...shop.inFlight].filter((r) => !saved.includes(r) && (!part || r.part?.id === part) && (!find || `${r.label} ${r.done}`.toLowerCase().includes(find.toLowerCase())));
  const mine = shop.pending.filter((r) => ["question", "shape", "sort"].includes(r.standing) && (!shop.mate || yours(r))).length, next = shop.pending.find((r) => r.rank === 1);
  const start = (r: Req) => { act(context.store, "build-now", { id: r.id }); watch(r.id); };
  const groups = [...shop.parts.map((p) => ({ id: p.id, name: p.label })), { id: "", name: "Not sorted yet" }].map((g) => ({ ...g, items: shown.filter((r) => (r.part?.id ?? "") === g.id) })).filter((g) => g.items.length);
  return (
    <Page trail={[{ label: "Pending work" }]} title="Pending work" sub={`${shop.pending.length} things not built yet. Numbered ones are ready, and build in that order.${mine ? ` ${mine} need something from you.` : ""}`} actions={<><Go to="/">Add an idea</Go>{next ? <Button look="primary" disabled={!!shop.stopped} onClick={() => start(next)} title={`Starts “${next.label}”`}>Build number 1</Button> : null}</>}>
      {saved.length ? <Panel className="list saved" title={saved.length === 1 ? "Just saved" : `${saved.length} ideas just saved`} sub={<span role="status">{saved[0]!.standing === "question" ? "The first one has a question for you. " : ""}Nothing is built until you say so.</span>} aside={<Button small look="quiet" onClick={() => say({ saved: "" })}>Got it</Button>}>{saved.map((r) => <PendingRow key={r.id} r={r} context={context} shop={shop} start={start} />)}</Panel> : null}
      {shop.out.length ? <Panel className="list" title="Set aside" sub="You undid or stopped these. Putting one back builds nothing again.">{shop.out.map((r) => <PendingRow key={r.id} r={r} context={context} shop={shop} start={start} />)}</Panel> : null}
      <Held context={context} shop={shop} />
      <div className="nx-tools">
        <div className="nx-seg" role="group" aria-label="View"><button type="button" aria-pressed={!map} onClick={() => say({ view: "" })}>List</button><button type="button" aria-pressed={map} onClick={() => say({ view: "map" })}>Map</button></div>
        <div className="nx-chips"><button type="button" className="nx-pick" aria-pressed={!part} onClick={() => say({ part: "" })}>All parts</button>{shop.parts.map((p) => <button type="button" className="nx-pick" key={p.id} aria-pressed={part === p.id} onClick={() => say({ part: p.id })}>{p.label}</button>)}</div>
        <label className="sr" htmlFor="find-pending">Search pending work</label><input id="find-pending" className="nx-field" value={find} placeholder="Search" onChange={(e) => setFind(e.target.value)} />
      </div>
      <SketchKey />
      {map ? <Panel><Lanes shop={shop} items={shown} onOpen={(id) => { say({ view: "" }); session.show(`p-${id}`, true); setTimeout(() => document.getElementById(`p-${id}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 60); }} /></Panel>
        : groups.map((g) => <Panel key={g.id} className="list" title={g.name}>{g.items.map((r) => <PendingRow key={r.id} r={r} context={context} shop={shop} start={start} />)}</Panel>)}
      {shown.length || saved.length ? null : <p className="nx-empty">Nothing here matches.</p>}
      {shop.kept.length ? <Panel><div className="nx-line"><Dot tone="go" /><span><b>{count(shop.kept.length, "change")} kept so far</b><small>The latest is “{shop.kept[0]!.label}”, {ago(shop.kept[0]!.keptOn)}.</small></span><More to="/about/changes">See what changed</More></div></Panel> : null}
    </Page>
  );
}
function PendingRow({ r, context, shop, start }: { r: Req; context: Ctx; shop: ReturnType<typeof useShop>; start: (r: Req) => void }) {
  const open = !!useSession().showing[`p-${r.id}`], [sorting, setSorting] = useState(false);
  const before = shop.pending.find((x) => x.rank === (r.rank ?? 0) - 1), st = STANDING[r.standing]!;
  const line = { ready: r.done, held: r.done, building: r.now, paused: r.now, queued: r.now, waiting: `Starts once “${r.after?.label}” is kept.`, sort: "Choose a part of the product so n-dx knows where it belongs.", question: r.question, shape: "Say when it counts as done, then it can be built.", trying: "", arrived: "", kept: "", out: r.standing === "out" ? wasOut(r) : "" }[r.standing];
  return (
    <article className={`nx-pending ${open ? "open" : ""}`} id={`p-${r.id}`}>
      <em>{r.rank ?? ""}</em>
      <figure onClick={() => session.show(`p-${r.id}`)}><Sketch r={r} large={open} open={["question", "shape", "sort"].includes(r.standing)} />{open ? <figcaption>{behind(r) ? "This is behind the scenes. Nothing your customers see changes." : sketchOf(r) ? "A rough idea. The real thing will differ." : null}</figcaption> : null}</figure>
      <div><button type="button" className="t" aria-expanded={open} onClick={() => session.show(`p-${r.id}`)}><b>{r.label}</b><Icon name={open ? "fold" : "down"} size={13} /></button><p>{open && line === r.done && r.plain ? r.plain : line}</p>
        {open ? <><Facts rows={[["Done when", r.done || "Not agreed yet"], ["Asked by", r.source], ["Priority", r.priority], ["Size", r.size ? `About ${count(r.size, "step")}` : "Not known yet"]]} /><div className="nx-actions">{before && r.rank ? <Button small onClick={() => act(context.store, "build-sooner", { id: r.id, before: before.id })}><Icon name="up" size={13} /> Build it sooner</Button> : null}{["ready", "waiting", "out"].includes(r.standing) ? <Go small to={`/ask/${r.id}`}>{r.standing === "out" ? "Build it differently" : "Not what you meant?"}</Go> : null}<More to={`/requests/${r.id}`}>Open the record</More></div></> : null}
        {sorting ? <div className="nx-chips">{shop.parts.map((p) => <button type="button" className="nx-pick" key={p.id} onClick={() => { act(context.store, "sort-into", { id: r.id, part: p.id }); setSorting(false); }}>{p.label}</button>)}</div> : null}</div>
      <div className="do">{r.givenBy && r.standing === "ready" ? <Chip tone="go">saved for you</Chip> : null}{r.standing === "ready" ? <Button small disabled={!!shop.stopped} onClick={() => start(r)}>Build now</Button> : r.standing === "held" ? <Chip>{r.holder} has this</Chip> : r.standing === "out" ? <Button small disabled={r.outWas === "building" && !!shop.stopped} onClick={() => putBack(context, [r])}>{backLabel(r)}</Button> : <Chip tone={st.tone}>{st.said}</Chip>}
        {["building", "paused", "queued"].includes(r.standing) ? <More to={`/building/${r.id}`}>Watch</More> : r.standing === "question" ? <Go small to={`/ask/${r.id}`}>Answer</Go> : r.standing === "shape" ? <Go small to={`/ask/${r.id}`}>Shape it</Go> : r.standing === "sort" ? <Button small onClick={() => setSorting(!sorting)}>Choose a part</Button> : null}</div>
    </article>
  );
}
