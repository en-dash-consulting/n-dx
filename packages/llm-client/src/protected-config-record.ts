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
 * The record sits in hench's gitignored `locks/` directory, which the run's
 * OS sandbox keeps read-only to the agent, as it keeps the local config.
 * Fingerprints are content hashes: the record never holds the content.
 *
 * @module llm-client/protected-config-record
 */

import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { resolveLayout } from "./layout.js";

/** Hench's runtime directory for locks, gitignored by `hench init`. */
const LOCKS_DIRNAME = "locks";
const RECORD_FILENAME = "protected-config.json";
const RECORD_SCHEMA = 1;

/** The fingerprint a run records for a path its backstop could not put back: never matches. */
export const UNRESTORED_FINGERPRINT = "unrestored";

interface ProtectedConfigRecord {
  schema: number;
  recordedAt: string;
  /** Project-relative path (forward slashes) → fingerprint. */
  files: Record<string, string>;
}

function locksDir(projectDir: string): string {
  return join(resolveLayout(projectDir).henchDir, LOCKS_DIRNAME);
}

/** Where the run-end record lives, for a message that names it. */
export function protectedConfigRecordPath(projectDir: string): string {
  return join(locksDir(projectDir), RECORD_FILENAME);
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

type RecordRead = { kind: "absent" } | { kind: "corrupt" } | { kind: "ok"; record: ProtectedConfigRecord };

function readRecord(projectDir: string): RecordRead {
  let raw: string;
  try {
    raw = readFileSync(protectedConfigRecordPath(projectDir), "utf-8");
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? { kind: "absent" } : { kind: "corrupt" };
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
  mkdirSync(locksDir(projectDir), { recursive: true });
  const record: ProtectedConfigRecord = { schema: RECORD_SCHEMA, recordedAt: new Date().toISOString(), files };
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(record, null, 2) + "\n", "utf-8");
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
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
 * when no run has recorded one yet. A record that cannot be read is itself
 * reported, by its own path, since nothing it held can be trusted.
 */
export function protectedConfigChangedSinceRun(projectDir: string): string[] {
  const read = readRecord(projectDir);
  if (read.kind === "absent") return [];
  if (read.kind === "corrupt") {
    return [projectRelative(projectDir, protectedConfigRecordPath(projectDir)) ?? protectedConfigRecordPath(projectDir)];
  }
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
