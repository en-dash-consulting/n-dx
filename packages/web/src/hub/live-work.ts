/**
 * `GET /api/hub/live-work` — whether stopping the hub now would end anything.
 *
 * The desktop app asks before it updates n-dx: an update restarts the hub,
 * and the hub's project servers with it. It holds new runs first
 * (`AdmissionGate.takeHold`), then waits for this to say `quiet`.
 *
 * Counted, across every project with a running server, from each server's
 * `GET /api/live-work`: dashboard runs (epic-by-epic included), dashboard
 * commands, Sidecar turns, and MCP sessions with a request in flight or one
 * in the last two minutes. An MCP client that is merely connected is reported
 * in `open` and does not block: it re-initializes when its session is gone.
 * A run started in a terminal is not the hub's child and is not counted.
 *
 * Two gaps are closed here rather than in the servers:
 *
 * - **A start still on its way.** A run the gate admitted, or a queued entry
 *   it is replaying, is invisible to its server until the request arrives.
 *   {@link AdmissionGate.startsInFlight} counts those until the server has
 *   answered, and it is read *before* the servers are asked: a start that
 *   finished in between was answered, so its server already counts it. It is
 *   read again after, for one that began meanwhile.
 * - **A loop that stopped for the hold.** It has exited, so it is not a run,
 *   and it reaches the hub's queue only at the next sweep. Each server says
 *   how many it holds that the hub has not acknowledged queuing
 *   (`pausedRuns`), and any is not quiet.
 * - **A request on its way.** Anything the proxy forwarded and the server has
 *   not answered (`forwarding`) may start work the server cannot report yet.
 *   Read before the servers are asked and again after, and either nonzero
 *   is not quiet: one answered in between may have reached its server after
 *   that server reported idle. The caller asks again for a quiet answer.
 * - **A server that cannot be read.** It goes in `unchecked`, and the answer
 *   is not quiet: "could not tell" is not "idle". A project whose server is
 *   stopped has nothing to end and is skipped.
 *
 * @module web/hub/live-work
 */

import type { ProjectView } from "./project-view.js";
import { loopbackUrl, tokenHeaders } from "./loopback.js";

/** One project server's answer, reduced to what the hub sums. */
export interface ProjectLiveWork {
  runs: number;
  commands: number;
  mcp: { open: number; active: number };
  sidecarTurns: number;
  /** Runs paused for the hold that the hub has not taken into its queue yet. */
  pausedRuns: number;
}

/** What `GET /api/hub/live-work` answers. */
export interface HubLiveWork {
  /** Nothing would be cut off, and every project could be read. */
  quiet: boolean;
  /** A hold is in force: no new run starts. */
  held: boolean;
  /** Who holds it, so `ndx hub stop --for-update` can tell its own hold from another's; null when none. */
  holder: string | null;
  runs: number;
  /**
   * Dashboard loops that stopped for the hold and have not reached the hub's
   * queue yet. Not quiet while any have: stopping now would lose them.
   */
  pausedRuns: number;
  /** Requests the hub has forwarded to a project server and not seen answered. */
  forwarding: number;
  commands: number;
  mcpSessions: { open: number; active: number };
  sidecarTurns: number;
  /** Ids of projects whose server has a port but could not be read. */
  unchecked: string[];
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * A server's `/api/live-work` body, or null when it lacks a field the sum
 * needs. A server too old to report runs and commands cannot be read as
 * idle, so it is unchecked rather than zero.
 */
export function parseProjectLiveWork(body: unknown): ProjectLiveWork | null {
  if (!isRecord(body)) return null;
  const { runs, commands, mcp, sidecarTurns } = body;
  if (!isCount(runs) || !isCount(commands)) return null;
  if (!isRecord(mcp) || !isCount(mcp.open) || !isCount(mcp.active)) return null;
  if (!isRecord(sidecarTurns) || !isCount(sidecarTurns.worktree) || !isCount(sidecarTurns.hub)) return null;
  return {
    runs,
    commands,
    mcp: { open: mcp.open, active: mcp.active },
    sidecarTurns: sidecarTurns.worktree + sidecarTurns.hub,
    // A server older than paused runs has none.
    pausedRuns: isCount(body.pausedRuns) ? body.pausedRuns : 0,
  };
}

/** Ask one project server what is live on it; null when it cannot be read. */
export async function fetchProjectLiveWork(
  port: number,
  token: string | null,
  timeoutMs = 3_000,
): Promise<ProjectLiveWork | null> {
  try {
    const res = await fetch(loopbackUrl(port, "/api/live-work"), {
      headers: tokenHeaders(token),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return parseProjectLiveWork(await res.json());
  } catch {
    return null;
  }
}

export interface CollectLiveWorkInput {
  projects: ProjectView[];
  /** Starts the servers may not count yet; read before any server is asked. */
  startsInFlight: () => number;
  /** Who holds new runs, or null. */
  holder: () => string | null;
  /** Requests forwarded to a project server and not yet answered; read before and after the servers. */
  forwarding?: () => number;
  read: (port: number) => Promise<ProjectLiveWork | null>;
}

/** Sum every project's live work into the hub's answer. */
export async function collectLiveWork(input: CollectLiveWorkInput): Promise<HubLiveWork> {
  const starting = input.startsInFlight();
  const forwardingBefore = input.forwarding?.() ?? 0;
  const total: HubLiveWork = {
    quiet: false,
    held: false,
    holder: null,
    runs: starting,
    pausedRuns: 0,
    forwarding: 0,
    commands: 0,
    mcpSessions: { open: 0, active: 0 },
    sidecarTurns: 0,
    unchecked: [],
  };
  const live = input.projects.filter((project) => project.status.state !== "stopped");
  const answers = await Promise.all(live.map(async (project) => {
    const port = project.status.port ?? project.port;
    return { id: project.id, work: typeof port === "number" ? await input.read(port) : null };
  }));
  for (const { id, work } of answers) {
    if (!work) {
      total.unchecked.push(id);
      continue;
    }
    total.runs += work.runs;
    total.commands += work.commands;
    total.mcpSessions.open += work.mcp.open;
    total.mcpSessions.active += work.mcp.active;
    total.sidecarTurns += work.sidecarTurns;
    total.pausedRuns += work.pausedRuns;
  }
  // A start that began while the servers were asked (only possible without a
  // hold) is counted too.
  total.runs += Math.max(0, input.startsInFlight() - starting);
  // Either side: a request forwarded before the servers were asked may have
  // reached one after it answered, and been answered before this read.
  total.forwarding = Math.max(forwardingBefore, input.forwarding?.() ?? 0);
  total.holder = input.holder();
  total.held = total.holder !== null;
  total.quiet = total.unchecked.length === 0
    && total.runs === 0
    && total.pausedRuns === 0
    && total.forwarding === 0
    && total.commands === 0
    && total.sidecarTurns === 0
    && total.mcpSessions.active === 0;
  return total;
}
