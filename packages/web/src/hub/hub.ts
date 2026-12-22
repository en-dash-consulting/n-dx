/**
 * The hub daemon — one process per user that owns 127.0.0.1:3117 and the
 * machine-wide concerns: which repositories are registered, one dashboard
 * server per repository, and (in later PRs) the home page and the `/p/:id/`
 * proxy. See the epic "0.7.0 / PR 8 · ndx hub daemon".
 *
 * This module is the composition root: it loads the registry, adopts or
 * respawns each project's server, serves `/api/hub/*`, proxies everything
 * else to a project server (proxy.ts), runs the health loop, and tears
 * everything down on `close()`. Route handling is in routes.ts and per-child
 * process control in children.ts.
 *
 * Orchestration rule: core's `web.js` will spawn this (`web hub`, PR 10). The
 * hub itself is web-package code and stays inside `src/hub/` — it imports
 * node built-ins, `src/shared/` (the base-path helpers it shares with the
 * viewer) and the exec helpers through `exec-gateway.ts`, nothing from
 * `src/server/` or `src/viewer/`.
 *
 * @module web/hub/hub
 */

import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { existsSync, mkdirSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { isPackageNamed, WEB_PACKAGE_ROOT } from "./build-identity.js";
import { ProjectSupervisor } from "./children.js";
import type { ChildStatus, SupervisorOptions } from "./children.js";
import { AdmissionGate, countProjectExecutions, redactQueueEntry, replayedRunFields } from "./admission.js";
import type { AdmissionHold, AdmissionLimits, ExecuteRefusal, PublicQueueSnapshot, QueueEntry, StartOutcome } from "./admission.js";
import {
  HUB_CONFIG_DEFAULTS,
  hubConfigPath,
  hubPidPath,
  readHubConfig,
  loadRegistryHealing,
  registryPath,
  removeHubPidFile,
  resolveHubHome,
  saveRegistry,
  writeHubPidFile,
} from "./registry.js";
import type { HealedRecord, HubConfigProblem, HubRegistry, ProjectRecord } from "./registry.js";
import { handleHubRoute, isAcceptableNdxBin } from "./routes.js";
import { bareResponse, handleProxyRequest, handleProxyUpgrade, handlePublicHubRequest, mountKeyAdmits, setFrameResponseHeaders } from "./proxy.js";
import { frameKeyUpgradeRefusal, guardFrameKeyRequest, guardHubRequest, isPublicOnlyHubRequest, upgradeRefusal } from "./request-guard.js";
import { answerOAuthCallback, type CallbackProjects } from "./oauth-callback.js";
import { CredentialStore, isRecord } from "../shared/index.js";
import { FrameKeys, parseKeyedPath } from "./frame-keys.js";
import type { FrameKeyOptions } from "./frame-keys.js";
import { NO_NDX_CLI, SidecarManager, ndxCliPlanner } from "./sidecars.js";
import { ndxCliLister } from "./extensions.js";
import type { ListExtensions } from "./extensions.js";
import type { SidecarManagerOptions } from "./sidecars.js";
import { HubSessionHostPicker } from "./session-host.js";
import type { ProjectRemoval, ProjectView, RegisterProjectInput, WorktreeRemoval } from "./project-view.js";
import type { HubHost } from "./hub-host.js";
import { proxiedTickPost, TrackerSyncClock } from "./tracker-sync.js";
import type { TrackerSyncClockOptions } from "./tracker-sync.js";
import { ensureAuthToken, removeUpdateHold, UPDATE_HOLD_FILENAME, writeUpdateHold } from "@n-dx/llm-client";
import { discardHubHandover, sha256Hex, takeHubHandover, writeHubHandover } from "./session-handover.js";
import type { HandedOverEpicRun } from "./session-handover.js";
import { collectLiveWork, fetchProjectLiveWork } from "./live-work.js";
import { acknowledgeHeldExecutions, exportPausedEpicRuns, HELD_LOST_ON_RESTART, restoreEpicRun, restoreHeldExecutions, resumeHeldEpicRuns, takeHeldExecutions } from "./held-runs.js";
import type { HeldRunEntry } from "./held-runs.js";
import type { HubLiveWork } from "./live-work.js";
import type { HandOverOutcome, HandOverRequest } from "./hub-host.js";
import { loopbackUrl, tokenHeaders } from "./loopback.js";

/** The port `hub.port` in the per-user config defaults to. */
export const DEFAULT_HUB_PORT = HUB_CONFIG_DEFAULTS.port;
const LOOPBACK_HOST = "127.0.0.1";

export interface HubOptions {
  /** Port to listen on. 0 asks the OS for a free one (tests). Default 3117. */
  port?: number;
  /**
   * Per-user token file (`<ndx home>/auth.token`). When set, the token is
   * created if absent, every hub request must present it, and the project
   * servers the hub spawns are started with the same file.
   */
  tokenFile?: string;
  /** Directory holding hub.json and hub.pid. Defaults to {@link resolveHubHome}. */
  homeDir?: string;
  /** How often each project server is health-checked. Default 15 s. */
  healthIntervalMs?: number;
  /** Passed to every {@link ProjectSupervisor}. */
  supervisor?: SupervisorOptions;
  /**
   * Stay up when the last project unregisters. Defaults to `hub.keepAlive`
   * in the per-user `config.json`, which itself defaults to false.
   */
  keepAlive?: boolean;
  /**
   * Machine-wide admission limits. Default to `hub.maxSessions` and
   * `hub.memoryFloorBytes` from the same file.
   */
  limits?: Partial<AdmissionLimits>;
  /**
   * Injectable for tests — the gate's view of available memory. `null` means
   * the machine could not be read, which admits rather than queues.
   */
  freeMemory?: () => number | null;
  /** Injectable for tests — the total `freeMemory` is a share of. Default `os.totalmem()`. */
  totalMemory?: () => number;
  /** How often the gate retries queued runs. Default 2 s. */
  drainIntervalMs?: number;
  /**
   * How long handed-over queue entries wait for their projects to be healthy
   * before those still not back are kept as dropped. Default 60 s.
   */
  restoreTimeoutMs?: number;
  /**
   * Called once the registry has just become empty and `keepAlive` is off —
   * {@link startHub} closes the hub. Fired by {@link Hub.exitIfEmpty} rather
   * than from the removal itself, so the caller can wait until its HTTP
   * response has flushed before pulling the server out from under it.
   */
  onEmpty?: () => void;
  /**
   * The n-dx binary every project server is spawned from — registered by
   * `ndx start`, created from the dashboard, or loaded from the registry
   * alike. Nothing a request or `hub.json` carries overrides it. Defaults to
   * the script this process was started from, which is `@n-dx/web`'s CLI, the
   * same entry `buildServeCommand` expects.
   */
  selfBin?: string;
  /**
   * `@n-dx/core`'s `cli.js`, which the hub asks for each extension sidecar's
   * launch plan (`ndx extensions sidecar <name> --json`). Core's `web.js`
   * passes it as `--ndx-cli`; without it the hub looks for core beside its
   * own package ({@link resolveNdxCli}), and with none every `/x/<name>/`
   * answers 503 and `/api/hub/health` reports the fault. `null` means none,
   * without looking.
   */
  ndxCli?: string | null;
  /** Overrides for the {@link SidecarManager} (tests inject `plan`, timeouts and the clock). */
  sidecars?: Partial<SidecarManagerOptions>;
  /** How often idle sidecars are looked for. Default 30 s. */
  sidecarSweepMs?: number;
  /** Replaces asking `ndx extensions list --json` (tests). */
  listExtensions?: ListExtensions;
  /** Overrides for the {@link FrameKeys} store (tests inject the clock). */
  frameKeys?: FrameKeyOptions;
  /** Overrides for the tracker sync clock (tests inject the interval, the clock and `post`). */
  trackerSync?: Partial<Omit<TrackerSyncClockOptions, "projects">>;
  log?: (message: string) => void;
}

export interface CloseOptions {
  /**
   * Stop every project server too (default). `false` leaves them running so
   * the next hub start re-attaches — how a hub upgrade avoids restarting
   * every dashboard on the machine.
   */
  stopChildren?: boolean;
}

export interface HubHandle {
  port: number;
  hubHome: string;
  registryPath: string;
  startedAt: string;
  close(options?: CloseOptions): Promise<void>;
}

// Registration's input, the project view and a worktree's removal are in
// project-view.ts, so the modules this one imports can read them; re-exported
// here for every caller that always had them.
export type { ProjectRemoval, ProjectView, RegisterProjectInput, WorktreeRemoval } from "./project-view.js";

/**
 * Trailing separators are the only difference worth absorbing: both sides
 * realpath their paths before they get here, so anything else that differs is
 * a different directory.
 */
export function normalizeWorktree(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, "");
  return trimmed || path;
}

/** POST an execute-shaped request for a queue entry to its project server, as the hub. */
function postExecute(
  port: number,
  path: string,
  entry: Omit<QueueEntry, "enqueuedAt">,
  timeoutMs: number,
  token: string | null,
): Promise<Response> {
  return fetch(loopbackUrl(port, path), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...tokenHeaders(token),
      ...(entry.workspace ? { "x-ndx-workspace": entry.workspace } : {}),
    },
    body: JSON.stringify({
      taskId: entry.taskId,
      ...replayedRunFields(entry),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** The registered projects, as the OAuth callback page reads them. */
function callbackProjects(hub: Hub): CallbackProjects {
  return {
    has: (id) => hub.getProject(id) !== null,
    sole: () => {
      const projects = hub.listProjects();
      return projects.length === 1 ? projects[0].id : null;
    },
  };
}

/** A response's JSON body when it is an object; null for anything else. */
async function readJsonObject(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await res.json();
    return isRecord(body) ? body : null;
  } catch {
    return null; // not JSON: the caller falls back to the status alone
  }
}

/**
 * The binary every project server is spawned from.
 *
 * `process.argv[1]` is this process's entry — `@n-dx/web`'s `dist/cli/index.js`,
 * which answers `serve` as well as `hub`, so it is exactly what a project
 * server is spawned from. An explicit option (tests, embedders) is tried first.
 *
 * The registry is deliberately not a candidate: a binary recorded in
 * `hub.json` — by an older hub, or by anything else that can write the file —
 * is not evidence of anything, and spawning it would let that file choose
 * what the hub executes. Each candidate must also pass
 * {@link isAcceptableNdxBin}. Returns "" when none qualifies; registration is
 * then refused and no child is spawned.
 */
export function resolveSelfBin(explicit: string | undefined): string {
  for (const candidate of [explicit, process.argv[1]]) {
    if (!candidate || !isAbsolute(candidate) || !existsSync(candidate)) continue;
    if (!isAcceptableNdxBin(candidate)) continue;
    return candidate;
  }
  return "";
}

/**
 * The n-dx CLI the hub asks about extensions: the one it was given, or else
 * `@n-dx/core`'s `cli.js` found beside this `@n-dx/web` — its sibling in a
 * checkout (`packages/core`) or a flat install (`node_modules/@n-dx/core`),
 * or the package this one is nested in. Found from the hub's own location,
 * never from a request, like {@link resolveSelfBin}. "" when there is none,
 * and for an explicit `null`.
 */
export function resolveNdxCli(explicit: string | null | undefined, webRoot: string = WEB_PACKAGE_ROOT): string {
  if (explicit === null) return "";
  if (explicit) return explicit;
  for (const coreDir of [join(webRoot, "..", "core"), join(webRoot, "..", "..", "..")]) {
    const cli = join(coreDir, "cli.js");
    if (existsSync(cli) && isPackageNamed(coreDir, "@n-dx/core")) return cli;
  }
  return "";
}

/**
 * Hub state and operations, independent of HTTP so the routes stay thin and
 * the lifecycle is testable without a socket.
 */
export class Hub implements HubHost {
  readonly hubHome: string;
  readonly registryPath: string;
  readonly startedAt = new Date().toISOString();
  /** Stay up with an empty registry. Resolved once, at construction. */
  readonly keepAlive: boolean;
  /** Machine-wide admission control for dashboard-started runs. */
  readonly admission: AdmissionGate;
  /** Keys the per-user `config.json` got wrong, for {@link startHub} to report once. */
  readonly configProblems: HubConfigProblem[];
  /**
   * The n-dx binary every project server is spawned from. "" when none could
   * be identified; {@link repairSelfBin} looks again.
   */
  selfBin: string;
  /** The n-dx CLI asked about extensions; "" when there is none ({@link resolveNdxCli}). */
  readonly ndxCli: string;
  /** The explicit binary the hub was given, kept so {@link repairSelfBin} can look again. */
  private readonly explicitSelfBin: string | undefined;
  /** The per-user token every request must present, or null when running without one. */
  readonly token: string | null;
  /**
   * Browser sessions, landing nonces and WebSocket tickets this hub issued
   * (`shared/auth.ts`); null without a token. In memory, so a hub restart
   * revokes them. Project servers behind the hub never see these: the proxy
   * replaces them with the per-user token.
   */
  readonly credentials: CredentialStore | null;
  /** Extension sidecars mounted at `/x/<name>/`. */
  readonly sidecars: SidecarManager;
  /** Which project server hosts the hub-scope Sidecar session, served at `/hub/session/`. */
  readonly sessionHosts: HubSessionHostPicker;
  /** Installed extensions as n-dx reports them, for `GET /api/hub/extensions`. */
  readonly listExtensions: ListExtensions;
  /** Keys a Sidecar drawer tab is served through at `/x/<name>/~f/<key>/`; memory only. */
  readonly frameKeys: FrameKeys;
  /** Ticks tracker sync on each project with a rule on, after each health check. */
  readonly trackerSync: TrackerSyncClock;
  private readonly registry: HubRegistry;
  private readonly supervisors = new Map<string, ProjectSupervisor>();
  private readonly supervisorOptions: SupervisorOptions;
  private readonly log: (message: string) => void;
  private readonly onEmpty: (() => void) | undefined;
  /**
   * `<hub home>/update-hold.json`: present while a hold is in force, for the
   * runs the project servers spawned to read between tasks (llm-client
   * `update-hold.ts`). Every child is started with its path.
   */
  readonly holdFile: string;
  /** Asks the project servers for runs that stopped for the hold, while one is in force. */
  private heldSweepTimer: ReturnType<typeof setInterval> | undefined;
  private readonly heldSweepMs: number;
  private readonly restoreTimeoutMs: number;
  /** Epic-by-epic runs the hub this one replaced handed over, until their servers take them back. */
  private pendingEpicRuns: HandedOverEpicRun[] = [];
  /** Requests the proxy has forwarded to a project server and not seen answered (non-GET only). */
  private forwards = 0;
  /**
   * The server process each project's `held/take` last named. Held runs live
   * in that process's memory, so another id means a restart lost them.
   */
  private readonly serverInstances = new Map<string, string>();
  /** This hub wrote a hand-over for an update that is still on disk ({@link cancelUpdateHandover}). */
  private updateHandoverWritten = false;
  private port = 0;

  constructor(options: HubOptions = {}) {
    this.hubHome = resolveHubHome(options.homeDir);
    this.registryPath = registryPath(this.hubHome);
    this.log = options.log ?? (() => {});
    this.onEmpty = options.onEmpty;
    mkdirSync(this.hubHome, { recursive: true });
    const { config, problems } = readHubConfig(hubConfigPath(this.hubHome));
    this.configProblems = problems;
    this.keepAlive = options.keepAlive ?? config.keepAlive;
    this.token = options.tokenFile ? ensureAuthToken(options.tokenFile) : null;
    // `sha256`: sessions handed over by a hub this one replaced are kept as digests.
    this.credentials = this.token ? new CredentialStore({ sha256: sha256Hex }) : null;
    this.explicitSelfBin = options.selfBin;
    this.selfBin = resolveSelfBin(options.selfBin);
    this.ndxCli = resolveNdxCli(options.ndxCli);
    this.holdFile = join(this.hubHome, UPDATE_HOLD_FILENAME);
    this.heldSweepMs = options.drainIntervalMs ?? 2_000;
    this.restoreTimeoutMs = options.restoreTimeoutMs ?? 60_000;
    // `ndxBin` last: the binary is the hub's, whatever a caller's supervisor options say.
    this.supervisorOptions = {
      log: this.log,
      tokenFile: options.tokenFile,
      token: this.token,
      holdFile: this.holdFile,
      ...options.supervisor,
      ndxBin: this.selfBin,
      ndxBinOf: () => (this.repairSelfBin() ? this.selfBin : ""),
    };
    const { registry, healed } = loadRegistryHealing(this.registryPath);
    this.registry = registry;
    for (const record of Object.values(this.registry.projects)) {
      this.supervisors.set(record.id, new ProjectSupervisor(record, this.supervisorOptions));
    }
    this.healRecordedBinaries(healed);
    this.admission = new AdmissionGate({
      limits: {
        maxSessions: options.limits?.maxSessions ?? config.maxSessions,
        memoryFloorBytes: options.limits?.memoryFloorBytes ?? config.memoryFloorBytes,
      },
      countRunning: () => this.countRunningExecutions(),
      start: (entry) => this.startQueuedExecution(entry),
      validate: (request) => this.validateQueuedExecution(request),
      freeMemory: options.freeMemory,
      totalMemory: options.totalMemory,
      drainIntervalMs: options.drainIntervalMs,
      onHoldChange: (hold) => this.onHoldChange(hold),
      onSealEnd: () => this.cancelUpdateHandover(),
      log: this.log,
    });
    this.sessionHosts = new HubSessionHostPicker(this.hubHome);
    this.sidecars = new SidecarManager({
      plan: this.ndxCli ? ndxCliPlanner(this.ndxCli, this.hubHome) : null,
      memoryFloorBytes: this.admission.limits.memoryFloorBytes,
      freeMemory: () => this.admission.availableMemoryBytes(),
      log: this.log,
      mountKeys: this.token !== null,
      ...options.sidecars,
    });
    this.frameKeys = new FrameKeys(options.frameKeys);
    this.trackerSync = new TrackerSyncClock({
      post: proxiedTickPost(() => this.port, this.token),
      log: this.log,
      ...options.trackerSync,
      projects: () => this.listProjects(),
    });
    this.listExtensions = options.listExtensions
      ?? (this.ndxCli ? ndxCliLister(this.ndxCli, this.hubHome) : async () => ({ ok: false, error: NO_NDX_CLI }));
  }

  /**
   * Have an n-dx binary to spawn project servers from, looking for the hub's
   * own entry again when there was none — a `dist/` mid-rebuild when the hub
   * started has its entry back once the build finishes. True when there is one.
   */
  repairSelfBin(): boolean {
    if (this.selfBin) return true;
    const found = resolveSelfBin(this.explicitSelfBin);
    if (!found) return false;
    this.selfBin = found;
    this.log(`[hub] found its n-dx binary: ${found}`);
    return true;
  }

  /**
   * What this hub cannot do, for `/api/hub/health`: "no-ndx-bin" when it has no
   * binary to start project servers from, "no-ndx-cli" when it has no CLI to
   * ask about extensions. `ndx start` replaces a hub that reports either.
   */
  faults(): string[] {
    const faults: string[] = [];
    if (!this.repairSelfBin()) faults.push("no-ndx-bin");
    if (!this.ndxCli) faults.push("no-ndx-cli");
    return faults;
  }

  /**
   * Write what this hub holds in memory — signed-in sessions, the queue with
   * its dropped entries, and the epic-by-epic runs its servers paused — for
   * the hub about to start in its place (session-handover.ts). Asked for by
   * `ndx start` replacing it, and by `ndx hub stop --for-update`; a plain
   * `ndx hub stop` never asks, so it still signs every tab out.
   *
   * For an update (`forUpdate` with the `holder`), this is the last check
   * before the hub stops, made here rather than only by the command, so that
   * nothing can start between the two: refused unless that holder's hold is
   * in force and nothing is live. The gate is sealed first, so from that
   * moment the proxy forwards no execute, command or MCP request and the
   * queue starts nothing; held loops are swept into the queue; then the
   * hub's live work must be quiet. A refusal lifts the seal; a hub its
   * command then fails to stop lifts it when the hold ends.
   */
  async handOver(request: HandOverRequest = {}): Promise<HandOverOutcome> {
    if (!this.token || !this.credentials) return { ok: false, status: 403, error: "This hub runs without a token, so it has nothing to hand over" };
    const forUpdate = request.forUpdate === true;
    if (forUpdate) {
      const holder = request.holder ?? "";
      if (!this.admission.seal(holder)) {
        const hold = this.admission.currentHold();
        return {
          ok: false,
          status: 409,
          error: hold ? `New runs are held by ${hold.holder}, not ${holder}` : `New runs are not held by ${holder}`,
        };
      }
    }
    try {
      await this.sweepHeldExecutions();
      const epicRuns = await this.collectPausedEpicRuns();
      if (forUpdate) {
        const work = await this.liveWork();
        if (epicRuns === null) work.quiet = false;
        if (!work.quiet || !this.admission.sealed) {
          this.admission.unseal();
          return {
            ok: false,
            status: 409,
            error: epicRuns === null ? "A project server's paused runs could not be read" : "Work is running, or the hold has ended",
            liveWork: work,
          };
        }
      }
      const queue = this.admission.snapshot();
      const handedEpics = epicRuns ?? [];
      const sessions = this.credentials.exportSessions();
      writeHubHandover(
        { home: this.hubHome, port: this.port, token: this.token },
        { sessions, queue: { entries: queue.entries, dropped: queue.dropped }, epicRuns: handedEpics, forUpdate },
      );
      if (forUpdate) this.updateHandoverWritten = true;
      this.log(`[hub] handed over ${sessions.length} session(s), ${queue.entries.length} queued run(s) and ${handedEpics.length} paused epic-by-epic run(s)${forUpdate ? " for an update" : ""}`);
      return { ok: true, written: sessions.length, queued: queue.entries.length, dropped: queue.dropped.length, epicRuns: handedEpics.length };
    } catch (err) {
      this.admission.unseal();
      throw err;
    }
  }

  /**
   * The update this hub handed over for ended without it stopping (the hold
   * was released or lapsed): remove the hand-over before the queue drains,
   * or the next hub on this port would run the same tasks again.
   */
  private cancelUpdateHandover(): void {
    if (!this.updateHandoverWritten) return;
    this.updateHandoverWritten = false;
    try {
      discardHubHandover(this.hubHome);
      this.log("[hub] the update did not stop this hub; its hand-over is withdrawn");
    } catch (err) {
      this.log(`[hub] could not withdraw the hand-over in ${this.hubHome}: ${(err as Error).message}`);
    }
  }

  /** The epic-by-epic runs every project server has paused, a withheld one's included; null when one could not be read. */
  private async collectPausedEpicRuns(): Promise<HandedOverEpicRun[] | null> {
    let unreadable = false;
    const runs: HandedOverEpicRun[] = [];
    await Promise.all(this.workViews().map(async (project) => {
      const port = project.status.port ?? project.port;
      if (project.status.state === "stopped" || typeof port !== "number") return;
      const paused = await exportPausedEpicRuns(port, this.token);
      if (paused === null) unreadable = true;
      else for (const run of paused) runs.push({ projectId: project.id, ...run });
    }));
    return unreadable ? null : runs;
  }

  /**
   * Take what a replaced hub handed over, once, at startup: the file is
   * deleted whatever it holds, and it is believed only when it is recent and
   * was written for this home, port and token. Sessions are kept at once;
   * queued entries go to the head of the queue and wait, with nothing
   * started, until {@link restoreHandedOver} has seen their projects back.
   */
  takeOver(): void {
    if (!this.token || !this.credentials) {
      // Nothing to sign in to: still never leave a hand-over lying around.
      takeHubHandover({ home: this.hubHome, port: this.port, token: "" });
      return;
    }
    const taken = takeHubHandover({ home: this.hubHome, port: this.port, token: this.token });
    if (!taken.taken) {
      if (taken.reason) this.log(`[hub] ignored a hand-over: ${taken.reason}`);
      return;
    }
    const n = this.credentials.importSessions(taken.sessions);
    this.log(`[hub] kept ${n} signed-in browser session${n === 1 ? "" : "s"} from the hub this one replaced`);
    if (taken.queue.entries.length > 0 || taken.queue.dropped.length > 0 || taken.epicRuns.length > 0) {
      this.pendingEpicRuns = taken.epicRuns;
      this.admission.beginRestore(taken.queue.entries, taken.queue.dropped);
    }
  }

  /**
   * Once the projects handed-over work belongs to are healthy (or
   * `restoreTimeoutMs` runs out), give each server back its held runs and
   * paused epic-by-epic runs, keep the entries of a project that did not
   * come back as dropped with why, and let the queue drain in its order.
   * Does nothing when nothing was handed over.
   */
  async restoreHandedOver(): Promise<void> {
    const queued = this.admission.queue.list();
    const epicRuns = this.pendingEpicRuns;
    this.pendingEpicRuns = [];
    const ids = new Set([...queued.map((entry) => entry.projectId), ...epicRuns.map((run) => run.projectId)]);
    if (ids.size === 0) {
      this.admission.endRestore();
      return;
    }
    const deadline = Date.now() + this.restoreTimeoutMs;
    const healthy = (id: string): boolean => this.getProject(id)?.status.state === "healthy";
    while (![...ids].every((id) => healthy(id) || !this.getProject(id)) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
      await Promise.all([...ids].map((id) => (healthy(id) ? undefined : this.supervisors.get(id)?.healthCheck())));
    }
    for (const id of ids) {
      const project = this.getProject(id);
      const port = project?.status.port ?? project?.port;
      if (!project || !healthy(id) || typeof port !== "number") {
        const why = !project
          ? "it is no longer registered"
          : `its server is ${project.status.state}${project.status.lastError ? ` (${project.status.lastError})` : ""}`;
        const error = `Its project did not come back after the hub restarted: ${why}.`;
        this.admission.dropQueued((entry) => entry.projectId === id, error);
        const lost = epicRuns.filter((r) => r.projectId === id).length;
        if (lost > 0) this.log(`[hub] ${id}: ${lost} paused epic-by-epic run(s) not handed back — ${error}`);
        continue;
      }
      await this.restoreProject(id, port, queued, epicRuns);
    }
    this.admission.endRestore();
  }

  /** Hand one healthy project's held runs and paused epic-by-epic runs back to its server. */
  private async restoreProject(id: string, port: number, queued: QueueEntry[], epicRuns: HandedOverEpicRun[]): Promise<void> {
    const byWorkspace = new Map<string | null, HeldRunEntry[]>();
    for (const entry of queued) {
      if (entry.projectId !== id || !entry.resume) continue;
      const runs = byWorkspace.get(entry.workspace) ?? [];
      runs.push({
        workspace: entry.workspace,
        taskId: entry.taskId,
        ...replayedRunFields({ options: entry.options, mode: entry.mode, iterations: entry.iterations, queueOnly: entry.queueOnly }),
      });
      byWorkspace.set(entry.workspace, runs);
    }
    for (const [workspace, runs] of byWorkspace) {
      const refused = await restoreHeldExecutions(port, this.token, workspace, runs);
      if (refused) {
        const tasks = new Set(runs.map((run) => run.taskId));
        this.admission.dropQueued(
          (entry) => entry.projectId === id && entry.workspace === workspace && entry.resume === true && tasks.has(entry.taskId),
          `Its server would not take the paused run back after the hub restarted: ${refused}`,
        );
      }
    }
    for (const run of epicRuns.filter((r) => r.projectId === id)) {
      const refused = await restoreEpicRun(port, this.token, run);
      if (refused) this.log(`[hub] ${id}: a paused epic-by-epic run was not handed back — ${refused}`);
    }
  }

  /** Count one request forwarded to a project server until the returned function is called. */
  beginForward(): () => void {
    this.forwards++;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.forwards--;
    };
  }

  /** What stopping this hub now would end, for `GET /api/hub/live-work` (live-work.ts); a withheld server's work counts. */
  liveWork(): Promise<HubLiveWork> {
    return collectLiveWork({
      projects: this.workViews(),
      startsInFlight: () => this.admission.startsInFlight(),
      holder: () => this.admission.currentHold()?.holder ?? null,
      forwarding: () => this.forwards,
      read: (port) => fetchProjectLiveWork(port, this.token),
    });
  }

  /** Keep the hold file in step with the hold, and look for held runs while one is in force. */
  private onHoldChange(hold: AdmissionHold | null): void {
    this.writeHoldFile(hold);
    if (hold) {
      if (this.heldSweepTimer === undefined) {
        this.heldSweepTimer = setInterval(() => void this.sweepHeldExecutions(), this.heldSweepMs);
        this.heldSweepTimer.unref?.();
      }
    } else {
      this.stopHeldSweep();
      // A run that stopped just before the release is not left behind.
      void this.sweepHeldExecutions();
    }
  }

  /**
   * Remove a hold file an earlier hub left: a hold lives in that process's
   * memory, so the file is stale whatever expiry it names. Only once this
   * hub owns the port — a start that fails with EADDRINUSE must leave the
   * running hub's hold in place — and before it answers any request.
   */
  clearStaleHoldFile(): void {
    this.writeHoldFile(null);
  }

  /** Write the hold file, or remove it for null. A failure is logged: the in-memory hold still gates the queue. */
  private writeHoldFile(hold: AdmissionHold | null): void {
    try {
      if (hold) writeUpdateHold(this.holdFile, hold);
      else removeUpdateHold(this.holdFile);
    } catch (err) {
      this.log(`[hub] could not ${hold ? "write" : "remove"} ${this.holdFile}: ${(err as Error).message}`);
    }
  }

  /** Stop looking for held runs (the hold ended, or the hub is closing). */
  stopHeldSweep(): void {
    if (this.heldSweepTimer === undefined) return;
    clearInterval(this.heldSweepTimer);
    this.heldSweepTimer = undefined;
  }

  /**
   * Take the runs each project server recorded as stopped for the hold, put
   * them back at the head of the queue (`AdmissionGate.requeueHeld`, which
   * adds a run already queued only once), then acknowledge the ones it
   * queued; one a fresh ask for its task keeps out is left offered. A server
   * offers a run until it is acknowledged, so a lost answer or a lost
   * acknowledgment is made good on the next sweep. Queued resumes a server no
   * longer holds were stopped by the operator, and are forgotten — before the
   * hand-over writes the queue, so a stopped run never resumes on the next hub.
   * When the server names another process than last time, a restart lost
   * them instead: they are kept as dropped, with that reason. A withheld
   * server is asked too: its runs are queued, though none starts on it.
   */
  async sweepHeldExecutions(): Promise<number> {
    let requeued = 0;
    await Promise.all(this.workViews().map(async (project) => {
      const port = project.status.port ?? project.port;
      if (typeof port !== "number") return;
      // Epic-by-epic runs the hold paused go on once it has ended.
      if (!this.admission.currentHold()) {
        const failed = await resumeHeldEpicRuns(port, this.token);
        if (failed) this.log(`[hub] ${project.id}: epic-by-epic runs paused for the update were not resumed — ${failed}`);
      }
      const offer = await takeHeldExecutions(port, this.token);
      if (!offer) return;
      // Only what is queued now is acknowledged; the rest stays offered.
      const ids: string[] = [];
      for (const { heldId, run } of offer.held) {
        if (!this.admission.requeueHeld({ projectId: project.id, ...run })) continue;
        requeued++;
        if (heldId) ids.push(heldId);
      }
      const known = this.serverInstances.get(project.id);
      if (offer.instance) this.serverInstances.set(project.id, offer.instance);
      if (offer.holding) {
        // A missing run was stopped by the operator — unless the server restarted and lost it.
        if (offer.instance && known && known !== offer.instance) {
          this.admission.dropLostHeld(project.id, offer.holding, HELD_LOST_ON_RESTART);
        } else {
          this.admission.forgetStoppedHeld(project.id, offer.holding);
        }
      }
      if (ids.length === 0) return;
      const refused = await acknowledgeHeldExecutions(port, this.token, ids);
      if (refused) this.log(`[hub] ${project.id}: paused runs queued but not acknowledged (offered again next sweep) — ${refused}`);
    }));
    return requeued;
  }

  /** Dashboard-started runs in flight across every project that has a server, a withheld one's included. */
  private async countRunningExecutions(): Promise<number> {
    const ports = this.workViews()
      .map((project) => project.status.port ?? project.port)
      .filter((port): port is number => typeof port === "number");
    const counts = await Promise.all(ports.map((port) => countProjectExecutions(port, this.token)));
    return counts.reduce((total, n) => total + n, 0);
  }

  /**
   * Start a queued run on its project's server, as the hub rather than as the
   * client that queued it — that client got its 202 and is long gone. Carries
   * the options the request was queued with, so a queued run is the run the
   * operator asked for.
   */
  private async startQueuedExecution(entry: QueueEntry): Promise<StartOutcome> {
    const port = this.projectPort(entry.projectId);
    if (port === null) {
      // Never started on a withheld server; the entry keeps why it is waiting.
      const sup = this.supervisors.get(entry.projectId);
      const error = sup?.withheld()
        ? `Its project's server is withheld: ${sup.withheldReason()}.`
        : "Its project is no longer served by the hub.";
      return { started: false, status: null, error };
    }
    try {
      const res = await postExecute(port, "/api/hench/execute", entry, 30_000, this.token);
      if (!res.ok) {
        const body = await readJsonObject(res);
        const error = typeof body?.error === "string" && body.error ? body.error : `HTTP ${res.status}`;
        this.log(`[hub] admission: ${entry.projectId}/${entry.taskId} refused by its server (HTTP ${res.status})`);
        if (entry.resume && res.status === 410) {
          // Another server process than the one that held it: a restart lost the run, which is kept
          // as dropped. The instance is not recorded here, so the next sweep drops its siblings too.
          const known = this.serverInstances.get(entry.projectId);
          if (typeof body?.instance === "string" && known && body.instance !== known) {
            return { started: false, status: res.status, error: HELD_LOST_ON_RESTART };
          }
          // The same process no longer holds it: stopped while it waited, so there is nothing to resume.
          return { started: false, status: res.status, error, discard: true };
        }
        return { started: false, status: res.status, error };
      }
      this.log(`[hub] admission: started queued ${entry.projectId}/${entry.taskId}`);
      return { started: true };
    } catch (err) {
      this.log(`[hub] admission: could not start ${entry.projectId}/${entry.taskId} — ${(err as Error).message}`);
      return { started: false, status: null, error: `Its server could not be reached: ${(err as Error).message}` };
    }
  }

  /**
   * Ask a request's project server, before queuing it, whether it would start
   * (`POST /api/hench/execute/check`). Null when there is no verdict — the
   * server is unreachable, or predates the route and answers 404 — and the
   * request queues as it always did; the replay is still judged, and a refusal
   * then is recorded as dropped.
   */
  private async validateQueuedExecution(request: Omit<QueueEntry, "enqueuedAt">): Promise<ExecuteRefusal | null> {
    const port = this.projectPort(request.projectId);
    if (port === null) return null;
    try {
      const res = await postExecute(port, "/api/hench/execute/check", request, 10_000, this.token);
      if (res.status !== 200) return null;
      const verdict = await readJsonObject(res);
      if (verdict?.ok !== false || typeof verdict.status !== "number") return null;
      const { ok: _ok, status, ...body } = verdict;
      return { status: status as number, body };
    } catch {
      return null;
    }
  }

  private projectPort(projectId: string): number | null {
    const project = this.getProject(projectId);
    return project?.status.port ?? project?.port ?? null;
  }

  /**
   * Current admission and queue state, for `GET /api/hub/queue`.
   *
   * The counts and limits are the machine's — that is what they measure, and
   * a project waiting behind another project's run needs to see why. Only the
   * entry list narrows: asked through `/p/<id>/`, a viewer gets its own
   * project's queue, since it can neither act on nor identify another's.
   */
  queueSnapshot(projectId?: string): PublicQueueSnapshot {
    const snapshot = this.admission.snapshot();
    const redacted = {
      ...snapshot,
      entries: snapshot.entries.map(redactQueueEntry),
      dropped: snapshot.dropped.map(redactQueueEntry),
    };
    if (projectId === undefined) return redacted;
    return {
      ...redacted,
      entries: redacted.entries.filter((entry) => entry.projectId === projectId),
      dropped: redacted.dropped.filter((entry) => entry.projectId === projectId),
      /** Queued across every project, so "2 of 5 waiting" stays truthful. */
      queuedTotal: snapshot.entries.length,
    };
  }

  get listeningPort(): number {
    return this.port;
  }

  setPort(port: number): void {
    this.port = port;
  }

  /**
   * Drop the binaries an older hub recorded per project and write the healed
   * registry back, before anything is spawned. A record whose binary was not
   * this hub's own is marked for replacement in the same write
   * (`pendingReplacement`), so its live server is replaced rather than
   * adopted by {@link attachAll} — by this hub or, should it stop first, by
   * the next one — and nothing that binary started keeps serving.
   */
  private healRecordedBinaries(healed: HealedRecord[]): void {
    if (healed.length === 0) return;
    for (const { id, ndxBin } of healed) {
      const record = this.registry.projects[id];
      const name = record?.name ?? id;
      if (ndxBin === this.selfBin) {
        this.log(`[hub] ${id} (${name}): dropped its recorded binary; servers are spawned from the hub's own entry`);
      } else {
        if (record) record.pendingReplacement = true;
        this.log(
          `[hub] ${id} (${name}): ignoring recorded binary ${ndxBin}; its server is spawned from ${this.selfBin || "(none found yet: the hub looks again before each start)"}`,
        );
      }
    }
    try {
      saveRegistry(this.registryPath, this.registry);
    } catch (err) {
      // Not fatal: the field is already gone in memory and is never spawned;
      // the next persist() retries the write.
      this.log(`[hub] could not rewrite ${this.registryPath}: ${(err as Error).message}`);
    }
  }

  /** Re-attach or respawn every registered project. Failures are recorded on the project, not thrown. */
  async attachAll(): Promise<void> {
    await Promise.all(
      Array.from(this.supervisors.values()).map(async (sup) => {
        try {
          await sup.attach();
        } catch (err) {
          this.log(`[hub] ${sup.record.id}: attach failed — ${(err as Error).message}`);
        }
      }),
    );
    this.persist();
  }

  /**
   * A supervisor's record joined with its live status, as every
   * project-returning method answers it. The port is the status's: none for a
   * withheld server, so nothing reading the view routes to it.
   */
  private view(sup: ProjectSupervisor): ProjectView {
    const status = sup.status();
    return { ...sup.record, port: status.port, ndxBin: this.selfBin, status };
  }

  /**
   * {@link listProjects} with each server's real port, a withheld one's
   * included: only for the hub managing work already on those servers —
   * counting it, collecting and resuming paused runs, taking held ones into
   * the queue. Never for routing a client's request or starting new work.
   * A withheld record whose server has not answered for its project has no
   * port here either (`ProjectSupervisor.workPort`): it is asked for nothing,
   * and live work reports it unchecked.
   */
  private workViews(): ProjectView[] {
    return Array.from(this.supervisors.values(), (sup) => {
      const view = this.view(sup);
      const port = sup.workPort();
      return { ...view, port, status: { ...view.status, port } };
    });
  }

  listProjects(): ProjectView[] {
    return Array.from(this.supervisors.values(), (sup) => this.view(sup))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  getProject(id: string): ProjectView | null {
    const sup = this.supervisors.get(id);
    return sup ? this.view(sup) : null;
  }

  /**
   * Register a project (or add a worktree to an existing one) and make sure
   * its server is running. Resolves once the server has published its port
   * or the supervisor has given up; the returned view says which.
   */
  async registerProject(input: RegisterProjectInput): Promise<{ created: boolean; project: ProjectView }> {
    let sup = this.supervisors.get(input.id);
    const created = !sup;
    if (!sup) {
      const record: ProjectRecord = {
        id: input.id,
        name: input.name ?? basename(input.repoRoot),
        repoRoot: input.repoRoot,
        worktrees: [input.repoRoot],
        port: null,
        pid: null,
        lastSeen: null,
      };
      this.registry.projects[record.id] = record;
      sup = new ProjectSupervisor(record, this.supervisorOptions);
      this.supervisors.set(record.id, sup);
    } else {
      // Re-registration refreshes what may have changed: a rename.
      if (input.name) sup.record.name = input.name;
    }
    if (input.worktree && !sup.record.worktrees.includes(input.worktree)) {
      sup.record.worktrees.push(input.worktree);
    }
    this.persist();

    // A hub that has just started listens before attachAll() has finished
    // spawning its registered projects; answering mid-spawn would report
    // "starting" to a caller that is waiting for the server. Wait for it.
    await sup.settled();
    if (sup.status().state === "stopped") {
      await sup.start();
      this.persist();
    }
    return { created, project: this.view(sup) };
  }

  /** How many projects are registered. */
  get projectCount(): number {
    return this.supervisors.size;
  }

  /**
   * Unregister one worktree from a project.
   *
   * Each worktree that ran `ndx start` is listed under the project, and the
   * repository root is listed from the first registration onwards because it
   * is what the project's server actually serves. Removing the last of them
   * unregisters the project and stops that server; while any remain, the
   * server keeps running for them. A last worktree whose server could not be
   * stopped stays registered, with the project, as {@link removeProject} does.
   */
  async removeWorktree(id: string, worktree: string): Promise<WorktreeRemoval> {
    const sup = this.supervisors.get(id);
    if (!sup) {
      return {
        projectKnown: false, worktreeKnown: false, projectRemoved: false,
        remaining: [], project: null, hubExiting: false, stillRunningPid: null,
      };
    }
    const target = normalizeWorktree(worktree);
    const before = sup.record.worktrees;
    const remaining = before.filter((wt) => normalizeWorktree(wt) !== target);
    const worktreeKnown = remaining.length !== before.length;

    if (remaining.length === 0) {
      // The list is left as it was until the server is gone, so a refused stop has nothing to undo.
      const removal = await this.removeProject(id);
      if (removal.outcome === "still-running") {
        return {
          projectKnown: true, worktreeKnown, projectRemoved: false,
          remaining: [...sup.record.worktrees], project: removal.project, hubExiting: false, stillRunningPid: removal.pid,
        };
      }
      const hubExiting = this.supervisors.size === 0 && !this.keepAlive;
      return { projectKnown: true, worktreeKnown, projectRemoved: true, remaining, project: null, hubExiting, stillRunningPid: null };
    }
    sup.record.worktrees = remaining;
    this.persist();
    return {
      projectKnown: true,
      worktreeKnown,
      projectRemoved: false,
      remaining,
      project: this.view(sup),
      hubExiting: false,
      stillRunningPid: null,
    };
  }

  /**
   * Invoke the {@link HubOptions.onEmpty} hook when nothing is registered any
   * more. Called by the route layer once its response has flushed — closing
   * the server mid-response would strand the client that asked for it.
   */
  exitIfEmpty(): void {
    if (this.supervisors.size > 0 || this.keepAlive) return;
    this.onEmpty?.();
  }

  /**
   * Stop a project's server and forget it. A server that could not be stopped
   * keeps everything — supervisor, registry entry, held runs and queue — so a
   * later registration attaches to it rather than starting a second one.
   */
  async removeProject(id: string): Promise<ProjectRemoval> {
    const sup = this.supervisors.get(id);
    if (!sup) return { outcome: "unknown" };
    const stop = await sup.stop();
    if (!stop.stopped) {
      this.persist();
      return { outcome: "still-running", pid: stop.pid, project: this.view(sup) };
    }
    // A second removal may have finished while this one waited for the stop.
    if (this.supervisors.get(id) !== sup) return { outcome: "removed" };
    this.supervisors.delete(id);
    this.serverInstances.delete(id);
    delete this.registry.projects[id];
    // Anything queued for it can never start now.
    this.admission.forgetProject(id);
    this.persist();
    return { outcome: "removed" };
  }

  /** One health tick across every project. */
  async healthCheckAll(): Promise<void> {
    this.repairSelfBin();
    await Promise.all(Array.from(this.supervisors.values()).map((sup) => sup.healthCheck()));
    this.persist();
  }

  /**
   * Retire every supervisor for the hub's close: a health tick or attach in
   * flight is cancelled or awaited, so once this resolves none of them can
   * signal a process or spawn a server. With `stopChildren` the project
   * servers are stopped first; without it they keep running for the next hub
   * to adopt. The registry is saved either way.
   */
  async closeSupervisors(stopChildren: boolean): Promise<void> {
    await Promise.all(Array.from(this.supervisors.values()).map((sup) => sup.close({ stopChildren })));
    this.persist();
  }

  persist(): void {
    saveRegistry(this.registryPath, this.registry);
  }
}

/**
 * Answer a request whose handler threw. A throw left to propagate is an
 * unhandled rejection, which ends the hub and every project server it
 * supervises, so it is logged and answered 500 instead — as far as the
 * response is not already under way.
 */
function answerInternalError(res: ServerResponse, err: unknown): void {
  console.error("[hub] request failed:", err);
  if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  if (!res.writableEnded) res.end(JSON.stringify({ error: "Internal server error" }));
}

/** Start the hub: adopt registered servers, listen, health-check. */
export async function startHub(options: HubOptions = {}): Promise<HubHandle> {
  const requestedPort = options.port ?? DEFAULT_HUB_PORT;
  const healthIntervalMs = options.healthIntervalMs ?? 15_000;
  const log = options.log ?? (() => {});

  // Closing on the last unregistration: `close` is only defined once the
  // handle below exists, and nothing can call this before the server is
  // listening, so the late binding is safe.
  let closeSelf: (() => Promise<void>) | null = null;
  const hub = new Hub({
    ...options,
    onEmpty: () => {
      // Naming the resolved file rather than a tilde path: which of ~/.ndx and
      // ~/.n-dx is in force is exactly what the reader cannot guess.
      log(
        `[hub] last project unregistered — exiting (set hub.keepAlive in ${hubConfigPath(hub.hubHome)} to stay up)`,
      );
      void closeSelf?.();
      options.onEmpty?.();
    },
  });

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    // The origin gate is the hub's outer boundary and runs before any routing:
    // registration spawns a process, and the project servers behind the proxy
    // see a rewritten Origin, so this is where a browser request is judged.
    // A frame-keyed sidecar path presents its key in place of the token.
    const keyed = parseKeyedPath((req.url || "/").split("?")[0]);
    if (keyed) {
      // Before the guard, so its refusals are sandboxed and Referer-free too.
      setFrameResponseHeaders(res);
      if (guardFrameKeyRequest(req, res, hub.listeningPort, hub.frameKeys.accept(keyed.name, keyed.key))) return;
    } else {
      if (guardHubRequest(req, res, hub.listeningPort, hub.token, hub.credentials, (url) => mountKeyAdmits(hub, url))) return;
      // The one public page the hub answers itself, with or without a
      // credential: it forwards a sign-in's return to its project and reads nothing.
      if (answerOAuthCallback(req, res, callbackProjects(hub))) return;
      // No credential: only what is public — the home page shell and proxied
      // requests the project server answers with its own public shell or a 401.
      if (isPublicOnlyHubRequest(req)) {
        void handlePublicHubRequest(req, res, hub).catch((err: unknown) => answerInternalError(res, err));
        return;
      }
    }
    void handleHubRoute(req, res, hub)
      .then((handled) => {
        // Everything that is not the hub's own API belongs to a project server:
        // /p/<id>/… explicitly, or the root alias when one project is registered.
        if (!handled) void handleProxyRequest(req, res, hub);
      })
      .catch((err: unknown) => answerInternalError(res, err));
  });
  server.on("upgrade", (req, socket, head) => {
    // Each refusal keeps its own status line, as on the HTTP path and on the
    // project server's own upgrade path: a `Host` that does not name this hub
    // is 421 Misdirected Request, a missing token 401, a foreign `Origin` 403.
    const keyed = parseKeyedPath((req.url || "/").split("?")[0]);
    const refusal = keyed
      ? frameKeyUpgradeRefusal(req, hub.listeningPort, hub.frameKeys.accept(keyed.name, keyed.key))
      : upgradeRefusal(req, hub.listeningPort, hub.token, hub.credentials, (url) => mountKeyAdmits(hub, url));
    if (refusal !== null) {
      socket.write(bareResponse(refusal));
      socket.destroy();
      return;
    }
    handleProxyUpgrade(req, socket, head, hub);
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, LOOPBACK_HOST, () => {
      const addr = server.address();
      resolve(typeof addr === "object" && addr ? addr.port : requestedPort);
    });
  });
  hub.setPort(port);
  hub.clearStaleHoldFile();
  // Before any request is answered (this runs ahead of the next connection
  // event): a tab signed in to the hub this one replaced stays signed in.
  hub.takeOver();
  writeHubPidFile(hubPidPath(hub.hubHome), { pid: process.pid, port, startedAt: hub.startedAt });
  log(`[hub] listening on http://${LOOPBACK_HOST}:${port}`);

  // Once, at start, and never again: a settings key the operator got wrong is
  // otherwise invisible — the hub runs on the default and the limit gets
  // blamed for not working.
  for (const problem of hub.configProblems) {
    log(`[hub] ${hubConfigPath(hub.hubHome)}: ${problem.key} — ${problem.message} (using the default)`);
  }

  await hub.attachAll();
  // Handed-over queue entries wait for their projects in the background: the
  // hub answers meanwhile, and starts nothing queued until they are back.
  void hub.restoreHandedOver().catch((err: unknown) => {
    log(`[hub] restoring the handed-over queue failed: ${(err as Error).message}`);
    hub.admission.endRestore();
  });
  // Tracker sync follows health: a tick goes only to a server just seen healthy.
  void hub.trackerSync.sweep();

  const healthTimer = setInterval(() => {
    // Held runs too: one that stopped after a hold ended is put back within a tick.
    void hub.healthCheckAll().then(() => Promise.all([hub.trackerSync.sweep(), hub.sweepHeldExecutions()]));
  }, healthIntervalMs);
  healthTimer.unref();
  const sidecarTimer = setInterval(() => {
    void hub.sidecars.sweepIdle();
  }, options.sidecarSweepMs ?? 30_000);
  sidecarTimer.unref();

  let closed = false;
  const handle: HubHandle = {
    port,
    hubHome: hub.hubHome,
    registryPath: hub.registryPath,
    startedAt: hub.startedAt,
    async close(closeOptions: CloseOptions = {}) {
      if (closed) return;
      closed = true;
      clearInterval(healthTimer);
      clearInterval(sidecarTimer);
      hub.admission.stop();
      hub.stopHeldSweep();
      // Stop accepting connections first: the stops below take seconds, and a
      // request arriving meanwhile could start what they are tearing down.
      const serverClosed = new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      // Always, unlike project servers: nothing records a sidecar for the
      // next hub to re-attach, so one left running would be orphaned.
      await hub.sidecars.stopAll();
      await hub.closeSupervisors(closeOptions.stopChildren ?? true);
      removeHubPidFile(hubPidPath(hub.hubHome));
      server.closeAllConnections?.();
      await serverClosed;
    },
  };
  closeSelf = () => handle.close({ stopChildren: true });
  return handle;
}
