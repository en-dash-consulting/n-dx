/**
 * The landing page and the stage pages.
 *
 * A stage page is a stack of collapsible sections, one per product view the
 * stage lists in stages.ts. Each section renders the real view — nothing is
 * re-implemented here — and mounts it only while open, so a page of eleven
 * sections does not start eleven fetches. "Open" goes to the view's own page.
 *
 * The view renderer is passed in by the registry rather than imported, which
 * keeps this module out of a cycle with view-registry.ts.
 */

import { h } from "preact";
import type { ComponentChild } from "preact";
import { useRef, useState } from "preact/hooks";
import type { ViewId, NavigateTo } from "../types.js";
import {
  STAGES,
  visibleStages,
  tileForScope,
  tilesForLayout,
  stageProduct,
  viewLabel,
  viewBlurb,
  viewLabelFor,
  viewBlurbFor,
  viewGlyph,
  type StageId,
  type StageMode,
  type StageModeId,
  type StageSection,
  type StageTab,
  type StageTile,
  type StageDef,
} from "./stages.js";
import { ProductLogoPng, useProjectStatus, type ProjectStatus } from "../components/index.js";
import { useFeatureToggle, useCliName, useStatusLayout, resolveCliLabel } from "../hooks/index.js";
import { isDeployedMode, servedDefault } from "../deployed-mode.js";
import { BADGES, CountPill } from "./stage-badge.js";
import { TileGrid, tileKey, titleVariesByLayout, type TileGridProps, type RenderPanel, type RenderSummary } from "./stage-tiles.js";
import { StageSidePanels, type RenderSidePanel, type SidePanelTitle } from "./stage-side-panels.js";

export type RenderView = (view: ViewId) => ComponentChild;

// ── Section ────────────────────────────────────────────────────

const OPEN_KEY = "ndx.stage-sections";

function readOpenState(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(OPEN_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function writeOpenState(key: string, open: boolean): void {
  try {
    const all = readOpenState();
    all[key] = open;
    localStorage.setItem(OPEN_KEY, JSON.stringify(all));
  } catch { /* storage unavailable — state lasts for this page */ }
}

interface SectionProps {
  stage: StageId;
  section: StageSection;
  navigateTo: NavigateTo;
  renderView: RenderView;
}

/**
 * A section with a header count. Its own component so only badged sections
 * subscribe to project status; `useProjectStatus` refetches on
 * `rex:prd-changed`, so the count follows a placement without a reload.
 */
export function BadgedSection(props: SectionProps) {
  const status = useProjectStatus();
  const def = props.section.badge ? BADGES[props.section.badge] : null;
  return h(Section, { ...props, count: def ? def.count(status) : null });
}

/** The stage's lead section: the view itself, in the page, no dropdown. */
function PlainSection({ section, renderView }: Pick<SectionProps, "section" | "renderView">) {
  return h("section", { class: "stage-section stage-section--plain", "data-view": section.view, "aria-label": viewLabelFor(section.view, useStatusLayout()) },
    renderView(section.view),
  );
}

function Section({ stage, section, navigateTo, renderView, count = null }: SectionProps & { count?: number | null }) {
  const key = `${stage}:${section.view}`;
  // The user's stored choice, if any; otherwise the section's default, which
  // for `openWhenNonEmpty` follows the count as it arrives and changes.
  const [chosen, setChosen] = useState<boolean | undefined>(() => readOpenState()[key]);
  const open = chosen ?? (section.openWhenNonEmpty && count !== null ? count > 0 : !!section.open);
  // Scroll sections: bounded by default, full length on Expand. Stored beside
  // the open state under "<stage>:<view>:full".
  const fullKey = `${key}:full`;
  const [full, setFull] = useState<boolean>(() => readOpenState()[fullKey] ?? false);

  const bodyId = `stage-section-${stage}-${section.view}`;
  // Named by its view: the same string the breadcrumb shows once the "Open"
  // link has been followed.
  const layout = useStatusLayout();
  const title = viewLabelFor(section.view, layout);
  const blurb = resolveCliLabel(viewBlurbFor(section.view, layout), useCliName());

  const toggle = () => {
    const next = !open;
    setChosen(next);
    writeOpenState(key, next);
  };
  const toggleFull = () => {
    const next = !full;
    setFull(next);
    writeOpenState(fullKey, next);
  };

  const bodyClass = [
    "stage-section-body",
    section.fill ? "stage-section-body--fill" : "",
    section.scroll && !full ? "stage-section-body--scroll" : "",
  ].filter(Boolean).join(" ");

  return h("section", { class: `stage-section${open ? " stage-section--open" : ""}`, "data-view": section.view },
    h("div", { class: "stage-section-head" },
      h("button", {
        type: "button",
        class: "stage-section-toggle",
        onClick: toggle,
        "aria-expanded": String(open),
        "aria-controls": bodyId,
      },
        h("span", { class: "stage-section-caret", "aria-hidden": "true" }, open ? "▾" : "▸"),
        h("span", { class: "stage-section-title" }, title),
        section.badge ? h(CountPill, { badge: section.badge, count }) : null,
        h("span", { class: "stage-section-blurb" }, blurb),
      ),
      section.scroll && open
        ? h("button", {
            type: "button",
            class: "stage-section-expand",
            onClick: toggleFull,
            "aria-expanded": String(full),
            "aria-controls": bodyId,
            title: full ? "Show as a scrollable list" : "Show at full length",
            "aria-label": `${full ? "Collapse" : "Expand"} ${title}`,
          }, full ? "Collapse ▴" : "Expand ▾")
        : null,
      h("button", {
        type: "button",
        class: "stage-section-open",
        onClick: () => navigateTo(section.view),
        title: `Open ${title} on its own page`,
        // Every section has an "Open ↗"; without this they are one repeated
        // name in a screen reader's list of controls.
        "aria-label": `Open ${title} on its own page`,
      }, "Open ↗"),
    ),
    open
      ? h("div", {
          class: bodyClass,
          id: bodyId,
          // A bounded scroll region must be reachable by keyboard.
          tabIndex: section.scroll && !full ? 0 : undefined,
        },
          renderView(section.view),
        )
      : null,
  );
}

// ── Stage page ─────────────────────────────────────────────────

export interface StagePageProps {
  stage: StageId;
  /**
   * The route that opened the page: the stage itself, or a mode's route
   * (`tune` opens Work on Tune). Defaults to the stage.
   */
  view?: ViewId;
  validViews: ReadonlySet<ViewId>;
  navigateTo: NavigateTo;
  renderView: RenderView;
  /** Panels a tiled stage lists (`StageTile.panel`). */
  renderPanel?: RenderPanel;
  /** A tile's collapsed summary; null shows the view itself, clipped. */
  renderSummary?: RenderSummary;
  /** The detail panel is open beside the page; a full-screen tile leaves room for it. */
  detailOpen?: boolean;
  /** A line under the stage's title (Analysis: which analysis this is). */
  headStatus?: ComponentChild;
  /** Controls at the right of the stage's head (Analysis: the analyze control). */
  headActions?: ComponentChild;
  /** The stage's side panels (`StageDef.sidePanels`); none are drawn without it. */
  renderSidePanel?: RenderSidePanel;
  /** A side panel's heading when the page words it its own way; absent, the config's title. */
  sidePanelTitle?: SidePanelTitle;
}

const NO_PANEL: RenderPanel = () => null;
const NO_SUMMARY: RenderSummary = () => null;

// ── Modes ──────────────────────────────────────────────────────

const MODE_KEY = "ndx.stage-mode";

function readMode(stage: StageId): StageModeId | null {
  try {
    const raw = localStorage.getItem(MODE_KEY);
    return raw ? ((JSON.parse(raw) as Record<string, StageModeId>)[stage] ?? null) : null;
  } catch {
    return null;
  }
}

function writeMode(stage: StageId, mode: StageModeId): void {
  try {
    const raw = localStorage.getItem(MODE_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, StageModeId>) : {};
    all[stage] = mode;
    localStorage.setItem(MODE_KEY, JSON.stringify(all));
  } catch { /* storage unavailable — the choice lasts for this page */ }
}

/**
 * The toggle between a stage's modes: one button per mode, its label and the
 * question it answers. A routed mode navigates to its view, so the address bar
 * and the breadcrumb follow; an unrouted one is remembered per stage.
 */
function ModeToggle({ stage, modes, active, onPick }: {
  stage: StageId;
  modes: readonly StageMode[];
  active: StageModeId;
  onPick: (mode: StageMode) => void;
}) {
  return h("div", { class: "stage-modes", role: "tablist", "aria-label": `${viewLabel(stage)} sections` },
    modes.map((mode) => {
      const selected = mode.id === active;
      return h("button", {
        key: mode.id,
        type: "button",
        role: "tab",
        id: `stage-mode-${stage}-${mode.id}`,
        class: selected ? "stage-mode stage-mode--active" : "stage-mode",
        "data-mode": mode.id,
        "aria-selected": String(selected),
        "aria-controls": `stage-mode-panel-${stage}`,
        tabIndex: selected ? 0 : -1,
        onClick: () => onPick(mode),
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          e.preventDefault();
          const i = modes.findIndex((m) => m.id === active);
          const next = modes[(i + (e.key === "ArrowRight" ? 1 : modes.length - 1)) % modes.length]!;
          onPick(next);
          (e.currentTarget as HTMLElement).parentElement
            ?.querySelector<HTMLElement>(`[data-mode="${next.id}"]`)?.focus();
        },
      },
        h("span", { class: "stage-mode-label" }, mode.label),
        h("span", { class: "stage-mode-focus" }, mode.focus),
      );
    }),
  );
}

export function StagePage({ stage, view, validViews, navigateTo, renderView, renderPanel = NO_PANEL, renderSummary = NO_SUMMARY, detailOpen = false, headStatus = null, headActions = null, renderSidePanel, sidePanelTitle }: StagePageProps) {
  const def = STAGES[stage];
  const product = stageProduct(stage);
  const cliName = useCliName();
  const gates: Record<string, boolean> = {
    "sourcevision.ask": useFeatureToggle("sourcevision.ask", servedDefault()),
  };
  const deployed = isDeployedMode();

  const sections = def.sections.filter((s) =>
    validViews.has(s.view)
    && (!s.featureGate || gates[s.featureGate])
    && !(s.requiresServer && deployed),
  );
  function tilesShown(source: Pick<StageDef, "tiles" | "v1Tiles">, layout: "v1" | "v2"): StageTile[] {
    return tilesForLayout(source, layout).flatMap((t) => tileForScope(stage, t, validViews) ?? []).filter((t) =>
      (!t.featureGate || gates[t.featureGate])
      && !(t.requiresServer && deployed)
      && !(t.hiddenWhenDeployed && deployed),
    );
  }

  // The stage's modes, each kept only while it has a tile this viewer can show.
  const shownModes = (def.modes ?? []).filter((m) => tilesShown(m, "v2").length > 0 || tilesShown(m, "v1").length > 0);
  const routedModes = shownModes.some((m) => m.view !== undefined);
  const [stored, setStored] = useState<StageModeId | null>(() => readMode(stage));
  // A routed stage (Work) shows the mode its route names; an unrouted one
  // (Plan) the mode last picked. Either way, the first shown mode otherwise.
  const mode = (routedModes
    ? shownModes.find((m) => m.view === (view ?? stage))
    : shownModes.find((m) => m.id === stored))
    ?? shownModes[0]
    ?? null;
  const pickMode = (next: StageMode) => {
    if (next.view !== undefined) {
      navigateTo(next.view);
      return;
    }
    setStored(next.id);
    writeMode(stage, next.id);
  };
  const part: Pick<StageDef, "tiles" | "v1Tiles"> = mode ?? def;
  const tilesFor = (layout: "v1" | "v2") => tilesShown(part, layout);
  const tabsOf = (tile: StageTile): StageTab[] =>
    [{ view: tile.view, label: tile.tabLabel }, ...(tile.tabs ?? [])].filter((t) => validViews.has(t.view) && !(deployed && t.hiddenWhenDeployed));

  // Side panels this viewer can show; the panel component drops v2-only ones on v1.
  const sidePanels = renderSidePanel
    ? (def.sidePanels ?? []).filter((p) => validViews.has(p.view) && !(p.requiresServer && deployed))
    : [];
  const [openSide, setOpenSide] = useState<string | null>(null);
  const sideAction = def.sideAction && sidePanels.some((p) => p.id === def.sideAction!.panel) ? def.sideAction : null;
  const actions = [
    headActions,
    sideAction
      ? h("button", {
          key: "side-action",
          type: "button",
          class: "stage-side-action",
          "aria-controls": openSide === sideAction.panel ? `stage-side-panel-${stage}` : undefined,
          "aria-expanded": String(openSide === sideAction.panel),
          onClick: () => setOpenSide(openSide === sideAction.panel ? null : sideAction.panel),
        }, h("span", { "aria-hidden": "true" }, "+"), " ", sideAction.label)
      : null,
  ].filter(Boolean);

  const page = [
    h("div", { key: "head", class: "stage-page-head" },
      h(ProductLogoPng, { product, size: 36, class: "stage-page-logo" }),
      h("div", { class: "stage-page-heading" },
        h("div", { class: "stage-page-titles" },
          h("h1", { class: "stage-page-title" }, viewLabel(stage)),
          h("p", { class: "stage-page-blurb" }, resolveCliLabel(viewBlurb(stage), cliName)),
        ),
        headStatus,
      ),
      actions.length > 0 ? h("div", { class: "stage-page-actions" }, actions) : null,
    ),
    mode && shownModes.length > 1
      ? h(ModeToggle, { key: "modes", stage, modes: shownModes, active: mode.id, onPick: pickMode })
      : null,
    ...sections.map((s) => {
      if (s.plain) return h(PlainSection, { key: s.view, section: s, renderView });
      // A tiled stage keeps only its plain lead section; the tiles replace the rest.
      if (part.tiles) return null;
      return h(s.badge ? BadgedSection : Section, { key: s.view, stage, section: s, navigateTo, renderView });
    }),
    part.tiles
      ? h("div", {
          // Keyed by mode: switching mode starts the other mode's grid afresh
          // rather than reusing one tile's open state for another's.
          key: mode?.id ?? "tiles",
          class: "stage-mode-panel",
          ...(mode && shownModes.length > 1
            ? { id: `stage-mode-panel-${stage}`, role: "tabpanel", "aria-labelledby": `stage-mode-${stage}-${mode.id}`, "data-mode": mode.id }
            : {}),
        },
          part.v1Tiles
            ? h(LayoutTileGrid, {
                stage, tiles: tilesFor("v2"), v1Tiles: tilesFor("v1"), deployed, tabsOf, renderView, renderPanel, renderSummary, besideDetail: detailOpen, navigateTo,
              })
            : h(TileGrid, { stage, tiles: tilesFor("v2"), tabsOf, renderView, renderPanel, renderSummary, besideDetail: detailOpen, navigateTo }),
        )
      : null,
  ];

  // Side panels: the page in one column and the tabs beside it, inside the
  // main column, so they clear the stage links and narrow with the Sidecar.
  return renderSidePanel && sidePanels.length > 0
    ? h("div", { class: `stage-page stage-page-${product} stage-page--side`, "data-stage": stage },
        h("div", { class: "stage-page-main" }, page),
        h(StageSidePanels, { stage, panels: sidePanels, openId: openSide, onToggle: setOpenSide, renderPanel: renderSidePanel, navigateTo, titleOf: sidePanelTitle, renderView }),
      )
    : h("div", { class: `stage-page stage-page-${product}`, "data-stage": stage }, page);
}

type LayoutTileGridProps = TileGridProps & { v1Tiles: readonly StageTile[]; deployed: boolean };

/**
 * A grid whose tiles follow the project's PRD layout, read from project status
 * so only a stage with `v1Tiles` subscribes. A static export has no status and
 * no server-backed v2 tiles, so it takes the v1 set. Before the first status
 * arrives the layout is unknown: only the layout-agnostic tiles mount, because
 * a v2 tile's preview fires v2-only requests a v1 project cannot answer. The
 * v2 tiles hold their slots as placeholders meanwhile, so the grid is in its
 * v2 order from the first paint rather than packing without them and jumping
 * when they arrive (a v1 project then swaps them for its own tiles). A
 * project with no PRD (`rex.exists === false`, which carries no layout) takes
 * the v1 set without its PRD-only tiles, so Tasks shows its "no PRD yet" empty
 * state and nothing says to migrate. A later null (a failed poll, a server
 * restart) keeps the last known state: swapping tile sets would unmount the
 * open tile and lose its state.
 */
function LayoutTileGrid({ v1Tiles, deployed, tiles, ...grid }: LayoutTileGridProps) {
  const known = useRef<"v1" | "v2" | "none" | undefined>(undefined);
  const status = useProjectStatus();
  if (status) known.current = status.rex?.exists === false ? "none" : status.rex?.layout ?? "v2";
  const shown = deployed || known.current === "v1" ? v1Tiles
    : known.current === "none" ? v1Tiles.filter((t) => !t.requiresPrd)
    : tiles;
  // A tile titled by its view's layout-specific label waits too, so no v1 name shows first on a v2 project.
  const pending = !deployed && known.current === undefined
    ? new Set(tiles.filter((t) => t.v2Only || titleVariesByLayout(t)).map(tileKey))
    : undefined;
  return h(TileGrid, { ...grid, tiles: shown, pending });
}

// ── Landing ────────────────────────────────────────────────────

type Fact = [value: string, label: string];

/**
 * The headline numbers on a Home card.
 *
 * `Partial` is the honest type, not defensiveness for its own sake: the status
 * comes from `/api/status` through `const data: ProjectStatus = await
 * res.json()`, an unchecked cast, so a body missing a section arrives here
 * typed as though it were complete. Home is the dashboard's default landing
 * page — a truncated response should cost that card its numbers, the way a
 * null status already does, rather than throw through the render and leave the
 * whole page blank.
 */
function stageFacts(stage: StageId, status: Partial<ProjectStatus> | null): Fact[] {
  if (!status) return [];
  if (stage === "analyze") {
    const sv = status.sv;
    if (!sv) return [];
    const age = sv.minutesAgo == null ? "—"
      : sv.minutesAgo < 60 ? `${sv.minutesAgo}m`
      : sv.minutesAgo < 1440 ? `${Math.round(sv.minutesAgo / 60)}h`
      : `${Math.round(sv.minutesAgo / 1440)}d`;
    return [[`${sv.modulesComplete}/${sv.modulesTotal}`, "modules"], [sv.freshness, "analysis"], [age, "ago"]];
  }
  if (stage === "plan") {
    const rex = status.rex;
    if (!rex?.exists || !rex.stats) return [["—", "no PRD yet"]];
    return [[rex.stats.total.toLocaleString(), "items"], [`${Math.round(rex.percentComplete)}%`, "complete"], [String(rex.stats.pending), "pending"]];
  }
  // Every stage is named above, so a new one cannot fall through to hench.
  const _exhaustive: "work" = stage;
  void _exhaustive;
  const hench = status.hench;
  if (!hench) return [];
  return [[hench.totalRuns.toLocaleString(), "runs"], [String(hench.activeRuns), "live"], [String(hench.staleRuns), "stale"]];
}

// ── Next-step panel ────────────────────────────────────────────

/**
 * Which of the four states the Home next-step panel is in.
 *
 * Read in order: `initialized` (see routes-status.ts) separates a project
 * `ndx init` has never touched from one it has; `sv.freshness` separates
 * "touched but not analysed" from "analysed"; `rex.nextTaskTitle` separates
 * "analysed with nothing actionable in the PRD yet" from "a task is next".
 *
 * Every state here is read off a status the viewer actually has. A *missing*
 * status is not a state — see `NextStepPanel`, which renders nothing for it.
 */
type NextStepState = "not-initialized" | "not-analyzed" | "no-prd" | "has-task";

function nextStepState(status: ProjectStatus): NextStepState {
  if (!status.initialized) return "not-initialized";
  if (status.sv.freshness === "unavailable") return "not-analyzed";
  if (!status.rex.nextTaskTitle) return "no-prd";
  return "has-task";
}

/** Headline + `{cli}`-templated command for the three states with a fixed message. */
const NEXT_STEP_COPY: Record<Exclude<NextStepState, "has-task">, { headline: string; command: string }> = {
  "not-initialized": { headline: "Set up n-dx for this project.", command: "{cli} init" },
  "not-analyzed": { headline: "Scan the codebase to see its structure.", command: "{cli} analyze" },
  "no-prd": { headline: "Turn the analysis into a plan.", command: "{cli} plan" },
};

interface NextStepPanelProps {
  status: ProjectStatus | null;
}

/** Above the stage cards: names the single next command for the project's current state. */
function NextStepPanel({ status }: NextStepPanelProps) {
  // Called before the early return below: the status arrives asynchronously, so
  // this component renders both with and without one and the hook order must
  // not depend on which.
  const cliName = useCliName();

  // No status means the viewer does not know the project's state — the fetch
  // failed, the body failed its shape check, or this is a static export, which
  // writes api/config.json and api/project.json but never api/status.json, so
  // deployed mode's fetch adapter resolves /api/status to a missing file. Name
  // no command rather than guess one. Guessing "not initialised" would tell
  // every reader of a published dashboard to run `init` on a project that is
  // already analysed — advice that, if taken, re-runs sourcevision/rex/hench
  // init over a set-up project — and would flash that same advice on every cold
  // load, before the first poll resolves. Staying silent matches `stageFacts`,
  // which drops a card's numbers rather than inventing them.
  if (!status) return null;

  const state = nextStepState(status);

  if (state === "has-task") {
    return h("div", { class: "next-step-panel", "data-state": state },
      h("p", { class: "next-step-headline" },
        "Next up: ", h("strong", null, status.rex.nextTaskTitle),
      ),
      h("code", { class: "next-step-command" }, resolveCliLabel("{cli} work", cliName)),
    );
  }

  const { headline, command } = NEXT_STEP_COPY[state];
  return h("div", { class: "next-step-panel", "data-state": state },
    h("p", { class: "next-step-headline" }, headline),
    h("code", { class: "next-step-command" }, resolveCliLabel(command, cliName)),
  );
}

// ── Landing ────────────────────────────────────────────────────

export interface HomeViewProps {
  validViews: ReadonlySet<ViewId>;
  navigateTo: NavigateTo;
}

export function HomeView({ validViews, navigateTo }: HomeViewProps) {
  const status = useProjectStatus();
  const cliName = useCliName();
  const stages = visibleStages(validViews);

  return h("div", { class: "home" },
    h("div", { class: "home-head" },
      h("h1", null, "n-dx"),
      h("p", null, "Three stages in a loop — understand the code, decide what to build, then let the agent build it and tune how it works."),
    ),
    h(NextStepPanel, { status }),
    // Reserved for A8's preflight card — intentionally empty until then.
    h("div", { class: "home-preflight-slot", "data-slot": "preflight" }),
    h("div", { class: `home-stages home-stages-${stages.length}` },
      stages.map((id) => {
        const product = stageProduct(id);
        const label = viewLabel(id);
        const facts = stageFacts(id, status);
        return h("button", {
          key: id,
          type: "button",
          class: `stage-card stage-card-${product}`,
          "data-stage": id,
          onClick: () => navigateTo(id),
          "aria-label": `Open ${label}`,
        },
          h("span", { class: "stage-card-mark" }, h(ProductLogoPng, { product, size: 160 })),
          h("span", { class: "stage-card-glyph", "aria-hidden": "true" }, viewGlyph(id)),
          h("span", { class: "stage-card-name" }, label),
          h("span", { class: "stage-card-hint" }, product),
          h("span", { class: "stage-card-blurb" }, resolveCliLabel(viewBlurb(id), cliName)),
          facts.length
            ? h("span", { class: "stage-card-facts" },
                facts.map(([v, k]) => h("span", { key: k, class: "stage-card-fact" },
                  h("span", { class: "stage-card-fact-v" }, v),
                  h("span", { class: "stage-card-fact-k" }, k),
                )),
              )
            : null,
          h("span", { class: "stage-card-go", "aria-hidden": "true" }, `Open ${label} →`),
        );
      }),
    ),
    stages.length > 1
      ? h("p", { class: "home-loop" }, stages.map((id) => viewLabel(id).toLowerCase()).concat(viewLabel(stages[0]).toLowerCase()).join(" → "))
      : null,
  );
}
