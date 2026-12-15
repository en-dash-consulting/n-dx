#!/usr/bin/env node

/**
 * Print how much a suite's test files overlap in the lines they cover.
 *
 * Reads the `per-test.json` that the per-test recorder
 * (`tests/per-test-coverage-provider.mjs`) writes beside a coverage report
 * (covered lines per source file, per test file) and prints:
 *
 * - covered lines by the number of test files that cover them (1, 2–4, 5–9, 10+);
 * - test files that cover no line some other test file does not also cover;
 * - pairs of test files whose covered lines are at least 90% identical
 *   (shared lines over all lines either covers), each covering at least
 *   `--min-lines` lines, since small footprints match by accident.
 *
 * Usage:
 *   node scripts/coverage-overlap.mjs <package|root> [--record] [--min-lines <n>]
 *
 *   <package>      package directory name under packages/ (rex, web, …);
 *                  `root` is the root suites (tests/**), which measure
 *                  packages/core and scripts
 *   --record       first run that suite with coverage and the recorder, which
 *                  writes per-test.json into its coverage/ directory. Slower
 *                  than `test:coverage`: each test file's coverage is converted
 *                  on its own. A failing suite or floor still leaves a report;
 *                  the script prints it and exits with the suite's status
 *   --min-lines    smallest footprint compared for near-identical pairs (default 30)
 *
 * The recorder runs only here; `test:coverage` and plain test runs never load it.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSyncCli } from "../packages/core/win-spawn.js";
import { invokedDirectly } from "./lib/invoked-directly.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PROVIDER = join(ROOT, "tests", "per-test-coverage-provider.mjs");
/** Two test files whose shared lines are at least this share of their union are near-identical. */
const SIMILARITY = 0.9;
const BUCKETS = /** @type {const} */ (["1", "2-4", "5-9", "10+"]);

/** @param {number} n test files covering a line */
const bucketOf = (n) => (n === 1 ? "1" : n < 5 ? "2-4" : n < 10 ? "5-9" : "10+");

/**
 * Overlap between the test files of one suite.
 *
 * @param {Record<string, Record<string, number[]>>} perTest  Parsed per-test.json.
 * @param {{ minLines?: number }} [options]
 */
export function overlapReport(perTest, { minLines = 30 } = {}) {
  const tests = Object.keys(perTest);
  /** @type {Map<string, number>} "file:line" -> test files covering it */
  const coverers = new Map();
  const footprints = tests.map((test) => {
    const keys = new Set();
    for (const [file, covered] of Object.entries(perTest[test])) for (const line of covered) keys.add(`${file}:${line}`);
    for (const key of keys) coverers.set(key, (coverers.get(key) ?? 0) + 1);
    return keys;
  });

  /** @type {Record<string, number>} */
  const byCoveringFiles = Object.fromEntries(BUCKETS.map((b) => [b, 0]));
  for (const n of coverers.values()) byCoveringFiles[bucketOf(n)]++;

  const noUniqueLine = tests
    .map((test, i) => ({ test, lines: footprints[i].size, unique: [...footprints[i]].some((k) => coverers.get(k) === 1) }))
    .filter((t) => t.lines > 0 && !t.unique)
    .map(({ test, lines }) => ({ test, lines }))
    .sort((a, b) => b.lines - a.lines || a.test.localeCompare(b.test));

  // Similarity can reach SIMILARITY only when the smaller footprint is at least
  // that share of the larger, so sorted by size the inner loop stops early.
  const bySize = tests.map((_, i) => i).filter((i) => footprints[i].size >= minLines).sort((a, b) => footprints[a].size - footprints[b].size);
  const nearDuplicates = [];
  for (let x = 0; x < bySize.length; x++) {
    const small = footprints[bySize[x]];
    for (let y = x + 1; y < bySize.length; y++) {
      const large = footprints[bySize[y]];
      if (small.size / large.size < SIMILARITY) break;
      let shared = 0;
      for (const key of small) if (large.has(key)) shared++;
      const similarity = shared / (small.size + large.size - shared);
      if (similarity >= SIMILARITY) {
        nearDuplicates.push({ a: tests[bySize[x]], b: tests[bySize[y]], similarity: Math.round(similarity * 1000) / 1000, lines: small.size });
      }
    }
  }
  nearDuplicates.sort((p, q) => q.similarity - p.similarity || p.a.localeCompare(q.a));

  return { testFiles: tests.length, coveredLines: coverers.size, byCoveringFiles, noUniqueLine, nearDuplicates };
}

function usage(message) {
  if (message) console.error(message);
  console.error("Usage: node scripts/coverage-overlap.mjs <package|root> [--record] [--min-lines <n>]");
  process.exit(2);
}

/** Run the suite in `dir` with coverage and the recorder; returns its exit status. */
function record(target, dir) {
  // The same runner the root and the web/sourcevision test scripts use; its
  // profile picks their excludes. Other packages run plain vitest through it.
  const profile = target === "root" || target === "web" || target === "sourcevision" ? target : "default";
  const args = [
    join(ROOT, "scripts", "run-vitest-bind-aware.mjs"),
    profile,
    "--coverage",
    "--coverage.provider=custom",
    `--coverage.customProviderModule=${PROVIDER}`,
  ];
  console.log(`Recording per-test coverage for ${target} …`);
  const result = spawnSyncCli(process.execPath, args, { cwd: dir, stdio: "inherit", logInvocation: false });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

const pct = (n, total) => (total === 0 ? "0.0" : ((100 * n) / total).toFixed(1));

function main(argv) {
  const minAt = argv.indexOf("--min-lines");
  const minLines = minAt >= 0 ? Number(argv[minAt + 1]) : 30;
  if (!(Number.isInteger(minLines) && minLines > 0)) usage("--min-lines takes a positive whole number");
  const [target] = argv.filter((a, i) => !a.startsWith("--") && !(minAt >= 0 && i === minAt + 1));
  if (!target) usage();

  const dir = target === "root" ? ROOT : resolve(ROOT, "packages", target);
  if (!existsSync(join(dir, "package.json"))) usage(`No package at ${relative(ROOT, dir)}.`);

  const status = argv.includes("--record") ? record(target, dir) : 0;
  const reportPath = join(dir, "coverage", "per-test.json");
  if (!existsSync(reportPath)) {
    usage(`No per-test report at ${relative(ROOT, reportPath) || reportPath}. Run: node scripts/coverage-overlap.mjs ${target} --record`);
  }

  const report = overlapReport(JSON.parse(readFileSync(reportPath, "utf8")), { minLines });
  console.log(`\n${target}: ${report.testFiles} test files, ${report.coveredLines} covered lines`);
  console.log("\nCovered lines by number of covering test files:");
  for (const bucket of BUCKETS) {
    const n = report.byCoveringFiles[bucket];
    console.log(`  ${bucket.padEnd(4)} ${String(n).padStart(8)}  ${pct(n, report.coveredLines).padStart(5)}%`);
  }
  console.log(`\nTest files with no unique line: ${report.noUniqueLine.length} of ${report.testFiles} (${pct(report.noUniqueLine.length, report.testFiles)}%)`);
  for (const { test, lines } of report.noUniqueLine) console.log(`  ${String(lines).padStart(7)}  ${test}`);
  console.log(`\nPairs with ${SIMILARITY * 100}% or more identical coverage (each covering ${minLines}+ lines): ${report.nearDuplicates.length}`);
  for (const p of report.nearDuplicates) {
    console.log(`  ${p.similarity.toFixed(3)} ${String(p.lines).padStart(7)}  ${p.a}  ~  ${p.b}`);
  }
  if (status !== 0) {
    console.error(`\nThe suite exited ${status}; the report above is from that run.`);
    process.exit(status);
  }
}

if (invokedDirectly(import.meta.url)) main(process.argv.slice(2));
