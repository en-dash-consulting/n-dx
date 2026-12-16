import { describe, expect, it } from "vitest";

import type { HubResponse } from "../../src/main/hub-client.js";
import { Monitor, VISIBLE_POLL_MS, type MonitorSource } from "../../src/main/monitor.js";
import type { MonitorModel } from "../../src/shared/monitor-model.js";
import type { HubProject } from "../../src/shared/sidebar-model.js";

const PROJECTS: HubProject[] = [
  { id: "alpha", name: "alpha", repoRoot: "/a", worktrees: ["/a"], state: "healthy" },
  { id: "beta", name: "beta", repoRoot: "/b", worktrees: ["/b"], state: "healthy" },
  { id: "gamma", name: "gamma", repoRoot: "/g", worktrees: ["/g"], state: "stopped" },
];

const run = (runId: string) => ({ runId, taskId: "t", taskTitle: "T", status: "running", worktree: { key: "k", isAnchor: true }, stale: false, liveness: "live" });
const QUEUE: HubResponse = { status: 200, body: { entries: [], dropped: [], running: 0, limits: { maxSessions: 2 }, memoryPaused: false } };

class FakeSource implements MonitorSource {
  liveCalls: string[] = [];
  queueCalls = 0;
  answers = new Map<string, HubResponse>();
  queue(): Promise<HubResponse> {
    this.queueCalls += 1;
    return Promise.resolve(QUEUE);
  }
  live(projectId: string): Promise<HubResponse> {
    this.liveCalls.push(projectId);
    return Promise.resolve(this.answers.get(projectId) ?? { status: 0, body: null });
  }
}

function setup() {
  let now = 1_000_000;
  const published: MonitorModel[] = [];
  const monitor = new Monitor({ onUpdate: (m) => published.push(m), now: () => now });
  const source = new FakeSource();
  source.answers.set("alpha", { status: 200, body: { runs: [run("r1")], recent: [] } });
  monitor.setInventory(PROJECTS, new Map());
  return { monitor, source, published, advance: (ms: number) => (now += ms) };
}

describe("Monitor", () => {
  it("reads the queue once and each healthy project's live once; a failing project is unavailable while the others render", async () => {
    const { monitor, source } = setup();
    monitor.setSource(source);
    const model = await monitor.poll();
    monitor.stop();
    expect(source.queueCalls).toBe(1);
    // gamma is stopped: not read.
    expect(source.liveCalls.sort()).toEqual(["alpha", "beta"]);
    expect(model?.counts.active).toBe(1);
    expect(model?.repos.map((r) => [r.id, r.status])).toEqual([
      ["alpha", "online"],
      ["beta", "unavailable"],
      ["gamma", "unavailable"],
    ]);
    expect(model?.repos[1].error).toBe("Its server did not answer (refused or timed out).");
  });

  it("backs a failing project off exponentially, then reads it again once it is due", async () => {
    const { monitor, source, advance } = setup();
    monitor.setSource(source);
    await monitor.poll();
    const betaReads = () => source.liveCalls.filter((id) => id === "beta").length;
    expect(betaReads()).toBe(1);

    await monitor.poll();
    expect(betaReads()).toBe(1); // still backing off; its last error is reused

    advance(VISIBLE_POLL_MS);
    source.answers.set("beta", { status: 500, body: null });
    await monitor.poll();
    expect(betaReads()).toBe(2);

    advance(VISIBLE_POLL_MS); // second failure doubled the wait
    await monitor.poll();
    expect(betaReads()).toBe(2);

    advance(VISIBLE_POLL_MS);
    source.answers.set("beta", { status: 200, body: { runs: [run("r2")], recent: [] } });
    const model = await monitor.poll();
    monitor.stop();
    expect(betaReads()).toBe(3);
    expect(model?.repos.find((r) => r.id === "beta")?.status).toBe("online");
    expect(model?.counts.active).toBe(2);
  });

  it("drops a round whose hub was replaced while it ran", async () => {
    const { monitor, source, published } = setup();
    monitor.setSource(source);
    const round = monitor.poll();
    monitor.setSource(null);
    expect(await round).toBeNull();
    expect(published).toEqual([]);
  });
});
