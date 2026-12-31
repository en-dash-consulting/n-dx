import { AppMark } from "@graview/primitives";
import { Link, PageFind, useLocation, usePlaceHere } from "@graview/pages";
import { useEffect, useRef, type ReactNode } from "react";
import { brand } from "../domain/brand.js";
import { Icon } from "./icon.js";
import { Dot } from "./kit.js";
import { LinkLine } from "./link-line.js";
import { useShop, type Ctx, type Shop } from "./model.js";
import { isRail, NARROW, session, useSession } from "./session.js";
import { pathOfSection, Sidebar } from "./sidebar.js";
import { countText, needs, noAiLine, share } from "./words.js";

/*
 * THE WINDOW: a top bar, a sidebar, the page and a status bar. Graview still
 * routes, finds and keeps the records; its own bar is left off because this
 * is the bar.
 */

/** Follows the window's width: a narrow one starts with the sidebar as a rail. */
function useNarrow() {
  useEffect(() => {
    const width = matchMedia(NARROW), told = () => session.set({ narrow: width.matches, open: false });
    told();
    width.addEventListener("change", told);
    return () => width.removeEventListener("change", told);
  }, []);
}

export function Shell({ context, children }: { context: Ctx; children: ReactNode }) {
  const shop = useShop(context), s = useSession(), { pathname } = useLocation(), { section } = usePlaceHere();
  const page = useRef<HTMLElement>(null);
  useNarrow();
  useEffect(() => {
    // A new page starts at its top, and the sidebar laid over a narrow window has done its job.
    if (page.current) page.current.scrollTop = 0;
    session.set({ open: false });
  }, [pathname]);
  const rail = isRail(s);
  return (
    <div className={`nx ${rail ? "is-rail" : s.narrow ? "is-over" : ""}`}>
      <TopBar context={context} shop={shop} rail={rail} />
      <LinkLine />
      <div className="nx-body">
        <Sidebar shop={shop} waiting={needs(shop)} here={pathOfSection(section) ?? pathname} />
        <main className="nx-main" ref={page} tabIndex={-1}>{children}</main>
      </div>
      <StatusBar shop={shop} rail={rail} />
    </div>
  );
}

function TopBar({ context, shop, rail }: { context: Ctx; shop: Shop; rail: boolean }) {
  const turn = () => session.set((was) => (was.narrow ? { open: !was.open } : { rail: !was.rail }));
  return (
    <header className="nx-title">
      <button type="button" className="icon" aria-label={rail ? "Widen the sidebar" : "Narrow the sidebar"} onClick={turn}>
        <Icon name="rail" size={17} />
      </button>
      <Link className="project" to="/about"><AppMark brand={brand} /><b>{shop.project?.label ?? "n-dx"}</b></Link>
      <div className="find"><PageFind context={context} narrowsLists={false} size="sm" /></div>
    </header>
  );
}

/** Says only what the sidebar is not already saying. */
function StatusBar({ shop, rail }: { shop: Shop; rail: boolean }) {
  const s = useSession(), seen = (id: string) => !rail && s.shown.includes(id) && !s.closed.includes(id);
  return (
    <footer className="nx-status">
      <AiStanding shop={shop} />
      {seen("building") ? null : <Link to="/building"><Dot tone={shop.inFlight.length ? "go" : "off"} />{countText(shop)}</Link>}
      <i />
      <PlanStanding shop={shop} />
      <button
        type="button" aria-label={s.scheme === "dark" ? "Use the light look" : "Use the dark look"}
        onClick={() => session.set({ scheme: s.scheme === "dark" ? "light" : "dark" })}
      >
        <Icon name="sun" size={14} />
      </button>
    </footer>
  );
}

function AiStanding({ shop }: { shop: Shop }) {
  const out = shop.assistants.find((a) => a["state"] !== "connected"), ai = shop.builder ?? shop.assistants[0];
  // The builder can be one that is not on this computer, which the assistants leave out.
  if (ai?.["state"] === "not here") return <span><Dot tone="stop" />{ai.label} isn't on this computer</span>;
  if (out) return <span><Dot tone="stop" />{out.label} {out["state"] === "signed out" ? "is signed out" : "is at its limit"}</span>;
  return <span><Dot tone={ai ? "go" : "off"} />{ai ? `${ai.label} connected` : noAiLine(shop)}</span>;
}

function PlanStanding({ shop }: { shop: Shop }) {
  const { plan, project, stopped } = shop;
  if (!plan) return null;
  const tone = stopped ? "over" : plan.used >= 0.8 ? "near" : "";
  const said = stopped === "limit" ? `${project!.label} reached its weekly limit` : `${share(plan.used)} of this week's plan used`;
  return <Link to="/usage" className={tone}>{said}</Link>;
}
