// @vitest-environment jsdom
/**
 * Statistics views share one cached fetch per data source
 * (hooks/use-shared-fetch.ts): two readers make one request, navigating back
 * reuses an unchanged answer, and live-update frames, a reconnect or an
 * explicit refresh drop it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import {
  createDataCache,
  sharedDataCache,
  refreshSharedData,
  type CacheConnectionHandlers,
  type SharedSource,
} from "../../../src/viewer/hooks/use-shared-fetch.js";
import { RexDashboard } from "../../../src/viewer/views/rex-dashboard.js";
import { WorkStats } from "../../../src/viewer/views/work-stats.js";
import { resetPollingManager } from "../../../src/viewer/polling/index.js";

const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

function harness() {
  let handlers: CacheConnectionHandlers | null = null;
  const polls: Array<{ key: string; fn: () => void; stopped: boolean }> = [];
  const connect = vi.fn((hs: CacheConnectionHandlers) => { handlers = hs; return () => {}; });
  const cache = createDataCache({
    connect,
    registerPoll: (key, fn) => {
      const poll = { key, fn, stopped: false };
      polls.push(poll);
      return () => { poll.stopped = true; };
    },
  });
  return { cache, connect, polls, socket: () => handlers! };
}

function source(fetchFn: () => Promise<unknown>, extra: Partial<SharedSource<unknown>> = {}): SharedSource<unknown> {
  return { key: "stats", fetch: fetchFn, invalidateOn: ["rex:prd-changed"], ...extra };
}

describe("createDataCache", () => {
  it("two readers of one source trigger one request and both hear the answer", async () => {
    const { cache } = harness();
    const fetchFn = vi.fn(async () => ({ n: 1 }));
    const a = vi.fn();
    const b = vi.fn();
    cache.subscribe(source(fetchFn), a);
    cache.subscribe(source(fetchFn), b);
    await flush();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(a).toHaveBeenLastCalledWith({ data: { n: 1 }, error: undefined, loading: false });
    expect(b).toHaveBeenLastCalledWith({ data: { n: 1 }, error: undefined, loading: false });
  });

  it("navigating away and back reuses the cached answer while the socket is open", async () => {
    const { cache, socket } = harness();
    const fetchFn = vi.fn(async () => "data");
    const off = cache.subscribe(source(fetchFn), () => {});
    socket().onOpen(false);
    await flush();
    off();
    const again = vi.fn();
    cache.subscribe(source(fetchFn), again);
    await flush();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(again).toHaveBeenCalledWith({ data: "data", error: undefined, loading: false });
    expect(cache.snapshot("stats").data).toBe("data");
  });

  // In each test below the first open costs one request: the answer fetched
  // while the socket was connecting is reconciled once it opens.
  it("reconciles on the first socket open, so a change made while it was connecting shows", async () => {
    const { cache, socket } = harness();
    let value = "old";
    const fetchFn = vi.fn(async () => value);
    const listener = vi.fn();
    const off = cache.subscribe(source(fetchFn, { invalidateOn: [] }), listener);
    await flush();
    expect(listener).toHaveBeenLastCalledWith({ data: "old", error: undefined, loading: false });
    // Changed before the socket opened: no frame for it ever arrives.
    value = "new";
    socket().onOpen(false);
    await flush();
    expect(listener).toHaveBeenLastCalledWith({ data: "new", error: undefined, loading: false });
    // The reconciled answer is then reused across navigation.
    off();
    const again = vi.fn();
    cache.subscribe(source(fetchFn, { invalidateOn: [] }), again);
    await flush();
    expect(again).toHaveBeenLastCalledWith({ data: "new", error: undefined, loading: false });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("refetches on mount when no socket can tell it about changes", async () => {
    const { cache } = harness();
    const fetchFn = vi.fn(async () => "data");
    const off = cache.subscribe(source(fetchFn), () => {});
    await flush();
    off();
    cache.subscribe(source(fetchFn), () => {});
    await flush();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("a matching live-update frame refetches for mounted readers; others are ignored", async () => {
    const { cache, socket } = harness();
    let n = 0;
    const fetchFn = vi.fn(async () => ++n);
    const listener = vi.fn();
    cache.subscribe(source(fetchFn), listener);
    socket().onOpen(false);
    await flush();
    socket().onTypes(new Set(["hench:heartbeat-alert"]));
    await flush();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    socket().onTypes(new Set(["rex:prd-changed"]));
    await flush();
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(listener).toHaveBeenLastCalledWith({ data: 3, error: undefined, loading: false });
  });

  it("a frame while nobody reads marks the answer stale for the next reader", async () => {
    const { cache, socket } = harness();
    const fetchFn = vi.fn(async () => "x");
    const off = cache.subscribe(source(fetchFn), () => {});
    socket().onOpen(false);
    await flush();
    off();
    socket().onTypes(new Set(["rex:prd-changed"]));
    await flush();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    cache.subscribe(source(fetchFn), () => {});
    await flush();
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("a reconnect and an explicit refresh invalidate everything", async () => {
    const { cache, socket } = harness();
    const fetchFn = vi.fn(async () => "x");
    cache.subscribe(source(fetchFn, { invalidateOn: [] }), () => {});
    socket().onOpen(false);
    await flush();
    socket().onOpen(true);
    await flush();
    expect(fetchFn).toHaveBeenCalledTimes(3);
    cache.invalidateAll();
    await flush();
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it("refetches when invalidated while a request is out", async () => {
    const { cache, socket } = harness();
    const resolvers: Array<(v: string) => void> = [];
    const fetchFn = vi.fn(() => new Promise<string>((r) => resolvers.push(r)));
    const listener = vi.fn();
    cache.subscribe(source(fetchFn), listener);
    socket().onOpen(false);
    socket().onTypes(new Set(["rex:prd-changed"]));
    resolvers[0]("old");
    await flush();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    resolvers[1]("new");
    await flush();
    expect(listener).toHaveBeenLastCalledWith({ data: "new", error: undefined, loading: false });
  });

  it("keeps the last answer through a failure and reports the error", async () => {
    const { cache } = harness();
    const fetchFn = vi.fn(async () => "ok");
    const listener = vi.fn();
    cache.subscribe(source(fetchFn), listener);
    await flush();
    fetchFn.mockRejectedValueOnce(new Error("down"));
    await expect(cache.load(source(fetchFn), { force: true })).rejects.toThrow("down");
    expect(cache.snapshot("stats")).toMatchObject({ data: "ok", loading: false });
    expect(cache.snapshot<string>("stats").error?.message).toBe("down");
  });

  it("registers one poll per source however many read it, stopped when the last leaves", async () => {
    const { cache, polls } = harness();
    const src = source(async () => 1, { pollMs: 10_000 });
    const offA = cache.subscribe(src, () => {});
    const offB = cache.subscribe(src, () => {});
    expect(polls).toHaveLength(1);
    offA();
    expect(polls[0].stopped).toBe(false);
    offB();
    expect(polls[0].stopped).toBe(true);
  });

  it("load returns the cached answer unless forced", async () => {
    const { cache, socket } = harness();
    const fetchFn = vi.fn(async () => "v");
    cache.subscribe(source(fetchFn), () => {});
    socket().onOpen(false);
    await flush();
    expect(await cache.load(source(fetchFn))).toBe("v");
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await cache.load(source(fetchFn), { force: true });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
});

describe("statistics views share the dashboard fetch", () => {
  class FakeSocket {
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage: ((e: { data: string }) => void) | null = null;
    close() {}
  }
  let roots: HTMLDivElement[];
  let fetchMock: ReturnType<typeof vi.fn>;

  const dashboard = {
    title: "PRD",
    stats: { total: 2, completed: 1, inProgress: 0, pending: 1, deferred: 0, blocked: 0, deleted: 0 },
    percentComplete: 50,
    epics: [],
    priorities: { critical: 0, high: 0, medium: 2, low: 0 },
    nextTask: null,
  };

  beforeEach(() => {
    sharedDataCache.reset();
    resetPollingManager();
    vi.stubGlobal("WebSocket", FakeSocket);
    fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => (url.includes("/api/rex/health") ? { overall: 90, dimensions: { depth: 90, balance: 90, granularity: 90, completeness: 90, staleness: 90 }, suggestions: [] } : dashboard),
    }));
    vi.stubGlobal("fetch", fetchMock);
    roots = [document.createElement("div"), document.createElement("div")];
    for (const r of roots) document.body.appendChild(r);
  });

  afterEach(() => {
    for (const r of roots) { render(null, r); r.remove(); }
    sharedDataCache.reset();
    resetPollingManager();
    vi.unstubAllGlobals();
  });

  const calls = (path: string) => fetchMock.mock.calls.filter(([u]) => String(u).includes(path)).length;

  it("the Rex dashboard and Work's Statistics mounted together make one request per endpoint", async () => {
    await act(async () => {
      render(h(RexDashboard, {}), roots[0]);
      render(h(WorkStats, {}), roots[1]);
      await flush();
    });
    for (let i = 0; i < 3; i++) await act(async () => { await flush(); });
    expect(calls("/api/rex/dashboard")).toBe(1);
    expect(calls("/api/rex/health")).toBe(1);
    expect(roots[1].querySelector(".work-stats")).not.toBeNull();
  });

  it("an explicit refresh asks the server again", async () => {
    await act(async () => {
      render(h(WorkStats, {}), roots[0]);
      await flush();
    });
    await act(async () => {
      refreshSharedData();
      await flush();
    });
    expect(calls("/api/rex/dashboard")).toBe(2);
  });
});
