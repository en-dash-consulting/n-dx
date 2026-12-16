import { describe, expect, it } from "vitest";
import {
  LIVE_HUB_PORT,
  STALE_AFTER_MS,
  buildFixtureRuns,
  buildRunRecord,
  heartbeatRunIds,
  isInside,
  killablePids,
  launchCommand,
  ownerTag,
  parseArgs,
  parseState,
  serializeState,
  type FixtureState,
} from "../../scripts/fixture-workspace.mjs";

const NOW = Date.parse("2026-12-15T12:00:00.000Z");
const task = (id: string) => ({ id, title: `Task ${id}` });
const runs = buildFixtureRuns({
  now: NOW,
  where: {
    alpha: { root: "/f/alpha", branch: "main" },
    queue: { root: "/f/alpha-queue", branch: "feat/queue" },
    beta: { root: "/f/beta", branch: "main" },
  },
  tasks: { alpha: task("a1"), queue: task("a2"), beta: task("b1"), betaFailed: task("b2") },
  pids: { anchor: 101, worktree: 102, stale: 103 },
});
const byId = (id: string) => runs.find((r) => r.record.id === id)!;

describe("parseArgs", () => {
  it("reads both option forms", () => {
    expect(parseArgs(["up", "--dir", "/t", "--port=4100"])).toEqual({ command: "up", dir: "/t", port: 4100 });
    expect(parseArgs(["down", "--dir=/t"])).toEqual({ command: "down", dir: "/t", port: undefined });
  });
  it("ignores the owner tag a spawned ticker carries", () => {
    expect(parseArgs(["tick", "--dir=/t", `${ownerTag("/t")}`])).toEqual({ command: "tick", dir: "/t", port: undefined });
  });
  it("never accepts the live hub's port", () => {
    expect(() => parseArgs(["up", `--port=${LIVE_HUB_PORT}`])).toThrow(/live hub/);
  });
  it.each([["bogus"], ["up", "--nope=1"], ["up", "--port=x"], ["up", "stray"], ["up", "--dir"]])("rejects %j", (...argv) => {
    expect(() => parseArgs(argv)).toThrow();
  });
});

describe("run records", () => {
  it("omits pid and host for a run that never had a process", () => {
    const record = buildRunRecord({ id: "r", taskId: "t", taskTitle: "T", status: "failed", startedAt: "s", finishedAt: "f" });
    expect(record).not.toHaveProperty("pid");
    expect(record).not.toHaveProperty("host");
    expect(record.finishedAt).toBe("f");
  });

  it("has two fresh running runs, one stale running run and one recent failure", () => {
    const age = (id: string) => NOW - Date.parse(byId(id).record.lastActivityAt as string);
    expect(age("fixture-alpha-anchor")).toBeLessThan(STALE_AFTER_MS);
    expect(age("fixture-queue-worktree")).toBeLessThan(STALE_AFTER_MS);
    expect(age("fixture-beta-stale")).toBeGreaterThan(STALE_AFTER_MS);
    expect(byId("fixture-beta-stale").record.status).toBe("running");
    const failed = byId("fixture-beta-failed").record;
    expect(failed.status).toBe("failed");
    expect(NOW - Date.parse(failed.finishedAt as string)).toBeLessThan(10 * 60_000);
  });

  it("places the worktree run in the feat/queue checkout and the rest in their anchors", () => {
    expect(byId("fixture-queue-worktree")).toMatchObject({ project: "alpha", root: "/f/alpha-queue" });
    expect(byId("fixture-queue-worktree").record).toMatchObject({ branch: "feat/queue", worktreeRoot: "/f/alpha-queue" });
    expect(byId("fixture-alpha-anchor").root).toBe("/f/alpha");
    expect(byId("fixture-beta-stale").root).toBe("/f/beta");
  });

  it("gives every live run its own sleeper pid", () => {
    expect(runs.filter((r) => r.record.status === "running").map((r) => r.record.pid)).toEqual([101, 102, 103]);
  });

  it("keeps only the two fresh runs on the heartbeat", () => {
    expect(heartbeatRunIds(runs)).toEqual(["fixture-alpha-anchor", "fixture-queue-worktree"]);
  });
});

describe("state file", () => {
  const state: FixtureState = { dir: "/t/fx", ndxHome: "/t/fx/ndx-home", port: 4100, pids: [{ role: "hub", pid: 4242 }] };

  it("round-trips", () => {
    expect(parseState(serializeState(state))).toMatchObject(state);
  });
  it("refuses a file that is not a fixture state, or names the live hub's port", () => {
    expect(() => parseState("{")).toThrow(/JSON/);
    expect(() => parseState(JSON.stringify({ dir: "/x", ndxHome: "/x", port: 1 }))).toThrow(/Not an n-dx/);
    expect(() => parseState(serializeState({ ...state, port: LIVE_HUB_PORT }))).toThrow(/live hub/);
    expect(() => parseState(serializeState({ ...state, pids: [{ role: "x", pid: 1 }] }))).toThrow(/malformed/);
  });
  it("prints the desktop launch command", () => {
    expect(launchCommand(state)).toBe("NDX_HOME=/t/fx/ndx-home NDX_DESKTOP_HUB_PORT=4100 pnpm desktop");
  });
});

describe("down safety", () => {
  const state: FixtureState = {
    dir: "/t/fx",
    ndxHome: "/t/fx/ndx-home",
    port: 4100,
    pids: [{ role: "hub", pid: 1000 }, { role: "ticker", pid: 1001 }, { role: "sleeper-stale", pid: 1002 }],
  };
  it("signals only pids whose command line still names the fixture (the hub is recorded by its own pid file)", () => {
    const lines: Record<number, string> = { 1001: `node x ${ownerTag("/t/fx")}`, 1002: "/usr/bin/vim notes.txt" };
    expect(killablePids(state, (pid) => lines[pid] ?? null).map((p) => p.pid)).toEqual([1000, 1001]);
  });
  it("tells nested from outside paths", () => {
    expect(isInside("/t", "/t/fx")).toBe(true);
    expect(isInside("/t", "/t")).toBe(false);
    expect(isInside("/t", "/tother/fx")).toBe(false);
  });
});
