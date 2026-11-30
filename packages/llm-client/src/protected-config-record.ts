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
 * While a run holds the config it keeps a hold file too, one per process;
 * n-dx's writers read it to wait for the run (`ndx config`) or to refuse a
 * save until it ends (the dashboard) rather than write where the backstop
 * would revert it.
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
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { resolveLayout, resolveNdxHome } from "./layout.js";
import { projectKey } from "./repo-trust.js";

/** The directory under ndx home that holds every project's record and holds. */
export const CONFIG_RUNS_DIRNAME = "config-runs";
const RECORD_FILENAME = "record.json";
const HOLD_PREFIX = "config-run-";
const HOLD_SUFFIX = ".json";
/** In hench's gitignored `locks/`: a record has been written for this project. */
const RECORDED_MARKER = "protected-config.recorded";
const RECORD_SCHEMA = 1;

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
    writeFileSync(marker, `${path}
`, "utf-8");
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
  const read = readRecord(projectDir);
  if (read.kind === "absent") return [];
  if (read.kind === "missing" || read.kind === "corrupt") return [protectedConfigRecordPath(projectDir)];
  return Object.entries(read.record.files)
    .filter(([rel, fingerprint]) => fingerprintPath(join(projectDir, rel)) !== fingerprint)
    .map(([rel]) => rel);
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

function holdPath(projectDir: string, pid: number): string {
  return join(configRunsDir(projectDir), `${HOLD_PREFIX}${pid}${HOLD_SUFFIX}`);
}

/**
 * Mark that this process's run holds n-dx's config, until the returned
 * function is called. While a hold is live, `ndx config` waits and the
 * dashboard refuses a save.
 *
 * The hold also goes when the process exits by a route that skips the
 * caller's `finally` (`process.exit` from a second Ctrl-C, an uncaught
 * error). Only a hard kill leaves it behind; the next reader removes it once
 * its process is gone, so it is not there to match a later process given the
 * same pid.
 */
export function holdConfigForRun(projectDir: string): () => void {
  const path = holdPath(projectDir, process.pid);
  mkdirSync(configRunsDir(projectDir), { recursive: true, mode: 0o700 });
  const hold: ConfigRunHold = { pid: process.pid, startedAt: new Date().toISOString() };
  writeFileSync(path, JSON.stringify(hold) + "\n", "utf-8");
  const remove = (): void => {
    try {
      rmSync(path, { force: true });
    } catch {
      // Exiting: a hold left here is removed by the next reader once this process is gone.
    }
  };
  process.once("exit", remove);
  return () => {
    process.removeListener("exit", remove);
    rmSync(path, { force: true });
  };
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

/**
 * The run holding this project's config, or null. A hold whose process has
 * exited is ignored and removed: a killed run cannot leave saves waiting or
 * refused forever, and its file is not left for a later process that the OS
 * gives the same pid (Windows reuses pids quickly) to make look live.
 */
export function configRunHolder(
  projectDir: string,
  isAlive: (pid: number) => boolean = pidAlive,
): ConfigRunHold | null {
  let entries: string[];
  try {
    entries = readdirSync(configRunsDir(projectDir));
  } catch {
    return null;
  }
  for (const name of entries) {
    if (!name.startsWith(HOLD_PREFIX) || !name.endsWith(HOLD_SUFFIX)) continue;
    const path = join(configRunsDir(projectDir), name);
    let hold: ConfigRunHold;
    try {
      hold = JSON.parse(readFileSync(path, "utf-8")) as ConfigRunHold;
    } catch {
      // Vanished or half-written: not evidence of a live run, and a hold
      // being written now must not be removed under its writer.
      continue;
    }
    if (typeof hold?.pid !== "number") continue;
    if (isAlive(hold.pid)) return hold;
    try {
      rmSync(path, { force: true });
    } catch {
      // Left for the next reader; it is ignored either way.
    }
  }
  return null;
}
