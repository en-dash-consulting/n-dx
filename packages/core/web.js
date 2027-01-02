/**
 * Server orchestration for n-dx.
 *
 * Starts the unified server (@n-dx/web serve) with support for:
 *   - Configurable port (--port, config, default 3117)
 *   - Background/daemon mode (--background)
 *   - PID file management (.n-dx-web.pid)
 *   - Graceful stop (ndx start stop / ndx web stop)
 *   - Peer detection on a busy port: another project's dashboard is left alone
 *     and this one relocates near the requested port (falling back to
 *     3117–3200 only if that neighbourhood is full), rather than being killed
 *
 * Used by both `ndx start` (unified: dashboard + MCP) and `ndx web` (alias).
 *
 * Usage:
 *   ndx start [dir]                  Start server (dashboard + MCP) in foreground
 *   ndx start --port=4000 [dir]      Start on custom port
 *   ndx start --background [dir]     Start detached (daemon mode)
 *   ndx start stop [dir]             Stop a background server
 *   ndx start status [dir]           Check if server is running
 *   ndx start [dir]                  Register with the per-user hub (0.7.0) and
 *                                    serve at http://127.0.0.1:3117/p/<id>/
 *   ndx start --here [dir]           Force the single-project server above
 *
 * ## Hub mode (0.7.0)
 *
 * `ndx start` resolves the repository through git's worktree list, derives a
 * stable project id, starts the hub daemon if it is not already answering,
 * registers this repository (and this worktree) with it, and prints the
 * project's URL and MCP endpoints. The hub runs one `web serve` child per
 * repository on an ephemeral port, so two repositories never collide on 3117.
 * The orchestration rule holds: the hub is spawned (`tools.web hub`) and
 * talked to over node:http, never imported.
 *
 * This is the default; `--here` (or `web.mode: "here"` in .n-dx.json) gets the
 * single-project server that owns the port itself. `stop` unregisters this
 * worktree rather than killing the shared hub — the project's server stays up
 * while another worktree is registered, and the hub exits with its last
 * project unless `hub.keepAlive` is set in the per-user `config.json`. `ndx hub
 * status` and `ndx hub stop` address the hub itself.
 */

import { spawn, execFileSync } from "child_process";
import { get as httpGet, request as httpRequest } from "http";
import { createConnection } from "net";
import { createHash, randomBytes } from "crypto";
import { readFile, writeFile, unlink, access } from "fs/promises";
import { realpathSync, readFileSync, readdirSync, readlinkSync, mkdirSync, writeFileSync, chmodSync, renameSync, statSync } from "fs";
import { basename, dirname, join, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { NDX_HOME_ENV, resolveLayout, resolveNdxHome } from "./layout.js";
import { terminateTreeByPid } from "./child-lifecycle.js";
import { execFileSyncCli } from "./win-spawn.js";
import { localConfigIsRepositoryConfig } from "./claude-integration.js";
import { packageBuildIdentity } from "./build-identity.mjs";
import { ensureSourceBuild } from "./source-build.js";
import {
  countLiveHenchLocks,
  deferredHubSignInFix,
  formatReplacementResult,
  hubAuthReason,
  hubFaultReason,
  changedHubNote,
  hubReplacementNotice,
  keptTokenHubNote,
  liveWorkAnswer,
  planHubReplacement,
  spawnReplacementHub,
} from "./hub-replacement.js";

/**
 * Core's own CLI, beside this file. Not `join(__dir, "cli.js")`: callers pass
 * `__dir` as the n-dx root (the monorepo, or the folder holding the installed
 * packages), which holds no `cli.js`.
 */
const NDX_CLI = fileURLToPath(new URL("./cli.js", import.meta.url));

const DEFAULT_PORT = 3117;

/**
 * A server's state-file paths in a project.
 *
 * A function of the project rather than a pair of names, because the
 * dashboard's markers moved into `.ndx/` with everything else: where they live
 * is the resolver's answer, and only it knows which layout `dir` is on.
 *
 * @callback ServerFiles
 * @param {string} dir  Project root.
 * @returns {{pid: string, port: string}}  Absolute paths.
 */

/** @type {ServerFiles} State-file paths for the dashboard server. */
const DASHBOARD_FILES = (dir) => {
  const { webPidFile, webPortFile } = resolveLayout(dir);
  return { pid: webPidFile, port: webPortFile };
};

// Mirrors the server's own fallback allocator (PORT_RANGE_START / PORT_RANGE_END
// in packages/web/src/server/port.ts). Duplicated rather than imported: this is
// the orchestration tier, which spawns packages instead of importing them.
const PORT_RANGE_START = 3117;
const PORT_RANGE_END = 3200;

/**
 * Ports browsers and Node's fetch refuse to open ("bad port",
 * https://fetch.spec.whatwg.org/#port-blocking). Never picked as a fallback;
 * one the user asks for is used. Mirrors packages/web/src/server/port.ts, for
 * the reason above; tests/integration/browser-blocked-ports-contract.test.js
 * keeps the two equal.
 */
export const BROWSER_BLOCKED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95,
  101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179,
  389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587,
  601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061,
  6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

/** Highest valid TCP port — `net.createConnection` throws ERR_SOCKET_BAD_PORT above this. */
const MAX_PORT = 65535;

/** Ceiling on the port probe: a dashboard answers /api/status in single-digit ms. */
const PROBE_TIMEOUT_MS = 1_500;

/** Ceiling on waiting for a --background server to listen; cut short if it dies. */
const BACKGROUND_READY_TIMEOUT_MS = 30_000;

/** Cap on the probe response we will buffer — the real payload is a few KB. */
const PROBE_MAX_BYTES = 256 * 1024;

// ── Output helpers ───────────────────────────────────────────────────────────
// Orchestration files avoid importing from packages (they spawn CLIs instead).
// These local helpers mirror @n-dx/llm-client's output.ts for consistency.

/** Print informational output. Suppressed in quiet mode. */
function log(...args) {
  if (!_quiet) console.log(...args);
}

let _quiet = false;

// ── Helpers ──────────────────────────────────────────────────────────────────

async function fileExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Load the project config and return the web.port if configured.
 */
async function loadConfigPort(dir) {
  const configPath = resolveLayout(dir).configFile;
  if (!(await fileExists(configPath))) return undefined;
  try {
    const raw = await readFile(configPath, "utf-8");
    const config = JSON.parse(raw);
    const port = config?.web?.port;
    if (typeof port === "number" && port > 0) return port;
  } catch {
    // ignore malformed config
  }
  return undefined;
}

/**
 * Check if a port is in use by attempting a TCP connection.
 *
 * A port outside 0–65535 is treated as "in use" rather than probed: passing
 * it to `net.createConnection` throws ERR_SOCKET_BAD_PORT synchronously
 * (inside the Promise executor, so it becomes a rejection), which previously
 * crashed callers like {@link findRelocationPort} instead of skipping the
 * invalid candidate.
 */
export function isPortInUse(port) {
  if (!Number.isInteger(port) || port < 0 || port > MAX_PORT) {
    return Promise.resolve(true);
  }
  return new Promise((res) => {
    const sock = createConnection({ port, host: "127.0.0.1" });
    sock.once("connect", () => {
      sock.destroy();
      res(true);
    });
    sock.once("error", () => {
      res(false);
    });
  });
}

/**
 * Find the first free port in [start, end], skipping `exclude` and
 * {@link BROWSER_BLOCKED_PORTS}.
 * Returns the port, or null when every port in the range is taken.
 */
export async function findFreePortInRange(
  exclude,
  start = PORT_RANGE_START,
  end = PORT_RANGE_END,
  isPortInUseFn = isPortInUse,
) {
  for (let p = start; p <= end; p++) {
    if (p === exclude || BROWSER_BLOCKED_PORTS.has(p)) continue;
    if (!(await isPortInUseFn(p))) return p;
  }
  return null;
}

/**
 * Width of the near-port scan window in {@link findRelocationPort}, matching
 * the span of the default range (3117–3200 inclusive) so the two windows are
 * the same size.
 */
const NEAR_PORT_WINDOW = PORT_RANGE_END - PORT_RANGE_START;

/**
 * Choose a port to relocate a peer's request to.
 *
 * Scans upward from `requestedPort` first — `requestedPort + 1` through
 * `requestedPort + nearWindowSize` — so an operator's explicit `--port` or
 * `web.port` survives relocation in its own neighbourhood instead of being
 * silently replaced by a port inside 3117–3200. Falls back to the default
 * range only when that neighbourhood is entirely taken.
 *
 * For the default port (3117) the near window already covers 3118–3200
 * exactly, so behaviour there is unchanged: it still walks 3118, 3119, … .
 *
 * The window's upper bound is clamped to 65535, the highest valid TCP port —
 * otherwise a requested port near the top of the range (e.g. 65535 itself)
 * pushes the scan past 65535 and into candidates that crash the probe. When
 * `requestedPort` is already 65535 the clamped window is empty and this
 * falls straight through to the 3117–3200 fallback.
 *
 * @param {number} requestedPort
 * @param {number} [nearWindowSize] Exposed for tests; production callers use the default.
 * @param {(port: number) => Promise<boolean>} [isPortInUseFn] Availability probe; production callers use the socket probe.
 * @returns {Promise<number|null>} The chosen port, or null when neither window has one free.
 */
export async function findRelocationPort(
  requestedPort,
  nearWindowSize = NEAR_PORT_WINDOW,
  isPortInUseFn = isPortInUse,
) {
  const near = await findFreePortInRange(
    requestedPort,
    requestedPort + 1,
    Math.min(requestedPort + nearWindowSize, MAX_PORT),
    isPortInUseFn,
  );
  if (near !== null) return near;
  return findFreePortInRange(requestedPort, PORT_RANGE_START, PORT_RANGE_END, isPortInUseFn);
}

/**
 * GET http://127.0.0.1:<port>/api/status and return the parsed JSON body.
 *
 * Returns null for anything that is not a parseable 200 — no listener, a
 * connection reset, a non-JSON body, a timeout, an oversized response. The
 * caller treats null as "cannot identify the occupant", which keeps the
 * pre-existing kill path in charge whenever the probe is inconclusive.
 *
 * Plain node:http on purpose: this is the orchestration tier, which must not
 * import from packages.
 *
 * @param {number} port
 * @param {number} [timeoutMs]
 * @param {string} [path]  Endpoint to probe. Default `/api/status`.
 * @returns {Promise<unknown>} Parsed body, or null.
 */
export function probeStatusEndpoint(port, timeoutMs = PROBE_TIMEOUT_MS, path = "/api/status") {
  return new Promise((res) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      res(value);
    };

    const req = httpGet(
      { host: "127.0.0.1", port, path, timeout: timeoutMs },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          req.destroy();
          done(null);
          return;
        }
        let body = "";
        response.setEncoding("utf-8");
        response.on("data", (chunk) => {
          body += chunk;
          if (body.length > PROBE_MAX_BYTES) {
            req.destroy();
            done(null);
          }
        });
        response.on("end", () => {
          try {
            done(JSON.parse(body));
          } catch {
            done(null);
          }
        });
        response.on("error", () => done(null));
      },
    );

    // `timeout` above only arms the socket timer; it does not abort the request.
    req.on("timeout", () => {
      req.destroy();
      done(null);
    });
    req.on("error", () => done(null));
  });
}

/**
 * Does `port` answer like an n-dx server that wants a token we do not have?
 *
 * Both the dashboard and the hub refuse a token-less request with 401 and
 * `WWW-Authenticate: Bearer realm="n-dx"` (request-security.ts and
 * hub/request-guard.ts). Such a server answers every probe 401, so
 * {@link probeStatusEndpoint} returns null and {@link probeHubEndpoint} finds
 * no hub — which used to send it down the kill path. A dashboard started under
 * another home's token (another user, another N_DX_HOME, a parallel test) is
 * not this invocation's to kill unless {@link findOwnDashboardOnPort} shows it
 * is this directory's own server.
 *
 * @param {number} port
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>}
 */
export function probeTokenProtectedNdx(port, timeoutMs = PROBE_TIMEOUT_MS) {
  return new Promise((res) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      res(value);
    };
    const req = httpGet({ host: "127.0.0.1", port, path: "/api/status", timeout: timeoutMs }, (response) => {
      const challenge = String(response.headers["www-authenticate"] ?? "");
      response.resume();
      req.destroy();
      done(response.statusCode === 401 && /realm="n-dx"/.test(challenge));
    });
    req.on("timeout", () => {
      req.destroy();
      done(false);
    });
    req.on("error", () => done(false));
  });
}

/**
 * Who is on the port, according to its /api/status response.
 *
 * @typedef {{ kind: "peer", projectDir: string }
 *          | { kind: "self", projectDir: string }
 *          | { kind: "unknown" }} PortOccupant
 */

/**
 * Canonicalize a path for self/peer comparison.
 *
 * `resolve()` alone normalises separators and `..` segments but does not
 * resolve symlinks and does not case-fold, so the same directory reached
 * through a symlink (or, on win32, a different drive-letter/path casing)
 * compares unequal to itself. `realpathSync.native` fixes both — it also
 * returns the on-disk canonical casing on win32 — but requires the path to
 * exist. When it does not (deleted out from under the caller, or a payload
 * describing a directory this process cannot stat), fall back to the plain
 * `resolve()` form rather than throwing.
 *
 * @param {string} pathLike
 * @returns {string}
 */
function canonicalizePath(pathLike) {
  const resolved = resolve(pathLike);
  try {
    return realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

/**
 * Decide what a probed /api/status payload says about the port's occupant.
 *
 *   peer     — an n-dx dashboard serving a DIFFERENT directory. Must not be
 *              killed; the caller relocates to another port instead.
 *   self     — an n-dx dashboard serving THIS directory with no live PID file
 *              (deleted, or started from another checkout of the same tree).
 *              Restarting it is the documented idempotent behaviour of
 *              `ndx start`, so the caller keeps the existing kill path.
 *   unknown  — not an n-dx dashboard, or one too old to report `projectDir`.
 *              Attribution is impossible, so the caller keeps the existing
 *              kill path rather than guessing.
 *
 * @param {unknown} payload  Parsed /api/status body, or null.
 * @param {string} absDir    Absolute project directory this invocation serves.
 * @returns {PortOccupant}
 */
export function classifyPortOccupant(payload, absDir) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { kind: "unknown" };
  }
  // Shape check against the dashboard status payload — see ProjectStatus in
  // packages/web/src/server/routes-status.ts. A bare `projectDir` on some
  // unrelated service's JSON must not read as an n-dx server.
  for (const key of ["sv", "rex", "hench"]) {
    const section = payload[key];
    if (!section || typeof section !== "object") return { kind: "unknown" };
  }
  const served = payload.projectDir;
  if (typeof served !== "string" || served.length === 0) return { kind: "unknown" };

  const resolved = canonicalizePath(served);
  return resolved === canonicalizePath(absDir)
    ? { kind: "self", projectDir: resolved }
    : { kind: "peer", projectDir: resolved };
}

/**
 * Is the n-dx hub listening on `port`?
 *
 * The hub must never be killed to free a port. It is a per-user daemon
 * supervising one server per registered project, so SIGKILLing it to make room
 * for a single-project `ndx start --here` orphans every child it was running —
 * other repositories, other worktrees, none of them this invocation's business.
 *
 * `/api/status` cannot answer this. With one project registered the hub
 * *aliases* the root to that project, so the status probe returns that
 * project's payload and the hub reads as an ordinary dashboard (`self` when it
 * happens to serve this directory — straight into the kill path); with several
 * registered, root requests answer 409 and it reads as `unknown`, which is the
 * kill path too. `/api/hub/health` is the hub's own endpoint and no project
 * server answers it.
 *
 * @param {number} port
 * @returns {Promise<{pid: number, projects: number} | null>} Hub identity, or null.
 */
export async function probeHubEndpoint(port) {
  const payload = await probeStatusEndpoint(port, PROBE_TIMEOUT_MS, "/api/hub/health");
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  // Shape check against hub/routes.ts `/health`: `registryPath` is the field
  // no project server has, so an unrelated `ok: true` service is not a hub.
  if (payload.ok !== true || typeof payload.registryPath !== "string") return null;
  if (typeof payload.pid !== "number") return null;
  return { pid: payload.pid, projects: typeof payload.projects === "number" ? payload.projects : 0 };
}

/**
 * Pids of the processes *listening* on `port`, in the order the platform query
 * reports them. Returns [] when nothing is listening, or when no usable query
 * tool is present — the caller treats both as "do not kill".
 *
 * Listening sockets only, which is the whole point. A bare `lsof -ti tcp:<port>`
 * also lists every CLIENT holding a socket on that port, so a browser tab, a
 * curl, or a poller with a CLOSE_WAIT socket to the dashboard ranked as a
 * candidate victim — above the listener, whenever it was the older process.
 *
 * @param {number} port
 * @returns {number[]} Distinct listener pids.
 */
export function listenerPidsOnPort(port) {
  return queryPortListeners(port).pids;
}

/**
 * @typedef {object} PortListenerQuery
 * @property {number[]} pids          Distinct listener pids that could be attributed.
 * @property {boolean} unattributed   A listening socket was seen whose owner could not
 *                                    be named (another user's process, under `ss` or /proc).
 * @property {string[]} missing       Query tools that are not installed here.
 */

/**
 * Who listens on `port`, and how sure the answer is.
 *
 * Windows asks `netstat -ano`. Elsewhere `lsof -sTCP:LISTEN` answers first;
 * on Linux, where lsof is often absent (Debian slim, Docker images) or a
 * busybox build without `-sTCP`, `ss -ltnp` and then `/proc/net/tcp{,6}` plus
 * `/proc/<pid>/fd` answer instead. The fallbacks see a socket even when they
 * cannot see its owner (another account's process), and report that as
 * `unattributed` so an identity check can refuse rather than take an empty
 * list for "nobody".
 *
 * @param {number} port
 * @param {{ platform?: string, run?: typeof execFileSyncCli, procRoot?: string }} [deps]
 * @returns {PortListenerQuery}
 */
export function queryPortListeners(port, { platform = process.platform, run = execFileSyncCli, procRoot = "/proc" } = {}) {
  const missing = [];
  const capture = (cmd, args) => {
    try {
      return run(cmd, args, { encoding: "utf-8", stdio: ["pipe", "pipe", "ignore"] });
    } catch (err) {
      if (err?.code === "ENOENT") missing.push(cmd);
      // Otherwise a non-zero exit: lsof exits 1 on no match.
      return null;
    }
  };

  if (platform === "win32") {
    const out = capture("netstat", ["-ano"]);
    const pids = new Set();
    for (const line of (out ?? "").split("\n")) {
      // Look for lines like "  TCP    127.0.0.1:3117    0.0.0.0:0    LISTENING    12345"
      const m = line.match(/TCP\s+[\d.]+:(\d+)\s+[\d.:]+\s+LISTENING\s+(\d+)/i);
      if (m && parseInt(m[1], 10) === port) pids.add(parseInt(m[2], 10));
    }
    return { pids: [...pids], unattributed: false, missing };
  }

  // -sTCP:LISTEN drops the clients. An lsof too old to support it errors out,
  // which reads as "no answer" and moves on to the next query.
  const lsof = capture("lsof", ["-t", "-sTCP:LISTEN", "-i", `tcp:${port}`]);
  const fromLsof = [...new Set((lsof ?? "").split("\n").map((l) => parseInt(l.trim(), 10)).filter((n) => !isNaN(n)))];
  if (fromLsof.length > 0 || platform !== "linux") return { pids: fromLsof, unattributed: false, missing };

  const ss = capture("ss", ["-ltnp"]);
  if (ss !== null) {
    const parsed = parseSsListeners(ss, port);
    if (parsed.pids.length > 0 || parsed.unattributed) return { ...parsed, missing };
  }

  return { ...procNetListeners(port, procRoot), missing };
}

/**
 * Listeners on `port` from `ss -ltnp` output. A LISTEN line with no
 * `users:(…)` is a socket whose owner `ss` was not allowed to see.
 *
 * @param {string} text
 * @param {number} port
 * @returns {{ pids: number[], unattributed: boolean }}
 */
export function parseSsListeners(text, port) {
  const pids = new Set();
  let unattributed = false;
  for (const line of text.split("\n")) {
    const cols = line.trim().split(/\s+/);
    if (cols[0] !== "LISTEN" || cols.length < 4) continue;
    const local = cols[3];
    const cut = local.lastIndexOf(":");
    if (cut === -1 || parseInt(local.slice(cut + 1), 10) !== port) continue;
    const found = [...line.matchAll(/pid=(\d+)/g)].map((m) => parseInt(m[1], 10));
    if (found.length === 0) unattributed = true;
    for (const pid of found) pids.add(pid);
  }
  return { pids: [...pids], unattributed };
}

/**
 * Listening socket inodes on `port` from the text of `/proc/net/tcp` or
 * `/proc/net/tcp6` (state `0A` is LISTEN; the port is hex after the colon).
 *
 * @param {string} text
 * @param {number} port
 * @returns {string[]} Socket inodes.
 */
export function parseProcNetTcp(text, port) {
  const inodes = [];
  for (const line of text.split("\n").slice(1)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 10 || cols[3] !== "0A") continue;
    const cut = cols[1].lastIndexOf(":");
    if (cut === -1 || parseInt(cols[1].slice(cut + 1), 16) !== port) continue;
    inodes.push(cols[9]);
  }
  return inodes;
}

/**
 * Listeners on `port` read straight from /proc: the listening inodes, then
 * whichever process this user can see holding each one as an fd.
 *
 * @param {number} port
 * @param {string} procRoot
 * @returns {{ pids: number[], unattributed: boolean }}
 */
function procNetListeners(port, procRoot) {
  const inodes = new Set();
  for (const table of ["tcp", "tcp6"]) {
    try {
      for (const inode of parseProcNetTcp(readFileSync(join(procRoot, "net", table), "utf-8"), port)) inodes.add(inode);
    } catch { /* no such table (IPv6 off) */ }
  }
  if (inodes.size === 0) return { pids: [], unattributed: false };

  const owners = new Map();
  let entries = [];
  try { entries = readdirSync(procRoot); } catch { entries = []; }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    let fds;
    try { fds = readdirSync(join(procRoot, entry, "fd")); } catch { continue; }
    for (const fd of fds) {
      let target;
      try { target = readlinkSync(join(procRoot, entry, "fd", fd)); } catch { continue; }
      const m = /^socket:\[(\d+)\]$/.exec(target);
      if (m && inodes.has(m[1])) owners.set(m[1], parseInt(entry, 10));
    }
  }
  const pids = [...new Set(owners.values())];
  return { pids, unattributed: owners.size < inodes.size };
}

/**
 * The project directory a dashboard process was told to serve, read from its
 * command line, or null when the line is not a dashboard's.
 *
 * runWeb launches the server as `<web cli> serve --port=N <absDir>`, optionally
 * followed by `--token-file=<path>` and `--debug`/`--verbose` (see serveArgs
 * there). `ps` joins argv with spaces, so a directory containing spaces is
 * recovered by anchoring on that known tail rather than by splitting.
 *
 * @param {string} commandLine  Space-joined argv, as `ps -o args=` prints it.
 * @returns {string | null}
 */
export function servedDirFromCommandLine(commandLine) {
  const m = /(?:^|\s)serve --port=\d+ (.+?)(?: --token-file=.*?)?(?: --(?:debug|verbose))?$/.exec(commandLine.trim());
  return m ? m[1] : null;
}

/**
 * Owner uid and command line of `pid`, or null where they cannot be read.
 *
 * POSIX only, through `ps` (macOS and Linux both accept these flags; `-ww`
 * stops the line being cut at the terminal width). Windows returns null: its
 * command-line query differs per release, and null means "unidentified",
 * which leaves the occupant running.
 *
 * @param {number} pid
 * @returns {{ uid: number, commandLine: string } | null}
 */
function readProcessIdentity(pid) {
  if (process.platform === "win32") return null;
  try {
    const out = execFileSyncCli("ps", ["-ww", "-o", "uid=", "-o", "args=", "-p", String(pid)], {
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "ignore"],
    });
    const m = /^\s*(\d+)\s+(.*)$/s.exec(out.replace(/\n+$/, ""));
    return m ? { uid: Number(m[1]), commandLine: m[2] } : null;
  } catch {
    // ps exits non-zero when the pid is gone.
    return null;
  }
}

/**
 * Is the server listening on `port` this user's own dashboard for `absDir`?
 *
 * Asked only of a token-protected n-dx server, which answers every token-less
 * probe 401 and so cannot say which directory it serves. Its PID file can be
 * gone while it keeps running (`git clean -fdx`, or a start from another
 * checkout of the tree), and `ndx start` restarts its own untracked server by
 * contract. Identification is by process, never by sending the per-user token
 * to whoever holds the port: the sole listener must be owned by this uid and
 * have been launched to serve this directory. Anything less is unidentified.
 *
 * @param {number} port
 * @param {string} absDir
 * @returns {{ pid: number } | null}  The listener, when it is ours.
 */
export function findOwnDashboardOnPort(port, absDir) {
  const target = selectKillTarget(listenerPidsOnPort(port));
  if (target.refuse) return null;
  const identity = readProcessIdentity(target.pid);
  if (!identity || identity.uid !== process.getuid?.()) return null;
  const served = servedDirFromCommandLine(identity.commandLine);
  if (!served) return null;
  return canonicalizePath(served) === canonicalizePath(absDir) ? { pid: target.pid } : null;
}

/**
 * Decide which of `pids` to SIGKILL, or why not to.
 *
 * Pure, so the whom-to-kill decision is assertable without a process holding a
 * real socket. Every refusal is a case where killing would be a guess:
 *
 *   none      → the query named nobody; there is nothing to signal
 *   self      → this process is among the listeners (in-process test servers
 *               have exactly this shape). Without the guard, a regression in
 *               the peer branch does not fail an assertion — it SIGKILLs the
 *               test runner, and CI reports a dead worker instead of a bug.
 *   ambiguous → several listeners (SO_REUSEPORT, a pre-fork server). Picking
 *               the first is the arbitrary choice that made this function
 *               dangerous; failing loudly leaves the operator `--port=N`.
 *
 * @param {number[]} pids     Listener pids, from {@link listenerPidsOnPort}.
 * @param {number} [selfPid]  This process's pid.
 * @returns {{pid: number} | {refuse: "none" | "self"} | {refuse: "ambiguous", pids: number[]}}
 */
export function selectKillTarget(pids, selfPid = process.pid) {
  if (pids.length === 0) return { refuse: "none" };
  // Self-preservation outranks ambiguity: whichever pid we picked, signalling
  // from a list that includes us risks killing the decider.
  if (pids.includes(selfPid)) return { refuse: "self" };
  if (pids.length > 1) return { refuse: "ambiguous", pids };
  return { pid: pids[0] };
}

/**
 * Find and kill whichever process is listening on `port`.
 * Returns true if the port was freed, false if it was not.
 *
 * Callers must first rule out a peer dashboard via {@link probeStatusEndpoint}
 * plus {@link classifyPortOccupant}: this SIGKILLs whatever it finds, and the
 * occupant of 3117 is frequently another project's `ndx start`. The probe
 * decides *whether* to kill; {@link selectKillTarget} decides *whom*, and it
 * refuses rather than guess — the caller reports the port as uncleared.
 */
export async function killPortOccupant(port) {
  try {
    const target = selectKillTarget(listenerPidsOnPort(port));
    if (target.refuse) {
      if (target.refuse === "ambiguous") {
        // Loud, because the alternative is killing one of them at random.
        console.error(
          `Port ${port} has ${target.pids.length} listening processes (PIDs ${target.pids.join(", ")}); ` +
          "refusing to guess which to stop.",
        );
      }
      return false;
    }
    const pid = target.pid;

    if (process.platform === "win32") {
      execFileSyncCli("taskkill", ["/F", "/PID", String(pid)], { stdio: "ignore" });
    } else {
      // SIGKILL direct, rather than spawning /bin/kill for a number we already have.
      process.kill(pid, "SIGKILL");
    }
    // Wait for the port to free up
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 200));
      if (!(await isPortInUse(port))) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Read the port file written by the server process.
 * Returns the actual port number or null.
 */
async function readPortFile(dir, files = DASHBOARD_FILES) {
  const portPath = files(dir).port;
  if (!(await fileExists(portPath))) return null;
  try {
    const raw = await readFile(portPath, "utf-8");
    const port = parseInt(raw.trim(), 10);
    return isNaN(port) ? null : port;
  } catch {
    return null;
  }
}

/**
 * Remove the port file.
 */
export async function removePortFile(dir, files = DASHBOARD_FILES) {
  const portPath = files(dir).port;
  try {
    await unlink(portPath);
  } catch {
    // ignore
  }
}

/**
 * Wait for the server process to write its port file, polling at intervals.
 * Returns the actual port, or null if the timeout expires or `isAlive` reports
 * the server gone.
 */
export async function waitForPortFile(dir, timeoutMs = 5000, intervalMs = 100, files = DASHBOARD_FILES, isAlive = () => true) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const port = await readPortFile(dir, files);
    if (port !== null) return port;
    // A dead server will never write it; stop waiting rather than run out the clock.
    if (!isAlive()) return null;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return null;
}

/**
 * Read the PID file for a given project directory.
 * Returns { pid, port } or null.
 */
export async function readPidFile(dir, files = DASHBOARD_FILES) {
  const pidPath = files(dir).pid;
  if (!(await fileExists(pidPath))) return null;
  try {
    const raw = await readFile(pidPath, "utf-8");
    const data = JSON.parse(raw);
    return data;
  } catch {
    return null;
  }
}

/**
 * Write PID file with process info.
 */
async function writePidFile(dir, pid, port, files = DASHBOARD_FILES) {
  const pidPath = files(dir).pid;
  await writeFile(
    pidPath,
    JSON.stringify({ pid, port, startedAt: new Date().toISOString() }, null, 2) + "\n",
    "utf-8",
  );
}

/**
 * Write the marker files a hub-served directory keeps for compatibility.
 *
 * The port marker carries the HUB's port, so `ndx refresh --live-server`
 * (which reads only that file and POSTs /api/reload to it) keeps working: the
 * hub forwards the signal to this project's server. The pid marker records
 * the hub's pid tagged `via: "hub"` so every reader of that file — `stop`,
 * `status`, refresh's conflict detection — can tell a hub registration from a
 * single-project server and must not kill the hub for it.
 */
export async function writeHubMarkerFiles(dir, { hubPid, hubPort, projectId }) {
  const { pid: pidPath, port: portPath } = DASHBOARD_FILES(dir);
  await writeFile(
    pidPath,
    JSON.stringify(
      { pid: hubPid, port: hubPort, startedAt: new Date().toISOString(), via: "hub", projectId },
      null,
      2,
    ) + "\n",
    "utf-8",
  );
  await writeFile(portPath, String(hubPort) + "\n", "utf-8");
}

/** True when a pid file records a hub registration rather than a server of its own. */
export function isHubMarker(info) {
  return Boolean(info) && info.via === "hub";
}

/**
 * Remove PID file.
 */
export async function removePidFile(dir, files = DASHBOARD_FILES) {
  const pidPath = files(dir).pid;
  try {
    await unlink(pidPath);
  } catch {
    // ignore
  }
}

/**
 * Whether `pid` names a process this user can signal. EPERM — another
 * account's process — counts as not running: the callers wait on a hub or a
 * child this ndx started, and a foreign process at that pid means theirs has
 * exited and the pid was reused. A server recorded in a pid file is judged by
 * {@link probeRecordedServer} instead, which tells another user's live server
 * from a reused pid.
 */
export function isProcessRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * What the server a pid file records is now: "ours" (running, this user's to
 * stop), "foreign" (running under another account) or "gone".
 *
 * EPERM alone does not make a server foreign. A crashed or rebooted-away
 * server leaves its pid file, and on Windows its pid is soon reused by a
 * service this user cannot open: reading that as another user's server would
 * keep `ndx start stop` and `ndx refresh` refusing a stale pid file for as
 * long as the service runs. Another account's live server still listens on
 * the port it recorded; a reused pid does not.
 *
 * Something listening on that port is not enough, though: the port is freed
 * with the crash and the next `ndx start` elsewhere often takes it. So the
 * listener has to be the recorded pid. A listener attributed to another pid
 * means the recorded server is gone; one this user cannot attribute at all
 * (an `ss` line with no owner, or a port that accepts a connection while the
 * query names nobody, as lsof does for another account on macOS) could be
 * the recorded server and keeps the files. No recorded port means nothing
 * can show the server is alive, so the file is stale.
 *
 * @param {string} dir
 * @param {{ pid: number, port?: number }} info  The pid file's contents
 * @param {ServerFiles} [files]
 * @param {{ queryListeners?: typeof queryPortListeners, portInUse?: typeof isPortInUse }} [deps]
 * @returns {Promise<"ours" | "foreign" | "gone">}
 */
export async function probeRecordedServer(
  dir,
  info,
  files = DASHBOARD_FILES,
  { queryListeners = queryPortListeners, portInUse = isPortInUse } = {},
) {
  const ownership = probeProcessOwnership(info.pid);
  if (ownership !== "foreign") return ownership;
  const port = (await readPortFile(dir, files)) ?? info.port;
  if (!Number.isInteger(port) || port <= 0 || port > MAX_PORT) return "gone";
  const listeners = queryListeners(port);
  if (listeners.pids.includes(info.pid) || listeners.unattributed) return "foreign";
  if (listeners.pids.length > 0) return "gone";
  return (await portInUse(port)) ? "foreign" : "gone";
}

// ── Subcommands ──────────────────────────────────────────────────────────────

// The poll-until-exit helper that used to live here is gone: it existed only to
// support this file's own SIGTERM → grace → SIGKILL sequence, which now comes from
// child-lifecycle's terminateTreeByPid. Nothing else imported it.

/**
 * Stop a running background server and everything it spawned.
 *
 * Escalates SIGTERM → grace period → SIGKILL via child-lifecycle's shared
 * primitive, which also reaches the server's CHILDREN — `taskkill /T` on Windows,
 * a process-group signal on POSIX (the server is started detached, so it leads a
 * group there).
 *
 * The default grace period is intentionally short (2 s) so the CLI stop
 * command stays responsive.  For servers that need longer, pass gracePeriodMs
 * explicitly or set N_DX_STOP_GRACE_MS in the environment.
 *
 * @param {string} dir
 * @param {string} [label]
 * @param {number} [gracePeriodMs]  Grace period before SIGKILL. Default: 2 000 ms.
 * @param {ServerFiles} [files]  State-file paths. Defaults to the dashboard's.
 */
async function stopServer(dir, label = "n-dx server", gracePeriodMs = Number(process.env.N_DX_STOP_GRACE_MS ?? 2_000), files = DASHBOARD_FILES, hubPortFlag = null) {
  const info = await readPidFile(dir, files);
  if (!info) {
    log("No background server found.");
    return true;
  }

  // A hub marker names the hub's pid, not a server of this directory's own.
  // Killing it would take every other dashboard on the machine down, so stop
  // means "unregister this worktree" — the hub decides what that implies for
  // the project's server and for itself.
  if (isHubMarker(info)) {
    return unregisterFromHub(dir, info, label, hubPortFlag);
  }

  const state = await probeRecordedServer(dir, info, files);
  if (state === "gone") {
    log("Server process is no longer running (stale PID file).");
    await removePidFile(dir, files);
    await removePortFile(dir, files);
    return true;
  }
  if (state === "foreign") {
    console.error(`Could not stop ${label} (PID ${info.pid}): permission denied.`);
    return false;
  }

  // Delegated to child-lifecycle so the SIGTERM → grace → SIGKILL escalation
  // exists once in this package. It also takes the server's CHILDREN with it: this
  // used to signal only the recorded PID, which on Windows meant TerminateProcess
  // on one process and every `rex analyze` / `hench run` it had spawned orphaned —
  // and the server is started `detached: true`, which puts it outside libuv's job
  // object, so nothing else would have reaped them either.
  //
  // The result is deliberately not consulted — see the contract on
  // terminateTreeByPid, which cli.js's stop path follows for the same reason.
  // This used to branch on it and warn that the server "did not exit", one line
  // above the "Stopped" line below: a contradiction, and the warning was the
  // wrong half, because a signallable pid after SIGKILL is as likely to be a
  // zombie awaiting reaping as a survivor.
  await terminateTreeByPid(info.pid, {
    // web.js keeps its own, shorter grace period: `ndx start stop` is interactive
    // and must stay responsive, where child-lifecycle's tracker defaults to 5s for
    // shutdown. Consolidating the mechanism must not change the latency.
    forceKillTimeoutMs: gracePeriodMs,
  });

  log(`Stopped ${label} (PID ${info.pid}, port ${info.port}).`);
  await removePidFile(dir, files);
  await removePortFile(dir, files);
  return true;
}

/**
 * Show status of a background server.
 */
async function showStatus(dir, port, label = "n-dx server", files = DASHBOARD_FILES, hubPortFlag = null) {
  const info = await readPidFile(dir, files);
  if (!info) {
    // This user's hub may be up without this directory registered with it —
    // and on the default port, the hub *is* the process on the port, which
    // the generic note below would call "another process".
    const hub = await findOwnRunningHub(hubHome(), hubPortFlag);
    const shownDir = resolve(dir) === resolve(process.cwd()) ? "." : dir;
    for (const line of formatUnrecordedStatus({ port, hub, portInUse: await isPortInUse(port), dir: shownDir })) log(line);
    return;
  }

  if (isHubMarker(info)) {
    const hubPorts = await knownHubPorts(hubHome(), hubPortFlag);
    const health = await markerHubRequest(info, hubPorts, "GET", "/api/hub/health");
    const project = health.status === 200
      ? await markerHubRequest(info, hubPorts, "GET", `/api/hub/projects/${encodeURIComponent(info.projectId)}`)
      : { status: 0, body: null };
    for (const line of formatHubStatus({ label, marker: info, health, project })) log(line);
    return;
  }

  // The port file reflects the actual port the server bound to (may differ
  // from the PID file's port if dynamic allocation kicked in).
  const actualPort = (await readPortFile(dir, files)) ?? info.port;
  const running = (await probeRecordedServer(dir, info, files)) !== "gone";
  const portActive = await isPortInUse(actualPort);

  if (running && portActive) {
    log(`${label} is running (PID ${info.pid}, port ${actualPort}).`);
    log(`  URL: http://127.0.0.1:${actualPort}`);
    log(`  MCP (rex):          http://127.0.0.1:${actualPort}/mcp/rex`);
    log(`  MCP (sourcevision): http://127.0.0.1:${actualPort}/mcp/sourcevision`);
    log(`  Started: ${info.startedAt}`);
  } else if (running) {
    log(`Server process is running (PID ${info.pid}) but port ${actualPort} is not responding.`);
  } else {
    log("Server process is no longer running (stale PID file).");
    await removePidFile(dir, files);
    await removePortFile(dir, files);
  }
}

/**
 * What `ndx start status` says for a directory with no pid or marker file.
 * Pure, so the wording is unit-tested.
 *
 * "No registration is recorded", not "not registered": the record is the
 * marker file in the directory, and the hub's registry may still hold the
 * project after the marker was deleted (a `git clean`). Running the start
 * command is right either way — registering again is idempotent.
 *
 * @param {object} args
 * @param {number} args.port            The dashboard port this directory would use.
 * @param {{ port: number, pid: number } | null} args.hub  This user's hub, when one answers.
 * @param {boolean} args.portInUse      Whether something listens on `port`.
 * @param {string} [args.dir]           The directory, as the start command should name it.
 * @returns {string[]}
 */
export function formatUnrecordedStatus({ port, hub, portInUse, dir = "." }) {
  const lines = [];
  if (hub) {
    const target = /\s/.test(dir) ? `"${dir}"` : dir;
    lines.push(
      `The n-dx hub is running on port ${hub.port} (PID ${hub.pid}), but no registration with it is recorded for this directory.`,
      `  Run 'ndx start ${target}' to register it.`,
    );
  } else {
    lines.push("No background server recorded.");
  }
  // The hub on another port says nothing about who holds this one.
  if (portInUse && hub?.port !== port) lines.push(`Note: Port ${port} is in use by another process.`);
  return lines;
}

/**
 * This user's hub, on one of {@link knownHubPorts}, when one is listening and
 * is identified as theirs; null otherwise. Nothing credentialed is sent to a
 * listener that is not.
 *
 * @param {string} home
 * @param {number | null} flagPort
 * @returns {Promise<{ port: number, pid: number } | null>}
 */
async function findOwnRunningHub(home, flagPort) {
  for (const port of await knownHubPorts(home, flagPort)) {
    if (!(await isPortInUse(port))) continue;
    const own = await identifyOwnHub(port, home);
    if (own.ok) return { port, pid: own.pid };
  }
  return null;
}

// ── Hub mode (0.7.0) ─────────────────────────────────────────────────────────

const HUB_DEFAULT_PORT = 3117;
const HUB_REGISTRY_FILE = "hub.json";
const HUB_PID_FILE = "hub.pid";
/**
 * The one-shot file a hub writes its live browser sessions to when this ndx
 * replaces it, for the new hub to take at startup (packages/web/src/hub/
 * session-handover.ts names it too). `ndx hub stop` removes it, so a plain
 * stop still signs every tab out.
 */
export const SESSION_HANDOVER_FILE = "hub-sessions.handover.json";

/** Remove any session hand-over in `home`; nothing to remove is fine. */
async function discardSessionHandover(home) {
  await unlink(join(home, SESSION_HANDOVER_FILE)).catch(() => {});
}
const HUB_CONFIG_FILE = "config.json";
/** How long a freshly spawned hub gets to answer /api/hub/health. */
const HUB_START_TIMEOUT_MS = 15_000;
/** Registering spawns the project server; the hub waits for its port before answering. */
const HUB_REGISTER_TIMEOUT_MS = 60_000;
/** Unregistering stops a project server (SIGTERM → grace → SIGKILL) before answering. */
const HUB_UNREGISTER_TIMEOUT_MS = 30_000;
/** `ndx hub stop`: long enough for the hub to stop every project server in order. */
const HUB_STOP_GRACE_MS = Number(process.env.N_DX_STOP_GRACE_MS ?? 10_000);
/** A hand-over, for an update or a plain replacement: the hub sweeps held runs and asks every project server before it writes. */
const HUB_HANDOVER_TIMEOUT_MS = 30_000;

/** The per-user directory — the same resolution the hub itself uses. */
export function hubHome() {
  return resolveNdxHome();
}

// ── Per-user dashboard token ────────────────────────────────────────────────
// Loopback is shared by every account on a host, so the hub and the project
// servers require a token that lives in the user's ndx home with owner-only
// modes. This file manages it the same way the web package does
// (`@n-dx/llm-client`'s auth-token.ts) — the orchestration tier spawns rather
// than imports, so the few lines are repeated here, as layout.js repeats the
// home resolver. `ndx start` creates it, passes `--token-file` to whatever it
// spawns, sends it on its own probes, and prints a URL that carries it once.
// `--no-auth`, `web.auth: false` in the machine-local config file
// (.n-dx.local.json), or `web.auth: false` in `<ndx home>/config.json` turns
// it off. The shared project config file is meant to be committed, so a
// `false` there is reported and ignored — see resolveAuthEnabled.
//
// The token is only ever sent to a listener identified as this user's own hub
// (identifyOwnHub): the hub's pid from the 0700 ndx home, alive, owned by this
// uid, and the sole listener on the port. A port held by anything else gets no
// credentialed request at all.

export const AUTH_TOKEN_FILENAME = "auth.token";

/** Where this user's token lives, whether or not it exists yet. */
export function authTokenPath(home = hubHome()) {
  return join(home, AUTH_TOKEN_FILENAME);
}

/** The token in `path`, or null when the file is missing or empty. */
export function readAuthTokenFile(path = authTokenPath()) {
  try {
    const value = readFileSync(path, "utf-8").trim();
    return value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

/**
 * Tighten a token file readable by anyone but its owner. The twin of
 * `repairTokenMode` in `@n-dx/llm-client`'s auth-token.ts: creating the file
 * 0600 does nothing for one an older n-dx, an editor or a restored backup left
 * at 0644, and that file would otherwise stay exposed for good.
 */
function repairTokenFileMode(path) {
  try {
    if ((statSync(path).mode & 0o077) !== 0) chmodSync(path, 0o600);
  } catch { /* modes are advisory on some filesystems */ }
}

/** Read the token, creating it (dir 0700, file 0600) when absent; repair the mode of one that exists. */
export function ensureAuthTokenFile(path = authTokenPath()) {
  const existing = readAuthTokenFile(path);
  if (existing) {
    repairTokenFileMode(path);
    return existing;
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString("base64url");
  writeFileSync(path, `${token}\n`, { encoding: "utf-8", mode: 0o600 });
  try { chmodSync(path, 0o600); } catch { /* modes are advisory on some filesystems */ }
  return token;
}

/**
 * Create-or-read the token, or explain why the server starts without one.
 * A home directory that cannot be written (a read-only profile, a sandbox)
 * must not stop the dashboard from starting; it did not need the token
 * before, and the warning says what was skipped and how to turn it off.
 */
function resolveStartToken(enabled, home) {
  if (!enabled) return { tokenFile: null, token: null };
  const tokenFile = authTokenPath(home);
  try {
    return { tokenFile, token: ensureAuthTokenFile(tokenFile) };
  } catch (err) {
    console.error(`Warning: could not create the dashboard token at ${tokenFile} (${err.code ?? err.message}); starting without it. To silence this, pass --no-auth, or run 'ndx config web.auth false .', which writes it to .n-dx.local.json in this project (created if missing).`);
    return { tokenFile: null, token: null };
  }
}

/**
 * A dashboard URL carrying a single-use landing nonce (`?ndx_nonce=`), which
 * the page exchanges for a session credential of its own. Never the per-user
 * token: a printed or opened URL lands in `ps` output, the browser history and
 * terminal scrollback. See packages/web/src/shared/auth.ts.
 */
export function urlWithNonce(base, nonce) {
  if (!nonce) return base;
  return `${base}${base.includes("?") ? "&" : "?"}ndx_nonce=${encodeURIComponent(nonce)}`;
}

/**
 * A hub-served project's dashboard URL: what `ndx start` prints, and what
 * `--open` hands the browser.
 *
 * One function for both because they must not differ: the nonce in it is
 * what signs the browser in, so `--open` on a URL without one opened a page
 * that could only show its sign-in notice while the terminal showed a working
 * link.
 */
export function hubDashboardUrl(hubPort, projectId, nonce) {
  return urlWithNonce(`http://127.0.0.1:${hubPort}/p/${encodeURIComponent(projectId)}/`, nonce);
}

/**
 * Ask a server this process has identified as this user's own for a landing
 * nonce (`POST /api/auth/nonce`, with the per-user token). `request` is
 * {@link credentialedHubRequest} for the hub, or a direct request to a
 * single-project server whose listener was checked first. `nonce` is null
 * when it cannot be had; `status` says why — see {@link noNonceNote}.
 *
 * @returns {Promise<{ nonce: string | null, status: number }>}
 */
async function mintLandingNonce(request) {
  const { status, body } = await request("POST", "/api/auth/nonce");
  return { nonce: status === 200 && typeof body?.nonce === "string" ? body.nonce : null, status };
}

/**
 * A single-project server's landing nonce, asked of `port` only
 * once its one listener is `pid` — the process `ndx start` itself spawned —
 * so the per-user token goes nowhere else.
 *
 * @returns {Promise<{ nonce: string | null, status: number }>}
 */
async function mintNonceFromSpawnedServer(port, pid) {
  const listeners = listenerPidsOnPort(port);
  if (listeners.length !== 1 || listeners[0] !== pid) return { nonce: null, status: 0 };
  return mintLandingNonce((method, path) => serverRequest(port, method, path));
}

/** One JSON request to a local server, carrying the per-user token. `{status: 0}` when unreachable. */
function serverRequest(port, method, path, timeoutMs = PROBE_TIMEOUT_MS) {
  return hubRequest(port, method, path, undefined, timeoutMs, { sendToken: true });
}

/**
 * Answers to `POST /api/auth/nonce` that mean the server has no such route: a
 * build from before landing nonces. A hub that old proxies the root request
 * and answers 409 once several projects are registered; a project server
 * answers 404.
 */
const NONCE_ROUTE_MISSING = new Set([404, 405, 409]);

/**
 * The checkout a source-linked `@n-dx/web` sits in (`<checkout>/packages/web`).
 *
 * @param {import("./build-identity.mjs").PackageBuildIdentity} web
 */
function checkoutOf(web) {
  return web.packageDir ? dirname(dirname(web.packageDir)) : null;
}

/**
 * Which server a fix is for, and the commands that stop and start it.
 *
 * @typedef {object} ServerCommands
 * @property {"hub" | "here"} kind  The per-user hub, or a single-project server.
 * @property {string} stop          The command that stops it.
 * @property {string} start         The command that starts it again as the same kind of server.
 */

/**
 * The single-project server `ndx <commandName>` started, by the commands that
 * address it again. `--here` is always named: a bare `ndx start` registers
 * with the hub instead.
 *
 * @param {string} commandName  "start" or "web".
 * @returns {ServerCommands}
 */
export function hereServerCommands(commandName) {
  return { kind: "here", stop: `ndx ${commandName} --here stop`, start: `ndx ${commandName} --here` };
}

/**
 * The commands that bring a server back in line with this ndx. Pure, so the
 * wording is unit-tested.
 *
 * A source-linked `dist/` that lags its source is rebuilt before any server
 * is spawned (source-build.js), so what is left is a server that is still
 * older than this ndx: a hub kept running across a rebuild or upgrade, or a
 * single-project server whose build is older even though it was just spawned.
 * The second is rebuilt and respawned once by `ndx start` itself
 * ({@link runWeb}); this names what remains when that did not help.
 *
 * @param {import("./build-identity.mjs").PackageBuildIdentity} web  The web build this ndx spawns.
 * @param {ServerCommands} server  Which server, and how to stop and start it.
 * @returns {string}
 */
export function serverRefreshFix(web, server) {
  // A hub older than this ndx is replaced (runHubMode), not refreshed by hand.
  // A single-project server was just spawned from the dist/ on disk, so a
  // restart would start the same build again.
  return web.sourceLinked
    ? `it was rebuilt from ${checkoutOf(web) ?? "its checkout"} and started again, and still cannot; send the token from ${authTokenPath()} as X-Ndx-Token instead`
    : "reinstall n-dx so @n-dx/web matches this ndx";
}

/**
 * What to print beside a URL that could not be given a nonce while a token
 * is required. Pure, so the wording is unit-tested.
 *
 * A server without the nonce route is older than this ndx, and the note says
 * so with a fix that works ({@link serverRefreshFix}). Anything else — a
 * timeout, a refused token — is worth one more try.
 *
 * @param {number} status  What `POST /api/auth/nonce` answered (0: nothing).
 * @param {string} fix     {@link serverRefreshFix}'s answer for this server.
 * @returns {string}
 */
export function noNonceNote(status, fix) {
  if (NONCE_ROUTE_MISSING.has(status)) {
    return `  (no sign-in link: the server is older than this ndx and cannot issue one — ${fix})`;
  }
  return "  (could not get a sign-in link from the server; run 'ndx start' again)";
}

/**
 * The warning for a lagging `@n-dx/web` whose automatic rebuild failed: the
 * build's own output, and that the command carries on with the build it has.
 * Pure.
 *
 * @param {string} failure  {@link ensureSourceBuild}'s `failed` message, build output included.
 * @param {string} webEntry
 * @returns {string}
 */
export function rebuildFailedWarning(failure, webEntry) {
  return `Warning: ${failure}\n  Going on with the existing build in ${dirname(dirname(webEntry))}, which is older than its source.`;
}

/**
 * Bring the web build about to be spawned up to date: a source-linked dist/
 * that lags its source would run older code than this CLI, so it is rebuilt
 * first. Prints what the caller's user needs to know and returns the
 * {@link ensureSourceBuild} result, or null (after printing the error) when
 * the command cannot go on.
 *
 * @param {string} webEntry
 */
async function prepareWebBuild(webEntry) {
  const built = await ensureSourceBuild(webEntry, { checkLag: true });
  // An install with no source cannot rebuild: say so, and let the spawn report what it can.
  if (!built.ok && built.reinstall) console.error(`Warning: ${built.message}`);
  else if (!built.ok) {
    console.error(`Error: ${built.message}`);
    return null;
  }
  // A lagging build that could not be rebuilt still runs: say why it is older.
  if (built.ok && built.failed) console.error(rebuildFailedWarning(built.failed, webEntry));
  return built;
}

/**
 * Whether a missing nonce from a single-project server this command just
 * spawned is worth one forced rebuild and respawn: the route is missing (the
 * build is older than this ndx), the install is source-linked (there is
 * source to rebuild from), and this run has not already tried. Pure.
 *
 * @param {number} status  What `POST /api/auth/nonce` answered.
 * @param {import("./build-identity.mjs").PackageBuildIdentity} web
 * @param {boolean} alreadyRebuilt
 * @returns {boolean}
 */
export function shouldRebuildForNonce(status, web, alreadyRebuilt) {
  return NONCE_ROUTE_MISSING.has(status) && web.sourceLinked && !alreadyRebuilt;
}

/**
 * Order two package versions, `major.minor.patch[-prerelease]`: negative when
 * `a` is older, positive when newer, 0 when equal, null when either cannot be
 * read. A prerelease sorts before its release; prerelease identifiers compare
 * numerically when both are numbers, as text otherwise (semver's rule). Pure.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number | null}
 */
export function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(String(v).trim());
    return m ? { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split(".") : [] } : null;
  };
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (x.pre.length === 0 || y.pre.length === 0) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

/**
 * One spelling of a directory, for telling whether two paths are the same
 * checkout: symlinks resolved, and case folded where the filesystem folds it.
 *
 * @param {string} dir
 * @returns {string}
 */
export function canonicalDir(dir) {
  let real = resolve(dir);
  try {
    real = realpathSync.native(real);
  } catch {
    // Gone or unreadable: compared as given.
  }
  return process.platform === "win32" || process.platform === "darwin" ? real.toLowerCase() : real;
}

/**
 * What to do about the running hub's build, given the `@n-dx/web` this ndx
 * would start. Pure, so every branch is unit-tested.
 *
 * `build` is `/api/hub/health`'s `build` field: `{ version, sourceHash,
 * packageRoot }`. The hub is replaced only when it is older than this ndx:
 *
 * - no build identity at all — it predates the field, and so this ndx;
 * - an older `@n-dx/web` version;
 * - the same version from a different build *of this same checkout*
 *   (`packageRoot` is this ndx's own web package) — a rebuild since the hub
 *   started.
 *
 * A newer hub is never replaced: that would downgrade it. A hub started from
 * another checkout, or one too old to say which, is not either: two
 * source-linked checkouts would otherwise take turns replacing each other,
 * restarting every project server each time. Those get a note that says why
 * the hub keeps serving, and asks nothing of the operator.
 *
 * @param {unknown} build
 * @param {import("./build-identity.mjs").PackageBuildIdentity} web
 * @param {(a: string, b: string) => boolean} [sameDir]  Whether two package roots are one directory.
 * @returns {{ action: "keep" } | { action: "replace", text: string } | { action: "leave", note: string }}
 */
export function judgeHubBuild(build, web, sameDir = (a, b) => canonicalDir(a) === canonicalDir(b)) {
  if (!build || typeof build !== "object") {
    return { action: "replace", text: "the running n-dx hub predates this ndx (it reports no build identity)" };
  }
  const { version, sourceHash, packageRoot } = /** @type {{ version?: unknown, sourceHash?: unknown, packageRoot?: unknown }} */ (build);
  if (typeof version === "string" && web.version && version !== web.version) {
    const order = compareVersions(version, web.version);
    if (order === null) {
      return { action: "leave", note: `The running n-dx hub is @n-dx/web ${version}, which this ndx (${web.version}) cannot order against its own; it keeps serving.` };
    }
    if (order < 0) {
      return { action: "replace", text: `the running n-dx hub is @n-dx/web ${version}, older than the ${web.version} this ndx starts` };
    }
    if (order > 0) {
      return { action: "leave", note: `The running n-dx hub is @n-dx/web ${version}, newer than this ndx's ${web.version}; it keeps serving.` };
    }
  }
  if (typeof sourceHash === "string" && web.sourceHash && sourceHash !== web.sourceHash) {
    const builds = `(${sourceHash.slice(0, 12)}; on disk now: ${web.sourceHash.slice(0, 12)})`;
    if (typeof packageRoot === "string" && web.packageDir && sameDir(packageRoot, web.packageDir)) {
      return { action: "replace", text: `the running n-dx hub was started from an earlier build of this checkout's @n-dx/web ${builds}` };
    }
    const where = typeof packageRoot === "string" ? `another checkout's @n-dx/web (${packageRoot})` : "a build of @n-dx/web that does not say which checkout it came from";
    return { action: "leave", note: `The running n-dx hub was started from ${where}, not this ndx's; it keeps serving.` };
  }
  return { action: "keep" };
}

/**
 * {@link judgeHubBuild}'s verdict once the automatic rebuild is known. When
 * it failed, the build a replacement would start is the one that could not
 * be rebuilt, so replacing would restart every project onto nothing newer:
 * the hub keeps serving, and the note says why. Pure.
 *
 * @param {ReturnType<typeof judgeHubBuild>} judged
 * @param {boolean} rebuildFailed
 * @returns {ReturnType<typeof judgeHubBuild>}
 */
export function afterRebuild(judged, rebuildFailed) {
  if (judged.action !== "replace" || !rebuildFailed) return judged;
  return { action: "leave", note: `The running n-dx hub is older than this ndx (${judged.text}), but @n-dx/web could not be rebuilt, so it keeps serving.` };
}

/**
 * Whether the per-user token is required, from the three places that may turn
 * it off and the one that may not. Pure, so the rule is unit-tested.
 *
 * `--no-auth`, `web.auth: false` in the machine-local config file, and
 * `web.auth: false` in the user's own `<ndx home>/config.json` each turn the
 * token off. The shared project config file is the one a repository ships, so
 * a `false` there is ignored and reported: a checkout must not be able to
 * serve itself without the token to whoever clones it. The same holds for a
 * machine-local file the repository commits (`localTracked`): ignoring it in
 * `.gitignore` does not untrack it, so it is repository content too.
 *
 * @param {object} args
 * @param {unknown} args.shared     `web.auth` from the shared project config file
 * @param {unknown} args.local      `web.auth` from the machine-local config file
 * @param {unknown} args.user       `web.auth` from `<ndx home>/config.json`
 * @param {boolean} args.noAuthFlag `--no-auth` on the command line
 * @param {boolean} [args.localTracked] The machine-local file is in the repository's index
 * @param {string}  args.sharedFile Path of the shared config file, for the warning
 * @param {string}  args.localFile  Path of the machine-local config file, for the warning
 * @param {string}  args.userFile   Path of the user config file, for the warning
 * @returns {{ enabled: boolean, warning: string | null }}
 */
export function resolveAuthEnabled({ shared, local, user, noAuthFlag, localTracked = false, sharedFile, localFile, userFile }) {
  if (noAuthFlag || user === false) return { enabled: false, warning: null };
  if (local === false && !localTracked) return { enabled: false, warning: null };
  if (local === false) {
    return {
      enabled: true,
      warning:
        `Warning: web.auth=false in ${localFile} was ignored — the repository commits that file. ` +
        `Untrack it (git rm --cached), set web.auth in ${userFile}, or pass --no-auth.`,
    };
  }
  if (shared === false) {
    return {
      enabled: true,
      warning:
        `Warning: web.auth=false in ${sharedFile} was ignored — that file is shared with the repository. ` +
        `Set it in ${localFile} or ${userFile}, or pass --no-auth.`,
    };
  }
  return { enabled: true, warning: null };
}

/** The `web` block of `<ndx home>/config.json`, or `{}`. */
async function loadUserWebConfig(home = hubHome()) {
  try {
    const web = JSON.parse(await readFile(join(home, HUB_CONFIG_FILE), "utf-8"))?.web;
    return web && typeof web === "object" ? web : {};
  } catch {
    return {};
  }
}

/** Apply {@link resolveAuthEnabled} to the project's config files, printing its warning. */
export async function loadAuthEnabled(dir, noAuthFlag = false, home = hubHome()) {
  const layout = resolveLayout(dir);
  const local = (await loadWebConfigFrom(layout.localConfigFile)).auth;
  const { enabled, warning } = resolveAuthEnabled({
    shared: (await loadWebConfig(dir)).auth,
    local,
    user: (await loadUserWebConfig(home)).auth,
    noAuthFlag,
    // Asked only when the local file would turn auth off: it spawns `hench
    // trust status`, which owns the tracked-file rules (case variants, git
    // unable to answer), so core does not grow a second copy of them.
    localTracked: !noAuthFlag && local === false ? localConfigIsRepositoryConfig(layout.root) : false,
    sharedFile: layout.configFile,
    localFile: layout.localConfigFile,
    userFile: join(home, HUB_CONFIG_FILE),
  });
  if (warning) console.error(warning);
  return enabled;
}

/** Hub port: `<hub home>/config.json` → `{ "hub": { "port": N } }`, default 3117. */
export async function loadHubPort(home = hubHome()) {
  try {
    const raw = await readFile(join(home, HUB_CONFIG_FILE), "utf-8");
    const port = JSON.parse(raw)?.hub?.port;
    if (Number.isInteger(port) && port > 0 && port <= MAX_PORT) return port;
  } catch {
    // absent or malformed — default
  }
  return HUB_DEFAULT_PORT;
}

/**
 * The hub port a command addresses: `--port` when given, else the configured
 * one ({@link loadHubPort}). Null, after printing why, for an invalid `--port`.
 *
 * @param {Record<string, string | true>} flags
 * @param {string} home
 * @returns {Promise<number | null>}
 */
async function resolveHubPort(flags, home) {
  const configured = await loadHubPort(home);
  if (!flags.port) return configured;
  const parsed = parseInt(flags.port, 10);
  if (isNaN(parsed) || parsed < 1 || parsed > MAX_PORT) {
    console.error(`Invalid port: ${flags.port}`);
    return null;
  }
  return parsed;
}

/** The hub's registry, read-only. Empty when absent or unreadable. */
export async function readHubRegistry(home = hubHome()) {
  try {
    const parsed = JSON.parse(await readFile(join(home, HUB_REGISTRY_FILE), "utf-8"));
    return parsed && typeof parsed.projects === "object" && parsed.projects ? parsed.projects : {};
  } catch {
    return {};
  }
}

/**
 * The project's `web` config block, or `{}` when absent or unreadable.
 *
 * The resolver is asked where the config file is rather than spelling it out:
 * on an `.ndx/` project it is `.ndx/config.json`, and a literal `.n-dx.json`
 * here would read nothing — silently leaving authentication on for a project
 * that had turned it off, and ignoring its port and mode besides.
 */
async function loadWebConfig(dir) {
  return loadWebConfigFrom(resolveLayout(dir).configFile);
}

/** The `web` block of one config file, or `{}` when absent or unreadable. */
async function loadWebConfigFrom(configPath) {
  if (!(await fileExists(configPath))) return {};
  try {
    const web = JSON.parse(await readFile(configPath, "utf-8"))?.web;
    return web && typeof web === "object" ? web : {};
  } catch {
    return {};
  }
}

/** `web.mode` from the project's config file: "hub" or "here"; undefined when unset. */
async function loadConfigMode(dir) {
  const mode = (await loadWebConfig(dir)).mode;
  return mode === "hub" || mode === "here" ? mode : undefined;
}

/**
 * The main worktree's path from `git worktree list --porcelain` output — git
 * lists it first. Pure, so the parse is testable without a repository.
 */
export function parseMainWorktree(porcelain) {
  for (const line of porcelain.split("\n")) {
    if (line.startsWith("worktree ")) {
      const path = line.slice("worktree ".length).trim();
      if (path) return path;
    }
  }
  return null;
}

function gitOutput(cwd, args) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    return null;
  }
}

function realpathOrSelf(path) {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/**
 * Where this directory sits in its repository.
 *
 * `repoRoot` is the main worktree (first entry of `git worktree list`) —
 * the thing the hub registers once per repository — falling back to the
 * checkout root, and to the directory itself outside git. `worktree` is the
 * root of the checkout containing `dir`, which is what gets listed under the
 * project. Paths are realpath-resolved so they compare equal to what the hub
 * and the project server report.
 */
export function resolveRepo(dir) {
  const absDir = resolve(dir);
  const toplevel = gitOutput(absDir, ["rev-parse", "--show-toplevel"]);
  if (!toplevel) {
    return { repoRoot: realpathOrSelf(absDir), worktree: realpathOrSelf(absDir), branch: null, remoteUrl: null, isRepo: false };
  }
  const worktree = realpathOrSelf(toplevel);
  const porcelain = gitOutput(absDir, ["worktree", "list", "--porcelain"]);
  const main = porcelain ? parseMainWorktree(porcelain) : null;
  const repoRoot = main ? realpathOrSelf(main) : worktree;
  const branchOut = gitOutput(absDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const branch = branchOut && branchOut !== "HEAD" ? branchOut : null;
  const remoteUrl = gitOutput(absDir, ["remote", "get-url", "origin"]) || null;
  return { repoRoot, worktree, branch, remoteUrl, isRepo: true };
}

/**
 * URL- and path-safe slug for a project id. The lookbehind on the trailing
 * trim pins the match to the start of a `-.` run, so an interior run is
 * rejected once instead of once per starting position (quadratic on a long
 * name). Twin of `slugifyProjectId` in packages/web/src/hub/new-project.ts.
 */
export function slugifyProjectId(name) {
  const slug = String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|(?<![-.])[-.]+$/g, "");
  return slug || "project";
}

/**
 * The project's display name: rex's `config.json` "project", else the
 * repository directory's basename.
 */
async function loadProjectName(repoRoot) {
  try {
    const raw = await readFile(join(resolveLayout(repoRoot).rexDir, "config.json"), "utf-8");
    const project = JSON.parse(raw)?.project;
    if (typeof project === "string" && project.trim()) return project.trim();
  } catch {
    // no rex config — basename below
  }
  return basename(repoRoot);
}

/**
 * Whether `id` collides with a hub prefix: `x`, whose `/x/` mounts extension
 * sidecars; the hub refuses to register it. Twin of `isReservedProjectId` in
 * packages/web/src/hub/new-project.ts.
 */
export function isReservedProjectId(id) {
  return String(id).toLowerCase() === "x";
}

/**
 * A stable id for the repository. The slug of its name, with a 6-hex hash of
 * the origin URL (or the path, without a remote) appended only when the
 * registry already holds that id for a *different* repository — two clones
 * named "app" stay distinct without every project carrying a hash — or when
 * the slug is reserved (a repository named "x").
 */
export function deriveProjectId(name, { repoRoot, remoteUrl, registryProjects }) {
  const slug = slugifyProjectId(name);
  const existing = registryProjects?.[slug];
  if (!isReservedProjectId(slug) && (!existing || existing.repoRoot === repoRoot)) return slug;
  const hash = createHash("sha1").update(remoteUrl || repoRoot).digest("hex").slice(0, 6);
  return `${slug}-${hash}`;
}

/**
 * One JSON request to the hub. Resolves `{ status, body }`; status 0 when
 * unreachable.
 *
 * Anonymous unless `sendToken: true`, and callers do not pass that themselves:
 * {@link credentialedHubRequest} does, after {@link identifyOwnHub} has shown
 * the listener to be this user's hub. An anonymous probe is also how a hub
 * that *requires* a token is told apart from one that merely tolerated it.
 */
export function hubRequest(port, method, path, body, timeoutMs = PROBE_TIMEOUT_MS, { sendToken = false } = {}) {
  return new Promise((res) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        headers: {
          ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
          ...(() => { const t = sendToken ? readAuthTokenFile() : null; return t ? { "X-Ndx-Token": t } : {}; })(),
        },
      },
      (response) => {
        let text = "";
        response.setEncoding("utf-8");
        response.on("data", (chunk) => { text += chunk; });
        response.on("end", () => {
          let parsed = null;
          try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
          res({ status: response.statusCode ?? 0, body: parsed });
        });
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error("timeout")));
    req.on("error", () => res({ status: 0, body: null }));
    if (payload) req.write(payload);
    req.end();
  });
}

/**
 * Whether `pid` is a process this user may signal: "ours" when a null signal
 * is accepted, "foreign" when the process exists but refuses it (EPERM —
 * another account's process), "gone" when there is no such process.
 *
 * The null signal is POSIX's own ownership test, so it needs no `ps`; where
 * `ps` is available {@link readProcessIdentity} corroborates it.
 *
 * @param {number} pid
 * @returns {"ours" | "foreign" | "gone"}
 */
export function probeProcessOwnership(pid) {
  try {
    process.kill(pid, 0);
    return "ours";
  } catch (err) {
    return err?.code === "EPERM" ? "foreign" : "gone";
  }
}

/**
 * Judge whether the listener on `port` is this user's own hub, from facts
 * already gathered. Pure, so every refusal is assertable without a socket.
 *
 * The hub records its pid in `hub.pid` inside the per-user ndx home (0700,
 * so another account cannot plant it). That pid must be alive and this
 * user's own (the null signal is accepted), must be the only process
 * listening on the port, and where `ps` can report an owner it must agree.
 * Anything less means the port is held by something that is not this user's
 * hub, and nothing credentialed is sent.
 *
 * @param {object} args
 * @param {number | null} args.recordedPid  Pid from `hub.pid`, or null when absent
 * @param {"ours" | "foreign" | "gone"} args.ownership  {@link probeProcessOwnership} of that pid
 * @param {number[]} args.listeners         Pids listening on the port ({@link listenerPidsOnPort})
 * @param {number | null} args.uid          Owner uid of the recorded pid from `ps`, or null when unreadable
 * @param {number | null} args.ownUid       This process's uid, or null where the platform has none
 * @param {boolean} [args.unattributed]     A listener was seen whose owner could not be named
 * @param {string[]} [args.missing]         Listener query tools that are not installed
 * @returns {{ ok: true, pid: number } | { ok: false, reason: string }}
 */
export function judgeHubIdentity({ recordedPid, ownership, listeners, uid, ownUid, unattributed = false, missing = [] }) {
  if (!recordedPid) return { ok: false, reason: "no hub is recorded in this user's ndx home" };
  if (ownership === "gone") return { ok: false, reason: `the recorded hub (PID ${recordedPid}) is not running` };
  if (ownership !== "ours") return { ok: false, reason: `the recorded hub pid (${recordedPid}) belongs to another user` };
  if (unattributed) {
    return { ok: false, reason: "the port is also held by a process this user cannot identify" };
  }
  if (listeners.length === 0) {
    const tools = missing.length > 0 ? ` (${missing.join(", ")} not installed${missing.includes("lsof") ? "; install lsof, or ss from iproute2" : ""})` : "";
    return { ok: false, reason: `no listener could be identified on the port${tools}` };
  }
  const others = listeners.filter((pid) => pid !== recordedPid);
  if (others.length > 0 || listeners.length !== 1) {
    return { ok: false, reason: `port held by another process (PID ${others.join(", ") || listeners.join(", ")})` };
  }
  // `ps` is corroboration where it answers: an owner it reports must be us.
  if (uid !== null && ownUid !== null && uid !== ownUid) {
    return { ok: false, reason: `the listener (PID ${recordedPid}) is not owned by this user` };
  }
  return { ok: true, pid: recordedPid };
}

/**
 * Is the listener on `port` this user's own n-dx hub? Gathers the inputs for
 * {@link judgeHubIdentity} from the ndx home and the process table.
 *
 * @param {number} port
 * @param {string} [home]
 * @returns {Promise<{ ok: true, pid: number } | { ok: false, reason: string }>}
 */
export async function identifyOwnHub(port, home = hubHome()) {
  const recordedPid = await readHubPid(home);
  const identity = recordedPid ? readProcessIdentity(recordedPid) : null;
  const query = queryPortListeners(port);
  return judgeHubIdentity({
    recordedPid,
    ownership: recordedPid ? probeProcessOwnership(recordedPid) : "gone",
    listeners: query.pids,
    unattributed: query.unattributed,
    missing: query.missing,
    uid: identity?.uid ?? null,
    ownUid: process.getuid?.() ?? null,
  });
}

/**
 * A hub request that carries the per-user token — once the listener has been
 * identified as this user's hub. Resolves `{status: 0, body: null, foreign}`
 * without sending anything when it has not. With no token file there is
 * nothing to protect, and the request goes out anonymously.
 */
export async function credentialedHubRequest(port, method, path, body, timeoutMs = PROBE_TIMEOUT_MS, { home = hubHome() } = {}) {
  if (!readAuthTokenFile(authTokenPath(home))) return hubRequest(port, method, path, body, timeoutMs);
  const own = await identifyOwnHub(port, home);
  if (!own.ok) return { status: 0, body: null, foreign: own.reason };
  return hubRequest(port, method, path, body, timeoutMs, { sendToken: true });
}

/**
 * The ports this user's hub may be on, from the user's own side only: the
 * `--port` given on this command line, the port recorded in `hub.pid` by the
 * running hub, and `hub.port` from `<ndx home>/config.json` (default 3117).
 *
 * @param {string} home
 * @param {number | null} [flagPort]
 * @returns {Promise<Set<number>>}
 */
async function knownHubPorts(home, flagPort = null) {
  const ports = new Set([await loadHubPort(home)]);
  if (flagPort) ports.add(flagPort);
  const recorded = await readHubPidFile(home);
  if (recorded?.port) ports.add(recorded.port);
  return ports;
}

/**
 * A request addressed by a project's hub marker file. The marker is inside
 * the repository, so the port it names is not trusted to be the hub's: a
 * marker naming a port that is not one of {@link knownHubPorts} gets nothing
 * at all, and one that is still has its listener identified first.
 */
async function markerHubRequest(marker, hubPorts, method, path, body, timeoutMs = PROBE_TIMEOUT_MS, { home = hubHome() } = {}) {
  if (!hubPorts.has(marker.port)) {
    return { status: 0, body: null, foreign: `the marker names port ${marker.port}, which is not this user's hub port` };
  }
  return credentialedHubRequest(marker.port, method, path, body, timeoutMs, { home });
}

/**
 * May a request carrying the per-user token go to `port`? Only when the
 * listener there is identified as this user's own n-dx server: the hub, on one
 * of {@link knownHubPorts}, or the single-project dashboard serving `absDir`
 * ({@link findOwnDashboardOnPort}). For callers that read the port from a
 * project marker file (`ndx refresh`'s live reload, the MCP shim).
 *
 * @param {number} port
 * @param {string | null} absDir  The directory a single-project server would serve, or null.
 * @param {{ home?: string, flagPort?: number | null }} [opts]
 * @returns {Promise<{ ok: true, pid: number } | { ok: false, reason: string }>}
 */
export async function identifyTokenTarget(port, absDir, { home = hubHome(), flagPort = null } = {}) {
  const hubPorts = await knownHubPorts(home, flagPort);
  let hubReason = null;
  if (hubPorts.has(port)) {
    const own = await identifyOwnHub(port, home);
    if (own.ok) return own;
    hubReason = own.reason;
  }
  if (absDir) {
    const dashboard = findOwnDashboardOnPort(port, absDir);
    if (dashboard) return { ok: true, pid: dashboard.pid };
  }
  return { ok: false, reason: hubReason ?? `port ${port} is not identified as this user's n-dx server` };
}

/**
 * Whether this user's hub answers on `port`: `{ ok: true }`, or `{ ok: false }`
 * with the reason the listener was not identified, when that was the cause.
 */
async function hubIsHealthy(port, home) {
  const { status, body, foreign } = await credentialedHubRequest(port, "GET", "/api/hub/health", undefined, PROBE_TIMEOUT_MS, { home });
  return status === 200 && body?.ok === true ? { ok: true } : { ok: false, reason: foreign ?? null };
}

/**
 * How the hub on `port` is authenticated — "absent", "open", "token",
 * "mismatch" (it wants a token, but not the one in this user's file) or
 * "foreign" (something answers 401 there, but it is not this user's hub).
 *
 * One hub serves every registered project, so authentication is a property of
 * the *hub*, not of the project that happens to start it. Judging it from two
 * probes is what makes that so: an anonymous `/api/hub/health` is refused with
 * 401 by a hub that requires the token and answered by one that does not, and
 * the second probe then says whether the token we hold is the one it wants.
 * The second probe carries the token, so it is only made once the listener
 * has been identified as this user's hub; a 401 from anything else is
 * "foreign" and gets no credentialed request.
 */
export async function hubAuthState(port, probe = hubRequest, identify = identifyOwnHub) {
  return (await hubAuthProbe(port, probe, identify)).state;
}

/**
 * {@link hubAuthState}, with the pid of the hub that was judged: the one its
 * health answer reports, or, when it holds another token, the one identified
 * as this user's hub. A replacement acts only while that hub is still the one
 * on the port ({@link replaceOrDeferHub}).
 *
 * @returns {Promise<{ state: "absent" | "open" | "token" | "mismatch" | "foreign", pid: number | null }>}
 */
export async function hubAuthProbe(port, probe = hubRequest, identify = identifyOwnHub) {
  const pidOf = (n) => (Number.isInteger(n) ? n : null);
  const anonymous = await probe(port, "GET", "/api/hub/health", undefined, PROBE_TIMEOUT_MS, { sendToken: false });
  if (anonymous.status === 200 && anonymous.body?.ok === true) return { state: "open", pid: pidOf(anonymous.body.pid) };
  if (anonymous.status !== 401) return { state: "absent", pid: null };
  const own = await identify(port);
  if (!own.ok) return { state: "foreign", pid: null };
  const credentialed = await probe(port, "GET", "/api/hub/health", undefined, PROBE_TIMEOUT_MS, { sendToken: true });
  return credentialed.status === 200 && credentialed.body?.ok === true
    ? { state: "token", pid: pidOf(credentialed.body.pid) }
    : { state: "mismatch", pid: pidOf(own.pid) };
}

/**
 * What to tell an operator whose hub does not match the mode this command
 * asked for, when it cannot be replaced right now. Pure, so the wording is
 * unit-tested without a hub.
 *
 * A mismatch with this user's own hub is resolved by replacing the hub in the
 * requested mode ({@link replaceOrDeferHub}); this is what is said when that
 * was deferred, because live work is on the hub, and this command cannot go
 * ahead on the hub as it is. `deferred` is the deferral note, naming the work
 * in the way, when the replacement happens and the flag that forces it.
 *
 * A port held by something that is not this user's hub is never touched.
 *
 * @param {"open" | "token" | "mismatch" | "foreign"} state  {@link hubAuthState}
 * @param {"open" | "token"} wanted
 * @param {number} port
 * @param {string | null} tokenFile
 * @param {string | null} [deferred]
 * @returns {string}
 */
export function hubAuthMismatchMessage(state, wanted, port, tokenFile, deferred = null) {
  if (state === "foreign") {
    // Not identified as this user's hub, so the token was never sent to it.
    return `Port ${port} is held by another process that is not this user's n-dx hub; nothing was sent to it.\n` +
      `Stop that process, or choose another hub port with --port=N or hub.port in ${join(hubHome(), HUB_CONFIG_FILE)}.`;
  }
  const lead = deferred ?? `The n-dx hub on port ${port} was not replaced.`;
  if (state === "open" && wanted === "token") {
    // The dangerous direction, and the reason this check exists: reusing the
    // open hub would serve *this* project with no token at all.
    return `${lead}\nThis project was not registered: the hub on port ${port} runs without authentication and would serve it unauthenticated too. ` +
      "To join it as it is, pass --no-auth or set web.auth=false in .n-dx.local.json.";
  }
  if (state === "token" && wanted === "open") {
    return `${lead}\nUntil then, this project is served with the per-user token like the rest of that hub.`;
  }
  return `${lead}\nThis project was not registered: the hub on port ${port} does not accept the token in ${tokenFile ?? "this user's ndx home"}.`;
}

/**
 * Make sure a hub that is the one this ndx would start is answering on
 * `port`: spawn one when there is none, reuse one that matches, and replace
 * one that does not ({@link replaceOrDeferHub}).
 *
 * A hub that is already up is only reused when its authentication matches what
 * this command asked for. First-writer-wins would otherwise decide the mode for
 * every later project: one `ndx start --no-auth` left the hub open, and the
 * next authenticated project silently joined it, token file and all.
 *
 * A token hub is kept for a command that asked for no token unless it also
 * passed `--replace-hub`: one project's `--no-auth`, or its local
 * `web.auth=false`, does not open the hub for every project on it. That
 * project is served with the token (`servedWithToken`), and `authNote` says so.
 *
 * Each replacement acts only while the hub judged is still the one on the
 * port; when another `ndx start` replaced it meanwhile, the hub now there is
 * judged again, once ({@link replaceOrDeferHub}). The same holds when a check
 * fails only because another `ndx start` stopped the hub between two steps of
 * this one ({@link settledAfterHubWentAway}).
 *
 * @returns {Promise<{ spawned: boolean, pid: number | null, deferred?: string, note?: string, authNote?: string, servedWithToken?: boolean, restored?: { healthy: string[], unhealthy: Array<{ id: string, state: string, lastError?: string | null }> } }>}
 */
async function ensureHub(port, options, attempt = 0) {
  const { tools, __dir, home, web, force = false, rebuildFailed = false } = options;
  let tokenFile = options.tokenFile ?? null;
  const wanted = tokenFile ? "token" : "open";
  const { state, pid: authPid } = await hubAuthProbe(port, hubRequest, (p) => identifyOwnHub(p, home));
  if (state === "absent") return spawnHub(port, { tools, __dir, home, tokenFile });
  // The hub judged was replaced by another ndx start before this one acted: judge the one there now.
  const rejudge = () => (attempt < 1 ? ensureHub(port, options, attempt + 1) : { spawned: false, pid: null, note: changedHubNote(port) });
  // A 401 from the recorded hub, which another ndx start stopped before it could be identified.
  if (state === "foreign" && attempt < 1 && (await settledAfterHubWentAway(port, null, home))) return rejudge();
  if (state === "foreign") throw new Error(hubAuthMismatchMessage(state, wanted, port, tokenFile));

  // A token hub, and this command asked for none, without --replace-hub: it
  // stays a token hub, and any replacement for another reason keeps the token.
  const keepToken = state === "token" && wanted === "open" && !force;
  if (keepToken) tokenFile = authTokenPath(home);
  const kept = keepToken ? { servedWithToken: true, authNote: keptTokenHubNote(port) } : {};
  if (state !== wanted && !keepToken) {
    // This user's hub, in the other mode: replace it in the one this command
    // asked for. A token hub becomes an open one only because this command
    // asked for no token (--no-auth, web.auth=false) and passed --replace-hub,
    // and the notice says so.
    const result = await replaceOrDeferHub(port, hubAuthReason(state, wanted, tokenFile), { tools, __dir, home, tokenFile, force, judgedPid: authPid });
    if (result.changed) return rejudge();
    if (!result.deferred) return result;
    // Deferred. A token hub can still serve this project, with the token; an
    // open hub, or one holding another token, cannot.
    if (state === "token" && wanted === "open") {
      return { ...result, servedWithToken: true, deferred: hubAuthMismatchMessage(state, wanted, port, tokenFile, result.deferred) };
    }
    throw new Error(hubAuthMismatchMessage(state, wanted, port, tokenFile, result.deferred));
  }

  // A hub that kept running across an upgrade or rebuild serves older code
  // than this CLI expects — first among it, no landing-nonce route.
  const health = await credentialedHubRequest(port, "GET", "/api/hub/health", undefined, PROBE_TIMEOUT_MS, { home });
  // Unanswered because another ndx start stopped the hub just identified: nothing to keep.
  if (health.status !== 200 && attempt < 1 && (await settledAfterHubWentAway(port, authPid, home))) return rejudge();
  const judgedPid = health.status === 200 && Number.isInteger(health.body?.pid) ? health.body.pid : null;
  const replace = async (reason) => {
    const result = await replaceOrDeferHub(port, reason, { tools, __dir, home, tokenFile, force, judgedPid });
    return result.changed ? rejudge() : { ...result, ...kept };
  };
  const judged = afterRebuild(health.status === 200 ? judgeHubBuild(health.body?.build, web) : { action: "keep" }, rebuildFailed);
  if (judged.action === "replace") return replace({ kind: "build", text: judged.text });
  // Newer, or another checkout's: it keeps serving, and the note says why.
  const left = judged.action === "leave" ? { note: judged.note } : {};
  // A current hub that cannot do part of its job — no n-dx binary for project
  // servers, no CLI for extensions — is replaced by one given both.
  const fault = health.status === 200 ? hubFaultReason(health.body?.faults) : null;
  if (fault) return replace(fault);
  return { spawned: false, pid: null, ...left, ...kept };
}

/**
 * Spawn a hub on `port`, detached and unref'd, and wait for it to answer
 * `/api/hub/health`. Same CLAUDECODE-stripping pattern as background mode.
 *
 * @returns {Promise<{ spawned: true, pid: number }>}
 */
async function spawnHub(port, { tools, __dir, home, tokenFile = null }) {
  const script = resolve(__dir, tools.web);
  const { CLAUDECODE: _cc, ...env } = process.env;
  // `--ndx-cli`: the hub asks this n-dx for each extension sidecar's launch
  // plan (`ndx extensions sidecar <name> --json`); it cannot import core.
  const hubArgs = [script, "hub", `--port=${port}`, `--ndx-cli=${NDX_CLI}`];
  if (tokenFile) hubArgs.push(`--token-file=${tokenFile}`);
  const child = spawn(process.execPath, hubArgs, {
    stdio: "ignore",
    detached: true,
    windowsHide: true,
    // `home` is already resolved, so the child is told the directory rather
    // than left to repeat the lookup — which would disagree with us if the
    // legacy `~/.n-dx` appeared between the two calls.
    env: { ...env, [NDX_HOME_ENV]: home },
  });
  child.unref();

  const deadline = Date.now() + HUB_START_TIMEOUT_MS;
  let lastReason = null;
  while (Date.now() < deadline) {
    const healthy = await hubIsHealthy(port, home);
    if (healthy.ok) {
      // Two commands that both found the port free both spawn; the second's
      // hub cannot bind, and the hub answering is the first's. Join it.
      const own = await identifyOwnHub(port, home);
      if (own.ok && own.pid !== child.pid) return joinedHub(port);
      return { spawned: true, pid: child.pid };
    }
    lastReason = healthy.reason ?? lastReason;
    // Gone with the port held: it lost the bind to a hub another ndx start
    // spawned at the same moment, which may not have recorded its pid yet.
    // Keep asking until that hub identifies as this user's, and join it.
    if (!isProcessRunning(child.pid) && !(await isPortInUse(port))) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  // A hub that came up but could not be identified as ours answers nothing
  // credentialed; say why, rather than reporting it as never started.
  const why = lastReason ? `: ${lastReason}` : "";
  throw new Error(`n-dx hub did not start on port ${port} within ${HUB_START_TIMEOUT_MS}ms${why}`);
}

/**
 * Replace the running hub on `port` with the one this ndx starts, unless that
 * would interrupt live work ({@link planHubReplacement}).
 *
 * Only a hub identified as this user's own ({@link identifyOwnHub}) is ever
 * stopped: its pid comes from this user's ndx home and is the one listener on
 * the port. Anything else is left running and reported.
 *
 * `judgedPid` is the pid of the hub the decision was made about. When the hub
 * on the port is now another one — a concurrent `ndx start` replaced it
 * first — nothing is stopped, and `{ changed: true }` asks the caller to
 * judge the hub that is there now. Without this the second command would stop
 * the hub the first had just started, and every project would go down twice.
 * The same holds when the other command stops the hub while this one reads
 * its live work: projects that could not be asked because the hub itself went
 * away ({@link hubGoingAway}) defer nothing, and the hub there next is judged.
 *
 * @param {number} port
 * @param {import("./hub-replacement.js").HubReplacementReason} reason
 */
async function replaceOrDeferHub(port, reason, { tools, __dir, home, tokenFile, force, judgedPid = null }) {
  const identified = await identifyOwnHub(port, home);
  if (identified.ok && judgedPid !== null && identified.pid !== judgedPid) return { spawned: false, pid: null, changed: true };
  // Not identified now because another ndx start stopped the judged hub since it was judged:
  // that hub is gone, not someone else's, and deferring on it would leave nothing to register with.
  if (!identified.ok && judgedPid !== null && (await settledAfterHubWentAway(port, judgedPid, home))) {
    return { spawned: false, pid: null, changed: true };
  }
  // Never this process or the one that started it, whatever the pid file
  // says: stopping either would end this command with the hub half-replaced.
  const own = identified.ok && (identified.pid === process.pid || identified.pid === process.ppid)
    ? { ok: false, reason: `the recorded hub pid (${identified.pid}) is this ndx process or its parent` }
    : identified;
  if (!own.ok) {
    return {
      spawned: false,
      pid: null,
      deferred: `The n-dx hub on port ${port} needs replacing: ${reason.text}. It was left running because it could not be identified as this user's hub (${own.reason}).`,
    };
  }
  const projects = await readHubRegistry(home);
  const liveWork = await gatherHubLiveWork(port, projects);
  const plan = planHubReplacement({ reason, liveWork, force, port });
  if (plan.action === "defer") {
    // A concurrent `ndx start` stopping this same hub makes every project
    // unanswerable: the hub closes its listener first. Unanswered is not live
    // work, so when the hub itself has gone quiet, wait for the port to come
    // free or the other command's hub to answer, and judge what is there.
    if ((liveWork.unchecked?.length ?? 0) > 0 && (await hubGoingAway(port, own.pid))) {
      const settled = await waitForPortFreeOrNewHub(port, own.pid, home, HUB_STOP_GRACE_MS + 5_000);
      if (settled !== "held") return { spawned: false, pid: null, changed: true };
    }
    return { spawned: false, pid: null, deferred: plan.note };
  }

  console.error(hubReplacementNotice(reason, port, Object.keys(projects).length, plan.interrupts));
  // Signed-in dashboard tabs stay signed in: the old hub writes its live
  // sessions (digests only) for the new one to take at startup. A hub too old
  // to have the route answers 404, and its tabs sign in again. It sweeps held
  // runs from every project server first, so it gets as long as an update's.
  await hubRequest(port, "POST", "/api/hub/handover", undefined, HUB_HANDOVER_TIMEOUT_MS, { sendToken: true });
  // SIGTERM first and a long grace, as `ndx hub stop` does: the hub's handler
  // stops every project server before exiting. hub.json is kept, and the new
  // hub brings each project back from it under the same id.
  await terminateTreeByPid(own.pid, { forceKillTimeoutMs: HUB_STOP_GRACE_MS });
  const freed = await waitForPortFreeOrNewHub(port, own.pid, home, HUB_STOP_GRACE_MS + 5_000);
  if (freed === "held") {
    await discardSessionHandover(home);
    throw new Error(`The old n-dx hub (PID ${own.pid}) did not release port ${port}; nothing was started in its place.`);
  }
  // Another ndx start replaced the same old hub first: its hub is this one's too.
  // Every project is down until the new hub answers: a failed start is tried
  // once more, and a second failure says the next ndx start brings them back.
  const spawned = freed === "replaced"
    ? joinedHub(port)
    : await spawnReplacementHub(() => spawnHub(port, { tools, __dir, home, tokenFile }), { port, projects: Object.keys(projects).length });
  const restored = await restoreHubProjects(port, projects, home);
  return { ...spawned, restored };
}

/**
 * Whether the hub identified as `pid` is no longer the one serving `port`:
 * its process is gone, it no longer answers its own health route (a hub
 * closes its listener first when stopped), or another pid answers there.
 *
 * @param {number} port
 * @param {number} pid
 * @returns {Promise<boolean>}
 */
async function hubGoingAway(port, pid) {
  if (!isProcessRunning(pid)) return true;
  const health = await hubRequest(port, "GET", "/api/hub/health", undefined, PROBE_TIMEOUT_MS, { sendToken: true });
  if (health.status !== 200) return true;
  const answering = health.body?.pid;
  return Number.isInteger(answering) && answering !== pid;
}

/**
 * Whether a check this `ndx start` just made failed only because another one
 * stopped the hub in between, and the port has since settled: free, or held
 * by the other command's hub. Callers then judge the hub there again.
 *
 * The stopped hub leaves `hub.pid` naming its dead pid until the new hub
 * writes its own, so for that moment {@link identifyOwnHub} says "the recorded
 * hub is not running", which used to read as a hub that is not this user's.
 * It went away when `pid` (the hub this command judged; the recorded one when
 * none was judged) is no longer running, or `hub.pid` no longer names it, or
 * it is draining: still running and recorded with nothing listening on the
 * port, since a stopped hub closes its listener before it stops its projects
 * and Sidecars and removes `hub.pid`. No recorded hub at all is not that:
 * something else holds the port. Nothing is sent to the port until a listener
 * there is identified as this user's hub.
 *
 * @param {number} port
 * @param {number | null} pid
 * @param {string} home
 * @returns {Promise<boolean>}
 */
async function settledAfterHubWentAway(port, pid, home) {
  const recorded = await readHubPid(home);
  const judged = pid ?? recorded;
  if (judged === null) return false;
  if (isProcessRunning(judged) && recorded === judged) {
    // A listener there is left to the checks that found it; none means draining.
    if (await isPortInUse(port)) return false;
    await waitForDrainedHub(port, judged, home, HUB_STOP_GRACE_MS + 5_000);
  }
  return (await waitForPortFreeOrNewHub(port, judged, home, HUB_STOP_GRACE_MS + 5_000)) !== "held";
}

/**
 * Wait out a hub that closed its listener and is still stopping: until its
 * process exits, `hub.pid` stops naming it, or something listens on the port
 * again. A hub started before then would lose its `hub.pid` to the old hub's
 * last step and be unidentifiable afterwards.
 *
 * @param {number} port
 * @param {number} pid
 * @param {string} home
 * @param {number} timeoutMs
 * @returns {Promise<void>}
 */
async function waitForDrainedHub(port, pid, home, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && isProcessRunning(pid) && (await readHubPid(home)) === pid && !(await isPortInUse(port))) {
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** What a command that found its replacement already done reports: no spawn of its own, and a note. */
function joinedHub(port) {
  return { spawned: false, pid: null, note: `Another ndx start replaced the n-dx hub on port ${port} at the same time; this one joins that hub.` };
}

/**
 * Wait for the old hub's port after stopping it: "free" once nothing listens,
 * "replaced" once this user's hub — another one than `oldPid` — answers there
 * (a concurrent `ndx start` replaced the same hub first), "held" when
 * neither happened within `timeoutMs`.
 *
 * @param {number} port
 * @param {number} oldPid
 * @param {string} home
 * @param {number} timeoutMs
 * @returns {Promise<"free" | "replaced" | "held">}
 */
async function waitForPortFreeOrNewHub(port, oldPid, home, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let nextIdentify = 0;
  for (;;) {
    if (!(await isPortInUse(port))) return "free";
    // Identifying asks the process table, so not on every poll.
    if (Date.now() >= nextIdentify) {
      nextIdentify = Date.now() + 1_000;
      const own = await identifyOwnHub(port, home);
      if (own.ok && own.pid !== oldPid && (await hubIsHealthy(port, home)).ok) return "replaced";
    }
    if (Date.now() >= deadline) return "held";
    await new Promise((r) => setTimeout(r, 200));
  }
}

/**
 * Work a hub restart would interrupt: hench runs holding a lock in each
 * registered project (an `ndx work` in a terminal holds one as much as a
 * dashboard run), runs the project's server reports as executing, and what
 * its `/api/live-work` reports — MCP sessions open on it through the hub,
 * and Sidecar turns in progress, the hub-scope session's included.
 *
 * Only called once the hub has been identified as this user's own, so the
 * token may go to it. A server too old to have the route (404), or a project
 * with no running server, has none; any other failed answer — a timeout, a
 * 5xx, a 401 from a hub holding another token — means it could not be told,
 * and the project is listed in `unchecked`, which defers the replacement
 * ({@link liveWorkAnswer}). hench's locks on disk count either way.
 *
 * @param {number} port
 * @param {Record<string, { id: string, repoRoot: string, worktrees?: string[] }>} projects
 * @returns {Promise<import("./hub-replacement.js").HubLiveWork>}
 */
async function gatherHubLiveWork(port, projects) {
  const ask = (path) => hubRequest(port, "GET", path, undefined, PROBE_TIMEOUT_MS, { sendToken: true });
  const entries = await Promise.all(Object.values(projects).map(async (record) => {
    let locks = 0;
    for (const dir of new Set([record.repoRoot, ...(record.worktrees ?? [])])) {
      try {
        locks += countLiveHenchLocks(resolveLayout(dir).henchDir);
      } catch {
        // A worktree that is gone holds no run.
      }
    }
    let executions = 0;
    let sessions = 0;
    let turns = 0;
    let hubTurns = 0;
    const base = `/p/${encodeURIComponent(record.id)}`;
    const [ex, live] = await Promise.all([ask(`${base}/api/hench/execute/status`), ask(`${base}/api/live-work`)]);
    const exAnswer = liveWorkAnswer(ex);
    const liveAnswer = liveWorkAnswer(live);
    if (exAnswer === "known" && Array.isArray(ex.body?.executions)) {
      executions = ex.body.executions.filter((e) => e?.status === "starting" || e?.status === "running").length;
    }
    // `/api/live-work`: MCP sessions, and Sidecar turns — the project's own,
    // and the hub-scope session's when this server hosts it.
    if (liveAnswer === "known") {
      const count = (n) => (Number.isFinite(Number(n)) ? Math.max(0, Number(n)) : 0);
      sessions = count(live.body.mcpSessions?.rex) + count(live.body.mcpSessions?.sourcevision);
      turns = count(live.body.sidecarTurns?.worktree);
      hubTurns = count(live.body.sidecarTurns?.hub);
    }
    // A dashboard run holds a hench lock too: the larger count, not the sum.
    const unchecked = exAnswer === "unknown" || liveAnswer === "unknown";
    return { project: record.id, runs: Math.max(locks, executions), sessions, turns, hubTurns, unchecked };
  }));
  entries.sort((x, y) => x.project.localeCompare(y.project));
  return {
    runs: entries.map((e) => ({ project: e.project, count: e.runs })),
    mcpSessions: entries.map((e) => ({ project: e.project, count: e.sessions })),
    sidecarTurns: entries.map((e) => ({ project: e.project, count: e.turns })),
    hubSidecarTurns: entries.reduce((n, e) => n + e.hubTurns, 0),
    unchecked: entries.filter((e) => e.unchecked).map((e) => e.project),
  };
}

/**
 * Bring every project the old hub served back on the new one, under the same
 * id and so the same `/p/<id>/` URL. The new hub re-attaches them from
 * `hub.json` on its own; any it does not list, or lists as stopped, is
 * registered again from the record taken before the old hub was stopped.
 * Waits until each is healthy, or the registration timeout runs out.
 *
 * @param {number} port
 * @param {Record<string, { id: string, name?: string, repoRoot: string, worktrees?: string[] }>} projects
 * @param {string} home
 */
async function restoreHubProjects(port, projects, home) {
  const ids = Object.keys(projects);
  const deadline = Date.now() + HUB_REGISTER_TIMEOUT_MS;
  const registered = new Set();
  let listed = new Map();
  for (;;) {
    const res = await credentialedHubRequest(port, "GET", "/api/hub/projects", undefined, PROBE_TIMEOUT_MS, { home });
    listed = new Map((Array.isArray(res.body?.projects) ? res.body.projects : []).map((p) => [p.id, p]));
    const absent = ids.filter((id) => !registered.has(id) && (!listed.has(id) || listed.get(id).status?.state === "stopped"));
    await Promise.all(absent.map(async (id) => {
      registered.add(id);
      const record = projects[id];
      for (const worktree of new Set([record.repoRoot, ...(record.worktrees ?? [])])) {
        await credentialedHubRequest(
          port,
          "POST",
          "/api/hub/projects",
          { id, name: record.name, repoRoot: record.repoRoot, worktree },
          HUB_REGISTER_TIMEOUT_MS,
          { home },
        );
      }
    }));
    if (absent.length > 0) continue;
    const pending = ids.filter((id) => listed.get(id)?.status?.state !== "healthy");
    if (pending.length === 0 || Date.now() >= deadline) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const healthy = ids.filter((id) => listed.get(id)?.status?.state === "healthy").sort();
  const unhealthy = ids
    .filter((id) => listed.get(id)?.status?.state !== "healthy")
    .sort()
    .map((id) => ({ id, state: listed.get(id)?.status?.state ?? "not registered", lastError: listed.get(id)?.status?.lastError ?? null }));
  return { healthy, unhealthy };
}

/**
 * "2h 13m", "4m 02s", "12s" — coarse on purpose; a hub's uptime is read to
 * tell "since I started it" from "since last week", not to the second.
 */
export function formatUptime(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "unknown";
  const seconds = Math.floor(ms / 1000);
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${seconds}s`;
}

/** Milliseconds between an ISO timestamp and `now`, or null when unparseable. */
function uptimeMs(startedAt, now) {
  const started = Date.parse(startedAt ?? "");
  return Number.isFinite(started) ? Math.max(0, now - started) : null;
}

/** Hub uptime as a phrase, omitted entirely when the hub did not say when it started. */
function uptimePhrase(startedAt, now) {
  const ms = uptimeMs(startedAt, now);
  return ms === null ? "" : `, up ${formatUptime(ms)}`;
}

/**
 * `ndx start status` for a hub-registered directory.
 *
 * Pure: takes the marker file and the two hub responses and returns the lines
 * to print, so the wording is unit-tested without a hub. Three shapes — the
 * hub answering about a registered project, the hub answering but not knowing
 * the project (a stale marker), and no hub answering at all.
 *
 * @param {object} args
 * @param {string} args.label                 "n-dx server" / "n-dx dashboard"
 * @param {{pid:number,port:number,projectId:string}} args.marker  The `.n-dx-web.pid` hub marker
 * @param {{status:number,body:any}} args.health   GET /api/hub/health
 * @param {{status:number,body:any}} args.project  GET /api/hub/projects/:id
 * @param {number} [args.now]                 Clock, for tests
 * @returns {string[]}
 */
export function formatHubStatus({ label, marker, health, project, now = Date.now() }) {
  const base = `http://127.0.0.1:${marker.port}/p/${encodeURIComponent(marker.projectId)}`;

  if (health.status !== 200) {
    if (health.foreign) {
      return [
        `${label}: this directory is registered with the n-dx hub on port ${marker.port}, but ${health.foreign}.`,
        `  Nothing was sent to it. Run 'ndx start .' to register this directory again.`,
      ];
    }
    return [
      `${label}: this directory is registered with the n-dx hub on port ${marker.port}, but the hub is not answering.`,
      `  Start it again with 'ndx start .' — the registration is remembered.`,
    ];
  }

  const record = project.body?.project;
  if (!record) {
    return [
      `${label}: the n-dx hub is running (PID ${health.body?.pid ?? marker.pid}, port ${marker.port}${uptimePhrase(health.body?.startedAt, now)}),`,
      `  but no project "${marker.projectId}" is registered with it. Run 'ndx start .' to register this directory again.`,
    ];
  }

  const status = record.status ?? {};
  const serverDetail = status.pid && status.port
    ? ` (server PID ${status.pid}, port ${status.port})`
    : status.lastError
      ? ` (${status.lastError})`
      : "";
  const worktrees = Array.isArray(record.worktrees) ? record.worktrees : [];

  const lines = [
    `${label}: served through the n-dx hub.`,
    `  Hub:        PID ${health.body?.pid ?? marker.pid}, port ${marker.port}${uptimePhrase(health.body?.startedAt, now)}`,
    `  Project:    "${record.id}" is ${status.state ?? "unknown"}${serverDetail}`,
    `  Repository: ${record.repoRoot}`,
  ];
  if (worktrees.length > 0) {
    lines.push(`  Worktrees:  ${worktrees.length} registered`);
    for (const worktree of worktrees) lines.push(`    ${worktree}`);
  }
  lines.push(
    `  URL: ${base}/`,
    `  MCP (rex):          ${base}/mcp/rex`,
    `  MCP (sourcevision): ${base}/mcp/sourcevision`,
  );
  return lines;
}

/**
 * `ndx hub status` — the hub itself and every project on it, not just this
 * directory's. Pure, for the same reason as {@link formatHubStatus}.
 *
 * @param {object} args
 * @param {number} args.port
 * @param {{status:number,body:any}} args.health    GET /api/hub/health
 * @param {{status:number,body:any}} args.projects  GET /api/hub/projects
 * @param {number} [args.now]
 * @returns {string[]}
 */
export function formatHubOverview({ port, health, projects, now = Date.now() }) {
  if (health.status !== 200) {
    if (health.foreign) {
      return [
        `n-dx hub: port ${port} is in use, but ${health.foreign}; nothing was sent to it.`,
        `  Stop that process, or choose another hub port with --port=N or hub.port in <ndx home>/config.json.`,
      ];
    }
    return [
      `n-dx hub: not running (nothing answers on port ${port}).`,
      `  'ndx start .' starts one and registers the current repository.`,
    ];
  }
  const lines = [
    `n-dx hub: running (PID ${health.body?.pid ?? "?"}, port ${health.body?.port ?? port}${uptimePhrase(health.body?.startedAt, now)}).`,
  ];
  if (health.body?.registryPath) lines.push(`  Registry: ${health.body.registryPath}`);

  const list = Array.isArray(projects.body?.projects) ? projects.body.projects : [];
  if (list.length === 0) {
    lines.push("  No projects registered.");
    return lines;
  }
  lines.push(`  Projects (${list.length}):`);
  const idWidth = Math.max(...list.map((entry) => String(entry.id).length));
  for (const entry of list) {
    const state = entry.status?.state ?? "unknown";
    const where = entry.status?.port ? `port ${entry.status.port}` : "—";
    lines.push(`    ${String(entry.id).padEnd(idWidth)}  ${state.padEnd(11)} ${String(where).padEnd(11)} ${entry.repoRoot}`);
  }
  return lines;
}

/**
 * What `ndx start stop` says after unregistering — one line, three outcomes.
 *
 * @param {object} args
 * @param {string} args.label
 * @param {string} args.projectId
 * @param {number} args.port
 * @param {string} args.worktree
 * @param {{projectRemoved?:boolean,worktreeKnown?:boolean,remaining?:string[],hubExiting?:boolean}} args.result
 * @returns {string[]}
 */
export function formatUnregister({ label, projectId, port, worktree, result }) {
  const base = `http://127.0.0.1:${port}/p/${encodeURIComponent(projectId)}`;
  if (result.projectRemoved) {
    const lines = [`${label}: unregistered "${projectId}" from the n-dx hub and stopped its server.`];
    if (result.hubExiting) lines.push("  That was the hub's last project, so the hub exited too.");
    return lines;
  }
  const remaining = result.remaining ?? [];
  const lines = result.worktreeKnown === false
    ? [`${label}: this worktree was not registered with the n-dx hub; project "${projectId}" is untouched.`]
    : [`${label}: unregistered ${worktree} from project "${projectId}".`];
  lines.push(`  Still served for ${remaining.length} worktree(s) at ${base}/`);
  for (const entry of remaining) lines.push(`    ${entry}`);
  return lines;
}

/**
 * `ndx start stop` in a hub-registered directory: unregister this worktree.
 *
 * The hub owns what that means — the project's server stays up while another
 * worktree is registered, and goes (along with the hub, unless
 * `hub.keepAlive`) when this was the last one. The marker files are removed
 * either way: whatever the hub decided, this directory is no longer pointing
 * at a server of its own.
 */
async function unregisterFromHub(dir, marker, label, hubPortFlag = null) {
  const worktree = resolveRepo(dir).worktree;
  const path =
    `/api/hub/projects/${encodeURIComponent(marker.projectId)}` +
    `/worktrees/${encodeURIComponent(worktree)}`;
  const hubPorts = await knownHubPorts(hubHome(), hubPortFlag);
  const { status, body, foreign } = await markerHubRequest(marker, hubPorts, "DELETE", path, undefined, HUB_UNREGISTER_TIMEOUT_MS);

  if (foreign) {
    log(`${label}: port ${marker.port} is not this user's n-dx hub (${foreign}) — nothing was sent; clearing this directory's registration.`);
  } else if (status === 200) {
    for (const line of formatUnregister({ label, projectId: marker.projectId, port: marker.port, worktree, result: body ?? {} })) {
      log(line);
    }
  } else if (status === 404) {
    log(`${label}: the n-dx hub no longer knows project "${marker.projectId}" — clearing this directory's registration.`);
  } else if (status === 0) {
    log(`${label}: the n-dx hub on port ${marker.port} is not answering — clearing this directory's registration anyway.`);
  } else {
    console.error(`Unregistering from the n-dx hub failed (${status})${body?.error ? `: ${body.error}` : ""}`);
    return false;
  }

  await removePidFile(dir);
  await removePortFile(dir);
  return true;
}

/**
 * `ndx hub <status|stop>` — the hub itself, from any directory.
 *
 * Stopping goes through the pid file and a signal rather than an HTTP route:
 * the hub's own SIGTERM handler stops every project server in order, and an
 * unauthenticated "shut down" endpoint on a loopback port is reachable by any
 * page the browser happens to load.
 *
 * @returns {Promise<number>} exit code
 */
export async function runHub(rest, { commandName = "hub", tools = null, __dir = null } = {}) {
  const flags = {};
  let subcommand = null;
  for (const arg of rest) {
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      else flags[arg.slice(2)] = true;
    } else if (!subcommand) {
      subcommand = arg;
    }
  }
  _quiet = !!flags.quiet;

  const home = hubHome();
  const port = await resolveHubPort(flags, home);
  if (port === null) return 1;

  if (subcommand === "status" || subcommand === undefined || subcommand === null) {
    const health = await credentialedHubRequest(port, "GET", "/api/hub/health", undefined, PROBE_TIMEOUT_MS, { home });
    const projects = health.status === 200
      ? await credentialedHubRequest(port, "GET", "/api/hub/projects", undefined, PROBE_TIMEOUT_MS, { home })
      : { status: 0, body: null };
    for (const line of formatHubOverview({ port, health, projects })) log(line);
    return 0;
  }

  if (subcommand === "start") return startHubIfStopped(port, home, { tools, __dir });

  if (subcommand === "stop" && flags["for-update"]) return stopHubForUpdate(port, home, flags.holder);

  if (subcommand === "stop") {
    // A stop is not a replacement: a hand-over left by one that failed must
    // not sign the next hub's tabs in.
    await discardSessionHandover(home);
    const health = await credentialedHubRequest(port, "GET", "/api/hub/health", undefined, PROBE_TIMEOUT_MS, { home });
    const pid = typeof health.body?.pid === "number" ? health.body.pid : (await readHubPid(home));
    if (health.status !== 200 && !pid) {
      log(`No n-dx hub is running on port ${port}.`);
      return 0;
    }
    if (!pid) {
      console.error(`The hub on port ${port} did not report a pid; stop it by hand.`);
      return 1;
    }
    // SIGTERM first and a long grace: the handler stops every project server
    // before exiting, and killing the hub early would orphan them.
    await terminateTreeByPid(pid, { forceKillTimeoutMs: HUB_STOP_GRACE_MS });
    log(`Stopped the n-dx hub (PID ${pid}, port ${port}) and its project servers.`);
    return 0;
  }

  console.error(`Unknown ${commandName} subcommand: ${subcommand}`);
  console.error("Available: status, start, stop");
  return 1;
}

/**
 * Exit code of `hub stop --for-update` when it refused and changed nothing:
 * the holder's hold is not in force, or something is running. EX_TEMPFAIL —
 * the desktop app asks again later rather than treating it as a failure.
 */
export const HUB_NOT_QUIET_EXIT = 75;

/**
 * `ndx hub start`: start the hub with no project argument when none runs; it
 * brings back every project `hub.json` lists, and takes what a hub stopped
 * for an update handed over. Nothing to do when this user's hub runs.
 *
 * @param {number} port
 * @param {string} home
 * @param {{ tools: Record<string, string>, __dir: string }} paths
 * @returns {Promise<number>}
 */
async function startHubIfStopped(port, home, { tools, __dir }) {
  const running = await findOwnRunningHub(home, port);
  if (running) {
    log(`The n-dx hub is already running on port ${running.port} (PID ${running.pid}).`);
    return 0;
  }
  if (await isPortInUse(port)) {
    console.error(`Port ${port} is held by something that is not this user's n-dx hub; nothing was started.`);
    return 1;
  }
  if (!tools?.web || !__dir) throw new Error("ndx hub start needs the n-dx web entry point");
  // The token mode the user configured for every hub: `web.auth` in <ndx home>/config.json.
  const tokenFile = (await loadUserWebConfig(home)).auth === false ? null : authTokenPath(home);
  const started = await spawnHub(port, { tools, __dir, home, tokenFile });
  const projects = Object.keys(await readHubRegistry(home)).length;
  log(`Started the n-dx hub on http://127.0.0.1:${port} (PID ${started.pid ?? "unknown"}); it brings back ${projects} registered project${projects === 1 ? "" : "s"}.`);
  return 0;
}

/**
 * `ndx hub stop --for-update --holder=<name>`: what the desktop app runs
 * before it installs an update. Refuses with {@link HUB_NOT_QUIET_EXIT},
 * changing nothing, unless that holder's hold is in force and the hub's live
 * work is quiet. The hub then makes the same check itself as it writes its
 * hand-over (`POST /api/hub/handover`), and admits nothing more until it
 * exits, so nothing starts between the check and the stop. The hand-over
 * file is kept for the next hub — valid for thirty minutes, the install's
 * time — unless the stop fails. Exit 0 with nothing stopped only when no hub
 * is there at all; a live recorded hub or a taken port that cannot be
 * identified (no lsof, say) is refused with 1.
 *
 * @param {number} port
 * @param {string} home
 * @param {unknown} holder
 * @returns {Promise<number>}
 */
async function stopHubForUpdate(port, home, holder) {
  if (typeof holder !== "string" || !holder.trim()) {
    console.error("--for-update needs --holder=<name>: the holder of the hold on new runs.");
    return 1;
  }
  const running = await findOwnRunningHub(home, port);
  if (!running) {
    // Exit 0 tells the app it may install, so "not identified" must not read
    // as "absent": a hub lsof cannot see is still running from the bundle.
    const unverified = await unverifiedHubPresence(home, port);
    if (unverified) {
      console.error(`The n-dx hub was not stopped for the update: ${unverified}`);
      return 1;
    }
    log(`No n-dx hub is running on port ${port}.`);
    return 0;
  }
  const refuse = (why) => {
    console.error(`The n-dx hub was not stopped for the update: ${why}`);
    return HUB_NOT_QUIET_EXIT;
  };
  const work = await credentialedHubRequest(running.port, "GET", "/api/hub/live-work", undefined, PROBE_TIMEOUT_MS, { home });
  if (work.status !== 200 || typeof work.body?.quiet !== "boolean") return refuse("its live work could not be read.");
  if (work.body.holder !== holder) {
    return refuse(work.body.holder ? `new runs are held by ${work.body.holder}, not ${holder}.` : `new runs are not held by ${holder}.`);
  }
  if (!work.body.quiet) return refuse(describeLiveWork(work.body));
  // The last check, made by the hub, which seals itself when it passes.
  const handover = await credentialedHubRequest(running.port, "POST", "/api/hub/handover", { forUpdate: true, holder }, HUB_HANDOVER_TIMEOUT_MS, { home });
  if (handover.status !== 200) {
    const why = typeof handover.body?.error === "string" ? handover.body.error : `the hub answered HTTP ${handover.status}`;
    return refuse(handover.body?.liveWork ? describeLiveWork(handover.body.liveWork) : `${why}.`);
  }
  // SIGTERM and the long grace, as a plain stop: the hub stops every project
  // server before it exits.
  await terminateTreeByPid(running.pid, { forceKillTimeoutMs: HUB_STOP_GRACE_MS });
  if (isProcessRunning(running.pid)) {
    // Still sealed until its hold ends; the hand-over must not outlive it.
    await discardSessionHandover(home);
    console.error(`The n-dx hub (PID ${running.pid}) did not stop; it starts work again once the hold by ${holder} ends.`);
    return 1;
  }
  const { queued = 0 } = handover.body ?? {};
  log(`Stopped the n-dx hub (PID ${running.pid}, port ${running.port}) for an update; ${queued} queued run${queued === 1 ? "" : "s"} wait for the next hub.`);
  return 0;
}

/**
 * Why a hub may be running though none was identified, or null when its
 * absence is confirmed: no live recorded hub of this user's, and `port` free.
 *
 * @param {string} home
 * @param {number} port
 * @returns {Promise<string | null>}
 */
async function unverifiedHubPresence(home, port) {
  const recordedPid = await readHubPid(home);
  const alive = recordedPid !== null && probeProcessOwnership(recordedPid) === "ours";
  const occupied = await isPortInUse(port);
  if (!alive && !occupied) return null;
  const { reason } = await identifyOwnHub(port, home);
  const what = alive ? `the recorded hub (PID ${recordedPid}) is running` : `port ${port} is in use`;
  return `${what}, but it could not be identified as this user's hub (${reason ?? "unknown"}).`;
}

/** What `/api/hub/live-work` says is running, as one sentence. */
function describeLiveWork(work) {
  const parts = [];
  const add = (n, one, many) => { if (Number(n) > 0) parts.push(`${n} ${Number(n) === 1 ? one : many}`); };
  add(work.runs, "run", "runs");
  add(work.pausedRuns, "paused loop not yet queued", "paused loops not yet queued");
  add(work.commands, "command", "commands");
  add(work.sidecarTurns, "Sidecar turn", "Sidecar turns");
  add(work.mcpSessions?.active, "active MCP session", "active MCP sessions");
  add(work.forwarding, "request in flight", "requests in flight");
  if (Array.isArray(work.unchecked) && work.unchecked.length > 0) parts.push(`unreadable: ${work.unchecked.join(", ")}`);
  return parts.length > 0 ? `work is running (${parts.join(", ")}).` : "work is running.";
}

/** The per-user `hub.pid` record — the running hub's pid and port — or null. */
async function readHubPidFile(home = hubHome()) {
  try {
    const parsed = JSON.parse(await readFile(join(home, HUB_PID_FILE), "utf-8"));
    const pid = parsed?.pid;
    if (!Number.isInteger(pid) || pid <= 0) return null;
    const port = Number.isInteger(parsed?.port) && parsed.port > 0 ? parsed.port : null;
    return { pid, port };
  } catch {
    return null;
  }
}

/** The hub's recorded pid from the per-user `hub.pid`, or null. */
async function readHubPid(home = hubHome()) {
  return (await readHubPidFile(home))?.pid ?? null;
}

/**
 * The command that opens `url` in the default browser on `platform`.
 *
 * No platform goes through a shell: the URL is always its own argv entry, so
 * nothing in it (quotes, `&`, or a `%NAME%` that cmd.exe would expand inside
 * the encoded project id) is interpreted. The URL carries a single-use nonce,
 * never the per-user token, because an opener's argv is visible in `ps`. On win32 that means
 * rundll32's URL handler rather than `cmd /c start`.
 *
 * @param {string} url
 * @param {NodeJS.Platform} platform
 * @returns {{ command: string, args: string[], options: import("node:child_process").SpawnOptions }}
 */
export function browserOpenCommand(url, platform) {
  const options = { stdio: "ignore", detached: true };
  if (platform === "darwin") return { command: "open", args: [url], options };
  if (platform === "win32") {
    // windowsHide: rundll32 would otherwise flash a console window.
    return {
      command: "rundll32.exe",
      args: ["url.dll,FileProtocolHandler", url],
      options: { ...options, windowsHide: true },
    };
  }
  return { command: "xdg-open", args: [url], options };
}

/** Name of the redirect page `--open` writes in the ndx home. */
export const LANDING_REDIRECT_FILENAME = "open-dashboard.html";

/**
 * A page that moves straight on to `url`. The URL is in the markup twice —
 * a meta refresh, and `location.replace` so the file does not stay in the
 * tab's history — escaped for an attribute and for a script string.
 *
 * @param {string} url
 * @returns {string}
 */
export function landingRedirectHtml(url) {
  const attr = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const script = JSON.stringify(url).replace(/</g, "\\u003c");
  return [
    "<!doctype html>",
    '<html><head><meta charset="utf-8">',
    '<meta name="referrer" content="no-referrer">',
    `<meta http-equiv="refresh" content="0;url=${attr}">`,
    "<title>Opening the n-dx dashboard</title></head>",
    `<body><script>location.replace(${script});</script>`,
    `<p><a href="${attr}">Open the n-dx dashboard</a></p></body></html>`,
    "",
  ].join("\n");
}

/**
 * Write the redirect page for `url` into the ndx home, owner-only, and return
 * its path. `--open` hands the browser this file rather than the URL: the URL
 * carries the sign-in nonce, and an opener's argv is readable by every
 * account through `ps` for as long as the browser takes to start — long
 * enough for another user to exchange the nonce first. The ndx home is 0700
 * and the file 0600, so only this user can read it (Jupyter's approach).
 *
 * Written under a unique name and renamed into place, so a concurrent
 * `--open` never reads half a page.
 *
 * @param {string} url
 * @param {string} [home]
 * @returns {string} Path of the page.
 */
export function writeLandingRedirect(url, home = hubHome()) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const target = join(home, LANDING_REDIRECT_FILENAME);
  const temp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(temp, landingRedirectHtml(url), { encoding: "utf-8", mode: 0o600 });
  try { chmodSync(temp, 0o600); } catch { /* modes are advisory on some filesystems */ }
  renameSync(temp, target);
  return target;
}

/**
 * Open the dashboard at `url`. A URL with a sign-in nonce goes through
 * {@link writeLandingRedirect} so the nonce never appears in a process's
 * argv; one without (auth off) is opened directly.
 */
function openDashboard(url, home = hubHome()) {
  if (!url.includes("ndx_nonce=")) {
    openBrowser(url);
    return;
  }
  let page;
  try {
    page = writeLandingRedirect(url, home);
  } catch (err) {
    // Never fall back to the URL itself: that is the exposure this avoids.
    console.error(`Could not write the sign-in page for --open (${err.message}); open the URL above by hand.`);
    return;
  }
  openBrowser(pathToFileURL(page).href);
}

/** Open a URL in the default browser, best-effort. */
function openBrowser(url) {
  const { command, args, options } = browserOpenCommand(url, process.platform);
  try {
    const child = spawn(command, args, options);
    child.on("error", () => {});
    child.unref();
  } catch {
    // No opener — the URL was printed anyway.
  }
}

/**
 * Poll the hub for project `id` while its server is still `starting`, until it
 * settles or `deadline` passes. Returns the last answer, shaped like the
 * registration's (`{ project }`); a failed poll keeps the previous answer.
 *
 * @param {number} port
 * @param {string} id
 * @param {{ project?: { status?: { state?: string } } } | null} body The registration's answer.
 * @param {number} deadline Epoch milliseconds.
 * @param {string} home
 */
async function awaitHubProjectStartup(port, id, body, deadline, home) {
  let latest = body;
  while (latest?.project?.status?.state === "starting" && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500));
    const res = await credentialedHubRequest(port, "GET", `/api/hub/projects/${encodeURIComponent(id)}`, undefined, PROBE_TIMEOUT_MS, { home });
    if (res.status === 200 && res.body?.project) latest = res.body;
  }
  return latest;
}

/**
 * `ndx start --hub`: register this repository with the per-user hub and print
 * where it is served. Returns an exit code.
 */
async function runHubMode(absDir, flags, { tools, __dir, label, stopCmd }) {
  const home = hubHome();
  const hubPort = await resolveHubPort(flags, home);
  if (hubPort === null) return 1;

  const repo = resolveRepo(absDir);
  const name = await loadProjectName(repo.repoRoot);
  const id = deriveProjectId(name, {
    repoRoot: repo.repoRoot,
    remoteUrl: repo.remoteUrl,
    registryProjects: await readHubRegistry(home),
  });

  let hub;
  // The token is created before the hub so this process and the hub agree on
  // it from the first probe; an existing file is reused, never rotated.
  const authEnabled = await loadAuthEnabled(absDir, !!flags["no-auth"], home);
  let { tokenFile, token } = resolveStartToken(authEnabled, home);
  // The web build this ndx would spawn. A source-linked install whose dist/
  // lags its source would start a hub older than this CLI, so it is rebuilt
  // first.
  const webEntry = resolve(__dir, tools.web);
  const built = await prepareWebBuild(webEntry);
  if (!built) return 1;
  const web = packageBuildIdentity(webEntry);
  try {
    hub = await ensureHub(hubPort, { tools, __dir, home, tokenFile, web, force: !!flags["replace-hub"], rebuildFailed: !!(built.ok && built.failed) });
  } catch (err) {
    console.error(err.message);
    return 1;
  }
  if (hub.deferred) console.error(`Note: ${hub.deferred}`);
  if (hub.note) console.error(`Note: ${hub.note}`);
  if (hub.authNote) console.error(`Note: ${hub.authNote}`);
  // Served by a token hub although this command asked for none: sign in, and
  // name MCP's header, with the token that hub requires.
  if (hub.servedWithToken && !token) ({ tokenFile, token } = resolveStartToken(true, home));
  if (hub.spawned) log(`n-dx hub started on http://127.0.0.1:${hubPort} (PID ${hub.pid}).`);
  if (hub.restored) for (const line of formatReplacementResult(hub.restored, hubPort)) log(line);

  // `ndxBin` is still sent for older hubs; a current hub ignores it and
  // spawns its own CLI entry point.
  const registerDeadline = Date.now() + HUB_REGISTER_TIMEOUT_MS;
  const { status, body: registered } = await credentialedHubRequest(
    hubPort,
    "POST",
    "/api/hub/projects",
    { id, name, repoRoot: repo.repoRoot, worktree: repo.worktree, ndxBin: resolve(__dir, tools.web) },
    HUB_REGISTER_TIMEOUT_MS,
    { home },
  );
  if (status !== 200 && status !== 201) {
    console.error(`Registering with the n-dx hub failed (${status || "unreachable"})${registered?.error ? `: ${registered.error}` : ""}`);
    return 1;
  }
  // A hub that answers while the server is still coming up (one that has just
  // started and is still attaching its projects, or one predating the hub-side
  // wait) is polled until the server is healthy or the deadline passes.
  const body = await awaitHubProjectStartup(hubPort, id, registered, registerDeadline, home);
  const state = body?.project?.status?.state;
  if (state !== "healthy") {
    console.error(`Project "${id}" registered but its server is ${state ?? "in an unknown state"}${body?.project?.status?.lastError ? `: ${body.project.status.lastError}` : ""}`);
    return 1;
  }

  // Marker files: the port file points refresh --live-server at the hub, and
  // the pid file lets stop/status/refresh recognise a hub registration.
  const health = await credentialedHubRequest(hubPort, "GET", "/api/hub/health", undefined, PROBE_TIMEOUT_MS, { home });
  const hubPid = typeof health.body?.pid === "number" ? health.body.pid : (hub.pid ?? process.pid);
  try {
    await writeHubMarkerFiles(absDir, { hubPid, hubPort, projectId: id });
  } catch {
    // Non-fatal: the marker files are a convenience for other commands.
  }

  const base = `http://127.0.0.1:${hubPort}/p/${encodeURIComponent(id)}`;
  // The printed and opened URL carries a single-use nonce the hub minted for
  // this run — never the token itself.
  const { nonce, status: nonceStatus } = token
    ? await mintLandingNonce((method, path) => credentialedHubRequest(hubPort, method, path, undefined, PROBE_TIMEOUT_MS, { home }))
    : { nonce: null, status: 0 };
  const dashboardUrl = hubDashboardUrl(hubPort, id, nonce);
  log(`${label}: project "${id}" registered with the hub${status === 200 ? " (already known)" : ""}.`);
  log(`  Repository: ${repo.repoRoot}${repo.worktree !== repo.repoRoot ? `\n  Worktree:   ${repo.worktree}` : ""}${repo.branch ? ` (${repo.branch})` : ""}`);
  log(`  URL: ${dashboardUrl}`);
  if (token && !nonce) log(noNonceNote(nonceStatus, hub.deferred ? deferredHubSignInFix() : "this ndx could not replace it"));
  log(`  MCP (rex):          ${base}/mcp/rex`);
  log(`  MCP (sourcevision): ${base}/mcp/sourcevision`);
  log("");
  log("MCP setup:");
  const headerFlag = token ? ` --header "X-Ndx-Token: $(cat ${tokenFile})"` : "";
  log(`  Claude:  claude mcp add --transport http rex ${base}/mcp/rex${headerFlag}`);
  log(`           claude mcp add --transport http sourcevision ${base}/mcp/sourcevision${headerFlag}`);
  if (token) {
    log(`  Token:   ${tokenFile} (for MCP and scripts; the dashboard URL above is a one-time sign-in link valid for 30 minutes — run 'ndx start' again for a fresh one; disable with --no-auth or web.auth=false in .n-dx.local.json)`);
  }
  log("  Codex:   configured automatically via .codex/config.toml (stdio)");
  log("");
  log(`Stop: ${stopCmd} .   (or 'ndx hub stop' for every project)`);
  if (flags.open) openDashboard(dashboardUrl, home);
  return 0;
}

// ── Main ─────────────────────────────────────────────────────────────────────

/**
 * `ndx start` / `ndx web` arguments: `--name[=value]` flags (`-q` is
 * `quiet`), and the first bare argument other than `dir` as the subcommand.
 *
 * @param {string[]} rest
 * @param {string} dir
 * @returns {{ flags: Record<string, string | true>, subcommand: string | null }}
 */
function parseWebArgs(rest, dir) {
  const flags = {};
  let subcommand = null;

  for (const arg of rest) {
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        flags[arg.slice(2)] = true;
      }
    } else if (arg === "-q") {
      flags.quiet = true;
    } else if (!arg.startsWith("-") && arg !== dir) {
      // Non-flag, non-dir arg is a subcommand
      if (!subcommand) subcommand = arg;
    }
  }
  return { flags, subcommand };
}

/**
 * Before a single-project server starts: deal with what this
 * directory's previous one left in `files` — a hub marker or a stale PID file
 * is cleared, a running server is stopped.
 *
 * @param {string} absDir
 * @param {string} label
 * @param {typeof DASHBOARD_FILES} files
 */
async function retirePreviousHereServer(absDir, label, files) {
  const existing = await readPidFile(absDir, files);
  if (existing && isHubMarker(existing)) {
    // The marker points at the hub, which keeps serving the other projects.
    // A single-project server here just takes the marker files over.
    log(`This directory was registered with the n-dx hub (project "${existing.projectId}"); starting a single-project server here instead.`);
    await removePidFile(absDir, files);
    await removePortFile(absDir, files);
  } else if (existing && (await probeRecordedServer(absDir, existing, files)) !== "gone") {
    // Auto-restart: stop the old server so ndx start is idempotent.
    log(`Stopping previous ${label} (PID ${existing.pid}, port ${existing.port})…`);
    await stopServer(absDir, label, undefined, files);
  } else if (existing) {
    // Stale PID file — clean up
    await removePidFile(absDir, files);
    await removePortFile(absDir, files);
  }
}

/**
 * The port a single-project server should bind, starting from
 * `port`. A busy port gets up to 2s to be released; after that an occupant
 * that must be left alone is moved past (another port is chosen) and any
 * other is killed. Resolves to null, after printing why, when neither works.
 *
 * `movedPast` describes the occupant moved past, null when `port` was kept.
 * It is returned, not printed: the port is only probed here, so another
 * process can still take it before the server binds it.
 *
 * @param {number} port
 * @param {string} absDir
 * @param {string} label
 * @returns {Promise<{ port: number, movedPast: string | null } | null>}
 */
async function claimHerePort(port, absDir, label) {
  const kept = { port, movedPast: null };
  if (!(await isPortInUse(port))) return kept;
  // Give the just-stopped process time to release the socket (up to 2s)
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (!(await isPortInUse(port))) return kept;
  }

  // Ask the occupant who it is before killing it. The PID file above only
  // knows about servers started for THIS directory, so a second project or
  // worktree used to look like a stranger squatting on 3117 and got
  // SIGKILLed — taking a working dashboard down with it.
  //
  // The hub is asked about first and is never killed: it supervises other
  // projects' servers, and it is the default occupant of 3117 now, so a
  // `--here` run that cleared the port would take unrelated dashboards with
  // it. Relocating is the same answer as for a peer.
  const hub = await probeHubEndpoint(port);
  const occupant = hub ? null : classifyPortOccupant(await probeStatusEndpoint(port), absDir);
  const protectedNdx = occupant?.kind === "unknown" && (await probeTokenProtectedNdx(port));
  // A protected server answers 401 to every probe, so it can only be
  // recognised as this directory's own by its process.
  const ownProtected = protectedNdx ? findOwnDashboardOnPort(port, absDir) : null;

  // Three occupants must be left alone, and the answer for each is to move:
  // the hub, which supervises other projects' servers; a peer dashboard
  // serving a different directory; and an n-dx server whose token we lack,
  // unless its process shows it is this directory's own.
  const leaveAlone = hub
    ? `The n-dx hub (PID ${hub.pid}) is on :${port} serving ${hub.projects} project(s)`
    : occupant.kind === "peer"
      ? `n-dx dashboard for ${occupant.projectDir} is already on :${port}`
      : protectedNdx && !ownProtected
        ? `A token-protected n-dx server is already on :${port}`
        : null;

  if (leaveAlone) {
    const next = await findRelocationPort(port);
    if (next === null) {
      console.error(
        `${leaveAlone}, and no port near it or in ` +
        `${PORT_RANGE_START}–${PORT_RANGE_END} is free. Choose one with --port=N or set web.port in .n-dx.json`,
      );
      return null;
    }
    return { port: next, movedPast: leaveAlone };
  }

  // Not identifiable as the hub or a peer — either a stranger, or this
  // directory's own untracked server, which `ndx start` restarts by
  // contract.
  log(ownProtected
    ? `This directory's ${label} (PID ${ownProtected.pid}) is on :${port} without a PID file — restarting it…`
    : `Port ${port} is in use by another process — clearing it…`);
  const freed = await killPortOccupant(port);
  if (!freed) {
    console.error(`Port ${port} is occupied and could not be cleared. Choose a different port with --port=N, or run 'ndx config web.port <N> .', which saves it in .n-dx.json in this project.`);
    return null;
  }
  return kept;
}

/**
 * Run the server command (used by both `ndx start` and `ndx web`).
 *
 * @param {string} dir          Project directory
 * @param {string[]} rest       Remaining CLI arguments
 * @param {object} deps         Injected dependencies from cli.js
 * @param {Function} deps.run   Run a tool script (foreground)
 * @param {object} deps.tools   Tool script paths
 * @param {string} deps.__dir   Root directory of n-dx
 * @param {Function} deps.exit               Shared exit request helper for synchronous command flow
 * @param {Function} deps.flushExit          Shared async exit helper for signal callbacks
 * @param {string} [deps.commandName="web"]  CLI command name for messaging ("start" or "web")
 * @param {boolean} [deps.rebuiltForNonce]  Set on the one rerun after a forced rebuild ({@link shouldRebuildForNonce}).
 */
export async function runWeb(dir, rest, { exit, flushExit, run, tools, __dir, commandName = "web", rebuiltForNonce = false }) {
  const absDir = resolve(dir);
  const { flags, subcommand } = parseWebArgs(rest, dir);

  _quiet = !!(flags.quiet);

  // The UI layout preview was removed. Refused rather than ignored: falling
  // through would turn `ndx start --preview stop` into a stop of the dashboard.
  if (flags.preview) {
    console.error(`--preview was removed: ndx ${commandName} no longer serves the UI layout preview. Run 'ndx ${commandName} .' for the dashboard.`);
    exit(1);
    return;
  }

  const files = DASHBOARD_FILES;

  // Resolve port: --port flag > .n-dx.json config > default.
  let port = DEFAULT_PORT;
  if (flags.port) {
    const parsed = parseInt(flags.port, 10);
    if (isNaN(parsed) || parsed < 1 || parsed > 65535) {
      console.error(`Invalid port: ${flags.port}`);
      exit(1);
    }
    port = parsed;
  } else {
    const configPort = await loadConfigPort(absDir);
    if (configPort) port = configPort;
  }

  const isBackground = flags.background || flags.daemon || flags.bg;

  // Labels for user-facing messages
  const label = commandName === "start" ? "n-dx server" : "n-dx dashboard";
  const stopCmd = `ndx ${commandName} stop`;

  // --- Subcommand: stop ---
  // `--port` names the hub port for a hub-registered directory, as it did
  // for the `ndx start` that registered it.
  const hubPortFlag = flags.port ? port : null;
  if (subcommand === "stop") {
    const ok = await stopServer(absDir, label, undefined, files, hubPortFlag);
    return ok ? 0 : 1;
  }

  // --- Subcommand: status ---
  if (subcommand === "status") {
    await showStatus(absDir, port, label, files, hubPortFlag);
    return 0;
  }

  if (subcommand) {
    console.error(`Unknown ${commandName} subcommand: ${subcommand}`);
    console.error("Available: stop, status");
    return 1;
  }

  // --- Hub mode (0.7.0) ---
  // The default since the hub learned to unregister projects and report its
  // own state. `--here` (or web.mode "here") opts back out to the
  // single-project server, which is everything below this point, unchanged.
  // Precedence, flags over config: --here wins outright, then --hub (still
  // accepted, and the way to override web.mode "here" for one run), then the
  // config, then the hub.
  if (!flags.here && (flags.hub || (await loadConfigMode(absDir)) !== "here")) {
    return runHubMode(absDir, flags, { tools, __dir, label, stopCmd });
  }

  // --- Check for stale PID / already running ---
  await retirePreviousHereServer(absDir, label, files);

  // If port is still occupied, wait briefly for the OS to release it after the
  // graceful stop above. If it's still busy after that, force-kill the occupant.
  const claimed = await claimHerePort(port, absDir, label);
  if (claimed === null) return 1;
  port = claimed.port;
  const { movedPast } = claimed;
  const announceMove = (boundPort) => {
    if (movedPast) log(`${movedPast}; starting this one on :${boundPort}`);
  };
  // For a background start that never learns which port its server bound.
  const announceUnconfirmedMove = () => {
    if (movedPast) log(`${movedPast}; tried to start this one on :${port}`);
  };
  // A foreground server prints its own fallback; a background one has no
  // output, so its line waits until the bound port is known.
  if (!isBackground) announceMove(port);

  // --- Build serve args ---
  // --debug/--verbose must be forwarded explicitly: --background spawns a
  // brand-new detached child process below (`serve ...serveArgs`), which
  // never sees the original `rest` array the user actually typed after
  // `ndx start`. Without this, `ndx start --background --debug` silently
  // ran a non-debug server — the flag was parsed into `flags` here, in this
  // process, and then dropped on the floor.
  const serveArgs = ["serve", `--port=${port}`, absDir];
  // A single-project server takes the same per-user token the hub
  // would. Created here so a background start can ask its server for a
  // landing nonce to print.
  const hereAuthEnabled = await loadAuthEnabled(absDir, !!flags["no-auth"]);
  const { tokenFile: hereTokenFile, token: hereToken } = resolveStartToken(hereAuthEnabled, hubHome());
  if (hereTokenFile) serveArgs.push(`--token-file=${hereTokenFile}`);
  if (flags.debug) serveArgs.push("--debug");
  else if (flags.verbose) serveArgs.push("--verbose");

  // The web build about to be spawned (see prepareWebBuild).
  const webEntry = resolve(__dir, tools.web);
  if (!(await prepareWebBuild(webEntry))) {
    if (isBackground) announceUnconfirmedMove();
    return 1;
  }
  const web = packageBuildIdentity(webEntry);
  const hereServer = hereServerCommands(commandName);

  // --- Background mode ---
  if (isBackground) {
    // Remove stale port file before spawning so we can detect the fresh one
    await removePortFile(absDir, files);

    const script = resolve(__dir, tools.web);
    // Strip CLAUDECODE so child processes (rex analyze, hench run) can
    // spawn the claude CLI without the "nested session" guard blocking them.
    const { CLAUDECODE: _cc, ...serverEnv } = process.env;
    const child = spawn(process.execPath, [script, ...serveArgs], {
      stdio: "ignore",
      detached: true,
      windowsHide: true,
      env: serverEnv,
    });
    child.unref();

    // The server outlives a failed write, and without its PID file nothing else
    // says where it runs. The error still fails the command.
    const recordServer = async (boundPort, describeServer) => {
      try {
        await writePidFile(absDir, child.pid, boundPort, files);
      } catch (err) {
        describeServer();
        console.error(`Its PID file could not be written, so '${stopCmd}' cannot stop it.`);
        throw err;
      }
    };

    // Wait for the server to write its port file with the actual bound port.
    // This handles dynamic port allocation — the actual port may differ from
    // the requested port if the requested port was already in use.
    //
    // The port file is written only once the server is listening, so this is
    // also the readiness signal: returning earlier hands the caller a URL that
    // refuses connections. A loaded machine can take well over 5s to get there,
    // so wait as long as the server is alive, up to a generous ceiling.
    const actualPort = await waitForPortFile(
      absDir,
      BACKGROUND_READY_TIMEOUT_MS,
      undefined,
      files,
      () => isProcessRunning(child.pid),
    );

    if (actualPort === null) {
      announceUnconfirmedMove();
      // Server may have failed to start. Check if process is still running.
      if (!isProcessRunning(child.pid)) {
        console.error(`${label} failed to start. Check logs for details.`);
        return 1;
      }
      // Process is alive but port file not written yet — use requested port as fallback
      await recordServer(port, () => {
        console.error(`${label} (PID ${child.pid}) was started on :${port}, but has not confirmed that it is listening.`);
      });
      log(`${label} started in background (PID ${child.pid}).`);
      const { nonce: fallbackNonce, status: fallbackStatus } = hereToken
        ? await mintNonceFromSpawnedServer(port, child.pid)
        : { nonce: null, status: 0 };
      log(`  URL: ${urlWithNonce(`http://127.0.0.1:${port}/`, fallbackNonce)}`);
      if (hereToken && !fallbackNonce) log(noNonceNote(fallbackStatus, serverRefreshFix(web, hereServer)));
      log(`Use '${stopCmd}' to stop it.`);
      return 0;
    }

    await recordServer(actualPort, () => {
      announceMove(actualPort);
      console.error(`${label} is running on :${actualPort} (PID ${child.pid}).`);
    });

    if (actualPort !== port) {
      console.error(movedPast
        ? `Warning: port ${port}, which ndx picked, was taken before the server could bind it; server bound to ${actualPort}.`
        : `Warning: requested port ${port} was taken; server bound to ${actualPort}.`);
      console.error(`  URL: http://127.0.0.1:${actualPort}`);
    }

    // Asked of the server just spawned, once its listener is that process.
    const { nonce: hereNonce, status: hereNonceStatus } = hereToken
      ? await mintNonceFromSpawnedServer(actualPort, child.pid)
      : { nonce: null, status: 0 };
    // A server just spawned from this checkout that has no nonce route is a
    // build older than this ndx even though its files are not older than its
    // source (a stamp that does not match, a watch build mid-flight). Rebuild
    // it and start again, once; the second run stops this server first, and
    // announces the port it binds itself.
    const rebuildAndRestart = hereToken && !hereNonce && shouldRebuildForNonce(hereNonceStatus, web, rebuiltForNonce);
    if (!rebuildAndRestart) announceMove(actualPort);
    log(`${label} started in background (PID ${child.pid}).`);
    if (rebuildAndRestart) {
      log(`The server built from ${join(web.packageDir, "dist")} is older than this ndx; rebuilding @n-dx/web and starting it again…`);
      const rebuilt = await ensureSourceBuild(webEntry, { force: true });
      if (rebuilt.ok && rebuilt.failed) {
        // Nothing newer to start: keep the server just started, without a sign-in link.
        console.error(rebuildFailedWarning(rebuilt.failed, webEntry));
        announceMove(actualPort);
      } else if (!rebuilt.ok) {
        announceMove(actualPort);
        console.error(`Error: ${rebuilt.message}`);
        return 1;
      } else {
        return runWeb(dir, rest, { exit, flushExit, run, tools, __dir, commandName, rebuiltForNonce: true });
      }
    }
    log(`  URL: ${urlWithNonce(`http://127.0.0.1:${actualPort}/`, hereNonce)}`);
    if (hereToken && !hereNonce) log(noNonceNote(hereNonceStatus, serverRefreshFix(web, hereServer)));

    log(`  MCP (rex):          http://127.0.0.1:${actualPort}/mcp/rex`);
    log(`  MCP (sourcevision): http://127.0.0.1:${actualPort}/mcp/sourcevision`);
    log("");
    log("MCP setup:");
    const hereHeaderFlag = hereToken ? ` --header "X-Ndx-Token: $(cat ${hereTokenFile})"` : "";
    log(`  Claude:  claude mcp add --transport http rex http://127.0.0.1:${actualPort}/mcp/rex${hereHeaderFlag}`);
    log(`           claude mcp add --transport http sourcevision http://127.0.0.1:${actualPort}/mcp/sourcevision${hereHeaderFlag}`);
    log("  Codex:   configured automatically via .codex/config.toml (stdio)");
    if (hereToken) log(`  Token:   ${hereTokenFile} (for MCP and scripts; the URL above is a one-time sign-in link; disable with --no-auth or web.auth=false in .n-dx.local.json)`);
    log("");
    log(`Use '${stopCmd}' to stop it.`);
    return 0;
  }

  // --- Foreground mode ---
  // Clean up PID and port files on exit (in case of SIGINT/SIGTERM)
  const cleanup = () => Promise.all([
    removePidFile(absDir, files).catch(() => {}),
    removePortFile(absDir, files).catch(() => {}),
  ]);

  process.on("SIGINT", async () => {
    await cleanup();
    await flushExit(0);
  });
  process.on("SIGTERM", async () => {
    await cleanup();
    await flushExit(0);
  });

  const code = await run(tools.web, serveArgs);
  await cleanup();
  return code;
}
