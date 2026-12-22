/**
 * One project server per registered repository: spawn, attach, health, stop.
 *
 * The hub does not serve any repository itself. For each registered project
 * it runs today's `web serve` unchanged as a child on an ephemeral loopback
 * port, so every single-project assumption in that server stays intact and
 * every child is spawned from the hub's own entry (`SupervisorOptions.ndxBin`,
 * which the hub sets to `Hub.selfBin`). A registry record names no binary.
 *
 * ## Lifecycle
 *
 * - **start** — spawn `<ndxBin> serve --port=0 <repoRoot>`, then wait for the
 *   port the child bound. The child writes it to the layout's port marker
 *   (`.n-dx-web.port`, or `.ndx/web.port` on a migrated project — see
 *   {@link portFilePath}); that file is the contract, so the stale one from a
 *   previous run is removed before spawning.
 * - **attach** — on hub restart, a project whose recorded pid is alive and
 *   whose port answers `GET /api/status` for the record's directory is adopted
 *   as-is — unless the record is marked for replacement
 *   (`ProjectRecord.pendingReplacement`), as the hub marks one an older hub
 *   saved with its own binary: that server is stopped and respawned from the
 *   hub's entry. Until it has been, it is withheld ({@link
 *   ProjectSupervisor.withheld}); the hub manages the work on it only once it
 *   has answered for the record's directory naming the recorded pid
 *   ({@link ProjectSupervisor.workPort}). A port answering for
 *   another directory is treated as a server that is not running. The hub has
 *   no child handle for an adopted server, so stopping goes through
 *   `process.kill` with the same SIGTERM→SIGKILL escalation — and only when the
 *   server reported the recorded pid as its own (`server.pid`), while the pid
 *   still names the process adopted ({@link readProcessIdentity}, read at
 *   attach, or later when the server confirms the pid again after the read,
 *   and checked before each signal), and never the hub's own. Any other
 *   pid is forgotten, never signalled.
 * - **health** — every interval the hub asks each child `GET /api/status`.
 *   A child that stops answering is marked unreachable and respawned once;
 *   a second failure stays visible as `unreachable` for the operator rather
 *   than looping. A stop that was refused (the server's identity could not be
 *   read) is not a respawn: the next tick tries again. A withheld server is
 *   not asked for its health: each tick tries its replacement again instead,
 *   outside that one-respawn budget, first asking a recorded server that has
 *   not yet answered for this project whether it does now. It is left
 *   untouched while the hub has no binary to replace it with.
 * - **stop** — SIGTERM, grace period, SIGKILL.
 * - **close** — on the hub's close: a probe in flight is cancelled, and from
 *   then on the supervisor neither signals nor spawns, except the close's own
 *   stop when the hub stops its children, or of a child still starting.
 *
 * @module web/hub/children
 */

import { existsSync, readFileSync, realpathSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { resolveLayout, UPDATE_HOLD_ENV } from "@n-dx/llm-client";
import { killWithFallback, spawnManaged } from "./exec-gateway.js";
import type { ManagedChild } from "./exec-gateway.js";
import { readProcessIdentity } from "./process-identity.js";
import { isPidAlive } from "./registry.js";
import type { ProjectRecord } from "./registry.js";
import { loopbackUrl, tokenHeaders } from "./loopback.js";

export type ChildState =
  /** Spawned; waiting for the port file or the first health check. */
  | "starting"
  /** Last health check answered. */
  | "healthy"
  /** Last health check failed; the hub has used (or is using) its one respawn. */
  | "unreachable"
  /** Not running — never started, stopped on request, or exited on its own. */
  | "stopped";

export interface ChildStatus {
  state: ChildState;
  pid: number | null;
  port: number | null;
  /** Adopted from the registry on hub start rather than spawned by this hub. */
  attached: boolean;
  /** Automatic restarts after an unreachable health check. Capped at one. */
  respawns: number;
  lastHealthAt: string | null;
  lastError: string | null;
}

/**
 * Why a project server was not started: the hub has no n-dx binary to start
 * it from. The hub looks again before every start and on every health check,
 * and `ndx start` replaces a hub that reports it still has none.
 */
export const NO_NDX_BIN =
  "the hub cannot tell which n-dx binary to run; it looks again before each start, and the next `ndx start` replaces a hub that still cannot";

export interface SupervisorOptions {
  /**
   * The `@n-dx/web` CLI entry every child is spawned from — the hub's own
   * (`Hub.selfBin`). Empty or absent means the hub could not identify one, and
   * starting a child fails with that reason instead of spawning anything.
   */
  ndxBin?: string;
  /**
   * Asked for the binary at each spawn instead of {@link ndxBin} when given:
   * the hub looks for its own entry again when it had none, so a server it
   * could not start before starts once the binary is there.
   */
  ndxBinOf?: () => string;
  /** How long to wait for the child to publish its port. */
  portFileTimeoutMs?: number;
  /** Per-request timeout for `GET /api/status`. */
  healthTimeoutMs?: number;
  /** SIGTERM→SIGKILL grace when stopping. */
  stopGraceMs?: number;
  log?: (message: string) => void;
  /** Passed to each child as `--token-file`, so it requires the same per-user token the hub does. */
  tokenFile?: string;
  /** The token itself, sent on the hub's own probes of the child. */
  token?: string | null;
  /**
   * The hub's update hold file, given to each child in `NDX_UPDATE_HOLD_FILE`:
   * the child refuses new work while it is in force. The child takes it out of
   * its own environment at startup and passes it on only to the runs that
   * resume after an update (server/update-hold.ts).
   */
  holdFile?: string;
}

/** The options with no default; every other one (the timings) is filled from {@link DEFAULTS}. */
type UndefaultedOption = "log" | "tokenFile" | "token" | "ndxBin" | "ndxBinOf" | "holdFile";

const DEFAULTS: Required<Omit<SupervisorOptions, UndefaultedOption>> = {
  portFileTimeoutMs: 20_000,
  healthTimeoutMs: 3_000,
  stopGraceMs: 5_000,
};

/** The hub restarts an unreachable child this many times before leaving it to the operator. */
export const MAX_RESPAWNS = 1;

/** Why a server marked for replacement is still running and withheld. */
export function pendingReplacementReason(pid: number | null): string {
  return `the server${pid ? ` (pid ${pid})` : ""} was started from another n-dx binary and has not been replaced yet; the hub routes nothing to it and tries to replace it at each health check`;
}

/**
 * Why a record marked for replacement is withheld while its recorded server
 * has not answered for this project naming the recorded pid: the port may be
 * another project's server by now, so the hub asks it for no work either.
 */
export function unconfirmedRecordedReason(pid: number | null): string {
  return `the recorded server${pid ? ` (pid ${pid})` : ""} has not answered for this project, so the hub cannot tell that it is this project's; it routes nothing to it, manages no work on it, and asks again at each health check`;
}

/**
 * The command that serves one project. Pure, so the shape is testable.
 *
 * `ndxBin` is normally a path to `@n-dx/web`'s `dist/cli/index.js`; a script
 * is run with this hub's Node. Anything else is treated as an executable that
 * understands the same `serve` command, which keeps the door open for a
 * packaged binary without teaching the hub about it.
 */
export function buildServeCommand(ndxBin: string, repoRoot: string, tokenFile?: string): { cmd: string; args: string[] } {
  const serveArgs = ["serve", "--port=0", repoRoot];
  if (tokenFile) serveArgs.push(`--token-file=${tokenFile}`);
  if (/\.(m|c)?js$/.test(ndxBin)) {
    return { cmd: process.execPath, args: [ndxBin, ...serveArgs] };
  }
  return { cmd: ndxBin, args: serveArgs };
}

/** What `GET /api/status` said about a project server. */
export interface ProjectHealth {
  ok: boolean;
  projectDir: string | null;
  /** The server's own pid (`server.pid`), or null when it reports none. */
  serverPid: number | null;
  error: string | null;
}

/**
 * `GET /api/status` on a project server. Resolves `ok` only for an n-dx server
 * answering for a directory. `cancel` ends the probe early, as a failure.
 */
export async function checkProjectHealth(
  port: number,
  timeoutMs: number,
  token: string | null = null,
  cancel?: AbortSignal,
): Promise<ProjectHealth> {
  const failed = (error: string): ProjectHealth => ({ ok: false, projectDir: null, serverPid: null, error });
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetch(loopbackUrl(port, "/api/status"), {
      signal: cancel ? AbortSignal.any([timeout, cancel]) : timeout,
      headers: tokenHeaders(token),
    });
    if (!res.ok) return failed(`HTTP ${res.status}`);
    const body = (await res.json()) as { projectDir?: unknown; server?: { pid?: unknown } };
    if (typeof body.projectDir !== "string") return failed("not an n-dx server (no projectDir)");
    const pid = body.server?.pid;
    const serverPid = typeof pid === "number" && Number.isInteger(pid) && pid > 0 ? pid : null;
    return { ok: true, projectDir: body.projectDir, serverPid, error: null };
  } catch (err) {
    return failed((err as Error).message);
  }
}

/** Whether `a` and `b` name one directory: equal once resolved, or once symlinks (macOS's /var → /private/var) are followed. */
function sameDirectory(a: string, b: string): boolean {
  const left = resolve(a);
  const right = resolve(b);
  if (left === right) return true;
  try {
    return realpathSync.native(left) === realpathSync.native(right);
  } catch {
    return false; // one of them does not exist, so they cannot be shown to be the same
  }
}

/**
 * Where the child publishes its port for `repoRoot`.
 *
 * Asked of the resolver rather than joined to the root, because the child
 * (`server/start.ts`) writes it there: `.n-dx-web.port` on a legacy project,
 * `.ndx/web.port` on a migrated one. Reading a fixed name would wait out the
 * whole port-file timeout on every migrated project and mark it unreachable.
 */
function portFilePath(repoRoot: string): string {
  return resolveLayout(repoRoot).webPortFile;
}

function readPortFile(repoRoot: string): number | null {
  try {
    const port = parseInt(readFileSync(portFilePath(repoRoot), "utf-8").trim(), 10);
    return Number.isInteger(port) && port > 0 ? port : null;
  } catch {
    return null;
  }
}

function removePortFile(repoRoot: string): void {
  try {
    const path = portFilePath(repoRoot);
    if (existsSync(path)) unlinkSync(path);
  } catch {
    // The child overwrites it anyway; this only shortens the stale window.
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A pid the hub adopted rather than spawned, with the identity it had when adopted. */
interface AdoptedProcess {
  pid: number;
  /** {@link readProcessIdentity} at adoption; null when it could not be read, which forbids every signal. */
  identity: string | null;
}

/**
 * Whether the pid still names the adopted process: `same` may be signalled;
 * `different` (another process, or the hub's own pid) never; `unavailable`
 * when no identity is known or it could not be read now, so it cannot tell.
 */
async function adoptedIdentity(adopted: AdoptedProcess): Promise<"same" | "different" | "unavailable"> {
  if (adopted.pid === process.pid) return "different";
  if (adopted.identity === null) return "unavailable";
  const now = await readProcessIdentity(adopted.pid);
  if (now === null) return "unavailable";
  return now === adopted.identity ? "same" : "different";
}

/**
 * Stop a process the hub did not spawn: SIGTERM, wait, SIGKILL. The identity
 * is checked again before each signal; a pid that names another process, or
 * that cannot be identified while it is alive, is left alone, and the result
 * says which. One that has exited by then is stopped.
 */
async function stopForeignPid(adopted: AdoptedProcess, graceMs: number): Promise<"stopped" | "different" | "unavailable"> {
  const before = await adoptedIdentity(adopted);
  if (before === "different") return "different";
  if (before === "unavailable") return isPidAlive(adopted.pid) ? "unavailable" : "stopped";
  try {
    process.kill(adopted.pid, "SIGTERM");
  } catch {
    return "stopped"; // already gone
  }
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(adopted.pid)) return "stopped";
    await sleep(100);
  }
  const after = await adoptedIdentity(adopted);
  if (after === "different") return "different";
  if (after === "unavailable") return isPidAlive(adopted.pid) ? "unavailable" : "stopped";
  try {
    process.kill(adopted.pid, "SIGKILL");
  } catch {
    // gone between the check and the kill
  }
  return "stopped";
}

/**
 * What {@link ProjectSupervisor.stop} left behind: the server is gone, or it
 * is still running at `pid` because the hub could not stop it.
 */
export type StopOutcome = { stopped: true } | { stopped: false; pid: number };

/** Supervises the server process for one registered project. */
export class ProjectSupervisor {
  readonly record: ProjectRecord;
  private readonly opts: typeof DEFAULTS & Pick<SupervisorOptions, UndefaultedOption>;

  private handle: ManagedChild | null = null;
  private state: ChildState = "stopped";
  private attached = false;
  private respawns = 0;
  private lastHealthAt: string | null = null;
  private lastError: string | null = null;
  /** Set while a stop is in progress so the child's exit is not read as a crash. */
  private stopping = false;
  /** Serialises start/stop/health so a health tick cannot respawn mid-stop. */
  private inFlight: Promise<void> = Promise.resolve();
  /** The recorded process this supervisor adopted (or is replacing), when it did not spawn it. */
  private adopted: AdoptedProcess | null = null;
  /** Set by {@link close}: from then on nothing here signals or spawns, except the close's own stop. */
  private closed = false;
  /** Aborted by {@link close}, ending a probe in flight so the close need not wait out its timeout. */
  private readonly cancel = new AbortController();

  constructor(record: ProjectRecord, options: SupervisorOptions = {}) {
    this.record = record;
    this.opts = { ...DEFAULTS, ...options };
  }

  /**
   * The live status. A withheld server reports `unreachable`, no port and why,
   * whatever its health answers: nothing is routed to a port the hub does not
   * report. {@link workPort} still names it, for counting the work on it.
   */
  status(): ChildStatus {
    const withheld = this.withheld();
    return {
      state: withheld ? "unreachable" : this.state,
      pid: this.record.pid,
      port: withheld ? null : this.record.port,
      attached: this.attached,
      respawns: this.respawns,
      lastHealthAt: this.lastHealthAt,
      lastError: withheld ? this.withheldReason() : this.lastError,
    };
  }

  /** Why the recorded server is withheld: waiting to be replaced, or not yet shown to be this project's. */
  withheldReason(): string {
    return this.confirmed() ? pendingReplacementReason(this.record.pid) : unconfirmedRecordedReason(this.record.pid);
  }

  /**
   * Whether the recorded server is one marked for replacement that is still
   * the record's: started by another binary, not yet stopped and replaced by
   * one from the hub's entry. It serves nothing through the hub until then.
   */
  withheld(): boolean {
    return this.record.pendingReplacement === true && this.handle === null && this.record.port !== null;
  }

  /**
   * Whether the recorded server is known to be this project's: spawned here,
   * or one that answered for the record's directory naming the recorded pid.
   * A record loaded from the registry is neither until attach, or a later
   * health check, has had that answer.
   */
  private confirmed(): boolean {
    return this.handle !== null || (this.adopted !== null && this.adopted.pid === this.record.pid);
  }

  /**
   * The port the recorded server listens on, withheld or not: for reading the
   * runs and live work on it, which still count while it is withheld: the hub
   * managing work already on that server. Never for routing a client's
   * request or starting new work — that is {@link status}'s port. None for a
   * withheld record whose server is not {@link confirmed}: that port may
   * answer for another project, whose work is not this one's to take.
   */
  workPort(): number | null {
    if (this.withheld() && !this.confirmed()) return null;
    return this.record.port;
  }

  /** `GET /api/status` on `port`, with this supervisor's timeout and token. */
  private probe(port: number): ReturnType<typeof checkProjectHealth> {
    return checkProjectHealth(port, this.opts.healthTimeoutMs, this.opts.token ?? null, this.cancel.signal);
  }

  /** Whether a status answer came from this project's server: its directory is the record's repository. */
  private answersForProject(health: ProjectHealth): boolean {
    return health.ok && health.projectDir !== null && sameDirectory(health.projectDir, this.record.repoRoot);
  }

  /** Whether a status answer is this project's server naming the adopted pid as its own. */
  private namesAdopted(health: ProjectHealth, adopted: AdoptedProcess): boolean {
    return health.serverPid === adopted.pid && this.answersForProject(health);
  }

  /**
   * Read the identity of an adopted pid that has none, after `health` (a
   * status answer for this repository naming that pid). Attach reads it once,
   * before its probe; a read that failed then (a PowerShell past its timeout,
   * a missing lsof) would otherwise leave the server unstoppable for the hub's
   * whole life. The server may exit after answering and its pid be reused
   * before the read, so the identity read is only a candidate: it is kept
   * once a fresh answer, taken after the read, still names the pid for this
   * project. A probe cancelled by {@link close} fails, so it keeps nothing.
   */
  private async identifyAdopted(health: ProjectHealth): Promise<void> {
    const adopted = this.adopted;
    if (!adopted || adopted.identity !== null || !this.namesAdopted(health, adopted)) return;
    const candidate = await readProcessIdentity(adopted.pid);
    const port = this.record.port;
    if (candidate === null || port === null || this.closed) return;
    const fresh = await this.probe(port);
    if (this.closed || this.adopted !== adopted || !this.namesAdopted(fresh, adopted)) return;
    this.adopted = { pid: adopted.pid, identity: candidate };
  }

  /** Record a health check that answered: healthy, and seen, as of now. */
  private markHealthy(): void {
    this.state = "healthy";
    this.lastHealthAt = new Date().toISOString();
    this.record.lastSeen = this.lastHealthAt;
  }

  /** Run `fn` after whatever lifecycle operation is currently in flight. */
  private serialize(fn: () => Promise<void>): Promise<void> {
    const next = this.inFlight.then(fn, fn);
    this.inFlight = next.catch(() => {});
    return next;
  }

  /**
   * Resolves once the lifecycle operation in flight now (a start, an attach,
   * a stop or a health tick) has finished. Never rejects.
   */
  settled(): Promise<void> {
    return this.inFlight;
  }

  /** Spawn the project server and wait for it to publish its port. */
  start(): Promise<void> {
    return this.serialize(() => this.spawnAndWait());
  }

  /**
   * Retire this supervisor. Nothing queued or in flight signals a process or
   * spawns one after this is called: a probe in flight is cancelled, and each
   * operation still running stops at its next step. Resolves once they have,
   * after stopping the server when `stopChildren` is set; otherwise the server
   * is left running for the next hub to adopt, unless it has not published its
   * port yet, which no hub could adopt.
   */
  close(options: { stopChildren: boolean }): Promise<void> {
    this.closed = true;
    this.cancel.abort();
    return this.serialize(async () => {
      // A child that has not published its port leaves a record the next hub
      // cannot adopt, so it would start a second server: stop it here, through
      // the handle, rather than wait out the port timeout.
      const unready = this.handle !== null && this.record.port === null;
      if (options.stopChildren || unready) await this.stopNow();
    });
  }

  /**
   * Adopt the recorded process if it is alive and answering for this
   * repository; otherwise spawn a fresh one. Used on hub restart.
   *
   * A record marked for replacement (`pendingReplacement`) has its live
   * server replaced instead of adopted, so whatever another binary started
   * does not keep serving; one that cannot be stopped yet is withheld.
   */
  attach(): Promise<void> {
    return this.serialize(async () => {
      if (this.closed) return;
      const { pid, port } = this.record;
      if (pid && port && isPidAlive(pid)) {
        // Read before the probe, while the pid is the one the registry recorded:
        // every later signal to it is checked against this.
        const identity = await readProcessIdentity(pid);
        const health = await this.probe(port);
        if (this.closed) return;
        const forProject = this.answersForProject(health);
        if (forProject) {
          // Eligible for a signal only when the server names the recorded pid as its own.
          this.adopted = health.serverPid === pid ? { pid, identity } : null;
          // A read that failed before the probe gets one more try now that the server has named the pid.
          await this.identifyAdopted(health);
          if (this.closed) return;
          if (this.adopted === null) {
            this.opts.log?.(
              `[hub] ${this.record.id}: server on port ${port} reports pid ${health.serverPid ?? "none"}, not ${pid}; the hub will not signal it`,
            );
          } else if (this.adopted.identity === null) {
            this.opts.log?.(`[hub] ${this.record.id}: cannot identify pid ${pid}; the hub will not signal it`);
          }
          if (this.record.pendingReplacement) {
            this.opts.log?.(`[hub] ${this.record.id}: replacing server pid ${pid} started from a recorded binary`);
            await this.replaceRecorded();
            return;
          }
          this.attached = true;
          this.markHealthy();
          this.lastError = null;
          this.opts.log?.(`[hub] attached ${this.record.id} (pid ${pid}, port ${port})`);
          return;
        }
        this.lastError = health.ok
          ? `port ${port} answers for ${health.projectDir}, not ${this.record.repoRoot}`
          : health.error;
      }
      this.opts.log?.(`[hub] ${this.record.id}: recorded server not running — spawning`);
      await this.spawnAndWait();
    });
  }

  /**
   * Stop the project server, escalating SIGTERM→SIGKILL. Idempotent. Answers
   * still running when the server outlives it: an adopted server whose
   * identity cannot be read, or one a closed supervisor no longer signals.
   */
  async stop(): Promise<StopOutcome> {
    let outcome: StopOutcome = { stopped: true };
    await this.serialize(async () => {
      if (!this.closed) {
        outcome = await this.stopNow();
        return;
      }
      const pid = this.record.pid;
      if (pid && isPidAlive(pid)) outcome = { stopped: false, pid };
    });
    return outcome;
  }

  /**
   * One health tick. Marks the child unreachable when it stops answering and
   * respawns it once; after that the state stays visible for the operator.
   */
  healthCheck(): Promise<void> {
    return this.serialize(async () => {
      if (this.closed) return;
      // Before the "stopped" return: an attach that found no binary leaves a
      // withheld record "stopped". One stopped on request has no port, so is
      // not withheld. Its answer would prove nothing about its binary: try the
      // replacement again instead, without spending the respawn budget on it.
      if (this.withheld()) {
        await this.replaceRecorded();
        return;
      }
      if (this.state === "stopped" || this.record.port === null) return;
      const health = await this.probe(this.record.port);
      if (this.closed) return;
      if (health.ok) {
        await this.identifyAdopted(health);
        if (this.closed) return;
        this.markHealthy();
        this.lastError = null;
        return;
      }
      this.lastError = health.error;
      this.state = "unreachable";
      if (this.respawns >= MAX_RESPAWNS) {
        this.opts.log?.(`[hub] ${this.record.id} unreachable (${health.error}); respawn budget used`);
        return;
      }
      this.opts.log?.(`[hub] ${this.record.id} unreachable (${health.error}); respawning`);
      const outcome = await this.stopNow();
      if (this.closed) return;
      // A refused stop started nothing, so it is not the one respawn: the
      // next tick tries the stop, and the identity read it needs, again.
      if (!outcome.stopped) return;
      this.respawns++;
      await this.spawnAndWait();
    });
  }

  /**
   * Stop the recorded server of a record marked for replacement and spawn one
   * from the hub's entry. One that cannot be stopped yet (its identity cannot
   * be read) keeps running, withheld; the next health check calls this again.
   * One that has exited is simply replaced.
   */
  private async replaceRecorded(): Promise<void> {
    // Before anything else: a server confirmed now is stopped under the
    // identity guard rather than forgotten, and its work counts meanwhile.
    await this.confirmRecorded();
    if (this.closed) return;
    // Nothing to replace it with: stopping it now would leave a record with
    // no port, which no health check retries. Keep it withheld until there is.
    if (!this.currentNdxBin()) {
      // Not "stopped", which would let spawnAndWait start a server beside it.
      this.state = "unreachable";
      this.attached = false;
      this.lastError = NO_NDX_BIN;
      return;
    }
    const outcome = await this.stopNow();
    if (this.closed) return;
    if (outcome.stopped) {
      await this.spawnAndWait();
      return;
    }
    // Not "stopped", which would let spawnAndWait start a server beside it.
    this.state = "unreachable";
    this.attached = false;
    this.opts.log?.(`[hub] ${this.record.id}: ${pendingReplacementReason(outcome.pid)}`);
  }

  /**
   * Ask a live recorded server that was not confirmed at attach (its probe
   * failed, or the port answered for another project or pid) once more. If it
   * now answers for this project naming the recorded pid, it is adopted, with
   * an identity read under {@link identifyAdopted}'s rule: the stop that
   * follows then signals it, or keeps it when it cannot be identified,
   * instead of forgetting a live server and spawning a second one beside it.
   */
  private async confirmRecorded(): Promise<void> {
    const { pid, port } = this.record;
    if (this.confirmed() || !pid || !port || !isPidAlive(pid)) return;
    const health = await this.probe(port);
    if (this.closed || this.record.pid !== pid || this.adopted !== null) return;
    if (health.serverPid !== pid || !this.answersForProject(health)) return;
    this.adopted = { pid, identity: null };
    this.opts.log?.(`[hub] ${this.record.id}: recorded server pid ${pid} now answers for this project`);
    await this.identifyAdopted(health);
  }

  /** The binary a server would be spawned from now; empty when there is none. */
  private currentNdxBin(): string {
    return (this.opts.ndxBinOf?.() ?? this.opts.ndxBin) || "";
  }

  private async spawnAndWait(): Promise<void> {
    if (this.closed) return;
    if (this.state !== "stopped" && this.record.pid && isPidAlive(this.record.pid)) return;

    const ndxBin = this.currentNdxBin();
    if (!ndxBin) {
      this.state = "stopped";
      this.lastError = NO_NDX_BIN;
      return;
    }
    const { cmd, args } = buildServeCommand(ndxBin, this.record.repoRoot, this.opts.tokenFile);
    removePortFile(this.record.repoRoot);
    this.stopping = false;
    this.attached = false;
    this.state = "starting";
    this.lastError = null;

    // Inherit stdio: a dashboard server logs little, and buffering a daemon's
    // output for its whole life (what "pipe" would do) is a leak.
    const env = this.opts.holdFile ? { ...process.env, [UPDATE_HOLD_ENV]: this.opts.holdFile } : undefined;
    const handle = spawnManaged(cmd, args, { cwd: this.record.repoRoot, stdio: "inherit", windowsHide: true, ...(env ? { env } : {}) });
    this.handle = handle;
    this.adopted = null;
    this.record.pid = handle.pid ?? null;
    this.record.port = null;
    // The server this record names is now one from the hub's own entry.
    if (handle.pid !== undefined) delete this.record.pendingReplacement;

    let exited = false;
    let exitCode: number | null = null;
    void handle.done.then((result) => {
      exited = true;
      exitCode = result.exitCode;
      if (this.handle === handle) {
        this.handle = null;
        this.record.pid = null;
        this.record.port = null;
        if (!this.stopping) {
          this.state = "stopped";
          this.lastError = `exited with code ${result.exitCode ?? "null"}`;
          this.opts.log?.(`[hub] ${this.record.id} exited (${result.exitCode ?? "signal"})`);
        }
      }
    });

    if (handle.pid === undefined) {
      this.state = "stopped";
      this.lastError = `could not spawn ${cmd}`;
      return;
    }

    const deadline = Date.now() + this.opts.portFileTimeoutMs;
    // A close mid-wait leaves the child to the close: stopped with it, or left for the next hub.
    while (Date.now() < deadline && !exited && !this.closed) {
      const port = readPortFile(this.record.repoRoot);
      if (port !== null) {
        this.record.port = port;
        const health = await this.probe(port);
        if (health.ok) {
          this.markHealthy();
          this.opts.log?.(`[hub] ${this.record.id} up (pid ${handle.pid}, port ${port})`);
          return;
        }
        // Port published but not answering yet — keep polling until the deadline.
      }
      await sleep(100);
    }

    if (this.closed && !exited) return;
    if (exited) {
      this.lastError = `exited with code ${exitCode ?? "null"} before publishing a port`;
    } else {
      this.lastError = `no port published within ${this.opts.portFileTimeoutMs}ms`;
      await this.stopNow();
    }
    this.state = "stopped";
  }

  private async stopNow(): Promise<StopOutcome> {
    this.stopping = true;
    const handle = this.handle;
    const pid = this.record.pid;
    if (handle) {
      await killWithFallback(handle, this.opts.stopGraceMs);
    } else if (pid && isPidAlive(pid)) {
      // Last chance to identify a server adopted without an identity: a live
      // answer naming its pid. Not after close(), whose probes are cancelled.
      if (this.adopted?.pid === pid && this.adopted.identity === null && this.record.port !== null && !this.closed) {
        await this.identifyAdopted(await this.probe(this.record.port));
      }
      // A pid this supervisor neither spawned nor adopted is never signalled, only forgotten.
      const adopted = this.adopted?.pid === pid ? this.adopted : null;
      const result = adopted ? await stopForeignPid(adopted, this.opts.stopGraceMs) : "different";
      if (result === "unavailable" && this.adopted === adopted && isPidAlive(pid)) {
        // Proven to be this project's server at attach, but its identity
        // cannot be read now, so it cannot be signalled. It is still running:
        // keep its pid, port and adoption, so the hub neither reports it
        // stopped nor starts a second server beside it, a later stop or
        // health check tries again, and the next hub can adopt it again.
        this.stopping = false;
        this.attached = false;
        // Not "stopped": that state lets spawnAndWait start a server beside it.
        // Only attach reaches here from "stopped", just after the server answered.
        if (this.state === "stopped") this.state = "healthy";
        this.lastError = `pid ${pid} is still running but could not be identified, so the hub did not stop it`;
        this.opts.log?.(`[hub] ${this.record.id}: ${this.lastError}`);
        return { stopped: false, pid };
      }
      if (result === "different") {
        this.opts.log?.(
          `[hub] ${this.record.id}: pid ${pid} is not the server it adopted; forgetting it without a signal`,
        );
      }
    }
    this.handle = null;
    this.adopted = null;
    this.record.pid = null;
    this.record.port = null;
    this.attached = false;
    this.state = "stopped";
    removePortFile(this.record.repoRoot);
    return { stopped: true };
  }
}
