/**
 * Hub registry and pid file — the machine-wide state under the per-user home.
 *
 * One hub per user owns `hub.json` (which projects are registered, and which
 * server process serves each) and `hub.pid` (which process is the hub). Both
 * are plain JSON, written atomically — a half-written registry read by the
 * next hub start would drop projects.
 *
 * Which directory that is, is not decided here: {@link resolveNdxHome} owns the
 * `~/.ndx` / `~/.n-dx` / `$NDX_HOME` question for the whole toolkit. Tests point
 * the hub at a temp directory through {@link resolveHubHome}'s argument.
 *
 * The resolver is imported straight from `@n-dx/llm-client`, as
 * `src/server/paths.ts` does for the project-side layout: foundation-tier
 * imports are gated only in hench (`packages/core/gateway-rules.json`), and
 * `hub/exec-gateway.ts` exists to concentrate the hub's *process control*, not
 * to be the funnel for everything the foundation tier happens to export.
 *
 * @module web/hub/registry
 * @see packages/llm-client/src/layout.ts — the lookup order and why it is that way
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { resolveNdxHome } from "@n-dx/llm-client";

/** Bumped when the on-disk shape changes incompatibly. */
export const HUB_REGISTRY_VERSION = 1;

export const HUB_REGISTRY_FILE = "hub.json";
export const HUB_PID_FILE = "hub.pid";
/** User settings for the hub itself, distinct from any project's `.n-dx.json`. */
export const HUB_CONFIG_FILE = "config.json";

/** One registered repository and the server process serving it. */
export interface ProjectRecord {
  /** Stable id chosen by the registrar (`ndx start` derives it from the git common dir). */
  id: string;
  /** Display name — the repository directory's basename unless the registrar says otherwise. */
  name: string;
  /** Absolute path of the directory the project server serves. */
  repoRoot: string;
  /** Worktree roots registered under this project, `repoRoot` included. */
  worktrees: string[];
  // No `ndxBin`: every project server is spawned from the hub's own entry
  // (`Hub.selfBin`). Registries written before that rule carried one per
  // record; {@link loadRegistryHealing} drops it on read.
  /** Loopback port the project server bound, or null when not running. */
  port: number | null;
  /** Pid of the project server, or null when not running. */
  pid: number | null;
  /** ISO timestamp of the last successful health check. */
  lastSeen: string | null;
  /**
   * Set when this record was saved with a binary other than the hub's own: the
   * server that binary started is replaced, never adopted or served, and the
   * marker stays until a server from the hub's own entry has been spawned.
   * Never the old binary's path. Absent otherwise.
   */
  pendingReplacement?: true;
}

export interface HubRegistry {
  version: number;
  projects: Record<string, ProjectRecord>;
}

/** Contents of `hub.pid`. */
export interface HubPidFile {
  pid: number;
  port: number;
  startedAt: string;
}

/** The `hub` section of the per-user `config.json`. Everything is optional. */
export interface HubConfig {
  /** Port the hub listens on. Core reads the same key to find it. */
  port?: number;
  /**
   * Keep the hub running once its last project unregisters. Off by default:
   * a hub with nothing to serve is a process holding 3117 for no reason, and
   * the next `ndx start` spawns one in well under a second.
   */
  keepAlive?: boolean;
  /** Dashboard-started agent runs in flight across every registered project. */
  maxSessions?: number;
  /** Free system memory below which the hub queues runs instead of starting them. */
  memoryFloorBytes?: number;
}

/** Applied wherever the file says nothing, or says something unusable. */
export const HUB_CONFIG_DEFAULTS: Required<HubConfig> = {
  port: 3117,
  keepAlive: false,
  // Four concurrent agent runs is what a 16 GB laptop carries without
  // swapping, which is the machine this limit exists for.
  maxSessions: 4,
  memoryFloorBytes: 2 * 1024 * 1024 * 1024,
};

/** A key the file got wrong, named so the hub can say so once at start. */
export interface HubConfigProblem {
  key: string;
  message: string;
}

export interface HubConfigResult {
  config: Required<HubConfig>;
  problems: HubConfigProblem[];
}

export function emptyRegistry(): HubRegistry {
  return { version: HUB_REGISTRY_VERSION, projects: {} };
}

/** The per-user home; an explicit argument wins over the resolver. */
export function resolveHubHome(homeDir?: string): string {
  return homeDir ?? resolveNdxHome();
}

export function registryPath(hubHome: string): string {
  return join(hubHome, HUB_REGISTRY_FILE);
}

export function hubPidPath(hubHome: string): string {
  return join(hubHome, HUB_PID_FILE);
}

export function hubConfigPath(hubHome: string): string {
  return join(hubHome, HUB_CONFIG_FILE);
}

/**
 * Read the per-user `config.json`, reporting what it got wrong.
 *
 * A bad value never stops the hub: settings are a convenience, and refusing
 * to start over a stray comma would take every dashboard on the machine with
 * it. Each unusable key falls back to its default and is named in `problems`,
 * which {@link startHub} prints once — silently ignoring a `maxSessions` the
 * operator meant is how a limit gets blamed for not working.
 */
export function readHubConfig(path: string): HubConfigResult {
  const config: Required<HubConfig> = { ...HUB_CONFIG_DEFAULTS };
  const problems: HubConfigProblem[] = [];

  let raw: string;
  try {
    raw = readFileSync(path, "utf-8");
  } catch {
    return { config, problems }; // absent is the normal case, not a problem
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    problems.push({ key: "(file)", message: `not valid JSON: ${(err as Error).message}` });
    return { config, problems };
  }

  const hub = (parsed as { hub?: unknown })?.hub;
  if (hub === undefined) return { config, problems };
  if (!hub || typeof hub !== "object" || Array.isArray(hub)) {
    problems.push({ key: "hub", message: "expected an object" });
    return { config, problems };
  }

  const { port, keepAlive, maxSessions, memoryFloorBytes } = hub as Record<string, unknown>;

  if (port !== undefined) {
    if (typeof port === "number" && Number.isInteger(port) && port > 0 && port <= 65535) config.port = port;
    else problems.push({ key: "hub.port", message: "expected an integer between 1 and 65535" });
  }
  if (keepAlive !== undefined) {
    if (typeof keepAlive === "boolean") config.keepAlive = keepAlive;
    else problems.push({ key: "hub.keepAlive", message: "expected true or false" });
  }
  if (maxSessions !== undefined) {
    if (typeof maxSessions === "number" && Number.isInteger(maxSessions) && maxSessions >= 1) config.maxSessions = maxSessions;
    else problems.push({ key: "hub.maxSessions", message: "expected an integer of at least 1" });
  }
  if (memoryFloorBytes !== undefined) {
    if (typeof memoryFloorBytes === "number" && Number.isFinite(memoryFloorBytes) && memoryFloorBytes >= 0) {
      config.memoryFloorBytes = memoryFloorBytes;
    } else {
      problems.push({ key: "hub.memoryFloorBytes", message: "expected a non-negative number of bytes" });
    }
  }

  return { config, problems };
}


/**
 * Read the registry. Missing, unreadable or malformed files yield an empty
 * registry rather than an error: the hub must still start on a machine whose
 * registry was damaged, and a start that fails here would leave the operator
 * with no way to repair it through the hub itself.
 */
export function loadRegistry(path: string): HubRegistry {
  return loadRegistryHealing(path).registry;
}

/** A record that named its own binary, as an older hub recorded it. */
export interface HealedRecord {
  id: string;
  /** The binary the record named; never spawned, reported so the operator can see what was dropped. */
  ndxBin: string;
}

/**
 * {@link loadRegistry}, also reporting which records carried a recorded
 * `ndxBin`. That field is stripped from every record: the hub spawns project
 * servers from its own entry only, so a binary written into `hub.json` by an
 * older hub (or by anything else that can write the file) is never executed.
 * The caller writes the healed registry back so the field does not linger.
 */
export function loadRegistryHealing(path: string): { registry: HubRegistry; healed: HealedRecord[] } {
  const healed: HealedRecord[] = [];
  let raw: string;
  try {
    raw = readFileSync(path, "utf-8");
  } catch {
    return { registry: emptyRegistry(), healed };
  }
  try {
    const parsed = JSON.parse(raw) as { projects?: unknown } | null;
    if (!parsed || typeof parsed !== "object" || typeof parsed.projects !== "object" || parsed.projects === null) {
      return { registry: emptyRegistry(), healed };
    }
    const projects: Record<string, ProjectRecord> = {};
    for (const [id, record] of Object.entries(parsed.projects as Record<string, unknown>)) {
      if (!isProjectRecord(record)) continue;
      const { ndxBin, pendingReplacement, ...rest } = record as Omit<ProjectRecord, "pendingReplacement"> & {
        ndxBin?: unknown;
        pendingReplacement?: unknown;
      };
      if (ndxBin !== undefined) healed.push({ id, ndxBin: typeof ndxBin === "string" ? ndxBin : String(ndxBin) });
      // Only `true` is a marker; any other value is dropped like a stray field.
      projects[id] = { ...rest, id, ...(pendingReplacement === true && { pendingReplacement: true }) };
    }
    return { registry: { version: HUB_REGISTRY_VERSION, projects }, healed };
  } catch {
    return { registry: emptyRegistry(), healed };
  }
}

function isProjectRecord(value: unknown): value is ProjectRecord {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return typeof r.repoRoot === "string";
}

/**
 * Write the registry atomically: serialise to a sibling temp file, then
 * rename over the target. A reader never sees a partial document.
 */
export function saveRegistry(path: string, registry: HubRegistry): void {
  mkdirSync(join(path, ".."), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(registry, null, 2) + "\n", { encoding: "utf-8", mode: 0o600 });
  replaceFileSync(tmp, path);
}

export function writeHubPidFile(path: string, info: HubPidFile): void {
  mkdirSync(join(path, ".."), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(info, null, 2) + "\n", "utf-8");
  replaceFileSync(tmp, path);
}

/**
 * Codes Windows reports when a rename cannot replace its target because
 * another handle has it open. `hub.pid` and `hub.json` are read by every
 * `ndx start`, `ndx hub status` and MCP shim on the machine: the `ndx start`
 * that spawns a hub reads `hub.pid` every 200ms until the hub answers, so the
 * hub's own first write of it can land while that read holds the file. Defender
 * and the search indexer open fresh files the same way. POSIX lets a rename
 * replace an open file, so there these codes mean a real fault.
 */
const TRANSIENT_WIN32_RENAME_CODES: ReadonlySet<string> = new Set(["EPERM", "EACCES", "EBUSY"]);

/**
 * Waits between win32 rename attempts: doubling from 10ms to 1.28s, about 5s
 * in all. A reader holds the file for a millisecond or two, but refusals come
 * in runs: under a reader every few milliseconds, a rename was seen refused for
 * over a second. The `ndx start` waiting on a new hub allows it 15s, and a
 * real permission fault still fails within seconds.
 */
export const HUB_RENAME_RETRY_DELAYS_MS: readonly number[] = [10, 20, 40, 80, 160, 320, 640, 1280, 1280, 1280];

/** Seams for {@link replaceFileSync}; the defaults are the real platform and fs. */
export interface ReplaceFileOptions {
  platform?: NodeJS.Platform;
  rename?: (from: string, to: string) => void;
  sleep?: (ms: number) => void;
}

/** Block this thread for `ms`. Synchronous, like every write in this module. */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Rename `tmp` over `path`: the publishing step of the hub's atomic writes.
 *
 * On win32 a rename refused with a sharing-conflict code is retried after each
 * of {@link HUB_RENAME_RETRY_DELAYS_MS}; any other code, or any other platform,
 * fails at once. Unretried, the hub that `ndx start` had just spawned to
 * replace an older one died writing `hub.pid` (`startHub` throws), after the
 * old hub was already stopped, and nothing served the port. When the rename
 * finally fails, the temp file is removed and the last error is rethrown.
 */
export function replaceFileSync(tmp: string, path: string, options: ReplaceFileOptions = {}): void {
  const platform = options.platform ?? process.platform;
  const rename = options.rename ?? renameSync;
  const sleep = options.sleep ?? sleepSync;
  const delays = platform === "win32" ? HUB_RENAME_RETRY_DELAYS_MS : [];
  for (let attempt = 0; ; attempt++) {
    try {
      rename(tmp, path);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt < delays.length && code !== undefined && TRANSIENT_WIN32_RENAME_CODES.has(code)) {
        sleep(delays[attempt]);
        continue;
      }
      try {
        rmSync(tmp, { force: true });
      } catch {
        // The rename error is the one the caller needs.
      }
      throw err;
    }
  }
}

export function readHubPidFile(path: string): HubPidFile | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf-8")) as Partial<HubPidFile>;
    if (typeof parsed.pid !== "number" || typeof parsed.port !== "number") return null;
    return { pid: parsed.pid, port: parsed.port, startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : "" };
  } catch {
    return null;
  }
}

export function removeHubPidFile(path: string): void {
  try {
    if (existsSync(path)) unlinkSync(path);
  } catch {
    // Best-effort: a stale pid file is detected by the next hub start anyway.
  }
}

/**
 * Whether a process with this pid exists. `kill(pid, 0)` sends no signal;
 * EPERM means it exists but belongs to another user, which for "is the
 * server I recorded still there?" is still yes.
 */
export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}
