import { describe, expect, it, vi } from "vitest";

import { DESKTOP_DOWNLOAD_PAGE, feedUrl, MAX_FEED_BYTES, type UpdateSource } from "../../src/shared/update-model.js";
import { QUIET_TIMING, type HubRole, type InstallMode } from "../../src/shared/quiet-update.js";
import {
  CHECK_INTERVAL_MS,
  FIRST_CHECK_MS,
  Updater,
  fetchFeedText,
  type FeedAnswer,
  type HubStopResult,
  type LiveWork,
  type OfferAnswer,
  type Squirrel,
  type Timers,
  type UpdateHub,
} from "../../src/main/updater.js";

const ZIP = "https://github.com/en-dash-consulting/n-dx/releases/download/desktop-v1.2.0/n-dx-Desktop-1.2.0-arm64.zip";
const FEED = JSON.stringify({
  currentRelease: "1.2.0",
  releases: [{ version: "1.2.0", updateTo: { version: "1.2.0", url: ZIP, name: "n-dx Desktop 1.2.0", notes: "<b>bold</b>", pub_date: "2026-12-15T00:00:00Z" } }],
});
/** What Squirrel.Mac reports when the update's signature is not the running app's developer's. */
const SQUIRREL_SIGNATURE_ERROR = "Code signature at URL … did not pass validation: code failed to satisfy specified code requirement(s)";
const UNSIGNED_MAC: UpdateSource = { kind: "feed", url: feedUrl("arm64"), testFeed: false, install: "browser", platform: "darwin" };
const OFFICIAL: UpdateSource ={ kind: "feed", url: feedUrl("arm64"), testFeed: false, install: "squirrel", platform: "darwin" };

/** Every call into Squirrel and the hub, in order, so tests can say what happened before what. */
type Log = string[];

class FakeSquirrel implements Squirrel {
  feed: { url: string; serverType: string } | null = null;
  readonly #listeners = new Map<string, (error: Error) => void>();
  throwOnCheck: Error | null = null;
  throwOnInstall: Error | null = null;
  constructor(readonly log: Log) {}
  setFeedURL(options: { url: string; serverType: "json" }): void {
    this.log.push("squirrel:setFeedURL");
    this.feed = options;
  }
  checkForUpdates(): void {
    this.log.push("squirrel:checkForUpdates");
    if (this.throwOnCheck) throw this.throwOnCheck;
  }
  quitAndInstall(): void {
    this.log.push("squirrel:quitAndInstall");
    if (this.throwOnInstall) throw this.throwOnInstall;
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

class FakeHub implements UpdateHub {
  /** Whose hub the fake says runs; `blocked` makes blocked() refuse. */
  kind: HubRole = "own";
  holdResult: "ok" | "refused" | "failed" = "ok";
  live: LiveWork | null = { quiet: false, ours: true, runs: 2, pausedRuns: 0 };
  stopResult: HubStopResult = "stopped";
  /** When set, a stop waits for it: the CLI still running. */
  stopGate: Promise<void> | null = null;
  resume = false;
  constructor(readonly log: Log) {}
  async blocked() {
    if (this.kind !== "blocked") return false;
    this.log.push("hub:classify");
    return true;
  }
  async role(): Promise<Exclude<HubRole, "blocked">> {
    this.log.push("hub:classify");
    // A blocked copy is never asked whose hub it is during an update; elsewhere it reads as the hub it is.
    return this.kind === "blocked" ? "own" : this.kind;
  }
  async hold() {
    this.log.push("hub:hold");
    return this.holdResult;
  }
  /** Runs inside {@link release}: something that happens while the app quits. */
  onRelease: (() => void) | null = null;
  async release() {
    this.log.push("hub:release");
    this.onRelease?.();
  }
  async liveWork() {
    this.log.push("hub:liveWork");
    return this.live;
  }
  async stopForUpdate() {
    this.log.push("hub:stop");
    await this.stopGate;
    return this.stopResult;
  }
  async start() {
    this.log.push("hub:start");
  }
  setResumeAfterUpdate(on: boolean) {
    this.log.push(`hub:resume=${on}`);
    this.resume = on;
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
  /** Fire the live quiet-moment tick. */
  tick(): void {
    const live = this.scheduled.filter((s) => s.kind === "interval" && s.ms === QUIET_TIMING.pollMs && !s.cleared);
    for (const s of live) s.fn();
  }
}

/** Let the effects' promises run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
}

interface Setup {
  source?: UpdateSource;
  current?: string;
  releaseSigned?: boolean;
  feed?: FeedAnswer | Error;
  answer?: OfferAnswer;
  autoChecks?: boolean;
  mode?: InstallMode;
  /** The answer to the quiet-moment question; null leaves it open. */
  ask?: boolean | null;
  /** Windows' browser download; absent means the copy has none. */
  openDownload?: ((url: string) => Promise<void>) | null;
}

function setup(opts: Setup = {}) {
  const log: Log = [];
  const squirrel = new FakeSquirrel(log);
  const hub = new FakeHub(log);
  const timers = new FakeTimers();
  const informed: string[] = [];
  const offered: { version: string; notes: string; current: string; autoChecks: boolean }[] = [];
  const asked: { version: string; reason: string; signal: AbortSignal }[] = [];
  const fetched: string[] = [];
  let autoChecks = opts.autoChecks ?? true;
  let mode: InstallMode = opts.mode ?? "auto";
  let now = new Date(2026, 11, 15, 10, 0, 0).getTime();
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
    hub,
    prompts: {
      offer: async (offer, current, auto) => {
        offered.push({ version: offer.version, notes: offer.notes, current, autoChecks: auto });
        return opts.answer ?? { update: true, autoChecks: auto };
      },
      ask: (version, reason, signal) => {
        asked.push({ version, reason, signal });
        const answer = opts.ask ?? null;
        if (answer !== null) return Promise.resolve(answer);
        return new Promise((resolve) => signal.addEventListener("abort", () => resolve(null)));
      },
      inform: async (message, detail) => {
        informed.push(detail ? `${message} — ${detail}` : message);
      },
    },
    getAutoChecks: () => autoChecks,
    setAutoChecks: (on) => {
      autoChecks = on;
    },
    getInstallMode: () => mode,
    timers,
    now: () => now,
  });
  return {
    updater,
    squirrel,
    hub,
    timers,
    log,
    informed,
    offered,
    asked,
    fetched,
    opened,
    autoChecks: () => autoChecks,
    setMode: (m: InstallMode) => {
      mode = m;
    },
    advance: (ms: number) => {
      now += ms;
    },
    phase: () => updater.state.current.phase,
  };
}

/** Check, find the hub held, and tick once so live work is read. */
async function heldAndWaiting(t: ReturnType<typeof setup>): Promise<void> {
  await t.updater.check({ manual: false });
  await flush();
  t.timers.tick();
  await flush();
}

describe("automatic mode, the app's own hub", () => {
  it("holds, waits for quiet, downloads, stops the hub, and installs without a question", async () => {
    const t = setup();
    await heldAndWaiting(t);
    expect(t.phase()).toBe("holding");
    expect(t.updater.status?.text).toBe("Update ready. Waiting for 2 tasks to finish. New tasks are paused.");
    expect(t.log).not.toContain("squirrel:checkForUpdates");

    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    t.timers.tick();
    await flush();
    expect(t.squirrel.feed).toEqual({ url: feedUrl("arm64"), serverType: "json" });
    t.squirrel.emit("update-downloaded");
    await flush();
    expect(t.log).toEqual([
      "hub:classify",
      "hub:hold",
      "hub:liveWork",
      "hub:liveWork",
      "squirrel:setFeedURL",
      "squirrel:checkForUpdates",
      "hub:stop",
      "hub:resume=true",
      "squirrel:quitAndInstall",
    ]);
    expect(t.asked).toEqual([]);
    expect(t.informed).toEqual([]);
  });

  it("goes back to waiting when the stop refuses (exit 75), never installing under the hub", async () => {
    const t = setup();
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    await heldAndWaiting(t);
    t.hub.stopResult = "not-quiet";
    t.squirrel.emit("update-downloaded");
    await flush();
    expect(t.phase()).toBe("holding");
    expect(t.log).not.toContain("squirrel:quitAndInstall");
    // Once quiet again it stops the hub without downloading a second time.
    t.hub.stopResult = "stopped";
    t.timers.tick();
    await flush();
    expect(t.log.filter((l) => l === "squirrel:checkForUpdates")).toHaveLength(1);
    expect(t.log.at(-1)).toBe("squirrel:quitAndInstall");
  });

  it("starts the hub again when installing fails after the stop", async () => {
    const t = setup();
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    t.squirrel.throwOnInstall = new Error("could not install");
    await heldAndWaiting(t);
    t.squirrel.emit("update-downloaded");
    await flush();
    expect(t.log.slice(-3)).toEqual(["squirrel:quitAndInstall", "hub:resume=false", "hub:start"]);
    expect(t.hub.resume).toBe(false);
    expect(t.informed).toEqual([expect.stringMatching(/^The update was not installed — could not install\. The n-dx hub is starting again on this version/)]);
  });

  it("lets the queue go when Squirrel never says the download finished, and holds and reads quiet again before stopping for a late one", async () => {
    const t = setup();
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    await heldAndWaiting(t);
    expect(t.phase()).toBe("downloading");
    t.advance(QUIET_TIMING.downloadTimeoutMs);
    t.timers.tick();
    await flush();
    expect(t.log.at(-1)).toBe("hub:release");
    expect(t.updater.quitNeedsWork).toBe(false);

    // Work started meanwhile; the completion arrives late.
    t.hub.live = { quiet: false, ours: true, runs: 1, pausedRuns: 0 };
    const before = t.log.length;
    t.squirrel.emit("update-downloaded");
    await flush();
    t.timers.tick();
    await flush();
    expect(t.log.slice(before)).toEqual(["hub:classify", "hub:hold", "hub:liveWork"]);
    expect(t.phase()).toBe("holding");
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    t.timers.tick();
    await flush();
    expect(t.log.slice(-4)).toEqual(["hub:liveWork", "hub:stop", "hub:resume=true", "squirrel:quitAndInstall"]);
    expect(t.log.filter((l) => l === "squirrel:checkForUpdates")).toHaveLength(1);
  });

  it("releases the hold when the download fails, saying a signature mismatch plainly", async () => {
    const t = setup();
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    await heldAndWaiting(t);
    t.squirrel.emit("error", new Error(SQUIRREL_SIGNATURE_ERROR));
    await flush();
    expect(t.log.at(-1)).toBe("hub:release");
    expect(t.phase()).toBe("idle");
    expect(t.informed[0]).toMatch(/^The update could not be downloaded — .*signature does not match.*developer.*github\.com\/en-dash-consulting\/n-dx\/issues/);
  });
});

describe("ask mode", () => {
  it("downloads nothing until the user agrees once quiet", async () => {
    const t = setup({ mode: "ask", ask: true });
    await heldAndWaiting(t);
    expect(t.asked).toEqual([]);
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    t.timers.tick();
    await flush();
    expect(t.asked.map((a) => a.reason)).toEqual(["install"]);
    // The yes reads the hub and quiet again first.
    expect(t.log).not.toContain("squirrel:checkForUpdates");
    expect(t.log.slice(-2)).toEqual(["hub:classify", "hub:hold"]);
    t.timers.tick();
    await flush();
    expect(t.log).toContain("squirrel:checkForUpdates");
    expect(t.log.indexOf("squirrel:checkForUpdates")).toBeGreaterThan(t.log.lastIndexOf("hub:liveWork"));
  });

  it("an unanswered question closes after five minutes, releases the hold and leaves Update now in the menu", async () => {
    const t = setup({ mode: "ask" });
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    await heldAndWaiting(t);
    expect(t.phase()).toBe("asking");
    t.advance(QUIET_TIMING.promptMs);
    t.timers.tick();
    await flush();
    expect(t.asked[0].signal.aborted).toBe(true);
    expect(t.log.at(-1)).toBe("hub:release");
    expect(t.phase()).toBe("waiting-user");
    expect(t.updater.status?.canUpdateNow).toBe(true);
    expect(t.log).not.toContain("squirrel:checkForUpdates");
    t.updater.updateNow();
    await flush();
    t.timers.tick();
    await flush();
    expect(t.log).toContain("squirrel:checkForUpdates");
  });

  it("Later releases the hold and is not asked again that day", async () => {
    const t = setup({ mode: "ask", ask: false });
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    await heldAndWaiting(t);
    expect(t.log.at(-1)).toBe("hub:release");
    expect(t.phase()).toBe("deferred");
    const before = t.log.length;
    await t.updater.check({ manual: false });
    await flush();
    expect(t.log.length).toBe(before);
  });
});

describe("a hub the app does not own, or none", () => {
  it("is never held or stopped; the app updates itself", async () => {
    const t = setup();
    t.hub.kind ="other";
    t.hub.stopResult = "no-hub";
    await t.updater.check({ manual: false });
    await flush();
    t.squirrel.emit("update-downloaded");
    await flush();
    expect(t.log).toEqual(["hub:classify", "squirrel:setFeedURL", "squirrel:checkForUpdates", "hub:stop", "squirrel:quitAndInstall"]);
    expect(t.hub.resume).toBe(false);
  });

  it("does nothing while the copy cannot update in place", async () => {
    const t = setup();
    t.hub.kind ="blocked";
    await t.updater.check({ manual: false });
    await flush();
    expect(t.log).toEqual(["hub:classify"]);
    expect(t.phase()).toBe("idle");
  });
});

describe("quitting", () => {
  it("releases a hold", async () => {
    const t = setup();
    await heldAndWaiting(t);
    expect(t.updater.quitNeedsWork).toBe(true);
    await t.updater.beforeQuit();
    expect(t.log.at(-1)).toBe("hub:release");
    expect(t.phase()).toBe("idle");
    expect(t.updater.quitNeedsWork).toBe(false);
  });

  it("stops the app's own hub before Squirrel installs a download at the quit", async () => {
    const t = setup();
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    t.hub.stopResult = "not-quiet";
    await heldAndWaiting(t);
    t.squirrel.emit("update-downloaded");
    await flush();
    t.hub.stopResult = "stopped";
    const before = t.log.length;
    await t.updater.beforeQuit();
    expect(t.log.slice(before)).toEqual(["hub:classify", "hub:stop", "hub:resume=true"]);
  });

  it("waits for the update's own stop already under way, never a second one, and saves the restart before quitting", async () => {
    const t = setup();
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    await heldAndWaiting(t);
    let finish = (): void => undefined;
    t.hub.stopGate = new Promise<void>((resolve) => (finish = resolve));
    t.squirrel.emit("update-downloaded");
    await flush();
    expect(t.phase()).toBe("stopping-hub");
    expect(t.updater.quitNeedsWork).toBe(true);
    const before = t.log.length;

    let quitDone = false;
    const quitting = t.updater.beforeQuit().then(() => (quitDone = true));
    await flush();
    expect(quitDone).toBe(false);
    expect(t.log.slice(before)).toEqual([]);
    finish();
    await quitting;
    expect(t.log.slice(before)).toEqual(["hub:resume=true"]);
    expect(t.log.filter((l) => l === "hub:stop")).toHaveLength(1);
    expect(t.hub.resume).toBe(true);
    expect(t.log).not.toContain("squirrel:quitAndInstall");
  });

  it("releases the hold after an update's stop under way refuses, without stopping again", async () => {
    const t = setup();
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    await heldAndWaiting(t);
    let finish = (): void => undefined;
    t.hub.stopGate = new Promise<void>((resolve) => (finish = resolve));
    t.hub.stopResult = "not-quiet";
    t.squirrel.emit("update-downloaded");
    await flush();
    const before = t.log.length;
    const quitting = t.updater.beforeQuit();
    await flush();
    finish();
    await quitting;
    await flush();
    expect(t.log.slice(before)).toEqual(["hub:release"]);
    expect(t.hub.resume).toBe(false);
  });

  it("quits anyway when the stop refuses, releasing the hold", async () => {
    const t = setup();
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    t.hub.stopResult = "not-quiet";
    await heldAndWaiting(t);
    t.squirrel.emit("update-downloaded");
    await flush();
    const before = t.log.length;
    await t.updater.beforeQuit();
    expect(t.log.slice(before)).toEqual(["hub:classify", "hub:stop", "hub:release"]);
    expect(t.hub.resume).toBe(false);
  });

  it("stops the hub when a download finishes during the quit's own awaits, and starts no other update step", async () => {
    const t = setup();
    await heldAndWaiting(t);
    expect(t.updater.quitNeedsWork).toBe(true);
    t.hub.onRelease = () => {
      t.hub.onRelease = null;
      t.squirrel.emit("update-downloaded");
    };
    const before = t.log.length;
    await t.updater.beforeQuit();
    expect(t.log.slice(before)).toEqual(["hub:release", "hub:classify", "hub:hold", "hub:stop", "hub:resume=true"]);
    expect(t.hub.resume).toBe(true);
  });

  it("releases the hold again when the stop for a download that arrived meanwhile refuses", async () => {
    const t = setup();
    await heldAndWaiting(t);
    t.hub.stopResult = "not-quiet";
    t.hub.onRelease = () => {
      t.hub.onRelease = null;
      t.squirrel.emit("update-downloaded");
    };
    const before = t.log.length;
    await t.updater.beforeQuit();
    expect(t.log.slice(before)).toEqual(["hub:release", "hub:classify", "hub:hold", "hub:stop", "hub:release"]);
    expect(t.hub.resume).toBe(false);
  });

  it("has nothing to do while idle or installing", async () => {
    expect(setup().updater.quitNeedsWork).toBe(false);
  });
});

describe("a hub left running from a replaced bundle", () => {
  it("is restarted at a quiet moment, with no download and no question", async () => {
    const t = setup({ mode: "ask" });
    t.hub.kind ="stale";
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    await t.updater.checkRunningHub();
    await flush();
    t.timers.tick();
    await flush();
    expect(t.log).toEqual(["hub:classify", "hub:classify", "hub:hold", "hub:liveWork", "hub:stop", "hub:resume=false", "hub:start"]);
    expect(t.asked).toEqual([]);
  });

  it("is restarted the same way by an unsigned Mac build, whose updates go to the browser", async () => {
    const t = setup({ releaseSigned: false, source: UNSIGNED_MAC });
    t.hub.kind = "stale";
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    await t.updater.checkRunningHub();
    await flush();
    t.timers.tick();
    await flush();
    expect(t.log).toEqual(["hub:classify", "hub:classify", "hub:hold", "hub:liveWork", "hub:stop", "hub:resume=false", "hub:start"]);
    expect(t.opened).toEqual([]);
  });

  it("leaves a hub of the app's own or the user's alone", async () => {
    for (const role of ["own", "other", "none"] as const) {
      const t = setup();
      t.hub.kind =role;
      await t.updater.checkRunningHub();
      expect(t.log).toEqual(["hub:classify"]);
    }
  });
});

describe("when there is nothing to offer", () => {
  it("is quiet for the same or an older version, unless asked", async () => {
    for (const current of ["1.2.0", "1.3.0"]) {
      const quiet = setup({ current });
      await quiet.updater.check({ manual: false });
      expect(quiet.log).toEqual([]);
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

  it("never tells an unsigned Mac preview it is up to date: the feed lists signed releases only", async () => {
    const noFeed = setup({ source: UNSIGNED_MAC, releaseSigned: false, feed: { status: 404, text: "" } });
    await noFeed.updater.check({ manual: true });
    expect(noFeed.informed).toHaveLength(1);
    expect(noFeed.informed[0]).toMatch(/^No update information is published yet — /);
    expect(noFeed.informed[0]).toContain(DESKTOP_DOWNLOAD_PAGE);
    expect(noFeed.informed[0]).not.toMatch(/up to date/);

    const nothingNewer = setup({ source: UNSIGNED_MAC, releaseSigned: false, current: "9.9.9" });
    await nothingNewer.updater.check({ manual: true });
    expect(nothingNewer.informed).toHaveLength(1);
    expect(nothingNewer.informed[0]).toMatch(/^No newer signed release — /);
    expect(nothingNewer.informed[0]).toContain(DESKTOP_DOWNLOAD_PAGE);

    const automatic = setup({ source: UNSIGNED_MAC, releaseSigned: false, feed: { status: 404, text: "" } });
    await automatic.updater.check({ manual: false });
    expect(automatic.informed).toEqual([]);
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
      expect(quiet.log).toEqual([]);
      expect(quiet.phase()).toBe("idle");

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
    const t = setup({ source: { kind: "feed", url: "https://evil.example/desktop/darwin-arm64.json", testFeed: false, install: "squirrel", platform: "darwin" } });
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
    const t = setup({ autoChecks: false });
    t.updater.start();
    t.timers.scheduled[0].fn();
    await t.updater.check({ manual: false });
    expect(t.fetched).toEqual([]);
    await t.updater.check({ manual: true });
    expect(t.fetched).toEqual([feedUrl("arm64")]);
    expect(t.informed).toEqual([expect.stringMatching(/^Version 1\.2\.0 is available — It installs on its own once no agent run is in progress/)]);
  });

  it("answers a check during an update with what it waits for, and starts no second one", async () => {
    const t = setup();
    await heldAndWaiting(t);
    const before = t.log.length;
    await t.updater.check({ manual: true });
    expect(t.log.length).toBe(before);
    expect(t.informed).toEqual(["Version 1.2.0 — Update ready. Waiting for 2 tasks to finish. New tasks are paused."]);
  });
});

describe("builds that cannot install", () => {
  it("sends an unsigned Mac build to the download page: no hold, no loop paused, no Squirrel", async () => {
    const t = setup({ releaseSigned: false, source: UNSIGNED_MAC });
    await t.updater.check({ manual: true });
    expect(t.opened).toEqual(["https://docs.n-dx.dev/desktop/"]);
    expect(t.log).toEqual([]);
    expect(t.squirrel.feed).toBeNull();
    expect(t.phase()).toBe("idle");
    expect(t.informed).toEqual([expect.stringMatching(/^Version 1\.2\.0 is on the download page — .*not signed for release/)]);
    const text = t.informed[0]!;
    expect(text).toContain("let any running work finish, then quit n-dx Desktop, replace it in Applications and reopen it promptly");
    expect(text).toContain("Your settings are kept.");
    expect(text).not.toMatch(/keep going/);
  });

  it("with a local test feed, goes as far as Squirrel and reports its signature refusal plainly", async () => {
    const local = "http://127.0.0.1:8000/darwin-arm64.json";
    const t = setup({
      releaseSigned: false,
      source: { kind: "feed", url: local, testFeed: true, install: "squirrel", platform: "darwin" },
      feed: { status: 200, text: FEED.replace(ZIP, "http://127.0.0.1:8000/n-dx-Desktop-1.2.0-arm64.zip") },
    });
    t.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    await heldAndWaiting(t);
    expect(t.squirrel.feed).toEqual({ url: local, serverType: "json" });
    t.squirrel.emit("error", new Error(SQUIRREL_SIGNATURE_ERROR));
    await flush();
    expect(t.informed.at(-1)).toMatch(/not signed for release/);
    expect(t.phase()).toBe("idle");
  });

  it("reports other download failures and a withdrawn update plainly", async () => {
    const failed = setup();
    failed.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    failed.squirrel.throwOnCheck = new Error("The network connection was lost.");
    await heldAndWaiting(failed);
    expect(failed.informed).toEqual([expect.stringMatching(/^The update could not be downloaded — The network connection was lost\. Work carries on/)]);
    expect(failed.phase()).toBe("idle");

    const withdrawn = setup();
    withdrawn.hub.live = { quiet: true, ours: true, runs: 0, pausedRuns: 0 };
    await heldAndWaiting(withdrawn);
    withdrawn.squirrel.emit("update-not-available");
    await flush();
    expect(withdrawn.phase()).toBe("idle");
    expect(withdrawn.informed).toEqual([expect.stringMatching(/no longer offered/)]);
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
  const WINDOWS: UpdateSource = { kind: "feed", url: feedUrl("x64", "win32"), testFeed: false, install: "browser", platform: "win32" };

  it("opens the release zip only after Update, never touching Squirrel or the hub, signed or not", async () => {
    for (const releaseSigned of [true, false]) {
      const t = setup({ source: WINDOWS, releaseSigned, feed: { status: 200, text: WIN_FEED } });
      await t.updater.check({ manual: true });
      expect(t.fetched).toEqual([feedUrl("x64", "win32")]);
      expect(t.opened).toEqual([WIN_ZIP]);
      expect(t.log).toEqual([]);
      expect(t.phase()).toBe("idle");
      expect(t.informed).toEqual([expect.stringMatching(/^Downloading version 1\.2\.0 in your browser — .*replace its folder/)]);
    }
  });

  it("opens nothing when the user says Not Now, and keeps the automatic-checks box", async () => {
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
  });
});
