/**
 * A stage page's side panels: a column of vertical tabs down the page's right
 * edge, each sliding a panel in over the page (`StageDef.sidePanels`). Plan's
 * New change, From analysis and Inbox live here, as do the parts of a page the
 * new layout has no place for yet, kept under a divider rather than removed.
 *
 * The tab column is in the page's own flow (a sticky column beside it), so it
 * stays inside the main column: clear of the stage links, which sit in the
 * padding the main column reserves, and of the Sidecar drawer, which narrows
 * it. The tabs are disclosure buttons (`aria-expanded`), not a tablist.
 *
 * The stage page owns which panel is open, so its head action ("Add to the
 * plan") can open one. The open panel is a modal dialog over a scrim: focus
 * stays inside it, and Escape, the close button or the scrim shut it and
 * return focus to what opened it.
 *
 * The panel's full-screen control ("Open ↗") opens the panel's view in a modal
 * over the current page ({@link SidePanelViewModal}) rather than navigating
 * away, when the page supplies `renderView`. Closing it — Escape, the close
 * button or a click outside — leaves the page and the panel as they were and
 * returns focus to the control. The view's own page is still one click away
 * in the modal's head, and its deep link resolves as before.
 *
 * @module viewer/views/stage-side-panels
 */

import { h, Fragment } from "preact";
import type { ComponentChild } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { PLAN_DRAG_EVENT } from "./plan-placement.js";
import type { NavigateTo, ViewId } from "../types.js";
import { ActionIcon, useEscapeKey, useProjectStatus } from "../components/index.js";
import { LiveBadge } from "./stage-badge.js";
import type { StageId, StageSidePanel } from "./stages.js";

export type RenderSidePanel = (panel: StageSidePanel) => ComponentChild;

/** Renders a view by id, as a stage page renders its sections. */
export type RenderSideView = (view: ViewId) => ComponentChild;

/**
 * The panels a project of this layout shows: a v2-only panel waits until the
 * layout is known and stays hidden on a v1 project or one with no PRD.
 */
export function sidePanelsForLayout(panels: readonly StageSidePanel[], layout: "v1" | "v2" | "none" | null): StageSidePanel[] {
  return panels.filter((p) => !p.v2Only || layout === "v2");
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface StageSidePanelsProps {
  stage: StageId;
  /** Already filtered to this viewer's views and to the server's presence. */
  panels: readonly StageSidePanel[];
  /** The open panel's id; null when every panel is closed. */
  openId: string | null;
  onToggle: (id: string | null) => void;
  renderPanel: RenderSidePanel;
  navigateTo: NavigateTo;
  /**
   * The open panel's heading, when the page words it differently from the
   * config (Plan's Inbox is "Your inbox" in Solo). Absent: `panel.title`.
   * The page supplies it, so this component reads no page's state.
   */
  titleOf?: SidePanelTitle;
  /**
   * Renders the open panel's view full-screen in a modal over the page.
   * Absent: the full-screen control goes to the view's own page instead.
   */
  renderView?: RenderSideView;
}

/** A page's heading for one of its side panels. */
export type SidePanelTitle = (panel: StageSidePanel) => string;

export interface SidePanelViewModalProps {
  title: string;
  view: ViewId;
  renderView: RenderSideView;
  /** Escape, the close button or a click outside. */
  onClose: () => void;
  /** Go to the view's own page. */
  onOpenPage: () => void;
}

/**
 * A side panel's view, full-screen in a modal dialog over the current page.
 * Focus moves to its heading and stays inside until it closes; the caller
 * restores focus to what opened it.
 */
export function SidePanelViewModal({ title, view, renderView, onClose, onOpenPage }: SidePanelViewModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEscapeKey(true, onClose);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    // Focus that lands outside — on the page or the panel behind — comes back,
    // unless it went into a dialog the view itself opened.
    const onFocusIn = (e: FocusEvent) => {
      const dialog = dialogRef.current;
      const target = e.target as Node | null;
      if (!dialog || !target || dialog.contains(target)) return;
      if (target instanceof Element && target.closest('[role="dialog"], [aria-modal="true"]') && !target.closest(".stage-side-panel")) return;
      headingRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);

  const trapTab = (e: KeyboardEvent) => {
    if (e.key !== "Tab" || !dialogRef.current) return;
    const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (focusable.length === 0) { e.preventDefault(); return; }
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === headingRef.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
  };

  const titleId = `side-view-modal-title-${view}`;
  // Rendered in place, not through BodyPortal: the views read context from
  // providers above the router (the capture draft), which a portal's separate
  // render root would cut off. The panel beside it is a fixed layer too.
  return h(Fragment, null,
    h("div", { class: "side-view-modal-scrim", onClick: onClose, "aria-hidden": "true" }),
    h("div", {
      class: "side-view-modal",
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": titleId,
      "data-view": view,
      ref: dialogRef,
      onKeyDown: trapTab,
    },
      h("div", { class: "side-view-modal-head" },
        h("h2", { class: "side-view-modal-title", id: titleId, tabIndex: -1, ref: headingRef }, title),
        h("button", {
          type: "button",
          class: "side-view-modal-page",
          onClick: onOpenPage,
          title: `Open ${title} on its own page`,
        }, "Own page ↗"),
        h("button", {
          type: "button",
          class: "stage-side-close side-view-modal-close",
          onClick: onClose,
          "aria-label": `Close ${title}`,
          title: "Close (Esc)",
        }, h(ActionIcon, { name: "close" })),
      ),
      h("div", { class: "side-view-modal-body" }, renderView(view)),
    ),
  );
}

export function StageSidePanels({ stage, panels, openId, onToggle, renderPanel, navigateTo, titleOf, renderView }: StageSidePanelsProps) {
  const status = useProjectStatus();
  const layout = status ? (status.rex?.exists === false ? "none" : status.rex?.layout ?? "v2") : null;
  const shown = sidePanelsForLayout(panels, layout);
  const found = shown.find((p) => p.id === openId) ?? null;
  const open = found && titleOf ? { ...found, title: titleOf(found) } : found;
  const panelRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** The control that opened the panel, focused again when it closes. */
  const openerRef = useRef<HTMLElement | null>(null);
  /** Set while closing, so the focus trap lets focus go back to the opener. */
  const closingRef = useRef(false);
  /**
   * An Inbox row is being dragged out of the panel onto the page: the panel
   * slides almost out of view and the scrim lifts, so the page takes the drop.
   */
  const [peek, setPeek] = useState(false);
  useEffect(() => {
    const on = (e: Event) => setPeek(!!(e as CustomEvent<{ active: boolean }>).detail?.active);
    window.addEventListener(PLAN_DRAG_EVENT, on);
    return () => window.removeEventListener(PLAN_DRAG_EVENT, on);
  }, []);

  /** The open panel's view, full-screen in a modal over the page. */
  const [modalOpen, setModalOpen] = useState(false);
  const fullScreenRef = useRef<HTMLButtonElement>(null);
  // Closing or switching the panel takes its modal with it.
  useEffect(() => { setModalOpen(false); }, [open?.id]);
  /** Set by closing the modal: focus returns to its control once the modal (and its focus guard) is gone. */
  const restoreFocusRef = useRef(false);
  const closeModal = useCallback(() => {
    restoreFocusRef.current = true;
    setModalOpen(false);
  }, []);
  useEffect(() => {
    if (modalOpen || !restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    fullScreenRef.current?.focus({ preventScroll: true });
  }, [modalOpen]);

  const close = () => {
    closingRef.current = true;
    setModalOpen(false);
    onToggle(null);
    openerRef.current?.focus({ preventScroll: true });
    openerRef.current = null;
  };
  const goToPage = (view: ViewId) => {
    closingRef.current = true;
    setModalOpen(false);
    onToggle(null);
    openerRef.current = null;
    navigateTo(view);
  };
  // While the modal is open, Escape closes the modal alone.
  useEscapeKey(open !== null && !modalOpen, close);

  // Move focus into the panel as it opens, or switches to another panel.
  useEffect(() => {
    if (!open) return;
    if (!openerRef.current && document.activeElement instanceof HTMLElement) openerRef.current = document.activeElement;
    headingRef.current?.focus({ preventScroll: true });
  }, [open?.id]);

  // While open, focus stays in the panel: focus that lands elsewhere is
  // brought back, unless it went into another dialog (one the panel opened).
  useEffect(() => {
    if (!open) return undefined;
    closingRef.current = false;
    const onFocusIn = (e: FocusEvent) => {
      if (closingRef.current) return;
      const target = e.target as Node | null;
      const panel = panelRef.current;
      if (!panel || !target || panel.contains(target)) return;
      if (target instanceof Element && target.closest('[role="dialog"], [aria-modal="true"]')) return;
      headingRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [open?.id]);

  /** Tab from the last control wraps to the first, and Shift+Tab the other way. */
  const trapTab = (e: KeyboardEvent) => {
    if (e.key !== "Tab" || !panelRef.current) return;
    const focusable = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === headingRef.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
  };

  if (shown.length === 0) return null;
  const panelId = `stage-side-panel-${stage}`;
  const tab = (p: StageSidePanel) => {
    const expanded = p.id === open?.id;
    return h("button", {
      key: p.id,
      type: "button",
      class: expanded ? "stage-side-tab stage-side-tab--active" : "stage-side-tab",
      "data-panel": p.id,
      "aria-expanded": String(expanded),
      "aria-controls": expanded ? panelId : undefined,
      onClick: (e: Event) => {
        if (expanded) { close(); return; }
        openerRef.current = e.currentTarget as HTMLElement;
        onToggle(p.id);
      },
    },
      h("span", { class: "stage-side-tab-label" }, p.label),
      p.badge ? h(LiveBadge, { badge: p.badge }) : null,
    );
  };
  const named = shown.filter((p) => !p.transitional);
  const transitional = shown.filter((p) => p.transitional);

  return h(Fragment, null,
    h("div", { class: "stage-side-tabs", role: "group", "aria-label": "Side panels", "data-stage": stage },
      named.map(tab),
      named.length > 0 && transitional.length > 0 ? h("span", { class: "stage-side-divider", "aria-hidden": "true" }) : null,
      transitional.map(tab),
    ),
    open && !peek ? h("div", { class: "stage-side-scrim", onClick: close, "aria-hidden": "true" }) : null,
    open
      ? h("aside", {
          class: peek ? "stage-side-panel stage-side-panel--peek" : "stage-side-panel",
          id: panelId,
          role: "dialog",
          "aria-modal": "true",
          "aria-labelledby": `${panelId}-title`,
          "data-panel": open.id,
          ref: panelRef,
          onKeyDown: trapTab,
        },
          h("div", { class: "stage-side-head" },
            h("div", { class: "stage-side-titles" },
              h("h2", { class: "stage-side-title", id: `${panelId}-title`, tabIndex: -1, ref: headingRef }, open.title),
              h("p", { class: "stage-side-blurb" }, open.blurb),
            ),
            renderView
              ? h("button", {
                  type: "button",
                  class: "stage-side-open",
                  ref: fullScreenRef,
                  onClick: () => setModalOpen(true),
                  "aria-haspopup": "dialog",
                  "aria-label": `Open ${open.title} full-screen`,
                  title: `Open ${open.title} full-screen`,
                }, "Open ↗")
              : h("button", {
                  type: "button",
                  class: "stage-side-open",
                  onClick: () => goToPage(open.view),
                  "aria-label": `Open ${open.title} on its own page`,
                  title: `Open ${open.title} on its own page`,
                }, "Open ↗"),
            h("button", {
              type: "button",
              class: "stage-side-close",
              onClick: close,
              "aria-label": `Close ${open.title}`,
              title: "Close (Esc)",
            }, h(ActionIcon, { name: "close" })),
          ),
          // Keyed by panel, so switching panels mounts the next one afresh.
          h("div", { class: "stage-side-body", key: open.id }, renderPanel(open)),
        )
      : null,
    open && modalOpen && renderView
      ? h(SidePanelViewModal, {
          key: `modal:${open.id}`,
          title: open.title,
          view: open.view,
          renderView,
          onClose: closeModal,
          onOpenPage: () => goToPage(open.view),
        })
      : null,
  );
}
