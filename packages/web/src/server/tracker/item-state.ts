/**
 * Linked work items' current tracker state, read with the profile's
 * `readTool` and its `readStatusProperty` taken from the reply.
 *
 * - Each sync tick reads a bounded number of linked items, oldest read first
 *   ({@link refreshTrackerItemStates}), and keeps each state with the time it
 *   was read in `<henchDir>/sidecar/tracker-item-states.json`, beside the
 *   activity log, machine local and ignored by git. Open changes rows show
 *   that cache (change-chips.ts) and never read the tracker themselves.
 * - The change detail reads its item live when it opens
 *   ({@link readTrackerItemState}), kept for {@link ITEM_STATE_TTL_MS} so
 *   reopening the panel reads nothing; a read it makes is kept in the cache
 *   too.
 *
 * A read that fails says why and keeps the state read before it; an
 * unreachable connection ends a tick's reads and records nothing.
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { ConnectionUnavailableError } from "../connections/connection-service.js";
import { errorMessage } from "../response-utils.js";
import { dataAt, resultData } from "../sidecar/external-call.js";
import { ensureSidecarDir } from "../sidecar/sidecar-dir.js";
import { worktreeSidecarDir } from "../sidecar/session-registry.js";
import { isRecord } from "../../shared/index.js";
import { trackerItemIdOfRef, type TrackerMapping } from "./server-profiles.js";
import type { TrackerSyncService } from "./sync-engine.js";

/** How long a live read is answered without reading again. */
export const ITEM_STATE_TTL_MS = 60_000;
/** The most live reads kept in memory; the oldest give way. */
export const MAX_KEPT_ITEM_STATES = 200;
/** The most work items the cache keeps; the longest untried give way. */
export const MAX_CACHED_ITEM_STATES = 1000;

export type TrackerItemState =
  | { ref: string; state: string; readAt: string }
  | { ref: string; state: null; problem: string };

/**
 * A work item's state as the cache keeps it: the last state read and when,
 * and the last read that failed (its problem and time), each absent until
 * there is one.
 */
export interface CachedItemState {
  state?: string;
  readAt?: string;
  problem?: string;
  triedAt?: string;
}

const kept = new Map<string, { until: number; read: TrackerItemState }>();

export interface ItemStateOptions {
  projectDir: string;
  service: Pick<TrackerSyncService, "callTool">;
  connection: string;
  mapping: TrackerMapping;
  /** The clock (tests). */
  now?: () => Date;
}

/** Where `projectDir`'s cached item states live. */
export function trackerItemStatesPath(projectDir: string): string {
  return join(worktreeSidecarDir(projectDir), "tracker-item-states.json");
}

const CACHED_FIELDS = ["state", "readAt", "problem", "triedAt"] as const;

/**
 * The cached states of `connection`'s work items, by ref. A file that does
 * not parse, or one kept for another connection, reads as empty: its items
 * are read again.
 */
export function readTrackerItemStates(projectDir: string, connection: string): Record<string, CachedItemState> {
  const path = trackerItemStatesPath(projectDir);
  if (!existsSync(path)) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf-8"));
  } catch {
    return {};
  }
  if (!isRecord(raw) || raw.connection !== connection || !isRecord(raw.items)) return {};
  const items: Record<string, CachedItemState> = {};
  for (const [ref, value] of Object.entries(raw.items)) {
    if (!isRecord(value)) continue;
    const item: CachedItemState = {};
    for (const field of CACHED_FIELDS) if (typeof value[field] === "string") item[field] = value[field] as string;
    items[ref] = item;
  }
  return items;
}

/** When `item` was last tried, read or not; empty when never. ISO times compare as strings. */
const lastTried = (item: CachedItemState | undefined): string => item?.triedAt ?? item?.readAt ?? "";

/**
 * Merge `updates` into the cache and save it whole, written beside and
 * renamed over. Read and written with no await between, so a tick and a live
 * read in this process never lose each other's writes.
 */
function recordItemStates(projectDir: string, connection: string, updates: Record<string, CachedItemState>): void {
  const items = { ...readTrackerItemStates(projectDir, connection), ...updates };
  const refs = Object.keys(items).sort((a, b) => lastTried(items[b]).localeCompare(lastTried(items[a])));
  const keep = Object.fromEntries(refs.slice(0, MAX_CACHED_ITEM_STATES).map((ref) => [ref, items[ref]]));
  const dir = worktreeSidecarDir(projectDir);
  ensureSidecarDir(dir);
  const path = trackerItemStatesPath(projectDir);
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify({ version: 1, connection, items: keep }, null, 2) + "\n", "utf-8");
  renameSync(temp, path);
}

type Read = TrackerItemState & { unreachable?: true };

/** One read of `ref`'s state at `at`; `unreachable` when the connection could not be used at all. */
async function readOnce(options: ItemStateOptions, ref: string, at: Date): Promise<Read> {
  const { service, connection, mapping } = options;
  const itemId = trackerItemIdOfRef(mapping, ref);
  const property = mapping.readStatusProperty;
  if (!property) return { ref, state: null, problem: `the profile names no readStatusProperty for ${mapping.readTool}'s reply` };
  let reply;
  try {
    reply = await service.callTool(connection, mapping.readTool, { [mapping.itemIdProperty]: itemId });
  } catch (err) {
    if (err instanceof ConnectionUnavailableError) return { ref, state: null, problem: errorMessage(err), unreachable: true };
    if (err instanceof McpError) return { ref, state: null, problem: errorMessage(err) };
    throw err;
  }
  if (reply.isError) return { ref, state: null, problem: `${mapping.readTool} could not read ${itemId}` };
  const state = dataAt(resultData(reply), property);
  if (typeof state !== "string" || state === "") return { ref, state: null, problem: `${mapping.readTool}'s reply has no ${property}` };
  return { ref, state, readAt: at.toISOString() };
}

/** The current state of the work item `ref` names, read through the profile's read tool or kept from a read moments ago. */
export async function readTrackerItemState(options: ItemStateOptions, ref: string): Promise<TrackerItemState> {
  const { projectDir, connection, mapping } = options;
  const now = (options.now ?? (() => new Date()))();
  const key = `${projectDir}\0${connection}\0${trackerItemIdOfRef(mapping, ref)}`;
  const hit = kept.get(key);
  if (hit && hit.until > now.getTime()) return { ...hit.read, ref };
  kept.delete(key);

  const { unreachable: _unreachable, ...read } = await readOnce(options, ref, now);
  if (read.state === null) return read;
  kept.set(key, { until: now.getTime() + ITEM_STATE_TTL_MS, read });
  if (kept.size > MAX_KEPT_ITEM_STATES) kept.delete(kept.keys().next().value as string);
  // Rows show it from their next load.
  recordItemStates(projectDir, connection, { [ref]: { state: read.state, readAt: read.readAt } });
  return read;
}

/**
 * Read the state of at most `limit` of `refs`, the ones tried longest ago
 * first (never-read ones before all), and keep each with the time it was
 * read. A failed read keeps the state read before it and records why; an
 * unreachable connection stops the reads and records nothing. Answers how
 * many reads were made.
 */
export async function refreshTrackerItemStates(options: ItemStateOptions, refs: readonly string[], limit: number): Promise<number> {
  const { projectDir, connection, mapping } = options;
  if (limit <= 0 || !mapping.readStatusProperty) return 0;
  const now = options.now ?? (() => new Date());
  const cached = readTrackerItemStates(projectDir, connection);
  const due = [...new Set(refs)]
    .sort((a, b) => lastTried(cached[a]).localeCompare(lastTried(cached[b])))
    .slice(0, limit);
  const updates: Record<string, CachedItemState> = {};
  let reads = 0;
  for (const ref of due) {
    const at = now();
    // Any other failure is this item's alone: recorded like a refused read,
    // so the item goes to the back and never stops every later tick's reads.
    const read = await readOnce(options, ref, at).catch((err: unknown): Read => ({ ref, state: null, problem: errorMessage(err) }));
    reads += 1;
    if (read.unreachable) break;
    const before = cached[ref] ?? {};
    updates[ref] = read.state !== null
      ? { state: read.state, readAt: read.readAt }
      : { ...(before.state !== undefined && { state: before.state, readAt: before.readAt }), problem: read.problem, triedAt: at.toISOString() };
  }
  if (Object.keys(updates).length > 0) recordItemStates(projectDir, connection, updates);
  return reads;
}
