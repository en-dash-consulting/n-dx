/**
 * App updates: reads the feed, and on the Mac runs the update at a quiet
 * moment (src/shared/quiet-update.ts decides; this runs what it decides).
 *
 * Squirrel.Mac installs whatever it has downloaded the next time the app
 * quits, so it is never asked to look on its own. The app reads the feed
 * itself and compares versions; Squirrel gets the feed (`checkForUpdates()`
 * checks and downloads) only once the hub is held and quiet — or is not the
 * app's own — and, in ask mode, once the user agreed. `quitAndInstall()` runs
 * only after `ndx hub stop --for-update` stopped the app's own hub, or when
 * there is no such hub.
 *
 * Automatic checks (shortly after launch, then daily, packaged builds only,
 * while the user leaves them on) are quiet when they fail. A check from the
 * menu always answers.
 *
 * On Windows, and on an unsigned (preview) Mac build that Squirrel could never
 * update (`install: "browser"`), there is no Squirrel to hand the feed to:
 * "Update" opens the release's zip, already checked against the allow-list,
 * in the browser (the Mac opens the download page instead), and says how to
 * replace the app. Nothing is downloaded or replaced by the app itself, and no
 * hold is taken. The only hub work in this mode is {@link Updater.checkRunningHub}'s
 * restart of a hub left from a replaced bundle.
 *
 * No Electron import: desktop.ts passes in `autoUpdater`, the hub, the dialogs
 * and `shell.openExternal`, so tests drive the whole flow.
 */

import {
  DESKTOP_DOWNLOAD_PAGE,
  MAX_FEED_BYTES,
  allowedFeedUrl,
  installsWithSquirrel,
  isNewerVersion,
  parseFeed,
  type UpdateOffer,
  type UpdatePlatform,
  type UpdateSource,
} from "../shared/update-model.js";
import {
  QUIET_IDLE,
  QUIET_TIMING,
  holdsRuns,
  quitNeedsHubStop,
  step,
  updateStatus,
  type HubRole,
  type InstallMode,
  type QuietEffect,
  type QuietEvent,
  type QuietState,
  type UpdateStatus,
} from "../shared/quiet-update.js";

/** The first automatic check, after launch has settled. */
export const FIRST_CHECK_MS = 30_000;
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;

export const DOWNLOAD_PAGE = "https://docs.n-dx.dev";
export const ISSUES_PAGE = "https://github.com/en-dash-consulting/n-dx/issues";

/** The part of Electron's `autoUpdater` this uses. */
export interface Squirrel {
  setFeedURL(options: { url: string; serverType: "json" }): void;
  checkForUpdates(): void;
  quitAndInstall(): void;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "update-not-available" | "update-downloaded", listener: () => void): unknown;
}

export interface OfferAnswer {
  update: boolean;
  /** The "Check for updates automatically" box as the user left it. */
  autoChecks: boolean;
}

/** Native dialogs in the app; every string is shown as plain text. */
export interface UpdatePrompts {
  /** Windows: the offer before the browser opens the download. */
  offer(offer: UpdateOffer, current: string, autoChecks: boolean): Promise<OfferAnswer>;
  /**
   * Mac: install `version` now? `busy`: three holds found no quiet moment,
   * so wait for one with no time limit? Resolves null when `signal` aborted
   * the question (unanswered, or answered from the window instead).
   */
  ask(version: string, reason: "install" | "busy", signal: AbortSignal): Promise<boolean | null>;
  inform(message: string, detail?: string): Promise<void>;
}

/** What `/api/hub/live-work` said, for this app's holder. */
export interface LiveWork {
  quiet: boolean;
  /** The hold in force is this app's. */
  ours: boolean;
  runs: number;
  pausedRuns: number;
}

export type HubStopResult = "stopped" | "no-hub" | "not-quiet" | { failed: string };

/** The hub as the Mac update needs it; desktop.ts gives the real one (HubClient and hub-launch.ts). */
export interface UpdateHub {
  /** True when this copy must not update in place; offers what would help (the move to Applications). */
  blocked(): Promise<boolean>;
  /** Whose hub runs now. Asks nothing. */
  role(): Promise<Exclude<HubRole, "blocked">>;
  /** Only to the hub {@link role} last found to be the app's own; another hub is classified first. */
  hold(ttlMs: number): Promise<"ok" | "refused" | "failed">;
  release(): Promise<void>;
  liveWork(): Promise<LiveWork | null>;
  /** `ndx hub stop --for-update`, only for a hub of the app's own; `no-hub` when there is none to stop. */
  stopForUpdate(): Promise<HubStopResult>;
  /** `ndx hub start`: the hub back, with its queue, on the port it was stopped on. */
  start(): Promise<void>;
  /** Remembered between launches, with the stopped hub's port: the next launch runs `ndx hub start` there. */
  setResumeAfterUpdate(on: boolean): void;
}

export interface FeedAnswer {
  status: number;
  text: string;
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  setInterval(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface UpdaterOptions {
  source: UpdateSource;
  currentVersion: string;
  releaseSigned: boolean;
  fetchFeed(url: string): Promise<FeedAnswer>;
  squirrel: Squirrel;
  /** Opens a download in the browser; used when the source's `install` is `browser`. */
  openDownload?(url: string): Promise<void>;
  prompts: UpdatePrompts;
  /** The Mac's running hub; without one, every Mac update treats the hub as unknown and waits. */
  hub?: UpdateHub;
  getAutoChecks(): boolean;
  setAutoChecks(on: boolean): void;
  getInstallMode(): InstallMode;
  /** Called whenever {@link Updater.status} or the menu's state changes. */
  onChange?(): void;
  log?(line: string): void;
  timers?: Timers;
  now?(): number;
}

const NODE_TIMERS: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clear: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

const SIGNATURE_ERROR = /code ?sign|signature|designated requirement/i;

/** Phases in which the driver's tick runs. */
const TICKING = new Set(["classifying", "holding", "resting", "asking", "downloading", "stopping-hub", "installing"]);

export class Updater {
  readonly #opts: UpdaterOptions;
  readonly #timers: Timers;
  readonly #now: () => number;
  #handles: unknown[] = [];
  #tick: unknown = null;
  /** A feed check is under way. */
  #checking = false;
  #quiet: QuietState = QUIET_IDLE;
  #question: AbortController | null = null;
  /** The feed Squirrel was handed for the download in progress. */
  #feed: { url: string; version: string } | null = null;
  /** `ndx hub stop --for-update` under way, shared by the update and a quit so the hub is never stopped twice. */
  #stopping: Promise<HubStopResult> | null = null;
  /** {@link beforeQuit} has begun: a download finishing now is recorded, but no new update step starts. */
  #quitting = false;

  constructor(opts: UpdaterOptions) {
    this.#opts = opts;
    this.#timers = opts.timers ?? NODE_TIMERS;
    this.#now = opts.now ?? Date.now;
    opts.squirrel.on("error", (error) => this.#onSquirrelError(error));
    opts.squirrel.on("update-not-available", () => this.#onNotAvailable());
    opts.squirrel.on("update-downloaded", () => this.#onDownloaded());
  }

  /** The update in progress, as the window and menu show it; null when none. */
  get status(): UpdateStatus | null {
    return updateStatus(this.#quiet, this.#opts.getInstallMode());
  }

  /** The state machine's state, for tests and the menu. */
  get state(): QuietState {
    return this.#quiet;
  }

  get checking(): boolean {
    return this.#checking;
  }

  /** Whether this copy reads a feed at all (false in a source checkout). */
  get available(): boolean {
    return this.#opts.source.kind === "feed";
  }

  /** Whether an accepted update installs through Squirrel (never on the browser path). */
  get installsWithSquirrel(): boolean {
    return installsWithSquirrel(this.#opts.source);
  }

  /** Schedules the automatic checks. A copy without a feed schedules none. */
  start(): void {
    if (!this.available || this.#handles.length > 0) return;
    this.#handles.push(
      this.#timers.setTimeout(() => void this.check({ manual: false }), FIRST_CHECK_MS),
      this.#timers.setInterval(() => void this.check({ manual: false }), CHECK_INTERVAL_MS),
    );
  }

  stop(): void {
    for (const handle of this.#handles) this.#timers.clear(handle);
    this.#handles = [];
    this.#stopTick();
  }

  /** "Check for Updates…" (`manual`), or a scheduled check that stays quiet unless it finds something. */
  async check({ manual }: { manual: boolean }): Promise<void> {
    if (this.#checking) return;
    const status = this.status;
    if (status) {
      if (manual) await this.#opts.prompts.inform(`Version ${status.version}`, status.text);
      return;
    }
    const source = this.#opts.source;
    if (source.kind !== "feed") {
      if (manual) await this.#opts.prompts.inform("Updates are not available", source.reason);
      return;
    }
    if (!manual && !this.#opts.getAutoChecks()) return;

    this.#setChecking(true);
    const offer = await this.#readFeed(source, manual);
    this.#setChecking(false);
    if (!offer) return;
    if (!isNewerVersion(offer.version, this.#opts.currentVersion)) {
      if (manual) await this.#upToDate(source);
      return;
    }
    if (source.install === "browser") return this.#offerInBrowser(offer, source.platform);

    this.#feed = { url: source.url, version: offer.version };
    this.#dispatch({ type: "offer", version: offer.version, job: "install", manual });
    if (manual && this.#quiet.current.phase === "classifying") {
      const detail =
        this.#opts.getInstallMode() === "auto"
          ? "It installs on its own once no agent run is in progress. Running tasks finish first; new ones wait for the update."
          : "Once no agent run is in progress you are asked whether to install it. Running tasks finish first.";
      await this.#opts.prompts.inform(`Version ${offer.version} is available`, detail);
    }
  }

  /** The window's or menu's Update now: consent to install once quiet. Never stops a running task. */
  updateNow(): void {
    this.#dispatch({ type: "update-now" });
  }

  /** Not now: lets the queue go; not asked again for this version until tomorrow. */
  notNow(): void {
    this.#dispatch({ type: "not-now" });
  }

  /**
   * After connecting: a hub still running from this bundle's path whose
   * runtime is gone (the app was replaced under it) is restarted at the next
   * quiet moment, held like an update.
   */
  async checkRunningHub(): Promise<void> {
    const hub = this.#opts.hub;
    if (!hub || this.#quiet.current.phase !== "idle" || this.#opts.source.kind !== "feed") return;
    if ((await hub.role()) !== "stale") return;
    this.#opts.log?.("n-dx desktop: the hub runs from a runtime this app no longer has; it restarts at the next quiet moment");
    this.#dispatch({ type: "offer", version: this.#opts.currentVersion, job: "restart", consent: true });
  }

  /** `quitAndInstall` is under way: the hub is already stopped, so the quit is never held. */
  get installing(): boolean {
    return this.#quiet.current.phase === "installing";
  }

  /** Whether quitting now needs {@link beforeQuit}: a hold to release, or a downloaded update with the hub not yet stopped. */
  get quitNeedsWork(): boolean {
    const p = this.#quiet.current;
    if (p.phase === "installing") return false;
    return this.#stopping !== null || holdsRuns(p) || quitNeedsHubStop(this.#quiet);
  }

  /**
   * The app is quitting. Squirrel installs a downloaded update at this quit
   * whatever happens, so the app's own hub is stopped first, held and quiet;
   * when it refuses, the app quits anyway and the next launch restarts the
   * hub left running from the replaced bundle ({@link checkRunningHub}).
   * A stop the update already started is waited for, never run again; once
   * the hub stopped, the next launch is told to start it before the quit.
   * Any hold is released otherwise.
   */
  async beforeQuit(): Promise<void> {
    this.stop();
    this.#quitting = true;
    const hub = this.#opts.hub;
    const held = holdsRuns(this.#quiet.current);
    const needsStop = quitNeedsHubStop(this.#quiet);
    const inFlight = this.#stopping;
    this.#dispatch({ type: "quit" }, { runEffects: false });
    this.#question?.abort();
    if (!hub) return;
    let result: HubStopResult | null = null;
    if (inFlight) result = await inFlight;
    else if (needsStop) result = await this.#stopForQuit(hub, held);
    if (this.#settleQuit(hub, result)) return;
    await hub.release();
    // A download that finished during the awaits above: Squirrel installs it at this quit, so the hub stops now.
    if (inFlight || needsStop || !quitNeedsHubStop(this.#quiet)) return;
    if (this.#settleQuit(hub, await this.#stopForQuit(hub, false))) return;
    await hub.release();
  }

  /** The app's own hub, held and stopped for the quit; null when the hub is not the app's. */
  async #stopForQuit(hub: UpdateHub, held: boolean): Promise<HubStopResult | null> {
    const role = await hub.role();
    if (role !== "own" && role !== "stale") return null;
    if (!held) await hub.hold(QUIET_TIMING.holdTtlMs);
    return this.#stopOnce(hub);
  }

  /** Remembers the restart after a stop, or logs a refusal; true once the hub is stopped. */
  #settleQuit(hub: UpdateHub, result: HubStopResult | null): boolean {
    if (result === "stopped") {
      hub.setResumeAfterUpdate(true);
      return true;
    }
    if (result !== null && result !== "no-hub") {
      this.#opts.log?.(`n-dx desktop: the hub was not stopped before quitting (${typeof result === "string" ? result : result.failed}); it is restarted at the next launch`);
    }
    return false;
  }

  /** `ndx hub stop --for-update`, joined by any caller while one is under way. */
  #stopOnce(hub: UpdateHub): Promise<HubStopResult> {
    this.#stopping ??= hub.stopForUpdate().finally(() => {
      this.#stopping = null;
    });
    return this.#stopping;
  }

  // ── the state machine ────────────────────────────────────────────────

  #dispatch(event: QuietEvent, { runEffects = true }: { runEffects?: boolean } = {}): void {
    const { state, effects } = step(this.#quiet, event, { now: this.#now(), mode: this.#opts.getInstallMode() });
    const changed = state !== this.#quiet;
    this.#quiet = state;
    if (TICKING.has(state.current.phase) && !this.#quitting) this.#startTick();
    else this.#stopTick();
    if (changed) this.#opts.onChange?.();
    if (runEffects) for (const effect of effects) void this.#run(effect);
  }

  #startTick(): void {
    this.#tick ??= this.#timers.setInterval(() => this.#dispatch({ type: "tick" }), QUIET_TIMING.pollMs);
  }

  #stopTick(): void {
    if (this.#tick !== null) this.#timers.clear(this.#tick);
    this.#tick = null;
  }

  async #run(effect: QuietEffect): Promise<void> {
    const hub = this.#opts.hub;
    try {
      switch (effect.type) {
        case "classify":
          return this.#dispatch({ type: "classified", role: !hub ? "unknown" : (await hub.blocked()) ? "blocked" : await hub.role() });
        case "hold":
          return this.#dispatch({ type: "hold", result: hub ? await hub.hold(QUIET_TIMING.holdTtlMs) : "failed" });
        case "release":
          return void (await hub?.release());
        case "poll": {
          const live = hub ? await hub.liveWork() : null;
          return this.#dispatch(live ? { type: "live", ...live } : { type: "live-failed" });
        }
        case "ask":
          return this.#ask(effect.version, effect.reason);
        case "cancel-ask":
          this.#question?.abort();
          this.#question = null;
          return;
        case "download":
          return this.#download(effect.version);
        case "stop-hub":
          return this.#stopHub();
        case "install":
          return this.#install(effect.hubStopped);
        case "start-hub":
          hub?.setResumeAfterUpdate(false);
          return void (await hub?.start());
        case "inform":
          return this.#opts.prompts.inform(effect.message, effect.detail);
      }
    } catch (err) {
      this.#opts.log?.(`n-dx desktop: update step "${effect.type}" failed (${err instanceof Error ? err.message : String(err)})`);
    }
  }

  async #ask(version: string, reason: "install" | "busy"): Promise<void> {
    this.#question?.abort();
    const question = new AbortController();
    this.#question = question;
    const answer = await this.#opts.prompts.ask(version, reason, question.signal);
    if (this.#question === question) this.#question = null;
    if (answer !== null && !question.signal.aborted) this.#dispatch({ type: "answer", update: answer });
  }

  #download(version: string): void {
    const feed = this.#feed;
    if (!feed || feed.version !== version) {
      this.#dispatch({ type: "download-failed", message: "The update is no longer known to this app." });
      return;
    }
    try {
      this.#opts.squirrel.setFeedURL({ url: feed.url, serverType: "json" });
      this.#opts.squirrel.checkForUpdates();
    } catch (err) {
      this.#downloadFailed(err);
    }
  }

  async #stopHub(): Promise<void> {
    const result = this.#opts.hub ? await this.#stopOnce(this.#opts.hub) : ({ failed: "no hub connection" } as const);
    if (result === "stopped" || result === "no-hub") this.#dispatch({ type: "stopped", stopped: result === "stopped" });
    else if (result === "not-quiet") this.#dispatch({ type: "not-quiet" });
    else this.#dispatch({ type: "stop-failed", message: result.failed });
  }

  #install(hubStopped: boolean): void {
    // Set before quitting: the new app starts the hub the old one stopped.
    if (hubStopped) this.#opts.hub?.setResumeAfterUpdate(true);
    try {
      this.#opts.squirrel.quitAndInstall();
    } catch (err) {
      this.#dispatch({ type: "install-failed", message: err instanceof Error ? err.message : String(err) });
    }
  }

  #setChecking(on: boolean): void {
    if (on === this.#checking) return;
    this.#checking = on;
    this.#opts.onChange?.();
  }

  // ── feed and messages ─────────────────────────────────────────────────

  /**
   * What a manual check that found nothing newer says. An unsigned Mac build
   * is a preview: the feed lists signed releases only, so it cannot say a
   * newer preview does not exist, and points at the page that lists them.
   */
  async #upToDate(source: UpdateSource, feedPublished = true): Promise<void> {
    const current = this.#opts.currentVersion;
    if (source.kind === "feed" && source.install === "browser" && source.platform === "darwin") {
      await this.#opts.prompts.inform(
        feedPublished ? "No newer signed release" : "No update information is published yet",
        `You have version ${current}, an unsigned preview. Checking for updates finds signed releases only; newer previews are listed at ${DESKTOP_DOWNLOAD_PAGE}.`,
      );
      return;
    }
    await this.#opts.prompts.inform("n-dx Desktop is up to date", `You have version ${current}.`);
  }

  /** The feed's offer; null when there is none, saying why only when the user asked. */
  async #readFeed(source: UpdateSource & { kind: "feed" }, manual: boolean): Promise<UpdateOffer | null> {
    const { url, testFeed } = source;
    const fail = async (detail: string): Promise<null> => {
      this.#opts.log?.(`n-dx desktop: update check failed (${detail})`);
      if (manual) await this.#opts.prompts.inform("Could not check for updates", `${detail} Try again later.`);
      return null;
    };
    if (!allowedFeedUrl(url, { testFeed })) return fail("The update address is not on the allow-list.");
    let answer: FeedAnswer;
    try {
      answer = await this.#opts.fetchFeed(url);
    } catch (err) {
      return fail(`The update server could not be reached${describe(err)}.`);
    }
    // No feed published yet (or withdrawn): there is simply no update.
    if (answer.status === 404) {
      if (manual) await this.#upToDate(source, false);
      return null;
    }
    if (answer.status !== 200) return fail(`The update server answered HTTP ${answer.status}.`);
    const feed = parseFeed(answer.text, { testFeed });
    return feed.ok ? feed.offer : fail(`The update information could not be used: ${feed.problem}.`);
  }

  /** Windows: the browser downloads the zip parseFeed allowed; the app changes nothing. */
  async #offerInBrowser(offer: UpdateOffer, platform: UpdatePlatform): Promise<void> {
    // An unsigned Mac build can never install over itself: the download page, not the zip, and nothing held.
    const mac = platform === "darwin";
    const target = mac ? DESKTOP_DOWNLOAD_PAGE : offer.url;
    const autoChecks = this.#opts.getAutoChecks();
    this.#setChecking(true);
    const answer = await this.#opts.prompts.offer(offer, this.#opts.currentVersion, autoChecks);
    this.#setChecking(false);
    if (answer.autoChecks !== autoChecks) this.#opts.setAutoChecks(answer.autoChecks);
    if (!answer.update) return;
    if (!this.#opts.openDownload) {
      await this.#opts.prompts.inform("This copy cannot open the download", `Download version ${offer.version} from ${DOWNLOAD_PAGE}.`);
      return;
    }
    try {
      await this.#opts.openDownload(target);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.#opts.log?.(`n-dx desktop: could not open the update download (${message})`);
      await this.#opts.prompts.inform("The download could not be opened", `Download version ${offer.version} from ${DOWNLOAD_PAGE}.`);
      return;
    }
    await this.#opts.prompts.inform(
      mac ? `Version ${offer.version} is on the download page` : `Downloading version ${offer.version} in your browser`,
      mac
        ? "This copy is not signed for release, so it cannot update itself. Download the new version from the page that just opened, let any running work finish, then quit n-dx Desktop, replace it in Applications and reopen it promptly. Reopening restarts the hub from the new version. Your settings are kept."
        : "When it finishes, quit n-dx Desktop, then replace its folder with the n-dx Desktop folder from the downloaded zip. Your settings are kept. The hub and any runs keep going.",
    );
  }

  #downloadFailed(err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    this.#opts.log?.(`n-dx desktop: update download failed (${message})`);
    let reason = message || "Unknown error.";
    if (SIGNATURE_ERROR.test(message)) {
      reason = this.#opts.releaseSigned
        ? `Its signature does not match this app's developer, so nothing was installed. Please report this at ${ISSUES_PAGE}.`
        : `This copy is not signed for release, and macOS installs an update only over a copy signed by the same developer. Download it from ${DOWNLOAD_PAGE} instead.`;
    }
    this.#dispatch({ type: "download-failed", message: reason });
  }

  #onSquirrelError(error: Error): void {
    const phase = this.#quiet.current.phase;
    if (phase === "downloading") this.#downloadFailed(error);
    else if (phase === "installing") this.#dispatch({ type: "install-failed", message: error.message });
    else this.#opts.log?.(`n-dx desktop: updater error (${error.message})`);
  }

  #onNotAvailable(): void {
    if (this.#quiet.current.phase === "downloading") this.#dispatch({ type: "download-failed", message: "The update is no longer offered, so nothing was installed." });
  }

  #onDownloaded(): void {
    // Recorded whatever the phase: Squirrel installs it at the next quit.
    const version = this.#feed?.version;
    if (version) this.#dispatch({ type: "downloaded", version }, { runEffects: !this.#quitting });
  }
}

function describe(err: unknown): string {
  const code = (err as { cause?: { code?: unknown }; name?: unknown } | null)?.cause?.code ?? (err as { name?: unknown } | null)?.name;
  return typeof code === "string" && code !== "Error" && code !== "TypeError" ? ` (${code})` : "";
}

/**
 * GET the feed carrying nothing about the user: no cookies (Node's fetch keeps
 * none), no query, no redirects (the allow-list judged this address, not
 * another), a timeout, and a size cap.
 */
export async function fetchFeedText(url: string, fetchImpl: typeof fetch = fetch): Promise<FeedAnswer> {
  const res = await fetchImpl(url, {
    redirect: "error",
    headers: { accept: "application/json", "cache-control": "no-cache" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status !== 200) {
    await res.body?.cancel();
    return { status: res.status, text: "" };
  }
  const declared = Number(res.headers.get("content-length"));
  if (declared > MAX_FEED_BYTES || !res.body) {
    await res.body?.cancel();
    throw new Error(declared > MAX_FEED_BYTES ? "the feed is too large" : "the feed is empty");
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_FEED_BYTES) {
      await reader.cancel();
      throw new Error("the feed is too large");
    }
    chunks.push(value);
  }
  return { status: 200, text: Buffer.concat(chunks).toString("utf-8") };
}
