import { describe, expect, it, vi } from "vitest";

import { feedUrl, MAX_FEED_BYTES, type UpdateSource } from "../../src/shared/update-model.js";
import {
  CHECK_INTERVAL_MS,
  FIRST_CHECK_MS,
  Updater,
  fetchFeedText,
  type FeedAnswer,
  type OfferAnswer,
  type Squirrel,
  type Timers,
} from "../../src/main/updater.js";

const ZIP = "https://github.com/en-dash-consulting/n-dx/releases/download/desktop-v1.2.0/n-dx-Desktop-1.2.0-arm64.zip";
const FEED = JSON.stringify({
  currentRelease: "1.2.0",
  releases: [{ version: "1.2.0", updateTo: { version: "1.2.0", url: ZIP, name: "n-dx Desktop 1.2.0", notes: "<b>bold</b>", pub_date: "2026-12-15T00:00:00Z" } }],
});
/** What Squirrel.Mac reports when the update's signature is not the running app's developer's. */
const SQUIRREL_SIGNATURE_ERROR = "Code signature at URL … did not pass validation: code failed to satisfy specified code requirement(s)";
const OFFICIAL: UpdateSource = { kind: "feed", url: feedUrl("arm64"), testFeed: false, install: "squirrel" };

class FakeSquirrel implements Squirrel {
  readonly calls: string[] = [];
  feed: { url: string; serverType: string } | null = null;
  readonly #listeners = new Map<string, (error: Error) => void>();
  throwOnCheck: Error | null = null;
  setFeedURL(options: { url: string; serverType: "json" }): void {
    this.calls.push("setFeedURL");
    this.feed = options;
  }
  checkForUpdates(): void {
    this.calls.push("checkForUpdates");
    if (this.throwOnCheck) throw this.throwOnCheck;
  }
  quitAndInstall(): void {
    this.calls.push("quitAndInstall");
  }
  on(event: string, listener: (error: Error) => void): this {
    this.#listeners.set(event, listener);
    return this;
  }
  emit(event: "error", error: Error): void;
  emit(event: "update-not-available" | "update-downloaded"): void;
  emit(event: string, error?: Error): void {
    this.#listeners.get(event)?.(error ?? new Error("unused"));
  }
}

class FakeTimers implements Timers {
  readonly scheduled: { kind: "timeout" | "interval"; ms: number; fn: () => void; cleared: boolean }[] = [];
  setTimeout(fn: () => void, ms: number) {
    const entry = { kind: "timeout" as const, ms, fn, cleared: false };
    this.scheduled.push(entry);
    return entry;
  }
  setInterval(fn: () => void, ms: number) {
    const entry = { kind: "interval" as const, ms, fn, cleared: false };
    this.scheduled.push(entry);
    return entry;
  }
  clear(handle: unknown): void {
    (handle as { cleared: boolean }).cleared = true;
  }
}

interface Setup {
  source?: UpdateSource;
  current?: string;
  releaseSigned?: boolean;
  feed?: FeedAnswer | Error;
  answer?: OfferAnswer;
  restart?: boolean;
  autoChecks?: boolean;
  /** Windows' browser download; absent means the copy has none. */
  openDownload?: ((url: string) => Promise<void>) | null;
}

function setup(opts: Setup = {}) {
  const squirrel = new FakeSquirrel();
  const timers = new FakeTimers();
  const informed: string[] = [];
  const offered: { version: string; notes: string; current: string; autoChecks: boolean }[] = [];
  const readyAsked: string[] = [];
  const fetched: string[] = [];
  let autoChecks = opts.autoChecks ?? true;
  const changes: string[] = [];
  const opened: string[] = [];
  const openDownload =
    opts.openDownload === null
      ? undefined
      : (opts.openDownload ??
        (async (url: string) => {
          opened.push(url);
        }));
  const updater: Updater = new Updater({
    source: opts.source ?? OFFICIAL,
    currentVersion: opts.current ?? "1.1.0",
    releaseSigned: opts.releaseSigned ?? true,
    fetchFeed: async (url) => {
      fetched.push(url);
      const feed = opts.feed ?? { status: 200, text: FEED };
      if (feed instanceof Error) throw feed;
      return feed;
    },
    squirrel,
    openDownload,
    prompts: {
      offer: async (offer, current, auto) => {
        offered.push({ version: offer.version, notes: offer.notes, current, autoChecks: auto });
        return opts.answer ?? { update: true, autoChecks: auto };
      },
      ready: async (version) => {
        readyAsked.push(version);
        return opts.restart ?? false;
      },
      inform: async (message, detail) => {
        informed.push(detail ? `${message} — ${detail}` : message);
      },
    },
    getAutoChecks: () => autoChecks,
    setAutoChecks: (on) => {
      autoChecks = on;
    },
    onChange: () => changes.push(updater.phase),
    timers,
  });
  return { updater, squirrel, timers, informed, offered, readyAsked, fetched, changes, opened, autoChecks: () => autoChecks };
}

describe("asking before downloading", () => {
  it("offers a newer version and downloads nothing until the user agrees", async () => {
    const t = setup({ answer: { update: false, autoChecks: true } });
    await t.updater.check({ manual: false });
    expect(t.offered).toEqual([{ version: "1.2.0", notes: "<b>bold</b>", current: "1.1.0", autoChecks: true }]);
    expect(t.squirrel.calls).toEqual([]);
    expect(t.updater.phase).toBe("idle");
  });

  it("hands the same feed to Squirrel only on Update, then asks to restart and never restarts by itself", async () => {
    const t = setup({ restart: false });
    await t.updater.check({ manual: false });
    expect(t.squirrel.feed).toEqual({ url: feedUrl("arm64"), serverType: "json" });
    expect(t.squirrel.calls).toEqual(["setFeedURL", "checkForUpdates"]);
    expect(t.updater.phase).toBe("downloading");

    t.squirrel.emit("update-downloaded");
    await vi.waitFor(() => expect(t.readyAsked).toEqual(["1.2.0"]));
    expect(t.updater.phase).toBe("ready");
    expect(t.squirrel.calls).not.toContain("quitAndInstall");
    expect(t.changes).toEqual(["checking", "offered", "downloading", "ready"]);

    // A later automatic check neither asks again nor restarts.
    await t.updater.check({ manual: false });
    expect(t.readyAsked).toEqual(["1.2.0"]);
    expect(t.squirrel.calls).not.toContain("quitAndInstall");

    // The menu's "Restart to Update" is the user's action.
    t.updater.restartToUpdate();
    expect(t.squirrel.calls.at(-1)).toBe("quitAndInstall");
  });

  it("restarts when the user chooses Restart to Update", async () => {
    const t = setup({ restart: true });
    await t.updater.check({ manual: true });
    t.squirrel.emit("update-downloaded");
    await vi.waitFor(() => expect(t.squirrel.calls.at(-1)).toBe("quitAndInstall"));
  });

  it("ignores a Squirrel download nobody asked for, and restartToUpdate before one is ready", async () => {
    const t = setup();
    t.squirrel.emit("update-downloaded");
    t.updater.restartToUpdate();
    expect(t.updater.phase).toBe("idle");
    expect(t.readyAsked).toEqual([]);
    expect(t.squirrel.calls).toEqual([]);
  });

  it("remembers the offer dialog's automatic-checks box", async () => {
    const t = setup({ answer: { update: false, autoChecks: false } });
    await t.updater.check({ manual: true });
    expect(t.autoChecks()).toBe(false);
  });
});

describe("when there is nothing to offer", () => {
  it("is quiet for the same or an older version, unless asked", async () => {
    for (const current of ["1.2.0", "1.3.0"]) {
      const quiet = setup({ current });
      await quiet.updater.check({ manual: false });
      expect(quiet.offered).toEqual([]);
      expect(quiet.informed).toEqual([]);

      const asked = setup({ current });
      await asked.updater.check({ manual: true });
      expect(asked.informed).toEqual([`n-dx Desktop is up to date — You have version ${current}.`]);
    }
  });

  it("treats a missing feed (404) as no update", async () => {
    const quiet = setup({ feed: { status: 404, text: "" } });
    await quiet.updater.check({ manual: false });
    expect(quiet.informed).toEqual([]);
    const asked = setup({ feed: { status: 404, text: "" } });
    await asked.updater.check({ manual: true });
    expect(asked.informed[0]).toMatch(/up to date/);
  });

  it("stays quiet on failed, offline or malformed automatic checks and says so when asked", async () => {
    const failures: (FeedAnswer | Error)[] = [
      Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }),
      { status: 500, text: "" },
      { status: 200, text: "{not json" },
      { status: 200, text: FEED.replace("github.com", "evil.example") },
    ];
    for (const feed of failures) {
      const quiet = setup({ feed });
      await quiet.updater.check({ manual: false });
      expect(quiet.informed).toEqual([]);
      expect(quiet.offered).toEqual([]);
      expect(quiet.updater.phase).toBe("idle");

      const asked = setup({ feed });
      await asked.updater.check({ manual: true });
      expect(asked.informed).toHaveLength(1);
      expect(asked.informed[0]).toMatch(/^Could not check for updates — /);
    }
    const offline = setup({ feed: Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }) });
    await offline.updater.check({ manual: true });
    expect(offline.informed[0]).toContain("could not be reached (ENOTFOUND)");
  });

  it("refuses a feed address off the allow-list without fetching it", async () => {
    const t = setup({ source: { kind: "feed", url: "https://evil.example/desktop/darwin-arm64.json", testFeed: false, install: "squirrel" } });
    await t.updater.check({ manual: true });
    expect(t.fetched).toEqual([]);
    expect(t.informed[0]).toMatch(/allow-list/);
  });
});

describe("scheduling", () => {
  it("checks shortly after launch and daily, in a packaged copy", () => {
    const t = setup();
    t.updater.start();
    expect(t.timers.scheduled.map(({ kind, ms }) => ({ kind, ms }))).toEqual([
      { kind: "timeout", ms: FIRST_CHECK_MS },
      { kind: "interval", ms: CHECK_INTERVAL_MS },
    ]);
    t.updater.stop();
    expect(t.timers.scheduled.every((s) => s.cleared)).toBe(true);
  });

  it("never checks from a source checkout, but answers the menu", async () => {
    const t = setup({ source: { kind: "unavailable", reason: "This copy runs from a source checkout." } });
    t.updater.start();
    expect(t.timers.scheduled).toEqual([]);
    await t.updater.check({ manual: false });
    expect(t.fetched).toEqual([]);
    await t.updater.check({ manual: true });
    expect(t.fetched).toEqual([]);
    expect(t.informed).toEqual(["Updates are not available — This copy runs from a source checkout."]);
  });

  it("skips automatic checks while they are turned off; the menu still checks", async () => {
    const t = setup({ autoChecks: false, answer: { update: false, autoChecks: false } });
    t.updater.start();
    t.timers.scheduled[0].fn();
    await t.updater.check({ manual: false });
    expect(t.fetched).toEqual([]);
    await t.updater.check({ manual: true });
    expect(t.fetched).toEqual([feedUrl("arm64")]);
    expect(t.offered).toHaveLength(1);
  });

  it("does not ask twice while an offer is open", async () => {
    let release: (answer: OfferAnswer) => void = () => undefined;
    const t = setup();
    const pending = new Promise<OfferAnswer>((resolve) => {
      release = resolve;
    });
    const updater = new Updater({
      source: OFFICIAL,
      currentVersion: "1.1.0",
      releaseSigned: true,
      fetchFeed: async () => ({ status: 200, text: FEED }),
      squirrel: t.squirrel,
      prompts: { offer: () => pending, ready: async () => false, inform: async () => undefined },
      getAutoChecks: () => true,
      setAutoChecks: () => undefined,
      timers: t.timers,
    });
    const first = updater.check({ manual: false });
    await vi.waitFor(() => expect(updater.phase).toBe("offered"));
    await updater.check({ manual: false });
    release({ update: false, autoChecks: true });
    await first;
    expect(updater.phase).toBe("idle");
  });
});

describe("builds that cannot install", () => {
  it("says an unsigned build cannot install, instead of handing Squirrel the feed", async () => {
    const t = setup({ releaseSigned: false });
    await t.updater.check({ manual: false });
    expect(t.offered).toHaveLength(1);
    expect(t.squirrel.calls).toEqual([]);
    expect(t.informed).toHaveLength(1);
    expect(t.informed[0]).toMatch(/^This copy cannot install updates — .*not signed for release.*1\.2\.0.*docs\.n-dx\.dev/);
  });

  it("on a release-signed copy, says a signature mismatch was rejected and offers no download", async () => {
    const t = setup({ releaseSigned: true });
    await t.updater.check({ manual: true });
    t.squirrel.emit("error", new Error(SQUIRREL_SIGNATURE_ERROR));
    await vi.waitFor(() => expect(t.informed).toHaveLength(1));
    expect(t.informed[0]).toMatch(/^The update was not installed — .*signature does not match.*developer.*Nothing was changed.*github\.com\/en-dash-consulting\/n-dx\/issues/);
    expect(t.informed[0]).not.toMatch(/Download|docs\.n-dx\.dev|cannot install/);
    expect(t.updater.phase).toBe("idle");
  });

  it("with a local test feed, goes as far as Squirrel and reports its signature refusal plainly", async () => {
    const local = "http://127.0.0.1:8000/darwin-arm64.json";
    const t = setup({
      releaseSigned: false,
      source: { kind: "feed", url: local, testFeed: true, install: "squirrel" },
      feed: { status: 200, text: FEED.replace(ZIP, "http://127.0.0.1:8000/n-dx-Desktop-1.2.0-arm64.zip") },
    });
    await t.updater.check({ manual: true });
    expect(t.squirrel.feed).toEqual({ url: local, serverType: "json" });
    t.squirrel.emit("error", new Error(SQUIRREL_SIGNATURE_ERROR));
    await vi.waitFor(() => expect(t.informed).toHaveLength(1));
    expect(t.informed[0]).toMatch(/^This copy cannot install updates/);
    expect(t.updater.phase).toBe("idle");
  });

  it("reports other download failures and a withdrawn update plainly", async () => {
    const failed = setup();
    failed.squirrel.throwOnCheck = new Error("The network connection was lost.");
    await failed.updater.check({ manual: false });
    expect(failed.informed).toEqual(["The update could not be downloaded — The network connection was lost. Try again later."]);
    expect(failed.updater.phase).toBe("idle");

    const withdrawn = setup();
    await withdrawn.updater.check({ manual: false });
    withdrawn.squirrel.emit("update-not-available");
    expect(withdrawn.updater.phase).toBe("idle");
    await vi.waitFor(() => expect(withdrawn.informed).toEqual(["The update is no longer offered — Nothing was installed."]));
  });
});

describe("fetchFeedText", () => {
  it("sends no credentials or query and follows no redirect", async () => {
    const fetchImpl = vi.fn(async () => new Response(FEED, { status: 200 }));
    expect(await fetchFeedText(feedUrl("arm64"), fetchImpl as unknown as typeof fetch)).toEqual({ status: 200, text: FEED });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(feedUrl("arm64"));
    expect(init.redirect).toBe("error");
    expect(Object.keys(init.headers as Record<string, string>).sort()).toEqual(["accept", "cache-control"]);
  });

  it("returns other statuses without a body, and refuses an oversized feed", async () => {
    const notFound = vi.fn(async () => new Response("nope", { status: 404 }));
    expect(await fetchFeedText(feedUrl("x64"), notFound as unknown as typeof fetch)).toEqual({ status: 404, text: "" });
    const huge = vi.fn(async () => new Response("x".repeat(MAX_FEED_BYTES + 1), { status: 200 }));
    await expect(fetchFeedText(feedUrl("x64"), huge as unknown as typeof fetch)).rejects.toThrow(/too large/);
  });
});

describe("Windows: the browser downloads, the app replaces nothing", () => {
  const WIN_ZIP = "https://github.com/en-dash-consulting/n-dx/releases/download/desktop-v1.2.0/n-dx-Desktop-1.2.0-win32-x64.zip";
  const WIN_FEED = JSON.stringify({ currentRelease: "1.2.0", releases: [{ version: "1.2.0", updateTo: { version: "1.2.0", url: WIN_ZIP } }] });
  const WINDOWS: UpdateSource = { kind: "feed", url: feedUrl("x64", "win32"), testFeed: false, install: "browser" };

  it("opens the release zip only after Update, never touching Squirrel, signed or not", async () => {
    for (const releaseSigned of [true, false]) {
      const t = setup({ source: WINDOWS, releaseSigned, feed: { status: 200, text: WIN_FEED } });
      await t.updater.check({ manual: true });
      expect(t.fetched).toEqual([feedUrl("x64", "win32")]);
      expect(t.opened).toEqual([WIN_ZIP]);
      expect(t.squirrel.calls).toEqual([]);
      expect(t.updater.phase).toBe("idle");
      expect(t.informed).toEqual([expect.stringMatching(/^Downloading version 1\.2\.0 in your browser — .*replace its folder/)]);
    }
  });

  it("opens nothing when the user says Not Now", async () => {
    const t = setup({ source: WINDOWS, feed: { status: 200, text: WIN_FEED }, answer: { update: false, autoChecks: false } });
    await t.updater.check({ manual: false });
    expect(t.opened).toEqual([]);
    expect(t.autoChecks()).toBe(false);
  });

  it("never opens a download outside the allow-list", async () => {
    const evil = WIN_FEED.replace(WIN_ZIP, "https://evil.example/n-dx-Desktop-1.2.0-win32-x64.zip");
    const t = setup({ source: WINDOWS, feed: { status: 200, text: evil } });
    await t.updater.check({ manual: true });
    expect(t.opened).toEqual([]);
    expect(t.informed).toEqual([expect.stringMatching(/download address is not allowed/)]);
  });

  it("points to the download page when the browser cannot be opened", async () => {
    const failing = setup({ source: WINDOWS, feed: { status: 200, text: WIN_FEED }, openDownload: async () => Promise.reject(new Error("no browser")) });
    await failing.updater.check({ manual: true });
    expect(failing.informed).toEqual([expect.stringMatching(/^The download could not be opened — Download version 1\.2\.0 from https:\/\/docs\.n-dx\.dev/)]);
    const none = setup({ source: WINDOWS, feed: { status: 200, text: WIN_FEED }, openDownload: null });
    await none.updater.check({ manual: true });
    expect(none.informed).toEqual([expect.stringMatching(/^This copy cannot open the download/)]);
    expect(none.updater.phase).toBe("idle");
  });
});
