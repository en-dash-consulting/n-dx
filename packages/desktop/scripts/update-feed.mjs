/**
 * Write the update feeds the app reads: `docs/public/desktop/darwin-<arch>.json`,
 * Squirrel.Mac's static JSON format, one per architecture, each pointing at the
 * `.zip` of the GitHub release `desktop-v<version>`. The docs site serves them
 * at `https://docs.n-dx.dev/desktop/`.
 *
 *   node scripts/update-feed.mjs --version=<x.y.z> [--notes=<text>] [--date=<ISO 8601>]
 *        [--arm64=<artifact.zip>] [--x64=<artifact.zip>] [--out=<dir>]
 *
 * Offering an update and withdrawing one are both this command: name the
 * version the feed should offer. See RELEASING.md.
 */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { ARCHES, artifactName } from "./package-mac-model.mjs";

export const RELEASE_REPO = "en-dash-consulting/n-dx";
const STRICT_VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,40})?$/;
const ARTIFACT = /^[A-Za-z0-9._-]+\.zip$/;

/** The feed file for one architecture. */
export function feedFileName(arch) {
  return `darwin-${arch}.json`;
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
    const match = /^--(version|notes|date|out|arm64|x64)=(.*)$/s.exec(arg);
    if (!match) throw new Error(`Unknown option "${arg}". Options: --version=<x.y.z>, --notes=<text>, --date=<ISO 8601>, --arm64=<zip>, --x64=<zip>, --out=<dir>`);
    values[match[1]] = match[2];
  }
  const version = values.version;
  if (!version || !STRICT_VERSION.test(version)) throw new Error(`--version must be a version such as 1.2.3, got "${version ?? ""}"`);
  const date = values.date === undefined ? now : new Date(values.date);
  if (Number.isNaN(date.getTime())) throw new Error(`--date must be an ISO 8601 date, got "${values.date}"`);
  if (values.out === "") throw new Error("--out needs a directory");
  const artifacts = {};
  for (const arch of ARCHES) {
    const name = values[arch] ?? artifactName(version, arch, "zip");
    if (!ARTIFACT.test(name)) throw new Error(`--${arch} must be a .zip file name (letters, digits, ".", "_", "-"), got "${name}"`);
    if (!name.includes(version)) throw new Error(`--${arch} "${name}" does not name version ${version}`);
    artifacts[arch] = name;
  }
  return { version, notes: (values.notes ?? "").trim(), pubDate: date.toISOString(), out: values.out ?? defaultOut, artifacts };
}

/** Writes both feeds atomically; returns the files written. */
export function writeFeeds({ version, notes, pubDate, out, artifacts }) {
  mkdirSync(out, { recursive: true });
  return ARCHES.map((arch) => {
    const file = join(out, feedFileName(arch));
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(buildFeed({ version, artifact: artifacts[arch], notes, pubDate }), null, 2)}\n`, "utf-8");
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
