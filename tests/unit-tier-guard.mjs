/**
 * The unit-tier guard: TESTING.md defines `tests/unit/` as "no I/O, no
 * network", and this makes that true at run time.
 *
 * A test file under a `tests/unit/` directory may not
 *
 * - spawn a process (`spawns-git` when the program is git, else `spawns-process`),
 * - listen on a socket (`listens`),
 * - connect to a host that is not loopback, or `fetch` one (`network`),
 * - wait on a real sleep (`sleeps`).
 *
 * Reading and writing files, temp directories included, stays allowed.
 *
 * The first three throw at the call, before the operating system sees it, and
 * are also queued so that `afterEach` fails the test even when the code under
 * test catches the error. A sleep is queued but never thrown: throwing from a
 * timer would change the control flow of a retry loop under test.
 *
 * WHAT A SLEEP IS. A timer the test awaits whose delay is above 0: a
 * `setTimeout`/`setInterval` whose callback is a promise's own resolve or
 * reject function (`new Promise((r) => setTimeout(r, ms))`, the shape every
 * `sleep` helper here takes), or `setTimeout`/`setInterval` from
 * `node:timers/promises` (and so `util.promisify(setTimeout)`). A delay of 0
 * or none is a yield, not a sleep. The decision is made when the timer is set,
 * never when it fires, so machine load cannot change a verdict; the cost is
 * that a sleep written as `setTimeout(() => resolve(), ms)` is not seen.
 *
 * WIRING. `tests/setup-hermetic-env.js`, which every suite loads, installs
 * this. Setup files run once per test file in both halves of
 * `isolationProjects` (a shared worker reruns them before each file), so the
 * patches are applied once per worker and the guard is switched on or off for
 * each file from `expect.getState().testPath` before the file is imported.
 * Spawns are checked in `tests/hidden-child-process.js`, the `child_process`
 * alias every vitest config uses, through `globalThis[GUARD]`;
 * `ChildProcess.prototype.spawn` is checked too, for a module vitest does not
 * transform. In-process `fetch` and socket connects use the loopback rule of
 * the hermetic harness's fetch recorder (`fixtures/no-network/loopback.mjs`),
 * so the two never disagree about what the network is.
 *
 * THE REGISTER. Files that broke the rule when the guard was written are
 * listed, one row per file and reason, in `tests/unit-tier-register.md`. A
 * listed reason is allowed for that file on the systems the row names. The
 * register only shrinks: a listed file that ran every test in a worker of its
 * own, passed, and never did what its row says fails in `afterAll` as a stale
 * entry. (A shared worker cannot prove that; see `leaveFile`.)
 * `tests/e2e/unit-tier-register-policy.test.js` checks the rows themselves.
 *
 * RECORDING. With `NDX_UNIT_TIER_RECORD=<file>` nothing throws; every attempt
 * and each file's completion are appended to that file as JSON lines, before
 * the call reaches the operating system. `scripts/unit-tier-register.mjs`
 * runs the unit tiers that way and compares the result with the register.
 *
 * @see TESTING.md#unit-tier-guard
 */

import { appendFileSync, readFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { basename, join, relative, sep } from "node:path";
import { isLoopbackHost, isLoopbackUrl } from "./fixtures/no-network/loopback.mjs";

const require = createRequire(import.meta.url);
const REPO_ROOT = join(import.meta.dirname, "..");

/** Key of the worker-wide guard state on `globalThis`. */
export const GUARD = Symbol.for("n-dx.unit-tier-guard");

/** The fixed set of register reasons. */
export const REASONS = /** @type {const} */ (["spawns-git", "spawns-process", "listens", "network", "sleeps"]);

/** The systems a register row can name, as `process.platform` spells them. */
export const SYSTEMS = /** @type {const} */ (["linux", "darwin", "win32"]);

/** The note every `spawns-git` row carries: its move is deferred, not waived. */
export const SPAWNS_GIT_NOTE = "to move to integration";

export const REGISTER_PATH = join(REPO_ROOT, "tests", "unit-tier-register.md");

const RULE_TEXT = {
  "spawns-git": "spawn a process (here git)",
  "spawns-process": "spawn a process",
  listens: "listen on a socket",
  network: "reach the network",
  sleeps: "wait on a real sleep",
};

/** Forward-slash path of `file` relative to the repository root. */
export function repoRelative(file) {
  return relative(REPO_ROOT, file).split(sep).join("/");
}

/** Whether a repository-relative test path is in a unit tier. */
export function isUnitTierFile(rel) {
  return /(^|\/)tests\/unit\//.test(rel);
}

/**
 * Register rows from the Markdown text.
 *
 * @param {string} text
 * @returns {{ file: string, reason: string, systems: string[], note: string, line: number }[]}
 */
export function parseRegister(text) {
  const rows = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const m = /^\|\s*`([^`]+)`\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*$/.exec(raw);
    if (!m) return;
    const systems = m[3] === "all" ? [...SYSTEMS] : m[3].split(/\s*,\s*/).filter(Boolean);
    rows.push({ file: m[1], reason: m[2], systems, note: m[4], line: i + 1 });
  });
  return rows;
}

/**
 * Reasons the register allows for `rel` on `platform`.
 *
 * @param {ReturnType<typeof parseRegister>} rows
 */
export function allowedReasons(rows, rel, platform) {
  return new Set(rows.filter((r) => r.file === rel && r.systems.includes(platform)).map((r) => r.reason));
}

/**
 * Whether a file suite ran every test it declares and all of them passed. Only
 * such a run can prove a register row stale: a skipped test (another system,
 * a `-t` filter, a host that refused a port) may be the one that offends.
 *
 * @param {{ tasks?: any[], mode?: string, result?: { state?: string } }} suite
 */
export function ranCompletely(suite) {
  for (const task of suite.tasks ?? []) {
    if (task.type === "suite") {
      if (!ranCompletely(task)) return false;
    } else if (task.mode !== "run" || task.result?.state !== "pass") {
      return false;
    }
  }
  return true;
}

/**
 * Register rows that a complete, passing run of `rel` on `platform` proved
 * stale: allowed reasons it never attempted.
 */
export function staleReasons(allowed, observed) {
  return [...allowed].filter((reason) => !observed.has(reason)).sort();
}

/** The error a unit-tier violation throws. */
export function violationMessage(rel, reason, detail) {
  return (
    `Unit-tier rule: a test in tests/unit/ must not ${RULE_TEXT[reason]} (${reason}: ${detail}).\n` +
    `${rel} is a unit test, and TESTING.md defines the unit tier as no I/O and no network. ` +
    "Move the test to tests/integration/, or inject a fake for the dependency. " +
    "Temp-directory file access is allowed. The files that broke this rule before it was enforced " +
    "are listed in tests/unit-tier-register.md, which only shrinks (TESTING.md#unit-tier-guard)."
  );
}

export function staleMessage(rel, reasons, platform) {
  return (
    `tests/unit-tier-register.md lists ${rel} for ${reasons.join(", ")}, but on ${platform} the file ran ` +
    "every test, passed, and never did that. Remove the row: the register only shrinks. If the file " +
    "still offends on another system, name only those systems in the row (TESTING.md#unit-tier-guard)."
  );
}

/**
 * The reason a spawn of `program` gives: `spawns-git` for git, else
 * `spawns-process`.
 *
 * @param {unknown} program  The file a spawn starts, or with `{ shell: true }`
 *   the command line a shell runs (whose first word is the program).
 */
export function spawnReason(program, { shell = false } = {}) {
  let file = String(program ?? "").trim();
  if (shell) file = /^"([^"]*)"/.exec(file)?.[1] ?? file.split(/\s+/)[0] ?? "";
  const name = basename(file.split("\\").join("/")).toLowerCase().replace(/\.(exe|cmd|bat)$/, "");
  return name === "git" ? "spawns-git" : "spawns-process";
}

/** Whether `fn` is a promise's own resolve or reject function. */
export function isPromiseSettler(fn) {
  return (
    typeof fn === "function" &&
    fn.name === "" &&
    !Object.prototype.hasOwnProperty.call(fn, "prototype") &&
    /\{\s*\[native code\]\s*\}\s*$/.test(Function.prototype.toString.call(fn))
  );
}

// ---------------------------------------------------------------------------
// Worker state
// ---------------------------------------------------------------------------

/** @returns {Record<string, any>} */
function state() {
  globalThis[GUARD] ??= { installed: false, active: false };
  return globalThis[GUARD];
}

function loadRegister() {
  const s = state();
  const path = process.env.NDX_UNIT_TIER_REGISTER || REGISTER_PATH;
  if (s.registerPath !== path) {
    s.registerPath = path;
    s.register = parseRegister(readFileSync(path, "utf-8"));
  }
  return s.register;
}

function record(entry) {
  const log = state().recordPath;
  if (log) appendFileSync(log, `${JSON.stringify(entry)}\n`);
}

/**
 * Note an attempt by the active file. Throws (and queues) a violation unless
 * the register allows it or the run is recording.
 *
 * @param {string} reason  One of REASONS.
 * @param {string} detail  What was attempted, for the message.
 * @param {{ throws?: boolean, delay?: number }} [options]
 */
function attempt(reason, detail, { throws = true, delay } = {}) {
  const s = state();
  if (!s.active) return;
  s.observed.add(reason);
  if (s.recordPath) {
    record({ file: s.file, reason, detail, ...(delay === undefined ? {} : { delay }), platform: process.platform });
    return;
  }
  if (s.allowed.has(reason)) return;
  const error = new Error(violationMessage(s.file, reason, detail));
  error.name = "UnitTierViolation";
  s.pending.push(error);
  if (throws) throw error;
}

/** Check one `child_process` call by the active file. */
function onSpawn(fnName, args) {
  if (!state().active) return;
  const command = fnName === "fork" ? process.execPath : args[0];
  const argv = Array.isArray(args[1]) ? args[1] : [];
  const options = args.find((a, i) => i > 0 && a !== null && typeof a === "object" && !Array.isArray(a));
  const shell = fnName === "exec" || fnName === "execSync" || Boolean(options?.shell);
  const shown = [command, ...argv].join(" ");
  attempt(spawnReason(command, { shell }), `${fnName}(${shown.slice(0, 120)})`);
}

/**
 * The hook `tests/hidden-child-process.js` calls around every spawn: check the
 * call as the caller wrote it, then run it. While it runs, the
 * `ChildProcess.prototype.spawn` backstop stands down, since it would see
 * `exec("git …")` as a spawn of the shell.
 */
function through(fnName, args, run) {
  const s = state();
  onSpawn(fnName, args);
  s.depth = (s.depth ?? 0) + 1;
  try {
    return run();
  } finally {
    s.depth -= 1;
  }
}

/**
 * Switch the guard on or off for the test file now loading. Called from the
 * setup file's top level, so it runs before the file's own imports.
 *
 * @param {string | undefined} testPath  Absolute path, from expect.getState().
 */
export function enterFile(testPath) {
  const s = state();
  const rel = testPath ? repoRelative(testPath) : "";
  s.file = rel;
  s.active = isUnitTierFile(rel);
  s.observed = new Set();
  s.pending = [];
  s.recordPath = process.env.NDX_UNIT_TIER_RECORD || undefined;
  s.allowed = s.active && !s.recordPath ? allowedReasons(loadRegister(), rel, process.platform) : new Set();
}

/** Drain the violations queued for the current test. */
export function takeUnitTierViolations() {
  const s = state();
  const pending = s.pending ?? [];
  s.pending = [];
  return pending;
}

/** `afterEach`: fail the test with the first violation it queued. */
export function failOnViolations() {
  const [first, ...rest] = takeUnitTierViolations();
  if (!first) return;
  if (rest.length > 0) first.message += `\n(${rest.length} more unit-tier violation(s) in the same test.)`;
  throw first;
}

/** `afterAll` for the file suite: record completion, or fail a stale row. */
export function leaveFile(suite) {
  const s = state();
  if (!s.active) return;
  s.active = false;
  failOnViolations();
  const complete = ranCompletely(suite);
  if (s.recordPath) {
    record({ file: s.file, complete, platform: process.platform });
    return;
  }
  // Only a file in a worker of its own can prove a row stale. In a shared
  // worker (`isolate: false`) a memoised host probe — `which sh`, `vm_stat`,
  // `ioreg` — runs once, for whichever file reaches it first, so a later file
  // that would start it alone does not. Rows are recorded with every file
  // isolated (scripts/unit-tier-register.mjs), so a shared file can only
  // offend less than its rows say, never more.
  const ownWorker = globalThis.__vitest_worker__?.config?.isolate !== false;
  const stale = complete && ownWorker ? staleReasons(s.allowed, s.observed) : [];
  if (stale.length > 0) throw new Error(staleMessage(s.file, stale, process.platform));
}

// ---------------------------------------------------------------------------
// Patches, applied once per worker
// ---------------------------------------------------------------------------

function connectHost(args) {
  const [first, second] = args;
  if (Array.isArray(first)) return connectHost(first); // net's internal normalized form
  if (first !== null && typeof first === "object") {
    if (first.path !== undefined) return { local: true };
    return { host: first.host ?? first.hostname ?? "localhost" };
  }
  if (typeof first === "string" && !/^\d+$/.test(first)) return { local: true }; // IPC path
  return { host: typeof second === "string" ? second : "localhost" };
}

function sleepCheck(delay, isSleep) {
  if (isSleep && Number(delay) > 0) {
    attempt("sleeps", `${Number(delay)} ms`, { throws: false, delay: Number(delay) });
  }
}

/** A timer function that notes an awaited real sleep before delegating. */
function guardTimer(real, promisified) {
  const wrapped = function (callback, delay, ...rest) {
    if (state().active) sleepCheck(delay, isPromiseSettler(callback));
    return real.call(this, callback, delay, ...rest);
  };
  Object.defineProperty(wrapped, "name", { value: real.name });
  if (promisified) {
    Object.defineProperty(wrapped, Symbol.for("nodejs.util.promisify.custom"), { value: promisified, configurable: true });
  }
  return wrapped;
}

/** A `timers/promises` function: every call with a delay is an awaited sleep. */
function guardPromiseTimer(real) {
  const wrapped = function (delay, ...rest) {
    if (state().active) sleepCheck(delay, true);
    return real.call(this, delay, ...rest);
  };
  Object.defineProperty(wrapped, "name", { value: real.name });
  return wrapped;
}

/** Install the patches (once per worker) and the per-file hooks. */
export function installUnitTierGuard({ afterEach, afterAll, testPath }) {
  const s = state();
  if (!s.installed) {
    s.installed = true;
    s.through = through;

    const cp = require("child_process");
    const realChildSpawn = cp.ChildProcess.prototype.spawn;
    cp.ChildProcess.prototype.spawn = function (options) {
      if (!state().depth) onSpawn("spawn", [options?.file, options?.args?.slice(1)]);
      return realChildSpawn.call(this, options);
    };

    const net = require("net");
    const realListen = net.Server.prototype.listen;
    net.Server.prototype.listen = function (...args) {
      attempt("listens", `listen(${args.filter((a) => typeof a !== "function").map((a) => JSON.stringify(a)).join(", ")})`);
      return realListen.apply(this, args);
    };
    const dgram = require("dgram");
    const realBind = dgram.Socket.prototype.bind;
    dgram.Socket.prototype.bind = function (...args) {
      attempt("listens", "dgram bind");
      return realBind.apply(this, args);
    };
    const realConnect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
      if (state().active) {
        const target = connectHost(args);
        if (!target.local && !isLoopbackHost(target.host)) attempt("network", `connect to ${target.host}`);
      }
      return realConnect.apply(this, args);
    };
    if (typeof globalThis.fetch === "function") {
      const realFetch = globalThis.fetch;
      globalThis.fetch = function (input, init) {
        if (state().active) {
          const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url ?? String(input);
          // Only an absolute URL can name a host. Node's fetch rejects a
          // relative one (the viewer's `/api/…` under jsdom) unparsed.
          if (URL.canParse(url) && !isLoopbackUrl(url)) {
            try {
              attempt("network", `fetch ${url}`);
            } catch (error) {
              return Promise.reject(error);
            }
          }
        }
        return realFetch.call(this, input, init);
      };
    }

    const timersPromises = require("timers/promises");
    const realSleep = timersPromises.setTimeout;
    timersPromises.setTimeout = guardPromiseTimer(realSleep);
    timersPromises.setInterval = guardPromiseTimer(timersPromises.setInterval);
    const timers = require("timers");
    timers.setTimeout = guardTimer(timers.setTimeout, timersPromises.setTimeout);
    timers.setInterval = guardTimer(timers.setInterval);
    globalThis.setTimeout = guardTimer(globalThis.setTimeout, timersPromises.setTimeout);
    globalThis.setInterval = guardTimer(globalThis.setInterval);
    syncBuiltinESMExports();
  }

  enterFile(testPath);
  afterEach(failOnViolations);
  afterAll(({}, suite) => leaveFile(suite));
}
