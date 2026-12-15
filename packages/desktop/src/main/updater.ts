/**
 * Asks before updating.
 *
 * Squirrel.Mac installs whatever it has downloaded the next time the app
 * quits, whatever the user chose, so it is never asked to look on its own. The
 * app reads the feed itself, compares versions and asks; only "Update" hands
 * the feed to Squirrel (`checkForUpdates()` checks and downloads). Once
 * downloaded it asks to restart. Nothing here quits or restarts the app
 * without that answer.
 *
 * Automatic checks (shortly after launch, then daily, packaged builds only,
 * while the user leaves them on) are quiet when they fail. A check from the
 * menu always answers.
 *
 * On Windows (`install: "browser"`) there is no Squirrel to hand the feed to:
 * "Update" opens the release's zip, already checked against the allow-list,
 * in the browser, and says how to replace the app. Nothing is downloaded or
 * replaced by the app itself, so no signature check is needed here; Windows
 * checks the signature of the copy the user opens.
 *
 * No Electron import: desktop.ts passes in `autoUpdater`, `shell.openExternal`
 * and the dialogs, so tests drive the whole flow.
 */

import {
  MAX_FEED_BYTES,
  allowedFeedUrl,
  isNewerVersion,
  parseFeed,
  type UpdateOffer,
  type UpdateSource,
} from "../shared/update-model.js";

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
  offer(offer: UpdateOffer, current: string, autoChecks: boolean): Promise<OfferAnswer>;
  /** True: restart now. */
  ready(version: string): Promise<boolean>;
  inform(message: string, detail?: string): Promise<void>;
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
  getAutoChecks(): boolean;
  setAutoChecks(on: boolean): void;
  /** Called whenever {@link Updater.phase} changes, to refresh the menu. */
  onChange?(): void;
  log?(line: string): void;
  timers?: Timers;
}

export type UpdatePhase = "idle" | "checking" | "offered" | "downloading" | "ready";

const NODE_TIMERS: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clear: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

const SIGNATURE_ERROR = /code ?sign|signature|designated requirement/i;

export class Updater {
  readonly #opts: UpdaterOptions;
  readonly #timers: Timers;
  #phase: UpdatePhase = "idle";
  #version: string | null = null;
  #handles: unknown[] = [];

  constructor(opts: UpdaterOptions) {
    this.#opts = opts;
    this.#timers = opts.timers ?? NODE_TIMERS;
    opts.squirrel.on("error", (error) => this.#onSquirrelError(error));
    opts.squirrel.on("update-not-available", () => this.#onNotAvailable());
    opts.squirrel.on("update-downloaded", () => this.#onDownloaded());
  }

  get phase(): UpdatePhase {
    return this.#phase;
  }

  /** The version being downloaded or ready to install. */
  get version(): string | null {
    return this.#version;
  }

  /** Whether this copy reads a feed at all (false in a source checkout). */
  get available(): boolean {
    return this.#opts.source.kind === "feed";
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
  }

  /** "Check for Updates…" (`manual`), or a scheduled check that stays quiet unless it finds something. */
  async check({ manual }: { manual: boolean }): Promise<void> {
    if (this.#phase === "ready") {
      if (manual) await this.#askRestart();
      return;
    }
    if (this.#phase === "downloading") {
      if (manual) await this.#opts.prompts.inform(`Downloading version ${this.#version}…`, "You will be asked to restart once it is ready.");
      return;
    }
    if (this.#phase !== "idle") return;
    const source = this.#opts.source;
    if (source.kind !== "feed") {
      if (manual) await this.#opts.prompts.inform("Updates are not available", source.reason);
      return;
    }
    if (!manual && !this.#opts.getAutoChecks()) return;

    this.#setPhase("checking");
    const offer = await this.#readFeed(source.url, source.testFeed, manual);
    if (!offer) {
      this.#setPhase("idle");
      return;
    }
    if (!isNewerVersion(offer.version, this.#opts.currentVersion)) {
      this.#setPhase("idle");
      if (manual) await this.#upToDate();
      return;
    }

    this.#setPhase("offered");
    const autoChecks = this.#opts.getAutoChecks();
    const answer = await this.#opts.prompts.offer(offer, this.#opts.currentVersion, autoChecks);
    if (answer.autoChecks !== autoChecks) this.#opts.setAutoChecks(answer.autoChecks);
    if (!answer.update) {
      this.#setPhase("idle");
      return;
    }
    if (source.install === "browser") await this.#openInBrowser(offer);
    else await this.#download(offer, source.url, source.testFeed);
  }

  /** "Restart to Update": the user's own action, and the only path to `quitAndInstall`. */
  restartToUpdate(): void {
    if (this.#phase === "ready") this.#opts.squirrel.quitAndInstall();
  }

  // ── internals ─────────────────────────────────────────────────────────

  #setPhase(phase: UpdatePhase): void {
    if (phase === this.#phase) return;
    this.#phase = phase;
    this.#opts.onChange?.();
  }

  async #upToDate(): Promise<void> {
    await this.#opts.prompts.inform("n-dx Desktop is up to date", `You have version ${this.#opts.currentVersion}.`);
  }

  /** The feed's offer; null when there is none, saying why only when the user asked. */
  async #readFeed(url: string, testFeed: boolean, manual: boolean): Promise<UpdateOffer | null> {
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
      if (manual) await this.#upToDate();
      return null;
    }
    if (answer.status !== 200) return fail(`The update server answered HTTP ${answer.status}.`);
    const feed = parseFeed(answer.text, { testFeed });
    return feed.ok ? feed.offer : fail(`The update information could not be used: ${feed.problem}.`);
  }

  async #download(offer: UpdateOffer, url: string, testFeed: boolean): Promise<void> {
    // A local feed is for trying the flow up to the point macOS requires a signature.
    if (!this.#opts.releaseSigned && !testFeed) {
      this.#setPhase("idle");
      await this.#unsigned(offer.version);
      return;
    }
    this.#version = offer.version;
    this.#setPhase("downloading");
    try {
      this.#opts.squirrel.setFeedURL({ url, serverType: "json" });
      this.#opts.squirrel.checkForUpdates();
    } catch (err) {
      await this.#downloadFailed(err);
    }
  }

  /** Windows: the browser downloads the zip parseFeed allowed; the app changes nothing. */
  async #openInBrowser(offer: UpdateOffer): Promise<void> {
    this.#setPhase("idle");
    if (!this.#opts.openDownload) {
      await this.#opts.prompts.inform("This copy cannot open the download", `Download version ${offer.version} from ${DOWNLOAD_PAGE}.`);
      return;
    }
    try {
      await this.#opts.openDownload(offer.url);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.#opts.log?.(`n-dx desktop: could not open the update download (${message})`);
      await this.#opts.prompts.inform("The download could not be opened", `Download version ${offer.version} from ${DOWNLOAD_PAGE}.`);
      return;
    }
    await this.#opts.prompts.inform(
      `Downloading version ${offer.version} in your browser`,
      "When it finishes, quit n-dx Desktop, then replace its folder with the n-dx Desktop folder from the downloaded zip. Your settings are kept. The hub and any runs keep going.",
    );
  }

  async #unsigned(version: string | null): Promise<void> {
    await this.#opts.prompts.inform(
      "This copy cannot install updates",
      `It is not signed for release, and macOS installs an update only over a copy signed by the same developer. ${version ? `Download version ${version}` : "Download the new version"} from ${DOWNLOAD_PAGE} instead.`,
    );
  }

  /** A release-signed copy refused the update: its signature is not this app's developer's. No download link, since the file cannot be trusted. */
  async #signatureRejected(): Promise<void> {
    await this.#opts.prompts.inform(
      "The update was not installed",
      `Its signature does not match this app's developer. Nothing was changed. Please report this at ${ISSUES_PAGE}.`,
    );
  }

  async #downloadFailed(err: unknown): Promise<void> {
    const version = this.#version;
    this.#version = null;
    this.#setPhase("idle");
    const message = err instanceof Error ? err.message : String(err);
    this.#opts.log?.(`n-dx desktop: update download failed (${message})`);
    if (SIGNATURE_ERROR.test(message)) {
      if (this.#opts.releaseSigned) await this.#signatureRejected();
      else await this.#unsigned(version);
    } else await this.#opts.prompts.inform("The update could not be downloaded", `${message || "Unknown error."} Try again later.`);
  }

  #onSquirrelError(error: Error): void {
    if (this.#phase === "downloading") void this.#downloadFailed(error);
    else this.#opts.log?.(`n-dx desktop: updater error (${error.message})`);
  }

  #onNotAvailable(): void {
    if (this.#phase !== "downloading") return;
    this.#version = null;
    this.#setPhase("idle");
    void this.#opts.prompts.inform("The update is no longer offered", "Nothing was installed.");
  }

  #onDownloaded(): void {
    if (this.#phase !== "downloading") return;
    this.#setPhase("ready");
    void this.#askRestart();
  }

  async #askRestart(): Promise<void> {
    const version = this.#version;
    if (version && (await this.#opts.prompts.ready(version))) this.restartToUpdate();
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
