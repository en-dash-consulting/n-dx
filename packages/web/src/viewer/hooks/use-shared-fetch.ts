/**
 * One cached fetch per data source, shared by every view that reads it.
 *
 * The statistics views — the Rex dashboard, Work's Statistics, the Tune tiles
 * — each used to issue their own request for the same endpoint, and again on
 * every navigation. A {@link SharedSource} names one endpoint; every
 * component that reads it through {@link useSharedFetch} shares:
 *
 * - **one request** — concurrent readers share the in-flight promise
 *   (`RequestDedup` from the messaging layer);
 * - **one answer** — kept after the last reader unmounts, so returning to a
 *   page shows it at once and asks the server nothing;
 * - **one poll** — a source's `pollMs` registers a single poller while any
 *   component reads it, not one per component.
 *
 * The cached answer is dropped when one of the source's `invalidateOn` frames
 * arrives on the live-update socket (`rex:prd-changed`, `hench:run-changed`,
 * …), when the socket reconnects (frames sent while it was down are lost), or
 * on an explicit refresh ({@link refreshSharedData}, or a reader's `refresh`).
 * An answer is only trusted across navigation while that socket is open: with
 * no socket to tell us something changed, a reader that mounts fetches again,
 * as every view did before.
 *
 * {@link createDataCache} is the framework-free store, exported for tests;
 * the hook reads the page-wide instance.
 */

import { useCallback, useEffect, useState } from "preact/hooks";
import { getWorkspaceKey } from "../base-path.js";
import { openReconnectingSocket } from "../live-feed-socket.js";
import { createRequestDedup, createWSPipeline, registerPoller, type RequestDedup } from "./use-gateway.js";

// ── Types ────────────────────────────────────────────────────────────────────

/** One endpoint's data, named once and shared by every reader. */
export interface SharedSource<T> {
  /** Cache key; two readers with the same key share one request and one answer. */
  key: string;
  /** Read the data. Throw to report a failure; the message reaches readers as `error`. */
  fetch: () => Promise<T>;
  /** Live-update frame types that make the cached answer stale. */
  invalidateOn?: readonly string[];
  /** Poll interval while any component reads the source; absent means no poll. */
  pollMs?: number;
}

/** What a reader sees. */
export interface SharedSnapshot<T> {
  /** The last good answer, kept through a later failure. */
  data: T | undefined;
  /** The last failure, cleared by the next good answer. */
  error: Error | undefined;
  /** True until the first answer or failure arrives. */
  loading: boolean;
}

/** The live-update connection a cache listens on. */
export interface CacheConnectionHandlers {
  /** A coalesced burst of frames arrived, carrying these types. */
  onTypes: (types: ReadonlySet<string>) => void;
  /** The socket opened; `isReconnect` after a drop. */
  onOpen: (isReconnect: boolean) => void;
  /** The socket dropped. */
  onClose: () => void;
}

export interface DataCacheOptions {
  /** Open the live-update connection; returns what closes it. Defaults to the viewer's socket. */
  connect?: (handlers: CacheConnectionHandlers) => () => void;
  /** Register a poll; returns what stops it. Defaults to the polling manager. */
  registerPoll?: (key: string, fn: () => void, intervalMs: number) => () => void;
}

export interface DataCache {
  /** Read `source`; `listener` hears every change. Returns the unsubscribe. */
  subscribe<T>(source: SharedSource<T>, listener: (snapshot: SharedSnapshot<T>) => void): () => void;
  /** The current snapshot for `key`, without subscribing or fetching. */
  snapshot<T>(key: string): SharedSnapshot<T>;
  /**
   * The data for `source`: the cached answer while it is fresh, else one
   * (shared) request. `force` always asks the server. Readers hear the answer.
   */
  load<T>(source: SharedSource<T>, options?: { force?: boolean }): Promise<T>;
  /** Mark `key` stale; refetched now if read, else on its next read. */
  invalidate(key: string): void;
  /** Mark every source stale whose `invalidateOn` names one of `types`. */
  invalidateTypes(types: Iterable<string>): void;
  /** Mark every source stale (an explicit refresh). */
  invalidateAll(): void;
  /** Close the connection and forget everything (tests). */
  reset(): void;
}

// ── Store ────────────────────────────────────────────────────────────────────

interface Entry {
  source: SharedSource<unknown>;
  snap: SharedSnapshot<unknown>;
  /** True while the answer is known to match the server. */
  fresh: boolean;
  /** Bumped by every invalidation, so a request that started before one cannot mark the entry fresh. */
  version: number;
  /** The version the last settled request started at. */
  fetchedVersion: number;
  dedup: RequestDedup<unknown>;
  listeners: Set<(snapshot: SharedSnapshot<unknown>) => void>;
  stopPoll: (() => void) | null;
}

const EMPTY: SharedSnapshot<never> = Object.freeze({ data: undefined, error: undefined, loading: true });

function defaultConnect(handlers: CacheConnectionHandlers): () => void {
  const pipeline = createWSPipeline({
    workspace: getWorkspaceKey(),
    onFlush: (batch) => handlers.onTypes(batch.types),
  });
  const stopSocket = openReconnectingSocket({
    onFrame: (frame) => pipeline.push(frame),
    onOpen: handlers.onOpen,
    onClose: handlers.onClose,
  });
  return () => {
    pipeline.dispose();
    stopSocket();
  };
}

/** A data cache; the viewer uses one page-wide instance ({@link sharedDataCache}). */
export function createDataCache(options: DataCacheOptions = {}): DataCache {
  const connect = options.connect ?? defaultConnect;
  // Looked up when a poll is registered, not when the cache is built: the
  // page-wide cache is built as this module loads.
  const registerPoll = options.registerPoll
    ?? ((key: string, fn: () => void, intervalMs: number) => registerPoller(key, fn, intervalMs));
  const entries = new Map<string, Entry>();
  let disconnect: (() => void) | null = null;
  /** Whether invalidation frames can reach us; without them nothing cached is trusted. */
  let socketOpen = false;

  function ensureConnected(): void {
    if (disconnect) return;
    // Opened on the first read and kept for the page's life: an answer cached
    // while no view reads it stays trustworthy only while frames still arrive.
    disconnect = connect({
      onTypes: (types) => invalidateTypes(types),
      // Every open reconciles, the first included: an answer fetched while
      // the socket was still connecting may predate a change whose frame
      // never reached us.
      onOpen: () => {
        socketOpen = true;
        invalidateAll();
      },
      onClose: () => { socketOpen = false; },
    });
  }

  function notify(entry: Entry): void {
    for (const listener of entry.listeners) listener(entry.snap);
  }

  function entryFor(source: SharedSource<unknown>): Entry {
    let entry = entries.get(source.key);
    if (entry) {
      entry.source = source;
      return entry;
    }
    const created: Entry = {
      source,
      snap: EMPTY,
      fresh: false,
      version: 0,
      fetchedVersion: -1,
      listeners: new Set(),
      stopPoll: null,
      dedup: createRequestDedup(async () => {
        const version = created.version;
        try {
          const data = await created.source.fetch();
          created.snap = { data, error: undefined, loading: false };
          created.fresh = version === created.version;
          notify(created);
          return data;
        } catch (err) {
          created.snap = {
            data: created.snap.data,
            error: err instanceof Error ? err : new Error(String(err)),
            loading: false,
          };
          created.fresh = false;
          notify(created);
          throw err;
        } finally {
          created.fetchedVersion = version;
        }
      }),
    };
    entries.set(source.key, created);
    return created;
  }

  function refetch(entry: Entry): Promise<unknown> {
    return entry.dedup.execute().catch(() => entry.snap.data).then((value) => {
      // Invalidated while the request was out: its answer may predate the change.
      const missed = entry.version !== entry.fetchedVersion;
      if (missed && entry.listeners.size > 0 && !entry.dedup.isInFlight()) return refetch(entry);
      return value;
    });
  }

  function markStale(entry: Entry): void {
    entry.fresh = false;
    entry.version++;
    if (entry.listeners.size > 0) void refetch(entry);
  }

  function invalidate(key: string): void {
    const entry = entries.get(key);
    if (entry) markStale(entry);
  }

  function invalidateTypes(types: Iterable<string>): void {
    const set = new Set(types);
    for (const entry of entries.values()) {
      if (entry.source.invalidateOn?.some((t) => set.has(t))) markStale(entry);
    }
  }

  function invalidateAll(): void {
    for (const entry of entries.values()) markStale(entry);
  }

  function subscribe<T>(source: SharedSource<T>, listener: (snapshot: SharedSnapshot<T>) => void): () => void {
    ensureConnected();
    const entry = entryFor(source as SharedSource<unknown>);
    const l = listener as (snapshot: SharedSnapshot<unknown>) => void;
    entry.listeners.add(l);
    // Whatever is cached shows at once, even while a refetch runs.
    if (entry.snap !== EMPTY) l(entry.snap);
    if (!(entry.fresh && socketOpen) && !entry.dedup.isInFlight()) void refetch(entry);
    if (source.pollMs && !entry.stopPoll) {
      entry.stopPoll = registerPoll(`shared-fetch:${source.key}`, () => { void refetch(entry); }, source.pollMs);
    }
    return () => {
      entry.listeners.delete(l);
      if (entry.listeners.size === 0 && entry.stopPoll) {
        entry.stopPoll();
        entry.stopPoll = null;
      }
    };
  }

  async function load<T>(source: SharedSource<T>, opts: { force?: boolean } = {}): Promise<T> {
    ensureConnected();
    const entry = entryFor(source as SharedSource<unknown>);
    if (!opts.force && entry.fresh && socketOpen && entry.snap.data !== undefined) return entry.snap.data as T;
    if (opts.force && !entry.dedup.isInFlight()) entry.version++;
    return (await entry.dedup.execute()) as T;
  }

  function snapshot<T>(key: string): SharedSnapshot<T> {
    return (entries.get(key)?.snap ?? EMPTY) as SharedSnapshot<T>;
  }

  function reset(): void {
    for (const entry of entries.values()) entry.stopPoll?.();
    entries.clear();
    disconnect?.();
    disconnect = null;
    socketOpen = false;
  }

  return { subscribe, snapshot, load, invalidate, invalidateTypes, invalidateAll, reset };
}

// ── Page-wide instance and hook ──────────────────────────────────────────────

/** The cache every viewer component shares. */
export const sharedDataCache: DataCache = createDataCache();

/** Drop every cached answer; readers on screen refetch at once. */
export function refreshSharedData(): void {
  sharedDataCache.invalidateAll();
}

/**
 * Read `source` through the shared cache. `source` should be a module-level
 * constant: its `key` identifies the data. `enabled: false` reads nothing.
 */
export function useSharedFetch<T>(
  source: SharedSource<T>,
  enabled = true,
  cache: DataCache = sharedDataCache,
): SharedSnapshot<T> & { refresh: () => Promise<void> } {
  const [snap, setSnap] = useState<SharedSnapshot<T>>(() => (enabled ? cache.snapshot<T>(source.key) : EMPTY));

  useEffect(() => {
    if (!enabled) return;
    return cache.subscribe(source, setSnap);
    // The key names the data; a new object for the same key is the same source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.key, enabled, cache]);

  const refresh = useCallback(async () => {
    try {
      await cache.load(source, { force: true });
    } catch {
      // Readers hear the failure through their snapshot.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.key, cache]);

  return { ...snap, refresh };
}
