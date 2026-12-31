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
 * test catches the error. A sleep is never thrown: throwing from a timer would
 * change the control flow of a retry loop under test.
 *
 * WHAT A SLEEP IS. A timer with a delay above 0 that settles a promise and is
 * never cancelled. It settles a promise when its callback is a promise's own
 * resolve or reject function (`new Promise((r) => setTimeout(r, ms))`, the
 * shape every `sleep` helper here takes), or when it comes from
 * `node:timers/promises` (and so `util.promisify(setTimeout)`). A delay of 0
 * or none is a yield, not a sleep. It is decided at the end of each test (in
 * `afterEach`; for a timer set in `beforeAll` or `afterAll`, at the end of the
 * file): a timer nobody has cleared by then is a sleep, whether or not it has
 * fired, and a cleared one is not, even when it ran out first. Whether a timer
 * fired is never asked, so machine load cannot change a verdict. A
 * `timers/promises` timer counts as cancelled only when its abort signal has
 * been aborted. A time limit that is never cancelled is therefore a sleep too.
 *
 * What this cannot see — a timer whose callback wraps the resolve
 * (`setTimeout(() => resolve(v), ms)`), or one set only on a slow run — the
 * code check (`tests/unit-tier-wait-scan.mjs`, run by the policy test) reads
 * from the test file's own code. A `sleeps` row is stale only when both agree
 * there is no wait.
 *
 * WIRING. `tests/setup-hermetic-env.js`, which every suite loads, installs
 * this. Setup files run once per test file in both halves of
 * `isolationProjects` (a shared worker reruns them before each file), so the
 * patches are applied once per worker and the guard is switched on or off for
 * each file from `expect.getState().testPath` before the file is imported.
 * Spawns are checked in `tests/hidden-child-process.js`, the `child_process`
 * alias every vitest config uses, through `globalThis[GUARD]`. For a module
 * vitest does not transform (CommonJS, `createRequire`), the real module's
 * `spawnSync`, `execSync` and `execFileSync` are checked, and
 * `ChildProcess.prototype.spawn` catches every async form; a call already
 * checked by the alias is not checked again. In-process `fetch` and socket
 * connects use the loopback rule of the hermetic harness's fetch recorder
 * (`fixtures/no-network/loopback.mjs`), so the two never disagree about what
 * the network is.
 *
 * THE REGISTER. Files that broke the rule when the guard was written are
 * listed, one row per file and reason, in `tests/unit-tier-register.md`. A
 * listed reason is allowed for that file on the systems the row names. Every
 * listed file runs in a worker of its own (`tests/vitest-isolation.mjs` reads
 * the register when the tests start). The register only shrinks: a listed
 * file that ran every test, passed, and never did what its row says fails in
 * `afterAll` as a stale entry. (A file that still lands in a shared worker is
 * never called stale; see `leaveFile`.)
 * `tests/e2e/unit-tier-register-policy.test.js` checks the rows themselves.
 *
 * THE OWNER. In a shared worker (`isolate: false`) work one file leaves
 * running — a kill, a child's close handler, a timer — can make its call while
 * the next file is active. Each file's suite runs inside an AsyncLocalStorage
 * holding the file's path (`aroundAll`, which times only its own setup and
 * teardown, never the suite), so a call knows the file that started it. A
 * timer keeps the owner it was set under. A call owned by another file still
 * fails, but the message names that file as the one to fix; the running
 * file's register rows do not excuse it and it is not counted in that file's
 * `observed`. A file's top-level code and imports run outside `aroundAll`, so
 * a call from there has no owner and the message says so.
 *
 * RECORDING. With `NDX_UNIT_TIER_RECORD=<file>` nothing throws; every attempt,
 * with its owner, and each file's completion are appended to that file as
 * JSON lines, before the call reaches the operating system.
 * `scripts/unit-tier-register.mjs` runs the unit tiers that way, charges each
 * attempt to its owner, and compares the result with the register.
 *
 * @see TESTING.md#unit-tier-guard
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync, readFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { basename, join, relative, sep } from "node:path";
import { inspect } from "node:util";
import { connectTarget, isLocalConnect, isLoopbackUrl } from "./fixtures/no-network/loopback.mjs";
import { findPromiseWaits } from "./unit-tier-wait-scan.mjs";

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
 * The register's rows, read strictly: a missing file, a missing
 * `| File | Reason | Systems | Note |` table, or a table line that is not a
 * row throws, so a broken register is never read as an empty one.
 *
 * @param {string} [path]
 */
export function readRegister(path = process.env.NDX_UNIT_TIER_REGISTER || REGISTER_PATH) {
  const text = readFileSync(path, "utf-8");
  const lines = text.split(/\r?\n/);
  const header = lines.findIndex((l) => /^\|\s*File\s*\|\s*Reason\s*\|\s*Systems\s*\|\s*Note\s*\|\s*$/.test(l));
  if (header < 0) throw new Error(`${path}: no "| File | Reason | Systems | Note |" table`);
  const rows = parseRegister(text);
  for (let i = header + 2; i < lines.length && lines[i].startsWith("|"); i++) {
    if (!rows.some((r) => r.line === i + 1)) throw new Error(`${path}:${i + 1}: not a register row: ${lines[i]}`);
  }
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

const REGISTER_TEXT =
  "The files that broke this rule before it was enforced are listed in tests/unit-tier-register.md, " +
  "which only shrinks (TESTING.md#unit-tier-guard).";

/** How to remove a violation of `reason` from a unit test. */
function wayOut(reason) {
  return reason === "sleeps"
    ? "A timer that settles a promise must be cancelled by the end of the test: cancel a time limit when the " +
        "work finishes, use fake timers, or move the test to tests/integration/ if the wait is real. "
    : "Move the test to tests/integration/, or inject a fake for the dependency. ";
}

/**
 * The error a unit-tier violation throws.
 *
 * @param {string} rel  The file running when the call was made.
 * @param {string} reason  One of REASONS.
 * @param {string} detail  What was attempted.
 * @param {string | null} [owner]  The file whose work made the call: `rel`
 *   (the default) for the running file's own, another path for work it left
 *   behind, `null` when no file is known (top-level code and imports).
 */
export function violationMessage(rel, reason, detail, owner = rel) {
  const rule = `Unit-tier rule: a test in tests/unit/ must not ${RULE_TEXT[reason]} (${reason}: ${detail}).\n`;
  if (owner === rel) {
    return (
      rule +
      `${rel} is a unit test, and TESTING.md defines the unit tier as no I/O and no network. ` +
      wayOut(reason) +
      `Temp-directory file access is allowed. ${REGISTER_TEXT}`
    );
  }
  if (owner === null) {
    return (
      rule +
      `It happened while ${rel} was running, and the file that started it is not known: it may be ${rel}'s own ` +
      "top-level code or imports, which run before any test, or work an earlier file in the same worker left " +
      `running. Find the code that makes this call. If it is in a unit test: ${wayOut(reason)}${REGISTER_TEXT}`
    );
  }
  return (
    rule +
    `${owner} started it, and it ran while ${rel} was running in the same worker. Fix ${owner}: wait for, or ` +
    "cancel, what its test starts (a child process, a kill, a timer) before the test ends. " +
    `The register's rows for the running file do not cover this call (TESTING.md#unit-tier-guard).`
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

/** `program` without directory or `.exe`, lower-cased. */
function programName(program) {
  return basename(String(program ?? "").trim().split("\\").join("/")).toLowerCase().replace(/\.exe$/, "");
}

/**
 * The reason a whole spawn call gives. A `cmd`/`cmd.exe` spawn with `/c` (how
 * `execFileSyncCli` runs a CLI on Windows) is judged by the command line after
 * `/c`, with the outer quote pair `/s` strips removed, so git through cmd.exe
 * is `spawns-git`.
 *
 * @param {unknown} command  The program, or with `shell` the command line.
 * @param {unknown[]} argv
 * @param {{ shell?: boolean }} [options]
 */
export function spawnCallReason(command, argv = [], { shell = false } = {}) {
  if (!shell && programName(command) === "cmd") {
    const at = argv.findIndex((a) => String(a).toLowerCase() === "/c");
    if (at !== -1) {
      let line = argv.slice(at + 1).map(String).join(" ").trim();
      if (line.length > 1 && line.startsWith('"') && line.endsWith('"')) line = line.slice(1, -1).trim();
      return spawnReason(line, { shell: true });
    }
  }
  return spawnReason(command, { shell });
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
  globalThis[GUARD] ??= { installed: false, active: false, owner: new AsyncLocalStorage() };
  return globalThis[GUARD];
}

/**
 * The file whose suite started the current async work, or `null` outside every
 * file's `aroundAll` (top-level code and imports).
 *
 * @returns {string | null}
 */
function currentOwner() {
  return state().owner.getStore() ?? null;
}

function loadRegister() {
  const s = state();
  const path = process.env.NDX_UNIT_TIER_REGISTER || REGISTER_PATH;
  if (s.registerPath !== path) {
    s.register = readRegister(path);
    s.registerPath = path;
  }
  return s.register;
}

function record(entry) {
  const log = state().recordPath;
  if (log) appendFileSync(log, `${JSON.stringify(entry)}\n`);
}

/**
 * Note an attempt while a unit-tier file is active. Throws (and queues) a
 * violation unless the run is recording or the register allows it. Only the
 * running file's own calls, or calls with no known owner, count towards its
 * `observed` and its register rows; work another file left running does not.
 *
 * @param {string} reason  One of REASONS.
 * @param {string} detail  What was attempted, for the message.
 * @param {{ throws?: boolean, delay?: number, owner?: string | null }} [options]
 *   `owner` defaults to the file whose suite started the current async work.
 */
function attempt(reason, detail, { throws = true, delay, owner = currentOwner() } = {}) {
  const s = state();
  if (!s.active) return;
  const leaked = owner !== null && owner !== s.file;
  if (!leaked) s.observed.add(reason);
  if (s.recordPath) {
    record({ file: s.file, owner, reason, detail, ...(delay === undefined ? {} : { delay }), platform: process.platform });
    return;
  }
  if (!leaked && s.allowed.has(reason)) return;
  const error = new Error(violationMessage(s.file, reason, detail, owner));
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
  attempt(spawnCallReason(command, argv, { shell }), `${fnName}(${shown.slice(0, 120)})`);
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
  s.timers = new Map();
  s.inTest = false;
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

/**
 * Judge the promise-settling timers set so far: each one not cancelled by now
 * is a sleep. `scope` "test" judges the timers set during the current test
 * (its `beforeEach` and `afterEach` included), "all" every timer the file has
 * left, those set in `beforeAll` or `afterAll` too.
 *
 * @param {"test" | "all"} [scope]
 */
export function judgeTimers(scope = "all") {
  const s = state();
  if (!s.timers) return;
  for (const [handle, timer] of s.timers) {
    if (scope === "test" && !timer.inTest) continue;
    s.timers.delete(handle);
    if (timer.signal?.aborted) continue;
    attempt("sleeps", `${timer.delay} ms, never cancelled`, { throws: false, delay: timer.delay, owner: timer.owner });
  }
}

/** `afterEach`: judge the test's timers, then fail it with the first violation it queued. */
export function failOnViolations() {
  judgeTimers("test");
  state().inTest = false;
  const [first, ...rest] = takeUnitTierViolations();
  if (!first) return;
  if (rest.length > 0) first.message += `\n(${rest.length} more unit-tier violation(s) in the same test.)`;
  throw first;
}

/** `afterAll` for the file suite: record completion, or fail a stale row. */
export function leaveFile(suite) {
  const s = state();
  if (!s.active) return;
  judgeTimers("all");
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
  // that would start it alone does not. tests/vitest-isolation.mjs gives every
  // registered file its own worker; this keeps the verdict safe for one that
  // still lands in a shared worker (a package config without the split).
  const ownWorker = globalThis.__vitest_worker__?.config?.isolate !== false;
  let stale = complete && ownWorker ? staleReasons(s.allowed, s.observed) : [];
  // A sleeps row also stands while the file's own code writes a wait: one
  // that only runs on a slow machine, or one the run-time rule cannot see.
  if (stale.includes("sleeps") && findPromiseWaits(readFileSync(join(REPO_ROOT, s.file), "utf-8")).length > 0) {
    stale = stale.filter((reason) => reason !== "sleeps");
  }
  if (stale.length > 0) throw new Error(staleMessage(s.file, stale, process.platform));
}

// ---------------------------------------------------------------------------
// Patches, applied once per worker
// ---------------------------------------------------------------------------

/**
 * Remember a promise-settling timer with a delay above 0, to be judged at the
 * end of the test (`judgeTimers`) and charged to the file that set it.
 * `handle` is what a clear call names.
 */
function track(handle, delay, signal) {
  const s = state();
  if (!s.active || !(Number(delay) > 0)) return;
  s.timers.set(handle, { delay: Number(delay), signal, inTest: s.inTest, owner: currentOwner() });
}

/** Forget a timer the code cleared: a cancelled timer is never a sleep. */
function untrack(handle) {
  const timers = state().timers;
  if (!timers || timers.size === 0 || handle == null) return;
  if (timers.delete(handle)) return;
  // `clearTimeout(Number(t))`: Node accepts a timer's primitive id.
  if (typeof handle === "number" || typeof handle === "string") {
    for (const key of timers.keys()) {
      if (typeof key === "object" && Number(key) === Number(handle)) timers.delete(key);
    }
  }
}

/** A timer function that remembers a promise-settling timer before delegating. */
function guardTimer(real, promisified) {
  const wrapped = function (callback, delay, ...rest) {
    const handle = real.call(this, callback, delay, ...rest);
    if (state().active && isPromiseSettler(callback)) track(handle, delay);
    return handle;
  };
  Object.defineProperty(wrapped, "name", { value: real.name });
  if (promisified) {
    Object.defineProperty(wrapped, Symbol.for("nodejs.util.promisify.custom"), { value: promisified, configurable: true });
  }
  return wrapped;
}

/** A clear function that forgets the timer before delegating. */
function guardClear(real) {
  const wrapped = function (handle) {
    if (state().active) untrack(handle);
    return real.call(this, handle);
  };
  Object.defineProperty(wrapped, "name", { value: real.name });
  return wrapped;
}

/**
 * A `timers/promises` function: every call with a delay settles a promise, and
 * only its abort signal cancels it (`setTimeout(ms, value, { signal })`).
 */
function guardPromiseTimer(real) {
  const wrapped = function (delay, value, options, ...rest) {
    if (state().active) track({}, delay, options?.signal);
    return real.call(this, delay, value, options, ...rest);
  };
  Object.defineProperty(wrapped, "name", { value: real.name });
  return wrapped;
}

/** Install the patches (once per worker) and the per-file hooks. */
export function installUnitTierGuard({ aroundAll, beforeEach, afterEach, afterAll, testPath }) {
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
    // The synchronous forms never construct a ChildProcess, so a caller that
    // reaches the real module (CommonJS `require`, `createRequire`) would slip
    // past the backstop above. The async forms all end in that backstop.
    for (const name of ["spawnSync", "execSync", "execFileSync"]) {
      const real = cp[name];
      cp[name] = Object.defineProperty(
        function (...args) {
          // Inside the alias's `through` the call was already checked.
          return state().depth ? real.apply(this, args) : through(name, args, () => real.apply(this, args));
        },
        "name",
        { value: name },
      );
    }

    const net = require("net");
    const realListen = net.Server.prototype.listen;
    net.Server.prototype.listen = function (...args) {
      // Inactive (any file outside a unit tier), the call is Node's own: no
      // formatting that could throw on an option JSON cannot hold (a cycle, a BigInt).
      if (state().active) {
        attempt("listens", `listen(${args.filter((a) => typeof a !== "function").map((a) => inspect(a, { breakLength: Infinity })).join(", ")})`);
      }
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
        if (!isLocalConnect(args)) attempt("network", `connect to ${connectTarget(args).host}`);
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
    timers.clearTimeout = guardClear(timers.clearTimeout);
    timers.clearInterval = guardClear(timers.clearInterval);
    globalThis.setTimeout = guardTimer(globalThis.setTimeout, timersPromises.setTimeout);
    // Kept so packages/web/tests/setup/real-interval-guard.ts can tell it from a leaked fake.
    s.setInterval = globalThis.setInterval = guardTimer(globalThis.setInterval);
    globalThis.clearTimeout = guardClear(globalThis.clearTimeout);
    globalThis.clearInterval = guardClear(globalThis.clearInterval);
    syncBuiltinESMExports();
  }

  enterFile(testPath);
  // Every file, unit tier or not, runs as the owner of the work it starts, so
  // a leak from any file into a unit-tier file names the file to fix. Not
  // `enterWith` at the top level: it reaches the file's imports on some Node
  // versions and nothing on others.
  const owner = s.file;
  aroundAll(async (runSuite) => {
    await s.owner.run(owner, runSuite);
  });
  // Registered first, so it runs before the file's own beforeEach and (hooks
  // run as a stack) this afterEach after the file's own: a limit the file's
  // afterEach cancels is cancelled when the test is judged.
  beforeEach(() => {
    state().inTest = true;
  });
  afterEach(failOnViolations);
  afterAll(({}, suite) => leaveFile(suite));
}
