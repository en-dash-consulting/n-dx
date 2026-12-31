/**
 * Coverage floors against a suite's coverage-summary.json, for the nightly
 * Test health workflow (.github/workflows/test-health.yml). Pure: the caller
 * reads the files and the vitest config; scripts/coverage-floors.mjs does.
 *
 * A suite's floors are its vitest `test.coverage.thresholds`. A package sets
 * them for its whole report (`{ statements, branches, functions, lines }`);
 * root sets them per glob (`{ "packages/core/**": { … } }`), and a glob's
 * numbers are the covered/total of the files under it, never the report's
 * total, which also counts files the glob leaves out (root's scripts/).
 */

export const METRICS = ["statements", "branches", "functions", "lines"];

/** Floors as scopes: `[{ scope: "all" | <glob>, floors: { metric: number } }]`. */
export function floorScopes(thresholds) {
  if (!thresholds || typeof thresholds !== "object") return [];
  const metricsOf = (obj) => Object.fromEntries(METRICS.filter((m) => typeof obj[m] === "number").map((m) => [m, obj[m]]));
  const scopes = [];
  const whole = metricsOf(thresholds);
  if (Object.keys(whole).length > 0) scopes.push({ scope: "all", floors: whole });
  for (const [key, value] of Object.entries(thresholds)) {
    if (METRICS.includes(key) || !value || typeof value !== "object") continue;
    const floors = metricsOf(value);
    if (Object.keys(floors).length > 0) scopes.push({ scope: key, floors });
  }
  return scopes;
}

/** A glob (`**`, `*`, `?`, `{a,b}`) as an anchored RegExp over `/`-separated paths. */
export function globToRegExp(glob) {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      // `**/` matches zero or more whole directories; a trailing `**` matches the rest.
      if (glob[i + 2] === "/") {
        out += "(?:.*/)?";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else if (c === "{") {
      const end = glob.indexOf("}", i);
      if (end < 0) throw new Error(`unclosed { in glob ${glob}`);
      out += `(?:${glob.slice(i + 1, end).split(",").map((p) => globToRegExp(p).source.slice(1, -1)).join("|")})`;
      i = end;
    } else out += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

const toPosix = (path) => path.replace(/\\/g, "/");

/** `{ metric: { covered, total } }` for a scope of a summary; null when no file falls in it. */
function countsFor(summary, scope, root) {
  if (scope === "all") {
    if (!summary.total) return null;
    return Object.fromEntries(METRICS.map((m) => [m, { covered: summary.total[m]?.covered ?? 0, total: summary.total[m]?.total ?? 0 }]));
  }
  const pattern = globToRegExp(scope);
  const base = `${toPosix(root).replace(/\/+$/, "")}/`;
  const counts = Object.fromEntries(METRICS.map((m) => [m, { covered: 0, total: 0 }]));
  let files = 0;
  for (const [file, entry] of Object.entries(summary)) {
    if (file === "total") continue;
    const posix = toPosix(file);
    const rel = posix.startsWith(base) ? posix.slice(base.length) : posix;
    if (!pattern.test(rel)) continue;
    files++;
    for (const m of METRICS) {
      counts[m].covered += entry[m]?.covered ?? 0;
      counts[m].total += entry[m]?.total ?? 0;
    }
  }
  return files > 0 ? counts : null;
}

/** Percentage as istanbul reports it: 100 when there is nothing to cover. */
const percent = ({ covered, total }) => (total === 0 ? 100 : (covered * 100) / total);
const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Each scope's floors, actual numbers and the metrics below. A positive floor
 * is a minimum percentage; a negative one, as in vitest, is the most
 * uncovered items allowed. A scope no file of the summary falls in is
 * `measured: false`: no numbers is not the same as fine.
 *
 * @returns {{ scope: string, floors: object, measured: boolean, actual: object|null, below: { metric: string, actual: number, floor: number }[] }[]}
 */
export function measureScopes(thresholds, summary, root) {
  return floorScopes(thresholds).map(({ scope, floors }) => {
    const counts = countsFor(summary, scope, root);
    if (!counts) return { scope, floors, measured: false, actual: null, below: [] };
    const actual = Object.fromEntries(METRICS.map((m) => [m, round2(percent(counts[m]))]));
    const below = [];
    for (const [metric, floor] of Object.entries(floors)) {
      const c = counts[metric];
      const fails = floor < 0 ? c.total - c.covered > -floor : percent(c) < floor;
      if (fails) below.push({ metric, actual: floor < 0 ? c.total - c.covered : actual[metric], floor });
    }
    return { scope, floors, measured: true, actual, below };
  });
}

// Vitest's end-of-run lines for failing tests, files or unhandled errors.
const FAILED_TESTS = [/^\s*Test Files\s+\d+ failed/m, /^\s*Tests\s+\d+ failed/m, /^\s*Errors?\s+\d+ errors?/m];
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

/**
 * Whether a suite's tests passed, apart from its floors. Vitest exits non-zero
 * for a failing test and for a floor alike, so a failed suite counts as a test
 * failure when its log shows one, or when no floor explains the exit.
 *
 * @param {{ ran: boolean, passed: boolean, log: string, belowFloor: boolean }} run
 * @returns {"passed" | "failed" | "not-run"}
 */
export function testsOutcome({ ran, passed, log, belowFloor }) {
  if (!ran) return "not-run";
  if (passed) return "passed";
  const text = (log ?? "").replace(ANSI, "");
  if (FAILED_TESTS.some((re) => re.test(text))) return "failed";
  return belowFloor ? "passed" : "failed";
}

/**
 * The record scripts/coverage-floors.mjs writes for one suite. `summary` is
 * null when no coverage-summary.json from this run exists; the suite is then
 * `measured: false` with `reason`, never reported as fine.
 */
export function suiteCoverage({ suite, sha, thresholds, summary, summaryRoot, run, missingReason }) {
  const scopes = summary ? measureScopes(thresholds, summary, summaryRoot) : floorScopes(thresholds).map(({ scope, floors }) => ({ scope, floors, measured: false, actual: null, below: [] }));
  const measured = summary !== null && scopes.length > 0 && scopes.every((s) => s.measured);
  const belowFloor = scopes.some((s) => s.below.length > 0);
  let reason = null;
  if (!summary) reason = missingReason ?? "no coverage summary";
  else if (scopes.length === 0) reason = "no coverage floor in its vitest config";
  else if (!measured) reason = `no file under ${scopes.filter((s) => !s.measured).map((s) => s.scope).join(", ")}`;
  return {
    suite,
    sha,
    measured,
    reason,
    tests: testsOutcome({ ...run, belowFloor }),
    scopes,
  };
}
