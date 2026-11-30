/**
 * Data sources more than one statistics view reads, named once so every
 * reader shares one cached fetch (hooks/use-shared-fetch.ts). The dashboard's
 * own two sources live beside `useDashboardData` in rex-dashboard.ts.
 *
 * @module viewer/views/shared-sources
 */

import type { SharedSource } from "../hooks/index.js";

/** Run lists move when a run file is written or a run starts. */
const RUN_FRAMES = ["hench:run-changed", "hench:run-appended"] as const;

/** `GET /api/hench/runs?scope=repo` — the Runs view and the Tune tile's outcomes. */
export const REPO_RUNS_SOURCE: SharedSource<{ runs?: unknown[] }> = {
  key: "hench:runs:repo",
  invalidateOn: RUN_FRAMES,
  fetch: async () => {
    let res: Response;
    try {
      // scope=repo: runs from every worktree of the repository, each tagged
      // with the worktree it was recorded in.
      res = await fetch("/api/hench/runs?scope=repo");
    } catch {
      throw new Error("Could not fetch runs. Is the server running?");
    }
    if (!res.ok) throw new Error(`Failed to load runs (${res.status})`);
    return (await res.json()) as { runs?: unknown[] };
  },
};

/** `GET /api/token/utilization?period=day` — the Spend tile's summary. Runs spend tokens. */
export const DAILY_SPEND_SOURCE: SharedSource<unknown> = {
  key: "token:utilization:day",
  invalidateOn: RUN_FRAMES,
  fetch: async () => {
    const res = await fetch("/api/token/utilization?period=day");
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  },
};
