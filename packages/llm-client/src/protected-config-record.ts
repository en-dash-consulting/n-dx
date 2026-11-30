/**
 * n-dx's own config between runs: what it looked like when the last run
 * ended, which n-dx command changed it since, and whether a run holds it now.
 *
 * hench's config backstop puts the protected files back at every seam of a
 * run, but a process the run started can outlive it (a detached, unref'd
 * child) and write after the last restore. The next run would snapshot that
 * write as its baseline and apply it as the user's own config. So a run
 * records a fingerprint of each protected path when it ends, and the next run
 * refuses to start while a path differs from it.
 *
 * n-dx's own writers (`ndx config`, `ndx init`, the dashboard's settings
 * saves, `hench config`) move the record forward for the paths they write, so
 * their saves are not flagged. A writer moves a path forward only when that
 * path still matched the record when the writer began: an n-dx save on top of
 * a change nobody reviewed leaves the path flagged rather than laundering it.
 *
 * While a run holds the config it keeps a hold file too, one per process,
 * that it touches every few seconds; n-dx's writers read it to wait for the
 * run (`ndx config`, `ndx init`) or to refuse a save until it ends (the
 * dashboard, `hench config`) rather than write where the backstop would
 * revert it. A hold whose process is
 * gone, or that has not been touched for {@link CONFIG_RUN_HOLD_STALE_MS}, is
 * not a run's: a hard-killed run whose pid the OS reused holds saves up for at
 * most that long, and every message about a hold names the file to remove.
 *
 * Checking a hold and writing is not enough on its own: under `ndx work
 * --loop` the hold drops at the end of one task and comes back at the next
 * task's snapshot, and a writer that checked in between would land after the
 * snapshot. So a writer checks the hold and writes under a short per-project
 * lock ({@link withConfigWriteLock}), and the run writes its hold and
 * snapshots the config under the same lock ({@link holdConfigForRun}).
 *
 * Where it lives. The record and the holds sit outside the project, in the
 * per-user ndx home under `config-runs/<project key>/` (the key is the one the
 * trust store uses). The process this record exists to catch runs inside the
 * agent's sandbox, which can write the whole project: Codex's
 * `workspace-write` grants the project root, and the Claude CLI's sandbox
 * masks only hench's `config.json` there. Neither grants ndx home (only its
 * `validation-slot/` is writable to a confined process), so a confined
 * process can neither delete the record nor rewrite a fingerprint or a hold.
 * A marker in hench's gitignored `locks/` says a record has been written for
 * this project; once it has, a missing record counts as a change rather than
 * as a project that has never run. With the sandbox off the agent runs with
 * the user's permissions and can reach ndx home too; the record then catches
 * a late write only from a process that does not also rewrite the record.
 *
 * Fingerprints are content hashes: the record never holds the content.
 *
 * @module llm-client/protected-config-record
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { resolveLayout, resolveNdxHome } from "./layout.js";
import { acquireFileLock } from "./credential-store.js";
import { projectKey } from "./repo-trust.js";

/** The directory under ndx home that holds every project's record, holds and write lock. */
export const CONFIG_RUNS_DIRNAME = "config-runs";
const RECORD_FILENAME = "record.json";
const LOCK_FILENAME = "write.lock";
const HOLD_PREFIX = "config-run-";
const HOLD_SUFFIX = ".json";
/** In hench's gitignored `locks/`: a record has been written for this project. */
const RECORDED_MARKER = "protected-config.recorded";
const RECORD_SCHEMA = 1;

/** How often a run touches its hold, so a reader can tell it from one a killed run left. */
const HOLD_HEARTBEAT_MS = 15_000;
/** A hold not touched for this long is not a run's, whatever its pid says. */
export const CONFIG_RUN_HOLD_STALE_MS = 120_000;

/**
 * How long a writer or a starting run waits for the write lock before it gives
 * up naming the lock. It is held for milliseconds; a holder that died is
 * passed over at once (its pid is gone).
 */
const LOCK_WAIT_MS = 15_000;

/** The fingerprint a run records for a path its backstop could not put back: never matches. */
export const UNRESTORED_FINGERPRINT = "unrestored";

interface ProtectedConfigRecord {
  schema: number;
  recordedAt: string;
  /** The project the record is for, for a person reading the file. */
  projectDir?: string;
  /** Project-relative path (forward slashes) → fingerprint. */
  files: Record<string, string>;
}

/** A run holding n-dx's config, as its hold file names it. */
export interface ConfigRunHold {
  pid: number;
  startedAt: string;
  /** The hold file, to name in a message: removing it ends a hold no run is behind. */
  path: string;
}

/** Where this project's record and holds live, under ndx home. */
export function configRunsDir(projectDir: string): string {
  return join(resolveNdxHome(), CONFIG_RUNS_DIRNAME, projectKey(projectDir));
}

/** Where the run-end record lives, for a message that names it. */
export function protectedConfigRecordPath(projectDir: string): string {
  return join(configRunsDir(projectDir), RECORD_FILENAME);
}

function recordedMarkerPath(projectDir: string): string {
  return join(resolveLayout(projectDir).henchDir, "locks", RECORDED_MARKER);
}

function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * What is at `abs`, as a string that changes when the path's content or kind
 * does. A link is followed for its content only when it leads to a regular
 * file; a FIFO or device is never read.
 */
export function fingerprintPath(abs: string): string {
  let stat;
  try {
    stat = lstatSync(abs);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR" ? "absent" : "unreadable";
  }
  try {
    if (stat.isSymbolicLink()) {
      let content = "-";
      try {
        if (statSync(abs).isFile()) content = sha256(readFileSync(abs));
      } catch {
        // Dangling or unreadable: the link itself is still fingerprinted.
      }
      return `link:${sha256(readlinkSync(abs))}:${content}`;
    }
    if (stat.isDirectory()) return "directory";
    if (!stat.isFile()) return "special";
    return `file:${sha256(readFileSync(abs))}`;
  } catch {
    return "unreadable";
  }
}

/** `abs` relative to the project with forward slashes, or null when it is outside. */
function projectRelative(projectDir: string, abs: string): string | null {
  const rel = relative(projectDir, abs);
  if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) return null;
  return rel.split(sep).join("/");
}

/**
 * `absent`: no run has recorded yet. `missing`: one has (the project's marker
 * says so), and the record is gone. `corrupt`: there, and not a record.
 */
type RecordRead =
  | { kind: "absent" }
  | { kind: "missing" }
  | { kind: "corrupt" }
  | { kind: "ok"; record: ProtectedConfigRecord };

function readRecord(projectDir: string): RecordRead {
  let raw: string;
  try {
    raw = readFileSync(protectedConfigRecordPath(projectDir), "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") return { kind: "corrupt" };
    return existsSync(recordedMarkerPath(projectDir)) ? { kind: "missing" } : { kind: "absent" };
  }
  try {
    const parsed = JSON.parse(raw) as ProtectedConfigRecord;
    const files = parsed?.files;
    if (parsed?.schema !== RECORD_SCHEMA || !files || typeof files !== "object" || Array.isArray(files)) {
      return { kind: "corrupt" };
    }
    if (!Object.values(files).every((v) => typeof v === "string")) return { kind: "corrupt" };
    return { kind: "ok", record: parsed };
  } catch {
    return { kind: "corrupt" };
  }
}

/** Write the record whole, through a temp file, so a reader never sees half of it. */
function writeRecord(projectDir: string, files: Record<string, string>): void {
  const path = protectedConfigRecordPath(projectDir);
  mkdirSync(configRunsDir(projectDir), { recursive: true, mode: 0o700 });
  const record: ProtectedConfigRecord = {
    schema: RECORD_SCHEMA,
    recordedAt: new Date().toISOString(),
    projectDir,
    files,
  };
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(record, null, 2) + "\n", "utf-8");
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  // From now on a missing record is a change, not a project that never ran.
  const marker = recordedMarkerPath(projectDir);
  if (!existsSync(marker)) {
    mkdirSync(join(marker, ".."), { recursive: true });
    writeFileSync(marker, `${path}\n`, "utf-8");
  }
}

/**
 * Record `paths` (project-relative) as they are now, at the end of a run.
 * A path in `unrestored` is recorded as {@link UNRESTORED_FINGERPRINT}, so the
 * next run is refused until it is reviewed: the backstop left it as the agent
 * wrote it.
 */
export function recordProtectedConfig(
  projectDir: string,
  paths: readonly string[],
  options: { unrestored?: readonly string[] } = {},
): void {
  const unrestored = new Set(options.unrestored ?? []);
  const files: Record<string, string> = {};
  for (const rel of paths) {
    files[rel] = unrestored.has(rel) ? UNRESTORED_FINGERPRINT : fingerprintPath(join(projectDir, rel));
  }
  writeRecord(projectDir, files);
}

/**
 * The recorded paths that differ from the record, project-relative: written
 * since the last run ended by something other than an n-dx command. Empty
 * when no run has recorded one yet. A record that cannot be read, or that is
 * missing once one was written, is itself reported, by its own (absolute)
 * path, since nothing it held can be trusted.
 */
export function protectedConfigChangedSinceRun(projectDir: string): string[] {
  return protectedConfigChanges(projectDir).paths;
}

/** The changed paths, and a token that changes when any of them changes again. */
export interface ProtectedConfigChanges {
  /** As {@link protectedConfigChangedSinceRun} returns them. */
  paths: string[];
  /**
   * A digest of the changed paths and what is at each now. An accept that
   * names the token of the changes it showed takes nothing that changed after.
   * It says nothing about the content beyond whether it moved.
   */
  token: string;
}

/** {@link protectedConfigChangedSinceRun}, with the token an accept can name. */
export function protectedConfigChanges(projectDir: string): ProtectedConfigChanges {
  const read = readRecord(projectDir);
  const changed: Array<[string, string]> = [];
  if (read.kind === "missing" || read.kind === "corrupt") {
    changed.push([protectedConfigRecordPath(projectDir), read.kind]);
  } else if (read.kind === "ok") {
    for (const [rel, fingerprint] of Object.entries(read.record.files)) {
      const now = fingerprintPath(join(projectDir, rel));
      if (now !== fingerprint) changed.push([rel, now]);
    }
  }
  return { paths: changed.map(([path]) => path), token: sha256(JSON.stringify(changed)).slice(0, 32) };
}

/** A write in progress by an n-dx command; see {@link beginOwnConfigWrite}. */
export interface OwnConfigWrite {
  /** Move the record forward for the paths that matched it when the write began. */
  finish(): void;
}

/**
 * Start an n-dx command's write to protected config. `files` are absolute
 * paths; omitted, every recorded path counts. Call `finish` once the writes
 * are done (also after a partial failure: what landed is the command's).
 *
 * Only a path that matched the record when this began is moved forward, so a
 * change someone else made before the command ran stays flagged.
 */
export function beginOwnConfigWrite(projectDir: string, files?: readonly string[]): OwnConfigWrite {
  const read = readRecord(projectDir);
  if (read.kind !== "ok") return { finish: () => {} };
  const recorded = read.record.files;
  const candidates = files
    ? files.map((abs) => projectRelative(projectDir, abs)).filter((rel): rel is string => rel !== null)
    : Object.keys(recorded);
  const clean = candidates.filter(
    (rel) => Object.hasOwn(recorded, rel) && fingerprintPath(join(projectDir, rel)) === recorded[rel],
  );
  return {
    finish() {
      if (clean.length === 0) return;
      // Re-read: another n-dx write may have moved other paths on meanwhile.
      const now = readRecord(projectDir);
      if (now.kind !== "ok") return;
      const next = { ...now.record.files };
      let changed = false;
      for (const rel of clean) {
        if (!Object.hasOwn(next, rel)) continue;
        const fingerprint = fingerprintPath(join(projectDir, rel));
        if (next[rel] !== fingerprint) {
          next[rel] = fingerprint;
          changed = true;
        }
      }
      if (changed) writeRecord(projectDir, next);
    },
  };
}

/** Run `write`, an n-dx command's write to the protected `files`, and record it as such. */
export function noteOwnConfigWrite<T>(projectDir: string, files: readonly string[], write: () => T): T {
  const own = beginOwnConfigWrite(projectDir, files);
  try {
    return write();
  } finally {
    own.finish();
  }
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

// ── The write lock ──────────────────────────────────────────────────────────

/** Locks this process holds, by path, with their release and depth: a nested take is free. */
const heldLocks = new Map<string, { depth: number; release: () => void }>();

function takeWriteLock(projectDir: string): () => void {
  const dir = configRunsDir(projectDir);
  const path = join(dir, LOCK_FILENAME);
  const held = heldLocks.get(path);
  if (held) {
    held.depth += 1;
  } else {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const release = acquireFileLock(path, LOCK_WAIT_MS, "n-dx's config write lock");
    heldLocks.set(path, { depth: 1, release });
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const entry = heldLocks.get(path);
    if (!entry) return;
    entry.depth -= 1;
    if (entry.depth > 0) return;
    heldLocks.delete(path);
    entry.release();
  };
}

/**
 * Run `fn` holding this project's config write lock. n-dx's writers check a
 * run's hold and write under it, and a run writes its hold and snapshots the
 * config under it, so neither lands between the other's check and write. It
 * is the credential store's cross-process lock, at
 * `<ndx home>/config-runs/<project key>/write.lock`, held for milliseconds (a
 * writer that dies holding it is passed over once its process is gone); a
 * nested take in the same process is free. A promise
 * returned by `fn` keeps the lock until it settles.
 */
export function withConfigWriteLock<T>(projectDir: string, fn: () => T): T {
  const release = takeWriteLock(projectDir);
  let result: T;
  try {
    result = fn();
  } catch (err) {
    release();
    throw err;
  }
  if (result instanceof Promise) return result.finally(release) as T;
  release();
  return result;
}

// ── A run's hold ────────────────────────────────────────────────────────────

function holdPath(projectDir: string, pid: number): string {
  return join(configRunsDir(projectDir), `${HOLD_PREFIX}${pid}${HOLD_SUFFIX}`);
}

/**
 * Mark that this process's run holds n-dx's config, until the returned
 * function is called. While a hold is live, `ndx config` waits and the
 * dashboard refuses a save.
 *
 * `whileLocked` runs under the config write lock right after the hold is
 * written: the run snapshots the config there, so an n-dx save that found no
 * hold has landed before the snapshot, and one that comes later finds the
 * hold. If it throws, the hold is released and the error rethrown.
 *
 * The hold is touched every {@link HOLD_HEARTBEAT_MS}; a reader takes one not
 * touched for {@link CONFIG_RUN_HOLD_STALE_MS} as left by a killed run. It
 * also goes when the process exits by a route that skips the caller's
 * `finally` (`process.exit` from a second Ctrl-C, an uncaught error).
 */
export function holdConfigForRun(projectDir: string, whileLocked?: () => void): () => void {
  const path = holdPath(projectDir, process.pid);
  let beat: ReturnType<typeof setInterval> | undefined;
  const remove = (): void => {
    if (beat) clearInterval(beat);
    try {
      rmSync(path, { force: true });
    } catch {
      // Exiting: a hold left here is removed by the next reader once it is stale.
    }
  };
  withConfigWriteLock(projectDir, () => {
    mkdirSync(configRunsDir(projectDir), { recursive: true, mode: 0o700 });
    const hold = { pid: process.pid, startedAt: new Date().toISOString() };
    writeFileSync(path, JSON.stringify(hold) + "\n", "utf-8");
    try {
      whileLocked?.();
    } catch (err) {
      remove();
      throw err;
    }
  });
  beat = setInterval(() => {
    try {
      const now = new Date();
      utimesSync(path, now, now);
    } catch {
      // Removed under us: a reader already treats the run as gone.
    }
  }, HOLD_HEARTBEAT_MS);
  beat.unref();
  process.once("exit", remove);
  return () => {
    process.removeListener("exit", remove);
    remove();
  };
}

/**
 * The run holding this project's config, or null. A hold is a run's only
 * while its process is alive and it was touched within
 * {@link CONFIG_RUN_HOLD_STALE_MS}. Any other hold is ignored and removed: a
 * killed run cannot leave saves waiting or refused for longer than that, even
 * when the OS hands its pid to an unrelated process, or a hold names a pid
 * this user may not signal (EPERM reads as alive).
 */
export function configRunHolder(
  projectDir: string,
  isAlive: (pid: number) => boolean = pidAlive,
  now: number = Date.now(),
): ConfigRunHold | null {
  const dir = configRunsDir(projectDir);
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return null;
  }
  for (const name of entries) {
    if (!name.startsWith(HOLD_PREFIX) || !name.endsWith(HOLD_SUFFIX)) continue;
    const path = join(dir, name);
    let hold: Omit<ConfigRunHold, "path">;
    let touched: number;
    try {
      hold = JSON.parse(readFileSync(path, "utf-8")) as Omit<ConfigRunHold, "path">;
      touched = statSync(path).mtimeMs;
    } catch {
      // Vanished or half-written: not evidence of a live run, and a hold
      // being written now must not be removed under its writer.
      continue;
    }
    if (typeof hold?.pid !== "number") continue;
    if (now - touched < CONFIG_RUN_HOLD_STALE_MS && isAlive(hold.pid)) {
      return { pid: hold.pid, startedAt: String(hold.startedAt), path };
    }
    try {
      rmSync(path, { force: true });
    } catch {
      // Left for the next reader; it is ignored either way.
    }
  }
  return null;
}

/** What a message says about a run's hold: the run, and the file to remove if no run is behind it. */
export function describeConfigRunHold(hold: ConfigRunHold): string {
  return (
    `A run is in progress (pid ${hold.pid}, started ${hold.startedAt}) and holds n-dx's config. ` +
    `If no run is in progress, remove ${hold.path}; it is ignored anyway once it goes ` +
    `${CONFIG_RUN_HOLD_STALE_MS / 60_000} minutes without the run touching it.`
  );
}

// ── n-dx's writers ──────────────────────────────────────────────────────────

/** Thrown by a writer that refuses while a run holds n-dx's config; nothing was written. */
export class ConfigHeldError extends Error {
  /** A stable code a caller can match without the class. */
  readonly code = "NDX_CONFIG_HELD_BY_RUN";
  constructor(readonly hold: ConfigRunHold) {
    super(describeConfigRunHold(hold));
    this.name = "ConfigHeldError";
  }
}

/**
 * Write n-dx's config as n-dx's own save, or refuse while a run holds it. The
 * hold is checked and the write made under the write lock.
 *
 * @param files  Absolute paths the write touches.
 * @throws {ConfigHeldError} while a run holds the config; `write` is not called.
 */
export function writeConfigUnlessHeld<T>(projectDir: string, files: readonly string[], write: () => T): T {
  return withConfigWriteLock(projectDir, () => {
    const hold = configRunHolder(projectDir);
    if (hold) throw new ConfigHeldError(hold);
    return noteOwnConfigWrite(projectDir, files, write);
  });
}

/**
 * Write n-dx's config as n-dx's own save once no run holds it, checking every
 * `pollMs`; `onWait` is told each time the save waits. The hold is checked and
 * the write made under the write lock, so a loop's next task cannot take its
 * snapshot between them. `write` must not wait on the user: the lock keeps a
 * run from starting while it is held.
 *
 * @param files  Absolute paths the write touches; omitted, every recorded path.
 */
export async function writeConfigWhenFree<T>(
  projectDir: string,
  files: readonly string[] | undefined,
  write: () => T | Promise<T>,
  options: { pollMs?: number; onWait?: (hold: ConfigRunHold) => void } = {},
): Promise<T> {
  const pollMs = options.pollMs ?? 1000;
  for (;;) {
    const release = takeWriteLock(projectDir);
    let hold: ConfigRunHold | null;
    try {
      hold = configRunHolder(projectDir);
    } catch (err) {
      release();
      throw err;
    }
    if (!hold) {
      try {
        const own = beginOwnConfigWrite(projectDir, files);
        try {
          return await write();
        } finally {
          own.finish();
        }
      } finally {
        release();
      }
    }
    release();
    options.onWait?.(hold);
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

/** Thrown by {@link acceptProtectedConfig} when what changed is not what the caller showed. */
export class ConfigChangesMovedError extends Error {
  constructor(readonly paths: readonly string[]) {
    super(
      "n-dx's config changed again since the changes were shown, so nothing was accepted. " +
      `Changed now: ${paths.join(", ")}.`,
    );
    this.name = "ConfigChangesMovedError";
  }
}

/**
 * Take n-dx's config, as it is now, as reviewed: record `recordedPaths`
 * afresh and return the paths that had changed (none: nothing is written).
 *
 * - `expectToken`: the {@link ProtectedConfigChanges.token} of the changes the
 *   user was shown. When the changes differ from it now (another path, or a
 *   shown one written again), nothing is accepted.
 * - `refuseWhileHeld`: refuse while a run holds the config; that run records
 *   the files as it leaves them, and what it holds now was not reviewed.
 *
 * Under the write lock, so a run cannot take its hold between the check and
 * the record.
 *
 * @throws {ConfigHeldError} with `refuseWhileHeld`, while a run holds the config.
 * @throws {ConfigChangesMovedError} when the changes are not the expected ones.
 */
export function acceptProtectedConfig(
  projectDir: string,
  recordedPaths: readonly string[],
  options: { expectToken?: string; refuseWhileHeld?: boolean } = {},
): string[] {
  return withConfigWriteLock(projectDir, () => {
    if (options.refuseWhileHeld) {
      const hold = configRunHolder(projectDir);
      if (hold) throw new ConfigHeldError(hold);
    }
    const { paths, token } = protectedConfigChanges(projectDir);
    // Nothing changed now: nothing to accept, whatever was shown.
    if (paths.length === 0) return [];
    if (options.expectToken !== undefined && options.expectToken !== token) throw new ConfigChangesMovedError(paths);
    recordProtectedConfig(projectDir, recordedPaths);
    return paths;
  });
}
