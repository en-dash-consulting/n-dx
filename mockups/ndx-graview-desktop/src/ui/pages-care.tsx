import { useNavigate, useSearchParams } from "@graview/pages";
import { Fragment, useEffect, useState } from "react";
import { watch } from "./builder.js";
import { CodeMap } from "./code-map.js";
import { Button, Chip, Dot, Facts, Go, Icon, More, Page, Panel } from "./kit.js";
import { act, count, list, livesIn, share, useShop, worktrees, type Ctx, type Finding, type ShopWords } from "./model.js";
import { session, useSession } from "./session.js";
import { Held } from "./usage.js";

/* ----------------------------------------------------- Project health */

export function Health({ context }: { context: Ctx }) {
  const shop = useShop(context), s = useSession(), [query, setQuery] = useSearchParams(), [reading, setReading] = useState(false);
  const again = () => { setReading(true); setTimeout(() => { act(context.store, "analyze-again", { id: shop.project.id }); setReading(false); }, 2200); };
  const since = shop.project["keptSinceAnalysis"] as number;
  const picked = shop.code.find((c) => c.id === query.get("code")), open = shop.findings.filter((f) => f.state === "open"), all = !!s.showing["fix-all"] && open.length > 0;
  const fix = (f: Finding) => { act(context.store, "fix-finding", { id: f.id }); for (const r of (context.store as any).graph.nodesOfKind("request")) if (r.stage === "building" && r.id !== "signup") watch(r.id); };
  const pick = (id: string) => setQuery(picked?.id === id ? {} : { code: id }, { replace: true });
  const lives = livesIn(shop, query.get("part") ?? "");
  const toMap = (behavior: ScrollBehavior) => document.getElementById("code-map")?.scrollIntoView({ block: "start", behavior });
  useEffect(() => { if (!query.get("code") && !query.get("part")) return; const soon = setTimeout(() => toMap("auto"), 60); return () => clearTimeout(soon); }, []); // a link to one group or one part opens at the map
  const got = shop.checks.filter((c) => c["inPlace"]).length, name = (id: string) => shop.code.find((c) => c.id === id)?.label ?? id;
  return (
    <Page trail={[{ label: "Project health" }]} title={open.length ? `${count(open.length, "thing")} worth fixing` : "Nothing needs fixing right now"} sub={reading ? "Reading the code again. You can keep working." : since ? `Analyzed 2 hours ago. ${count(since, "build")} kept since then ${since === 1 ? "is" : "are"} not included.` : "Analyzed just now. Everything kept so far is included."} actions={<><Button disabled={reading} onClick={again}>{reading ? "Analyzing…" : "Analyze again"}</Button>{open.length > 1 ? <Button look="primary" aria-expanded={all} onClick={() => session.show("fix-all")}>Fix all {open.length}</Button> : null}</>}>
      {open.length ? <Held context={context} shop={shop} /> : null}
      {all ? <section className="nx-strip hello tall"><p><b>This starts {count(open.length, "build")}, one after another.</b> Each waits for you on its own result page, and nothing is kept until you say so. Together they use about {share(shop.typical * open.length)} of this week's plan.</p><div className="nx-actions"><Button onClick={() => session.show("fix-all", false)}>Cancel</Button><Button look="primary" disabled={!!shop.stopped} onClick={() => { open.forEach(fix); session.show("fix-all", false); }}>Start {count(open.length, "fix", "fixes")}</Button></div></section> : null}
      <Panel className="list">{shop.findings.map((f) => (
        <article className={`nx-finding ${f.state}`} key={f.id}><Dot tone={f.state === "fine" ? "off" : f.weight === "serious" ? "stop" : "ask"} /><div><b>{f.label}</b><p>{f.why}</p><button type="button" className="nx-more" onClick={() => { setQuery({ code: f.where[0]!.id }, { replace: true }); toMap(matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"); }}>Show me where<Icon name="right" size={13} /></button></div>
          <div className="do">{f.state === "fixing" ? <><Chip tone="go">being fixed</Chip><More to="/building">Watch</More></> : f.state === "fine" ? <Chip>marked as fine</Chip> : <><Button small look="quiet" title="Hides this and tells the analysis not to raise it again" onClick={() => act(context.store, "mark-fine", { id: f.id })}>This is fine</Button><Button small disabled={!!shop.stopped} onClick={() => fix(f)}>Fix this</Button></>}</div></article>
      ))}</Panel>
      <Panel id="code-map" title="How the code is organized" sub={<span aria-live="polite">{lives ? lives.said : "Each stack is a group of files. Roads lead to what it relies on, and a red road is a loop. Select a stack to read about it."}</span>}>
        <div className="nx-chips lives" role="group" aria-label="Show where a part of the product lives"><span className="nx-dim">Show where it lives:</span><button type="button" className="nx-pick" aria-pressed={!lives} onClick={() => setQuery({}, { replace: true })}>All the code</button>{shop.parts.filter((p) => p.lives.length).map((p) => <button type="button" className="nx-pick" key={p.id} aria-pressed={lives?.part.id === p.id} onClick={() => setQuery(lives?.part.id === p.id ? {} : { part: p.id }, { replace: true })}>{p.label}</button>)}</div>
        <div className={`nx-atlas ${picked ? "picked" : ""}`}><CodeMap code={shop.code} {...(lives ? { by: lives.by } : picked ? { picked: picked.id } : {})} onPick={pick} />
          {picked ? <aside><button type="button" className="icon" aria-label="Close" onClick={() => setQuery({}, { replace: true })}><Icon name="close" size={14} /></button><h3>{picked.label}</h3><p>{picked.one}</p><Facts rows={[["Part of", picked.parts.length > 2 ? "Every part" : list(picked.parts)], ["Relies on", list(picked.relies.map(name)) || "Nothing"], ["Relied on by", list(picked.reliedOn.map(name)) || "Nothing"], ["Worth fixing", picked.findings.map((f) => f.label).join(". ") || "Nothing"]]} /><More to={`/groups-of-code/${picked.id}`}>Open the record</More></aside> : null}</div>
      </Panel>
      <Panel title="Ready to release?" sub={`${got} of ${shop.checks.length} in place.`}><ul className="nx-release">{shop.checks.map((c) => <li key={c.id} className={c["inPlace"] ? "in" : ""}><Icon name={c["inPlace"] ? "check" : "plus"} size={14} /><span>{c.label}</span></li>)}</ul></Panel>
    </Page>
  );
}

/* ------------------------------------------------------ This computer */

export function Computer({ context }: { context: Ctx }) {
  const shop = useShop(context), [query, setQuery] = useSearchParams(), view = query.get("view"), ports = view === "ports", copies = view === "worktrees", m = shop.machine;
  const worth = shop.running.filter((r) => r["state"] === "worth a look").length;
  const todo = shop.leftovers.some((l) => l["state"] === "there" && l["tier"] !== "left alone");
  return (
    <Page trail={[{ label: "This computer" }]} title="Running on this computer" sub={m.behind ? `${m.behind} programs were left behind and nothing owns them. Everything else is doing its job.` : worth ? `Nothing was left behind. ${count(worth, "thing")} ${worth === 1 ? "is" : "are"} worth a look.` : "Everything here is doing its job."} actions={todo ? <Go look={m.behind ? "primary" : ""} to="/computer/clean-up">Review cleanup</Go> : null}>
      <dl className="nx-tiles">{[[m.programs, "programs"], [`${m.memory.toFixed(1)} GB`, "memory in use"], [m.ports, "ports held"], [m.copies, "worktrees"], [m.behind, "left behind"]].map(([v, k], i) => <div key={String(k)} className={i === 4 && m.behind ? "ask" : ""}><dd>{v}</dd><dt>{k}</dt></div>)}</dl>
      <div className="nx-tools"><div className="nx-seg" role="group" aria-label="View"><button type="button" aria-pressed={!ports && !copies} onClick={() => setQuery({}, { replace: true })}>By what started it</button><button type="button" aria-pressed={ports} onClick={() => setQuery({ view: "ports" }, { replace: true })}>By port</button><button type="button" aria-pressed={copies} onClick={() => setQuery({ view: "worktrees" }, { replace: true })}>Worktrees</button></div></div>
      <Panel className="list">{copies ? <Copies shop={shop} /> : ports ? <Ports shop={shop} /> : <Tree shop={shop} parent={undefined} depth={0} />}</Panel>
      <p className="nx-dim">Checked 4 seconds ago. n-dx compares its own records with what the computer reports, so things it lost track of still show up.</p>
    </Page>
  );
}
const TONES: Record<string, "go" | "ask" | "stop" | "off"> = { fine: "go", idle: "off", "worth a look": "ask", "left behind": "stop" };
function Tree({ shop, parent, depth }: { shop: ShopWords; parent: string | undefined; depth: number }) {
  return <>{shop.running.filter((r) => r.parent === parent).map((r) => <Fragment key={r.id}><div className="nx-prog" style={{ paddingInlineStart: `${1.1 + depth * 1.6}rem` }}><Dot tone={TONES[r["state"]]!} /><span><b>{r.label}</b><small>{r["note"]}</small></span>{r["mark"] ? <Chip tone={r["state"] === "left behind" ? "go" : r["state"] === "worth a look" ? "ask" : ""}>{r["mark"]}</Chip> : null}<code>{(r["memory"] as number).toFixed(1)} GB{r["port"] ? ` · ${String(r["port"]).includes("–") ? "ports" : "port"} ${r["port"]}` : ""}</code></div><Tree shop={shop} parent={r.id} depth={depth + 1} /></Fragment>)}</>;
}
const Ports = ({ shop }: { shop: ShopWords }) => <>{shop.running.filter((r) => r["port"]).map((r) => <div className="nx-prog" key={r.id}><Dot tone={TONES[r["state"]]!} /><code className="port">{r["port"]}</code><span><b>{r.label}</b><small>{r["note"]}</small></span>{r["mark"] ? <Chip tone={r["state"] === "left behind" ? "go" : r["state"] === "worth a look" ? "ask" : ""}>{r["mark"]}</Chip> : null}<code>open {r["since"]}</code></div>)}</>;

const Copies = ({ shop }: { shop: ShopWords }) => <>{worktrees(shop).map((w) => <div className="nx-prog" key={w.id}><Dot tone={w.tone} /><b className="many">{w.count}</b><span><b>{w.label}</b><small>{w.note}</small></span>{w.mark ? <Chip tone={w.mark === "safe to remove" ? "go" : w.mark === "your call" ? "ask" : ""}>{w.mark}</Chip> : null}</div>)}</>;

/* ------------------------------------------------------------ Cleanup */

export function CleanUp({ context }: { context: Ctx }) {
  const shop = useShop(context), s = useSession(), go = useNavigate(), [query] = useSearchParams(), step = query.get("step") ?? "choose", [shown, setShown] = useState<string[]>([]);
  const there = shop.leftovers.filter((l) => l["state"] === "there"), picked = there.filter((l) => l["tier"] !== "left alone" && s.picked.includes(l.id)), cleaned = shop.leftovers.filter((l) => l["state"] === "cleaned");
  const flip = (id: string) => session.set((was) => ({ picked: was.picked.includes(id) ? was.picked.filter((x) => x !== id) : [...was.picked, id] }));
  const clean = () => { picked.forEach((l) => act(context.store, "clean-up", { id: l.id })); go("/computer/clean-up?step=done"); };
  const steps = ["choose", "preview", "done"], at = steps.indexOf(step);
  const head = { choose: ["Clean up this computer", "Nothing is touched until you have seen exactly what will happen."], preview: ["This is everything that will happen", "Nothing has been touched yet."], done: ["Cleaned up", "Here is what was done."] }[step] ?? ["Clean up", ""];
  return (
    <Page narrow trail={[{ label: "This computer", to: "/computer" }, { label: "Clean up" }]} title={head[0]} sub={head[1]} chips={<ol className="nx-way">{["Choose", "Preview", "Done"].map((x, i) => <li key={x} className={i < at ? "past" : i === at ? "now" : ""} {...(i === at ? { "aria-current": "step" as const } : {})}>{x}</li>)}</ol>}>
      {step === "choose" ? <>
        {([["safe", "Safe to clean", "Nothing is lost. Selected for you."], ["your call", "Your call", "Probably fine to clean."], ["left alone", "Left alone", "These can't be picked, because something still needs them."]] as const).map(([tier, name, sub]) => { const rows = there.filter((l) => l["tier"] === tier); return rows.length ? <Panel key={tier} className="list" title={name} sub={sub}>{rows.map((l) => (
          <div className="nx-left" key={l.id}><label><input type="checkbox" disabled={tier === "left alone"} checked={tier !== "left alone" && s.picked.includes(l.id)} onChange={() => flip(l.id)} /><span><b>{l.label}</b><small>{l["why"]}</small>{l["frees"] ? <small className="frees">Frees {l["frees"]}</small> : null}</span></label>
            {l["examples"] ? <button type="button" className="nx-more" aria-expanded={shown.includes(l.id)} onClick={() => setShown(shown.includes(l.id) ? shown.filter((x) => x !== l.id) : [...shown, l.id])}>{shown.includes(l.id) ? "Hide" : "Show them"}</button> : null}{shown.includes(l.id) ? <ul>{(l["examples"] as string[]).map((x) => <li key={x}>{x}</li>)}</ul> : null}</div>))}</Panel> : null; })}
        <footer className="nx-foot"><p><b>{picked.length ? `${count(picked.length, "group")} selected.` : "Nothing is selected."}</b></p><Button look="primary" disabled={!picked.length} onClick={() => go("/computer/clean-up?step=preview")}>Preview cleanup</Button></footer>
      </> : step === "preview" ? <>
        <Panel title="This will"><ul className="nx-ticks">{picked.map((l) => <li key={l.id}><Icon name="check" size={15} style={{ color: "var(--go)", marginTop: 3 }} /><span><b>{l["does"]}:</b> {String(l.label)[0]!.toLowerCase() + String(l.label).slice(1)}.<small>Frees {l["frees"]}.</small></span></li>)}</ul></Panel>
        <Panel title="This will not touch"><ul className="nx-plain">{there.filter((l) => !picked.includes(l)).map((l) => <li key={l.id}>{l.label}</li>)}</ul></Panel>
        <p className="nx-dim">Each program is checked to be the one n-dx saw, asked to close, given 5 seconds, and only then stopped. Programs go first and folders after.</p>
        <footer className="nx-foot"><p /><Go to="/computer/clean-up">Back</Go><Button look="primary" disabled={!picked.length} onClick={clean}>Clean up now</Button></footer>
      </> : <>
        <Panel><ul className="nx-ticks">{cleaned.map((l) => <li key={l.id}><Icon name="check" size={15} style={{ color: "var(--go)", marginTop: 3 }} /><span><b>{l["skipped"] ? `${l["copies"]} of the ${l.label}` : l.label}</b><small>Freed {l["frees"]}.</small></span></li>)}</ul></Panel>
        {cleaned.filter((l) => l["skipped"]).map((l) => <section className="nx-strip" key={l.id}><p><b>1 worktree was skipped.</b> {l["skipped"]}</p></section>)}
        <footer className="nx-foot"><p /><Go look="primary" to="/computer">Back to this computer</Go></footer>
      </>}
    </Page>
  );
}
