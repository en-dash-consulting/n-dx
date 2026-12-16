/**
 * `GET /api/live-work` — the work a restart of this server would cut off.
 *
 * `ndx start` replaces a hub that is older than itself, and stopping the hub
 * stops every project server it supervises. Before it does, it asks each
 * server, through the hub, what is live on it, and defers the replacement
 * while anything is. The hub's own `GET /api/hub/live-work` sums the same
 * answers across every project, for the desktop app's quiet-moment update.
 *
 * - `mcpSessions`: MCP sessions open on `/mcp/rex` and `/mcp/sourcevision`
 *   and used within their idle TTL;
 * - `mcp`: the same sessions across both endpoints as `open`, and as `active`
 *   those with a request in flight or one in the last two minutes
 *   (`MCP_ACTIVE_WINDOW_MS`). A client that is merely connected is open, not
 *   active: it re-initializes when its session is gone;
 * - `sidecarTurns`: Sidecar turns in progress — `worktree` for this
 *   project's own sessions, `hub` for the hub-scope session when this server
 *   hosts it;
 * - `runs`: dashboard-started agent runs, single-task and epic-by-epic,
 *   including one between its checks and its spawn;
 * - `pausedRuns`: dashboard loops that stopped for the hub's update hold and
 *   that the hub has not acknowledged queuing yet;
 * - `commands`: dashboard-started commands — analyze, refresh, plan, CI,
 *   reshape, recommend, self-heal, init and a Sidecar's command.
 *
 * A run started in a terminal is not this server's child and is not here;
 * `ndx start` reads hench's locks on disk for those.
 *
 * @module web/server/routes-live-work
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { mcpActivity, mcpSessionCounts } from "./routes-mcp.js";
import { sidecarTurnsInFlight } from "./sidecar/session-registry.js";
import { dashboardRunsInFlight, untakenHeldExecutions } from "./routes-hench.js";
import { rexExecutionsInFlight } from "./routes-rex/index.js";
import { commandJobsInFlight } from "./routes-commands.js";
import { rexAnalyzeJobStatus } from "./routes-rex-analysis.js";

const LIVE_WORK_PATH = "/api/live-work";

/** What `GET /api/live-work` answers. */
export interface LiveWorkReport {
  mcpSessions: { rex: number; sourcevision: number };
  mcp: { open: number; active: number };
  sidecarTurns: { worktree: number; hub: number };
  runs: number;
  commands: number;
  pausedRuns: number;
}

/** The live work in this process. */
export function liveWorkReport(): LiveWorkReport {
  return {
    mcpSessions: mcpSessionCounts(),
    mcp: mcpActivity(),
    sidecarTurns: sidecarTurnsInFlight(),
    runs: dashboardRunsInFlight() + rexExecutionsInFlight(),
    commands: commandJobsInFlight() + (rexAnalyzeJobStatus().running ? 1 : 0),
    pausedRuns: untakenHeldExecutions(),
  };
}

/** Handle `GET /api/live-work`; false for any other request. */
export function handleLiveWorkRoute(req: IncomingMessage, res: ServerResponse): boolean {
  const path = (req.url ?? "/").split("?")[0];
  if (path !== LIVE_WORK_PATH || (req.method || "GET") !== "GET") return false;
  res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(liveWorkReport()));
  return true;
}
