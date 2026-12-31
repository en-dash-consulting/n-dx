/**
 * Writes one JSON file per suite after `run-all-tests.mjs <suites> --coverage`:
 * its floors, its numbers, which are below, and whether its tests passed. The
 * nightly Test health workflow (.github/workflows/test-health.yml) runs it
 * after the coverage run, also when that run failed, and uploads the files.
 *
 * Floors come from each suite's own vitest config (`test.coverage.thresholds`
 * via vitest's resolveConfig), never from a log. Numbers come from the
 * coverage-summary.json the run wrote; one older than `--since` is from an
 * earlier run (coverage/ is gitignored and outlives a run) and does not count.
 * A suite without a summary from this run is written as not measured.
 *
 * Usage:
 *   node scripts/coverage-floors.mjs <suite,...|all> --out <dir> --since <epoch ms> [--sha <commit>]
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveConfig } from "vitest/node";
import { suiteCoverage } from "./lib/coverage-floors.mjs";
import { ROOT_LABEL, resolveLabels } from "./lib/select-suites.mjs";
import { readWorkspaceManifests } from "./lib/workspace-manifests.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const RESULTS = join(ROOT, ".test-logs", "results.json");

function parseArgs(argv) {
  const opts = { suites: null, out: null, since: null, sha: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out") opts.out = argv[++i];
    // Digits only: Number("") is 0, which would accept any old summary.
    else if (arg === "--since") opts.since = /^\d+$/.test(argv[i + 1] ?? "") ? Number(argv[++i]) : NaN;
    else if (arg === "--sha") opts.sha = argv[++i];
    else if (!opts.suites) opts.suites = arg;
    else throw new Error(`unexpected argument ${arg}`);
  }
  if (!opts.suites || !opts.out || !Number.isFinite(opts.since)) {
    throw new Error("usage: node scripts/coverage-floors.mjs <suite,...|all> --out <dir> --since <epoch ms> [--sha <commit>]");
  }
  return opts;
}

/** The file's text when it was written at or after `since`, else null with why. */
function readFresh(path, since) {
  if (!existsSync(path)) return { text: null, why: "no coverage summary" };
  if (statSync(path).mtimeMs < since) return { text: null, why: "coverage summary is from an earlier run" };
  return { text: readFileSync(path, "utf-8"), why: null };
}

/** `{ suite: { passed, log } }` from the runner's results file of this run. */
function runResults(since) {
  const { text } = readFresh(RESULTS, since);
  if (!text) return {};
  try {
    return Object.fromEntries(JSON.parse(text).suites.map((s) => [s.suite, s]));
  } catch (err) {
    // Every suite is then reported as not run, which the report shows.
    console.warn(`${RESULTS} is unreadable (${err.message}); every suite counts as not run`);
    return {};
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const resolved = resolveLabels([opts.suites], readWorkspaceManifests(ROOT));
  if (!resolved.labels) throw new Error(`unknown suite(s): ${resolved.unknown.join(", ")}`);
  const results = runResults(opts.since);
  mkdirSync(opts.out, { recursive: true });

  for (const suite of resolved.labels) {
    const dir = suite === ROOT_LABEL ? ROOT : join(ROOT, "packages", suite);
    const config = await resolveConfig({ root: dir });
    const coverage = config.test?.coverage ?? {};
    const summaryPath = resolve(config.root, coverage.reportsDirectory ?? "coverage", "coverage-summary.json");
    const fresh = readFresh(summaryPath, opts.since);
    let summary = null;
    let why = fresh.why;
    if (fresh.text !== null) {
      try {
        summary = JSON.parse(fresh.text);
      } catch (err) {
        why = `coverage summary is not JSON: ${err.message}`;
      }
    }
    const result = results[suite];
    const log = result ? readFresh(join(ROOT, result.log), opts.since).text : null;
    const record = suiteCoverage({
      suite,
      sha: opts.sha,
      thresholds: coverage.thresholds,
      summary,
      summaryRoot: config.root,
      run: { ran: Boolean(result), passed: Boolean(result?.passed), log },
      missingReason: why,
    });
    writeFileSync(join(opts.out, `${suite}.json`), `${JSON.stringify(record, null, 2)}\n`);
    const state = !record.measured ? `not measured (${record.reason})` : record.scopes.some((s) => s.below.length) ? "below its floor" : "at or above its floors";
    console.log(`${suite}: tests ${record.tests}; coverage ${state}`);
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err.stack ?? String(err));
    process.exit(1);
  },
);
