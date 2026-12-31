import { AppMark } from "@graview/primitives";
import { Link, PageFind, useLocation, useNavigate, usePlaceHere } from "@graview/pages";
import { useEffect, useRef, type ReactNode } from "react";
import { SCENES } from "../data/words.js";
import { FirstChange } from "./first-change.js";
import { GuidePanel } from "./guide.js";
import { Bar, Button, Dot, Icon } from "./kit.js";
import { countText, healthLine, hrefOf, needs, people, share, siteName, useShop, type Ctx, type Need, type ShopWords } from "./model.js";
import { NARROW, session, useSession, type Session } from "./session.js";
import { CSS } from "./css.js";
import { stageWord } from "./stages.js";
import { SiteName, SketchHand } from "./sketch.js";
import { Took } from "./undo.js";
import { PlanBar } from "./usage.js";

/*
 * THE DESKTOP WINDOW: a title bar, a sidebar, the page, the Guide beside it
 * and a status bar. Graview still routes, finds and keeps the records; its own
 * bar is left off because this is the bar.
 */
const NAV = [["/", "home", "Home"], ["/about", "about", "About this project"], ["/pending", "pending", "Pending work"], ["/health", "health", "Project health"]] as const;

export const openNeed = (n: Need, go: (to: string) => void) => {
  session.dismiss(n.id);
  if (n.elsewhere && n.to) { window.location.href = n.to; return; }
  if (!n.guide) return go(n.to ?? "/");
  session.set((was) => ({ guide: true, log: was.log.at(-1)?.about === n.guide && !was.log.at(-1)?.used ? was.log : [...was.log, { who: "guide", text: "", about: n.guide! }] }));
};

export function Shell({ context, children }: { context: Ctx; children: ReactNode }) {
  const shop = useShop(context);
  const asked = useSession(), s = asked.narrow ? { ...asked, rail: !asked.open } : asked;
  const { pathname } = useLocation();
  const section = usePlaceHere().section;
  const page = useRef<HTMLElement>(null);
  useEffect(() => { page.current?.scrollTo(0, 0); session.set({ open: false, asking: "" }); }, [pathname]);
  useEffect(() => { const is = matchMedia(NARROW), told = () => session.set({ narrow: is.matches, open: false }); is.addEventListener("change", told); return () => is.removeEventListener("change", told); }, []);
  const waiting = needs(shop, s);
  const go = useNavigate(), nowhere = !shop.project.id, bare = pathname === "/welcome" || nowhere;
  useEffect(() => { if (nowhere && pathname !== "/welcome") go("/welcome", { replace: true }); }, [nowhere, pathname, go]);
  return (
    <div className={`nx ${s.rail ? "is-rail" : s.narrow ? "is-over" : ""} ${s.guide ? (s.wide ? "guide-wide" : "guide-open") : ""} ${bare ? "is-bare" : ""}`}>
      <style>{CSS}</style>
      <SketchHand />
      <SceneBar />
      <div className="nx-window">
        <TitleBar context={context} shop={shop} s={s} bare={bare} />
        <div className="nx-body">
          <Sidebar shop={shop} s={s} waiting={waiting} here={NAV.find(([, , label]) => label === section)?.[0] ?? pathname} />
          <main className="nx-main" ref={page}>{shop.first && !bare && !s.alone && !s.first && !(shop.mate && pathname === "/about" && !shop.inFlight.length && !shop.trying.length) ? <FirstChange shop={shop} path={pathname} s={s} /> : null}{nowhere && pathname !== "/welcome" ? null : <SiteName.Provider value={siteName(shop.project.label)}>{children}</SiteName.Provider>}</main>
          {s.guide ? <GuidePanel context={context} shop={shop} waiting={waiting} /> : null}
        </div>
        <StatusBar shop={shop} s={s} bare={bare} />
        <Notices context={context} shop={shop} s={s} waiting={waiting} path={pathname} />
      </div>
    </div>
  );
}

function TitleBar({ context, shop, s, bare }: { context: Ctx; shop: ShopWords; s: Session; bare: boolean }) {
  const go = useNavigate();
  const pick = (to: string) => () => { session.set({ menu: false }); go(to); };
  if (bare) return <header className="nx-title"><span className="lights" aria-hidden="true"><i /><i /><i /></span><b>n-dx</b><i style={{ flex: 1 }} />{shop.project.id && !s.settingUp ? <Button small look="quiet" onClick={() => go("/")}>Back to {shop.project.label}</Button> : null}<span hidden><PageFind context={context} /></span></header>;
  return (
    <header className="nx-title">
      <span className="lights" aria-hidden="true"><i /><i /><i /></span>
      <button type="button" className="icon" aria-label={s.rail ? "Widen the sidebar" : "Narrow the sidebar"} aria-pressed={s.rail} onClick={() => session.set(s.narrow ? { open: s.rail } : { rail: !s.rail })}><Icon name="rail" size={17} /></button>
      <div className="project">
        <button type="button" aria-expanded={s.menu} onClick={() => session.set({ menu: !s.menu })}><AppMark brand={context.brand!} /> <b>{shop.project.label}</b><Icon name="down" size={13} /></button>
        {s.menu ? (
          <div className="nx-pop">
            <button type="button" onClick={pick("/about")}><Icon name="about" /><span><b>About {shop.project.label}</b><small>What it is and what it does</small></span></button>
            <hr /><span className="nx-eyebrow">Projects</span>
            <button type="button" aria-current="true" onClick={pick("/")}><Dot /><span><b>{shop.project.label}</b><small>{countText(shop)}</small></span></button>
            {shop.others.map((p) => <button type="button" key={p.id} onClick={() => { window.location.href = hrefOf(p.id); }}><Dot tone="off" /><span><b>{p.label}</b><small>{p.id === "sample" ? "For practice" : "Not open"}</small></span></button>)}
            <button type="button" onClick={pick("/welcome")}><Icon name="plus" /><span><b>Open another project</b></span></button>
          </div>
        ) : null}
      </div>
      <div className="find"><PageFind context={context} narrowsLists={false} size="sm" /></div>
      <button type="button" className={`guide ${s.guide ? "on" : ""}`} aria-pressed={s.guide} onClick={() => session.set({ guide: !s.guide, wide: false })}><Icon name="guide" /> Guide</button>
    </header>
  );
}

/* ---------------------------------------------------------- the sidebar */

const SECTIONS: Record<string, { name: string; icon: string; fixed?: boolean; from?: string }> = {
  needs: { name: "Needs you", icon: "needs", fixed: true }, building: { name: "Building now", icon: "building" }, projects: { name: "Projects", icon: "projects" }, computer: { name: "This computer", icon: "computer" },
  ideas: { name: "Up next", icon: "ideas" }, results: { name: "Recently kept", icon: "results" }, usage: { name: "Usage this week", icon: "usage" }, ai: { name: "AI connections", icon: "ai" }, health: { name: "Project health", icon: "health" },
  team: { name: "Team activity", icon: "team", from: "team" },
};

function Row({ to, href, tone, title, sub, onPress, badge }: { to?: string; /** Another project, which opens in its own right. */ href?: string; tone?: "go" | "ask" | "stop" | "off"; title: string; sub?: string; onPress?: () => void; badge?: number }) {
  const inner = <><Dot tone={tone ?? "off"} /><span><b>{title}</b>{sub ? <small>{sub}</small> : null}</span>{badge ? <em className="nx-badge">{badge}</em> : null}</>;
  return onPress ? <button type="button" className="nx-row" onClick={onPress}>{inner}</button> : href ? <a className="nx-row" href={href}>{inner}</a> : to ? <Link className="nx-row" to={to}>{inner}</Link> : <div className="nx-row still">{inner}</div>;
}

function SectionBody({ id, shop, waiting, s }: { id: string; shop: ShopWords; waiting: Need[]; s: Session }) {
  const go = useNavigate();
  switch (id) {
    case "needs": return waiting.length ? <>{waiting.map((n) => <button type="button" key={n.id} className={`nx-need ${n.tone}`} onClick={() => openNeed(n, go)}><b>{n.title}</b><small>{n.body}</small></button>)}</> : <p className="nx-empty">Nothing needs you right now.</p>;
    case "building": return shop.inFlight.length ? <>{shop.inFlight.map((r) => (
      <Link key={r.id} className="nx-row build" to={`/building/${r.id}`}><Dot tone={r.standing === "paused" ? "stop" : r.standing === "queued" ? "off" : "go"} /><span><b>{r.label}</b><small>{r.standing === "paused" ? `Paused · ${r.ai.label}` : r.standing === "queued" ? "Waiting for a free slot" : `Step ${r.at} of ${r.steps.length} · ${stageWord(r)}`}</small><Bar value={r.progress} tone={r.standing === "paused" ? "stop" : "go"} label={`${r.label}, progress`} /></span></Link>
    ))}</> : <p className="nx-empty">Nothing is being built.</p>;
    case "projects": return <><Row to="/" tone={waiting.length ? "ask" : "go"} title={shop.project.label} sub={countText(shop)} {...(waiting.filter((n) => !n.elsewhere).length ? { badge: waiting.filter((n) => !n.elsewhere).length } : {})} />{shop.others.map((p) => <Row key={p.id} href={hrefOf(p.id, s.elsewhere)} tone={s.elsewhere ? "ask" : "off"} title={p.label} sub={s.elsewhere ? "1 needs you" : p.id === "sample" ? "For practice · idle" : "Idle"} />)}</>;
    case "computer": return shop.machine.behind ? <Row to="/computer" tone="ask" title={`${shop.machine.behind} leftovers`} sub={`${shop.machine.programs} programs · ${shop.machine.memory.toFixed(1)} GB`} /> : <Row to="/computer" tone="go" title={`${shop.machine.programs} programs · ${shop.machine.memory.toFixed(1)} GB`} sub="Nothing left behind" />;
    case "ideas": return <>{shop.pending.filter((r) => r.rank).slice(0, 3).map((r) => <Row key={r.id} to="/pending" title={r.label} sub={`Number ${r.rank} in line`} />)}</>;
    case "results": return <>{shop.kept.slice(0, 3).map((r) => <Row key={r.id} to={`/result/${r.id}`} tone="go" title={r.label} />)}</>;
    case "usage": { const most = shop.most(shop.project.id), mine = shop.plan.projects.find((p) => p.id === shop.project.id)!.used; return <Link className="nx-use" to="/usage"><b>{share(shop.plan.used)}</b> of this week's plan<PlanBar week={shop.plan} /><small>{shop.project.label} used {share(mine)}{most === undefined ? "" : ` of its ${share(most)}`}</small>{shop.builder["windowLeft"] < 0.25 && shop.plan.used < 1 ? <small>{shop.builder.label}: {share(shop.builder["windowLeft"])} of this 5-hour window left</small> : null}</Link>; }
    case "ai": return <>{shop.assistants.map((a) => <Row key={a.id} tone={a["state"] === "connected" ? "go" : "stop"} title={a.label} sub={a["state"] === "connected" ? (a.id === shop.builder.id ? "Used for builds" : a.id === "claude" ? "Second opinions" : a["role"]) : a["state"] === "signed out" ? "Signed out" : `At its limit until ${a["until"]}`} {...(a["state"] === "connected" ? {} : { onPress: () => { const need = waiting.find((n) => n.id === a.id); if (need) openNeed(need, go); else go("/usage"); } })} />)}</>;
    case "health": return <Row to="/health" tone={shop.findings.some((f) => f.state === "open" && f.weight === "serious") ? "stop" : "go"} title={healthLine(shop)} sub={`${shop.files} files in ${shop.code.length} groups`} />;
    default: { const all = people(shop); return all.length ? <>{all.map((p) => <Row key={p.name} title={p.name} {...(p.sent[0] ? { to: `/result/${p.sent[0].id}` } : {})} sub={p.sent[0] ? `Sent you ${p.sent[0].label}` : p.has.length ? `Has ${p.has.map((r) => r.label).join(", ")}` : p.line} tone={p.sent.length ? "ask" : p.has.length ? "go" : "off"} />)}</> : <p className="nx-empty">No teammates yet.</p>; }
  }
}

function Sidebar({ shop, s, waiting, here }: { shop: ShopWords; s: Session; waiting: Need[]; here: string }) {
  const hidden = Object.keys(SECTIONS).filter((k) => !s.shown.includes(k));
  /** Before a first result there is nothing to say about the computer, and nothing to rearrange. */
  const shown = shop.first ? s.shown.filter((k) => k !== "computer") : s.shown;
  const move = (id: string) => session.set((was) => { const i = was.shown.indexOf(id); const next = [...was.shown]; [next[i - 1], next[i]] = [next[i]!, next[i - 1]!]; return { shown: next }; });
  return (
    <aside className="nx-side" aria-label="Sidebar">
      <nav aria-label="Pages">{NAV.map(([to, icon, label]) => { const on = to === "/" ? here === "/" : here.startsWith(to); return <Link key={to} to={to} title={label.replace("this project", shop.project.label)} {...(on ? { "aria-current": "page" as const } : {})}><Icon name={icon} size={17} /><span>{label.replace("this project", shop.project.label)}</span></Link>; })}</nav>
      <div className="nx-sections">
        {shown.map((id, i) => {
          const def = SECTIONS[id]!, shut = s.closed.includes(id), n = id === "needs" ? waiting.length : 0;
          return (
            <section key={id} className={shut ? "shut" : ""}>
              <h2>
                <button type="button" aria-expanded={!shut} title={def.name} onClick={() => (s.rail ? session.set({ rail: false, open: true }) : session.set((was) => ({ closed: shut ? was.closed.filter((x) => x !== id) : [...was.closed, id] })))}><Icon name={def.icon} size={s.rail ? 17 : 14} /><span>{def.name}</span>{n ? <em className="nx-badge">{n}</em> : null}</button>
                <span className="tools">{i > 0 ? <button type="button" aria-label={`Move ${def.name} up`} onClick={() => move(id)}><Icon name="up" size={12} /></button> : null}{def.fixed ? null : <button type="button" aria-label={`Hide ${def.name}`} onClick={() => session.set((was) => ({ shown: was.shown.filter((x) => x !== id) }))}><Icon name="close" size={12} /></button>}</span>
              </h2>
              {shut || s.rail ? null : <SectionBody id={id} shop={shop} waiting={waiting} s={s} />}
            </section>
          );
        })}
        {s.rail || shop.first ? null : <button type="button" className="nx-add" aria-expanded={s.picking} onClick={() => session.set({ picking: !s.picking })}><Icon name="plus" size={13} /> Add a section</button>}
        {s.picking && !s.rail ? <div className="nx-picker">{hidden.length ? hidden.map((k) => <button type="button" key={k} onClick={() => session.set((was) => ({ shown: [...was.shown, k], picking: hidden.length > 1 }))}><Icon name={SECTIONS[k]!.icon} size={15} />{SECTIONS[k]!.name}{SECTIONS[k]!.from ? <small>extension</small> : null}</button>) : <p className="nx-empty">Every section is showing.</p>}</div> : null}
      </div>
    </aside>
  );
}

/** Says only what the sidebar is not already saying. */
function StatusBar({ shop, s, bare }: { shop: ShopWords; s: Session; bare: boolean }) {
  const seen = (id: string) => !s.rail && !bare && s.shown.includes(id) && !s.closed.includes(id);
  const out = shop.assistants.find((a) => a["state"] !== "connected");
  const most = shop.most(shop.project.id), mine = shop.plan.projects.find((p) => p.id === shop.project.id)?.used ?? 0, near = shop.plan.used >= 0.8 || (most !== undefined && mine >= most * 0.8);
  return (
    <footer className="nx-status">
      <span><Dot tone={out ? "stop" : shop.assistants.length ? "go" : "off"} />{out ? `${out.label} ${out["state"]}` : shop.assistants.length ? `${shop.assistants.find((a) => a.id === shop.builder.id)?.label ?? shop.assistants[0]!.label} connected` : "No AI connected yet"}</span>
      {bare || seen("building") ? null : <Link to="/building"><Dot tone={shop.inFlight.length ? "go" : "off"} />{countText(shop)}</Link>}
      <i />
      {shop.machine.behind && !bare && !seen("computer") ? <Link to="/computer/clean-up"><Dot tone="ask" />{shop.machine.behind} leftovers to clean up</Link> : null}
      {bare ? null : <Link to="/usage" className={shop.stopped ? "over" : near ? "near" : ""} title="Usage this week">{shop.stopped === "limit" ? `${shop.project.label} reached its weekly limit` : near && shop.plan.used < 0.8 ? `${shop.project.label} used ${share(mine)} of its ${share(most!)}` : `${share(shop.plan.used)} of this week's plan used`}</Link>}
      <button type="button" aria-label={session.get().scheme === "dark" ? "Use the light look" : "Use the dark look"} onClick={() => session.set((was) => ({ scheme: was.scheme === "dark" ? "light" : "dark" }))}><Icon name="sun" size={14} /></button>
    </footer>
  );
}

function Notices({ context, shop, s, waiting, path }: { context: Ctx; shop: ShopWords; s: Session; waiting: Need[]; path: string }) {
  const go = useNavigate();
  /** Once you have been to the page a notice is about, it has done its job. */
  useEffect(() => { for (const n of waiting) if (n.to === path && s.notices.includes(n.id)) session.dismiss(n.id); }, [path, waiting, s.notices]);
  const up = s.notices.map((id) => waiting.find((n) => n.id === id)).filter((n): n is Need => !!n && n.to !== path); // nobody needs telling about the page they are on
  return (
    <div className="nx-notices" aria-live="polite">
      <Took context={context} shop={shop} />
      {up.map((n) => (
        <article key={n.id} className={n.tone}>
          <span className="mark">dx</span>
          <div><small>n-dx · {n.kind}</small><b>{n.title}</b><p>{n.body}</p>
            <div className="nx-actions"><Button small look="primary" onClick={() => openNeed(n, go)}>{n.action}</Button><Button small look="quiet" onClick={() => session.dismiss(n.id)} title="It stays under Needs you">Not now</Button></div></div>
        </article>
      ))}
    </div>
  );
}

/* ------------------------------------------------------ prototype only */

const href = (i: number) => { const [path, q] = SCENES[i]!.path.split("?"); return `${path}?${q ? `${q}&` : ""}scene=${i + 1}`; };
/** The strip that is not part of the design: every moment worth looking at, each its own address. */
function SceneBar() {
  const { scene, scenes } = useSession();
  if (new URLSearchParams(window.location.search).has("bare")) return null;
  const now = scene === null ? undefined : SCENES[scene];
  const to = (i: number) => { window.location.href = href((i + SCENES.length) % SCENES.length); };
  return (
    <aside className="nx-scenes" aria-label="Prototype">
      <b>Prototype</b>
      <button type="button" aria-expanded={scenes} onClick={() => session.set({ scenes: !scenes })}>{now ? `${scene! + 1} of ${SCENES.length} · ${now.title}` : `${SCENES.length} moments to look at`}<Icon name="down" size={12} /></button>
      <button type="button" aria-label="The moment before" onClick={() => to((scene ?? 1) - 1)}>←</button><button type="button" aria-label="The next moment" onClick={() => to((scene ?? -1) + 1)}>→</button>
      <span>{now?.said ?? "Everything works: ask for something, build it, try it, keep it."}</span>
      <a href="/">Start over</a>
      {scenes ? <ol>{SCENES.map((x, i) => <li key={x.title}><a href={href(i)} {...(i === scene ? { "aria-current": "true" as const } : {})}><em>{i + 1}</em>{x.title}</a></li>)}</ol> : null}
    </aside>
  );
}
