#!/usr/bin/env node

/**
 * Record what the unit tiers really do, and compare it with the register.
 *
 * The unit-tier guard (tests/unit-tier-guard.mjs) refuses spawns, listeners,
 * non-loopback network calls and awaited real sleeps in files under
 * tests/unit/, except where tests/unit-tier-register.md allows them. With
 * `NDX_UNIT_TIER_RECORD=<file>` it refuses nothing and instead appends each
 * attempt, before the operating system sees it, and each file's completion.
 * An attempt names the running file and its owner, the file whose suite
 * started the work. An attempt whose owner is another file is a leak: work
 * left running after its suite ended. The guard refuses a leak whatever the
 * register says, so the report lists it as a fault to fix and never charges
 * it to a row.
 *
 * Usage:
 *   node scripts/unit-tier-register.mjs record [suite,…] [--write]
 *   node scripts/unit-tier-register.mjs report [--write]
 *
 *   record   run the unit tier of every suite (root and each package with a
 *            tests/unit directory), or only the named ones, with the guard
 *            recording, into .test-logs/unit-tier-record/<suite>.jsonl; then
 *            report on every suite recorded there
 *   report   report again from the recordings
 *   --write  rewrite the register rows from the recording: add each
 *            unregistered offence (Systems `all`), take this system off each
 *            row this run proved stale (dropping a row left with none), and
 *            drop each row whose file is gone. Rows for other systems, or for
 *            files that did not run every test, are kept.
 *
 * The report prints offending files per package and reason, sleep calls and
 * files per delay, each leak, and what differs from the register on this
 * system. It exits 1 when anything differs and --write was not given, and on
 * any leak even with --write, since a rewrite cannot fix a leak.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSyncCli } from "../packages/core/win-spawn.js";
import { invokedDirectly } from "./lib/invoked-directly.mjs";
import { parseRegister, REASONS, REGISTER_PATH, SPAWNS_GIT_NOTE, SYSTEMS } from "../tests/unit-tier-guard.mjs";
import { findPromiseWaits } from "../tests/unit-tier-wait-scan.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const VITEST_BIN = join(ROOT, "node_modules", "vitest", "vitest.mjs");
/** One recording per suite, so re-recording one suite keeps the others. */
const RECORD_DIR = join(ROOT, ".test-logs", "unit-tier-record");
const GUARD_TEST = "tests/unit/unit-tier-guard.test.js";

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
 * Host probes that production code starts on only some systems, and where.
 * Elsewhere it reads a file or the os module instead. The sandbox backend
 * probe starts `sandbox-exec` on macOS and `which bwrap` on Linux, and nothing
 * on Windows, which has no backend.
 */
const PROBE_SYSTEMS = {
  "sandbox-exec": ["darwin"], // llm-client sandbox.ts: the Seatbelt backend
  which: ["linux"], // llm-client sandbox.ts: is bwrap on PATH
  bwrap: ["linux"], // ... and, where it is, whether it can confine
  vm_stat: ["darwin"], // llm-client system-memory.ts: os.freemem elsewhere
  sysctl: ["darwin"],
  getconf: ["darwin"], // DARWIN_USER_CACHE_DIR
  ioreg: ["darwin", "win32"], // hench validation-slot-dir.ts: `reg query` on Windows, /etc/machine-id on Linux
  where: ["win32"], // llm-client exec.ts hasPosixShell: `where sh`
  icacls: ["win32"], // llm-client credential-store.ts: owner-only ACL
};

/** The program name in a recorded spawn detail such as `execFileSync(/usr/bin/vm_stat …)`. */
export function programOf(detail) {
  const command = String(detail).replace(/^\w+\(/, "").replace(/\)$/, "").replace(/"/g, "").split(" ")[0];
  return basename(command.split("\\").join("/")).replace(/\.exe$/i, "");
}

/**
 * The systems a `spawns-process` row applies to, from the programs the file
 * started: every system unless each program is a probe that runs on only some.
 *
 * @param {Iterable<string>} programs
 */
export function systemsFor(programs) {
  const sets = [...programs].map((p) => PROBE_SYSTEMS[p]);
  if (sets.length === 0 || sets.some((s) => s === undefined)) return [...SYSTEMS];
  return SYSTEMS.filter((system) => sets.some((s) => s.includes(system)));
}

/**
 * Summarise recorded JSON lines.
 *
 * @param {string} text  The recording.
 */
export function summarise(text) {
  /** @type {Map<string, { reasons: Set<string>, programs: Set<string>, complete: boolean | undefined }>} */
  const files = new Map();
  /** @type {Map<number, { calls: number, files: Set<string> }>} */
  const delays = new Map();
  /** @type {Map<string, { owner: string, file: string, reason: string, detail: string, count: number }>} */
  const leaks = new Map();
  const entry = (file) => {
    if (!files.has(file)) files.set(file, { reasons: new Set(), programs: new Set(), complete: undefined });
    return files.get(file);
  };
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const rec = JSON.parse(line);
    if (rec.reason) {
      // Work another file left running is a leak: a fault in that file which
      // no row may allow, as the guard decides, so it is charged to neither
      // file. With no known owner (top-level code), or when the owner is the
      // running file, the attempt is the running file's own.
      if (rec.owner && rec.owner !== rec.file) {
        const leak = { owner: rec.owner, file: rec.file, reason: rec.reason, detail: String(rec.detail) };
        const key = JSON.stringify(leak);
        const seen = leaks.get(key);
        if (seen) seen.count += 1;
        else leaks.set(key, { ...leak, count: 1 });
        continue;
      }
      const e = entry(rec.file);
      e.reasons.add(rec.reason);
      if (rec.reason === "spawns-process") e.programs.add(programOf(rec.detail));
      if (rec.reason === "sleeps") {
        const d = delays.get(rec.delay) ?? { calls: 0, files: new Set() };
        d.calls += 1;
        d.files.add(rec.file);
        delays.set(rec.delay, d);
      }
    }
    // A file seen in two runs counts as complete only if every run was.
    if ("complete" in rec) {
      const e = entry(rec.file);
      e.complete = e.complete === undefined ? rec.complete : e.complete && rec.complete;
    }
  }
  return { files, delays, leaks: [...leaks.values()] };
}

/** The report line for one leak. */
export function leakLine({ owner, file, reason, detail, count }) {
  const times = count > 1 ? ` (${count} times)` : "";
  return `LEAK  ${reason}  ${owner} left it running; it ran during ${file}: ${detail}${times}`;
}

/**
 * The report's exit code. A leak fails it even with --write, since only the
 * file that left the work running can fix one; a difference from the register
 * fails it unless --write rewrote the rows.
 *
 * @param {{ differs: number, leaks: number, write: boolean }} counts
 */
export function reportExitCode({ differs, leaks, write }) {
  if (leaks > 0) return 1;
  return differs > 0 && !write ? 1 : 0;
}

/**
 * What the recording says against the register, for `platform`. It reads only
 * `files`, so a leak never adds or widens a row, and a row is judged only by
 * its file's own calls, as the guard judges it.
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
    if (seen?.complete !== true || seen.reasons.has(r.reason)) return false;
    // A sleeps row stands while the file's own code writes a wait (a slow-run
    // or wrapped one), as the guard decides in leaveFile.
    return !(r.reason === "sleeps" && existsSync(join(ROOT, r.file)) && findPromiseWaits(readFileSync(join(ROOT, r.file), "utf-8")).length > 0);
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

/**
 * The register rows after a recording on `platform`, as `--write` saves them.
 * A recording proves a row stale only on the system it ran on, so a stale row
 * loses that system and goes only when none is left. A row whose file is gone
 * goes whole. An unregistered offence joins a row for another system, or
 * becomes a new row.
 *
 * @param {ReturnType<typeof parseRegister>} rows
 * @param {ReturnType<typeof compare>} diff
 * @param {ReturnType<typeof summarise>} summary
 * @param {string} platform
 */
export function rewriteRows(rows, { unregistered, stale, missing }, summary, platform) {
  const gone = new Set(missing);
  const staleHere = new Set(stale);
  const kept = rows
    .filter((r) => !gone.has(r))
    .map((r) => ({ ...r, systems: staleHere.has(r) ? r.systems.filter((s) => s !== platform) : [...r.systems] }))
    .filter((r) => r.systems.length > 0);
  const fresh = unregistered.filter(({ file, reason }) => {
    const row = kept.find((r) => r.file === file && r.reason === reason);
    if (row) row.systems = SYSTEMS.filter((s) => s === platform || row.systems.includes(s));
    return !row;
  });
  const added = fresh.map(({ file, reason }) => ({
    file,
    reason,
    systems: reason === "spawns-process" ? systemsFor(summary.files.get(file).programs) : [...SYSTEMS],
    note: reason === "spawns-git" ? SPAWNS_GIT_NOTE : "",
  }));
  return [...kept, ...added];
}

function record(suites) {
  mkdirSync(RECORD_DIR, { recursive: true });
  let failed = 0;
  for (const suite of suites) {
    const log = join(RECORD_DIR, `${suite}.jsonl`);
    rmSync(log, { force: true });
    const cwd = suite === "root" ? ROOT : join(ROOT, "packages", suite);
    console.log(`\nRecording the unit tier of ${suite} …`);
    // The guard's own test offends on purpose and asserts the refusals that
    // recording turns off, so it is no part of a recording.
    const exclude = suite === "root" ? ["--exclude", GUARD_TEST] : [];
    const result = spawnSyncCli(process.execPath, [VITEST_BIN, "run", "tests/unit", "--reporter=dot", ...exclude], {
      cwd,
      stdio: "inherit",
      // Every file in a worker of its own: a memoised host probe then runs for
      // each file that reaches it, not only the first one in a shared worker,
      // so the recording does not depend on how files were scheduled.
      env: { ...process.env, NDX_UNIT_TIER_RECORD: log, NDX_TEST_ISOLATE_ALL: "1" },
      logInvocation: false,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) failed++;
  }
  if (failed > 0) console.log(`\n${failed} suite(s) had failing tests; their files count as incomplete and prove no row stale.`);
}

function report(write) {
  const logs = existsSync(RECORD_DIR) ? readdirSync(RECORD_DIR).filter((f) => f.endsWith(".jsonl")).sort() : [];
  if (logs.length === 0) {
    console.error("No recording. Run: node scripts/unit-tier-register.mjs record");
    process.exit(2);
  }
  console.log(`Recorded suites: ${logs.map((f) => f.replace(/\.jsonl$/, "")).join(", ")}`);
  const summary = summarise(logs.map((f) => readFileSync(join(RECORD_DIR, f), "utf-8")).join("\n"));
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
  for (const leak of summary.leaks) console.log(leakLine(leak));
  const differs = unregistered.length + stale.length + missing.length;
  const leaks = summary.leaks.length;
  console.log(`\n${unregistered.length} unregistered, ${stale.length} stale, ${missing.length} missing, ${leaks} leaked.`);

  if (write && differs > 0) {
    writeFileSync(REGISTER_PATH, withRows(text, rewriteRows(rows, { unregistered, stale, missing }, summary, process.platform)));
    console.log(`Rewrote ${REGISTER_PATH}.`);
  }
  if (leaks > 0) console.log("Fix each leak in the file that left the work running; no register row can allow one.");
  process.exitCode = reportExitCode({ differs, leaks, write });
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
