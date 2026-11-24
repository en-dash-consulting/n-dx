/**
 * Release names, read and ordered one way across rex.
 *
 * `plannedRelease` and `shippedIn` are free text. Change selection orders
 * changes by them, the stale-release-plan rule compares them, and the product
 * report groups by them; each reads a name through this module, so a
 * `<package>@x.y.z` name means the same release everywhere.
 *
 * The web viewer keeps its own copy (`packages/web/src/viewer/views/product-model.ts`):
 * it runs in the browser and cannot import rex at run time.
 *
 * @module rex/schema/release
 */

/** The version a release name carries: `@n-dx/core@v0.8.0` → `0.8.0`. A leading `<package>@` and `v` are dropped. */
export function releaseVersion(release: string): string {
  const name = release.trim();
  return name.slice(name.lastIndexOf("@") + 1).replace(/^v/i, "");
}

/**
 * Whether a release name is a version: dotted numbers (`0.10.0`, `1.2`),
 * optionally a `-` prerelease, after {@link releaseVersion}. `next`, a
 * codename or a quarter (`2026-Q4`) is not.
 */
export function isVersionRelease(release: string): boolean {
  return /^\d+(?:\.\d+)+(?:-[0-9A-Za-z.-]+)?$/.test(releaseVersion(release));
}

/** Whether two names are the same release, ignoring a `<package>@` or `v` prefix and case. */
export function sameRelease(a: string, b: string): boolean {
  return releaseVersion(a).toLowerCase() === releaseVersion(b).toLowerCase();
}

/**
 * Nearest release first; absent last. Compares dot-separated parts numerically
 * where both are numbers, ignores a leading `v` or `<package>@`, and orders a
 * prerelease (`1.0.0-rc.1`) before its release.
 */
export function compareReleases(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  const [coreA, preA] = splitRelease(a);
  const [coreB, preB] = splitRelease(b);
  return compareParts(coreA, coreB) || (preA === preB ? 0 : !preA ? 1 : !preB ? -1 : compareParts(preA, preB));
}

function splitRelease(release: string): [string, string] {
  const bare = releaseVersion(release);
  const dash = bare.indexOf("-");
  return dash < 0 ? [bare, ""] : [bare.slice(0, dash), bare.slice(dash + 1)];
}

function compareParts(a: string, b: string): number {
  const pa = a.split(".");
  const pb = b.split(".");
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    const diff = pa[i].localeCompare(pb[i], undefined, { numeric: true });
    if (diff !== 0) return diff;
  }
  return 0;
}
