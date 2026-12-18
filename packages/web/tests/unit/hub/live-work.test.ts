import { describe, expect, it } from "vitest";
import { collectLiveWork, parseProjectLiveWork, type ProjectLiveWork } from "../../../src/hub/live-work.js";
import type { ProjectView } from "../../../src/hub/project-view.js";
import type { ChildState } from "../../../src/hub/children.js";

/**
 * How the hub sums each project server's `/api/live-work` into one answer, and
 * when that answer may say quiet. The routes and real servers are exercised in
 * tests/integration/hub-hold-live-work.test.ts.
 */

function project(id: string, port: number | null, state: ChildState = "healthy"): ProjectView {
  return {
    id,
    name: id,
    repoRoot: `/repos/${id}`,
    worktrees: [`/repos/${id}`],
    port: port ?? undefined,
    pid: null,
    lastSeen: "2026-12-15T00:00:00.000Z",
    ndxBin: "",
    status: { state, pid: null, port, attached: false, respawns: 0, lastHealthAt: null, lastError: null },
  } as unknown as ProjectView;
}

const IDLE: ProjectLiveWork = { runs: 0, commands: 0, mcp: { open: 0, active: 0 }, sidecarTurns: 0, pausedRuns: 0 };

function reader(byPort: Record<number, ProjectLiveWork | null>) {
  return async (port: number) => byPort[port] ?? null;
}

describe("collectLiveWork", () => {
  it("is quiet when every server is idle and readable, and connected MCP clients do not block", async () => {
    const result = await collectLiveWork({
      projects: [project("a", 1), project("b", 2)],
      startsInFlight: () => 0,
      holder: () => "app",
      read: reader({ 1: IDLE, 2: { ...IDLE, mcp: { open: 3, active: 0 } } }),
    });
    expect(result).toEqual({
      quiet: true,
      held: true,
      holder: "app",
      runs: 0,
      pausedRuns: 0,
      forwarding: 0,
      commands: 0,
      mcpSessions: { open: 3, active: 0 },
      sidecarTurns: 0,
      unchecked: [],
    });
  });

  it("sums runs, commands, turns and MCP activity across projects, and any of them is not quiet", async () => {
    const result = await collectLiveWork({
      projects: [project("a", 1), project("b", 2)],
      startsInFlight: () => 0,
      holder: () => null,
      read: reader({
        1: { runs: 1, commands: 0, mcp: { open: 1, active: 1 }, sidecarTurns: 0, pausedRuns: 0 },
        2: { runs: 1, commands: 2, mcp: { open: 2, active: 0 }, sidecarTurns: 1, pausedRuns: 0 },
      }),
    });
    expect(result).toMatchObject({ quiet: false, runs: 2, commands: 2, mcpSessions: { open: 3, active: 1 }, sidecarTurns: 1 });

    for (const busy of [
      { ...IDLE, runs: 1 },
      { ...IDLE, commands: 1 },
      { ...IDLE, sidecarTurns: 1 },
      { ...IDLE, mcp: { open: 1, active: 1 } },
    ]) {
      const one = await collectLiveWork({ projects: [project("a", 1)], startsInFlight: () => 0, holder: () => "app", read: reader({ 1: busy }) });
      expect(one.quiet).toBe(false);
    }
  });

  it("is not quiet while a loop paused by the hold has not reached the hub's queue", async () => {
    const result = await collectLiveWork({
      projects: [project("a", 1), project("b", 2)],
      startsInFlight: () => 0,
      holder: () => "app",
      read: reader({ 1: IDLE, 2: { ...IDLE, pausedRuns: 1 } }),
    });
    expect(result).toMatchObject({ quiet: false, runs: 0, pausedRuns: 1 });
  });

  it("is not quiet while a request the hub forwarded is unanswered", async () => {
    const result = await collectLiveWork({
      projects: [project("a", 1)],
      startsInFlight: () => 0,
      holder: () => "app",
      forwarding: () => 1,
      read: reader({ 1: IDLE }),
    });
    expect(result).toMatchObject({ quiet: false, forwarding: 1 });
  });

  it("puts a server it cannot read in unchecked, which is never quiet", async () => {
    const result = await collectLiveWork({
      projects: [project("a", 1), project("b", 2), project("starting", null, "starting")],
      startsInFlight: () => 0,
      holder: () => "app",
      read: reader({ 1: IDLE, 2: null }),
    });
    expect(result.unchecked).toEqual(["b", "starting"]);
    expect(result.quiet).toBe(false);
  });

  it("skips a project whose server is stopped: nothing there can be cut off", async () => {
    const result = await collectLiveWork({
      projects: [project("a", 1, "stopped")],
      startsInFlight: () => 0,
      holder: () => "app",
      read: async () => { throw new Error("must not be asked"); },
    });
    expect(result).toMatchObject({ quiet: true, unchecked: [] });
  });

  it("counts a start still on its way to its server, read before the servers are asked", async () => {
    // The start is in flight when the hub looks, and has been answered by the
    // time its server is asked — but the server was asked a moment before the
    // request reached it, so only the gate's count sees it.
    let inFlight = 1;
    const result = await collectLiveWork({
      projects: [project("a", 1)],
      startsInFlight: () => inFlight,
      holder: () => "app",
      read: async () => {
        inFlight = 0;
        return IDLE;
      },
    });
    expect(result).toMatchObject({ quiet: false, runs: 1 });
  });

  it("counts a start that began while the servers were being asked", async () => {
    let inFlight = 0;
    const result = await collectLiveWork({
      projects: [project("a", 1)],
      startsInFlight: () => inFlight,
      holder: () => null,
      read: async () => {
        inFlight = 1;
        return IDLE;
      },
    });
    expect(result).toMatchObject({ quiet: false, runs: 1 });
  });

  it("is not quiet when a request forwarded as the servers were asked reached one after it answered idle", async () => {
    // Second review of #1206: a POST passed the proxy just before the seal.
    // Project A answers idle; the request then reaches A and is answered
    // while B is still being asked, so the count is back to 0 at the end.
    let forwarding = 1;
    let releaseB!: () => void;
    const bAsked = new Promise<void>((resolve) => { releaseB = resolve; });
    const pending = collectLiveWork({
      projects: [project("a", 1), project("b", 2)],
      startsInFlight: () => 0,
      holder: () => "app",
      forwarding: () => forwarding,
      read: async (port) => {
        if (port === 2) await bAsked;
        return IDLE;
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    forwarding = 0;
    releaseB();
    expect(await pending).toMatchObject({ quiet: false, forwarding: 1 });
  });

  it("is not quiet when a request is forwarded while the servers are asked", async () => {
    let forwarding = 0;
    const result = await collectLiveWork({
      projects: [project("a", 1)],
      startsInFlight: () => 0,
      holder: () => "app",
      forwarding: () => forwarding,
      read: async () => {
        forwarding = 1;
        return IDLE;
      },
    });
    expect(result).toMatchObject({ quiet: false, forwarding: 1 });
  });
});

describe("parseProjectLiveWork", () => {
  it("reads a current server's answer, adding both kinds of Sidecar turn", () => {
    expect(parseProjectLiveWork({
      mcpSessions: { rex: 1, sourcevision: 0 },
      mcp: { open: 1, active: 1 },
      sidecarTurns: { worktree: 1, hub: 1 },
      runs: 2,
      commands: 1,
    })).toEqual({ runs: 2, commands: 1, mcp: { open: 1, active: 1 }, sidecarTurns: 2, pausedRuns: 0 });
  });

  it("reads the paused runs a server has not handed over", () => {
    expect(parseProjectLiveWork({
      mcp: { open: 0, active: 0 },
      sidecarTurns: { worktree: 0, hub: 0 },
      runs: 0,
      commands: 0,
      pausedRuns: 2,
    })?.pausedRuns).toBe(2);
  });

  it("refuses an older server's answer, which cannot say what runs, rather than reading it as idle", () => {
    expect(parseProjectLiveWork({ mcpSessions: { rex: 0, sourcevision: 0 }, sidecarTurns: { worktree: 0, hub: 0 } })).toBeNull();
    expect(parseProjectLiveWork(null)).toBeNull();
    expect(parseProjectLiveWork({ runs: -1, commands: 0, mcp: { open: 0, active: 0 }, sidecarTurns: { worktree: 0, hub: 0 } })).toBeNull();
  });
});
