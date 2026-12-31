/**
 * The global monitor's aggregator: polls the hub queue and each reachable
 * project's `/api/live`, and hands {@link buildMonitor}'s model to the shell.
 *
 * Read-only GETs through {@link HubClient}; the token never leaves it.
 * Polling is bounded: {@link VISIBLE_POLL_MS} while a monitor view shows,
 * {@link HIDDEN_POLL_MS} otherwise (the sidebar counts still need it), one
 * poll in flight at a time, a per-request timeout, and exponential backoff
 * for a project that keeps failing. A failing project is reported
 * unavailable with its error; the others keep rendering.
 */

import type { HubResponse } from "./hub-client.js";
import {
  buildMonitor,
  parseLiveAnswer,
  parseQueueAnswer,
  type LiveResult,
  type MonitorModel,
  type QueueResult,
} from "../shared/monitor-model.js";
import type { HubProject, WorkspacesByProject } from "../shared/sidebar-model.js";

export const VISIBLE_POLL_MS = 4_000;
export const HIDDEN_POLL_MS = 15_000;
export const REQUEST_TIMEOUT_MS = 3_000;
export const MAX_PROJECT_BACKOFF_MS = 60_000;

/** How long a project is not asked again after this many failed reads in a row. */
export function retryDelay(failures: number): number {
  return Math.min(VISIBLE_POLL_MS * 2 ** (failures - 1), MAX_PROJECT_BACKOFF_MS);
}

/** The reads the monitor makes; `HubClient` in the app, a fake in tests. */
export interface MonitorSource {
  queue(timeoutMs: number): Promise<HubResponse>;
  live(projectId: string, timeoutMs: number): Promise<HubResponse>;
}

export interface MonitorOptions {
  onUpdate: (model: MonitorModel) => void;
  now?: () => number;
}

interface Backoff {
  failures: number;
  /** No request before this time. */
  nextAt: number;
  last: LiveResult;
}

/** Why an answer is no answer, in words. */
export function answerError(response: HubResponse, what: string): string {
  if (response.status === 0) return `${what} did not answer (refused or timed out).`;
  if (response.status !== 200) return `${what} answered HTTP ${response.status}.`;
  return `${what} sent an answer the app does not understand.`;
}

export class Monitor {
  readonly #onUpdate: (model: MonitorModel) => void;
  readonly #now: () => number;
  #source: MonitorSource | null = null;
  #projects: readonly HubProject[] = [];
  #workspaces: WorkspacesByProject = new Map();
  #visible = false;
  #timer: NodeJS.Timeout | null = null;
  #inFlight: Promise<MonitorModel | null> | null = null;
  #backoff = new Map<string, Backoff>();
  #stopped = false;

  constructor(opts: MonitorOptions) {
    this.#onUpdate = opts.onUpdate;
    this.#now = opts.now ?? Date.now;
  }

  /** The hub to read, or null while disconnected (polling pauses). A new hub forgets every backoff. */
  setSource(source: MonitorSource | null): void {
    if (source === this.#source) return;
    this.#source = source;
    this.#backoff.clear();
    if (source) this.pollNow();
    else this.#clearTimer();
  }

  /** The hub's project inventory and each project's worktrees, as the sidebar last read them. */
  setInventory(projects: readonly HubProject[], workspaces: WorkspacesByProject): void {
    this.#projects = projects;
    this.#workspaces = workspaces;
  }

  setVisible(visible: boolean): void {
    if (visible === this.#visible) return;
    this.#visible = visible;
    // Becoming visible reads at once; becoming hidden lets the next poll take the slower pace.
    if (visible) this.pollNow();
  }

  /** Read now (window focus, hub reconnect, a view opening). */
  pollNow(): void {
    if (!this.#source || this.#stopped) return;
    this.#clearTimer();
    void this.poll();
  }

  stop(): void {
    this.#stopped = true;
    this.#clearTimer();
  }

  /** One round. Resolves to the model it published, or null when it published none. */
  poll(): Promise<MonitorModel | null> {
    if (this.#inFlight) return this.#inFlight;
    this.#inFlight = this.#round().finally(() => {
      this.#inFlight = null;
      this.#schedule();
    });
    return this.#inFlight;
  }

  async #round(): Promise<MonitorModel | null> {
    const source = this.#source;
    if (!source) return null;
    const projects = this.#projects;
    const workspaces = this.#workspaces;
    const started = this.#now();

    const live = new Map<string, LiveResult>();
    const reads = projects
      .filter((p) => p.state === "healthy")
      .map(async (project) => {
        const held = this.#backoff.get(project.id);
        if (held && started < held.nextAt) {
          live.set(project.id, held.last);
          return;
        }
        const response = await source.live(project.id, REQUEST_TIMEOUT_MS);
        const parsed = response.status === 200 ? parseLiveAnswer(response.body) : null;
        if (parsed) {
          this.#backoff.delete(project.id);
          live.set(project.id, { ok: true, live: parsed });
          return;
        }
        const failures = (held?.failures ?? 0) + 1;
        const last: LiveResult = { ok: false, error: answerError(response, "Its server") };
        this.#backoff.set(project.id, { failures, nextAt: this.#now() + retryDelay(failures), last });
        live.set(project.id, last);
      });
    const queueRead = source.queue(REQUEST_TIMEOUT_MS).then((response): QueueResult => {
      const parsed = response.status === 200 ? parseQueueAnswer(response.body) : null;
      return parsed ? { ok: true, queue: parsed } : { ok: false, error: answerError(response, "The hub queue") };
    });
    const [queue] = await Promise.all([queueRead, ...reads]);
    // The hub changed under this round: its answers describe the old one.
    if (source !== this.#source || this.#stopped) return null;

    const model = buildMonitor({ now: this.#now(), projects, workspaces, live, queue });
    this.#onUpdate(model);
    return model;
  }

  #schedule(): void {
    this.#clearTimer();
    if (!this.#source || this.#stopped) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.poll();
    }, this.#visible ? VISIBLE_POLL_MS : HIDDEN_POLL_MS);
  }

  #clearTimer(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }
}
