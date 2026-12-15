// @vitest-environment jsdom
/**
 * The Runs page before any run is recorded shows a dashboard run's live
 * progress, and a run that hench stopped because n-dx's config changed since
 * the last run (`configChanged` on the execution state) offers Accept changes
 * under "Failed to start" (c5a4d4c3, decision D2).
 *
 * @see packages/web/src/viewer/views/hench-runs.ts — the empty state
 * @see packages/web/tests/integration/server/routes-hench-run-config-refusal.test.ts — where the state gets `configChanged`
 */

import { describe, it, expect, afterEach, vi } from "vitest";
import { h } from "preact";
import { act } from "preact/test-utils";
import { renderToDiv, cleanupRenderedDiv } from "../../helpers/preact-test-support.js";

const live = vi.hoisted(() => ({ onProgress: null as ((state: unknown) => void) | null }));
vi.mock("../../../src/viewer/hooks/use-hench-runs-live-refresh.js", () => ({
  useHenchRunsLiveRefresh: (_refresh: () => void, onProgress?: (state: unknown) => void) => {
    live.onProgress = onProgress ?? null;
  },
}));
vi.mock("../../../src/viewer/hooks/use-polling.js", () => ({ usePolling: () => {} }));

import { HenchRunsView } from "../../../src/viewer/views/hench-runs.js";

let root: HTMLDivElement | undefined;
const posts: string[] = [];

afterEach(() => {
  if (root) cleanupRenderedDiv(root);
  root = undefined;
  document.body.innerHTML = "";
  posts.length = 0;
  vi.unstubAllGlobals();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

function stubApi(): void {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    if (method !== "GET") posts.push(`${method} ${url}`);
    const body = url.startsWith("/api/hench/runs")
      ? { runs: [] }
      : url === "/api/rex/dashboard"
        ? { nextTask: { id: "t-1", title: "Next task", status: "pending", itemType: "task" } }
        : url === "/api/hench/config/accept"
          ? { accepted: [".mcp.json"], remaining: [] }
          : {};
    return { ok: true, status: 200, json: async () => body };
  }));
}

const failedState = (extra: Record<string, unknown> = {}) => ({
  taskId: "t-1", taskTitle: "Next task", runId: "exec-1", status: "failed",
  startedAt: "2026-11-29T10:00:00.000Z", finishedAt: "2026-11-29T10:00:05.000Z",
  error: "n-dx's own config changed after the last run ended, and no n-dx command made the change: .mcp.json.",
  ...extra,
});

describe("Runs empty state: a run stopped on changed config", () => {
  it("offers Accept changes under the failure, and says Start again once accepted", async () => {
    stubApi();
    root = renderToDiv(h(HenchRunsView, {}));
    await settle();
    expect(live.onProgress).toBeInstanceOf(Function);

    await act(async () => { live.onProgress!(failedState({ configChanged: { paths: [".mcp.json"] } })); });
    await settle();

    expect(root.querySelector(".hench-empty-live-error")!.textContent).toContain("n-dx's own config changed");
    expect(Array.from(root.querySelectorAll(".config-changed-list li")).map((li) => li.textContent)).toEqual([".mcp.json"]);

    await act(async () => { root!.querySelector<HTMLButtonElement>(".config-changed-accept-btn")!.click(); });
    await settle();

    expect(posts).toEqual(["POST /api/hench/config/accept"]);
    expect(root.querySelector(".config-changed-accept-btn")).toBeNull();
    expect(root.textContent).toContain("Accepted .mcp.json as reviewed. Start again to run.");
  });

  it("offers nothing for another failure", async () => {
    stubApi();
    root = renderToDiv(h(HenchRunsView, {}));
    await settle();
    await act(async () => { live.onProgress!(failedState({ error: "auth failed" })); });
    await settle();
    expect(root.querySelector(".hench-empty-live-error")!.textContent).toContain("auth failed");
    expect(root.querySelector(".config-changed-accept-btn")).toBeNull();
  });
});
