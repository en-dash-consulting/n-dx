// @vitest-environment jsdom
/**
 * Live's Ready next: with `hench.readyNext` on, the side column shows each
 * lane's command and reasons; with it off Live lists no upcoming tasks (Up
 * next lives on Work › Now) and the plan is never requested.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { LiveView } from "../../../src/viewer/views/live.js";
import type { NavigateTo } from "../../../src/viewer/types.js";

const PLAN = {
  lanes: [{
    command: "ndx work --task=t1 --auto . && ndx work --task=t2 --auto .",
    changeId: "c1",
    tasks: [
      { id: "t1", title: "First task", reason: "lane 1, step 1 of 2: change c1, tier standard" },
      { id: "t2", title: "Second task", reason: "lane 1, step 2 of 2: change c1, tier light, after t1" },
    ],
  }],
  excluded: [{ id: "t3", title: "Migrate it", reason: "tagged migration: cold-only, run it on its own" }],
  activeRuns: 0,
  runLimit: 3,
  summary: "1 lane for 3 free run slots (0 active of 3).",
};

const SNAPSHOT = {
  generatedAt: new Date().toISOString(),
  runs: [], jobs: [],
  queue: { next: [{ id: "n1", title: "Next up", status: "pending", priority: "high", epicChain: [] }], starting: [] },
  machine: {
    slots: { scope: "repository", inUse: 0, max: 3, available: 3, queued: 0 },
    memory: { freeBytes: 8 * 1024 ** 3, availableBytes: 8 * 1024 ** 3, totalBytes: 16 * 1024 ** 3, pressure: "normal", floorBytes: 2 * 1024 ** 3, belowFloor: false },
    llm: { vendor: "claude", model: "sonnet" },
    worktrees: { total: 1, withLiveRun: 0 },
    spend: { todayUsd: 0, todayTokens: 0, inFlightUsd: 0, inFlightTokens: 0 },
  },
  recent: [],
  counts: { running: 0, stale: 0, jobs: 0 },
};

describe("Live Ready next", () => {
  let root: HTMLDivElement;
  let urls: string[];

  function stub(readyNext: boolean, plan: object = PLAN): void {
    vi.stubGlobal("WebSocket", class { onmessage = null; onopen = null; onclose = null; close() {} });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(String(url));
      // Live's Memory and Concurrency panels poll these; not under test here.
      if (String(url).startsWith("/api/hench/memory") || String(url).startsWith("/api/hench/concurrency")) {
        return { ok: false, status: 503, json: async () => ({}) };
      }
      const body = String(url).startsWith("/api/features")
        ? { toggles: [{ key: "hench.readyNext", enabled: readyNext }] }
        : String(url).includes("/api/live")
          ? SNAPSHOT
          : String(url).includes("/api/hench/plan-queue")
            ? plan
            : {};
      return { ok: true, status: 200, json: async () => body };
    }));
  }

  let navigateTo: ReturnType<typeof vi.fn<NavigateTo>>;

  async function mount(): Promise<void> {
    navigateTo = vi.fn<NavigateTo>();
    act(() => { render(h(LiveView, { navigateTo, analyzedAt: null, jobs: { refresh: vi.fn(async () => {}), operations: [] } as never }), root); });
    for (let i = 0; i < 5; i++) {
      await act(async () => { await new Promise<void>((r) => setTimeout(r, 0)); });
    }
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    urls = [];
  });

  afterEach(() => {
    render(null, root);
    root.remove();
    vi.unstubAllGlobals();
  });

  it("shows Ready next with each lane's command and reasons when on", async () => {
    stub(true);
    await mount();
    const side = root.querySelector(".live-side")!;
    expect(side.textContent).toContain("Ready next");
    expect(side.textContent).not.toContain("Up next");
    expect(root.querySelector(".live-ready-command")!.textContent).toBe(PLAN.lanes[0].command);
    expect(side.textContent).toContain("lane 1, step 2 of 2: change c1, tier light, after t1");
    expect(side.textContent).toContain("tagged migration: cold-only");
    expect(side.textContent).toContain(PLAN.summary);
    expect(side.textContent).toContain("Track 1");
    expect(side.textContent).toContain("Not in a track");
  });

  it("tells every lane after the first to run in its own worktree, and lane 1 nothing", async () => {
    stub(true, {
      ...PLAN,
      lanes: [
        { ...PLAN.lanes[0], ownWorktree: false },
        { command: "ndx work --task=t4 --auto .", changeId: "c2", ownWorktree: true, tasks: [{ id: "t4", title: "Other", reason: "lane 2, step 1 of 1" }] },
        { command: "ndx work --task=t5 --auto .", changeId: "c3", ownWorktree: true, tasks: [{ id: "t5", title: "Third", reason: "lane 3, step 1 of 1" }] },
      ],
    });
    await mount();
    const lanes = [...root.querySelectorAll(".live-ready-lane")];
    expect(lanes).toHaveLength(3);
    expect(lanes.map((l) => l.querySelector(".live-ready-worktree")?.textContent ?? null)).toEqual([
      null,
      expect.stringContaining("Run this track in its own worktree"),
      expect.stringContaining("Run this track in its own worktree"),
    ]);
  });

  it("says a lane whose command adds its own worktree can start beside the others, and shows that command whole", async () => {
    const command = 'git worktree add -b ndx/track-c2 "/w/track-c2" && ndx work --task=t4 --auto "/w/track-c2"';
    stub(true, {
      ...PLAN,
      lanes: [
        { ...PLAN.lanes[0], ownWorktree: false },
        { command, changeId: "c2", ownWorktree: true, worktree: { path: "/w/track-c2", branch: "ndx/track-c2", setup: "new" }, tasks: [{ id: "t4", title: "Other", reason: "lane 2, step 1 of 1" }] },
      ],
    });
    await mount();
    const lane = root.querySelectorAll(".live-ready-lane")[1];
    expect(lane.querySelector(".live-ready-worktree")?.textContent).toBe("Runs in a worktree of its own, which its command creates or reuses, so it can start beside the other tracks.");
    expect(lane.querySelector(".live-ready-command")?.textContent).toBe(command);
  });

  it("links each task title to its task", async () => {
    stub(true);
    await mount();
    const links = [...root.querySelectorAll<HTMLAnchorElement>(".live-ready a.live-queue-item")];
    expect(links.map((a) => a.textContent)).toEqual(["First task", "Second task", "Migrate it"]);
    for (const [i, id] of ["t1", "t2", "t3"].entries()) {
      act(() => { links[i].click(); });
      expect(navigateTo).toHaveBeenLastCalledWith("prd", { taskId: id });
    }
  });

  it("on a v1 PRD says Ready next plans v2 and names migrate, as a status note and not an alert", async () => {
    stub(true, { layout: "v1" });
    await mount();
    const ready = root.querySelector(".live-ready")!;
    const note = ready.querySelector('[role="status"]')!;
    expect(note.textContent).toBe("Ready next plans v2 PRDs (product/ and changes/); this project is still on v1. Run `n-dx migrate` to move it.");
    expect(note.classList.contains("live-muted")).toBe(true);
    expect(ready.querySelector('[role="alert"]')).toBeNull();
    expect(ready.querySelector(".live-ready-lanes")).toBeNull();
  });

  it("with no PRD says to set one up with init, as a status note and not an alert", async () => {
    stub(true, { layout: "none" });
    await mount();
    const ready = root.querySelector(".live-ready")!;
    const note = ready.querySelector('[role="status"]')!;
    expect(note.textContent).toBe("Ready next plans the project's PRD, and this project has none yet. Run `n-dx init` to set one up.");
    expect(note.classList.contains("live-muted")).toBe(true);
    expect(ready.querySelector('[role="alert"]')).toBeNull();
    expect(ready.querySelector(".live-ready-lanes")).toBeNull();
  });

  it("lists no upcoming tasks and never asks for the plan when off", async () => {
    stub(false);
    await mount();
    const side = root.querySelector(".live-side")!;
    expect(side.textContent).not.toContain("Up next");
    expect(side.textContent).not.toContain("Next up");
    expect(side.textContent).not.toContain("Ready next");
    expect(urls.some((u) => u.includes("/api/hench/plan-queue"))).toBe(false);
  });
});
