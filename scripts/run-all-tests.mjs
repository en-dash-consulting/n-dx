/**
 * Run every suite in the monorepo and report ALL of their results.
 *
 * WHY THIS EXISTS. `pnpm test` used to be:
 *
 *     node scripts/run-vitest-bind-aware.mjs root && pnpm -r run test
 *
 * which masks failures twice over. `&&` means a failing root suite skips every
 * package. And `pnpm -r run` bails on the first failing package, so with rex's
 * load-sensitive tests failing, hench and web — which depend on rex and are
 * therefore ordered after it — never executed at all. Their result lines were
 * simply absent from the output, which reads as "nothing to report" rather than
 * "never ran". That hid 32 failing hench tests and 7 failing web tests.
 *
 * `pnpm -r --no-bail run test` is NOT the fix: pnpm documents --no-bail as
 * exiting 0 even when a script fails, which would turn a red suite green. That
 * is worse than the masking, because today's exit code is at least honest.
 *
 * So this runner executes each suite independently, never short-circuits, prints
 * a per-suite summary, and exits non-zero if ANY suite failed.
 *
 * It also keeps every suite's output in `.test-logs/`, and each suite's
 * verdict in `.test-logs/results.json`. That is the other half
 * of the same problem: a result line tells you rex failed, and by the time
 * anyone looks the assertion that failed is gone with the scrollback. See
 * {@link runSuite}.
 *
 * Usage:
 *   node scripts/run-all-tests.mjs            # root + every package
 *   node scripts/run-all-tests.mjs root       # root suites only
 *   node scripts/run-all-tests.mjs packages   # workspace packages only
 *   node scripts/run-all-tests.mjs root-policy # the static root policy tests (~2 s)
 *   node scripts/run-all-tests.mjs root-drift  # the source-vs-twin drift tests (~14 s)
 *   node scripts/run-all-tests.mjs root-docs   # the docs-page tests (README, guide, cli-ui-gap)
 *   node scripts/run-all-tests.mjs root-extensions # the fixture extension through the CLI and hub
 *   node scripts/run-all-tests.mjs root-shard-1    # half of root (vitest --shard=1/2); root-shard-2 is the other half
 *   node scripts/run-all-tests.mjs rex,web   # named suites (root, or a package dir name)
 *   node scripts/run-all-tests.mjs affected <baseRef>   # only suites the change touches
 *   node scripts/run-all-tests.mjs macos     # CI's macOS job: the files in scripts/lib/macos-tests.mjs;
 *     never part of all, packages or affected, and not combinable with other labels
 *   add --list to print the selection and exit without running anything
 *   add --no-slot to run without the host validation slot (a deliberate parallel run)
 *   add --coverage to run each package suite as its `test:coverage` script, which
 *     writes <package>/coverage/ and fails below the package's coverage floors
 *     (tests/vitest-coverage.mjs), and the `root` suite with `--coverage`, which
 *     also measures the CLIs its tests spawn and writes coverage/ (floor for
 *     packages/core in vitest.config.js). The root subsets run unchanged: a
 *     partial run would trip the floor it cannot meet.
 *
 * Selection rules live in scripts/lib/select-suites.mjs. Besides the human
 * summary, the run prints `test-gate: …` lines (selected, reasons, failed) for
 * hench to parse.
 *
 * HOST VALIDATION SLOT. A run takes the per-user validation slot hench's gates
 * take (scripts/lib/validation-slot.mjs), so whole-suite runs across worktrees
 * queue instead of loading the machine together. It is taken before the
 * stale-package rebuild and given back after the summary, or on SIGINT/SIGTERM
 * once the running suite has exited. A runner a slot holder spawned (its
 * `NDX_VALIDATION_SLOT` names the live holder of the slot directory in
 * `NDX_VALIDATION_SLOT_DIR`) runs inside that holder's slot. The suites it
 * runs get both variables, so a nested gate or runner nests on this one. An
 * absolute `NDX_VALIDATION_SLOT_DIR` without a token (hench hands it to every
 * command it confines) is the directory the slot is taken in; with it set,
 * the runner runs no machine-id lookup. `--list` never takes it, nor does an affected run with nothing to run or
 * rebuild. A slot that cannot be taken is skipped with a warning and the
 * suites run without it. Always on here: the runner is repository tooling,
 * not hench config.
 */

import { mkdirSync, createWriteStream, writeFileSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSyncCli, spawnCli } from "../packages/core/win-spawn.js";
import { ROOT_LABEL, ROOT_PART_LABELS, ROOT_SHARDS, ROOT_SUBSET_LABELS, ROOT_SUBSET_TEST_FILES, parsePorcelainZ, resolveLabels, selectAffected, suitesWithoutCoverageScript, validLabels } from "./lib/select-suites.mjs";

import { MACOS_LABEL, MACOS_TESTS, macosSuiteFiles, suiteDir } from "./lib/macos-tests.mjs";
import { staleChangedPackages, staleDistMessage } from "./lib/stale-dist.mjs";
import { readWorkspaceManifests } from "./lib/workspace-manifests.mjs";
import {
  ValidationSlotAbortedError,
  acquireValidationSlot,
  describeValidationSlotFailure,
  describeValidationSlotWait,
  resolveValidationSlotDir,
  validationSlotCapacity,
  validationSlotRootDir,
} from "./lib/validation-slot.mjs";

/** Human-readable name for each root-subset suite, shown in the per-suite summary. */
const ROOT_SUBSET_NAMES = {
  "root-policy": "root policy (static)",
  "root-drift": "root drift (artifacts and cross-package twins)",
  "root-docs": "root docs (pages a root test validates)",
  "root-extensions": "root extensions (the fixture extension through the CLI and hub)",
};

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * Where each suite's output is kept.
 *
 * Gitignored, and deliberately not `.run-logs/` — hench already owns that for
 * per-run agent logs, and two unrelated things in one directory is how you end
 * up unable to tell which produced a file.
 */
const LOG_DIR = join(ROOT, ".test-logs");
/** `{ suites: [{ suite, label, passed, log }] }` for the last run that finished; see the summary. */
const RESULTS_PATH = join(LOG_DIR, "results.json");

/** `@n-dx/rex` -> `n-dx-rex`, `root (tests/**)` -> `root-tests`. */
function logFileFor(label) {
  const slug = label.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
  return join(LOG_DIR, `${slug}.log`);
}

/**
 * Run one suite, streaming its output to the terminal and to a file at once.
 *
 * WHY THE FILE. An intermittently failing suite is only diagnosable if its
 * output outlives the terminal. The rex suite has failed four times under this
 * runner and passed standalone every time afterwards, and the failing assertion
 * has never once been seen — each time it was lost to scrollback, because the
 * only copy went to a terminal nobody was redirecting. Asking the operator to
 * remember `> run.log 2>&1` has now failed four times, so the runner keeps it.
 *
 * WHY STREAMED RATHER THAN BUFFERED. Suites run for 25s and up. Collecting the
 * output and printing it at exit would make every run look hung, so each chunk
 * is written through as it arrives and copied to the log on the way past.
 *
 * WHY stdin IS INHERITED. So Ctrl-C still reaches the child the way it did
 * under `stdio: "inherit"`, and anything that prompts still can.
 *
 * @returns {Promise<boolean>} true when the suite passed.
 */
function runSuite(label, binary, args) {
  return new Promise((resolvePromise) => {
    const logPath = logFileFor(label);
    const log = createWriteStream(logPath);
    const child = spawnCli(binary, args, {
      cwd: ROOT,
      stdio: ["inherit", "pipe", "pipe"],
      env: slot ? slot.childEnv(process.env) : process.env,
    });
    runningChild = child;
    // A runner killed outright must not free the slot under a suite still running.
    // Chained, and awaited before release, so a late record cannot recreate
    // holder.json after the slot was given back.
    const held = slot;
    if (held && child.pid) {
      const pid = child.pid;
      recording = recording.then(() =>
        held.recordChild(pid).catch((err) => warnSlot("record the running suite in", err)),
      );
    }

    for (const [stream, sink] of [
      [child.stdout, process.stdout],
      [child.stderr, process.stderr],
    ]) {
      stream?.on("data", (chunk) => {
        sink.write(chunk);
        log.write(chunk);
      });
    }

    // A spawn that never starts is a failed suite, not an absent one, just as
    // a throwing synchronous spawn would be.
    child.on("error", (err) => {
      const message = `\nFailed to start ${label}: ${err.message}\n`;
      process.stderr.write(message);
      log.end(message);
      resolvePromise(false);
    });

    child.on("close", (code) => {
      runningChild = null;
      log.end();
      resolvePromise(code === 0);
    });
  });
}

/**
 * The runnable suite for a canonical short label. `files` (absolute paths)
 * restricts it to those test files. Vitest reads a positional filter as a
 * substring of the absolute path, so an absolute path ending in `.test.<ext>`
 * matches that one file only.
 */
function suiteFor(label, manifests, coverage = false, files = []) {
  if (label === ROOT_LABEL) {
    // The root-level tests/** suites, which live outside any package.
    return {
      short: label,
      label: "root (tests/**)",
      // process.execPath avoids the shim question entirely for this one.
      binary: process.execPath,
      args: [resolve(ROOT, "scripts/run-vitest-bind-aware.mjs"), "root", ...(coverage ? ["--coverage"] : []), ...files],
    };
  }
  if (label in ROOT_SHARDS) {
    // Same runner and root vitest config as `root`, one vitest shard of its files.
    const shard = ROOT_SHARDS[label];
    return {
      short: label,
      label: `root shard ${shard} (tests/**)`,
      binary: process.execPath,
      args: [resolve(ROOT, "scripts/run-vitest-bind-aware.mjs"), "root", `--shard=${shard}`, ...(coverage ? ["--coverage"] : [])],
    };
  }
  if (ROOT_SUBSET_LABELS.includes(label)) {
    // Same runner and root vitest config as `root`, restricted to this subset's files.
    return {
      short: label,
      label: ROOT_SUBSET_NAMES[label],
      binary: process.execPath,
      args: [resolve(ROOT, "scripts/run-vitest-bind-aware.mjs"), "root", ...ROOT_SUBSET_TEST_FILES[label]],
    };
  }
  const { name } = manifests.find((m) => m.dir === label);
  return {
    short: label,
    label: name,
    // Delegated to pnpm so each package keeps its own test script semantics
    // (web, sourcevision and desktop wrap vitest in the bind-aware runner). pnpm is a
    // .cmd shim on Windows, hence spawnCli rather than a raw spawn.
    binary: "pnpm",
    args: ["--filter", name, "run", coverage ? "test:coverage" : "test", ...files],
  };
}

function git(gitArgs) {
  return execFileSyncCli("git", gitArgs, { cwd: ROOT, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
}

/** Files changed since `baseRef`, plus uncommitted and untracked ones; null if git cannot say. */
function changedFilesSince(baseRef) {
  try {
    git(["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`]);
    const committed = git(["diff", "--name-only", `${baseRef}...HEAD`]).split("\n").filter(Boolean);
    const working = parsePorcelainZ(git(["status", "--porcelain", "-z", "--untracked-files=all"]));
    return [...new Set([...committed, ...working])];
  } catch (err) {
    console.warn(`Cannot compute changes since "${baseRef}": ${String(err.message).split("\n")[0]}`);
    return null;
  }
}

/** Names the stale packages on stderr plus the `stale-dist` protocol line, then exits 1. */
async function failStale(stale, detail) {
  console.error(`${staleDistMessage(stale)}\n\n${detail}`);
  console.log(`test-gate: stale-dist=${stale.map((s) => s.dir).join(",")}`);
  await finish(1);
}

/**
 * Build the packages whose src/ the change edited and whose dist/ is not a full
 * build of it: one pnpm call with a --filter per package, so pnpm orders them
 * by dependency. Never a full build, never a package the stale check did not name.
 */
async function rebuildStalePackages(changed) {
  const stale = staleChangedPackages(ROOT, changed, manifests);
  if (stale.length === 0) return;
  console.log(`test-gate: rebuilding stale packages: ${stale.map((s) => s.name).join(", ")}`);
  try {
    execFileSyncCli("pnpm", [...stale.flatMap((s) => ["--filter", s.name]), "run", "build"], {
      cwd: ROOT,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    await failStale(stale, `Build failed:\n${[err.stdout, err.stderr, err.message].filter(Boolean).join("\n")}`);
  }
  const stillStale = staleChangedPackages(ROOT, changed, manifests);
  if (stillStale.length > 0) await failStale(stillStale, "Still stale after the build above.");
  for (const s of stale) console.log(`test-gate: rebuilt ${s.name}`);
}

/**
 * The held (or nested) validation slot; null before it is taken, with --list,
 * with --no-slot, with nothing to run, or when it could not be taken.
 */
let slot = null;
/** Why the run has no slot, for the summary line; null while it holds one. */
let slotNotTaken = null;
/** The suites' holder.json records, in spawn order; release waits for them. */
let recording = Promise.resolve();
/** The suite running now, so SIGTERM can be passed on to it. */
let runningChild = null;
/** The signal that stopped this run, if one did. */
let interruptedBy = null;

function warnSlot(action, err) {
  console.warn(`WARNING: could not ${action} the validation slot: ${err?.message ?? err}`);
}

/** Give the slot back, then exit. Every exit after the slot is taken goes through here. */
async function finish(code) {
  await recording;
  if (slot) await slot.release().catch((err) => warnSlot("release", err));
  process.exit(code);
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;
const signalExitCode = (signal) => 128 + osConstants.signals[signal];

/**
 * Take the host validation slot, printing one line while another run holds it.
 * SIGINT/SIGTERM while waiting gives up. Once it is held they stop the run
 * after the running suite exits: Ctrl-C reaches the suite through the
 * terminal already, and SIGTERM is passed on to it.
 *
 * A slot that cannot be taken (EACCES or ENOSPC under the ndx home, a sandbox
 * that does not grant it, a failed host lookup) is skipped with a warning and
 * the suites run without it, as hench's gate does: a run that skipped its
 * suites would leave the change unverified, while an unserialized one only
 * costs load. Returns null then.
 */
async function takeSlot() {
  const controller = new AbortController();
  const onSignal = (signal) => {
    interruptedBy ??= signal;
    controller.abort(signal);
    if (signal === "SIGTERM") runningChild?.kill("SIGTERM");
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  // The slot root names the failure until the host directory resolves.
  let slotDir = validationSlotRootDir();
  const started = Date.now();
  // NDX_VALIDATION_SLOTS: how many runs the host admits at once (rule 8).
  const { capacity, warning } = validationSlotCapacity();
  if (warning) console.warn(`WARNING: ${warning}`);
  try {
    slotDir = await resolveValidationSlotDir();
    return await acquireValidationSlot({
      slotDir,
      capacity,
      projectDir: ROOT,
      signal: controller.signal,
      onWait: (wait) => console.log(describeValidationSlotWait(wait)),
    });
  } catch (err) {
    // An interrupt that fired before the slot failed still stops without running.
    if (err instanceof ValidationSlotAbortedError || controller.signal.aborted) {
      const waited = err instanceof ValidationSlotAbortedError ? err.queueWaitMs : Date.now() - started;
      console.error(`Stopped waiting for the validation slot after ${seconds(waited)} (${interruptedBy}).`);
      process.exit(signalExitCode(interruptedBy));
    }
    for (const line of describeValidationSlotFailure(err, slotDir)) console.warn(`WARNING: ${line}`);
    console.warn("WARNING: running the suites without the validation slot.");
    slotNotTaken = `skipped (could not take it in ${slotDir}: ${err?.message ?? err})`;
    return null;
  }
}

const manifests = readWorkspaceManifests(ROOT);
const args = process.argv.slice(2);
const listOnly = args.includes("--list");
const noSlot = args.includes("--no-slot");
const coverage = args.includes("--coverage");
const positional = args.filter((a) => a !== "--list" && a !== "--no-slot" && a !== "--coverage");
/** The affected gate's changed files, rebuilt for once the slot is held. */
let changedForRebuild = null;

/** @type {string[]} */
let labels;
/** @type {Record<string, string> | null} */
let reasons = null;
/** For `macos`: each label's test files, absolute; a label absent here runs whole. */
const filesByLabel = {};

const tokens = positional.flatMap((p) => p.split(",")).map((t) => t.trim()).filter(Boolean);
const macosRun = tokens.includes(MACOS_LABEL);
if (macosRun) {
  if (tokens.length > 1) {
    console.error(`"${MACOS_LABEL}" runs CI's macOS list on its own; it cannot be combined with "${tokens.filter((t) => t !== MACOS_LABEL).join('", "')}".`);
    process.exit(2);
  }
  const resolved = resolveLabels(Object.keys(MACOS_TESTS), manifests);
  if (resolved.unknown) {
    console.error(`scripts/lib/macos-tests.mjs names unknown suite "${resolved.unknown.join('", "')}".`);
    process.exit(2);
  }
  labels = resolved.labels;
  for (const label of labels) {
    const files = macosSuiteFiles(ROOT, label);
    if (files) filesByLabel[label] = files.map((f) => join(ROOT, suiteDir(label), f));
  }
} else if (positional[0] === "affected") {
  const baseRef = positional[1];
  if (!baseRef) {
    console.error("Usage: run-all-tests.mjs affected <baseRef> [--list] [--no-slot]");
    process.exit(2);
  }
  const changed = changedFilesSince(baseRef);
  if (changed === null) {
    // Never select nothing by mistake: an unknown change set means everything.
    console.warn("WARNING: falling back to running ALL suites.");
    labels = validLabels(manifests).filter((l) => !ROOT_PART_LABELS.includes(l));
  } else {
    ({ suites: labels, reasons } = selectAffected(changed, manifests));
    // Root tests read packages through dist/. Against a stale build they pass on
    // a change they should fail, so build exactly the stale packages first and
    // re-check the stamps; a build that fails or leaves a package stale fails
    // the gate. It builds inside the slot, below: a build loads the machine as
    // a suite does. (--list runs nothing, so it never builds.)
    if (!listOnly) changedForRebuild = changed;
  }
} else {
  const resolved = resolveLabels(positional.length > 0 ? positional : ["all"], manifests);
  if (resolved.unknown) {
    console.error(
      `Unknown suite "${resolved.unknown.join('", "')}". ` +
      `Valid: all | packages | ${resolved.valid.join(" | ")} ` +
      `(comma- or space-separated; @n-dx/<name> also accepted), or: affected <baseRef>. ` +
      `Options: --list (print the selection, run nothing), --no-slot (skip the host validation slot), --coverage (root and package suites with coverage)`,
    );
    process.exit(2);
  }
  labels = resolved.labels;
}

// --coverage runs each package as its `test:coverage` script. Refuse a
// selection with a package that has none before running anything, rather than
// reporting it as a failed suite after the others have run.
if (coverage) {
  const missing = suitesWithoutCoverageScript(labels, manifests);
  if (missing.length > 0) {
    console.error(
      `--coverage selects ${missing.join(", ")}, which ${missing.length === 1 ? "has" : "have"} no \`test:coverage\` script. ` +
      `Add one (see tests/vitest-coverage.mjs), or run without --coverage.`,
    );
    process.exit(2);
  }
}

// An affected run that selects nothing and has nothing to rebuild loads
// nothing, so it does not queue behind another run.
const nothingToRun =
  labels.length === 0 && !(changedForRebuild && staleChangedPackages(ROOT, changedForRebuild, manifests).length > 0);
if (noSlot) slotNotTaken = "not taken (--no-slot)";
else if (nothingToRun) slotNotTaken = "not taken (nothing to run)";
else if (!listOnly) slot = await takeSlot();
if (changedForRebuild) await rebuildStalePackages(changedForRebuild);

// Machine-readable protocol lines: hench parses these.
console.log(`test-gate: selected-suites=${labels.join(",")}`);
for (const label of labels) {
  if (reasons?.[label]) console.log(`test-gate: reason ${label}: ${reasons[label]}`);
}

if (listOnly) {
  for (const label of macosRun ? labels : []) {
    const files = filesByLabel[label];
    if (!files) {
      console.log(`${label}: whole suite`);
      continue;
    }
    console.log(`${label}: ${files.length} files`);
    for (const file of files) console.log(`  ${relative(ROOT, file).split("\\").join("/")}`);
  }
  process.exit(0);
}

const suites = labels.map((label) => suiteFor(label, manifests, coverage, filesByLabel[label]));
if (suites.length === 0) console.log("No suites affected by this change — nothing to run.");

mkdirSync(LOG_DIR, { recursive: true });

const results = [];
for (const suite of suites) {
  if (interruptedBy) break;
  console.log(`\n──────── ${suite.label} ────────\n`);
  // Keep going even when one fails: the whole point is that one red suite must
  // not hide the rest.
  const ok = await runSuite(suite.label, suite.binary, suite.args);
  results.push({ label: suite.label, short: suite.short, ok, logPath: logFileFor(suite.label) });
}

const failed = results.filter((r) => !r.ok);
const width = Math.max(...results.map((r) => r.label.length), 0);

console.log(`\n──────── summary ────────\n`);
for (const { label, ok, logPath } of results) {
  // The path only earns its line on a failure — that is when someone needs it,
  // and printing six of them on a green run is noise that trains people to
  // skip the summary.
  const where = ok ? "" : `  → ${relative(ROOT, logPath)}`;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label.padEnd(width)}${where}`);
}
console.log(
  `\n${results.length - failed.length}/${results.length} suites passed` +
  (failed.length > 0 ? ` — failed: ${failed.map((f) => f.label).join(", ")}` : ""),
);
console.log(`test-gate: failed-suites=${failed.map((f) => f.short).join(",")}`);
// The same verdicts for scripts: scripts/coverage-floors.mjs reads it to tell a
// failing test from a coverage floor.
writeFileSync(
  RESULTS_PATH,
  `${JSON.stringify({ suites: results.map(({ short, label, ok, logPath }) => ({ suite: short, label, passed: ok, log: relative(ROOT, logPath) })) }, null, 2)}\n`,
);
if (!slot) console.log(`Validation slot: ${slotNotTaken}`);
else if (slot.nested) console.log("Validation slot: ran inside the slot of the process that started this runner");
else console.log(`Validation slot: queued ${seconds(slot.queueWaitMs)}`);

if (interruptedBy) {
  console.error(`Stopped by ${interruptedBy} after ${results.length}/${suites.length} suites.`);
  await finish(signalExitCode(interruptedBy));
}
await finish(failed.length > 0 ? 1 : 0);
