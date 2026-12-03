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

/** The package a release name is scoped to: `@n-dx/core@0.8.0` → `@n-dx/core`, lower-cased; `undefined` for a bare version. */
export function releasePackage(release: string): string | undefined {
  const name = release.trim();
  const at = name.lastIndexOf("@");
  return at > 0 ? name.slice(0, at).toLowerCase() : undefined;
}

/**
 * Whether two names can belong to one package's releases: either is bare, or
 * both name the same package. In a repo whose packages are versioned
 * independently, `@acme/api@2.0.0` says nothing about `@acme/ui@2.0.0`.
 */
export function sameReleaseLine(a: string, b: string): boolean {
  const packageA = releasePackage(a);
  const packageB = releasePackage(b);
  return packageA === undefined || packageB === undefined || packageA === packageB;
}

/**
 * Whether two names are the same release, ignoring a `v` prefix and case. A
 * `<package>@` prefix must match when both names carry one
 * ({@link sameReleaseLine}). Two versions match when {@link compareReleases}
 * calls them equal, so `0.10` is the release `0.10.0`.
 */
export function sameRelease(a: string, b: string): boolean {
  if (!sameReleaseLine(a, b)) return false;
  const lowerA = a.toLowerCase();
  const lowerB = b.toLowerCase();
  if (isVersionRelease(lowerA) && isVersionRelease(lowerB)) return compareReleases(lowerA, lowerB) === 0;
  return releaseVersion(lowerA) === releaseVersion(lowerB);
}

/**
 * Nearest release first; absent last. Compares dot-separated parts numerically
 * where both are numbers, ignores a leading `v` or `<package>@`, and orders a
 * prerelease (`1.0.0-rc.1`) before its release. A numeric core missing parts
 * reads them as 0, so `1.2` is `1.2.0` and comes after `1.2.0-rc.1`, as the
 * web viewer's copy orders them.
 */
export function compareReleases(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  const [coreA, preA] = splitRelease(a);
  const [coreB, preB] = splitRelease(b);
  const padCore = NUMERIC_CORE.test(coreA) && NUMERIC_CORE.test(coreB);
  return compareParts(coreA, coreB, padCore) || (preA === preB ? 0 : !preA ? 1 : !preB ? -1 : compareParts(preA, preB, false));
}

/** A version core: dotted numbers and nothing else. */
const NUMERIC_CORE = /^\d+(?:\.\d+)*$/;

function splitRelease(release: string): [string, string] {
  const bare = releaseVersion(release);
  const dash = bare.indexOf("-");
  return dash < 0 ? [bare, ""] : [bare.slice(0, dash), bare.slice(dash + 1)];
}

/**
 * Compare dot-separated parts. With `pad`, a missing part reads as `0` (a
 * version core); without it, the shorter list sorts first (a prerelease, where
 * semver ranks fewer identifiers lower).
 */
function compareParts(a: string, b: string, pad: boolean): number {
  const pa = a.split(".");
  const pb = b.split(".");
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pad) {
      const diff = Number(pa[i] ?? 0) - Number(pb[i] ?? 0);
      if (diff !== 0) return diff;
      continue;
    }
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    const diff = pa[i].localeCompare(pb[i], undefined, { numeric: true });
    if (diff !== 0) return diff;
  }
  return 0;
}
