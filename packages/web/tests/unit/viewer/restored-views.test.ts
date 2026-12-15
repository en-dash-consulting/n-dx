/**
 * Restored-view registration guard — `zones` and `analysis` must be reachable.
 *
 * Both views existed as complete components while absent from the view
 * registry and navigation (zones was removed from tabs in PR #189 before
 * the expandable-zones feature work landed in PRs #317/#321; analysis was
 * never registered after the web-package extraction). These tests pin the
 * full registration chain so a future registry refactor cannot silently
 * orphan them again.
 */
import { describe, it, expect } from "vitest";
import type { ViewId, LoadedData } from "../../../src/viewer/types.js";
import { emptyJobTray } from "../../helpers/job-tray.js";
import {
  renderActiveView,
  type ViewRenderContext,
} from "../../../src/viewer/views/view-registry.js";
import {
  SOURCEVISION_SCOPE_VIEWS,
  REX_SCOPE_VIEWS,
  buildValidViews,
} from "../../../src/shared/index.js";
import { STAGES, viewLabel, stageForView, stageTiles, tilePlacesView } from "../../../src/viewer/views/index.js";
import { tileTitle } from "../../../src/viewer/views/stage-tiles.js";

const emptyData: LoadedData = {
  manifest: null,
  inventory: null,
  imports: null,
  zones: null,
  components: null,
  callGraph: null,
};

function makeCtx(): ViewRenderContext {
  return {
    data: emptyData,
    setDetail: () => {},
    setPrdDetailContent: () => {},
    selectedFile: null,
    setSelectedFile: () => {},
    selectedZone: null,
    selectedRunId: null,
    selectedTaskId: null,
    askSeed: null,
    navigateTo: () => {},
    isFeatureDisabled: () => false,
    askEnabled: false,
    jobs: emptyJobTray(),
  };
}

describe("restored views: routing scope membership", () => {
  it("zones is a sourcevision-scope view", () => {
    expect(SOURCEVISION_SCOPE_VIEWS).toContain("zones");
  });

  it("analysis is a rex-scope view", () => {
    expect(REX_SCOPE_VIEWS).toContain("analysis");
  });

  it("both are valid views in the unscoped viewer", () => {
    const valid = buildValidViews(null);
    expect(valid.has("zones" as ViewId)).toBe(true);
    expect(valid.has("analysis" as ViewId)).toBe(true);
  });

  it("scoped viewers include them only in their own scope", () => {
    expect(buildValidViews("sourcevision").has("zones" as ViewId)).toBe(true);
    expect(buildValidViews("sourcevision").has("analysis" as ViewId)).toBe(false);
    expect(buildValidViews("rex").has("analysis" as ViewId)).toBe(true);
    expect(buildValidViews("rex").has("zones" as ViewId)).toBe(false);
  });
});

describe("restored views: registry renderers", () => {
  it("renderActiveView produces a renderer result for zones", () => {
    expect(renderActiveView("zones" as ViewId, makeCtx())).toBeTruthy();
  });

  it("renderActiveView produces a renderer result for analysis", () => {
    expect(renderActiveView("analysis" as ViewId, makeCtx())).toBeTruthy();
  });
});

describe("restored views: navigation entries", () => {
  // The Analysis stage is the only place SourceVision's views are arranged,
  // so it is where the "zones is reachable, and sits after the map" guard
  // belongs. On the dashboard zones is a tile of its own, after the map.
  it("zones is the view the Analysis dashboard's visuals tile opens to", () => {
    const glance = STAGES.analyze.tiles!.find((t) => t.panel === "glance");
    expect(glance).toMatchObject({ view: "zones", embedsView: true });
  });

  it("zones is named by the navigation model", () => {
    expect(viewLabel("zones")).toBe("Zones");
  });

  it("analysis is Plan's New change side panel, and the stage owns its route", () => {
    expect(STAGES.plan.sidePanels?.find((p) => p.id === "new-change")).toMatchObject({ view: "analysis", panel: "capture" });
    expect(stageForView("analysis")).toBe("plan");
  });
});

describe("views on Work's Tune mode", () => {
  const MOVED: ViewId[] = ["hench-runs", "activity", "token-usage", "hench-optimization", "hench-adaptive", "merge-graph"];
  const tune = () => STAGES.work.modes!.find((m) => m.id === "tune")!;

  it.each(MOVED)("%s still resolves, renders, and sits under Work", (view) => {
    expect(buildValidViews(null).has(view)).toBe(true);
    expect(renderActiveView(view, makeCtx())).toBeTruthy();
    expect(stageForView(view)).toBe("work");
    expect(viewLabel("tune")).toBe("Tune");
  });

  it("Plan and Work's Now mode do not place them", () => {
    // Now's panels open the Runs view through "Open" without placing it.
    const placed = [...stageTiles("plan"), ...STAGES.work.modes![0]!.tiles]
      .flatMap((t) => [...(tilePlacesView(t) ? [t.view] : []), ...(t.tabs ?? []).map((x) => x.view)]);
    for (const view of MOVED) expect(placed).not.toContain(view);
  });

  it("Tune's tiles are Ready to run, Agent settings, Runs (Execution Log tab), Spend, Audit, Suggestions (Adaptive), Outcomes by tier and Shipped", () => {
    const all = tune().tiles;
    expect(all.map((t) => tileTitle(t, "v1"))).toEqual(["Ready to run", "Agent settings", "Runs", "Spend", "Audit", "Suggestions", "Outcomes by tier", "Shipped"]);
    // Ready to run leads Tune, moved from Now.
    expect(all[0]).toMatchObject({ view: "hench-runs", panel: "up-next", cols: 12 });
    const tiles = all.slice(1);
    expect(tiles.map((t) => (t.tabs ?? []).map((x) => x.view))).toEqual([[], ["activity"], [], [], ["hench-adaptive"], [], []]);
    // Agent settings edits Settings' own endpoints, so it needs a server; a settings page cannot be a stage view.
    expect(tiles[0]).toMatchObject({ view: "hench-optimization", panel: "agent-settings", cols: 12, requiresServer: true });
    expect(tiles[1]).toMatchObject({ cols: 8, rows: 2 });
    // The audit moved here from Work's old page, beside the runs it reads.
    expect(tiles[3]).toMatchObject({ view: "hench-audit", cols: 8, rows: 2 });
    expect(stageForView("hench-audit")).toBe("work");
    // Outcomes is a 4×2 panel tile whose "Open" goes to the Runs view.
    expect(tiles[5]).toMatchObject({ view: "hench-runs", panel: "outcomes", rows: 2 });
    expect(tiles[5].cols ?? 4).toBe(4);
    // Shipped is the PRD's timeline, full width; "Open" still goes to the Merge Graph.
    expect(tiles[6]).toMatchObject({ view: "merge-graph", panel: "shipped-timeline", cols: 12, rows: 2 });
  });
});
