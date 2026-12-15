/**
 * Write the update feeds the app reads: `docs/public/desktop/darwin-<arch>.json`
 * and `win32-<arch>.json`, Squirrel.Mac's static JSON format, one per system
 * and architecture, each pointing at the `.zip` of the GitHub release
 * `desktop-v<version>`. The docs site serves them at `https://docs.n-dx.dev/desktop/`.
 * The Mac app hands its feed to Squirrel; the Windows app opens the zip in the
 * browser (src/shared/update-model.ts).
 *
 *   node scripts/update-feed.mjs --version=<x.y.z> [--notes=<text>] [--date=<ISO 8601>]
 *        [--platforms=darwin,win32] [--arm64=<zip>] [--x64=<zip>]
 *        [--win32-x64=<zip>] [--win32-arm64=<zip>] [--out=<dir>]
 *
 * `--platforms` limits the feeds written (both by default): a release without
 * a Windows build must not point Windows users at a missing download.
 *
 * Offering an update and withdrawing one are both this command: name the
 * version the feed should offer. See RELEASING.md.
 */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { ARCHES, artifactName } from "./package-mac-model.mjs";
import { WIN_ARCHES, winArtifactName, winTarget } from "./package-win-model.mjs";

export const RELEASE_REPO = "en-dash-consulting/n-dx";
const STRICT_VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,40})?$/;
const ARTIFACT = /^[A-Za-z0-9._-]+\.zip$/;

export const PLATFORMS = ["darwin", "win32"];

/**
 * The feed targets: the Mac's by bare architecture (`arm64`, `x64`, the keys
 * this script has always used), Windows' as `win32-<arch>`.
 */
export function feedTargets(platforms = PLATFORMS) {
  return [...(platforms.includes("darwin") ? ARCHES : []), ...(platforms.includes("win32") ? WIN_ARCHES.map(winTarget) : [])];
}

/** The release artifact a target's feed points at, by default. */
export function defaultArtifact(version, target) {
  return target.startsWith("win32-") ? winArtifactName(version, target.slice("win32-".length)) : artifactName(version, target, "zip");
}

/** The feed file for one target. */
export function feedFileName(target) {
  return target.startsWith("win32-") ? `${target}.json` : `darwin-${target}.json`;
}

/** Where the release workflow attaches `artifact` for `version`. */
export function downloadUrl(version, artifact) {
  return `https://github.com/${RELEASE_REPO}/releases/download/desktop-v${version}/${artifact}`;
}

/**
 * One architecture's feed. `currentRelease` is the version offered; its one
 * `releases` entry carries the download.
 * @param {{ version: string, artifact: string, notes: string, pubDate: string }} input
 */
export function buildFeed({ version, artifact, notes, pubDate }) {
  return {
    currentRelease: version,
    releases: [
      {
        version,
        updateTo: { version, name: `n-dx Desktop ${version}`, notes, pub_date: pubDate, url: downloadUrl(version, artifact) },
      },
    ],
  };
}

/**
 * @param {string[]} argv arguments after the script name
 * @param {{ defaultOut: string, now: Date }} env
 * @returns {{ version: string, notes: string, pubDate: string, out: string, artifacts: Record<string, string> }}
 */
export function parseFeedArgs(argv, { defaultOut, now }) {
  const values = {};
  for (const arg of argv) {
    const match = /^--(version|notes|date|out|platforms|arm64|x64|win32-x64|win32-arm64)=(.*)$/s.exec(arg);
    if (!match) {
      throw new Error(
        `Unknown option "${arg}". Options: --version=<x.y.z>, --notes=<text>, --date=<ISO 8601>, --platforms=darwin,win32, --arm64=<zip>, --x64=<zip>, --win32-x64=<zip>, --win32-arm64=<zip>, --out=<dir>`,
      );
    }
    values[match[1]] = match[2];
  }
  const platforms = values.platforms === undefined ? [...PLATFORMS] : values.platforms.split(",").map((p) => p.trim());
  if (platforms.length === 0 || platforms.some((p) => !PLATFORMS.includes(p))) throw new Error(`--platforms must list darwin and/or win32, got "${values.platforms}"`);
  const version = values.version;
  if (!version || !STRICT_VERSION.test(version)) throw new Error(`--version must be a version such as 1.2.3, got "${version ?? ""}"`);
  const date = values.date === undefined ? now : new Date(values.date);
  if (Number.isNaN(date.getTime())) throw new Error(`--date must be an ISO 8601 date, got "${values.date}"`);
  if (values.out === "") throw new Error("--out needs a directory");
  const artifacts = {};
  for (const target of feedTargets(platforms)) {
    const name = values[target] ?? defaultArtifact(version, target);
    if (!ARTIFACT.test(name)) throw new Error(`--${target} must be a .zip file name (letters, digits, ".", "_", "-"), got "${name}"`);
    if (!name.includes(version)) throw new Error(`--${target} "${name}" does not name version ${version}`);
    artifacts[target] = name;
  }
  return { version, notes: (values.notes ?? "").trim(), pubDate: date.toISOString(), out: values.out ?? defaultOut, artifacts };
}

/** Writes each target's feed atomically; returns the files written. */
export function writeFeeds({ version, notes, pubDate, out, artifacts }) {
  mkdirSync(out, { recursive: true });
  return Object.keys(artifacts).map((target) => {
    const file = join(out, feedFileName(target));
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(buildFeed({ version, artifact: artifacts[target], notes, pubDate }), null, 2)}\n`, "utf-8");
    renameSync(tmp, file);
    return file;
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
    const options = parseFeedArgs(process.argv.slice(2), { defaultOut: join(repo, "docs", "public", "desktop"), now: new Date() });
    for (const file of writeFeeds({ ...options, out: resolve(options.out) })) console.log(`wrote ${file} (offers ${options.version})`);
  } catch (err) {
    console.error(`[update-feed] ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
}
