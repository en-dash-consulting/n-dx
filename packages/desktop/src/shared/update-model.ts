/**
 * App updates: where the feed is, which addresses are allowed, and what a feed
 * may say. Pure; `src/main/updater.ts` does the fetching, asking and Squirrel.
 *
 * The feed is Squirrel.Mac's static JSON (`serverType: "json"`) on the docs
 * site, one file per system and architecture (`darwin-arm64.json`,
 * `win32-x64.json`, …), written by `scripts/update-feed.mjs`.
 *
 * How an accepted update is installed depends on the build: a release-signed
 * Mac build (or an unsigned one reading a test feed) lets Squirrel download it
 * and install it on restart; an unsigned Mac build, which Squirrel could never
 * update, opens the download page in the browser; on Windows, which has no
 * Squirrel installer to update (no new dependency), the browser downloads the
 * release's zip and the user replaces the app with it. The feed is
 * untrusted data: every field is checked here, and its text is only ever shown
 * as plain text.
 *
 * Allow-list: feeds come from `https://docs.n-dx.dev/desktop/`, downloads from
 * this repository's `desktop-v<version>` GitHub releases. A build that is not
 * release-signed may instead read a loopback feed named by
 * {@link UPDATE_FEED_ENV}, for testing; a release-signed build ignores it.
 */

import { compareVersions, parseVersion } from "./setup-model.js";

export const UPDATE_FEED_HOST = "docs.n-dx.dev";
export const RELEASE_REPO = "en-dash-consulting/n-dx";
export const UPDATE_FEED_ENV = "NDX_DESKTOP_UPDATE_FEED";
const DOWNLOAD_SITE = "https://docs.n-dx.dev";
export const UPDATE_ARCHES = ["arm64", "x64"] as const;
export type UpdateArch = (typeof UPDATE_ARCHES)[number];
export const UPDATE_PLATFORMS = ["darwin", "win32"] as const;
export type UpdatePlatform = (typeof UPDATE_PLATFORMS)[number];
/** `squirrel`: Squirrel.Mac downloads and installs. `browser`: the release zip opens in the browser. */
export type UpdateInstall = "squirrel" | "browser";

/** A feed larger than this is refused unread; the real one is well under 2 KiB. */
export const MAX_FEED_BYTES = 64 * 1024;
const MAX_RELEASES = 100;
const MAX_NAME = 200;
const MAX_NOTES = 4000;

const STRICT_VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,40})?$/;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function feedUrl(arch: UpdateArch, platform: UpdatePlatform = "darwin"): string {
  return `https://${UPDATE_FEED_HOST}/desktop/${platform}-${arch}.json`;
}

export function isUpdatePlatform(value: string): value is UpdatePlatform {
  return (UPDATE_PLATFORMS as readonly string[]).includes(value);
}

/**
 * Squirrel.Mac installs an update only over a copy signed like the running app,
 * so a Mac build gets it only when release-signed or reading a local test feed;
 * an ad-hoc (preview) Mac build, like Windows, sends the user to the browser.
 */
export function installMethod(platform: UpdatePlatform, { releaseSigned, testFeed }: { releaseSigned: boolean; testFeed: boolean }): UpdateInstall {
  return platform === "darwin" && (releaseSigned || testFeed) ? "squirrel" : "browser";
}

/** Whether `source` installs an accepted update through Squirrel, the only path where the install mode applies. */
export function installsWithSquirrel(source: UpdateSource): boolean {
  return source.kind === "feed" && source.install === "squirrel";
}

/** Where an unsigned Mac build sends the user for a new version. */
export const DESKTOP_DOWNLOAD_PAGE = `https://${UPDATE_FEED_HOST}/desktop/`;

export function releaseTag(version: string): string {
  return `desktop-v${version}`;
}

export function isUpdateArch(value: string): value is UpdateArch {
  return (UPDATE_ARCHES as readonly string[]).includes(value);
}

/** `1.2.3` or `1.2.3-beta.1` and nothing around it. */
export function isStrictVersion(value: unknown): value is string {
  return typeof value === "string" && STRICT_VERSION.test(value);
}

/** Whether `candidate` is a newer version than `current`; false when either is not a strict version. */
export function isNewerVersion(candidate: string, current: string): boolean {
  if (!isStrictVersion(candidate) || !isStrictVersion(current)) return false;
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  return a !== null && b !== null && compareVersions(a, b) > 0;
}

function parseUrl(raw: unknown): URL | null {
  if (typeof raw !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  // User info disguises where a URL goes; a query or fragment has no place in either address.
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return null;
  return url;
}

function isLoopbackHttp(url: URL): boolean {
  return (url.protocol === "http:" || url.protocol === "https:") && LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * Whether the app may read an update feed at `raw`: `https://docs.n-dx.dev/desktop/<darwin|win32>-<arch>.json`
 * on the default port, or with `testFeed`, any http(s) address on this machine.
 */
export function allowedFeedUrl(raw: unknown, { testFeed = false }: { testFeed?: boolean } = {}): boolean {
  const url = parseUrl(raw);
  if (!url) return false;
  if (testFeed && isLoopbackHttp(url)) return true;
  return url.protocol === "https:" && url.port === "" && url.hostname === UPDATE_FEED_HOST && /^\/desktop\/(?:darwin|win32)-(?:arm64|x64)\.json$/.test(url.pathname);
}

/**
 * Whether Squirrel (or, on Windows, the browser) may be pointed at a download at `raw`: a `.zip` asset of this
 * repository's `desktop-v<version>` release, over https on the default port, or
 * with `testFeed`, a `.zip` on this machine.
 */
export function allowedDownloadUrl(raw: unknown, version: string, { testFeed = false }: { testFeed?: boolean } = {}): boolean {
  const url = parseUrl(raw);
  if (!url || !url.pathname.endsWith(".zip")) return false;
  if (testFeed && isLoopbackHttp(url)) return true;
  if (url.protocol !== "https:" || url.port !== "" || url.hostname !== "github.com") return false;
  const prefix = `/${RELEASE_REPO}/releases/download/${releaseTag(version)}/`;
  return url.pathname.startsWith(prefix) && /^[A-Za-z0-9._-]+\.zip$/.test(url.pathname.slice(prefix.length));
}

export type UpdateSource =
  | { kind: "feed"; url: string; testFeed: boolean; install: UpdateInstall; platform: UpdatePlatform }
  /** This copy cannot check: `reason` says why, for a check the user asked for. */
  | { kind: "unavailable"; reason: string };

export interface UpdateSourceInput {
  isPackaged: boolean;
  releaseSigned: boolean;
  arch: string;
  /** `process.platform`; macOS when omitted. */
  platform?: string;
  /** Only {@link UPDATE_FEED_ENV} is read. */
  env: Record<string, string | undefined>;
}

/** Where this copy of the app reads its feed, or why it reads none. */
export function updateSource({ isPackaged, releaseSigned, arch, platform = "darwin", env }: UpdateSourceInput): UpdateSource {
  if (!isPackaged) return { kind: "unavailable", reason: "This copy runs from a source checkout. Update it with git, not from the app." };
  if (!isUpdatePlatform(platform)) return { kind: "unavailable", reason: `There are no app updates for this system (${platform}) yet. Download new versions from ${DOWNLOAD_SITE}.` };
  if (!isUpdateArch(arch)) return { kind: "unavailable", reason: `There are no updates for this architecture (${arch}).` };
  const override = env[UPDATE_FEED_ENV];
  if (override && !releaseSigned) {
    return allowedFeedUrl(override, { testFeed: true })
      ? { kind: "feed", url: override, testFeed: true, install: installMethod(platform, { releaseSigned, testFeed: true }), platform }
      : { kind: "unavailable", reason: `${UPDATE_FEED_ENV} must be an http address on this machine, without a query.` };
  }
  return { kind: "feed", url: feedUrl(arch, platform), testFeed: false, install: installMethod(platform, { releaseSigned, testFeed: false }), platform };
}

/** Whether the app's generated `package.json` marks a release-signed build (set by `scripts/package-mac.mjs` or `package-win.mjs`). */
export function isReleaseSignedManifest(manifest: unknown): boolean {
  const marker = (manifest as { ndxDesktop?: { releaseSigned?: unknown } } | null)?.ndxDesktop;
  return typeof marker === "object" && marker !== null && marker.releaseSigned === true;
}

export interface UpdateOffer {
  version: string;
  /** Plain text, single line. */
  name: string;
  /** Plain text; may hold line breaks. */
  notes: string;
  /** ISO 8601, or null when the feed gave no usable date. */
  pubDate: string | null;
  url: string;
}

export type FeedResult = { ok: true; offer: UpdateOffer } | { ok: false; problem: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Text without control characters (line breaks and tabs kept when `multiline`), trimmed and capped. */
function plainText(value: unknown, max: number, multiline: boolean): string {
  if (typeof value !== "string") return "";
  let out = "";
  for (const ch of value.replace(/\r\n?/g, "\n")) {
    const code = ch.codePointAt(0) ?? 0;
    if (multiline && (ch === "\n" || ch === "\t")) out += ch;
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) out += multiline ? "" : " ";
    else if (!isHiddenFormat(code)) out += ch;
  }
  const text = out.trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Line and paragraph separators, and the bidirectional embedding, override and isolate controls that can disguise text. */
function isHiddenFormat(code: number): boolean {
  return code === 0x2028 || code === 0x2029 || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
}

/**
 * The offer in a feed: the `releases` entry whose version is `currentRelease`.
 * Anything missing, mistyped, or pointing outside the allow-list makes the
 * whole feed unusable.
 */
export function parseFeed(text: string, { testFeed = false }: { testFeed?: boolean } = {}): FeedResult {
  if (text.length > MAX_FEED_BYTES) return { ok: false, problem: "the feed is too large" };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, problem: "the feed is not JSON" };
  }
  if (!isRecord(data)) return { ok: false, problem: "the feed is not a JSON object" };
  const version = data.currentRelease;
  if (!isStrictVersion(version)) return { ok: false, problem: "currentRelease is not a version" };
  if (!Array.isArray(data.releases) || data.releases.length === 0 || data.releases.length > MAX_RELEASES) {
    return { ok: false, problem: "releases is not a list of releases" };
  }
  const release = data.releases.find((r): r is Record<string, unknown> => isRecord(r) && r.version === version);
  if (!release) return { ok: false, problem: `no release is listed for ${version}` };
  const to = release.updateTo;
  if (!isRecord(to) || to.version !== version) return { ok: false, problem: `the release for ${version} has no matching updateTo` };
  if (!allowedDownloadUrl(to.url, version, { testFeed })) return { ok: false, problem: "the download address is not allowed" };
  const date = typeof to.pub_date === "string" ? new Date(to.pub_date) : null;
  return {
    ok: true,
    offer: {
      version,
      name: plainText(to.name, MAX_NAME, false) || `n-dx Desktop ${version}`,
      notes: plainText(to.notes, MAX_NOTES, true),
      pubDate: date && !Number.isNaN(date.getTime()) ? date.toISOString() : null,
      url: to.url as string,
    },
  };
}
