/**
 * Top navigation: the logo (which is also the way home), the project context
 * — hub link, project switcher, worktree · branch chip — the four stage tabs
 * — Analysis, Plan, Work, Tune — then, after a divider, the Live tab, the page's
 * guide, the run-project control and search, and — after another divider,
 * while `web.sidecar` is on — the Sidecar button. Settings and commands are
 * on the bottom bar.
 *
 * Width tiers (UX2', sidecar.css), with the Sidecar on: at 1600 px and up
 * everything shows; below 1600 the stage hints drop; below 1440 the search
 * label drops to its ⌘K and the run control to its ▶ glyph; below 1200 the
 * tab padding tightens; at 960 and below the tab glyphs drop and the Sidecar
 * button is its glyph and badge. At every width the project context shrinks
 * (name ellipsized) before the tabs would scroll.
 *
 * A tab is active on its own stage page and on any view that stage lists,
 * so `/zones` keeps Analysis lit and `/hench-runs/<id>` keeps Tune lit.
 * Live is lit on every Live route and is not part of the stage loop.
 */

import { h } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { ViewId, NavigateTo } from "../api.js";
import { useProjectStatus, stageForView, visibleStages, stageProduct, viewLabelFor, viewGlyph, isLiveView } from "../api.js";
import { openInboxCount, inboxCountLabel } from "./status-indicators.js";
import { isDeployedMode } from "../deployed-mode.js";
import { NdxLogoPng, ProductLogoPng } from "./logos.js";
import { LiveTab } from "./live-tab.js";
import { ProjectContext } from "./project-context.js";
import { Guide } from "./guide.js";
import { RunCommandControl } from "./run-command-control.js";
import { SidecarButton, type SidecarButtonProps } from "./sidecar-drawer.js";

export interface TopNavProps {
  view: ViewId;
  validViews: ReadonlySet<ViewId>;
  onNavigate: (view: ViewId) => void;
  /** Lets the Live peek open a page with its id (`/live/task/<id>`) without reloading. */
  navigateTo?: NavigateTo;
  onOpenSearch: () => void;
  /** Standalone package viewer: brand shows the product mark. */
  scope?: string | null;
  /** The Sidecar button; null while `web.sidecar` is off, and it does not render. */
  sidecar?: SidecarButtonProps | null;
}

/** The horizontal extent of a box, as `getBoundingClientRect` reports it. */
export interface Span { left: number; right: number }

/**
 * How far to scroll the tab strip so `tab` sits wholly inside it and clear of
 * the Live tab, or 0 when it already does. Below 560px Live is pinned to the
 * strip's right edge and the stage tabs scroll beneath it (shell.css), so a
 * tab the browser counts as in view can be hidden under Live. A Live tab
 * outside the strip (scrolled away, not pinned) bounds nothing.
 */
export function revealScrollDelta(tab: Span, strip: Span, live: Span | null): number {
  const end = live && live.left > strip.left && live.left < strip.right ? live.left : strip.right;
  if (tab.right > end) return Math.min(tab.right - end, tab.left - strip.left);
  if (tab.left < strip.left) return tab.left - strip.left;
  return 0;
}

/** Scroll `tab` into view within `strip`, clear of the pinned Live tab. */
function revealTab(strip: HTMLElement, tab: Element | null): void {
  if (!(tab instanceof HTMLElement) || tab.classList.contains("topnav-tab-live")) return;
  const live = strip.querySelector(".topnav-live");
  const delta = revealScrollDelta(tab.getBoundingClientRect(), strip.getBoundingClientRect(), live ? live.getBoundingClientRect() : null);
  if (delta !== 0) strip.scrollLeft += delta;
}

export function TopNav({ view, validViews, onNavigate, navigateTo, onOpenSearch, scope = null, sidecar = null }: TopNavProps) {
  const status = useProjectStatus();
  const inboxOpen = openInboxCount(status?.rex);
  const layout = status?.rex?.layout === "v2" ? "v2" : "v1";
  const active = stageForView(view, validViews);
  const stages = visibleStages(validViews);
  const scoped = !!scope && scope !== "all";
  // A static export has no server to ask what is running.
  const liveEnabled = validViews.has("live") && !isDeployedMode();
  // Keep the current stage's tab, and a tab reached by keyboard, out from
  // under the pinned Live tab at phone width.
  const tabsRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const strip = tabsRef.current;
    if (!strip) return undefined;
    const reveal = () => revealTab(strip, strip.querySelector(".topnav-tab.active"));
    reveal();
    // The bar settles after mount (project context, git chip, fonts) and
    // reflows on rotation: reveal again whenever the strip changes size.
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(reveal);
    resize?.observe(strip);
    return () => resize?.disconnect();
  }, [active]);

  return h("header", { class: "topnav" },
    h("button", {
      type: "button",
      class: `topnav-brand${view === "home" ? " topnav-brand--active" : ""}`,
      onClick: () => onNavigate("home"),
      title: "Home",
      "aria-label": "Home",
      "aria-current": view === "home" ? "page" : undefined,
    },
      scoped
        ? h(ProductLogoPng, { product: scope as string, size: 28, class: "topnav-logo" })
        : h(NdxLogoPng, { size: 26, class: "topnav-logo" }),
    ),
    h(ProjectContext, { view }),

    h("nav", {
      ref: tabsRef,
      class: "topnav-tabs",
      "aria-label": "View navigation",
      onFocusIn: (e: FocusEvent) => { if (tabsRef.current) revealTab(tabsRef.current, e.target as Element); },
    },
      stages.map((id) => {
        const product = stageProduct(id);
        const label = viewLabelFor(id, layout);
        const isActive = active === id;
        return h("button", {
          key: id,
          type: "button",
          class: `topnav-tab topnav-tab-${product}${isActive ? " active" : ""}`,
          "data-stage": id,
          onClick: () => onNavigate(id),
          "aria-current": isActive ? (view === id ? "page" : "true") : undefined,
          // Stated rather than left to the text nodes: the product hint is
          // already hidden below 960px and the label is a candidate for the
          // same treatment, at which point a tab named only by its glyph
          // would read as "▣" to a screen reader.
          "aria-label": label,
        },
          h("span", { class: "topnav-tab-glyph", "aria-hidden": "true" }, viewGlyph(id)),
          h("span", { class: "topnav-tab-label" }, label),
          h("span", { class: "topnav-tab-hint" }, product),
          id === "plan" && inboxOpen > 0
            ? h("span", { class: "topnav-tab-count", "data-count": String(inboxOpen) },
                h("span", { "aria-hidden": "true" }, inboxOpen.toLocaleString()),
                h("span", { class: "sr-only" }, inboxCountLabel(inboxOpen)))
            : null,
        );
      }),
      // Live is not a stage: it sits after a divider, outside the loop, and
      // lights on every Live route.
      liveEnabled ? h("span", { class: "topnav-divider", role: "separator", "aria-orientation": "vertical" }) : null,
      h(LiveTab, { view, active: isLiveView(view), onNavigate, navigateTo, enabled: liveEnabled }),
    ),

    h("div", { class: "topnav-guide" }, h(Guide, { view })),
    // Always shown; disabled in a static export, which has no server to run anything.
    h("div", { class: "topnav-run" }, h(RunCommandControl, { enabled: !isDeployedMode() })),
    h("button", {
      type: "button",
      class: "topnav-search",
      onClick: onOpenSearch,
      "aria-label": "Search files, zones and tasks",
    },
      h("span", { class: "topnav-search-label" }, "Search files, zones, tasks…"),
      h("kbd", { class: "topnav-kbd" }, "⌘K"),
    ),
    sidecar ? h("span", { class: "topnav-divider", role: "separator", "aria-orientation": "vertical" }) : null,
    sidecar ? h(SidecarButton, sidecar) : null,
  );
}
