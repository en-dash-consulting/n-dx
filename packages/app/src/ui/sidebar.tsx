import { Link } from "@graview/pages";
import type { ReactNode } from "react";
import type { Rec } from "../domain/usage.js";
import { Icon, type IconName } from "./icon.js";
import { Bar, Dot, type Tone } from "./kit.js";
import type { Neighbor } from "../source/hub.js";
import { useLive } from "./live-context.js";
import { isWrong, pathOf, type Req, type Shop } from "./model.js";
import type { Need } from "./needs.js";
import { isRail, session, useSession } from "./session.js";
import { count, countText, healthLine, machineLine, noAiLine, planLine, share, whereOf } from "./words.js";

const NAV = [
  { to: "/", icon: "home", label: "Home" },
  { to: "/about", icon: "about", label: "About this project" },
  { to: "/pending", icon: "pending", label: "Pending work" },
  { to: "/health", icon: "health", label: "Project health" },
] as const;

const SECTIONS: Record<string, { name: string; icon: IconName; /** It can't be hidden. */ fixed?: boolean }> = {
  needs: { name: "Needs you", icon: "needs", fixed: true },
  building: { name: "Building now", icon: "building" },
  projects: { name: "Projects", icon: "projects" },
  computer: { name: "This computer", icon: "computer" },
  ideas: { name: "Up next", icon: "ideas" },
  results: { name: "Recently kept", icon: "results" },
  usage: { name: "Usage this week", icon: "usage" },
  ai: { name: "AI connections", icon: "ai" },
  health: { name: "Project health", icon: "health" },
};

/** A section with nothing to be about is neither drawn nor offered. `shop.plan` is an AI's plan for the week. */
function canShow(id: string, shop: Shop, waiting: Need[]): boolean {
  if (id === "needs") return waiting.length > 0;
  if (id === "ideas" || id === "results") return !shop.planless;
  return id !== "usage" || shop.plan !== undefined;
}

const Empty = ({ children }: { children: ReactNode }) => <p className="nx-empty">{children}</p>;

interface RowProps {
  /** A page of this app. */
  to?: string;
  /** Another project, which is another page load. */
  href?: string;
  tone?: Tone | "off";
  title: string;
  sub?: ReactNode;
  badge?: number;
  children?: ReactNode;
}
function Row({ to = "/", href, tone = "off", title, sub, badge, children }: RowProps) {
  const said = (
    <>
      <Dot tone={tone} />
      <span><b>{title}</b>{sub ? <small>{sub}</small> : null}{children}</span>
      {badge ? <em className="nx-badge">{badge}</em> : null}
    </>
  );
  return href ? <a className="nx-row" href={href}>{said}</a> : <Link className="nx-row" to={to}>{said}</Link>;
}

const NeedLine = ({ need: { tone, to, title, body } }: { need: Need }) => (
  <Link className={`nx-need ${tone}`} to={to}><b>{title}</b><small>{body}</small></Link>
);

/** How another project's server is, for the hub's words that these pages know. */
const STATE: Record<string, { said: string; tone: Tone | "off" }> = {
  healthy: { said: "Open", tone: "go" },
  starting: { said: "Opening", tone: "off" },
  unreachable: { said: "Not answering", tone: "stop" },
  stopped: { said: "Not open", tone: "off" },
};
export function NeighborLine({ near: { id, name, state, waiting } }: { near: Neighbor }) {
  const is = STATE[state], sub = [is?.said, waiting ? `${count(waiting, "build")} waiting` : ""].filter(Boolean).join(" · ");
  return <Row href={`/p/${encodeURIComponent(id)}/app/`} tone={is?.tone ?? "off"} title={name} sub={sub} />;
}

function Projects({ shop, waiting }: { shop: Shop; waiting: Need[] }) {
  const { others } = useLive();
  return (
    <>
      {shop.project ? (
        <Row to="/" tone={waiting.length ? "ask" : "go"} title={shop.project.label} sub={countText(shop)} badge={waiting.length} />
      ) : <Empty>No project to show yet.</Empty>}
      {others.map((near) => <NeighborLine key={near.id} near={near} />)}
    </>
  );
}

function BuildLine({ r }: { r: Req }) {
  const paused = r.standing === "paused" || isWrong(r), where = whereOf(r);
  return (
    <Row
      to={pathOf(r)} tone={paused ? "stop" : r.standing === "queued" || r.elsewhere ? "off" : "go"} title={r.label}
      sub={`${where[0]!.toUpperCase()}${where.slice(1)}`}
    >
      <Bar value={r.progress} tone={paused ? "stop" : "go"} label={`${r.label}, finished steps`} />
    </Row>
  );
}

function UsageLine({ shop }: { shop: Shop }) {
  if (!shop.plan) return null;
  const figure = share(shop.plan.used);
  return (
    <Link className="nx-use" to="/usage">
      <span><b>{figure}</b>{planLine(shop.plan, shop.now).slice(figure.length)}</span>
      <Bar value={shop.plan.used} label="This week's plan used" />
    </Link>
  );
}

function AiLine({ ai, builds }: { ai: Rec; builds: boolean }) {
  const connected = ai["state"] === "connected", role = ai["role"] as string | undefined;
  const sub = connected ? (builds ? "Used for builds" : role) : ai["state"] === "signed out" ? "Signed out" : "At its limit";
  return <Row to="/usage" tone={connected ? "go" : "stop"} title={ai.label} sub={sub} />;
}

function SectionBody({ id, shop, waiting }: { id: string; shop: Shop; waiting: Need[] }) {
  switch (id) {
    case "needs":
      return <>{waiting.map((n) => <NeedLine key={n.id} need={n} />)}</>;
    case "building":
      if (shop.missing("runs") && !shop.inFlight.length) return <Empty>Builds can't be read right now.</Empty>;
      if (!shop.inFlight.length) return <Empty>Nothing is being built.</Empty>;
      return <>{shop.inFlight.map((r) => <BuildLine key={r.id} r={r} />)}</>;
    case "projects":
      return <Projects shop={shop} waiting={waiting} />;
    case "computer": {
      const { behind, programs } = shop.machine, tone = behind ? "ask" : programs ? "go" : "off";
      return <Row to="/computer" tone={tone} title={machineLine(shop)} sub={behind ? `${behind} left behind` : undefined} />;
    }
    case "ideas": {
      const next = shop.pending.filter((r) => r.rank).sort((a, b) => a.rank! - b.rank!).slice(0, 3);
      if (shop.missing("plan") && !next.length) return <Empty>The plan can't be read right now.</Empty>;
      if (!next.length) return <Empty>Nothing is in line.</Empty>;
      return <>{next.map((r) => <Row key={r.id} to={pathOf(r)} title={r.label} sub={`Number ${r.rank} in line`} />)}</>;
    }
    case "results":
      if (shop.missing("plan") && !shop.kept.length) return <Empty>The plan can't be read right now.</Empty>;
      if (!shop.kept.length) return <Empty>Nothing kept yet.</Empty>;
      return <>{shop.kept.slice(0, 3).map((r) => <Row key={r.id} to={pathOf(r)} tone="go" title={r.label} />)}</>;
    case "usage":
      return <UsageLine shop={shop} />;
    case "ai":
      if (!shop.assistants.length) return <Empty>{noAiLine(shop)}.</Empty>;
      return <>{shop.assistants.map((a) => <AiLine key={a.id} ai={a} builds={a.id === shop.builder?.id} />)}</>;
    default: {
      const serious = shop.findings.some((f) => f["state"] === "open" && f["weight"] === "serious");
      const files = shop.code.reduce((n, c) => n + Number(c["files"]), 0);
      const sub = shop.code.length ? `${count(files, "file")} in ${count(shop.code.length, "group")}` : undefined;
      return <Row to="/health" tone={shop.codeUnread ? "off" : serious ? "stop" : "go"} title={healthLine(shop)} sub={sub} />;
    }
  }
}

/** Moves a section above the one drawn over it. */
const moveUp = (id: string, over: string) => session.set((was) => {
  const shown = was.shown.filter((x) => x !== id);
  shown.splice(shown.indexOf(over), 0, id);
  return { shown };
});
const hide = (id: string) => session.set((was) => ({ shown: was.shown.filter((x) => x !== id) }));

const Tool = ({ icon, label, press }: { icon: IconName; label: string; press: () => void }) => (
  <button type="button" aria-label={label} onClick={press}><Icon name={icon} size={12} /></button>
);

/** `over` is the section drawn above it. */
function Section({ id, over, shop, waiting }: { id: string; over: string | undefined; shop: Shop; waiting: Need[] }) {
  const s = useSession(), { name, icon, fixed } = SECTIONS[id]!, rail = isRail(s);
  const shut = s.closed.includes(id), badge = id === "needs" ? waiting.length : 0;
  const press = () => {
    if (rail) return session.set({ rail: false, open: true });
    session.set((was) => ({ closed: shut ? was.closed.filter((x) => x !== id) : [...was.closed, id] }));
  };
  return (
    <section>
      <h2>
        <button type="button" aria-expanded={!shut && !rail} aria-label={badge ? `${name} ${badge}` : name} title={name} onClick={press}>
          <Icon name={icon} size={rail ? 17 : 14} /><span>{name}</span>{badge ? <> <em className="nx-badge">{badge}</em></> : null}
        </button>
        {rail ? null : (
          <span className="tools">
            {over ? <Tool icon="up" label={`Move ${name} up`} press={() => moveUp(id, over)} /> : null}
            {fixed ? null : <Tool icon="close" label={`Hide ${name}`} press={() => hide(id)} />}
          </span>
        )}
      </h2>
      {shut || rail ? null : <SectionBody id={id} shop={shop} waiting={waiting} />}
    </section>
  );
}

function Picker({ shop, shown, waiting }: { shop: Shop; shown: string[]; waiting: Need[] }) {
  const hidden = Object.keys(SECTIONS).filter((id) => !shown.includes(id) && canShow(id, shop, waiting));
  if (!hidden.length) return <div className="nx-picker"><Empty>Every section is showing.</Empty></div>;
  const add = (id: string) => session.set((was) => ({ shown: [...was.shown, id], picking: hidden.length > 1 }));
  return (
    <div className="nx-picker">
      {hidden.map((id) => (
        <button type="button" key={id} onClick={() => add(id)}><Icon name={SECTIONS[id]!.icon} size={15} />{SECTIONS[id]!.name}</button>
      ))}
    </div>
  );
}

/** `here` is the path of the page's place in the list of pages, or the page's own. */
export function Sidebar({ shop, waiting, here }: { shop: Shop; waiting: Need[]; here: string }) {
  const s = useSession(), rail = isRail(s), shown = s.shown.filter((id) => canShow(id, shop, waiting));
  return (
    <aside className="nx-side" aria-label="Sidebar">
      <nav aria-label="Pages">
        {NAV.map(({ to, icon, label }) => {
          const said = shop.project ? label.replace("this project", shop.project.label) : label;
          const on = to === "/" ? here === "/" : here === to || here.startsWith(`${to}/`);
          return (
            <Link key={to} to={to} title={said} aria-label={said} {...(on ? { "aria-current": "page" as const } : {})}>
              <Icon name={icon} size={17} /><span>{said}</span>
            </Link>
          );
        })}
      </nav>
      <div className="nx-sections">
        {shown.map((id, i) => <Section key={id} id={id} over={shown[i - 1]} shop={shop} waiting={waiting} />)}
        {rail ? null : (
          <button type="button" className="nx-add" aria-expanded={s.picking} onClick={() => session.set({ picking: !s.picking })}>
            <Icon name="plus" size={13} /> Add a section
          </button>
        )}
        {s.picking && !rail ? <Picker shop={shop} shown={s.shown} waiting={waiting} /> : null}
      </div>
    </aside>
  );
}

/** The page in the list that a section's name belongs to, for a record Graview draws. */
export const pathOfSection = (section: string | undefined) => NAV.find((n) => n.label === section)?.to;
