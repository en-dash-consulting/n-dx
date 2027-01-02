import { Link, PageFind, useLocation, usePlaceHere } from "@graview/pages";
import { useEffect, useRef, type ReactNode } from "react";
import { onUncover, sayCovered } from "../frame.js";
import { FirstChange, isFirst } from "./first-change.js";
import { Found } from "./found.js";
import { closeGuide, GuideButton, GuidePanel } from "./guide.js";
import { useKeyboardStays } from "./held.js";
import { Icon } from "./icon.js";
import { Dot } from "./kit.js";
import { LinkLine } from "./link-line.js";
import { useShop, type Ctx, type Shop } from "./model.js";
import { needs } from "./needs.js";
import { Notices } from "./notices.js";
import { ProjectMenu } from "./project-menu.js";
import { isRail, NARROW, session, useSession } from "./session.js";
import { pathOfSection, Sidebar } from "./sidebar.js";
import { AtRisk } from "./unsaved-list.js";
import { countText, noAiLine, planLine } from "./words.js";

/*
 * THE WINDOW: a top bar, a sidebar, the page, the Guide beside it and a
 * status bar. Graview still routes, finds and keeps the records; its own bar
 * is left off because this is the bar.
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

/** What can lie over the page gives way: the sidebar and the Guide. */
const uncover = () => {
  session.set({ open: false });
  if (session.get().guide) closeGuide();
};

/** Tells n-dx Desktop whether something lies over the page, and takes it away when the window asks for the page. */
function useCovered(covered: boolean) {
  useEffect(() => {
    if (!covered) return;
    sayCovered(true);
    const deaf = onUncover(uncover);
    return () => {
      deaf();
      sayCovered(false);
    };
  }, [covered]);
}

export function Shell({ context, children }: { context: Ctx; children: ReactNode }) {
  const shop = useShop(context), s = useSession(), { pathname } = useLocation(), { section } = usePlaceHere();
  const page = useRef<HTMLElement>(null);
  useNarrow();
  useKeyboardStays(page);
  useCovered(s.narrow && (s.guide || s.open));
  useEffect(() => {
    // A new page starts at its top, and the sidebar or the Guide laid over a narrow window has done its job.
    if (page.current) page.current.scrollTop = 0;
    session.set((was) => ({ open: false, ...(was.narrow ? { guide: false } : {}) }));
  }, [pathname]);
  const rail = isRail(s), waiting = needs(shop);
  return (
    <div className={`nx ${rail ? "is-rail" : s.narrow ? "is-over" : ""} ${s.guide ? "guide-open" : ""}`}>
      <TopBar context={context} shop={shop} rail={rail} />
      <LinkLine />
      <div className="nx-body">
        <Sidebar shop={shop} waiting={waiting} here={pathOfSection(section) ?? pathname} />
        {/* Hidden and not gone while the Guide covers it, so what was typed on it is still there after. */}
        <main className="nx-main" ref={page} tabIndex={-1} hidden={s.guide && s.narrow}>
          <AtRisk />
          {isFirst(shop) && !s.alone ? <FirstChange shop={shop} path={pathname} /> : null}
          {pathname === "/search" ? <Found shop={shop}>{children}</Found> : children}
        </main>
        {s.guide ? <GuidePanel shop={shop} /> : null}
      </div>
      <StatusBar shop={shop} rail={rail} />
      <Notices shop={shop} waiting={waiting} path={pathname} />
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
      <ProjectMenu shop={shop} />
      <div className="find"><PageFind context={context} narrowsLists={false} size="sm" /></div>
      <GuideButton />
    </header>
  );
}

/** Says only what the sidebar is not already saying. */
function StatusBar({ shop, rail }: { shop: Shop; rail: boolean }) {
  const s = useSession(), seen = (id: string) => !rail && s.shown.includes(id) && !s.closed.includes(id);
  return (
    <footer className="nx-status">
      <AiStanding shop={shop} />
      {seen("building") ? null : (
        <Link to="/building"><Dot tone={shop.inFlight.some((r) => !r.trouble) ? "go" : "off"} />{countText(shop)}</Link>
      )}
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
  const { plan, stopped } = shop;
  if (!plan) return null;
  return <Link to="/usage" className={stopped ? "over" : plan.used >= 0.8 ? "near" : ""}>{planLine(plan, shop.now)}</Link>;
}
