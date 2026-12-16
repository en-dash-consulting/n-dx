/**
 * Handing what lives only in the hub's memory to the hub that replaces it:
 * signed-in browser sessions, the admission queue (held loops included) with
 * its dropped entries, and the epic-by-epic runs its project servers had
 * paused.
 *
 * All of it is in memory (`shared/auth.ts`, `admission.ts`, the servers'
 * route state), so any restart signs every open dashboard tab out and forgets
 * every queued run. That is the point for `ndx hub stop`. Two restarts are
 * meant to lose nothing — `ndx start` replacing an older hub, and
 * `ndx hub stop --for-update`, the desktop app's quiet-moment update — so for
 * them, and only then:
 *
 * 1. Just before stopping it, the command asks the old hub (token only:
 *    `POST /api/hub/handover`) to write its state to a one-shot file in the
 *    ndx home ({@link writeHubHandover}). For an update the hub first makes
 *    its own last quiet check and then admits nothing more (`Hub.handOver`).
 * 2. The new hub, on the same home and port, takes the file at startup
 *    ({@link takeHubHandover}): it deletes it first, then accepts it only
 *    when it is recent, written for this home, this port and this per-user
 *    token, and (where the platform reports it) owned by this user and not
 *    readable by anyone else. Recent is {@link SESSION_HANDOVER_MAX_AGE_MS},
 *    or {@link UPDATE_HANDOVER_MAX_AGE_MS} for an update, whose install runs
 *    between the two hubs.
 *
 * Sessions travel as each one's SHA-256 digest and expiries — never the
 * credential, a landing nonce, a WebSocket ticket or the per-user token. The
 * token is represented only by a digest of it, to tell a file written under
 * another token apart. A browser still presents its own credential in a
 * header, compared in constant time against the digest; sessionStorage keeps
 * it per origin, and the port check keeps the hand-over to that one origin.
 *
 * Queue entries travel whole, operator notes (`contextNotes`) included: they
 * are the operator's own work, kept for their next hub, which is why the file
 * is owner-only and deleted on read. Each is judged again by its project
 * server when its turn comes, as any queued run is.
 *
 * @module web/hub/session-handover
 */

import { createHash } from "node:crypto";
import { readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { writeOwnerOnlyFile } from "@n-dx/llm-client";
import { isRecord, RUN_MODES } from "../shared/index.js";
import type { HandedOverSession, RunMode, RunOptions } from "../shared/index.js";
import type { DroppedEntry, QueueEntry } from "./admission.js";

/** File name of the hand-over, in the ndx home. `ndx hub stop` removes it (core's web.js names it too). */
export const SESSION_HANDOVER_FILE = "hub-sessions.handover.json";

/**
 * How old a hand-over may be when the new hub reads it. The replacement stops
 * the old hub (a grace of ten seconds), waits for the port, and starts the
 * new one; two minutes covers a slow machine without leaving a file that a
 * much later start could pick up.
 */
export const SESSION_HANDOVER_MAX_AGE_MS = 2 * 60_000;

/**
 * The same for a hand-over written for an update (`ndx hub stop --for-update`):
 * installing the new version runs between the two hubs and can take longer
 * than two minutes.
 */
export const UPDATE_HANDOVER_MAX_AGE_MS = 30 * 60_000;

/** What a hub of 0.9 wrote: sessions only. Still read, so `ndx start` replacing one keeps its tabs. */
const SCHEMA_V1 = "ndx/hub-session-handover/v1";
const SCHEMA = "ndx/hub-handover/v2";

/** An epic-by-epic run a project server had paused, as its server hands it out and takes it back. */
export interface HandedOverEpicRun {
  projectId: string;
  /** The workspace key the run belongs to, or null for the anchor. */
  workspace: string | null;
  /** The server's own record of the run; judged by the server that takes it back. */
  state: Record<string, unknown>;
}

/** Everything one hub hands the next. */
export interface HubHandover {
  sessions: readonly HandedOverSession[];
  /** Queued entries in their order, and the dropped ones, oldest first. */
  queue: { entries: QueueEntry[]; dropped: DroppedEntry[] };
  epicRuns: HandedOverEpicRun[];
  /** Written by `ndx hub stop --for-update`: valid for {@link UPDATE_HANDOVER_MAX_AGE_MS}. */
  forUpdate: boolean;
}

/** Hex SHA-256: how sessions are matched after a hand-over. */
export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Which token a hand-over was written under, without the token. */
function tokenId(token: string): string {
  return sha256Hex(`ndx-hub-session-handover\0${token}`);
}

/** One spelling of the home directory: symlinks resolved, case folded where the filesystem folds it. */
function canonicalHome(dir: string): string {
  let real = resolve(dir);
  try {
    real = realpathSync.native(real);
  } catch {
    // Gone: compared as given.
  }
  return process.platform === "win32" || process.platform === "darwin" ? real.toLowerCase() : real;
}

export interface HandoverTarget {
  /** The ndx home the hub runs in. */
  home: string;
  /** The port the hub listens on — the browser's origin. */
  port: number;
  /** The per-user token the hub requires. */
  token: string;
  now?: () => number;
}

/** Write the hand-over for the hub that takes this one's place. */
export function writeHubHandover(target: HandoverTarget, handover: Partial<HubHandover> & Pick<HubHandover, "sessions">): void {
  const now = target.now ?? Date.now;
  const body = {
    schema: SCHEMA,
    home: canonicalHome(target.home),
    port: target.port,
    tokenId: tokenId(target.token),
    writtenAt: now(),
    forUpdate: handover.forUpdate === true,
    sessions: handover.sessions,
    queue: handover.queue ?? { entries: [], dropped: [] },
    epicRuns: handover.epicRuns ?? [],
  };
  writeOwnerOnlyFile(join(target.home, SESSION_HANDOVER_FILE), `${JSON.stringify(body)}\n`);
}

/** Remove the hand-over in `home`, as a hub whose update was abandoned does; nothing to remove is fine. */
export function discardHubHandover(home: string): void {
  rmSync(join(home, SESSION_HANDOVER_FILE), { force: true });
}

export type HandoverTake =
  | ({ taken: true; sessions: unknown[] } & Omit<HubHandover, "sessions">)
  | { taken: false; reason: string | null };

/** One queued entry read back; null for anything that is not one. */
export function readQueueEntry(raw: unknown): QueueEntry | null {
  if (!isRecord(raw)) return null;
  const { projectId, workspace, taskId, options, mode, iterations, saveRun, queueOnly, resume, enqueuedAt } = raw;
  if (typeof projectId !== "string" || !projectId || typeof taskId !== "string" || !taskId) return null;
  if (workspace !== null && typeof workspace !== "string") return null;
  if (typeof enqueuedAt !== "string") return null;
  return {
    projectId,
    workspace,
    taskId,
    ...(isRecord(options) ? { options: options as RunOptions } : {}),
    ...(typeof mode === "string" && RUN_MODES.has(mode) ? { mode: mode as RunMode } : {}),
    ...(typeof iterations === "number" && Number.isInteger(iterations) ? { iterations } : {}),
    ...(isRecord(saveRun) ? { saveRun } : {}),
    ...(queueOnly === true ? { queueOnly: true as const } : {}),
    ...(resume === true ? { resume: true as const } : {}),
    enqueuedAt,
  };
}

function readDroppedEntry(raw: unknown): DroppedEntry | null {
  const entry = readQueueEntry(raw);
  if (!entry || !isRecord(raw)) return null;
  const { droppedAt, status, error } = raw;
  if (typeof droppedAt !== "string" || typeof error !== "string") return null;
  if (status !== null && typeof status !== "number") return null;
  return { ...entry, droppedAt, status, error };
}

function readEpicRun(raw: unknown): HandedOverEpicRun | null {
  if (!isRecord(raw) || typeof raw.projectId !== "string" || !raw.projectId || !isRecord(raw.state)) return null;
  if (raw.workspace !== null && typeof raw.workspace !== "string") return null;
  return { projectId: raw.projectId, workspace: raw.workspace, state: raw.state };
}

function readList<T>(raw: unknown, read: (item: unknown) => T | null): T[] {
  return Array.isArray(raw) ? raw.map(read).filter((item): item is T => item !== null) : [];
}

/**
 * Take the hand-over in `target.home`, if there is one. The file is deleted
 * before anything in it is believed, whatever it holds, so it is used at most
 * once. `reason` says why one that was there was refused; null when there was
 * none.
 */
export function takeHubHandover(target: HandoverTarget): HandoverTake {
  const now = (target.now ?? Date.now)();
  const path = join(target.home, SESSION_HANDOVER_FILE);
  let text: string;
  let owner: { uid: number; mode: number } | null = null;
  try {
    const stat = statSync(path);
    owner = { uid: stat.uid, mode: stat.mode };
    text = readFileSync(path, "utf-8");
  } catch {
    return { taken: false, reason: null };
  } finally {
    rmSync(path, { force: true });
  }
  // POSIX reports an owner and modes; Windows reports neither meaningfully,
  // and there the per-user profile directory is the boundary, as for the token.
  if (process.platform !== "win32" && owner) {
    const uid = process.getuid?.();
    if (uid !== undefined && owner.uid !== uid) return { taken: false, reason: "it is owned by another user" };
    if ((owner.mode & 0o077) !== 0) return { taken: false, reason: "it is readable by other users" };
  }
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) return { taken: false, reason: "it is not a hand-over" };
    body = parsed;
  } catch {
    return { taken: false, reason: "it is not valid JSON" };
  }
  if (body.schema !== SCHEMA && body.schema !== SCHEMA_V1) return { taken: false, reason: "it is not a hand-over this hub reads" };
  const forUpdate = body.schema === SCHEMA && body.forUpdate === true;
  const maxAge = forUpdate ? UPDATE_HANDOVER_MAX_AGE_MS : SESSION_HANDOVER_MAX_AGE_MS;
  if (typeof body.writtenAt !== "number" || now - body.writtenAt > maxAge || body.writtenAt - now > 5_000) {
    return { taken: false, reason: "it is too old" };
  }
  if (body.home !== canonicalHome(target.home)) return { taken: false, reason: "it was written for another ndx home" };
  if (body.port !== target.port) return { taken: false, reason: "it was written for another port" };
  if (body.tokenId !== tokenId(target.token)) return { taken: false, reason: "it was written under another token" };
  if (!Array.isArray(body.sessions)) return { taken: false, reason: "it holds no sessions" };
  const queue = isRecord(body.queue) ? body.queue : {};
  return {
    taken: true,
    sessions: body.sessions,
    queue: { entries: readList(queue.entries, readQueueEntry), dropped: readList(queue.dropped, readDroppedEntry) },
    epicRuns: readList(body.epicRuns, readEpicRun),
    forUpdate,
  };
}
