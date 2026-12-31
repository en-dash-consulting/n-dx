/**
 * Extension sidecars: the hub's second kind of child, next to the project
 * servers in children.ts (docs/architecture/extensions.md, "Sidecar lifecycle").
 *
 * The hub knows nothing about manifests. For `/x/<name>/` it asks n-dx —
 * `ndx extensions sidecar <name> --json`, spawned like every other
 * orchestration call — for a launch plan: the bin, the contract environment,
 * the health path, the idle limit and the log file. Discovery, approval and
 * the config check therefore happen in core, in the same place `ndx <name>`
 * does them, and the hub only runs what the plan names.
 *
 * ## Lifecycle
 *
 * - **Lazy start.** The first request starts the bin on an ephemeral loopback
 *   port (`PORT`) and holds until `health` answers 200, up to
 *   {@link SIDECAR_START_TIMEOUT_MS}; then 503 naming the log file. A 200
 *   counts only from a server that also answers a wrong launch secret with 401
 *   or 403, as the contract requires of every sidecar: another server on the
 *   port, however slow the bin is to bind it, does not. Any other status, or a
 *   closed connection, is no rejection. That catches a port taken by accident,
 *   not a program written to imitate a sidecar. A bin that exits within
 *   {@link SIDECAR_SETTLE_MS} of a counted 200 is never running. Probing ends
 *   with the launch: after a stop or an exit nothing more is sent to the port.
 *   A bin that exits before answering because its port was taken is started
 *   again on another port, up to {@link SIDECAR_PORT_ATTEMPTS} starts. Each
 *   start passes the memory floor and a fresh plan, and none is spawned once
 *   the shared timeout has run out.
 * - **Idle stop.** {@link SidecarManager.sweepIdle} stops a sidecar with no
 *   request in flight, no open WebSocket and no traffic for `idleStopMinutes`.
 * - **Crash handling.** An exit the hub did not ask for is a crash; the next
 *   request restarts it, except after {@link SIDECAR_CRASH_LIMIT} crashes in
 *   {@link SIDECAR_CRASH_WINDOW_MS}, when starts are refused until the oldest
 *   of them ages out. A start that never turns healthy counts as a crash, or a
 *   broken sidecar would be respawned by every request; a lost port retried
 *   within the same request counts only when the last start loses it too.
 * - **Budget.** No sidecar starts while available memory is at or below the
 *   hub's memory floor (`hub.memoryFloorBytes`), the one the admission gate
 *   holds agent runs to, so a sidecar never starves the project servers.
 *
 * Output goes to the plan's log file (`<ndx home>/ext/<name>/logs/`), never
 * buffered in the hub.
 *
 * @module web/hub/sidecars
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { appendFileSync, mkdirSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { dirname } from "node:path";
import { exec, killWithFallback, spawnManaged } from "./exec-gateway.js";
import type { ManagedChild } from "./exec-gateway.js";

/** How long the first request waits for `health` before answering 503. */
export const SIDECAR_START_TIMEOUT_MS = 20_000;
/**
 * How long a sidecar must stay alive after its first healthy answer before it
 * is marked running, so one that dies as it comes up is a failed start. It is
 * not what tells our sidecar from another server on its port:
 * {@link SidecarManager.poll} does, however slow the bin is to bind.
 */
export const SIDECAR_SETTLE_MS = 250;
/**
 * Starts one request may make when the bin loses its port before answering:
 * the port is free when the hub asks, not when the bin binds it. All of them
 * share {@link SIDECAR_START_TIMEOUT_MS}; the last lost port is a crash.
 */
export const SIDECAR_PORT_ATTEMPTS = 3;
/**
 * How much of the end of a launch's log output is searched for its bind
 * error. A sidecar logs it just before it exits; one further back is left to
 * the listener check, so a large log never blocks or bloats the hub.
 */
export const SIDECAR_LOG_TAIL_BYTES = 64 * 1024;
/** The longest the hub waits to learn whether something listens on a lost port. */
const LISTEN_PROBE_MS = 1_000;
/** Crashes within {@link SIDECAR_CRASH_WINDOW_MS} after which restarts back off. */
export const SIDECAR_CRASH_LIMIT = 3;
export const SIDECAR_CRASH_WINDOW_MS = 5 * 60_000;

/**
 * The refusal of a hub that has no n-dx CLI to ask about extensions: started
 * without `--ndx-cli`, and none found beside its own package. It reports the
 * fault on `/api/hub/health`, and the next `ndx start` replaces it with a
 * hub that has one.
 */
export const NO_NDX_CLI = "This hub has no n-dx CLI to ask about extensions; the next `ndx start` replaces it with one that has.";

/** An extension name, as the manifest validator allows it. Anything else is no sidecar. */
const EXTENSION_NAME = /^[a-z0-9][a-z0-9-]*$/;
const LOOPBACK = "127.0.0.1";

/** What `ndx extensions sidecar <name> --json` prints on success. */
export interface SidecarPlan {
  name: string;
  /** The Node n-dx runs on; extensions run with the same one. */
  execPath: string;
  bin: string;
  cwd: string;
  /** The full environment, contract variables included. `PORT` is added by the hub. */
  env: Record<string, string | undefined>;
  health: string;
  idleStopMinutes: number;
  logFile: string;
}

export type PlanResult =
  | { ok: true; plan: SidecarPlan }
  /** `reason` is core's: `none` (no such sidecar), `refused` (not enabled, missing bin), `config`, `state`, or `error`. */
  | { ok: false; reason: string; error: string };

/** Asks n-dx for the launch plan of one sidecar. */
export type PlanSidecar = (name: string) => Promise<PlanResult>;

export type EnsureResult =
  | { ok: true; port: number }
  /** `reason` is core's, when n-dx refused the plan: `none` or `refused` (both 404), `config`, `state`, `error`. */
  | { ok: false; status: number; error: string; logFile: string | null; reason?: string; retryAfterSeconds?: number };

export type SidecarState = "starting" | "running" | "stopped";

export interface SidecarStatus {
  name: string;
  state: SidecarState;
  pid: number | null;
  port: number | null;
  logFile: string | null;
  /** Crashes still inside the backoff window. */
  recentCrashes: number;
  lastError: string | null;
  openSockets: number;
}

export interface SidecarManagerOptions {
  /** Null when the hub was started without an n-dx CLI to ask; every start is then refused. */
  plan: PlanSidecar | null;
  memoryFloorBytes: number;
  /** Available memory, or null when the machine cannot be read (which admits). */
  freeMemory: () => number | null;
  startTimeoutMs?: number;
  healthPollMs?: number;
  healthTimeoutMs?: number;
  settleMs?: number;
  stopGraceMs?: number;
  crashLimit?: number;
  crashWindowMs?: number;
  /** Clock for idle and crash bookkeeping. */
  now?: () => number;
  log?: (message: string) => void;
  /**
   * Whether each sidecar is mounted under a key (`/x/<name>/~<key>/`) as well
   * as at `/x/<name>/`. On when the hub requires the per-user token: a
   * browser loads a page's scripts, styles and images with no custom header,
   * so the key in the path is what admits them ({@link SidecarManager.mountBase}).
   */
  mountKeys?: boolean;
}

/** How long the hub waits on one `ndx extensions …` question before giving up on it. */
export const NDX_CLI_TIMEOUT_MS = 30_000;

/** Why an `ndx extensions …` call gave no answer: its stderr, else the spawn error, else its exit code. */
export function ndxCliFailureDetail(result: Awaited<ReturnType<typeof exec>>): string {
  return result.stderr.trim() || result.error?.message || `exit code ${result.exitCode ?? "null"}`;
}

/**
 * The plan function for a hub that knows where n-dx's CLI is: spawn
 * `<node> <ndxCli> extensions sidecar <name> --json` from `cwd` and parse it.
 * `cwd` is the n-dx home, so the `project` discovery source finds nothing: a
 * sidecar is served machine-wide, from the user, global and dev sources.
 */
export function ndxCliPlanner(ndxCli: string, cwd: string, timeoutMs = NDX_CLI_TIMEOUT_MS): PlanSidecar {
  return async (name) => {
    const result = await exec(process.execPath, [ndxCli, "extensions", "sidecar", name, "--json"], { cwd, timeout: timeoutMs });
    const lastLine = result.stdout.trim().split("\n").pop() ?? "";
    let body: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(lastLine);
      if (parsed !== null && typeof parsed === "object") body = parsed as Record<string, unknown>;
    } catch {
      body = null; // reported below with whatever stderr said
    }
    if (result.exitCode === 0 && body && typeof body.bin === "string") {
      return { ok: true, plan: body as unknown as SidecarPlan };
    }
    if (body && typeof body.error === "string") {
      return { ok: false, reason: typeof body.reason === "string" ? body.reason : "error", error: body.error };
    }
    return { ok: false, reason: "error", error: `Could not ask n-dx for the ${name} sidecar: ${ndxCliFailureDetail(result)}` };
  };
}

/** A free loopback port, asked of the OS. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, LOOPBACK, () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** A launch whose bin exited on its own before answering, having lost its port. */
interface LostPort {
  lostPort: true;
  pid: number | undefined;
  /** The sidecar's generation right after that exit; a stop since raises it. */
  generation: number;
}

/**
 * Whether `port` was lost to another process: the end of the output written
 * to `logFile` since `offset` reports EADDRINUSE for it, or something still
 * listens on it. The listener probe never outlasts `deadline`.
 */
async function portLost(port: number, logFile: string, offset: number, deadline: number): Promise<boolean> {
  if (await reportsAddressInUse(logFile, offset, port)) return true;
  const left = deadline - Date.now();
  return left > 0 && (await listening(port, Math.min(LISTEN_PROBE_MS, left)));
}

/**
 * Whether a line in the last {@link SIDECAR_LOG_TAIL_BYTES} of `logFile`, and
 * past `offset`, reports EADDRINUSE for `port`. A tail that starts after
 * `offset` drops its first line, which may be cut: a cut port number must not
 * match another port.
 */
export async function reportsAddressInUse(logFile: string, offset: number, port: number): Promise<boolean> {
  let text: string;
  try {
    const file = await open(logFile, "r");
    try {
      const { size } = await file.stat();
      const start = Math.max(offset, size - SIDECAR_LOG_TAIL_BYTES);
      const buffer = Buffer.alloc(Math.max(0, size - start));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, start);
      text = buffer.toString("utf-8", 0, bytesRead);
      if (start > offset) {
        const newline = text.indexOf("\n");
        text = newline === -1 ? "" : text.slice(newline + 1);
      }
    } finally {
      await file.close();
    }
  } catch {
    return false; // no log to read: the listener check still decides
  }
  const forPort = new RegExp(`(?<![0-9])${port}(?![0-9])`);
  return text.split("\n").some((line) => line.includes("EADDRINUSE") && forPort.test(line));
}

/** Whether anything accepts a connection on the loopback `port` within `timeoutMs`. */
function listening(port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, LOOPBACK);
    const done = (held: boolean): void => {
      socket.destroy();
      resolve(held);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
}

/** What a start's wrong-secret probes got instead of a rejection. */
interface Unrejected {
  /** Null until one got a status other than 401 or 403. A 200 is never replaced by another status. */
  answer: { port: number; status: number } | null;
}

/** The statuses by which a sidecar rejects a wrong secret. No other answer counts. */
const isRejection = (status: number): boolean => status === 401 || status === 403;

/** A fresh `X-Ndx-Sidecar-Secret` value. A launch's decoy is one too, so the two look alike. */
const launchSecret = (): string => randomBytes(32).toString("hex");

function megabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * Plan refusals as HTTP. No such sidecar, and one that must not run (disabled,
 * unapproved, missing bin), are both 404: either way nothing is mounted at the
 * name, and the body's `reason` and message say which. Anything else is 503.
 */
function statusForReason(reason: string): number {
  return reason === "none" || reason === "refused" ? 404 : 503;
}

class Sidecar {
  state: SidecarState = "stopped";
  handle: ManagedChild | null = null;
  /** Aborted when `handle` is let go, so nothing goes on probing its port. */
  launch: AbortController | null = null;
  port: number | null = null;
  secret: string | null = null;
  logFile: string | null = null;
  idleStopMs = 0;
  crashes: number[] = [];
  lastError: string | null = null;
  lastActivity = 0;
  inflight = 0;
  sockets = 0;
  /** Bumped whenever an instance is let go, so releases from its connections no longer count. */
  generation = 0;
  /** The last instance that exited on its own, so a revalidation it raced can tell a crash from a stop. */
  crashed: ManagedChild | null = null;
  starting: Promise<EnsureResult> | null = null;

  constructor(readonly name: string) {}
}

/** Starts, tracks and stops every sidecar the hub runs. */
export class SidecarManager {
  private readonly sidecars = new Map<string, Sidecar>();
  private readonly opts: SidecarManagerOptions;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  /** Set by {@link stopAll}: from then on nothing is spawned, or it would outlive the hub. */
  private closed = false;
  /** One key per sidecar name for the hub's lifetime, so a restart of the sidecar keeps open tabs working. */
  private readonly mountKeys = new Map<string, string>();

  constructor(options: SidecarManagerOptions) {
    this.opts = options;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => {});
  }

  /** Whether `name` could address a sidecar at all; anything else is a 404 without asking n-dx. */
  static isName(name: string): boolean {
    return EXTENSION_NAME.test(name);
  }

  list(): SidecarStatus[] {
    return Array.from(this.sidecars.values(), (s) => ({
      name: s.name,
      state: s.state,
      pid: s.handle?.pid ?? null,
      port: s.port,
      logFile: s.logFile,
      recentCrashes: this.recentCrashes(s).length,
      lastError: s.lastError,
      openSockets: s.sockets,
    })).sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * The port of `name`'s running sidecar, starting it first when it is not.
   * Concurrent first requests share one start.
   */
  ensure(name: string, touchActivity = true): Promise<EnsureResult> {
    if (!SidecarManager.isName(name)) {
      return Promise.resolve({ ok: false, status: 404, error: `No extension sidecar is named "${name}"`, logFile: null, reason: "none" });
    }
    let s = this.sidecars.get(name);
    if (!s) {
      s = new Sidecar(name);
      this.sidecars.set(name, s);
    }
    if (s.starting) return s.starting;
    const sidecar = s;
    const starting = (sidecar.state === "running" ? this.revalidate(sidecar, touchActivity) : this.start(sidecar)).finally(() => {
      sidecar.starting = null;
    });
    sidecar.starting = starting;
    return starting;
  }

  /**
   * The key `name` is mounted under, minted on first use; null when the hub
   * runs without the token. The key is a read-write capability for that one
   * sidecar's mount and nothing else: it is not a hub session, admits no
   * `/api/hub/*` or `/p/<id>/` request, and dies with the hub.
   */
  mountKey(name: string): string | null {
    if (!this.opts.mountKeys || !SidecarManager.isName(name)) return null;
    let key = this.mountKeys.get(name);
    if (!key) {
      key = randomBytes(24).toString("base64url");
      this.mountKeys.set(name, key);
    }
    return key;
  }

  /** Whether `key` is `name`'s mount key, compared in constant time. */
  isMountKey(name: string, key: string): boolean {
    const expected = this.opts.mountKeys ? this.mountKeys.get(name) : undefined;
    if (!expected) return false;
    const a = Buffer.from(key);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /**
   * Where a browser reaches `name`'s app, trailing slash included:
   * `/x/<name>/~<key>/` with the token, `/x/<name>/` without. Sent to the
   * sidecar as `NDX_BASE_PATH` at launch and as `X-Ndx-Base-Path` on every
   * request, so an app that builds absolute links from either keeps them
   * under the key.
   */
  mountBase(name: string): string {
    const key = this.mountKey(name);
    return key ? `/x/${name}/~${key}/` : `/x/${name}/`;
  }

  /** Only the proxy receives this launch credential; it is never part of status JSON. */
  secret(name: string): string | null {
    return this.sidecars.get(name)?.secret ?? null;
  }

  private async revalidate(s: Sidecar, touchActivity: boolean): Promise<EnsureResult> {
    const handle = s.handle;
    let planned: PlanResult;
    try { planned = await this.opts.plan!(s.name); }
    catch { planned = { ok: false, reason: "error", error: "Could not revalidate the extension launch plan" }; }
    if (!planned.ok) {
      if (s.handle === handle) await this.stopSidecar(s);
      return this.refuse(s, statusForReason(planned.reason), planned.error, undefined, planned.reason);
    }
    if (this.closed) return this.refuseClosed(s);
    // It exited on its own while the plan was asked for: the plan still holds,
    // so start it again, as the next request would have.
    if (handle && s.handle !== handle && s.crashed === handle) return this.start(s);
    if (s.handle !== handle || s.port === null) {
      return this.refuse(s, 404, "The sidecar was stopped while revalidating its launch", undefined, "refused");
    }
    if (touchActivity) s.lastActivity = this.now();
    return { ok: true, port: s.port };
  }

  /**
   * A proxied request to `name` began; it holds the sidecar up until the
   * returned release is called. A release counts once, and one from an
   * instance the hub has since let go leaves its replacement's count alone.
   */
  beginRequest(name: string): () => void {
    return this.hold(name, "inflight");
  }

  /** A WebSocket to `name` opened; while any is open the sidecar is never idle. Release it on close. */
  openSocket(name: string): () => void {
    return this.hold(name, "sockets");
  }

  private hold(name: string, count: "inflight" | "sockets"): () => void {
    const s = this.sidecars.get(name);
    if (!s) return () => {};
    const generation = s.generation;
    s[count]++;
    s.lastActivity = this.now();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      s.lastActivity = this.now();
      if (s.generation === generation) s[count] = Math.max(0, s[count] - 1);
    };
  }

  /** Stop every running sidecar idle for its `idleStopMinutes`. */
  async sweepIdle(): Promise<void> {
    // Check even busy sidecars: an open socket cannot preserve revoked approval.
    for (const s of this.sidecars.values()) {
      if (s.state !== "running" || s.starting) continue;
      await this.ensure(s.name, false);
    }
    const now = this.now();
    const idle = Array.from(this.sidecars.values()).filter((s) =>
      s.state === "running" && s.inflight === 0 && s.sockets === 0 && now - s.lastActivity >= s.idleStopMs,
    );
    await Promise.all(idle.map((s) => {
      this.log(`[hub] sidecar ${s.name}: idle for ${Math.round(s.idleStopMs / 60_000)} min — stopping`);
      return this.stopSidecar(s);
    }));
  }

  /** Stop one sidecar. False when it was not running. */
  async stop(name: string): Promise<boolean> {
    const s = this.sidecars.get(name);
    if (!s || (!s.handle && !s.starting)) return false;
    await this.stopSidecar(s);
    return true;
  }

  /** Stop every sidecar for good: hub shutdown and `ndx hub stop`. Later starts are refused. */
  async stopAll(): Promise<void> {
    this.closed = true;
    await Promise.all(Array.from(this.sidecars.values(), (s) => this.stopSidecar(s)));
  }

  private get crashWindowMs(): number {
    return this.opts.crashWindowMs ?? SIDECAR_CRASH_WINDOW_MS;
  }

  private recentCrashes(s: Sidecar): number[] {
    const since = this.now() - this.crashWindowMs;
    s.crashes = s.crashes.filter((at) => at > since);
    return s.crashes;
  }

  private refuse(s: Sidecar, status: number, error: string, retryAfterSeconds?: number, reason?: string): EnsureResult {
    s.lastError = error;
    const logged = s.logFile ? ` See ${s.logFile}` : "";
    return {
      ok: false,
      status,
      error: `${error}${status === 503 ? logged : ""}`,
      logFile: s.logFile,
      ...(reason !== undefined ? { reason } : {}),
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    };
  }

  private recordCrash(s: Sidecar, error: string): void {
    s.crashes.push(this.now());
    s.lastError = error;
    this.log(`[hub] sidecar ${s.name}: ${error}`);
  }

  private refuseClosed(s: Sidecar): EnsureResult {
    return this.refuse(s, 503, `Not starting the ${s.name} sidecar: the hub is shutting down.`);
  }

  private async start(s: Sidecar): Promise<EnsureResult> {
    let generation = s.generation;
    if (this.closed) return this.refuseClosed(s);
    const limit = this.opts.crashLimit ?? SIDECAR_CRASH_LIMIT;
    const crashes = this.recentCrashes(s);
    if (crashes.length >= limit) {
      const windowMs = this.crashWindowMs;
      const retryAt = crashes[crashes.length - limit] + windowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((retryAt - this.now()) / 1000));
      return this.refuse(
        s,
        503,
        `The ${s.name} sidecar crashed ${crashes.length} times in the last ${Math.round(windowMs / 60_000)} minutes; the hub tries again in ${retryAfterSeconds}s.`,
        retryAfterSeconds,
      );
    }

    let deadline: number | undefined;
    const unrejected: Unrejected = { answer: null };
    for (let attempt = 1; ; attempt++) {
      const when = attempt === 1 ? "planning its launch" : "starting it on another port";
      // Every start, a retry too, passes the memory floor and runs a fresh
      // plan: the extension may have been disabled since the last one.
      const admitted = await this.admit(s, generation, when);
      if ("refused" in admitted) return admitted.refused;
      const port = await freePort();
      if (this.closed) return this.refuseClosed(s);
      if (generation !== s.generation) return this.stoppedWhile(s, when);
      if (deadline === undefined) deadline = Date.now() + (this.opts.startTimeoutMs ?? SIDECAR_START_TIMEOUT_MS);
      // All starts share one budget: a retry it no longer covers is not spawned.
      else if (Date.now() >= deadline) return this.timedOut(s, admitted.plan, unrejected);
      const outcome = await this.launch(s, admitted.plan, port, deadline, attempt < SIDECAR_PORT_ATTEMPTS, unrejected);
      if (!("lostPort" in outcome)) return outcome;
      this.log(`[hub] sidecar ${s.name}: lost port ${port} before answering (pid ${outcome.pid}); starting it on another port`);
      // Its exit let the instance go and raised the generation; only a stop since then counts.
      generation = outcome.generation;
    }
  }

  /**
   * The memory floor, then a fresh launch plan. stopAll or stop may run while
   * the plan is awaited; it saw no handle to stop, so it wins over the plan.
   */
  private async admit(s: Sidecar, generation: number, when: string): Promise<{ plan: SidecarPlan } | { refused: EnsureResult }> {
    if (this.closed) return { refused: this.refuseClosed(s) };
    if (generation !== s.generation) return { refused: this.stoppedWhile(s, when) };
    const available = this.opts.freeMemory();
    if (available !== null && available <= this.opts.memoryFloorBytes) {
      return {
        refused: this.refuse(
          s,
          503,
          `Not starting the ${s.name} sidecar: ${megabytes(available)} of memory is available, at or below the hub's memory floor of ${megabytes(this.opts.memoryFloorBytes)} (hub.memoryFloorBytes). Free some memory, or lower the floor.`,
        ),
      };
    }
    if (!this.opts.plan) return { refused: this.refuse(s, 503, NO_NDX_CLI) };
    const planned = await this.opts.plan(s.name);
    if (this.closed) return { refused: this.refuseClosed(s) };
    if (generation !== s.generation) return { refused: this.stoppedWhile(s, when) };
    if (!planned.ok) return { refused: this.refuse(s, statusForReason(planned.reason), planned.error, undefined, planned.reason) };
    return { plan: planned.plan };
  }

  private stoppedWhile(s: Sidecar, when: string): EnsureResult {
    return this.refuse(s, 404, `The sidecar was stopped while ${when}`, undefined, "refused");
  }

  /**
   * A start that ran out of {@link SIDECAR_START_TIMEOUT_MS}: one crash, so a
   * broken sidecar backs off. It names what answered a wrong secret with
   * anything but a rejection, when something did.
   */
  private timedOut(s: Sidecar, plan: SidecarPlan, { answer }: Unrejected): EnsureResult {
    const seconds = Math.round((this.opts.startTimeoutMs ?? SIDECAR_START_TIMEOUT_MS) / 1000);
    let failure = `did not answer ${plan.health} within ${seconds}s`;
    if (answer) {
      const [rule, fault] = answer.status === 200
        ? ["", "does not check the secret"]
        : ["; a sidecar must answer 401 or 403 to one", "does not reject the secret that way"];
      failure = `did not start within ${seconds}s: something on port ${answer.port} answered ${plan.health} with ${answer.status} to a wrong X-Ndx-Sidecar-Secret${rule}. Either another server holds the port, or the sidecar ${fault} on its health path`;
    }
    this.recordCrash(s, failure);
    return this.refuse(s, 503, `The ${s.name} sidecar ${failure}.`);
  }

  /**
   * One spawn of `plan` on `port`, waiting for health until `deadline`. When
   * `mayRetry` and the bin exits on its own before answering because `port`
   * was lost, the exit is no crash: the caller starts it again on another port.
   * `unrejected` is the whole start's record, kept up to date here.
   */
  private async launch(s: Sidecar, plan: SidecarPlan, port: number, deadline: number, mayRetry: boolean, unrejected: Unrejected): Promise<EnsureResult | LostPort> {
    s.logFile = plan.logFile;
    s.idleStopMs = plan.idleStopMinutes * 60_000;

    mkdirSync(dirname(plan.logFile), { recursive: true });
    appendFileSync(plan.logFile, `\n[hub] ${new Date().toISOString()} starting ${plan.bin} on port ${port}\n`);
    // The log is appended to: only output past here is this launch's.
    const logOffset = statSync(plan.logFile).size;
    const secret = launchSecret();
    const decoy = launchSecret();
    s.secret = secret;
    const handle = spawnManaged(plan.execPath, [plan.bin], {
      cwd: plan.cwd,
      env: { ...plan.env, PORT: String(port), NDX_SIDECAR_SECRET: secret, NDX_BASE_PATH: this.mountBase(s.name) },
      keepStdinOpen: true,
      logFile: plan.logFile,
      windowsHide: true,
    });
    if (handle.pid === undefined) {
      this.recordCrash(s, `could not spawn ${plan.bin}`);
      return this.refuse(s, 503, `The ${s.name} sidecar could not be started (${plan.bin}).`);
    }
    const controller = new AbortController();
    const { signal } = controller;
    s.handle = handle;
    s.launch = controller;
    s.port = port;
    s.state = "starting";
    s.lastError = null;

    // While starting, an exit on its own is recorded here and judged below; after, it is a crash.
    let starting = true;
    let exit = null as { code: number | null; generation: number } | null;
    void handle.done.then((result) => {
      // A handle the hub already let go of was stopped on purpose.
      if (s.handle !== handle) return;
      this.letGo(s);
      if (starting) {
        exit = { code: result.exitCode, generation: s.generation };
        return;
      }
      s.crashed = handle;
      this.recordCrash(s, `exited with code ${result.exitCode ?? "null"}`);
    });

    const url = `http://${LOOPBACK}:${port}${plan.health}`;
    const gone = (when: string): EnsureResult => {
      if (!exit) return this.refuse(s, 503, `The ${s.name} sidecar was stopped ${when} ${plan.health}.`);
      const exited = `exited with code ${exit.code ?? "null"}`;
      s.crashed = handle;
      this.recordCrash(s, exited);
      return this.refuse(s, 503, `The ${s.name} sidecar ${exited} ${when} ${plan.health}.`);
    };
    for (;;) {
      // Looked at before the deadline: a stop or exit during the last poll is
      // answered as what it was, not as a timeout.
      if (s.handle !== handle) {
        // Always this launch's 200: a launch that saw one is never retried.
        if (unrejected.answer?.status === 200) return gone("right after a 200 from");
        if (exit && mayRetry && Date.now() < deadline && (await portLost(port, plan.logFile, logOffset, deadline))) {
          return { lostPort: true, pid: handle.pid, generation: exit.generation };
        }
        return gone("before answering");
      }
      if (Date.now() >= deadline) break;
      const answer = await this.poll(url, secret, decoy, deadline, signal);
      if (typeof answer === "number" && unrejected.answer?.status !== 200) unrejected.answer = { port, status: answer };
      if (answer === "healthy") {
        await wait(this.opts.settleMs ?? SIDECAR_SETTLE_MS, signal);
        if (s.handle !== handle) return gone("right after a 200 from");
        starting = false;
        s.state = "running";
        s.lastActivity = this.now();
        this.log(`[hub] sidecar ${s.name} up (pid ${handle.pid}, port ${port})`);
        return { ok: true, port };
      }
      await wait(this.opts.healthPollMs ?? 200, signal);
    }

    await this.stopSidecar(s);
    return this.timedOut(s, plan, unrejected);
  }

  /**
   * One health poll. A sidecar rejects a wrong secret with 401 or 403 on every
   * route. Any other answer to `decoy` proves nothing, so the real secret is
   * then not sent, and the status is returned. After a 200 to the real one the
   * decoy is asked again: a server still warming up, or one that answers
   * without looking at the secret, may have rejected the first by chance.
   */
  private async poll(url: string, secret: string, decoy: string, deadline: number, launch: AbortSignal): Promise<"down" | "healthy" | number> {
    const first = await this.probe(url, decoy, deadline, launch);
    if (first === null) return "down";
    if (!isRejection(first)) return first;
    if ((await this.probe(url, secret, deadline, launch)) !== 200) return "down";
    const last = await this.probe(url, decoy, deadline, launch);
    if (last === null) return "down";
    return isRejection(last) ? "healthy" : last;
  }

  /** The status `url` answers to `secret`, or null when nothing answers in time or `launch` is over, when nothing is sent either. */
  private async probe(url: string, secret: string, deadline: number, launch: AbortSignal): Promise<number | null> {
    const left = deadline - Date.now();
    if (left <= 0 || launch.aborted) return null;
    try {
      const signal = AbortSignal.any([launch, AbortSignal.timeout(Math.min(this.opts.healthTimeoutMs ?? 2_000, left))]);
      const res = await fetch(url, { headers: { "X-Ndx-Sidecar-Secret": secret }, signal });
      await res.body?.cancel();
      return res.status;
    } catch {
      return null; // not listening yet
    }
  }

  /** Forget the instance and every connection counted against it, and end its probing. */
  private letGo(s: Sidecar): void {
    s.launch?.abort();
    s.launch = null;
    s.handle = null;
    s.port = null;
    s.secret = null;
    s.state = "stopped";
    s.inflight = 0;
    s.sockets = 0;
    s.generation++;
  }

  private async stopSidecar(s: Sidecar): Promise<void> {
    const handle = s.handle;
    // Let go first, so the exit is not read as a crash.
    this.letGo(s);
    // A stop on purpose overrides an earlier crash, so revalidate() does not restart it.
    s.crashed = null;
    if (handle) await killWithFallback(handle, this.opts.stopGraceMs ?? 5_000);
  }
}
