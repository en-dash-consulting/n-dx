/**
 * Admission control for dashboard-started agent runs.
 *
 * Each project server enforces its own concurrency, but nothing enforced the
 * machine's. Four repositories registered with the hub could each start their
 * own runs, and the laptop — not any one project — ran out of memory. The
 * failure mode was the worst kind: the dashboard that asked last got a 503, or
 * nothing at all, while the machine swapped.
 *
 * So execute requests pass through here first. A run is admitted when the
 * machine has room for it — fewer than `maxSessions` in flight across every
 * project, and available memory above `memoryFloorBytes`. Otherwise it is queued
 * rather than refused: the operator asked for the work, and a queue position
 * is a better answer than an error they have to remember to retry.
 *
 * "Available" is the shared reading from `@n-dx/llm-client`, not `os.freemem()`:
 * on macOS that counts only free pages and reads ~115 MB on a machine holding
 * ~3.9 GB it would hand over on demand, which queued every dashboard run on an
 * idle Mac. An unreadable machine admits — see {@link decideAdmission}.
 *
 * The queue is FIFO across projects, drained by polling rather than by
 * listening for completion events. Polling is what the gate already does to
 * count what is running, the children have no completion callback to the hub,
 * and the alternative — sniffing `hench:task-execution-progress` frames inside
 * the proxy — would mean parsing a WebSocket stream the proxy deliberately
 * pipes as raw bytes. A drain tick a second or two after capacity frees is
 * indistinguishable to anyone watching a run that takes minutes.
 *
 * @module web/hub/admission
 */

import { totalmem } from "node:os";
import { derivePressure, getAvailableMemory, readAvailableMemory, type MemoryPressure } from "@n-dx/llm-client";
import type { RunMode, RunOptions } from "../shared/index.js";
import { loopbackUrl, tokenHeaders } from "./loopback.js";

/** Bounds the machine will not exceed, whatever any single project would allow. */
export interface AdmissionLimits {
  /** Dashboard-started runs in flight across every registered project. */
  maxSessions: number;
  /** Available system memory below which nothing new starts. */
  memoryFloorBytes: number;
}

/** What the gate measured when it decided. */
export interface AdmissionSnapshot {
  running: number;
  /**
   * A hold is in force (see {@link AdmissionHold}): nothing is admitted until
   * it is released or expires. Absent means not held.
   */
  held?: boolean;
  /**
   * The shared reading's `availableBytes`, or `null` when the machine could not
   * be read — which is not the same as "none left", and never holds a run back.
   */
  freeMemoryBytes: number | null;
}

export type AdmissionReason = "held" | "at-capacity" | "low-memory";

/**
 * A pause on new runs, taken by the desktop app before it updates n-dx: runs
 * already going finish, nothing new starts, and the queue waits. One at a
 * time, in memory, and always on a timer, so a holder that crashes cannot
 * leave the machine paused past {@link MAX_HOLD_TTL_MS}.
 */
export interface AdmissionHold {
  /** Who holds it; only the same holder renews or releases it. */
  holder: string;
  /** Why, in the holder's words. */
  reason: string;
  since: string;
  /** When it lapses unless renewed. */
  expiresAt: string;
}

/** How long a hold lasts when the request names no `ttlMs`. */
export const DEFAULT_HOLD_TTL_MS = 60_000;
/** The longest a hold lasts without renewal. */
export const MAX_HOLD_TTL_MS = 5 * 60_000;
/** The shortest: a hold that lapses before its holder can renew it is no hold. */
export const MIN_HOLD_TTL_MS = 1_000;

/** How often a hold is checked for expiry; fixed, so it never depends on a request. */
export const HOLD_WATCH_INTERVAL_MS = 1_000;

/** A requested hold length, clamped to [{@link MIN_HOLD_TTL_MS}, {@link MAX_HOLD_TTL_MS}]. */
export function boundHoldTtl(ttlMs: number | undefined): number {
  if (ttlMs === undefined || !Number.isFinite(ttlMs)) return DEFAULT_HOLD_TTL_MS;
  return Math.min(MAX_HOLD_TTL_MS, Math.max(MIN_HOLD_TTL_MS, Math.round(ttlMs)));
}

/** How a request to take or renew a hold went. */
export type HoldOutcome =
  | { ok: true; hold: AdmissionHold; renewed: boolean }
  | { ok: false; heldBy: AdmissionHold };

/** How a request to release a hold went. */
export type ReleaseOutcome =
  | { ok: true; released: boolean }
  | { ok: false; heldBy: AdmissionHold };

export type AdmissionDecision =
  | { admit: true }
  | { admit: false; reason: AdmissionReason };

/** One queued execute request. */
export interface QueueEntry {
  projectId: string;
  /** Workspace (worktree) key the request addressed, or null for the anchor. */
  workspace: string | null;
  taskId: string;
  /**
   * The run options the request carried, replayed with it when admitted.
   * Absent when it carried none. Shape-checked by the proxy and judged by the
   * project server before queuing (see `validate`), then judged again when the
   * run starts, since the project may change while the entry waits.
   */
  options?: RunOptions;
  /**
   * How many tasks the queued request works through, replayed with it.
   *
   * Absent means `single`, which is both the historical behaviour and what a
   * request naming no mode asks for. It is kept apart from {@link options}
   * because it is not an `ndx work` run option: it says how many runs follow,
   * not how one run is configured.
   */
  mode?: RunMode;
  /** Task count for `mode: "iterations"`. */
  iterations?: number;
  /**
   * Run settings to save on the task when its run starts (`{run, version}`,
   * Start Working's one click on a task with none). Replayed as it came: the
   * project server checks it before queuing (see `validate`) and saves it only
   * when the replayed execute passes every gate, so a queued run that is
   * dropped at its turn never leaves settings behind.
   */
  saveRun?: Record<string, unknown>;
  /**
   * The queue's Run button: the run is confined to the planned run queue
   * (`--queue-only`), and a held one resumes confined. Replayed as it came.
   */
  queueOnly?: true;
  /**
   * A dashboard run that stopped between tasks for an update hold, put back
   * at the head of the queue with what it had left ({@link AdmissionGate.requeueHeld}).
   * `taskId` names the task it started on; the server resumes without pinning it.
   */
  resume?: true;
  enqueuedAt: string;
}

/** What a queued request replays besides its task. */
export type ReplayedRunFields = Pick<QueueEntry, "options" | "mode" | "iterations" | "saveRun" | "queueOnly" | "resume">;

/** The {@link ReplayedRunFields} a request carried, each only when it did, in the order the execute body lists them. */
export function replayedRunFields(fields: ReplayedRunFields): ReplayedRunFields {
  return {
    ...(fields.options ? { options: fields.options } : {}),
    ...(fields.mode ? { mode: fields.mode } : {}),
    ...(fields.iterations !== undefined ? { iterations: fields.iterations } : {}),
    ...(fields.saveRun ? { saveRun: fields.saveRun } : {}),
    ...(fields.queueOnly ? { queueOnly: true as const } : {}),
    ...(fields.resume ? { resume: true as const } : {}),
  };
}

/** A refusal from the project server, as its execute route answered it. */
export interface ExecuteRefusal {
  /** The HTTP status `POST /api/hench/execute` answered (or would have). */
  status: number;
  /** Its JSON body; `error` is the message for the operator. */
  body: Record<string, unknown>;
}

/** How a queued entry's replay went. */
export type StartOutcome =
  | { started: true }
  | {
    started: false;
    /** The server's HTTP status, or null when it could not be reached. */
    status: number | null;
    /** Why, in the server's words when it gave any. */
    error: string;
    /**
     * Forget the entry rather than keep it as dropped: a held run the
     * operator stopped while it waited is gone by their choice, not refused.
     */
    discard?: true;
  };

/**
 * A queued entry whose turn came and whose server would not start it. Kept so
 * the operator who saw "Queued — position N" learns the run is not coming and
 * why, rather than watching the position vanish.
 */
export interface DroppedEntry extends QueueEntry {
  droppedAt: string;
  /** The server's HTTP status, or null when it could not be reached. */
  status: number | null;
  error: string;
}

/** How many dropped entries the gate remembers, newest kept. */
export const MAX_DROPPED_ENTRIES = 20;

/**
 * A queue or dropped entry as `GET /api/hub/queue` shows it: the options
 * without `contextNotes`, which can run to 8 KB of operator prose that no
 * queue strip needs and that an unscoped snapshot would hand to every
 * project's viewer. `hasNotes` says there were some. The `saveRun` block goes
 * the same way, reduced to `hasSaveRun`: its `run` can carry the task's notes
 * too, and nothing on a queue strip reads the settings themselves.
 */
export type QueueEntryView<T extends QueueEntry = QueueEntry> = Omit<T, "options" | "saveRun"> & {
  options?: Omit<RunOptions, "contextNotes">;
  hasNotes?: true;
  hasSaveRun?: true;
};

/** Drop `contextNotes` and `saveRun` from an entry, keeping a flag for each that was there. */
export function redactQueueEntry<T extends QueueEntry>(entry: T): QueueEntryView<T> {
  const { options: full, saveRun, ...rest } = entry;
  const { contextNotes, ...options } = full ?? {};
  return {
    ...rest,
    ...(full && Object.keys(options).length > 0 ? { options } : {}),
    ...(contextNotes ? { hasNotes: true as const } : {}),
    ...(saveRun ? { hasSaveRun: true as const } : {}),
  };
}

/** The snapshot `GET /api/hub/queue` serves: {@link QueueSnapshot} with entries redacted. */
export type PublicQueueSnapshot = Omit<QueueSnapshot, "entries" | "dropped"> & {
  entries: QueueEntryView[];
  dropped: QueueEntryView<DroppedEntry>[];
};

export interface QueueSnapshot {
  /**
   * Queued entries. Narrowed to one project when the snapshot was asked for
   * through `/p/<id>/`; `queuedTotal` then says how many there are in all.
   */
  entries: QueueEntry[];
  /**
   * Entries whose turn came but whose server refused them, oldest first —
   * narrowed with `entries`. An entry leaves this list when the same task is
   * asked for again.
   */
  dropped: DroppedEntry[];
  /** Entries queued across every project, when `entries` has been narrowed. */
  queuedTotal?: number;
  running: number;
  /** Available memory the gate last measured; `null` when unreadable. */
  freeMemoryBytes: number | null;
  /** The same number, under the name the shared reading uses. */
  availableBytes: number | null;
  /** Kernel memory pressure, or `"unknown"` when nothing could be read. */
  pressure: MemoryPressure;
  limits: AdmissionLimits;
  /**
   * A hold is in force: new work is paused for an update, whatever the
   * machine has room for. Who holds it is not here, because this snapshot
   * reaches every project's viewer; only that it is held.
   */
  held: boolean;
  /**
   * True when the gate is holding everything back for memory rather than for
   * the session cap — the distinction the Overview strip shows as
   * "admission paused: low memory", because waiting behind other runs and
   * waiting for the machine to recover are different situations.
   *
   * Always false when the reading is unknown: nothing is being held back.
   */
  memoryPaused: boolean;
}

/**
 * Whether a request can start now. Pure, so the policy is testable without a
 * machine in a particular state.
 *
 * A hold comes first: while one is in force nothing starts, however much room
 * there is, and the reason says so rather than blaming the machine.
 *
 * Capacity is checked before memory only so the reason is the more actionable
 * of the two: at the cap, finishing a run releases the next one; below the
 * floor, nothing the operator does inside n-dx helps.
 *
 * An unreadable machine (`freeMemoryBytes` null) admits. A memory signal that
 * does not exist is not a reason to hold work the operator asked for — the
 * session cap still applies.
 */
export function decideAdmission(
  snapshot: AdmissionSnapshot,
  limits: AdmissionLimits,
): AdmissionDecision {
  if (snapshot.held) return { admit: false, reason: "held" };
  if (snapshot.running >= limits.maxSessions) return { admit: false, reason: "at-capacity" };
  if (snapshot.freeMemoryBytes !== null && snapshot.freeMemoryBytes <= limits.memoryFloorBytes) {
    return { admit: false, reason: "low-memory" };
  }
  return { admit: true };
}

/** Same entry: the same task, in the same workspace of the same project. */
export function sameQueueEntry(a: QueueEntry, b: Pick<QueueEntry, "projectId" | "workspace" | "taskId">): boolean {
  return a.projectId === b.projectId && a.workspace === b.workspace && a.taskId === b.taskId;
}

/** Matches `projectId`'s queued resumes that its server's `holding` list does not name. */
function notHeld(projectId: string, holding: ReadonlyArray<Pick<QueueEntry, "workspace" | "taskId">>): (entry: QueueEntry) => boolean {
  return (entry) => entry.projectId === projectId && entry.resume === true
    && !holding.some((held) => held.workspace === entry.workspace && held.taskId === entry.taskId);
}

/**
 * FIFO across every project.
 *
 * Deliberately not per-project round-robin: the queue exists because the
 * machine is full, and asking first is the only ordering anyone can predict.
 * A project that queues three runs waits behind whatever was already there.
 */
export class AdmissionQueue {
  private readonly entries: QueueEntry[] = [];

  get length(): number {
    return this.entries.length;
  }

  list(): QueueEntry[] {
    return [...this.entries];
  }

  /**
   * Add an entry, or return where an identical one already sits. Re-asking for
   * a task that is already queued must not move it, nor queue it twice — a
   * double-clicked button is the common case. The re-ask's options and run mode
   * replace the queued ones: the operator changed how the run starts, not when.
   *
   * Every field the replacement carries must be listed below or in
   * {@link replayedRunFields}. It is built from scratch rather than spread over
   * the old entry, so a field added to {@link QueueEntry} and not added there
   * is silently dropped on the second
   * ask — which is how a re-ask with `mode: "loop"` came back as one task
   * while its 202 said otherwise.
   *
   * A queued resume of a run paused for an update is kept as it is: a fresh
   * ask for its task would otherwise turn the paused loop into a new run
   * pinned to a task it has already worked.
   *
   * @returns 1-based position in the queue.
   */
  enqueue(entry: QueueEntry): { position: number; added: boolean } {
    const existing = this.entries.findIndex((e) => sameQueueEntry(e, entry));
    if (existing !== -1) {
      const queued = this.entries[existing];
      if (queued.resume === true && entry.resume !== true) return { position: existing + 1, added: false };
      this.entries[existing] = {
        projectId: queued.projectId,
        workspace: queued.workspace,
        taskId: queued.taskId,
        ...replayedRunFields(entry),
        enqueuedAt: queued.enqueuedAt,
      };
      return { position: existing + 1, added: false };
    }
    this.entries.push(entry);
    return { position: this.entries.length, added: true };
  }

  /** Remove and return the entry at the head, or null when empty. */
  shift(): QueueEntry | null {
    return this.entries.shift() ?? null;
  }

  /** Put an entry back at the head — its turn came but the start failed. */
  unshift(entry: QueueEntry): void {
    this.entries.unshift(entry);
  }

  /** Drop every entry for a project that is no longer registered. */
  dropProject(projectId: string): number {
    let removed = 0;
    for (let i = this.entries.length - 1; i >= 0; i--) {
      if (this.entries[i].projectId === projectId) {
        this.entries.splice(i, 1);
        removed++;
      }
    }
    return removed;
  }

  /** Remove and return every entry `match` accepts, in queue order. */
  removeWhere(match: (entry: QueueEntry) => boolean): QueueEntry[] {
    const removed = this.entries.filter(match);
    for (const entry of removed) this.entries.splice(this.entries.indexOf(entry), 1);
    return removed;
  }

  /** 1-based position of a matching entry, or 0 when it is not queued. */
  positionOf(entry: Pick<QueueEntry, "projectId" | "workspace" | "taskId">): number {
    return this.entries.findIndex((e) => sameQueueEntry(e, entry)) + 1;
  }
}

export interface AdmissionGateOptions {
  limits: AdmissionLimits;
  /** Dashboard-started runs in flight across every child. */
  countRunning: () => Promise<number>;
  /** Start a queued run on its project's server, saying why when it did not take. */
  start: (entry: QueueEntry) => Promise<StartOutcome>;
  /**
   * Ask the project server whether a request about to be queued would be
   * refused. A refusal is answered instead of queuing; null (no verdict, or
   * the server could not be asked) queues as before.
   */
  validate?: (request: Omit<QueueEntry, "enqueuedAt">) => Promise<ExecuteRefusal | null>;
  /**
   * Injectable for tests; defaults to the shared reading's `availableBytes`
   * (`null` when the machine could not be read).
   */
  freeMemory?: () => number | null;
  /**
   * Total memory the injected `freeMemory` is a share of; defaults to
   * `os.totalmem()`. Inject both, or the pressure a test asserts depends on
   * the machine it runs on.
   */
  totalMemory?: () => number;
  /** How often to retry while anything is queued. Default 2 s. */
  drainIntervalMs?: number;
  /** Called after every change, for anything reporting queue state. */
  onChange?: (snapshot: QueueSnapshot) => void;
  /**
   * Called on every take and renewal with the hold, and with null when it
   * ends — the hub keeps the hold file the runs it spawned read between tasks.
   */
  onHoldChange?: (hold: AdmissionHold | null) => void;
  /**
   * Called when a seal ends while the hub runs on — its hold released or
   * lapsed, or the seal lifted — before anything queued is drained. Not
   * after {@link AdmissionGate.stop}: a hub shutting down keeps its hand-over.
   */
  onSealEnd?: () => void;
  log?: (message: string) => void;
}

export interface AdmitResult {
  admitted: boolean;
  /**
   * Present when admitted: the caller forwards the request and calls this
   * once the project server has answered it, or could not be reached. Until
   * then the start counts in {@link AdmissionGate.startsInFlight}, because the
   * server cannot report a run it has not yet received.
   */
  settle?: () => void;
  /** 1-based queue position when it was queued; 0 when admitted or refused. */
  position: number;
  reason?: AdmissionReason;
  /** The project server's refusal, when it would not have started the run anyway. */
  refused?: ExecuteRefusal;
}

/**
 * The gate itself: measure, decide, and hold what cannot start yet.
 */
export class AdmissionGate {
  readonly queue = new AdmissionQueue();
  private dropped: DroppedEntry[] = [];
  private readonly options: AdmissionGateOptions;
  private readonly drainIntervalMs: number;
  private readonly log: (message: string) => void;
  private drainTimer: ReturnType<typeof setInterval> | undefined;
  private draining = false;
  private lastSnapshot: AdmissionSnapshot = { running: 0, freeMemoryBytes: null };
  private lastPressure: MemoryPressure = "unknown";
  private hold: AdmissionHold | null = null;
  private holdTimer: ReturnType<typeof setInterval> | undefined;
  /** Admitted requests not yet answered by their server, plus queued entries being replayed. */
  private starting = 0;
  /**
   * The holder whose hand-over for an update sealed the gate ({@link seal}):
   * the hub admits and forwards nothing more until it exits, or until that
   * hold ends, when it returns to normal.
   */
  private sealedBy: string | null = null;
  /** Entries handed over by the hub this one replaced wait for their servers ({@link beginRestore}). */
  private restoring = false;
  /** {@link stop} was called: the hub is closing. */
  private stopped = false;

  constructor(options: AdmissionGateOptions) {
    this.options = options;
    this.drainIntervalMs = options.drainIntervalMs ?? 2_000;
    this.log = options.log ?? (() => {});
    // The reading is cached and never spawns synchronously, so the first
    // `measure()` would otherwise decide on a "pending" (unknown) macOS machine.
    // Only when the gate reads the real machine — a test that injects its own
    // memory must not spawn `vm_stat`.
    if (options.freeMemory === undefined) void readAvailableMemory().catch(() => {});
  }

  get limits(): AdmissionLimits {
    return this.options.limits;
  }

  /**
   * The machine's available memory and its pressure.
   *
   * Behind an injected `freeMemory` there is no kernel signal to ask, so the
   * pressure is derived from the injected number with the same thresholds the
   * shared reading uses — one seam, and a test never spawns `vm_stat`.
   */
  private measureMemory(): { availableBytes: number | null; pressure: MemoryPressure } {
    const injected = this.options.freeMemory;
    if (injected === undefined) {
      const reading = getAvailableMemory();
      return { availableBytes: reading.availableBytes, pressure: reading.pressure };
    }
    const availableBytes = injected();
    const totalBytes = (this.options.totalMemory ?? totalmem)();
    return {
      availableBytes,
      pressure: availableBytes === null ? "unknown" : derivePressure(availableBytes, totalBytes),
    };
  }

  /**
   * Available memory now, as this gate reads it — what the hub holds sidecar
   * starts to, so they and agent runs answer to one floor. Null when unknown.
   */
  availableMemoryBytes(): number | null {
    return this.measureMemory().availableBytes;
  }

  /** Measure the machine now. */
  async measure(): Promise<AdmissionSnapshot> {
    const running = await this.options.countRunning().catch(() => 0);
    const memory = this.measureMemory();
    // Read after the await, so a hold taken while the count was in flight is seen.
    this.lastSnapshot = { running, freeMemoryBytes: memory.availableBytes, held: this.isHeld() };
    this.lastPressure = memory.pressure;
    return this.lastSnapshot;
  }

  /** Nothing starts: a hold is in force, or handed-over entries still wait for their servers. */
  private isHeld(): boolean {
    return this.currentHold() !== null || this.restoring;
  }

  /**
   * Admit and replay nothing more, for the hand-over before an update. Only
   * the holder of the hold in force can seal, and the seal ends with that
   * hold: a hub its command then failed to stop returns to normal once the
   * hold is released or expires. False when the holder holds nothing.
   */
  seal(holder: string): boolean {
    const hold = this.currentHold();
    if (!hold || hold.holder !== holder) return false;
    if (this.sealedBy !== holder) this.log(`[hub] admission: sealed for an update by ${holder}; nothing more starts`);
    this.sealedBy = holder;
    return true;
  }

  /** Lift a seal whose hand-over was refused. */
  unseal(): void {
    if (this.sealedBy === null) return;
    this.log(`[hub] admission: seal by ${this.sealedBy} lifted`);
    this.sealedBy = null;
    this.endSeal();
  }

  /** A seal ended with the hub still running: let the hub cancel its hand-over. */
  private endSeal(): void {
    if (!this.stopped) this.options.onSealEnd?.();
  }

  /** Sealed for an update ({@link seal}); reading it ends a seal whose hold has lapsed. */
  get sealed(): boolean {
    this.currentHold();
    return this.sealedBy !== null;
  }

  /**
   * Put the entries the hub this one replaced handed over at the head of the
   * queue, in their order, and its dropped entries before this hub's, and
   * start nothing until {@link endRestore}: their servers are not up yet.
   * An entry already queued here is not added twice.
   */
  beginRestore(entries: readonly QueueEntry[], dropped: readonly DroppedEntry[]): void {
    this.restoring = true;
    this.lastSnapshot = { ...this.lastSnapshot, held: true };
    for (const entry of [...entries].reverse()) {
      if (this.queue.positionOf(entry) === 0) this.queue.unshift(entry);
    }
    this.dropped = [...dropped, ...this.dropped].slice(-MAX_DROPPED_ENTRIES);
    if (entries.length > 0) this.log(`[hub] admission: ${entries.length} queued run(s) handed over; they start once their projects are back`);
    this.emitChange();
  }

  /**
   * Keep queued entries `match` accepts as dropped, with why: their project
   * did not come back after a hand-over, or its server would not take a
   * held run back.
   */
  dropQueued(match: (entry: QueueEntry) => boolean, error: string): number {
    const removed = this.queue.removeWhere(match);
    for (const entry of removed) {
      this.log(`[hub] admission: dropped queued ${entry.projectId}/${entry.taskId} — ${error}`);
      this.recordDropped(entry, { started: false, status: null, error });
    }
    if (removed.length > 0) this.emitChange();
    return removed.length;
  }

  /**
   * Forget the queued resumes of `projectId` its server no longer holds
   * (`holding`): the operator stopped them while they waited, so they are gone
   * by choice, not dropped. Skipped while handed-over entries wait for their
   * servers, which do not hold them again until they are restored.
   *
   * @returns how many were forgotten.
   */
  forgetStoppedHeld(projectId: string, holding: ReadonlyArray<Pick<QueueEntry, "workspace" | "taskId">>): number {
    if (this.restoring) return 0;
    const removed = this.queue.removeWhere(notHeld(projectId, holding));
    for (const entry of removed) this.log(`[hub] admission: ${entry.projectId}/${entry.taskId} was stopped while paused; not resuming it`);
    if (removed.length > 0) this.emitChange();
    return removed.length;
  }

  /**
   * Take one waiting request out of the queue: the person who asked for it
   * does not want it any more, so it is not kept as dropped. A held run is left
   * to its server, which would only offer it again.
   *
   * @returns false when it does not wait here: it may be starting or running.
   */
  takeOut(which: Pick<QueueEntry, "projectId" | "workspace" | "taskId">): boolean {
    const removed = this.queue.removeWhere((entry) => sameQueueEntry(entry, which) && entry.resume !== true);
    if (removed.length === 0) return false;
    this.log(`[hub] admission: ${which.projectId}/${which.taskId} was taken out of the queue`);
    this.emitChange();
    return true;
  }

  /**
   * Keep the queued resumes of `projectId` its restarted server no longer
   * holds (`holding`) as dropped with `error`: the restart lost them, which
   * the operator did not choose. Skipped while handed-over entries wait for
   * their servers, as {@link forgetStoppedHeld} is.
   *
   * @returns how many were dropped.
   */
  dropLostHeld(projectId: string, holding: ReadonlyArray<Pick<QueueEntry, "workspace" | "taskId">>, error: string): number {
    if (this.restoring) return 0;
    return this.dropQueued(notHeld(projectId, holding), error);
  }

  /** The handed-over entries are in place: drain as usual. */
  endRestore(): void {
    if (!this.restoring) return;
    this.restoring = false;
    this.lastSnapshot = { ...this.lastSnapshot, held: this.currentHold() !== null };
    this.emitChange();
    if (this.queue.length > 0) this.armDrain();
    void this.drain();
  }

  /** The hold in force, or null. One past its expiry ends here, whatever its timer did. */
  currentHold(now = Date.now()): AdmissionHold | null {
    if (this.hold && Date.parse(this.hold.expiresAt) <= now) this.lapse();
    return this.hold ? { ...this.hold } : null;
  }

  /**
   * Take a hold, or renew the one this holder already has. Another holder's
   * hold is not replaced: the answer names it.
   */
  takeHold(holder: string, reason: string, ttlMs?: number, now = Date.now()): HoldOutcome {
    const current = this.currentHold(now);
    if (current && current.holder !== holder) return { ok: false, heldBy: current };
    const ttl = boundHoldTtl(ttlMs);
    this.hold = {
      holder,
      reason,
      since: current?.since ?? new Date(now).toISOString(),
      expiresAt: new Date(now + ttl).toISOString(),
    };
    this.armHoldWatch();
    this.lastSnapshot = { ...this.lastSnapshot, held: true };
    this.options.onHoldChange?.({ ...this.hold });
    if (!current) {
      this.log(`[hub] admission: held by ${holder}${reason ? ` (${reason})` : ""}`);
      this.emitChange();
    }
    return { ok: true, hold: { ...this.hold }, renewed: current !== null };
  }

  /** Release this holder's hold and drain the queue at once. Not an error when nothing is held. */
  releaseHold(holder: string): ReleaseOutcome {
    const current = this.currentHold();
    if (!current) return { ok: true, released: false };
    if (current.holder !== holder) return { ok: false, heldBy: current };
    this.log(`[hub] admission: hold released by ${holder}`);
    this.endHold();
    return { ok: true, released: true };
  }

  /**
   * Starts the project servers may not count yet: admitted requests still
   * being forwarded, and queued entries being replayed. Read this before
   * asking the servers what they run, and a run admitted just before a hold
   * is counted by one or the other.
   */
  startsInFlight(): number {
    return this.starting;
  }

  private lapse(): void {
    if (!this.hold) return;
    this.log(`[hub] admission: hold by ${this.hold.holder} expired`);
    this.endHold();
  }

  private endHold(): void {
    this.hold = null;
    if (this.sealedBy !== null) {
      this.log(`[hub] admission: the hold sealing this hub ended; back to normal`);
      this.sealedBy = null;
      // Before the drain below: a queued run must not start while a hand-over
      // that would replay it on the next hub is still on disk.
      this.endSeal();
    }
    this.clearHoldTimer();
    this.lastSnapshot = { ...this.lastSnapshot, held: this.restoring };
    this.options.onHoldChange?.(null);
    this.emitChange();
    void this.drain();
  }

  /**
   * Watch for the hold's expiry on a fixed beat, so no timer's length comes
   * from a request. One watch serves every renewal; it stops itself once the
   * hold is gone, and a hold ends within {@link HOLD_WATCH_INTERVAL_MS} of its expiry.
   */
  private armHoldWatch(): void {
    if (this.holdTimer !== undefined) return;
    this.holdTimer = setInterval(() => {
      this.currentHold();
      if (this.hold === null) this.clearHoldTimer();
    }, HOLD_WATCH_INTERVAL_MS);
    this.holdTimer.unref?.();
  }

  private clearHoldTimer(): void {
    if (this.holdTimer === undefined) return;
    clearInterval(this.holdTimer);
    this.holdTimer = undefined;
  }

  /** Count one start until the returned function is called; calling it again does nothing. */
  private beginStart(): () => void {
    this.starting++;
    let settled = false;
    return () => {
      if (settled) return;
      settled = true;
      this.starting--;
    };
  }

  /**
   * Admit a request or queue it.
   *
   * A request is queued behind anything already waiting even when there is
   * room for it: letting a late arrival overtake the queue because a slot
   * happened to open is how a queue stops meaning anything.
   */
  async admit(request: Omit<QueueEntry, "enqueuedAt">): Promise<AdmitResult> {
    const snapshot = await this.measure();
    const decision = decideAdmission(snapshot, this.options.limits);

    if (decision.admit && this.queue.length === 0) {
      // Counted in the same tick as the decision, so no hold lands between them.
      const settle = this.beginStart();
      if (this.forgetDropped(request)) this.emitChange();
      return { admitted: true, position: 0, settle };
    }

    // Queuing a request its server will refuse turns a 4xx the operator would
    // read now into a run that silently never starts. Ask first.
    const refusal = this.options.validate ? await this.options.validate(request) : null;
    if (refusal) return { admitted: false, position: 0, refused: refusal };

    const reason = decision.admit ? "at-capacity" : decision.reason;
    const { position } = this.queue.enqueue({ ...request, enqueuedAt: new Date().toISOString() });
    this.forgetDropped(request);
    this.armDrain();
    this.emitChange();
    return { admitted: false, position, reason };
  }

  /**
   * Put a run that stopped between tasks for a hold back at the head of the
   * queue, with what it has left: it was admitted once, and waiting behind
   * work asked for after it would lose its place. It starts once the hold
   * ends and the machine has room, like any queued entry. Not added again
   * when the same task is already queued in that workspace: a resume already
   * there is this one delivered again, while a fresh ask there leaves it
   * unqueued, for its server to offer again once that ask has gone.
   *
   * @returns true when it is queued now — added, or already queued as a resume.
   */
  requeueHeld(entry: Omit<QueueEntry, "enqueuedAt" | "resume">): boolean {
    const position = this.queue.positionOf(entry);
    if (position > 0) return this.queue.list()[position - 1].resume === true;
    this.queue.unshift({ ...entry, resume: true, enqueuedAt: new Date().toISOString() });
    this.forgetDropped(entry);
    this.log(`[hub] admission: ${entry.projectId}/${entry.taskId} stopped for the hold; resumes first when it ends`);
    this.armDrain();
    this.emitChange();
    return true;
  }

  /**
   * Release as many queued entries as the machine now has room for.
   *
   * Re-measures between starts: two entries released against one free slot is
   * exactly the overload the gate exists to prevent.
   */
  async drain(): Promise<number> {
    if (this.draining) return 0;
    this.draining = true;
    let released = 0;
    try {
      for (;;) {
        if (this.queue.length === 0) break;
        const snapshot = await this.measure();
        if (!decideAdmission(snapshot, this.options.limits).admit) break;

        const entry = this.queue.shift()!;
        let outcome: StartOutcome;
        const settle = this.beginStart();
        try {
          outcome = await this.options.start(entry);
        } catch (err) {
          outcome = { started: false, status: null, error: (err as Error).message };
        } finally {
          settle();
        }
        if (outcome.started) {
          released++;
        } else if (outcome.discard) {
          this.log(`[hub] admission: forgot queued ${entry.projectId}/${entry.taskId} — ${outcome.error}`);
        } else {
          // Its project may have gone, or its server now refuses the request;
          // drop it rather than spin on it forever, and keep why.
          this.log(`[hub] admission: dropped queued ${entry.projectId}/${entry.taskId} — ${outcome.error}`);
          this.recordDropped(entry, outcome);
        }
        this.emitChange();
      }
    } finally {
      this.draining = false;
      if (this.queue.length === 0) this.disarmDrain();
    }
    return released;
  }

  /** Forget everything queued for a project the hub no longer serves. */
  forgetProject(projectId: string): void {
    const droppedBefore = this.dropped.length;
    this.dropped = this.dropped.filter((d) => d.projectId !== projectId);
    if (this.queue.dropProject(projectId) > 0 || this.dropped.length !== droppedBefore) this.emitChange();
    if (this.queue.length === 0) this.disarmDrain();
  }

  snapshot(): QueueSnapshot {
    const decision = decideAdmission(this.lastSnapshot, this.options.limits);
    return {
      entries: this.queue.list(),
      dropped: [...this.dropped],
      running: this.lastSnapshot.running,
      freeMemoryBytes: this.lastSnapshot.freeMemoryBytes,
      availableBytes: this.lastSnapshot.freeMemoryBytes,
      pressure: this.lastPressure,
      limits: this.options.limits,
      held: this.hold !== null || this.restoring,
      memoryPaused: !decision.admit && decision.reason === "low-memory",
    };
  }

  /** Stop the drain and hold timers. The hub calls this on close. */
  stop(): void {
    this.stopped = true;
    this.disarmDrain();
    this.clearHoldTimer();
  }

  private recordDropped(entry: QueueEntry, outcome: Extract<StartOutcome, { started: false }>): void {
    this.forgetDropped(entry);
    this.dropped.push({ ...entry, droppedAt: new Date().toISOString(), status: outcome.status, error: outcome.error });
    if (this.dropped.length > MAX_DROPPED_ENTRIES) this.dropped.splice(0, this.dropped.length - MAX_DROPPED_ENTRIES);
  }

  /** Forget the dropped record for a task asked for again. True when there was one. */
  private forgetDropped(entry: Pick<QueueEntry, "projectId" | "workspace" | "taskId">): boolean {
    const before = this.dropped.length;
    this.dropped = this.dropped.filter((d) => !sameQueueEntry(d, entry));
    return this.dropped.length !== before;
  }

  private emitChange(): void {
    this.options.onChange?.(this.snapshot());
  }

  private armDrain(): void {
    if (this.drainTimer !== undefined) return;
    this.drainTimer = setInterval(() => {
      void this.drain();
    }, this.drainIntervalMs);
    this.drainTimer.unref?.();
  }

  private disarmDrain(): void {
    if (this.drainTimer === undefined) return;
    clearInterval(this.drainTimer);
    this.drainTimer = undefined;
  }
}

/**
 * One child's in-flight dashboard executions. Unreachable children count zero.
 * `token` is the hub's per-user token: with auth on, a child answers 401
 * without it and the count would silently read 0, so the cap would never hold.
 */
export async function countProjectExecutions(port: number, token: string | null = null, timeoutMs = 2_000): Promise<number> {
  try {
    const res = await fetch(loopbackUrl(port, "/api/hench/execute/status"), {
      headers: tokenHeaders(token),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return 0;
    const body = (await res.json()) as { executions?: Array<{ status?: unknown }> };
    if (!Array.isArray(body.executions)) return 0;
    // "starting" counts: the process is spawned and holding memory well before
    // it reports running.
    return body.executions.filter((e) => e.status === "starting" || e.status === "running").length;
  } catch {
    return 0;
  }
}
