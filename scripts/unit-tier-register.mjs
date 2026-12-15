#!/usr/bin/env node

/**
 * Record what the unit tiers really do, and compare it with the register.
 *
 * The unit-tier guard (tests/unit-tier-guard.mjs) refuses spawns, listeners,
 * non-loopback network calls and awaited real sleeps in files under
 * tests/unit/, except where tests/unit-tier-register.md allows them. With
 * `NDX_UNIT_TIER_RECORD=<file>` it refuses nothing and instead appends each
 * attempt, before the operating system sees it, and each file's completion.
 *
 * Usage:
 *   node scripts/unit-tier-register.mjs record [suite,…] [--write]
 *   node scripts/unit-tier-register.mjs report [--write]
 *
 *   record   run the unit tier of every suite (root and each package with a
 *            tests/unit directory), or only the named ones, with the guard
 *            recording, into .test-logs/unit-tier-record.jsonl; then report
 *   report   report again from the last recording
 *   --write  rewrite the register rows from the recording: add each
 *            unregistered offence (Systems `all`) and drop each row this run
 *            proved stale. Rows for other systems, or for files that did not
 *            run every test, are kept.
 *
 * The report prints offending files per package and reason, sleep calls and
 * files per delay, and what differs from the register on this system. It
 * exits 1 when anything differs and --write was not given.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSyncCli } from "../packages/core/win-spawn.js";
import { invokedDirectly } from "./lib/invoked-directly.mjs";
import { parseRegister, REASONS, REGISTER_PATH, SPAWNS_GIT_NOTE, SYSTEMS } from "../tests/unit-tier-guard.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const VITEST_BIN = join(ROOT, "node_modules", "vitest", "vitest.mjs");
const RECORD_PATH = join(ROOT, ".test-logs", "unit-tier-record.jsonl");

/** Suites with a unit tier: `root` and package directory names. */
export function unitSuites() {
  const packages = readdirSync(join(ROOT, "packages")).filter((p) => existsSync(join(ROOT, "packages", p, "tests", "unit")));
  return ["root", ...packages.sort()];
}

/** `packages/<name>` or `root` for a repository-relative test path. */
export function suiteOf(file) {
  return /^packages\/([^/]+)\//.exec(file)?.[1] ?? "root";
}

/**
 * Summarise recorded JSON lines.
 *
 * @param {string} text  The recording.
 */
export function summarise(text) {
  /** @type {Map<string, { reasons: Set<string>, complete: boolean | undefined }>} */
  const files = new Map();
  /** @type {Map<number, { calls: number, files: Set<string> }>} */
  const delays = new Map();
  const entry = (file) => {
    if (!files.has(file)) files.set(file, { reasons: new Set(), complete: undefined });
    return files.get(file);
  };
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const rec = JSON.parse(line);
    const e = entry(rec.file);
    if (rec.reason) {
      e.reasons.add(rec.reason);
      if (rec.reason === "sleeps") {
        const d = delays.get(rec.delay) ?? { calls: 0, files: new Set() };
        d.calls += 1;
        d.files.add(rec.file);
        delays.set(rec.delay, d);
      }
    }
    // A file seen in two runs counts as complete only if every run was.
    if ("complete" in rec) e.complete = e.complete === undefined ? rec.complete : e.complete && rec.complete;
  }
  return { files, delays };
}

/**
 * What the recording says against the register, for `platform`.
 *
 * @param {ReturnType<typeof summarise>} summary
 * @param {ReturnType<typeof parseRegister>} rows
 * @param {string} platform
 */
export function compare({ files }, rows, platform) {
  const unregistered = [];
  for (const [file, { reasons }] of files) {
    for (const reason of reasons) {
      if (!rows.some((r) => r.file === file && r.reason === reason && r.systems.includes(platform))) unregistered.push({ file, reason });
    }
  }
  const stale = rows.filter((r) => {
    if (!r.systems.includes(platform)) return false;
    const seen = files.get(r.file);
    return seen?.complete === true && !seen.reasons.has(r.reason);
  });
  const missing = rows.filter((r) => !existsSync(join(ROOT, r.file)));
  return { unregistered, stale, missing };
}

/** The register text with its rows replaced. */
export function withRows(text, rows) {
  const lines = text.split(/\r?\n/);
  const header = lines.findIndex((l) => /^\|\s*File\s*\|\s*Reason\s*\|\s*Systems\s*\|\s*Note\s*\|/.test(l));
  if (header < 0) throw new Error(`No "| File | Reason | Systems | Note |" table in ${REGISTER_PATH}`);
  let end = header + 2;
  while (end < lines.length && lines[end].startsWith("|")) end++;
  const sorted = [...rows].sort((a, b) => a.file.localeCompare(b.file) || REASONS.indexOf(a.reason) - REASONS.indexOf(b.reason));
  const body = sorted.map((r) => {
    const systems = SYSTEMS.every((s) => r.systems.includes(s)) ? "all" : r.systems.join(", ");
    return `| \`${r.file}\` | ${r.reason} | ${systems} | ${r.note} |`;
  });
  return [...lines.slice(0, header + 2), ...body, ...lines.slice(end)].join("\n");
}

function record(suites) {
  mkdirSync(dirname(RECORD_PATH), { recursive: true });
  rmSync(RECORD_PATH, { force: true });
  let failed = 0;
  for (const suite of suites) {
    const cwd = suite === "root" ? ROOT : join(ROOT, "packages", suite);
    console.log(`\nRecording the unit tier of ${suite} …`);
    const result = spawnSyncCli(process.execPath, [VITEST_BIN, "run", "tests/unit", "--reporter=dot"], {
      cwd,
      stdio: "inherit",
      env: { ...process.env, NDX_UNIT_TIER_RECORD: RECORD_PATH },
      logInvocation: false,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) failed++;
  }
  if (failed > 0) console.log(`\n${failed} suite(s) had failing tests; their files count as incomplete and prove no row stale.`);
}

function report(write) {
  if (!existsSync(RECORD_PATH)) {
    console.error("No recording. Run: node scripts/unit-tier-register.mjs record");
    process.exit(2);
  }
  const summary = summarise(readFileSync(RECORD_PATH, "utf-8"));
  const text = readFileSync(REGISTER_PATH, "utf-8");
  const rows = parseRegister(text);
  const { unregistered, stale, missing } = compare(summary, rows, process.platform);

  /** @type {Map<string, Record<string, number>>} */
  const table = new Map();
  for (const [file, { reasons }] of summary.files) {
    for (const reason of reasons) {
      const row = table.get(suiteOf(file)) ?? Object.fromEntries(REASONS.map((r) => [r, 0]));
      row[reason]++;
      table.set(suiteOf(file), row);
    }
  }
  const offending = [...summary.files.values()].filter((f) => f.reasons.size > 0).length;
  console.log(`\nUnit test files that broke the rule on ${process.platform}: ${offending} of ${summary.files.size} recorded`);
  console.log(`  ${"suite".padEnd(16)}${REASONS.map((r) => r.padStart(16)).join("")}`);
  for (const [suite, row] of [...table].sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`  ${suite.padEnd(16)}${REASONS.map((r) => String(row[r]).padStart(16)).join("")}`);
  }
  console.log("\nAwaited sleeps by delay (ms): calls, files");
  for (const [delay, { calls, files }] of [...summary.delays].sort(([a], [b]) => a - b)) {
    console.log(`  ${String(delay).padStart(8)}  ${String(calls).padStart(6)}  ${String(files.size).padStart(5)}`);
  }

  for (const { file, reason } of unregistered) console.log(`UNREGISTERED  ${reason.padEnd(15)} ${file}`);
  for (const r of stale) console.log(`STALE         ${r.reason.padEnd(15)} ${r.file}`);
  for (const r of missing) console.log(`MISSING       ${r.reason.padEnd(15)} ${r.file}`);
  const differs = unregistered.length + stale.length + missing.length;
  console.log(`\n${unregistered.length} unregistered, ${stale.length} stale, ${missing.length} missing.`);

  if (write && differs > 0) {
    const drop = new Set([...stale, ...missing]);
    const kept = rows.filter((r) => !drop.has(r));
    const added = unregistered.map(({ file, reason }) => ({
      file,
      reason,
      systems: [...SYSTEMS],
      note: reason === "spawns-git" ? SPAWNS_GIT_NOTE : "",
    }));
    writeFileSync(REGISTER_PATH, withRows(text, [...kept, ...added]));
    console.log(`Rewrote ${REGISTER_PATH}.`);
  } else if (differs > 0) {
    process.exitCode = 1;
  }
}

function main(argv) {
  const [command, list] = argv.filter((a) => !a.startsWith("--"));
  const write = argv.includes("--write");
  if (command === "record") {
    const all = unitSuites();
    const suites = list ? list.split(",") : all;
    const unknown = suites.filter((s) => !all.includes(s));
    if (unknown.length > 0) throw new Error(`No unit tier for: ${unknown.join(", ")}. Known: ${all.join(", ")}`);
    record(suites);
    report(write);
  } else if (command === "report") {
    report(write);
  } else {
    console.error("Usage: node scripts/unit-tier-register.mjs record [suite,…] [--write] | report [--write]");
    process.exit(2);
  }
}

if (invokedDirectly(import.meta.url)) main(process.argv.slice(2));
