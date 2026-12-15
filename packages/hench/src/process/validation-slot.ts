/**
 * Host-wide validation slot: a bounded number of validation executions at a
 * time per OS user, across hench processes and worktrees.
 *
 * Each worktree's process limiter (`limiter.ts`) only sees its own checkout,
 * so N worktrees used to run N test gates at once. This slot lives in the
 * per-user ndx home instead (`validation-slot-dir.ts` resolves it), so every
 * checkout on the host queues behind the same holders. Capacity is
 * `NDX_VALIDATION_SLOTS` (rule 8), 1 by default.
 *
 * This module imports nothing but `node:` builtins, so a plain Node process
 * can load it with type stripping (the cross-process tests do) and
 * `scripts/lib/` can reimplement it without a build.
 *
 * ## On-disk protocol (version 2: lanes)
 *
 * Version 2 adds lanes (rule 8) around the version-1 rules 1-7, which every
 * lane follows unchanged. Records keep `"version": 1`: their format did not
 * change, and a build that predates rule 5's "read a record of another
 * version as far as it goes" would reclaim a live record of another version.
 *
 * Everything for one lane lives in one directory, `<slot dir>` (normally
 * `<ndx home>/validation-slot/<host>/`, created on first use). `<host>` names
 * the machine, not its network name, which macOS changes with the network:
 * `m-` and the first 16 hex characters of the SHA-256 of the machine id,
 * trimmed and lower-cased (Linux `/etc/machine-id`, else
 * `/var/lib/dbus/machine-id`; macOS `IOPlatformUUID` from
 * `ioreg -rd1 -c IOPlatformExpertDevice`; Windows `MachineGuid` under
 * `HKLM\SOFTWARE\Microsoft\Cryptography`), or `h-` and the same hash of the
 * trimmed, lower-cased `os.hostname()` when no machine id can be read. A
 * process reads it once. Liveness (rules 4 and 5) only holds on one host, so
 * hosts sharing an ndx home must never share a slot directory:
 *
 * - `holder.json` — present exactly while the slot is held. JSON object:
 *   ```json
 *   { "version": 1, "token": "<uuid>", "pid": 123,
 *     "child": null | { "pid": 456, "group": true },
 *     "startedAt": "<ISO-8601>", "bootedAt": 1762900000000,
 *     "projectDir": "/abs/project",
 *     "pidNamespace": null | "pid:[4026531836]", "outerPidNamespaces": [] }
 *   ```
 *   `pid` is the holding process. `child` is the validation command it
 *   launched, once launched; `group: true` means `pid` is a POSIX process
 *   group id (the child was spawned detached), `false` a plain pid.
 *   `bootedAt` is the host's boot time in epoch milliseconds when the record
 *   was written (`Date.now() - os.uptime() * 1000`). `pidNamespace` is the
 *   writer's PID namespace (`readlink /proc/self/ns/pid`; null off Linux or
 *   when unreadable) and `outerPidNamespaces` the namespaces enclosing it,
 *   outermost first (rule 4a). Both pids are numbers in `pidNamespace`. A
 *   record without the two fields reads as null and `[]`.
 * - `reclaim.lock` — present only while some process removes a stale
 *   `holder.json`. JSON object `{ "pid": 123, "token": "<uuid>", "startedAt": "<ISO-8601>",
 *   "pidNamespace": null | "pid:[…]", "outerPidNamespaces": [] }`; its pid is
 *   judged as in rule 4a.
 * - `.<random>.tmp` — scratch files for the writes below. Never read; a
 *   crash can leave one behind, and it is ignored.
 *
 * Rules:
 *
 * 1. **Acquire.** Write the record to a scratch file, then `link()` it to
 *    `holder.json`. The link is the atomic step: it fails with `EEXIST` when
 *    the slot is held, and a reader never sees a half-written record. Remove
 *    the scratch file either way.
 * 2. **Record the child.** The holder rewrites its own record (same token)
 *    through a scratch file and `rename()` over `holder.json`.
 * 3. **Release.** Read `holder.json`; unlink it only when its token is the
 *    releaser's. Never remove another holder's record. On Windows a reader
 *    holding the file open (a scanner, an indexer) fails the unlink with
 *    `EPERM`, `EBUSY` or `EACCES`; retry those a few times with a short
 *    backoff, as rule 2's rename does, before giving up (rule 5a).
 * 4. **Liveness.** A pid is alive when `kill(pid, 0)` succeeds or fails with
 *    `EPERM`; a group is alive when `kill(-pid, 0)` does (on Windows, which
 *    has no groups, the pid is checked instead). On Windows a holder's
 *    non-detached children end with it (libuv's kill-on-close job object),
 *    so a recorded child there never outlives its holder.
 *    4a. **PID namespaces.** A sandbox may run the reader in a PID namespace
 *    of its own (bubblewrap's `--unshare-pid`), where another namespace's
 *    pid numbers mean nothing. A process takes its own namespace from
 *    `/proc/self/ns/pid` and the namespaces enclosing it from
 *    `NDX_OUTER_PID_NAMESPACES` (comma-separated, outermost first; the
 *    sandbox that creates the namespace sets it). Against a record written
 *    in namespace W, a reader in namespace R judges a pid:
 *    - by rule 4 when W or R is null, or W equals R;
 *    - as alive when W is one of R's outer namespaces: the reader cannot
 *      see it, so it never reclaims such a record and nests on its token;
 *    - when R is one of the record's outer namespaces (W lies inside the
 *      reader's), as alive exactly when some process under `/proc` whose
 *      `ns/pid` is W has that pid as the last `NSpid` entry (`NSpgid` for a
 *      group), or when an entry owned by the reader's user could not be
 *      read (another user's process is skipped: it cannot be in the
 *      reader's sandbox, and root's refuse a non-root reader). `status` is
 *      read before `ns/pid`, and an entry whose `NSpid` has a single entry
 *      is skipped: it is in the reader's own namespace, and its `ns/pid`
 *      needs ptrace access that the user's own non-dumpable processes
 *      refuse;
 *    - as alive otherwise (a sibling namespace, or an unrecorded chain).
 *    So a confined reader never clears a record left by a dead sibling
 *    sandbox, and cannot tell a dead namespace from a live one that reused
 *    its number (the kernel reuses namespace inode numbers, and a reused
 *    number's small pids may match the reader's own processes). Only a
 *    reader in an enclosing namespace can judge those records. Hench runs on
 *    the host, so it calls `reclaimIfStale` before each confined spawn and
 *    before each of its own validation commands: a record whose namespace
 *    has died is cleared before a new namespace can reuse its number. A
 *    holder that dies while a confined contender already waits beside it is
 *    cleared at hench's next spawn, or by any unconfined acquirer.
 * 5. **Stale recovery.** A record is stale when its `pid` is dead AND its
 *    `child` is absent or dead. A dead holder whose child still runs is NOT
 *    stale: its tests still load the machine. A record whose `bootedAt`
 *    differs from the current boot time by more than five minutes was
 *    written before a reboot and is stale whatever its pids say: they may
 *    since have been reused. A record of an unknown version, or with a field
 *    this reader does not understand, is judged by the fields it can read:
 *    when it is a JSON object with a positive integer `pid`, it is stale
 *    only by the rules above, taking its `child` when that has a positive
 *    integer `pid`, its `bootedAt` when that is a number, and its namespace
 *    fields when they are well formed. So an older build never takes the
 *    slot from a newer build's live holder. Only a record that is not a JSON
 *    object, or names no positive integer `pid`, is stale outright. To reclaim,
 *    create `reclaim.lock` as in rule 1 (if it exists and is stale — its pid
 *    dead, or rule 5a — unlink it and retry later), re-read `holder.json`,
 *    unlink it only if its bytes equal the stale bytes observed, then unlink
 *    `reclaim.lock` only if its bytes are still the reclaimer's own (another
 *    waiter may have judged it stale and replaced it meanwhile).
 *    5a. **Own pid.** A process knows the tokens it holds: its unreleased
 *    leases and the `reclaim.lock` it is writing. A `holder.json` or
 *    `reclaim.lock` naming this process's own pid with a token it does not
 *    hold names a dead process, whatever rule 4 says: the lock is stale, and
 *    the record is stale unless its `child` is alive (rule 5 still applies to
 *    the child). It was left by an earlier process whose pid the OS has since
 *    given to this one (Windows reuses pids within moments), or by this
 *    process's own failed release. A token is live from just before its file
 *    is created until its release starts. Other processes cannot tell such a
 *    record apart: they wait until it is reclaimed or its pid exits. A wedged
 *    slot is cleared by deleting the `holder.json` the wait report names,
 *    once no validation run is active.
 * 6. **Re-entrancy.** The holder exports its token to its children as
 *    `NDX_VALIDATION_SLOT` and its absolute slot directory as
 *    `NDX_VALIDATION_SLOT_DIR`. An acquire that finds the token in the
 *    `holder.json` of that directory (of its own directory when the variable
 *    is unset or not absolute), with a live `pid` (rules 4, 4a and 5a), is
 *    nested: it returns at once, neither takes nor releases the slot, and
 *    passes both variables on unchanged. So a nested run stays on its
 *    parent's slot even when its own directory would resolve differently. A
 *    token for a dead holder, or for a holder in another directory, is
 *    ignored: the acquire takes its own directory's slot.
 *    The check reads `holder.json` before anything creates or writes in the
 *    directory, so a nested acquire needs read access only.
 *    `NDX_VALIDATION_SLOT_DIR` may also arrive without a token: hench resolves
 *    the slot directory on the host and hands it to every command it confines,
 *    where the machine-id lookup may be refused or slow. An absolute value
 *    names the slot directory to use, for taking the slot as well as for
 *    nesting, and a process that has one runs no lookup.
 * 7. **Waiting.** Poll at a bounded interval; report the holders (pid,
 *    project directory, since when, and the `holder.json` path of each) on
 *    the first wait and then periodically. Only the caller's abort signal
 *    stops a wait; there is no maximum wait.
 * 8. **Lanes.** The slot admits N runs at once, N from `NDX_VALIDATION_SLOTS`
 *    in the acquirer's environment: a whole number from 1 to 64. Unset or
 *    empty is 1; any other value is warned about and read as 1. Lane 0 is the
 *    slot directory itself; lane k (1 <= k < N) is its subdirectory
 *    `lane-<k>`, created on first use, with its own `holder.json`,
 *    `reclaim.lock` and scratch files. Each lane is a slot directory for
 *    rules 1-5a. After the rule-6 check, each poll tries lanes 0..N-1 in
 *    order: rule 1 in that lane; on `EEXIST`, read its record, reclaim it at
 *    once when stale (rule 5) and start the poll again, else note its holder.
 *    When no lane was taken, report the noted holders and sleep. A lease's
 *    slot directory, and the `NDX_VALIDATION_SLOT_DIR` it exports, is its
 *    lane's directory, so rule 6 nests on the lane's `holder.json` in any
 *    version. A slot directory whose last component is `lane-<k>` (k >= 1)
 *    is a lane of its parent: an acquirer handed one takes the parent's
 *    lanes. A version-1 build knows only lane 0, which is the same file, so
 *    a record never has two owners and a live version-1 holder fills one
 *    lane; total concurrency never exceeds the largest N in use. A stale
 *    check from the host (`reclaimIfStale`) covers lane 0 and every existing
 *    `lane-<k>`, whatever N is.
 *
 * @module hench/process/validation-slot
 */

import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { link, mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { uptime } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";

// ---------------------------------------------------------------------------
// Protocol constants
// ---------------------------------------------------------------------------

/** The environment variable a holder exports its token to children under. */
export const VALIDATION_SLOT_ENV = "NDX_VALIDATION_SLOT";

/** The environment variable a holder exports its absolute slot directory under (rule 6). */
export const VALIDATION_SLOT_DIR_ENV = "NDX_VALIDATION_SLOT_DIR";

/** The PID namespaces enclosing this process, outermost first (rule 4a). */
export const OUTER_PID_NAMESPACES_ENV = "NDX_OUTER_PID_NAMESPACES";

/** The slot root's name inside the ndx home; each host's slot is a subdirectory. */
export const VALIDATION_SLOT_DIRNAME = "validation-slot";

/** The file present exactly while the slot is held. */
export const VALIDATION_SLOT_HOLDER_FILE = "holder.json";

/** The file that serializes stale-record removal. */
export const VALIDATION_SLOT_RECLAIM_FILE = "reclaim.lock";

/** The protocol version written into every holder record; lanes (rule 8) left the record format at 1. */
export const VALIDATION_SLOT_PROTOCOL_VERSION = 1;

/** The environment variable naming how many validation runs the host admits at once (rule 8). */
export const VALIDATION_SLOTS_ENV = "NDX_VALIDATION_SLOTS";

/** The largest `NDX_VALIDATION_SLOTS` honoured. */
export const MAX_VALIDATION_SLOTS = 64;

/** A lane directory's name under the slot directory: `lane-<k>`, k >= 1. */
const LANE_DIR_PATTERN = /^lane-[1-9]\d*$/;

const DEFAULT_POLL_INTERVAL_MS = 1_000;
const MIN_POLL_INTERVAL_MS = 10;
const MAX_POLL_INTERVAL_MS = 10_000;
const DEFAULT_REPORT_INTERVAL_MS = 30_000;

/**
 * How far two boot-time readings may drift apart and still name one boot.
 * The reading follows the wall clock, so a clock correction moves it; five
 * minutes absorbs those, and a reboot only slips under it when the previous
 * boot was younger than that when its record was written.
 */
const BOOT_TIME_TOLERANCE_MS = 5 * 60_000;

/** Attempts for Windows, where a reader holding the file open blocks a replace or a removal. */
const SHARING_ATTEMPTS = 5;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** The validation command a holder launched. */
export interface ValidationSlotChild {
  pid: number;
  /** `pid` is a POSIX process group id (the child was spawned detached). */
  group: boolean;
}

/** The contents of `holder.json`. */
export interface ValidationSlotHolder {
  version: number;
  token: string;
  pid: number;
  child: ValidationSlotChild | null;
  startedAt: string;
  /** The host's boot time, epoch ms, when the record was written. */
  bootedAt: number;
  projectDir: string;
  /** The writer's PID namespace; null off Linux (rule 4a). */
  pidNamespace: string | null;
  /** The namespaces enclosing the writer's, outermost first. */
  outerPidNamespaces: string[];
}

/** Where a pid was recorded, for judging it from another namespace (rule 4a). */
export interface PidNamespacePlace {
  pidNamespace: string | null;
  outerPidNamespaces: string[];
}

/** The reader's own place, and the `/proc` it scans. */
export interface PidNamespaceView extends PidNamespacePlace {
  procRoot: string;
}

/** One occupied lane, as a waiting acquire saw it. */
export interface ValidationSlotLaneHolder {
  holder: ValidationSlotHolder;
  /** False when the holder process is gone but its validation child still runs. */
  holderAlive: boolean;
  /** The `holder.json` to delete by hand when the lane is wedged (rule 5a). */
  holderPath: string;
  /** 0 for the slot directory itself, k for `lane-<k>` (rule 8). */
  lane: number;
}

/**
 * What a waiting acquire reports about the slot's current holders.
 * `holder`, `holderAlive` and `holderPath` are the first of `holders`.
 */
export interface ValidationSlotWait {
  holder: ValidationSlotHolder;
  /** False when the holder process is gone but its validation child still runs. */
  holderAlive: boolean;
  /** Milliseconds this acquire has waited so far. */
  waitedMs: number;
  /** The `holder.json` to delete by hand when the slot is wedged (rule 5a). */
  holderPath: string;
  /** Every live holder this poll saw, in lane order. */
  holders: ValidationSlotLaneHolder[];
  /** How many lanes the acquire may take (rule 8). */
  capacity: number;
}

/** The capacity `NDX_VALIDATION_SLOTS` names, and the warning for a value that is not one. */
export interface ValidationSlotCapacity {
  capacity: number;
  /** Set when the variable held something other than a whole number from 1 to 64; `capacity` is then 1. */
  warning?: string;
}

export interface AcquireValidationSlotOptions {
  /** The slot directory; see `resolveValidationSlotDir`. */
  slotDir: string;
  /** The project this validation runs for; recorded for whoever waits. */
  projectDir: string;
  /** How many lanes to try (rule 8); see `validationSlotCapacity`. Default 1; anything but a whole number from 1 to 64 is 1. */
  capacity?: number;
  /** Environment to read `NDX_VALIDATION_SLOT` and `NDX_VALIDATION_SLOT_DIR` from. Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** The only thing that stops a wait (Ctrl-C, SIGTERM); there is no maximum wait. */
  signal?: AbortSignal;
  /** Poll interval while waiting; clamped to 10 ms – 10 s. Default 1 s. */
  pollIntervalMs?: number;
  /** How often to report the holder again while waiting. Default 30 s. */
  reportIntervalMs?: number;
  /** Called on the first wait and then every `reportIntervalMs`. */
  onWait?: (wait: ValidationSlotWait) => void;
  /** Clock, for tests. Default `Date.now`. */
  now?: () => number;
  /** The `/proc` to read PID namespaces from, for tests. Default `/proc` on Linux, none elsewhere. */
  procRoot?: string;
}

/** A held (or nested) slot. */
export interface ValidationSlotLease {
  readonly slotDir: string;
  readonly token: string;
  /** Acquired through an enclosing holder's token; release does nothing. */
  readonly nested: boolean;
  /** Milliseconds spent waiting for the slot. 0 when nested. */
  readonly queueWaitMs: number;
  /** `base` with `NDX_VALIDATION_SLOT` and `NDX_VALIDATION_SLOT_DIR` set, for the validation command's children. */
  childEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
  /** Record the launched validation command so a crash cannot free the slot under it. */
  recordChild(pid: number, options?: { group?: boolean }): Promise<void>;
  /** Give the slot back. Idempotent; a nested lease never releases. */
  release(): Promise<void>;
}

/** Thrown when the abort signal fires while waiting for the slot. */
export class ValidationSlotAbortedError extends Error {
  /** Milliseconds waited before the abort. */
  readonly queueWaitMs: number;

  constructor(queueWaitMs: number, reason: unknown) {
    super(`Gave up waiting for the validation slot after ${queueWaitMs} ms`, { cause: reason });
    this.name = "ValidationSlotAbortedError";
    this.queueWaitMs = queueWaitMs;
  }
}

/** Thrown when a holder finds its record replaced or gone. */
export class ValidationSlotLostError extends Error {
  constructor(slotDir: string) {
    super(`This process no longer holds the validation slot in ${slotDir}`);
    this.name = "ValidationSlotLostError";
  }
}

// ---------------------------------------------------------------------------
// Liveness (rule 4)
// ---------------------------------------------------------------------------

function signalZero(target: number): boolean {
  try {
    process.kill(target, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Whether a process with this pid exists. */
export function isPidAlive(pid: number): boolean {
  return Number.isInteger(pid) && pid > 0 && signalZero(pid);
}

/** This boot's start, epoch ms. */
export function currentBootTimeMs(): number {
  return Math.round(Date.now() - uptime() * 1000);
}

function isChildAlive(child: ValidationSlotChild): boolean {
  if (child.group && process.platform !== "win32") {
    return Number.isInteger(child.pid) && child.pid > 0 && signalZero(-child.pid);
  }
  return isPidAlive(child.pid);
}

// ---------------------------------------------------------------------------
// PID namespaces (rule 4a)
// ---------------------------------------------------------------------------

const PID_NAMESPACE_PATTERN = /^pid:\[\d+\]$/;

/** The PID namespace of `/proc/<entry>`, or null when unreadable. */
function readPidNamespace(procRoot: string, entry: string): string | null {
  try {
    const ns = readlinkSync(join(procRoot, entry, "ns", "pid"));
    return PID_NAMESPACE_PATTERN.test(ns) ? ns : null;
  } catch {
    return null; // No procfs here (not Linux, or not mounted): rule 4 applies.
  }
}

/** This process's place: its namespace from `procRoot`, the enclosing ones from `env`. */
export function pidNamespaceView(
  env: NodeJS.ProcessEnv = process.env,
  procRoot: string | undefined = process.platform === "linux" ? "/proc" : undefined,
): PidNamespaceView {
  const outerPidNamespaces = (env[OUTER_PID_NAMESPACES_ENV] ?? "")
    .split(",")
    .filter((ns) => PID_NAMESPACE_PATTERN.test(ns));
  return {
    procRoot: procRoot ?? "",
    pidNamespace: procRoot === undefined ? null : readPidNamespace(procRoot, "self"),
    outerPidNamespaces,
  };
}

/** The entries of a `/proc/<n>/status` field such as `NSpid`, outermost first. */
function statusEntries(status: string, field: string): string[] {
  const line = status.split("\n").find((l) => l.startsWith(`${field}:`));
  return line?.slice(field.length + 1).trim().split(/\s+/).filter(Boolean) ?? [];
}

/** The last entry of a `/proc/<n>/status` field such as `NSpid`, or null. */
function lastStatusEntry(status: string, field: string): number | null {
  const last = statusEntries(status, field).pop();
  return last ? Number(last) : null;
}

/**
 * Whether `/proc/<entry>` belongs to this user, or cannot be told apart from
 * one that does. A sandbox's processes run as the user who started it
 * (bubblewrap sets no_new_privs), so another user's process is never one.
 */
function isOwnedByThisUser(procRoot: string, entry: string): boolean {
  try {
    return process.getuid === undefined || statSync(join(procRoot, entry)).uid === process.getuid();
  } catch (err) {
    return errCode(err) !== "ENOENT";
  }
}

/**
 * Whether a process inside namespace `ns`, visible below the reader's, has
 * `pid` (a group id when `group`) in that namespace. `status` is read first:
 * it needs no ptrace access, and an entry whose `NSpid` has a single entry is
 * in the reader's own namespace, so cannot be in `ns`, and is skipped. A
 * nested entry, or one whose `status` cannot be read, that this user owns and
 * that fails for any reason but its process having exited counts as alive.
 */
function isAliveInInnerNamespace(procRoot: string, ns: string, pid: number, group: boolean): boolean {
  let entries: string[];
  try {
    entries = readdirSync(procRoot);
  } catch {
    return true; // Cannot look: unknown, so alive.
  }
  const field = group && process.platform !== "win32" ? "NSpgid" : "NSpid";
  let unreadable = false;
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const status = readFileSync(join(procRoot, entry, "status"), "utf-8");
      // One NSpid entry: in the reader's namespace. Its ns/pid needs ptrace
      // access, which this user's own non-dumpable processes refuse.
      if (statusEntries(status, "NSpid").length < 2) continue;
      if (readlinkSync(join(procRoot, entry, "ns", "pid")) !== ns) continue;
      if (lastStatusEntry(status, field) === pid) return true;
    } catch (err) {
      // Exited mid-scan, or another user's process (root's daemons and kernel
      // threads refuse a non-root reader): neither can be this user's sandbox.
      if (errCode(err) !== "ENOENT" && isOwnedByThisUser(procRoot, entry)) unreadable = true;
    }
  }
  return unreadable;
}

/** Whether `pid`, recorded at `place`, is alive as seen from `view` (rules 4 and 4a). */
function isRecordedPidAlive(place: PidNamespacePlace, pid: number, group: boolean, view: PidNamespaceView): boolean {
  const recorded = place.pidNamespace;
  const own = view.pidNamespace;
  if (recorded === null || own === null || recorded === own) {
    return group ? isChildAlive({ pid, group }) : isPidAlive(pid);
  }
  if (!Number.isInteger(pid) || pid <= 0) return false;
  // The record's namespace lies inside the reader's, so its processes are visible.
  if (place.outerPidNamespaces.includes(own)) return isAliveInInnerNamespace(view.procRoot, recorded, pid, group);
  // Outside the reader's namespace, or beside it: invisible, so never judged
  // dead here. Hench clears such a record from the host (`reclaimIfStale`).
  return true;
}

/** Whether the holding process itself is alive, as seen from `view` (rules 4, 4a and 5a). */
export function isValidationSlotHolderAlive(
  holder: ValidationSlotHolder,
  view: PidNamespaceView = pidNamespaceView(),
): boolean {
  if (isUnheldByThisProcess(holder, holder.pid, holder.token, liveLeaseTokens, view)) return false;
  return isRecordedPidAlive(holder, holder.pid, false, view);
}

// ---------------------------------------------------------------------------
// Record parsing
// ---------------------------------------------------------------------------

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/** A holder record from `raw`, or null when it is not a valid version-1 record. */
export function parseValidationSlotHolder(raw: string): ValidationSlotHolder | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null; // Not JSON: the caller treats it as stale (rule 5).
  }
  if (typeof data !== "object" || data === null) return null;
  const r = data as Record<string, unknown>;
  if (r.version !== VALIDATION_SLOT_PROTOCOL_VERSION) return null;
  if (typeof r.token !== "string" || r.token === "") return null;
  if (!isPositiveInt(r.pid)) return null;
  if (typeof r.startedAt !== "string" || typeof r.projectDir !== "string") return null;
  if (typeof r.bootedAt !== "number" || !Number.isFinite(r.bootedAt)) return null;
  let child: ValidationSlotChild | null = null;
  if (r.child !== null && r.child !== undefined) {
    const c = r.child as Record<string, unknown>;
    if (typeof c !== "object" || !isPositiveInt(c.pid) || typeof c.group !== "boolean") return null;
    child = { pid: c.pid, group: c.group };
  }
  const place = parsePidNamespacePlace(r);
  if (place === null) return null;
  return {
    version: VALIDATION_SLOT_PROTOCOL_VERSION,
    token: r.token,
    pid: r.pid,
    child,
    startedAt: r.startedAt,
    bootedAt: r.bootedAt,
    projectDir: r.projectDir,
    ...place,
  };
}

/**
 * A record `parseValidationSlotHolder` refuses (another protocol version, or
 * a field shape it does not know) that still names a holder pid, read as far
 * as it goes so it is judged like any record (rule 5); null when it is not a
 * JSON object with a positive integer `pid`. An absent or non-numeric
 * `bootedAt` reads as this boot's, so only the pids decide.
 */
function parseForeignValidationSlotHolder(raw: string): ValidationSlotHolder | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const r = data as Record<string, unknown>;
  if (!isPositiveInt(r.pid)) return null;
  const c = r.child as Record<string, unknown> | null | undefined;
  const child = typeof c === "object" && c !== null && isPositiveInt(c.pid) ? { pid: c.pid, group: c.group === true } : null;
  return {
    version: typeof r.version === "number" ? r.version : 0,
    token: typeof r.token === "string" ? r.token : "",
    pid: r.pid,
    child,
    startedAt: typeof r.startedAt === "string" ? r.startedAt : "(unknown)",
    bootedAt: typeof r.bootedAt === "number" && Number.isFinite(r.bootedAt) ? r.bootedAt : currentBootTimeMs(),
    projectDir: typeof r.projectDir === "string" ? r.projectDir : "(unknown)",
    ...(parsePidNamespacePlace(r) ?? { pidNamespace: null, outerPidNamespaces: [] }),
  };
}

/** The namespace fields of a record or lock; absent reads as null and `[]`, malformed as null. */
function parsePidNamespacePlace(r: Record<string, unknown>): PidNamespacePlace | null {
  const ns = r.pidNamespace ?? null;
  const outer = r.outerPidNamespaces ?? [];
  if (ns !== null && typeof ns !== "string") return null;
  if (!Array.isArray(outer) || !outer.every((o) => typeof o === "string")) return null;
  return { pidNamespace: ns, outerPidNamespaces: outer as string[] };
}

// ---------------------------------------------------------------------------
// Tokens this process holds (rule 5a)
// ---------------------------------------------------------------------------

/** Tokens of this process's unreleased leases. */
const liveLeaseTokens = new Set<string>();

/** Tokens of the `reclaim.lock` files this process is writing or holds. */
const liveReclaimTokens = new Set<string>();

/**
 * Whether a file names this process's pid with a token this process does not
 * hold: a leftover whose pid the OS reused, or this process's own failed
 * release (rule 5a). Only a file written in this process's own PID namespace
 * (or with either namespace unknown) can name this process: a pid recorded in
 * another namespace is another process's number (rule 4a).
 */
function isUnheldByThisProcess(
  place: PidNamespacePlace,
  pid: unknown,
  token: unknown,
  live: ReadonlySet<string>,
  view: PidNamespaceView,
): boolean {
  if (pid !== process.pid) return false;
  const sameNamespace =
    place.pidNamespace === null || view.pidNamespace === null || place.pidNamespace === view.pidNamespace;
  return sameNamespace && !(typeof token === "string" && live.has(token));
}

/** Whether a record no longer occupies the slot (rules 5 and 5a). */
export function isValidationSlotHolderStale(
  holder: ValidationSlotHolder,
  bootTimeMs: number = currentBootTimeMs(),
  view: PidNamespaceView = pidNamespaceView(),
): boolean {
  // Written before a reboot: its pids may belong to unrelated processes now.
  if (Math.abs(holder.bootedAt - bootTimeMs) > BOOT_TIME_TOLERANCE_MS) return true;
  if (isValidationSlotHolderAlive(holder, view)) return false;
  return holder.child === null || !isRecordedPidAlive(holder, holder.child.pid, holder.child.group, view);
}

// ---------------------------------------------------------------------------
// File helpers
// ---------------------------------------------------------------------------

function holderPath(slotDir: string): string {
  return join(slotDir, VALIDATION_SLOT_HOLDER_FILE);
}

// ---------------------------------------------------------------------------
// Lanes (rule 8)
// ---------------------------------------------------------------------------

/**
 * The capacity `env` asks for in `NDX_VALIDATION_SLOTS`: unset or empty is 1,
 * a whole number from 1 to 64 is itself, and anything else is 1 with a
 * warning for the caller to print once.
 */
export function validationSlotCapacity(env: NodeJS.ProcessEnv = process.env): ValidationSlotCapacity {
  const raw = env[VALIDATION_SLOTS_ENV];
  const value = raw?.trim() ?? "";
  if (value === "") return { capacity: 1 };
  const n = /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (n >= 1 && n <= MAX_VALIDATION_SLOTS) return { capacity: n };
  return {
    capacity: 1,
    warning: `${VALIDATION_SLOTS_ENV}=${JSON.stringify(raw)} is not a whole number from 1 to ${MAX_VALIDATION_SLOTS}; the validation slot admits 1 run at a time`,
  };
}

/** `capacity` when it is a whole number from 1 to 64, else 1. */
function laneCount(capacity: number | undefined): number {
  return capacity !== undefined && Number.isInteger(capacity) && capacity >= 1 && capacity <= MAX_VALIDATION_SLOTS
    ? capacity
    : 1;
}

/** The slot directory a lane belongs to: the parent of a `lane-<k>` directory, else `slotDir` itself. */
export function validationSlotLaneRoot(slotDir: string): string {
  return LANE_DIR_PATTERN.test(basename(slotDir)) ? dirname(slotDir) : slotDir;
}

/** Lane `lane`'s directory under the slot directory `root`. */
function laneDir(root: string, lane: number): string {
  return lane === 0 ? root : join(root, `lane-${lane}`);
}

/** The `lane-<k>` directories that exist under `root`, in lane order. */
async function existingLaneDirs(root: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (err) {
    if (errCode(err) === "ENOENT") return [];
    throw err;
  }
  return entries
    .filter((e) => e.isDirectory() && LANE_DIR_PATTERN.test(e.name))
    .map((e) => Number(e.name.slice("lane-".length)))
    .sort((a, b) => a - b)
    .map((lane) => laneDir(root, lane));
}

function scratchPath(slotDir: string): string {
  return join(slotDir, `.${randomUUID()}.tmp`);
}

function errCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | undefined)?.code;
}

/** Read a file, or null when it does not exist. */
async function readIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf-8");
  } catch (err) {
    if (errCode(err) === "ENOENT") return null;
    throw err;
  }
}

/** Unlink a file; true when this call removed it, false when it was already gone. */
async function unlinkIfExists(path: string): Promise<boolean> {
  try {
    await unlink(path);
    return true;
  } catch (err) {
    if (errCode(err) === "ENOENT") return false;
    throw err;
  }
}

/** Create `target` holding `content`, atomically; false when it already exists (rule 1). */
async function createExclusive(slotDir: string, target: string, content: string): Promise<boolean> {
  const scratch = scratchPath(slotDir);
  await writeFile(scratch, content, "utf-8");
  try {
    await link(scratch, target);
    return true;
  } catch (err) {
    if (errCode(err) === "EEXIST") return false;
    throw err;
  } finally {
    await unlinkIfExists(scratch);
  }
}

/**
 * Run `op`, retrying a Windows sharing violation (`EPERM`, `EBUSY`, `EACCES`)
 * up to `SHARING_ATTEMPTS` times with a backoff of 20 ms × attempt (rules 2
 * and 3). Any other failure, or the last one, is thrown.
 */
async function retrySharingViolation<T>(op: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await op();
    } catch (err) {
      const code = errCode(err);
      const transient = code === "EPERM" || code === "EBUSY" || code === "EACCES";
      if (!transient || attempt >= SHARING_ATTEMPTS) throw err;
      await new Promise((resolve) => setTimeout(resolve, 20 * attempt));
    }
  }
}

/** Replace `target` with `content` atomically (rule 2). */
async function replaceAtomically(slotDir: string, target: string, content: string): Promise<void> {
  const scratch = scratchPath(slotDir);
  await writeFile(scratch, content, "utf-8");
  try {
    await retrySharingViolation(() => rename(scratch, target));
  } catch (err) {
    await unlinkIfExists(scratch);
    throw err;
  }
}

/**
 * The current holder, or null when the slot is free. A record of another
 * version is read as far as it goes (rule 5); one that names no holder pid
 * is returned raw, with a null holder.
 */
async function readHolder(slotDir: string): Promise<{ raw: string; holder: ValidationSlotHolder | null } | null> {
  const raw = await readIfExists(holderPath(slotDir));
  if (raw === null) return null;
  return { raw, holder: parseValidationSlotHolder(raw) ?? parseForeignValidationSlotHolder(raw) };
}

/**
 * The slot's current holder, or null when it is free or its record names no
 * holder pid. A record of another version is read as far as it goes (rule 5).
 */
export async function readValidationSlotHolder(slotDir: string): Promise<ValidationSlotHolder | null> {
  return (await readHolder(slotDir))?.holder ?? null;
}

/**
 * Remove `holder.json` if it still holds exactly `staleRaw` (rule 5). False
 * when another process holds the reclaim lock, so the caller waits a poll.
 */
async function reclaimStale(slotDir: string, staleRaw: string, view: PidNamespaceView): Promise<boolean> {
  const lockPath = join(slotDir, VALIDATION_SLOT_RECLAIM_FILE);
  const token = randomUUID();
  const lock = JSON.stringify({
    pid: process.pid,
    token,
    startedAt: new Date().toISOString(),
    pidNamespace: view.pidNamespace,
    outerPidNamespaces: view.outerPidNamespaces,
  });
  // Live before the lock exists, so a concurrent reclaim in this process
  // never takes it for a leftover (rule 5a).
  liveReclaimTokens.add(token);
  try {
    if (!(await createExclusive(slotDir, lockPath, lock))) {
      // Another reclaimer holds the lock. If it died doing so, or left it
      // under a pid this process now has, clear it; the next poll retries.
      const raw = await readIfExists(lockPath);
      if (raw === null) return true;
      if (isReclaimLockStale(raw, view)) {
        await unlinkIfExists(lockPath);
        return true;
      }
      return false;
    }
    try {
      const current = await readIfExists(holderPath(slotDir));
      if (current === staleRaw) await unlinkIfExists(holderPath(slotDir));
    } finally {
      // A waiter that judged this lock stale may have replaced it; that lock
      // is its owner's to remove, not this process's.
      if ((await readIfExists(lockPath)) === lock) await unlinkIfExists(lockPath);
    }
    return true;
  } finally {
    liveReclaimTokens.delete(token);
  }
}

export interface ReclaimIfStaleOptions {
  /** Environment to read `NDX_OUTER_PID_NAMESPACES` from. Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** The `/proc` to read PID namespaces from, for tests. Default `/proc` on Linux, none elsewhere. */
  procRoot?: string;
  /** Called with a failure to read, judge or reclaim; nothing else reports it. */
  onError?: (err: unknown) => void;
}

/**
 * Remove each lane's `holder.json` when it is stale as judged from this
 * process's view, with the reclaim lock of rule 5: lane 0 and every existing
 * `lane-<k>` (rule 8). One read per lane: no record, or a live one, is left
 * alone, and another reclaimer holding a lock is not waited for. Never
 * throws; a failure goes to `onError`. True when a stale record was found
 * and is gone afterwards (removed by this call or by another reclaimer).
 *
 * Meant for a process in an enclosing PID namespace (hench on the host),
 * which can judge records that a confined reader cannot (rule 4a).
 */
export async function reclaimIfStale(slotDir: string, options: ReclaimIfStaleOptions = {}): Promise<boolean> {
  const root = validationSlotLaneRoot(slotDir);
  let lanes: string[];
  try {
    lanes = [root, ...(await existingLaneDirs(root))];
  } catch (err) {
    options.onError?.(err);
    return false;
  }
  const view = pidNamespaceView(options.env, options.procRoot);
  let cleared = false;
  for (const lane of lanes) {
    if (await reclaimLaneIfStale(lane, view, options.onError)) cleared = true;
  }
  return cleared;
}

/** `reclaimIfStale` for one lane directory. */
async function reclaimLaneIfStale(
  slotDir: string,
  view: PidNamespaceView,
  onError: ((err: unknown) => void) | undefined,
): Promise<boolean> {
  try {
    const observed = await readHolder(slotDir);
    if (observed === null) return false; // Free, or no slot directory yet.
    if (observed.holder !== null && !isValidationSlotHolderStale(observed.holder, currentBootTimeMs(), view)) {
      return false;
    }
    await reclaimStale(slotDir, observed.raw, view);
    return (await readIfExists(holderPath(slotDir))) !== observed.raw;
  } catch (err) {
    onError?.(err);
    return false;
  }
}

/** Whether a `reclaim.lock` has no live owner (rules 4a, 5 and 5a). */
function isReclaimLockStale(raw: string, view: PidNamespaceView): boolean {
  let owner: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return true;
    owner = parsed as Record<string, unknown>;
  } catch {
    return true; // An unreadable lock has no live owner.
  }
  const place = parsePidNamespacePlace(owner);
  if (place === null || !isPositiveInt(owner.pid)) return true;
  if (!isRecordedPidAlive(place, owner.pid, false, view)) return true;
  return isUnheldByThisProcess(place, owner.pid, owner.token, liveReclaimTokens, view);
}

// ---------------------------------------------------------------------------
// Waiting
// ---------------------------------------------------------------------------

function clampPollInterval(ms: number | undefined): number {
  if (ms === undefined || !Number.isFinite(ms)) return DEFAULT_POLL_INTERVAL_MS;
  return Math.min(MAX_POLL_INTERVAL_MS, Math.max(MIN_POLL_INTERVAL_MS, ms));
}

/** Sleep `ms`, or resolve at once when `signal` fires. */
function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

// ---------------------------------------------------------------------------
// Leases
// ---------------------------------------------------------------------------

function withToken(base: NodeJS.ProcessEnv, slotDir: string, token: string): NodeJS.ProcessEnv {
  return { ...base, [VALIDATION_SLOT_ENV]: token, [VALIDATION_SLOT_DIR_ENV]: slotDir };
}

function nestedLease(slotDir: string, token: string): ValidationSlotLease {
  return {
    slotDir,
    token,
    nested: true,
    queueWaitMs: 0,
    childEnv: (base) => withToken(base, slotDir, token),
    // The enclosing holder owns the record and its child.
    recordChild: async () => {},
    release: async () => {},
  };
}

function heldLease(slotDir: string, record: ValidationSlotHolder, queueWaitMs: number): ValidationSlotLease {
  let released = false;
  return {
    slotDir,
    token: record.token,
    nested: false,
    queueWaitMs,
    childEnv: (base) => withToken(base, slotDir, record.token),
    async recordChild(pid, options = {}) {
      if (released) throw new ValidationSlotLostError(slotDir);
      const current = await readValidationSlotHolder(slotDir);
      if (current?.token !== record.token) throw new ValidationSlotLostError(slotDir);
      const updated: ValidationSlotHolder = { ...current, child: { pid, group: options.group ?? false } };
      await replaceAtomically(slotDir, holderPath(slotDir), JSON.stringify(updated));
    },
    async release() {
      if (released) return;
      released = true;
      // No longer live even if the unlink below fails: a record left on disk
      // is then this process's own to reclaim (rule 5a).
      liveLeaseTokens.delete(record.token);
      // The token is checked on every attempt, not once before them: from the
      // line above, a same-process acquire may reclaim this record (rule 5a)
      // during a retry's backoff and write its own, which an unchecked retry
      // would then delete while that lease's tests run.
      await retrySharingViolation(async () => {
        const current = await readValidationSlotHolder(slotDir);
        if (current?.token === record.token) await unlinkIfExists(holderPath(slotDir));
      });
    },
  };
}

/**
 * Take the host's validation slot, waiting while another process holds it.
 *
 * Returns at once as a nested lease when `env` carries the token of the live
 * holder of the slot `NDX_VALIDATION_SLOT_DIR` names, or of `slotDir` when it
 * names none (rule 6); that lease's `slotDir` is the holder's. Otherwise waits until one of
 * `capacity` lanes is free or stale (rule 8), takes it, and reports the time
 * spent waiting as `queueWaitMs`; the lease's `slotDir` is that lane's directory.
 *
 * @throws {ValidationSlotAbortedError} when `signal` fires while waiting.
 */
export async function acquireValidationSlot(options: AcquireValidationSlotOptions): Promise<ValidationSlotLease> {
  const { slotDir, projectDir, signal, onWait } = options;
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now;
  const pollIntervalMs = clampPollInterval(options.pollIntervalMs);
  const reportIntervalMs = options.reportIntervalMs ?? DEFAULT_REPORT_INTERVAL_MS;
  const started = now();
  const view = pidNamespaceView(env, options.procRoot);

  // Nesting first, by a read alone: a nested acquire needs no write access to
  // the slot directory (rule 6).
  const inherited = env[VALIDATION_SLOT_ENV];
  if (inherited) {
    const inheritedDir = env[VALIDATION_SLOT_DIR_ENV];
    const parentDir = inheritedDir && isAbsolute(inheritedDir) ? inheritedDir : slotDir;
    const current = await readValidationSlotHolder(parentDir);
    if (current?.token === inherited && isValidationSlotHolderAlive(current, view)) {
      return nestedLease(parentDir, inherited);
    }
  }

  const root = validationSlotLaneRoot(slotDir);
  const capacity = laneCount(options.capacity);
  await mkdir(root, { recursive: true });

  const record: ValidationSlotHolder = {
    version: VALIDATION_SLOT_PROTOCOL_VERSION,
    token: randomUUID(),
    pid: process.pid,
    child: null,
    startedAt: new Date(started).toISOString(),
    bootedAt: currentBootTimeMs(),
    projectDir,
    pidNamespace: view.pidNamespace,
    outerPidNamespaces: view.outerPidNamespaces,
  };

  let lastReport: number | undefined;
  for (;;) {
    if (signal?.aborted) throw new ValidationSlotAbortedError(now() - started, signal.reason);

    record.startedAt = new Date(now()).toISOString();
    const held: Array<{ holder: ValidationSlotHolder; dir: string; lane: number }> = [];
    let retry = false;
    for (let lane = 0; lane < capacity && !retry; lane++) {
      const dir = laneDir(root, lane);
      if (lane > 0) await mkdir(dir, { recursive: true });
      // Live before the record exists, so a concurrent acquire in this process
      // waits on it rather than reclaiming it (rule 5a).
      liveLeaseTokens.add(record.token);
      let created = false;
      try {
        created = await createExclusive(dir, holderPath(dir), JSON.stringify(record));
      } finally {
        if (!created) liveLeaseTokens.delete(record.token);
      }
      if (created) return heldLease(dir, { ...record }, now() - started);

      const observed = await readHolder(dir);
      if (observed === null) {
        retry = true; // Released between the create and the read.
      } else if (observed.holder === null || isValidationSlotHolderStale(observed.holder, currentBootTimeMs(), view)) {
        // Retry at once when this process cleared the record; another
        // reclaimer's record is waited out like a holder.
        retry = await reclaimStale(dir, observed.raw, view);
      } else {
        held.push({ holder: observed.holder, dir, lane });
      }
    }
    if (retry) continue;

    const waitedMs = now() - started;
    if (onWait && held.length > 0 && (lastReport === undefined || waitedMs - lastReport >= reportIntervalMs)) {
      lastReport = waitedMs;
      const holders = held.map(({ holder, dir, lane }) => ({
        holder,
        holderAlive: isValidationSlotHolderAlive(holder, view),
        holderPath: holderPath(dir),
        lane,
      }));
      const [first] = holders;
      onWait({
        holder: first.holder,
        holderAlive: first.holderAlive,
        waitedMs,
        holderPath: first.holderPath,
        holders,
        capacity,
      });
    }
    await sleep(pollIntervalMs, signal);
  }
}
