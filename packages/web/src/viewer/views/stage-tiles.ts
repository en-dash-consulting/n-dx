/**
 * The dashboard tile grid a stage page renders when its `StageDef` lists
 * `tiles` (stages.ts).
 *
 * The grid has twelve columns and rows of one fixed height; each tile spans
 * `cols` × `rows` of it, and dense packing fills the column beside a tall
 * tile, so the page is a set of aligned blocks rather than a stack of cards
 * of whatever height their content happened to be.
 *
 * A tile has two modes. Closed, it shows its summary — `renderSummary(tile)`,
 * else its panel, else its view cut to the tile. Open (its header is the one
 * control), it is a modal over the page: inset from the edges on a dimmed
 * backdrop, holding the whole view with the tile's tabs, headed by a back
 * trail "← Stage / Tile". The backdrop, the trail's stage, Esc and the close
 * button all close it and return focus to the tile. It stops short of the
 * detail panel when one is open, so the two sit side by side. A panel may open
 * its tile at a focus (`TileFocus`: an area of Plan's product map); the trail
 * then reads "← Stage / Tile / Focus", and the tile step drops the focus.
 * A working tile (`opensPage`, Plan's Inbox) is neither: its body takes
 * clicks, and its header goes to its view's own page.
 * A chromeless tile (the codebase map) is its panel alone: the panel
 * brings its own header, controls and full-screen. A panel can open its own
 * tile through `TileGridApi.openTile` (Plan capture's More); focus returns to
 * whatever had it when the modal opened.
 *
 * Views render through `renderView` and panels through `renderPanel`, both
 * passed in by the registry — nothing is re-implemented here, and this module
 * stays out of a cycle with view-registry.ts.
 */

import { h, Fragment } from "preact";
import type { ComponentChild } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { NavigateTo, ViewId } from "../types.js";
import { viewLabel, viewLabelFor, viewBlurbFor, viewGlyph, type StageId, type StageTile, type StagePanelId, type StageTab } from "./stages.js";
import { ActionIcon, useEscapeKey } from "../components/index.js";
import { useCliName, useStatusLayout, resolveCliLabel } from "../hooks/index.js";
import { LiveBadge } from "./stage-badge.js";

/**
 * A thing inside a tile the modal opens at (an area of Plan's product map),
 * named as the trail's last step.
 */
export interface TileFocus {
  id: string;
  label: string;
}

/** What a panel can ask of the grid. */
export interface TileGridApi {
  /** Open (or switch the modal to) a tile by key, optionally at a focus inside it. */
  openTile: (key: string, focus?: TileFocus) => void;
  /** The focus the open tile was opened at; null for the tile as a whole. */
  focus: TileFocus | null;
}

/** A stage panel; `opened` is true in the opened tile, false in the tile itself. */
export type RenderPanel = (panel: StagePanelId, opened: boolean, grid: TileGridApi) => ComponentChild;
/** A tile's summary, or null to show its panel or its view cut to the tile. */
export type RenderSummary = (tile: StageTile) => ComponentChild | null;

/** Whether the tile's title differs between a v1 and a v2 project (it names its view, whose label does). */
export function titleVariesByLayout(tile: StageTile): boolean {
  return !tile.title && viewLabelFor(tile.view, "v1") !== viewLabelFor(tile.view, "v2");
}

/** Key of a tile: its panel, else its view. */
export function tileKey(tile: StageTile): string {
  return tile.panel ?? tile.view;
}

export function tileTitle(tile: StageTile, layout: "v1" | "v2"): string {
  return tile.title ?? viewLabelFor(tile.view, layout);
}

// ── Full content ───────────────────────────────────────────────

interface TileContentProps {
  grid: TileGridApi;
  tile: StageTile;
  /** In the opened tile (the modal), as opposed to the tile's own preview. */
  opened: boolean;
  tabs: readonly StageTab[];
  renderView: (view: ViewId) => ComponentChild;
  renderPanel: RenderPanel;
  idBase: string;
}

/** Move the active tab with the arrow keys — the roving-tabindex tablist pattern. */
function tabListKeyDown(e: KeyboardEvent, tabs: readonly StageTab[], activeIndex: number, activate: (view: ViewId) => void): void {
  let next: number | null = null;
  if (e.key === "ArrowRight") next = (activeIndex + 1) % tabs.length;
  else if (e.key === "ArrowLeft") next = (activeIndex - 1 + tabs.length) % tabs.length;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = tabs.length - 1;
  if (next === null || next === activeIndex) return;
  e.preventDefault();
  const view = tabs[next]!.view;
  activate(view);
  const list = (e.currentTarget as HTMLElement).closest(".stage-tile-tablist");
  list?.querySelector<HTMLButtonElement>(`[data-tab="${view}"]`)?.focus();
}

/** The tab key of a tile's own panel, ahead of its views (`StageTile.panelTab`). */
const PANEL_TAB = "@panel" as ViewId;

/** A tile's whole content: its panel, or its view with the tile's tabs. */
function TileContent({ grid, tile, opened, tabs: viewTabs, renderView, renderPanel, idBase }: TileContentProps) {
  const layout = useStatusLayout();
  const panelFirst = opened && !!tile.panel && !!tile.panelTab;
  const [active, setActive] = useState<ViewId>(panelFirst ? PANEL_TAB : tile.view);
  // An opened panel tile that lists tabs (Open changes: List, Tree) shows them.
  if (tile.panel && !(opened && (tile.tabs?.length || tile.panelTab))) return h("div", { class: "stage-tile-content" }, renderPanel(tile.panel, opened, grid));
  // Opened with `panelTab`, the panel is the first tab and the views follow.
  const tabs: readonly StageTab[] = panelFirst ? [{ view: PANEL_TAB, label: tile.panelTab }, ...viewTabs] : viewTabs;
  const shown = tabs.some((t) => t.view === active) ? active : tabs[0]?.view ?? tile.view;
  return h("div", { class: "stage-tile-content" },
    tabs.length > 1
      ? h("div", { class: "stage-section-tablist stage-tile-tablist", role: "tablist", "aria-label": `${tileTitle(tile, layout)} views` },
          tabs.map((t, i) => {
            const selected = t.view === shown;
            return h("button", {
              key: t.view,
              type: "button",
              role: "tab",
              id: `${idBase}-tab-${t.view}`,
              "data-tab": t.view,
              class: `stage-section-tab${selected ? " active" : ""}`,
              "aria-selected": String(selected),
              "aria-controls": `${idBase}-panel`,
              tabIndex: selected ? 0 : -1,
              onClick: () => setActive(t.view),
              onKeyDown: (e: KeyboardEvent) => tabListKeyDown(e, tabs, i, setActive),
            }, t.label ?? viewLabelFor(t.view, layout));
          }),
        )
      : null,
    h("div", tabs.length > 1 ? { id: `${idBase}-panel`, role: "tabpanel", "aria-labelledby": `${idBase}-tab-${shown}` } : {},
      shown === PANEL_TAB && tile.panel ? renderPanel(tile.panel, true, grid) : renderView(shown),
    ),
  );
}

// ── Full-screen layer ──────────────────────────────────────────

interface FullScreenProps extends TileContentProps {
  stage: StageId;
  onClose: () => void;
  besideDetail: boolean;
  navigateTo?: NavigateTo;
}

function FullScreenTile({ stage, tile, onClose, besideDetail, navigateTo, ...content }: FullScreenProps) {
  const focus = content.grid.focus;
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus(); }, [onClose]);
  // A dialog opened inside the tile takes Escape first.
  useEscapeKey(true, onClose);

  const layout = useStatusLayout();
  const title = tileTitle(tile, layout);
  const stageName = viewLabel(stage);
  return h("div", {
    class: `stage-tile-fullscreen${besideDetail ? " stage-tile-fullscreen--beside-detail" : ""}`,
    // A click on the backdrop itself, not one that bubbled up from the modal.
    onClick: (e: MouseEvent) => { if (e.target === e.currentTarget) onClose(); },
  },
    h("div", { class: "stage-tile-modal", role: "dialog", "aria-modal": "true", "aria-label": focus?.label ?? title },
      h("div", { class: "stage-tile-fullscreen-head" },
        h("nav", { class: "stage-tile-trail", "aria-label": "Back" },
          h("button", {
            type: "button",
            class: "stage-tile-trail-back",
            onClick: onClose,
            title: `Back to ${stageName}`,
          }, h("span", { "aria-hidden": "true" }, "← "), stageName),
          h("span", { class: "stage-tile-trail-sep", "aria-hidden": "true" }, "/"),
          h("span", { class: "stage-tile-glyph", "aria-hidden": "true" }, viewGlyph(tile.view)),
          focus
            // Opened at a focus: the tile is a step back, the focus is the page.
            ? h(Fragment, null,
                h("button", {
                  type: "button",
                  class: "stage-tile-trail-back stage-tile-trail-tile",
                  onClick: () => content.grid.openTile(tileKey(tile)),
                  title: `Back to ${title}`,
                }, title),
                h("span", { class: "stage-tile-trail-sep", "aria-hidden": "true" }, "/"),
                h("h2", { class: "stage-tile-fullscreen-title", "aria-current": "page" }, focus.label),
              )
            : h("h2", { class: "stage-tile-fullscreen-title", "aria-current": "page" }, title),
        ),
        navigateTo
          ? h("button", {
              type: "button",
              class: "stage-tile-btn stage-tile-open-page",
              onClick: () => navigateTo(tile.view),
              title: `Open ${title} on its own page`,
            }, "Open ↗")
          : null,
        h("button", {
          ref: closeRef,
          type: "button",
          class: "stage-tile-btn stage-tile-icon-btn",
          onClick: onClose,
          "aria-label": `Close ${title}`,
          title: "Close (Esc)",
        }, h(ActionIcon, { name: "close" })),
      ),
      h("div", { class: "stage-tile-fullscreen-body" }, h(TileContent, { tile, ...content })),
    ),
  );
}

// ── Tile ───────────────────────────────────────────────────────

/**
 * The fine grid's track (`--tile-unit`) and the gap each tile keeps below
 * itself (`--tile-gap`), in px, at medium density. The density toggle scales
 * both (tokens.css); {@link useFitTracks} reads the live values and falls back
 * to these where none can be measured.
 */
export const TILE_UNIT_PX = 4;
export const TILE_GAP_PX = 20;
/** Tracks one configured row takes: 232px of tile plus the gap. */
export const TRACKS_PER_ROW = 63;

/**
 * Tracks a tile needs to show `contentPx` of body content under `chromePx` of
 * header and border, or null when that reaches `maxTracks` (the configured
 * size), which then stands and clips with its fade. `unitPx` and `gapPx` are
 * the grid's track and gap at the current density.
 */
export function fitTracks(
  chromePx: number,
  contentPx: number,
  maxTracks: number,
  unitPx: number = TILE_UNIT_PX,
  gapPx: number = TILE_GAP_PX,
): number | null {
  if (contentPx <= 0) return null;
  const tracks = Math.ceil((chromePx + contentPx + gapPx) / unitPx);
  return tracks >= maxTracks ? null : tracks;
}

/**
 * The tracks a tile should span to fit its content, or null to keep its
 * configured size. Measured from the body's children (blocks keep their own
 * height whatever the body's), and remeasured when they resize or change.
 */
export function useFitTracks(
  tileRef: { current: HTMLElement | null },
  bodyRef: { current: HTMLElement | null },
  maxTracks: number,
): number | null {
  const [tracks, setTracks] = useState<number | null>(null);
  useEffect(() => {
    const tile = tileRef.current;
    const body = bodyRef.current;
    if (!tile || !body) return undefined;
    let frame = 0;
    const measure = () => {
      const bodyBox = body.getBoundingClientRect();
      if (bodyBox.height === 0) return;
      const style = getComputedStyle(body);
      let bottom = bodyBox.top + parseFloat(style.paddingTop);
      for (const child of Array.from(body.children)) {
        const box = child.getBoundingClientRect();
        if (box.height === 0) continue;
        bottom = Math.max(bottom, box.bottom + (parseFloat(getComputedStyle(child).marginBottom) || 0));
      }
      const content = bottom - bodyBox.top + parseFloat(style.paddingBottom);
      const chrome = tile.getBoundingClientRect().height - bodyBox.height;
      // The density toggle scales the track and the gap; measure them.
      const unit = parseFloat(tile.parentElement ? getComputedStyle(tile.parentElement).gridAutoRows : "");
      const gap = parseFloat(getComputedStyle(tile).marginBottom);
      setTracks(fitTracks(chrome, content, maxTracks, unit > 0 ? unit : TILE_UNIT_PX, gap > 0 ? gap : TILE_GAP_PX));
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    schedule();
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    const watchChildren = () => {
      resize?.disconnect();
      resize?.observe(body);
      for (const child of Array.from(body.children)) resize?.observe(child);
    };
    watchChildren();
    const mutation = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => { watchChildren(); schedule(); });
    mutation?.observe(body, { childList: true, subtree: true, characterData: true });
    return () => { cancelAnimationFrame(frame); resize?.disconnect(); mutation?.disconnect(); };
  }, [tileRef, bodyRef, maxTracks]);
  return tracks;
}

/**
 * Whether an element's content is taller than the element. Rechecked when the
 * element resizes and when its content changes (a view that loads after
 * mounting grows without resizing its tile).
 */
export function useOverflowing(ref: { current: HTMLElement | null }): boolean {
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let frame = 0;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setOverflowing(el.scrollHeight > el.clientHeight + 4));
    };
    check();
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    resize?.observe(el);
    const mutation = typeof MutationObserver === "undefined" ? null : new MutationObserver(check);
    mutation?.observe(el, { childList: true, subtree: true });
    return () => { cancelAnimationFrame(frame); resize?.disconnect(); mutation?.disconnect(); };
  }, [ref]);
  return overflowing;
}

/**
 * A tile whose content cannot be drawn yet (Plan's v2 tiles before project
 * status names the layout): it holds the tile's slot, title and size, so the
 * grid has its final order from the first paint, and draws nothing that
 * reads. A band holds its slot empty, as its panel does while it loads.
 */
function PendingTile({ tile, stage }: { tile: StageTile; stage: StageId }) {
  const key = tileKey(tile);
  // A title that depends on the layout (Describe a change / Add Items) is not
  // known yet: the head says "Loading..." rather than guess the v1 one.
  const title = tile.title ?? (titleVariesByLayout(tile) ? "Loading..." : viewLabelFor(tile.view, "v2"));
  if (tile.band) return h("section", { class: "stage-band", "data-tile": key, "data-pending": "true", "aria-label": title });
  const idBase = `stage-tile-${stage}-${key}`;
  return h("section", {
    class: `stage-tile stage-tile--pending stage-tile--c${tile.cols ?? 4} stage-tile--r${tile.rows ?? 1}`,
    "data-tile": key,
    "data-pending": "true",
    "aria-labelledby": `${idBase}-title`,
    "aria-busy": "true",
  },
    h("div", { class: "stage-tile-head" },
      h("span", { class: "stage-tile-glyph", "aria-hidden": "true" }, viewGlyph(tile.view)),
      h("span", { class: "stage-tile-title", id: `${idBase}-title` }, title),
    ),
    h("div", { class: "stage-tile-body" }, h("p", { class: "stage-tile-empty", role: "status" }, "Loading...")),
  );
}

interface TileProps {
  grid: TileGridApi;
  stage: StageId;
  tile: StageTile;
  onOpen: (opener: HTMLElement) => void;
  renderView: (view: ViewId) => ComponentChild;
  renderPanel: RenderPanel;
  renderSummary: RenderSummary;
}

function Tile({ grid, stage, tile, onOpen, renderView, renderPanel, renderSummary }: TileProps) {
  const key = tileKey(tile);
  const idBase = `stage-tile-${stage}-${key}`;
  const layout = useStatusLayout();
  const title = tileTitle(tile, layout);
  const span = `stage-tile--c${tile.cols ?? 4} stage-tile--r${tile.rows ?? 1}`;
  // Called before the chromeless return so the hook order never depends on the tile.
  const cliName = useCliName();
  const tileRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const overflowing = useOverflowing(bodyRef);
  // A growing tile has no ceiling: it always spans what its content needs.
  const fit = useFitTracks(tileRef, bodyRef, tile.grow ? Number.POSITIVE_INFINITY : TRACKS_PER_ROW * (tile.rows ?? 1));

  if (tile.band && tile.panel) {
    return h("section", { class: "stage-band", "data-tile": key, "aria-label": title },
      renderPanel(tile.panel, false, grid),
    );
  }

  if (tile.chromeless && tile.panel) {
    return h("section", { class: `stage-tile stage-tile--chromeless ${span}`, "data-tile": key, "aria-label": title },
      renderPanel(tile.panel, false, grid),
    );
  }

  const summary = renderSummary(tile);
  return h("section", {
    class: `stage-tile ${span}${fit !== null ? " stage-tile--fit" : ""}`,
    "data-tile": key,
    "aria-labelledby": `${idBase}-title`,
    ref: tileRef,
    // Shorter than its configured size: span only the tracks its content needs.
    style: fit !== null ? { gridRow: `span ${fit}` } : undefined,
  },
    h("button", {
      type: "button",
      class: "stage-tile-head",
      onClick: (e: Event) => onOpen(e.currentTarget as HTMLElement),
      // A working tile goes to its view's page; any other opens full-screen.
      "aria-haspopup": tile.opensPage ? undefined : "dialog",
      "aria-label": tile.opensPage ? `Open ${title} on its own page` : `Open ${title}`,
      // aria-label replaces the button's content, so the count is named here.
      "aria-describedby": tile.badge ? `${idBase}-badge` : undefined,
    },
      h("span", { class: "stage-tile-glyph", "aria-hidden": "true" }, viewGlyph(tile.view)),
      h("span", { class: "stage-tile-title", id: `${idBase}-title` }, title),
      tile.badge ? h(LiveBadge, { badge: tile.badge, id: `${idBase}-badge` }) : null,
      tile.panel ? null : h("span", { class: "stage-tile-blurb" }, resolveCliLabel(viewBlurbFor(tile.view, layout), cliName)),
      h("span", { class: "stage-tile-open", "aria-hidden": "true" }, h(ActionIcon, { name: "expand" })),
    ),
    // A view's preview takes no clicks until opened; a working tile's body does.
    h("div", { class: `stage-tile-body${summary === null && !tile.panel && !tile.opensPage ? " stage-tile-body--view" : ""}`, ref: bodyRef },
      summary !== null
        ? summary
        // A preview: the tile's own view only; its tabs are for full-screen.
        : h(TileContent, { grid, tile, opened: false, tabs: [], renderView, renderPanel, idBase }),
    ),
    // More than the tile shows: say so over the fade, and open the whole view from there.
    overflowing
      ? h("button", {
          type: "button",
          class: "stage-tile-more",
          onClick: (e: Event) => onOpen(e.currentTarget as HTMLElement),
          "aria-label": `Open ${title} to see everything`,
        }, "Open to see all ", h(ActionIcon, { name: "expand" }))
      : null,
  );
}

// ── Grid ───────────────────────────────────────────────────────

export interface TileGridProps {
  stage: StageId;
  tiles: readonly StageTile[];
  /** Tabs each tile may show, already filtered to the views this build can render. */
  tabsOf: (tile: StageTile) => readonly StageTab[];
  renderView: (view: ViewId) => ComponentChild;
  renderPanel: RenderPanel;
  renderSummary: RenderSummary;
  /** The detail panel is open beside the page; full-screen leaves room for it. */
  besideDetail?: boolean;
  /** Gives each full-screen tile an Open ↗ to its own page. */
  navigateTo?: NavigateTo;
  /** Keys of tiles drawn as placeholders in their slots (`PendingTile`) until their content can load. */
  pending?: ReadonlySet<string>;
}

export function TileGrid({ stage, tiles, tabsOf, renderView, renderPanel, renderSummary, besideDetail = false, navigateTo, pending }: TileGridProps) {
  const [fullScreen, setFullScreen] = useState<{ key: string; focus: TileFocus | null } | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const closeFullScreen = useCallback(() => {
    setFullScreen(null);
    // Return focus to what opened it, leaving the page where it was scrolled.
    openerRef.current?.focus({ preventScroll: true });
  }, []);

  const full = fullScreen ? tiles.find((t) => tileKey(t) === fullScreen.key) : undefined;
  const grid: TileGridApi = {
    openTile: (key, focus) => {
      if (!tiles.some((t) => tileKey(t) === key)) return;
      // Switching tiles from inside the modal keeps the original opener, so
      // closing still returns focus to where the reader started. Opened from a
      // panel (an area block), the opener is the control that was pressed.
      if (!fullScreen) openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setFullScreen({ key, focus: focus ?? null });
    },
    focus: fullScreen?.focus ?? null,
  };

  // Bands sit above the grid: its rows are one fixed height, a strip is not.
  const tileOf = (tile: StageTile) => {
    const key = tileKey(tile);
    // A different component under the same key: the real tile mounts fresh (and measures its fit) in the placeholder's slot.
    if (pending?.has(key)) return h(PendingTile, { key, tile, stage });
    return h(Tile, {
      key,
      grid,
      stage,
      tile,
      onOpen: tile.opensPage && navigateTo
        ? () => navigateTo(tile.view)
        : (opener: HTMLElement) => { openerRef.current = opener; setFullScreen({ key, focus: null }); },
      renderView,
      renderPanel,
      renderSummary,
    });
  };
  const bands = tiles.filter((t) => t.band);

  return h(Fragment, null,
    bands.length > 0 ? h("div", { class: "stage-bands" }, bands.map(tileOf)) : null,
    h("div", { class: "stage-tiles", "data-stage": stage },
    tiles.filter((t) => !t.band).map(tileOf),
    full
      ? h(FullScreenTile, {
          // Keyed by tile and focus, so switching either remounts the content (tabs reset).
          key: `${tileKey(full)}:${fullScreen?.focus?.id ?? ""}`,
          grid,
          stage,
          tile: full,
          opened: true,
          tabs: tabsOf(full),
          renderView,
          renderPanel,
          idBase: `stage-tile-${stage}-${tileKey(full)}-full`,
          onClose: closeFullScreen,
          besideDetail,
          navigateTo,
        })
      : null,
    ),
  );
}
