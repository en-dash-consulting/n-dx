// @vitest-environment jsdom
/**
 * The dashboard shell: top nav, stage pages, side stage links, bottom bar,
 * settings overlay and the landing page — the layout that replaced the
 * sidebar. What the sidebar tests used to guarantee (scope filtering, the
 * active item staying lit, accordion sections that remember their state,
 * accessible toggles) is asserted here against the pieces that now carry it.
 *
 * @see src/viewer/views/stages.ts — the layout as data
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { h, render } from "preact";
import type { VNode } from "preact";
import { act } from "preact/test-utils";
import { TopNav } from "../../../src/viewer/components/top-nav.js";
import { StageLinks } from "../../../src/viewer/components/stage-links.js";
import { BottomBar } from "../../../src/viewer/components/bottom-bar.js";
import { SettingsOverlay } from "../../../src/viewer/components/settings-overlay.js";
import { HomeView, StagePage } from "../../../src/viewer/views/stage-pages.js";
import {
  STAGES,
  STAGE_ORDER,
  SETTINGS_ENTRIES,
  isSettingsView,
  stageForView,
  stageViews,
  viewGlyph,
  viewLabel,
  visibleStages,
  type StageId,
} from "../../../src/viewer/views/stages.js";
import { renderActiveView, type ViewRenderContext } from "../../../src/viewer/views/view-registry.js";
import { clearProjectMetadataCache } from "../../../src/viewer/hooks/use-project-metadata.js";
import { buildValidViews, isKnownViewPath } from "../../../src/shared/index.js";
import type { LoadedData, ViewId } from "../../../src/viewer/types.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const STATUS = {
  initialized: true,
  sv: { freshness: "fresh", analyzedAt: null, minutesAgo: 5, modulesComplete: 6, modulesTotal: 6 },
  rex: { exists: true, percentComplete: 96.4, stats: { total: 1548, completed: 1493, inProgress: 1, pending: 54, deferred: 0, blocked: 0 }, hasInProgress: true, hasPending: true, nextTaskTitle: "Next" },
  hench: { configured: true, totalRuns: 1146, activeRuns: 1, staleRuns: 0 },
};

function stubApi(enabledToggles: string[] = [], status: unknown = STATUS) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/features") {
      return jsonResponse({
        toggles: enabledToggles.map((key) => ({
          key, label: key, description: "", impact: "", package: "web", stability: "experimental", defaultValue: false, enabled: true,
        })),
      });
    }
    if (url === "/api/project") {
      return jsonResponse({ name: "demo-project", description: null, version: null, git: null, nameSource: "directory", cliName: "n-dx" });
    }
    if (url === "/api/status") return jsonResponse(status);
    return jsonResponse({}, 404);
  }));
}

let root: HTMLDivElement;

async function mount(vnode: VNode): Promise<HTMLDivElement> {
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(async () => { render(vnode, root); });
  for (let i = 0; i < 4; i += 1) {
    await act(async () => { await new Promise<void>((r) => setTimeout(r, 0)); });
  }
  return root;
}

beforeEach(() => {
  clearProjectMetadataCache();
  localStorage.clear();
  delete (window as { __NDX_DEPLOYED__?: unknown }).__NDX_DEPLOYED__;
  stubApi();
});

afterEach(() => {
  if (root) {
    render(null, root);
    root.remove();
  }
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const ALL = buildValidViews(null);

// ── The layout as data ─────────────────────────────────────────

describe("stages.ts", () => {
  it("orders the loop Analysis → Plan → Work", () => {
    expect(STAGE_ORDER.map((id) => viewLabel(id))).toEqual(["Analysis", "Plan", "Work"]);
  });

  it("lists only real views, each with a registry renderer", () => {
    const ctx = { navigateTo: () => {}, data: {} as LoadedData } as unknown as ViewRenderContext;
    for (const id of STAGE_ORDER) {
      for (const view of stageViews(id)) {
        expect(isKnownViewPath(view), `${id} lists unknown view ${view}`).toBe(true);
        expect(renderActiveView(view, ctx), `no renderer for ${view}`).not.toBeNull();
      }
    }
  });

  it("keeps settings out of the stages and every stage and home routable", () => {
    for (const id of STAGE_ORDER) {
      for (const view of stageViews(id)) expect(isSettingsView(view)).toBe(false);
      expect(isKnownViewPath(id)).toBe(true);
    }
    expect(isKnownViewPath("home")).toBe(true);
    expect(SETTINGS_ENTRIES.map((e) => e.view)).toEqual([
      "robot-wrangler", "project", "workflow", "workspaces", "commands",
    ]);
  });

  it("opens Work on what is running, what is next and the PRD's numbers; its old sections moved", () => {
    // Running now beside the run queue, Live's Up next under it; Ready to run moved to the top of Tune.
    expect(STAGES.work.modes?.[0]?.tiles.map((t) => t.panel)).toEqual(["running", "run-queue", "work-up-next", "work-stats"]);
    expect(STAGES.work.modes?.[1]?.tiles[0]?.panel).toBe("up-next");
    // The dashboard's numbers are the Statistics tile; the audit is a Tune tile.
    expect(STAGES.work.modes![0]!.tiles.find((t) => t.panel === "work-stats")?.view).toBe("rex-dashboard");
    expect(STAGES.work.modes![1]!.tiles.some((t) => t.view === "hench-audit")).toBe(true);
    for (const view of ["rex-dashboard", "hench-audit"] as const) expect(stageForView(view), view).toBe("work");
    // Workspaces is a Settings page, in no stage.
    expect(stageForView("workspaces")).toBeNull();
    expect(isSettingsView("workspaces")).toBe(true);
    expect(STAGES.analyze.sections.map((s) => s.view)).not.toContain("rex-dashboard");
  });

  it("keeps All Commands off Plan: it is the Reference tab of Settings › Commands", () => {
    expect(stageViews("plan")).not.toContain("command-reference");
    expect(isSettingsView("commands")).toBe(true);
  });

  it("finds a view's stage, honouring the viewer's scope", () => {
    expect(stageForView("zones")).toBe("analyze");
    expect(stageForView("iso-map")).toBe("analyze"); // the dashboard's hero tile
    expect(stageForView("graph")).toBe("analyze"); // off the page, still the stage's
    expect(stageForView("hench-runs")).toBe("work");
    expect(stageForView("rex-dashboard")).toBe("work");
    expect(stageForView("work")).toBe("work");
    // Tune is Work's second mode.
    expect(stageForView("tune")).toBe("work");
    expect(stageForView("home")).toBeNull();
    expect(stageForView("robot-wrangler")).toBeNull();
    expect(stageForView("token-usage")).toBe("work");
    // A Rex viewer has no Work stage, so Spend lights none there.
    expect(stageForView("token-usage", buildValidViews("rex"))).toBeNull();
    expect(stageForView("token-usage", buildValidViews("hench"))).toBe("work");
  });

  it("keeps the PRD Graph and Execution Log valid in a Rex viewer, which has no Work stage", () => {
    const rex = buildValidViews("rex");
    expect(rex.has("merge-graph")).toBe(true);
    expect(rex.has("activity")).toBe(true);
    expect(stageForView("merge-graph", rex)).toBeNull();
    expect(stageForView("hench-runs", rex)).toBeNull();
  });

  it("lists each view in at most one stage", () => {
    // stageForView returns the first stage in loop order, so a view listed
    // twice lights the wrong stage when opened from the later one.
    const owner = new Map<ViewId, string>();
    for (const id of STAGE_ORDER) {
      for (const view of stageViews(id)) {
        expect(owner.get(view), `${view} is on both ${owner.get(view)} and ${id}`).toBeUndefined();
        owner.set(view, id);
      }
    }
  });

  it("gives a scoped viewer only its own stage", () => {
    expect(visibleStages(ALL)).toEqual(["analyze", "plan", "work"]);
    expect(visibleStages(buildValidViews("sourcevision"))).toEqual(["analyze"]);
    expect(visibleStages(buildValidViews("rex"))).toEqual(["plan"]);
    expect(visibleStages(buildValidViews("hench"))).toEqual(["work"]);
  });
});

// ── Top nav ────────────────────────────────────────────────────

describe("TopNav", () => {
  function nav(view: ViewId, extra: Partial<Parameters<typeof TopNav>[0]> = {}) {
    return h(TopNav, { view, validViews: ALL, onNavigate: vi.fn(), onOpenSearch: vi.fn(), ...extra });
  }
  // The stage tabs only: Live is a tab too, but outside the loop (live-tab.test.ts).
  const tabLabels = () => Array.from(root.querySelectorAll(".topnav-tab[data-stage] .topnav-tab-label")).map((el) => el.textContent);
  const activeTab = () => root.querySelector(".topnav-tab.active .topnav-tab-label")?.textContent ?? null;

  it("shows exactly the three stages, under the View navigation landmark", async () => {
    await mount(nav("home"));
    expect(root.querySelector('nav[aria-label="View navigation"]')).not.toBeNull();
    expect(tabLabels()).toEqual(["Analysis", "Plan", "Work"]);
    expect(activeTab()).toBeNull();
    expect(root.querySelector(".topnav-brand")?.getAttribute("aria-current")).toBe("page");
  });

  it("keeps a stage lit on its own page and on every view it lists", async () => {
    await mount(nav("analyze"));
    expect(activeTab()).toBe("Analysis");
    expect(root.querySelector(".topnav-tab.active")?.getAttribute("aria-current")).toBe("page");
    await act(async () => { render(nav("zones"), root); });
    expect(activeTab()).toBe("Analysis");
    await act(async () => { render(nav("hench-audit"), root); });
    expect(activeTab()).toBe("Work");
  });

  it("navigates: the brand goes home, a tab goes to its stage, search opens search", async () => {
    const onNavigate = vi.fn();
    const onOpenSearch = vi.fn();
    await mount(nav("zones", { onNavigate, onOpenSearch }));
    act(() => { root.querySelector<HTMLButtonElement>(".topnav-brand")!.click(); });
    expect(onNavigate).toHaveBeenLastCalledWith("home");
    act(() => { root.querySelector<HTMLButtonElement>('.topnav-tab[data-stage="plan"]')!.click(); });
    expect(onNavigate).toHaveBeenLastCalledWith("plan");
    act(() => { root.querySelector<HTMLButtonElement>(".topnav-search")!.click(); });
    expect(onOpenSearch).toHaveBeenCalledOnce();
  });

  it("scoped: one tab, and the brand is the product's mark", async () => {
    await mount(nav("overview", { validViews: buildValidViews("sourcevision"), scope: "sourcevision" }));
    expect(tabLabels()).toEqual(["Analysis"]);
    expect(root.querySelector(".topnav-brand img")).not.toBeNull();
  });

  it("names the project in the top bar, beside the page's guide", async () => {
    await mount(nav("home"));
    expect(root.querySelector(".project-context .breadcrumb-project")?.textContent).toBe("demo-project");
    expect(root.querySelector(".topnav-guide .guide-btn")).not.toBeNull();
  });

  it("always shows the run-project control, disabled when no command was found", async () => {
    await mount(nav("home"));
    const btn = root.querySelector<HTMLButtonElement>(".topnav-run .runcmd-btn")!;
    expect(btn).not.toBeNull();
    expect(btn.disabled).toBe(true);
    expect(btn.title).toBe("No run or build command found in this project");
    expect(btn.textContent).toContain("No run command");
  });

  it("enables the run-project control once a command is detected", async () => {
    const fallback = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/run-commands") {
        return jsonResponse({
          commands: [{ id: "npm:dev", label: "npm run dev", kind: "run", bin: "npm", args: ["run", "dev"], source: "package.json" }],
          status: null,
        });
      }
      return fallback(input);
    }));
    await mount(nav("home"));
    const btn = root.querySelector<HTMLButtonElement>(".topnav-run .runcmd-btn")!;
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toContain("Found run command");
    act(() => { btn.click(); });
    expect(root.querySelector(".runcmd-start")?.textContent).toBe("Run npm run dev");
  });

  it("keeps the menu open on a refused start, so its reason is visible after the click", async () => {
    const fallback = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/run-commands") {
        return jsonResponse({
          commands: [{ id: "npm:dev", label: "npm run dev", kind: "run", bin: "npm", args: ["run", "dev"], source: "package.json" }],
          status: null,
        });
      }
      if (String(input) === "/api/run-commands/start" && init?.method === "POST") {
        return jsonResponse({ error: "A command is already running" }, 409);
      }
      return fallback(input);
    }));
    await mount(nav("home"));
    act(() => { root.querySelector<HTMLButtonElement>(".topnav-run .runcmd-btn")!.click(); });
    await act(async () => { root.querySelector<HTMLButtonElement>(".runcmd-start")!.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(root.querySelector(".runcmd-menu")).not.toBeNull();
    expect(root.querySelector(".runcmd-error")?.textContent).toBe("A command is already running");
    expect(root.querySelector(".topnav-run .runcmd-btn")!.getAttribute("aria-expanded")).toBe("true");
  });

  it("marks a failed run on the button and in its title, not only in the label", async () => {
    const fallback = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/run-commands") {
        return jsonResponse({
          commands: [{ id: "npm:dev", label: "npm run dev", kind: "run", bin: "npm", args: ["run", "dev"], source: "package.json" }],
          // The shape routes-run-commands.ts settles a non-zero exit into.
          status: { running: false, exitCode: 1, error: "Exited with code 1", stopped: false, label: "npm run dev" },
        });
      }
      return fallback(input);
    }));
    await mount(nav("home"));
    const btn = root.querySelector<HTMLButtonElement>(".topnav-run .runcmd-btn")!;
    expect(btn.classList.contains("runcmd-btn--error")).toBe(true);
    expect(btn.title).toContain("Exited with code 1");
  });

  it.each([
    [{ exitCode: 0, stopped: false }, "runcmd-btn--finished", "Finished"],
    [{ exitCode: 143, stopped: true }, null, "Stopped"],
  ])("shows a settled run's state %o on the button and in its title", async (settled, cls, text) => {
    const fallback = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/run-commands") {
        return jsonResponse({
          commands: [{ id: "npm:dev", label: "npm run dev", kind: "run", bin: "npm", args: ["run", "dev"], source: "package.json" }],
          status: { running: false, error: null, label: "npm run dev", ...settled },
        });
      }
      return fallback(input);
    }));
    await mount(nav("home"));
    const btn = root.querySelector<HTMLButtonElement>(".topnav-run .runcmd-btn")!;
    expect(btn.classList.contains("runcmd-btn--error")).toBe(false);
    if (cls) expect(btn.classList.contains(cls)).toBe(true);
    expect(btn.title).toContain(text);
  });

  it("offers the served app as an Open app button opposite Stop, with the log collapsed", async () => {
    const fallback = globalThis.fetch;
    const output = [
      "\x1b[2m> demo@1.0.0 dev\x1b[22m",
      "",
      "  \x1b[32m\x1b[1mVITE\x1b[22m v6.0.0\x1b[39m  ready in 210 ms",
      "  \x1b[32m➜\x1b[39m  \x1b[1mLocal\x1b[22m:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m",
      "  \x1b[2m➜  press h + enter to show help\x1b[22m",
      "",
    ].join("\n");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/run-commands") {
        return jsonResponse({
          commands: [{ id: "npm:dev", label: "npm run dev", kind: "run", bin: "npm", args: ["run", "dev"], source: "package.json" }],
          status: { running: true, label: "npm run dev", output, url: "http://localhost:5173/", exitCode: null, error: null, stopped: false },
        });
      }
      return fallback(input);
    }));
    await mount(nav("home"));
    // The link lives in the menu, not beside the nav button.
    expect(root.querySelector(".runcmd-open")).toBeNull();
    act(() => { root.querySelector<HTMLButtonElement>(".topnav-run .runcmd-btn")!.click(); });

    const actions = root.querySelector(".runcmd-actions")!;
    const open = actions.firstElementChild as HTMLAnchorElement;
    expect(open.classList.contains("runcmd-open")).toBe(true);
    expect(open.getAttribute("href")).toBe("http://localhost:5173/");
    expect(open.target).toBe("_blank");
    expect(actions.lastElementChild?.classList.contains("runcmd-stop")).toBe(true);

    const pre = root.querySelector(".runcmd-output")!;
    expect(pre.textContent).not.toContain("\x1b");
    expect(pre.querySelectorAll(".runcmd-line")).toHaveLength(3);
    expect(pre.textContent).toContain("Local:   http://localhost:5173/");
    expect(pre.querySelector(".ansi-fg-6")).not.toBeNull();
  });

  it("keeps the run-project control, disabled, in a static export", async () => {
    window.__NDX_DEPLOYED__ = { basePath: "/", exportedAt: "" };
    await mount(nav("home"));
    const btn = root.querySelector<HTMLButtonElement>(".topnav-run .runcmd-btn")!;
    expect(btn.disabled).toBe(true);
    expect(btn.title).toContain("static export");
  });
});

// ── Side stage links ───────────────────────────────────────────

describe("StageLinks", () => {
  const links = () => Array.from(root.querySelectorAll<HTMLButtonElement>(".stage-link")).map((b) => b.dataset.stage);

  it("points each stage at its neighbours, wrapping around the loop", async () => {
    await mount(h(StageLinks, { stage: "analyze", validViews: ALL, onNavigate: vi.fn() }));
    expect(links()).toEqual(["work", "plan"]);
    await act(async () => { render(h(StageLinks, { stage: "work", validViews: ALL, onNavigate: vi.fn() }), root); });
    expect(links()).toEqual(["plan", "analyze"]);
  });

  it("navigates on click and labels both directions", async () => {
    const onNavigate = vi.fn();
    await mount(h(StageLinks, { stage: "plan", validViews: ALL, onNavigate }));
    const next = root.querySelector<HTMLButtonElement>(".stage-link-next")!;
    expect(next.getAttribute("aria-label")).toBe("Next stage: Work");
    act(() => { next.click(); });
    expect(onNavigate).toHaveBeenCalledWith("work");
  });

  it("shows nothing off a stage, or with one stage to step through", async () => {
    await mount(h(StageLinks, { stage: null, validViews: ALL, onNavigate: vi.fn() }));
    expect(links()).toEqual([]);
    await act(async () => { render(h(StageLinks, { stage: "analyze", validViews: buildValidViews("sourcevision"), onNavigate: vi.fn() }), root); });
    expect(links()).toEqual([]);
  });
});

// ── Stage pages ────────────────────────────────────────────────

describe("StagePage", () => {
  const rendered: ViewId[] = [];
  const renderView = (view: ViewId) => { rendered.push(view); return h("div", { class: "fake-view", "data-rendered": view }); };
  const page = (stage: StageId, validViews = ALL, navigateTo = vi.fn()) =>
    h(StagePage, { stage, validViews, navigateTo, renderView });
  const sectionViews = () => Array.from(root.querySelectorAll<HTMLElement>(".stage-section")).map((el) => el.dataset.view);

  beforeEach(() => { rendered.length = 0; });

  /**
   * Every stage draws tiles now, so no page stacks collapsible sections. The
   * stacked layout stays for a stage that lists sections and no tiles; these
   * tests give Work such a layout and put its modes back afterwards.
   */
  const STACKED = [
    { view: "rex-dashboard", plain: true },
    { view: "hench-audit" },
    { view: "workspaces", requiresServer: true },
  ];
  let savedWork: { sections: unknown; modes: unknown } | null = null;
  const stackWork = () => {
    const work = STAGES.work as { sections: unknown; modes: unknown };
    savedWork = { sections: work.sections, modes: work.modes };
    Object.assign(work, { sections: STACKED.map((s) => ({ ...s })), modes: undefined });
  };
  afterEach(() => {
    if (savedWork) Object.assign(STAGES.work, savedWork);
    savedWork = null;
  });

  it("stacks a stage's sections in order and mounts only the open ones", async () => {
    stackWork();
    await mount(page("work"));
    expect(sectionViews()).toEqual(STACKED.map((s) => s.view));
    // Only the plain lead is shown on arrival, so only it has rendered.
    expect([...new Set(rendered)]).toEqual(["rex-dashboard"]);
  });

  it("shows each stage's lead section in the page itself, with no dropdown", async () => {
    // Plan and Work have no lead: they open on their modes' tiles.
    for (const stage of STAGE_ORDER.filter((s) => !STAGES[s].modes)) {
      const lead = STAGES[stage].sections[0];
      expect(lead.plain, `${stage} lead is plain`).toBe(true);
      expect(STAGES[stage].sections.filter((s) => s.plain)).toHaveLength(1);

      rendered.length = 0;
      if (root) { render(null, root); root.remove(); }
      await mount(page(stage));
      const el = root.querySelector(`.stage-section[data-view="${lead.view}"]`)!;
      expect(el.classList.contains("stage-section--plain")).toBe(true);
      expect(el.querySelector(".stage-section-toggle")).toBeNull();
      expect(el.querySelector(`[data-rendered="${lead.view}"]`)).not.toBeNull();
    }
  });

  it("opens and closes a section, remembering the choice", async () => {
    stackWork();
    await mount(page("work"));
    const toggle = root.querySelector<HTMLButtonElement>('.stage-section[data-view="hench-audit"] .stage-section-toggle')!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    act(() => { toggle.click(); });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const body = document.getElementById(toggle.getAttribute("aria-controls")!);
    expect(body?.querySelector('[data-rendered="hench-audit"]')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem("ndx.stage-sections")!)).toMatchObject({ "work:hench-audit": true });

    render(null, root);
    root.remove();
    await mount(page("work"));
    expect(root.querySelector('.stage-section[data-view="hench-audit"] .stage-section-toggle')?.getAttribute("aria-expanded")).toBe("true");
  });

  // No stage section sets `scroll` now that the run history and log are Tune
  // tabs, so the option is exercised on a section given it for this test.
  it("keeps a scroll section a bounded region until Expand, remembering the choice", async () => {
    stackWork();
    const audit = STAGES.work.sections.find((s) => s.view === "hench-audit")!;
    Object.assign(audit, { scroll: true });
    try {
      localStorage.setItem("ndx.stage-sections", JSON.stringify({ "work:hench-audit": true }));
      await mount(page("work"));
      const history = () => root.querySelector('.stage-section[data-view="hench-audit"]')!;
      const body = () => history().querySelector<HTMLElement>(".stage-section-body")!;
      const expand = () => history().querySelector<HTMLButtonElement>(".stage-section-expand")!;

      expect(body().classList.contains("stage-section-body--scroll")).toBe(true);
      expect(body().getAttribute("tabindex")).toBe("0");
      expect(expand().getAttribute("aria-expanded")).toBe("false");

      act(() => { expand().click(); });
      expect(body().classList.contains("stage-section-body--scroll")).toBe(false);
      expect(expand().getAttribute("aria-expanded")).toBe("true");
      expect(JSON.parse(localStorage.getItem("ndx.stage-sections")!)).toMatchObject({ "work:hench-audit:full": true });
    } finally {
      Object.assign(audit, { scroll: undefined });
    }

    // Sections without the option get no Expand control.
    render(null, root);
    root.remove();
    await mount(page("work"));
    expect(root.querySelector('.stage-section[data-view="hench-audit"] .stage-section-expand')).toBeNull();
  });

  it("renders Analysis as a tile dashboard after its lead, with Ask on by default", async () => {
    await mount(page("analyze"));
    expect(sectionViews()).toEqual(["overview"]);
    const tiles = Array.from(root.querySelectorAll<HTMLElement>(".stage-tile")).map((el) => el.dataset.tile);
    expect(tiles).toEqual(["glance", "recommendations", "map", "ask"]);
    expect(root.querySelector('.stage-tile[data-tile="glance"]')?.className).toContain("stage-tile--c6 stage-tile--r2");
    expect(root.querySelector('.stage-tile[data-tile="recommendations"]')?.className).toContain("stage-tile--c6 stage-tile--r2");
    expect(root.querySelector('.stage-tile[data-tile="map"]')?.className).toContain("stage-tile--c12 stage-tile--r3");
  });

  it("drops the codebase map tile in deployed mode", async () => {
    window.__NDX_DEPLOYED__ = { basePath: "/", exportedAt: "" };
    try {
      await mount(page("analyze"));
      expect(root.querySelector('.stage-tile[data-tile="map"]')).toBeNull();
      expect(root.querySelector('.stage-tile[data-tile="glance"]')).not.toBeNull();
    } finally {
      delete window.__NDX_DEPLOYED__;
    }
  });

  it("opens the visuals tile full-screen with its panel first, then Zones, Files, Architecture and Routes", async () => {
    await mount(h(StagePage, {
      stage: "analyze", validViews: ALL, navigateTo: vi.fn(), renderView,
      renderPanel: (panel, opened) => h("div", { "data-panel": panel, "data-opened": String(opened) }),
    }));
    const tile = root.querySelector('.stage-tile[data-tile="glance"]')!;
    expect(tile.querySelector(".stage-tile-title")?.textContent).toBe("Codebase at a glance");
    // The preview shows the panel, without tabs.
    expect(tile.querySelector('[role="tab"]')).toBeNull();
    expect(tile.querySelector('[data-panel="glance"]')?.getAttribute("data-opened")).toBe("false");
    act(() => { tile.querySelector<HTMLButtonElement>(".stage-tile-head")!.click(); });
    const full = root.querySelector(".stage-tile-fullscreen")!;
    const tabs = Array.from(full.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map((t) => t.textContent)).toEqual(["Overview", "Zones", "Files", "Architecture", "Routes"]);
    expect(full.querySelector('[data-panel="glance"]')?.getAttribute("data-opened")).toBe("true");
    act(() => { tabs[4]!.click(); });
    expect(full.querySelector('[data-rendered="routes"]')).not.toBeNull();
    expect(full.querySelector('[data-panel="glance"]')).toBeNull();
  });

  it("opens the Recommended fixes tile full-screen as its panel alone", async () => {
    await mount(h(StagePage, {
      stage: "analyze", validViews: ALL, navigateTo: vi.fn(), renderView,
      renderPanel: (panel, opened) => h("div", { "data-panel": panel, "data-opened": String(opened) }),
    }));
    const tile = root.querySelector('.stage-tile[data-tile="recommendations"]')!;
    expect(tile.querySelector(".stage-tile-title")?.textContent).toBe("Recommended fixes");
    act(() => { tile.querySelector<HTMLButtonElement>(".stage-tile-head")!.click(); });
    const full = root.querySelector(".stage-tile-fullscreen")!;
    expect(full.querySelector('[role="tab"]')).toBeNull();
    expect(full.querySelector('[data-panel="recommendations"]')?.getAttribute("data-opened")).toBe("true");
  });

  it("renders the map tile as its panel alone, with no tile header", async () => {
    await mount(h(StagePage, {
      stage: "analyze", validViews: ALL, navigateTo: vi.fn(), renderView,
      renderPanel: (panel) => h("div", { "data-panel": panel }),
    }));
    const map = root.querySelector('.stage-tile[data-tile="map"]')!;
    expect(map.className).toContain("stage-tile--chromeless");
    expect(map.querySelector('[data-panel="map"]')).not.toBeNull();
    expect(map.querySelector(".stage-tile-head")).toBeNull();
    expect(map.getAttribute("aria-label")).toBe("Codebase map");
  });

  const planTiles = () => Array.from(root.querySelectorAll<HTMLElement>(".stage-tile")).map((el) => el.dataset.tile);

  const bands = () => Array.from(root.querySelectorAll<HTMLElement>(".stage-band")).map((el) => el.dataset.tile);
  const sideTabs = () => Array.from(root.querySelectorAll<HTMLElement>(".stage-side-tab")).map((el) => el.querySelector(".stage-side-tab-label")?.textContent);

  it("renders Create as the glance cards, How work moves and the product areas, with the rest in side panels", async () => {
    stubApi([], { ...STATUS, rex: { ...STATUS.rex, layout: "v2" } });
    await mount(h(StagePage, { stage: "plan", validViews: ALL, navigateTo: vi.fn(), renderView, renderSidePanel: (p) => h("div", { "data-side": p.id }) }));
    expect(sectionViews()).toEqual([]);
    // The glance cards, then How work moves: the stages that focus the page.
    expect(bands()).toEqual(["plan-glance", "plan-flow"]);
    expect(planTiles()).toEqual(["plan-areas"]);
    expect(root.querySelector('.stage-tile[data-tile="plan-areas"]')?.className).toContain("stage-tile--c12 stage-tile--r3");
    expect(root.querySelector('.stage-tile[data-tile="plan-areas"] .stage-tile-title')?.textContent).toBe("Product areas");
    // The design's panels lead; the tiles Create no longer places follow a divider.
    expect(sideTabs()).toEqual(["New change", "From analysis", "Inbox", "Open changes", "Plan health"]);
    expect(root.querySelectorAll(".stage-side-divider")).toHaveLength(1);
    // "Add to the plan" in the head opens New change.
    const add = root.querySelector<HTMLButtonElement>(".stage-side-action")!;
    expect(add.textContent).toContain("Add to the plan");
    act(() => { add.click(); });
    expect(root.querySelector(".stage-side-panel .stage-side-title")?.textContent).toBe("Add to the plan");
    expect(root.querySelector('.stage-side-panel [data-side="new-change"]')).not.toBeNull();
    expect(add.getAttribute("aria-expanded")).toBe("true");
  });

  it("closes a side panel on Escape and on its close button, returning focus to the tab", async () => {
    stubApi([], { ...STATUS, rex: { ...STATUS.rex, layout: "v2" } });
    const navigateTo = vi.fn();
    await mount(h(StagePage, { stage: "plan", validViews: ALL, navigateTo, renderView, renderSidePanel: (p) => h("div", { "data-side": p.id }) }));
    const tab = root.querySelector<HTMLButtonElement>('.stage-side-tab[data-panel="plan-health"]')!;
    tab.focus();
    act(() => { tab.click(); });
    expect(document.activeElement?.classList.contains("stage-side-title")).toBe(true);
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector(".stage-side-panel")).toBeNull();
    expect(document.activeElement).toBe(tab);

    act(() => { tab.click(); });
    act(() => { root.querySelector<HTMLButtonElement>(".stage-side-close")!.click(); });
    expect(root.querySelector(".stage-side-panel")).toBeNull();
    expect(document.activeElement).toBe(tab);

    // "Open ↗" opens the panel's view full-screen over the page, without
    // navigating; the modal's "Own page ↗" closes everything and goes there.
    act(() => { tab.click(); });
    act(() => { root.querySelector<HTMLButtonElement>(".stage-side-open")!.click(); });
    expect(navigateTo).not.toHaveBeenCalled();
    expect(document.querySelector('.side-view-modal[data-view="validation"]')).not.toBeNull();
    act(() => { document.querySelector<HTMLButtonElement>(".side-view-modal-page")!.click(); });
    expect(navigateTo).toHaveBeenCalledWith("validation");
    expect(root.querySelector(".stage-side-panel")).toBeNull();
    expect(document.querySelector(".side-view-modal")).toBeNull();
  });

  it("opens Preparation's Assign and schedule full-screen with List and Tree tabs", async () => {
    localStorage.setItem("ndx.stage-mode", JSON.stringify({ plan: "prepare" }));
    await mount(page("plan"));
    // Preparation is Assign and schedule alone: no Lifecycle band above it.
    expect(bands()).toEqual([]);
    act(() => { root.querySelector<HTMLButtonElement>('.stage-tile[data-tile="changes"] .stage-tile-head')!.click(); });
    const full = root.querySelector(".stage-tile-fullscreen")!;
    const tabs = Array.from(full.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map((t) => t.textContent)).toEqual(["List", "Tree"]);
    act(() => { tabs[1]!.click(); });
    // Directly inside the tab panel: stage-tiles.css bounds the tree through `.stage-tile-content > div > .prd-view`.
    expect(full.querySelector('.stage-tile-content > div > [data-rendered="prd"]')).not.toBeNull();
  });

  it("a v1 project shows Tasks and Product tiles in place of the product areas, and no v2-only side panel", async () => {
    stubApi([], { ...STATUS, rex: { ...STATUS.rex, layout: "v1" } });
    await mount(h(StagePage, { stage: "plan", validViews: ALL, navigateTo: vi.fn(), renderView, renderSidePanel: (p) => h("div", { "data-side": p.id }) }));
    expect(planTiles()).toEqual(["prd", "product"]);
    expect(bands()).toEqual([]);
    const tasks = root.querySelector<HTMLElement>('.stage-tile[data-tile="prd"]')!;
    expect(tasks.className).toContain("stage-tile--c8 stage-tile--r2");
    expect(tasks.querySelector(".stage-tile-title")?.textContent).toBe("Tasks");
    // No Inbox, Open changes or spec gaps on a v1 tree.
    expect(sideTabs()).toEqual(["New change", "From analysis", "Plan health"]);
  });

  it("keeps Tasks under Plan though Plan lists it only as a tab", () => {
    expect(stageForView("prd")).toBe("plan");
  });

  const tileKeys = () => Array.from(root.querySelectorAll<HTMLElement>(".stage-tile")).map((el) => el.dataset.tile);
  const modeTabs = () => Array.from(root.querySelectorAll<HTMLButtonElement>('.stage-modes [role="tab"]'));

  it("opens Work on Now: what is running and what is next, under a Now / Tune toggle", async () => {
    await mount(page("work"));
    expect(sectionViews()).toEqual([]);
    expect(modeTabs().map((t) => t.querySelector(".stage-mode-label")?.textContent)).toEqual(["Now", "Tune"]);
    expect(modeTabs()[0]!.getAttribute("aria-selected")).toBe("true");
    expect(tileKeys()).toEqual(["running", "run-queue", "work-up-next", "work-stats"]);
  });

  it("opens Work on Tune from the tune route, and the toggle navigates between the two", async () => {
    const navigateTo = vi.fn();
    await mount(h(StagePage, { stage: "work", view: "tune", validViews: ALL, navigateTo, renderView }));
    expect(modeTabs()[1]!.getAttribute("aria-selected")).toBe("true");
    expect(tileKeys()).toEqual(["up-next", "agent-settings", "hench-runs", "token-usage", "hench-audit", "hench-optimization", "outcomes", "shipped-timeline"]);
    act(() => { modeTabs()[0]!.click(); });
    expect(navigateTo).toHaveBeenCalledWith("work");
  });

  it("opens Tune's Shipped tile full-screen on its Timeline, with the Merge Graph as its Graph tab", async () => {
    await mount(h(StagePage, {
      stage: "work", view: "tune", validViews: ALL, navigateTo: vi.fn(), renderView,
      renderPanel: (panel, opened) => h("div", { "data-panel": panel, "data-opened": String(opened) }),
    }));
    const tile = root.querySelector('.stage-tile[data-tile="shipped-timeline"]')!;
    expect(tile.querySelector(".stage-tile-title")?.textContent).toBe("Shipped");
    // The preview is the timeline alone.
    expect(tile.querySelector('[role="tab"]')).toBeNull();
    expect(tile.querySelector('[data-panel="shipped-timeline"]')?.getAttribute("data-opened")).toBe("false");
    act(() => { tile.querySelector<HTMLButtonElement>(".stage-tile-head")!.click(); });
    const full = root.querySelector(".stage-tile-fullscreen")!;
    const tabs = Array.from(full.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map((t) => t.textContent)).toEqual(["Timeline", "Graph"]);
    expect(tabs[0]!.getAttribute("aria-selected")).toBe("true");
    expect(full.querySelector('[data-panel="shipped-timeline"]')?.getAttribute("data-opened")).toBe("true");
    act(() => { tabs[1]!.click(); });
    expect(full.querySelector('[data-rendered="merge-graph"]')).not.toBeNull();
    expect(full.querySelector('[data-panel="shipped-timeline"]')).toBeNull();
  });

  it("splits Plan into Create and Preparation, remembering the mode picked", async () => {
    stubApi([], STATUS);
    await mount(page("plan"));
    expect(modeTabs().map((t) => [t.querySelector(".stage-mode-label")?.textContent, t.querySelector(".stage-mode-focus")?.textContent])).toEqual([
      ["Create", "How, why and what"],
      ["Preparation", "Who and when"],
    ]);
    act(() => { modeTabs()[1]!.click(); });
    await act(async () => {});
    expect(modeTabs()[1]!.getAttribute("aria-selected")).toBe("true");
    expect(root.querySelector('.stage-tile[data-tile="changes"]')).not.toBeNull();
    expect(root.querySelector('.stage-tile[data-tile="capture"]')).toBeNull();
    expect(JSON.parse(localStorage.getItem("ndx.stage-mode")!)).toMatchObject({ plan: "prepare" });

    render(null, root);
    root.remove();
    await mount(page("plan"));
    expect(modeTabs()[1]!.getAttribute("aria-selected")).toBe("true");
  });

  it("keeps Work lit on the pages of its Tune tiles", async () => {
    await mount(h(TopNav, { view: "token-usage", validViews: ALL, onNavigate: vi.fn(), onOpenSearch: vi.fn() }));
    expect(root.querySelector(".topnav-tab.active .topnav-tab-label")?.textContent).toBe("Work");
    render(null, root);
    root.remove();
    await mount(h(TopNav, { view: "tune", validViews: ALL, onNavigate: vi.fn(), onOpenSearch: vi.fn() }));
    expect(root.querySelector(".topnav-tab.active .topnav-tab-label")?.textContent).toBe("Work");
  });

  it("drops sections outside the viewer's scope", async () => {
    stackWork();
    await mount(page("work", buildValidViews("hench")));
    // Up next is Rex's dashboard: not in a Hench-only viewer.
    expect(sectionViews()).not.toContain("rex-dashboard");
    expect(sectionViews()).toContain("hench-audit");
  });
});

// ── Landing ────────────────────────────────────────────────────

describe("HomeView", () => {
  it("shows the three stages as columns in loop order, each going to its stage", async () => {
    const navigateTo = vi.fn();
    await mount(h(HomeView, { validViews: ALL, navigateTo }));
    const cards = Array.from(root.querySelectorAll<HTMLButtonElement>(".stage-card"));
    expect(cards.map((c) => c.querySelector(".stage-card-name")?.textContent)).toEqual(["Analysis", "Plan", "Work"]);
    expect(cards.every((c) => c.querySelector(".stage-card-mark img"))).toBe(true);
    act(() => { cards[1].click(); });
    expect(navigateTo).toHaveBeenCalledWith("plan");
  });

  it("carries each stage's headline numbers from the project status", async () => {
    await mount(h(HomeView, { validViews: ALL, navigateTo: vi.fn() }));
    const cards = Array.from(root.querySelectorAll(".stage-card"));
    expect(cards[0].textContent).toContain("6/6");
    expect(cards[1].textContent).toContain("1,548");
    expect(cards[1].textContent).toContain("96%");
    expect(cards[2].textContent).toContain("1,146");
  });
});

describe("HomeView next-step panel", () => {
  const NOT_INITIALIZED = {
    initialized: false,
    sv: { freshness: "unavailable", analyzedAt: null, minutesAgo: null, modulesComplete: 0, modulesTotal: 6 },
    rex: { exists: false, percentComplete: 0, stats: null, hasInProgress: false, hasPending: false, nextTaskTitle: null },
    hench: { configured: false, totalRuns: 0, activeRuns: 0, staleRuns: 0 },
  };
  const NOT_ANALYZED = {
    ...NOT_INITIALIZED,
    initialized: true,
    hench: { ...NOT_INITIALIZED.hench, configured: true },
  };
  const NO_PRD = {
    ...STATUS,
    rex: { ...STATUS.rex, exists: true, stats: { ...STATUS.rex.stats, total: 0 }, nextTaskTitle: null },
  };

  it("names `init` on a never-touched project, above the three stage cards", async () => {
    stubApi([], NOT_INITIALIZED);
    await mount(h(HomeView, { validViews: ALL, navigateTo: vi.fn() }));
    const panel = root.querySelector(".next-step-panel");
    expect(panel?.getAttribute("data-state")).toBe("not-initialized");
    expect(panel?.querySelector(".next-step-command")?.textContent).toBe("n-dx init");
    // The panel replaces no stage content — all three cards are still there.
    expect(root.querySelectorAll(".stage-card")).toHaveLength(3);
    const panelIndex = Array.from(root.querySelector(".home")!.children).indexOf(panel!);
    const stagesIndex = Array.from(root.querySelector(".home")!.children).findIndex((el) => el.classList.contains("home-stages"));
    expect(panelIndex).toBeLessThan(stagesIndex);
  });

  it("names `analyze` once initialised but never analysed", async () => {
    stubApi([], NOT_ANALYZED);
    await mount(h(HomeView, { validViews: ALL, navigateTo: vi.fn() }));
    const panel = root.querySelector(".next-step-panel");
    expect(panel?.getAttribute("data-state")).toBe("not-analyzed");
    expect(panel?.querySelector(".next-step-command")?.textContent).toBe("n-dx analyze");
  });

  it("names `plan` once analysed with no PRD", async () => {
    stubApi([], NO_PRD);
    await mount(h(HomeView, { validViews: ALL, navigateTo: vi.fn() }));
    const panel = root.querySelector(".next-step-panel");
    expect(panel?.getAttribute("data-state")).toBe("no-prd");
    expect(panel?.querySelector(".next-step-command")?.textContent).toBe("n-dx plan");
  });

  it("names the next task's title and `work` once a PRD is present", async () => {
    stubApi([], STATUS);
    await mount(h(HomeView, { validViews: ALL, navigateTo: vi.fn() }));
    const panel = root.querySelector(".next-step-panel");
    expect(panel?.getAttribute("data-state")).toBe("has-task");
    expect(panel?.querySelector(".next-step-headline")?.textContent).toContain("Next");
    expect(panel?.querySelector(".next-step-command")?.textContent).toBe("n-dx work");
  });

  it("resolves the command through the project's configured CLI name", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/project") {
        return jsonResponse({ name: "demo-project", description: null, version: null, git: null, nameSource: "directory", cliName: "custom-cli" });
      }
      if (url === "/api/status") return jsonResponse(NOT_INITIALIZED);
      if (url === "/api/features") return jsonResponse({ toggles: [] });
      return jsonResponse({}, 404);
    }));
    await mount(h(HomeView, { validViews: ALL, navigateTo: vi.fn() }));
    expect(root.querySelector(".next-step-command")?.textContent).toBe("custom-cli init");
  });

  it("leaves an empty slot below the panel for the preflight card", async () => {
    stubApi([], STATUS);
    await mount(h(HomeView, { validViews: ALL, navigateTo: vi.fn() }));
    expect(root.querySelector('[data-slot="preflight"]')).not.toBeNull();
  });

  it("names no command at all when the status is unavailable", async () => {
    // A 404 is what a static export serves: `ndx export` writes api/config.json
    // and api/project.json but never api/status.json, so the deployed viewer's
    // fetch adapter resolves /api/status to a missing file. The same null
    // status also holds on every cold load before the first poll resolves, and
    // whenever the server is unreachable.
    //
    // In none of those does the viewer know the project's state, so it must not
    // assert one: telling the reader of a published dashboard to run `init` on
    // a fully analysed project is wrong, and acting on it would re-run
    // sourcevision/rex/hench init over a set-up project.
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/project") {
        return jsonResponse({ name: "demo-project", description: null, version: null, git: null, nameSource: "directory", cliName: "n-dx" });
      }
      if (url === "/api/features") return jsonResponse({ toggles: [] });
      return jsonResponse({}, 404);
    }));
    await mount(h(HomeView, { validViews: ALL, navigateTo: vi.fn() }));
    expect(root.querySelector(".next-step-panel")).toBeNull();
    // Home itself still renders — the cards just carry no numbers.
    expect(root.querySelectorAll(".stage-card")).toHaveLength(3);
  });
});

// ── Bottom bar and settings overlay ────────────────────────────

describe("BottomBar", () => {
  it("opens settings from the cog and toggles the commands sheet", async () => {
    const onOpenSettings = vi.fn();
    const onToggleCommands = vi.fn();
    await mount(h(BottomBar, {
      server: { version: "0.7.2", cliPath: "", projectDir: "/work/demo" },
      validViews: ALL, onNavigate: vi.fn(), onOpenSettings, settingsOpen: false, onToggleCommands, commandsOpen: true,
    }));
    expect(root.querySelector(".bottombar-server")?.textContent).toContain("n-dx 0.7.2");
    const cog = root.querySelector<HTMLButtonElement>(".bottombar-settings")!;
    expect(cog.getAttribute("aria-label")).toBe("Settings");
    expect(cog.getAttribute("title")).toBe("Settings");
    expect(cog.querySelector("svg")?.getAttribute("shape-rendering")).toBe("crispEdges");
    expect(cog.textContent).toBe("");
    act(() => { cog.click(); });
    expect(onOpenSettings).toHaveBeenCalledOnce();
    const commands = root.querySelector<HTMLButtonElement>(".bottombar-commands")!;
    expect(commands.getAttribute("aria-expanded")).toBe("true");
    act(() => { commands.click(); });
    expect(onToggleCommands).toHaveBeenCalledOnce();
    expect(root.querySelector(".theme-toggle")).not.toBeNull();
    // The run-project control moved to the top nav.
    expect(root.querySelector(".runcmd")).toBeNull();
  });
});

describe("BottomBar status indicators", () => {
  function bar(validViews: ReadonlySet<ViewId>, onNavigate = vi.fn()) {
    return h(BottomBar, {
      validViews, onNavigate, onOpenSettings: vi.fn(), settingsOpen: false, onToggleCommands: vi.fn(), commandsOpen: false,
    });
  }
  const indicators = () => Array.from(root.querySelectorAll<HTMLButtonElement>(".bottombar-status button"));

  it("shows all three in the full dashboard, each opening its product's view", async () => {
    const onNavigate = vi.fn();
    await mount(bar(ALL, onNavigate));
    expect(indicators()).toHaveLength(3);
    for (const b of indicators()) act(() => { b.click(); });
    expect(onNavigate.mock.calls.map((c) => c[0])).toEqual(["overview", "rex-dashboard", "hench-runs"]);
  });

  it("scoped: shows only the indicators whose view is in scope", async () => {
    // /api/status reports every product even to a scoped viewer.
    for (const scope of ["sourcevision", "rex", "hench"] as const) {
      const onNavigate = vi.fn();
      const validViews = buildValidViews(scope);
      if (root) { render(null, root); root.remove(); }
      await mount(bar(validViews, onNavigate));
      expect(indicators(), scope).toHaveLength(1);
      act(() => { indicators()[0].click(); });
      expect(validViews.has(onNavigate.mock.calls[0][0]), `${scope} navigated to ${onNavigate.mock.calls[0][0]}`).toBe(true);
    }
  });
});

describe("SettingsOverlay", () => {
  function overlay(view: ViewId, onNavigate = vi.fn(), onClose = vi.fn()) {
    return h(SettingsOverlay, { view, validViews: ALL, onNavigate, onClose, children: h("div", { class: "fake-settings" }) });
  }
  /** Item labels: the element's own text, without the glyph span. */
  const items = () => Array.from(root.querySelectorAll(".settings-overlay-item")).map((el) =>
    Array.from(el.childNodes).filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent ?? "").join("").trim());

  it("is a modal dialog listing the settings pages", async () => {
    await mount(overlay("robot-wrangler"));
    const dialog = root.querySelector(".settings-overlay")!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(items()).toEqual(["Robot Wrangler", "Project", "Workflow", "Workspaces", "Commands"]);
    expect(root.querySelector(".fake-settings")).not.toBeNull();
    expect(root.querySelector(".settings-overlay-crumbs")?.textContent).toContain("Robot Wrangler");
  });

  it("draws each page's pixel glyph, and the gear in the header", async () => {
    await mount(overlay("robot-wrangler"));
    const spans = root.querySelectorAll(".settings-overlay-item-glyph");
    expect(spans).toHaveLength(5);
    for (const span of spans) {
      const svg = span.querySelector("svg");
      expect(svg?.getAttribute("shape-rendering")).toBe("crispEdges");
      expect(svg?.getAttribute("width")).toBe("22");
    }
    expect(root.querySelector(".settings-overlay-glyph svg")?.getAttribute("shape-rendering")).toBe("crispEdges");
    const text = root.querySelector(".settings-overlay")!.textContent ?? "";
    expect(text).not.toContain("\u{1F9E0}");
    expect(text).not.toContain("\u{1F4E4}");
    expect(viewGlyph("robot-wrangler")).toBe("\u{1F916}");
  });

  it("lists the same pages whatever the feature toggles are — no toggle adds or removes a settings page", async () => {
    stubApi(["sourcevision.ask", "rex.placementDraft"]);
    await mount(overlay("robot-wrangler"));
    expect(items()).toEqual(["Robot Wrangler", "Project", "Workflow", "Workspaces", "Commands"]);
  });

  it("switches pages and closes with the ✕ or Escape", async () => {
    const onNavigate = vi.fn();
    const onClose = vi.fn();
    await mount(overlay("workflow", onNavigate, onClose));
    expect(root.querySelector(".settings-overlay-item.active")?.textContent).toContain("Workflow");
    act(() => { (root.querySelectorAll<HTMLButtonElement>(".settings-overlay-item")[0]).click(); });
    expect(onNavigate).toHaveBeenCalledWith("robot-wrangler");
    act(() => { root.querySelector<HTMLButtonElement>(".settings-overlay-close")!.click(); });
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
