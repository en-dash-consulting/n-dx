/**
 * Desktop fixture workspace: an isolated hub with two repositories, a linked
 * worktree, an unreachable project and simulated agent runs, for exercising
 * n-dx Desktop without touching a real project, the operator's hub on 3117 or
 * ~/.ndx, and without a single model call.
 *
 *   node packages/desktop/scripts/fixture-workspace.mjs up [--dir <tmp>] [--port <n>]
 *   node packages/desktop/scripts/fixture-workspace.mjs down [--dir <tmp>]
 *
 * Everything lives under one temp dir: `ndx-home/` (NDX_HOME for every process
 * spawned), `alpha/`, `alpha-queue/` (alpha's `feat/queue` worktree), `beta/`,
 * `gamma/` (removed after registration) and `fixture.json`, the state file
 * `down` reads. `down` stops only the pids recorded there, each re-checked
 * against its command line, and deletes the dir only when it carries the state
 * file's marker.
 *
 * Run records are written the way hench writes them (`.hench/runs/<id>.json`).
 * What cannot be simulated honestly is said in the `up` output: the project
 * server calls a run "dashboard-started" only while it holds the spawned
 * `ndx work` as a child, and the hub queues a request only when dashboard
 * runs fill `maxSessions`. Both need a real agent run, so neither is faked.
 *
 * Pure helpers are exported for tests/unit/fixture-workspace.test.ts; the CLI
 * only runs when this file is the entry point.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir, hostname, tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const FIXTURE_KIND = "ndx-desktop-fixture";
export const LIVE_HUB_PORT = 3117;
/** Matches run-staleness.ts (5 min); a "stale" run's heartbeat is older than this. */
export const STALE_AFTER_MS = 5 * 60 * 1000;
export const HEARTBEAT_INTERVAL_MS = 15_000;
const STATE_FILE = "fixture.json";
const HERE = fileURLToPath(import.meta.url);
const CLI = resolve(dirname(HERE), "../../core/cli.js");

// ── pure helpers ────────────────────────────────────────────────────────────

/** `up|down|tick` plus `--dir`/`--port`, in either `--k v` or `--k=v` form. */
export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    const eq = arg.indexOf("=");
    const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    // `fixture-owner` is the tag `down` greps a process's command line for; it carries no meaning here.
    if (key !== "dir" && key !== "port" && key !== "fixture-owner") throw new Error(`Unknown option: --${key}`);
    const value = eq === -1 ? rest[++i] : arg.slice(eq + 1);
    if (!value) throw new Error(`--${key} needs a value`);
    if (key !== "fixture-owner") opts[key] = value;
  }
  if (opts.port !== undefined) {
    const port = Number(opts.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid --port: ${opts.port}`);
    if (port === LIVE_HUB_PORT) throw new Error(`Port ${LIVE_HUB_PORT} is the live hub's; the fixture never uses it`);
    opts.port = port;
  }
  if (command !== "up" && command !== "down" && command !== "tick") {
    throw new Error("Usage: fixture-workspace.mjs up [--dir <tmp>] [--port <n>] | down [--dir <tmp>]");
  }
  return { command, dir: opts.dir, port: opts.port };
}

/** One hench run record, with only the fields the dashboard digest reads. */
export function buildRunRecord(input) {
  const { id, taskId, taskTitle, status, startedAt, lastActivityAt, finishedAt, pid, branch, worktreeRoot, host } = input;
  return {
    id,
    taskId,
    taskTitle,
    status,
    startedAt,
    ...(lastActivityAt ? { lastActivityAt } : {}),
    ...(finishedAt ? { finishedAt } : {}),
    ...(pid ? { pid, host: host ?? hostname() } : {}),
    ...(branch ? { branch } : {}),
    ...(worktreeRoot ? { worktreeRoot } : {}),
    model: "fixture-model",
    vendor: "claude",
    turns: status === "running" ? 7 : 12,
    tokenUsage: { input: 12_000, output: 3_400, cacheCreationInput: 0, cacheReadInput: 0 },
  };
}

const iso = (ms) => new Date(ms).toISOString();

/**
 * The four simulated runs. `where` maps alpha/queue/beta to `{root, branch}`,
 * `tasks` to `{id, title}` and `pids` to the sleeper pids.
 */
export function buildFixtureRuns({ now, where, tasks, pids }) {
  const min = 60_000;
  return [
    {
      project: "alpha", root: where.alpha.root, label: "running, anchor (fresh heartbeat)",
      record: buildRunRecord({
        id: "fixture-alpha-anchor", taskId: tasks.alpha.id, taskTitle: tasks.alpha.title, status: "running",
        startedAt: iso(now - 4 * min), lastActivityAt: iso(now), pid: pids.anchor, branch: where.alpha.branch,
      }),
    },
    {
      project: "alpha", root: where.queue.root, label: "running, feat/queue worktree (fresh heartbeat)",
      record: buildRunRecord({
        id: "fixture-queue-worktree", taskId: tasks.queue.id, taskTitle: tasks.queue.title, status: "running",
        startedAt: iso(now - 2 * min), lastActivityAt: iso(now), pid: pids.worktree, branch: where.queue.branch,
        worktreeRoot: where.queue.root,
      }),
    },
    {
      project: "beta", root: where.beta.root, label: "running, stale (missed heartbeat, pid alive)",
      record: buildRunRecord({
        id: "fixture-beta-stale", taskId: tasks.beta.id, taskTitle: tasks.beta.title, status: "running",
        startedAt: iso(now - 40 * min), lastActivityAt: iso(now - STALE_AFTER_MS - 10 * min), pid: pids.stale,
        branch: where.beta.branch,
      }),
    },
    {
      project: "beta", root: where.beta.root, label: "failed 3 minutes ago",
      record: buildRunRecord({
        id: "fixture-beta-failed", taskId: tasks.betaFailed.id, taskTitle: tasks.betaFailed.title, status: "failed",
        startedAt: iso(now - 13 * min), lastActivityAt: iso(now - 3 * min), finishedAt: iso(now - 3 * min),
        branch: where.beta.branch,
      }),
    },
  ];
}

/** The runs whose heartbeat the ticker keeps fresh (the stale one must stay stale). */
export function heartbeatRunIds(runs) {
  return runs.filter((r) => r.record.status === "running" && !r.label.includes("stale")).map((r) => r.record.id);
}

export function serializeState(state) {
  return `${JSON.stringify({ kind: FIXTURE_KIND, version: 1, ...state }, null, 2)}\n`;
}

/** Parse and validate a state file; throws rather than letting `down` act on a stranger's JSON. */
export function parseState(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("fixture.json is not valid JSON");
  }
  if (!raw || raw.kind !== FIXTURE_KIND || raw.version !== 1) throw new Error("Not an n-dx desktop fixture state file");
  if (typeof raw.dir !== "string" || typeof raw.ndxHome !== "string" || !Number.isInteger(raw.port)) {
    throw new Error("fixture.json is missing dir, ndxHome or port");
  }
  if (raw.port === LIVE_HUB_PORT) throw new Error("fixture.json names the live hub's port");
  const pids = Array.isArray(raw.pids) ? raw.pids : [];
  for (const p of pids) {
    if (!p || !Number.isInteger(p.pid) || p.pid <= 1 || typeof p.role !== "string") throw new Error("fixture.json has a malformed pid entry");
  }
  return { ...raw, pids };
}

/** True when `child` is strictly inside `parent`. */
export function isInside(parent, child) {
  const p = resolve(parent) + sep;
  return resolve(child).startsWith(p) && resolve(child) !== resolve(parent);
}

/** The command line a fixture-owned process carries so `down` can recognise it. */
export function ownerTag(dir) {
  return `--fixture-owner=${dir}`;
}

/**
 * Pids `down` may signal: recorded, and whose live command line still names
 * this fixture (the hub is checked by its recorded pid alone, see `down`). A
 * reused pid fails the check and is left alone.
 */
export function killablePids(state, commandLineOf) {
  const tag = ownerTag(state.dir);
  return state.pids.filter((p) => p.role === "hub" || (commandLineOf(p.pid) ?? "").includes(tag));
}

export function launchCommand(state) {
  return `NDX_HOME=${state.ndxHome} NDX_DESKTOP_HUB_PORT=${state.port} pnpm desktop`;
}

// ── process and file plumbing ──────────────────────────────────────────────

function run(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, { encoding: "utf-8", ...options });
  if (res.status !== 0) {
    throw new Error(`${[cmd, ...args].join(" ")} failed (${res.status}): ${(res.stderr || res.stdout || "").trim().slice(-500)}`);
  }
  return res.stdout;
}

const git = (cwd, ...args) => run("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd });

function commandLineOf(pid) {
  const res = spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf-8" });
  return res.status === 0 ? res.stdout.trim() : null;
}

const isAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === "EPERM"; }
};

function freePort() {
  return new Promise((ok, fail) => {
    const srv = createServer();
    srv.once("error", fail);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => (port === LIVE_HUB_PORT ? freePort().then(ok, fail) : ok(port)));
    });
  });
}

function ndx(env, ...args) {
  return run(process.execPath, [CLI, ...args], { env });
}

/** `.ndx/<tool>` on the current layout, `.<tool>` on the legacy one. */
function toolDir(root, tool) {
  const current = join(root, ".ndx", tool);
  return existsSync(current) || !existsSync(join(root, `.${tool}`)) ? current : join(root, `.${tool}`);
}

/** `rex add <type>` and the id it prints; a v2 task needs `--parent=<change id>`. */
function addItem(env, root, type, title, extra = []) {
  const out = ndx(env, "rex", "add", type, `--title=${title}`, "--no-short-title", "--format=json", ...extra, root);
  const id = /"id"\s*:\s*"([^"]+)"/.exec(out)?.[1];
  if (!id) throw new Error(`Could not read the new ${type} id from: ${out.slice(0, 200)}`);
  return { id, title };
}

function addTask(env, root, parent, title, criterion) {
  return addItem(env, root, "task", title, [`--parent=${parent}`, `--criterion=${criterion}`]);
}

function createRepo(env, dir, name) {
  mkdirSync(dir, { recursive: true });
  ndx(env, "init", "--git", "--no-commit", "--no-llm", "--provider=claude", "--no-claude", "--no-codex", `--project=${name}`, dir);
  const change = addItem(env, dir, "change", `${name}: queue strip and run list`);
  const tasks = [
    addTask(env, dir, change.id, `${name}: wire the queue strip`, "The strip shows queued runs"),
    addTask(env, dir, change.id, `${name}: tidy the run list`, "Runs sort newest first"),
  ];
  git(dir, "add", "-A");
  git(dir, "commit", "-m", "fixture: init n-dx and seed tasks");
  return tasks;
}

function writeRun(root, record) {
  const runs = join(toolDir(root, "hench"), "runs");
  mkdirSync(runs, { recursive: true });
  writeFileSync(join(runs, `${record.id}.json`), `${JSON.stringify(record, null, 2)}\n`);
}

/** `args` is `["-e", code]` or `[script, ...]`; the tag goes after `--` so node does not read it as its own option. */
function spawnOwned(state, role, args) {
  const child = spawn(process.execPath, [...args, ...(args[0] === "-e" ? ["--"] : []), ownerTag(state.dir)], { detached: true, stdio: "ignore", env: { ...process.env, NDX_HOME: state.ndxHome } });
  child.unref();
  state.pids.push({ role, pid: child.pid });
  return child.pid;
}

/**
 * A stand-in for a hench process: it only needs a live pid. It leaves on its
 * own once the fixture's state file is gone, so a `down` that cannot verify a
 * pid (no `ps`) still cannot leak it. Its last argument is the owner tag.
 */
const SLEEP_SCRIPT = [
  "const dir = process.argv.at(-1).split('=').slice(1).join('=');",
  "const fs = require('node:fs');",
  `setInterval(() => { if (!fs.existsSync(dir + '/${STATE_FILE}')) process.exit(0); }, 3000);`,
].join(" ");

async function waitFor(what, probe, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    try { const v = await probe(); if (v) return v; } catch { /* retry until the deadline */ }
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

function hubFetch(state, token, path, init = {}) {
  return fetch(`http://127.0.0.1:${state.port}${path}`, {
    ...init,
    headers: { ...(token ? { "X-Ndx-Token": token } : {}), ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(5_000),
  });
}

// ── commands ────────────────────────────────────────────────────────────────

async function up(opts) {
  const dir = opts.dir ? resolve(opts.dir) : mkdtempSync(join(realpathSync(tmpdir()), "ndx-desktop-fixture-"));
  if (opts.dir && existsSync(dir)) throw new Error(`${dir} already exists; pick a new --dir or run down first`);
  if (!isInside(realpathSync(tmpdir()), dir) && !opts.dir) throw new Error("Refusing a fixture dir outside the temp dir");
  if (isInside(homedir(), dir) && !isInside(tmpdir(), dir) && basename(dir) === ".ndx") throw new Error("Refusing a dir named .ndx");
  mkdirSync(dir, { recursive: true });
  const port = opts.port ?? (await freePort());
  const ndxHome = join(dir, "ndx-home");
  mkdirSync(ndxHome, { recursive: true });
  const state = { dir, ndxHome, port, projects: {}, pids: [] };
  writeFileSync(join(dir, STATE_FILE), serializeState(state)); // so a failed `up` can still be `down`ed
  const save = () => writeFileSync(join(dir, STATE_FILE), serializeState(state));
  const env = { ...process.env, NDX_HOME: ndxHome };
  delete env.N_DX_HOME;
  // maxSessions=1 is what a real queue would need; see the queue note below.
  writeFileSync(join(ndxHome, "config.json"), `${JSON.stringify({ hub: { port, maxSessions: 1 } }, null, 2)}\n`);

  const alpha = join(dir, "alpha");
  const beta = join(dir, "beta");
  const gamma = join(dir, "gamma");
  const queue = join(dir, "alpha-queue");
  const alphaTasks = createRepo(env, alpha, "alpha");
  const betaTasks = createRepo(env, beta, "beta");
  createRepo(env, gamma, "gamma");
  git(alpha, "worktree", "add", "-b", "feat/queue", queue);
  Object.assign(state.projects, { alpha, beta, gamma, queue });
  save();

  for (const root of [alpha, beta, gamma]) ndx(env, "start", `--port=${port}`, root);
  const token = existsSync(join(ndxHome, "auth.token")) ? readFileSync(join(ndxHome, "auth.token"), "utf-8").trim() : null;
  const hubPid = JSON.parse(readFileSync(join(ndxHome, "hub.pid"), "utf-8")).pid;
  state.pids.push({ role: "hub", pid: hubPid });
  save();
  await waitFor("/api/hub/health", async () => (await hubFetch(state, token, "/api/hub/health")).ok);

  // gamma: registered, then its directory removed and its server stopped. The
  // hub keeps the registration and reports no server for it (`stopped`, or
  // `unreachable` when it did not exit cleanly), so a monitor marks it unavailable.
  const listed = await (await hubFetch(state, token, "/api/hub/projects")).json();
  const gammaPid = listed.projects.find((p) => p.id === "gamma")?.pid;
  // Server first, and its directory only once the hub reports it gone: Windows
  // refuses to remove a directory a running process sits in.
  if (Number.isInteger(gammaPid)) process.kill(gammaPid, "SIGTERM");
  await waitFor("gamma to lose its server", async () => {
    const now = await (await hubFetch(state, token, "/api/hub/projects")).json();
    return ["stopped", "unreachable"].includes(now.projects.find((p) => p.id === "gamma")?.status?.state);
  }, 60_000);
  rmSync(gamma, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 });

  const sleepers = {};
  for (const role of ["anchor", "worktree", "stale"]) sleepers[role] = spawnOwned(state, `sleeper-${role}`, ["-e", SLEEP_SCRIPT]);
  const now = Date.now();
  const runs = buildFixtureRuns({
    now,
    where: { alpha: { root: alpha, branch: "main" }, queue: { root: queue, branch: "feat/queue" }, beta: { root: beta, branch: "main" } },
    tasks: { alpha: alphaTasks[0], queue: alphaTasks[1], beta: betaTasks[0], betaFailed: betaTasks[1] },
    pids: sleepers,
  });
  for (const r of runs) writeRun(r.root, r.record);
  state.heartbeat = runs.filter((r) => heartbeatRunIds(runs).includes(r.record.id)).map((r) => ({ root: r.root, id: r.record.id }));
  spawnOwned(state, "ticker", [HERE, "tick", `--dir=${dir}`]);
  save();

  const projects = await (await hubFetch(state, token, "/api/hub/projects")).json();
  console.log(`Fixture ready in ${dir}`);
  console.log(`Hub: http://127.0.0.1:${port}  (NDX_HOME=${ndxHome})`);
  console.log(`Registered: ${JSON.stringify(projects).slice(0, 400)}`);
  for (const r of runs) console.log(`Run ${r.record.id}: ${r.project} — ${r.label}`);
  console.log("Not simulated (needs a real agent run, which the fixture never starts):");
  console.log("  - startedFrom=dashboard: the project server marks a run dashboard-started only while it holds the");
  console.log("    spawned `ndx work`. The fixture's live runs therefore read as terminal-started.");
  console.log("  - a queued request: the hub queues only when dashboard runs fill hub.maxSessions (set to 1 here),");
  console.log("    so /api/hub/queue is an honest empty queue with limits.maxSessions=1.");
  console.log("Launch the desktop app against it:");
  console.log(`  ${launchCommand(state)}`);
  console.log(`Tear down: node packages/desktop/scripts/fixture-workspace.mjs down --dir ${dir}`);
}

function tick(opts) {
  const state = parseState(readFileSync(join(resolve(opts.dir), STATE_FILE), "utf-8"));
  const beat = () => {
    if (!existsSync(join(state.dir, STATE_FILE))) process.exit(0);
    for (const { root, id } of state.heartbeat ?? []) {
      const file = join(toolDir(root, "hench"), "runs", `${id}.json`);
      try {
        const record = JSON.parse(readFileSync(file, "utf-8"));
        record.lastActivityAt = new Date().toISOString();
        writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
      } catch (err) {
        if (!existsSync(state.dir)) process.exit(0);
        throw err;
      }
    }
  };
  beat();
  setInterval(beat, HEARTBEAT_INTERVAL_MS);
  // Leave soon after `down` removes the dir, not up to a beat later.
  setInterval(() => { if (!existsSync(join(state.dir, STATE_FILE))) process.exit(0); }, 3000);
}

function down(opts) {
  if (!opts.dir) throw new Error("down needs --dir <the fixture dir `up` printed>");
  const dir = resolve(opts.dir);
  const state = parseState(readFileSync(join(dir, STATE_FILE), "utf-8"));
  if (resolve(state.dir) !== dir) throw new Error("fixture.json names a different dir; refusing");
  const env = { ...process.env, NDX_HOME: state.ndxHome };
  // The supported stop first (it also stops project servers), scoped to the fixture's home and port.
  spawnSync(process.execPath, [CLI, "hub", "stop", `--port=${state.port}`], { env, stdio: "ignore" });
  const killable = killablePids(state, commandLineOf);
  for (const p of state.pids) {
    if (!killable.includes(p) && isAlive(p.pid)) console.log(`Left ${p.role} (pid ${p.pid}) alone: its command line is not this fixture's, or could not be read; it exits by itself once the dir is gone`);
  }
  for (const p of killable) {
    if (!isAlive(p.pid)) continue;
    try { process.kill(p.pid, "SIGTERM"); console.log(`Stopped ${p.role} (pid ${p.pid})`); } catch (err) {
      if (err.code !== "ESRCH") throw err;
    }
  }
  rmSync(dir, { recursive: true, force: true });
  console.log(`Removed ${dir}`);
}

if (process.argv[1] && resolve(process.argv[1]) === HERE) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.command === "up") await up(opts);
    else if (opts.command === "tick") tick(opts);
    else down(opts);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
