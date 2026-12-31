/**
 * Worktree awareness API route — read-only.
 *
 * GET /api/worktrees — every git worktree of the served repository, each with
 * its branch and HEAD, whether the working tree is dirty, a summary of the
 * hench runs recorded under it (including the one run worth showing — what it
 * is doing now, else what it did last), and whether an n-dx web server is (or
 * was) serving it.
 *
 * The list comes from `git worktree list` via llm-client's `listWorktrees`, so
 * it is the repository's own registry — a checkout that was `git worktree
 * add`ed from anywhere shows up, and a stray copy of the repo does not. The
 * served directory is not special-cased: it is simply the entry whose path is
 * the served worktree's root (`isServed`).
 *
 * Everything per worktree is best-effort. A worktree whose `git status` fails
 * or times out reports `dirty: null`; one with no `.hench/runs/` reports zero
 * runs; one with no pid/port file reports no server. Outside a git repository
 * the route returns `[]` with 200 — the dashboard renders an empty panel
 * rather than an error.
 *
 * The whole answer is cached for {@link WORKTREES_CACHE_TTL_MS} per served
 * project: it shells out once per worktree, and the Sessions panel polls.
 *
 * POST /api/worktrees/remove — the one write here: `git worktree remove` for
 * each path the Live page's worktree list asked to delete, answered per
 * worktree. The main checkout, a bare entry, the worktree this request is
 * served from and a worktree with a running hench run are refused with a
 * reason, never attempted; see {@link removeWorktrees}.
 *
 * @module web/server/routes-worktrees
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { exec, getWorktreeRoot, listWorktrees, resolveLayout } from "@n-dx/llm-client";
import type { GitWorktree } from "@n-dx/llm-client";
import type { ServerContext } from "./types.js";
import { jsonResponse, readJsonObject, errorResponse } from "./response-utils.js";
import { readDiagnosis } from "./run-diagnosis.js";
import { resolveWebPaths } from "./paths.js";
import { ensureWorktreeRunWatcher, hasExecutionInFlight, pruneWorktreeRunWatchers } from "./routes-hench.js";
import { reserveWorktreeRemoval } from "./worktree-removal-guard.js";
import type { WebSocketBroadcaster } from "./websocket.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * The one run a worktree is represented by in the Sessions panel: what it is
 * doing now, or what it did last.
 *
 * Enough to render a row and link to the run — the Runs view fetches the rest
 * with `GET /api/hench/runs/:id?scope=repo`, which searches every worktree, so
 * the id is resolvable from a dashboard serving a different checkout.
 */
export interface WorktreeLatestRun {
  id: string;
  /** Run status verbatim (`running`, `completed`, `failed`, …). */
  status: string;
  /** Task title, or null when the run file has none. */
  taskTitle: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /**
   * Worktree root that took this run's task over while it was still running,
   * or null. Present only on records written by a hench that records it.
   */
  claimLostTo: string | null;
  /** The run classifier's verdict class (`RunRecord.diagnosis.class`), or null when the run has none. */
  diagnosisClass: string | null;
}

/** Hench run history recorded under one worktree's `.hench/runs/`. */
export interface WorktreeRunsSummary {
  /** Run files that parsed. */
  total: number;
  /** Runs whose status is still `running`. */
  running: number;
  /** Latest `finishedAt` across finished runs, or null when none has finished. */
  lastFinishedAt: string | null;
  /**
   * Latest moment any run recorded activity — its `lastActivityAt`, else its
   * `finishedAt`, else its `startedAt` — or null when there is no run.
   */
  lastActivityAt: string | null;
  /**
   * The running run that started most recently, or — when none is running —
   * the run that finished (or failing that, started) most recently. Null when
   * the worktree has no parseable run.
   */
  latest: WorktreeLatestRun | null;
}

/** Whether an n-dx web server is serving this worktree, per its marker files. */
export interface WorktreeServerPresence {
  /** `.n-dx-web.pid` exists — a server was started here and has not cleaned up. */
  pidFile: boolean;
  /** Process id from the pid file, or null. Liveness is not probed. */
  pid: number | null;
  /** Port from `.n-dx-web.port`, falling back to the pid file's port, or null. */
  port: number | null;
}

export interface WorktreeEntry {
  /** Realpath-resolved absolute path of the worktree root. */
  path: string;
  /** Checked-out branch, or null when detached or bare. */
  branch: string | null;
  /** HEAD commit hash, or null for a bare repository. */
  head: string | null;
  /** The main worktree — the one holding the shared `.git`. */
  isAnchor: boolean;
  /** The worktree this server is serving. */
  isServed: boolean;
  detached: boolean;
  bare: boolean;
  /** Whether `git status --porcelain` reported anything; null when it could not be asked. */
  dirty: boolean | null;
  /** Number of porcelain status lines; null when unknown. */
  dirtyFiles: number | null;
  runs: WorktreeRunsSummary;
  server: WorktreeServerPresence;
  /**
   * When work last happened in this worktree: the later of its newest hench
   * run activity and its HEAD reflog's last write (a commit, checkout, reset
   * or rebase there). Null when neither is known.
   */
  lastActivity: WorktreeLastActivity | null;
}

/** When, and from which signal, a worktree last saw work. */
export interface WorktreeLastActivity {
  /** ISO-8601 timestamp. */
  at: string;
  /** `run` — a hench run's record; `git` — the worktree's HEAD reflog. */
  source: "run" | "git";
}

// ---------------------------------------------------------------------------
// Constants & cache
// ---------------------------------------------------------------------------

/** Whole-answer cache. The Sessions panel polls; git should not be asked each time. */
export const WORKTREES_CACHE_TTL_MS = 5_000;

/** `git status` per worktree — a metadata read; anything slower is a stuck git. */
const GIT_STATUS_TIMEOUT_MS = 5_000;

interface WorktreesCache {
  projectDir: string;
  timestamp: number;
  entries: WorktreeEntry[];
}

let worktreesCache: WorktreesCache | null = null;

/** Token counts as a run record carries them (`tokenUsage`); absent classes are 0. */
export interface RunDigestTokens {
  input: number;
  output: number;
  cacheCreationInput: number;
  cacheReadInput: number;
}

/**
 * Where a run sits in a `--iterations`/`--loop`/`--epic-by-epic` invocation,
 * as the run record carries it (hench's `RunLoopPosition`). Null for a run
 * started on its own, and for a record written before hench recorded this.
 */
export interface RunDigestLoop {
  mode: string;
  iteration: number;
  /** Total runs planned — `--iterations=N` only; null when the loop is unbounded. */
  max: number | null;
}

/**
 * The small, fixed slice of a run file that the worktree summary and the Live
 * overview read (`GET /api/worktrees`, `GET /api/live`). Both count running
 * runs from this one digest, so their counts agree.
 */
export interface RunDigest {
  id: string | null;
  status: string | null;
  taskId: string | null;
  taskTitle: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  lastActivityAt: string | null;
  claimLostTo: string | null;
  /** The run classifier's verdict class, or null when the record carries no diagnosis. */
  diagnosisClass: string | null;
  turns: number | null;
  model: string | null;
  vendor: string | null;
  tokens: RunDigestTokens;
  /** Hench process pid, while running. */
  pid: number | null;
  /** Hostname of the machine that started the run. */
  host: string | null;
  branch: string | null;
  worktreeRoot: string | null;
  /** Recorded path of the structured progress events file, unconfined. */
  eventsPath: string | null;
  /** Position in the loop that started this run, or null when it was started on its own. */
  loop: RunDigestLoop | null;
}

/**
 * Per-run-file cache keyed by path. Run files are append-heavy (transcripts,
 * tool calls) and only a few fields matter here, so a file whose mtime and
 * size have not moved is not parsed again.
 */
interface RunFileDigest extends RunDigest {
  mtimeMs: number;
  size: number;
}

const runDigestCache = new Map<string, RunFileDigest>();

/** Run files read and parsed since the last {@link clearWorktreesCache}. */
let runFileParses = 0;

/** Clear caches (exposed for testing). */
export function clearWorktreesCache(): void {
  worktreesCache = null;
  runDigestCache.clear();
  runFileParses = 0;
}

/**
 * How many run files the digest cache has had to read — what a warm reader
 * should keep at zero. Lets tests count work instead of timing it.
 * @internal
 */
export function runFileParseCountForTests(): number {
  return runFileParses;
}

/**
 * Drop the whole-answer cache so the next request re-reads every worktree.
 *
 * Called when a runs directory changes: the `hench:run-changed` broadcast
 * makes the Sessions tray refetch at once, and without this it would be
 * served an answer up to {@link WORKTREES_CACHE_TTL_MS} old — the change it
 * was told about not yet in it. The per-file digest cache stays: it is keyed
 * on mtime and size, so a changed run file is re-read regardless.
 */
export function invalidateWorktreesAnswer(): void {
  worktreesCache = null;
}

// ---------------------------------------------------------------------------
// Per-worktree probes
// ---------------------------------------------------------------------------

/**
 * Count `git status --porcelain` lines. Null when git failed, timed out, or
 * the worktree has no working files to report on (bare).
 */
async function countDirtyFiles(worktree: GitWorktree): Promise<number | null> {
  if (worktree.bare) return null;
  const result = await exec("git", ["status", "--porcelain"], {
    cwd: worktree.path,
    timeout: GIT_STATUS_TIMEOUT_MS,
  });
  if (!result.launched || result.error || result.exitCode !== 0) return null;
  return result.stdout.split("\n").filter((line) => line.length > 0).length;
}

/**
 * The worktree named by a run record's `claimLost`, or null.
 *
 * Tolerant by design: this reads run files written by other worktrees, which
 * may be on a different hench version, so a missing or malformed entry is
 * simply no takeover rather than a parse failure that costs the whole digest.
 */
function claimLostHolder(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const holder = (value as Record<string, unknown>).holderWorktree;
  return typeof holder === "string" && holder.length > 0 ? holder : null;
}

/**
 * A run record's loop position, or null.
 *
 * Tolerant like {@link claimLostHolder}: an entry missing a mode or an
 * iteration is no position rather than a partial one, since "iteration ?" is
 * worse than saying nothing. `max` is optional by design — only `--iterations`
 * knows one — so a missing or unusable one leaves the rest intact.
 */
function loopPosition(value: unknown): RunDigestLoop | null {
  if (!value || typeof value !== "object") return null;
  const { mode, iteration, max } = value as Record<string, unknown>;
  if (typeof mode !== "string" || mode.length === 0) return null;
  if (typeof iteration !== "number" || !Number.isFinite(iteration)) return null;
  return {
    mode,
    iteration,
    max: typeof max === "number" && Number.isFinite(max) ? max : null,
  };
}

/**
 * The digest fields of one parsed run record. Tolerant of every field being
 * missing or mistyped: records come from other worktrees and hench versions.
 */
export function digestRun(run: Record<string, unknown>): RunDigest {
  const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
  const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
  const usage = (run.tokenUsage && typeof run.tokenUsage === "object" ? run.tokenUsage : {}) as Record<string, unknown>;
  const diagnostics = (run.diagnostics && typeof run.diagnostics === "object" ? run.diagnostics : {}) as Record<string, unknown>;
  return {
    id: str(run.id),
    status: str(run.status),
    taskId: str(run.taskId),
    taskTitle: str(run.taskTitle),
    startedAt: str(run.startedAt),
    finishedAt: str(run.finishedAt),
    lastActivityAt: str(run.lastActivityAt),
    claimLostTo: claimLostHolder(run.claimLost),
    diagnosisClass: readDiagnosis(run.diagnosis)?.class ?? null,
    turns: num(run.turns),
    model: str(run.model),
    vendor: str(run.vendor) ?? str(diagnostics.vendor),
    tokens: {
      input: num(usage.input) ?? 0,
      output: num(usage.output) ?? 0,
      cacheCreationInput: num(usage.cacheCreationInput) ?? 0,
      cacheReadInput: num(usage.cacheReadInput) ?? 0,
    },
    pid: num(run.pid),
    host: str(run.host),
    branch: str(run.branch),
    worktreeRoot: str(run.worktreeRoot),
    eventsPath: str(run.eventsPath),
    loop: loopPosition(run.loop),
  };
}

/** One run file's digest, read through the mtime/size cache. */
function digestRunFile(path: string): RunFileDigest | null {
  let mtimeMs: number;
  let size: number;
  try {
    const s = statSync(path);
    mtimeMs = s.mtimeMs;
    size = s.size;
  } catch {
    return null;
  }

  const cached = runDigestCache.get(path);
  if (cached && cached.mtimeMs === mtimeMs && cached.size === size) return cached;

  runFileParses++;
  let digest: RunFileDigest;
  try {
    const run = JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
    digest = { mtimeMs, size, ...digestRun(run) };
  } catch {
    // Unparseable (mid-write, corrupt): remember that so it is not re-read on
    // every poll, but count it as no run.
    digest = { mtimeMs, size, ...digestRun({}) };
  }
  runDigestCache.set(path, digest);
  return digest;
}

/**
 * How recent a run is, for picking the one the Sessions panel shows.
 *
 * A running run outranks every finished one regardless of timestamps — the
 * panel's job is to say what a worktree is doing now — and within each group
 * the most recent wins. ISO-8601 UTC timestamps compare correctly as strings,
 * which is how `lastFinishedAt` has always been computed here.
 */
function latestRank(digest: RunDigest): [number, string] {
  const running = digest.status === "running";
  return [running ? 1 : 0, (running ? digest.startedAt : digest.finishedAt) ?? digest.startedAt ?? ""];
}

/**
 * Digests of every parseable run file in `<worktree>/<hench dir>/runs/`.
 * Missing directory is no runs; unparseable files are skipped.
 */
export function readRunDigests(worktreePath: string): RunDigest[] {
  const runsDir = join(resolveLayout(worktreePath).henchDir, "runs");
  let files: string[];
  try {
    files = readdirSync(runsDir).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const digests: RunDigest[] = [];
  for (const file of files) {
    const digest = digestRunFile(join(runsDir, file));
    if (digest && digest.status !== null) digests.push(digest);
  }
  return digests;
}

/** Summarise a worktree's runs. Missing directory is zero runs. */
function summariseRuns(worktreePath: string): WorktreeRunsSummary {
  let total = 0;
  let running = 0;
  let lastFinishedAt: string | null = null;
  let lastActivityAt: string | null = null;
  let best: RunDigest | null = null;
  for (const digest of readRunDigests(worktreePath)) {
    total++;
    const activity = digest.lastActivityAt ?? digest.finishedAt ?? digest.startedAt;
    if (activity && (lastActivityAt === null || Date.parse(activity) > Date.parse(lastActivityAt))) {
      lastActivityAt = activity;
    }
    if (digest.status === "running") running++;
    if (digest.finishedAt && (lastFinishedAt === null || digest.finishedAt > lastFinishedAt)) {
      lastFinishedAt = digest.finishedAt;
    }
    // A run with no id cannot be linked to, so it is never the shown run.
    if (digest.id === null) continue;
    if (best === null) { best = digest; continue; }
    const [rank, key] = latestRank(digest);
    const [bestRank, bestKey] = latestRank(best);
    if (rank > bestRank || (rank === bestRank && key > bestKey)) best = digest;
  }

  const latest: WorktreeLatestRun | null = best === null || best.status === null
    ? null
    : {
        id: best.id as string,
        status: best.status,
        taskTitle: best.taskTitle,
        startedAt: best.startedAt,
        finishedAt: best.finishedAt,
        claimLostTo: best.claimLostTo,
        diagnosisClass: best.diagnosisClass,
      };
  return { total, running, lastFinishedAt, lastActivityAt, latest };
}

/**
 * Read the server marker files `ndx start` leaves in a served directory.
 *
 * Resolved per worktree, because each worktree is on its own layout: core's
 * `web.js` writes the pid marker and the server writes the port marker at the
 * resolver's answer for that directory, so reading the legacy names here
 * showed every migrated worktree as having no server.
 */
function readServerPresence(worktreePath: string): WorktreeServerPresence {
  const { pidFile: pidPath, portFile: portPath } = resolveWebPaths(worktreePath);
  let pidFile = false;
  let pid: number | null = null;
  let port: number | null = null;

  try {
    const raw = JSON.parse(readFileSync(pidPath, "utf-8")) as Record<string, unknown>;
    pidFile = true;
    if (typeof raw.pid === "number") pid = raw.pid;
    if (typeof raw.port === "number") port = raw.port;
  } catch {
    // Absent or unreadable — no server was started here (or it cleaned up).
  }

  try {
    const parsed = parseInt(readFileSync(portPath, "utf-8").trim(), 10);
    if (!Number.isNaN(parsed)) port = parsed;
  } catch {
    // Port file is written by the server itself; absence means not listening.
  }

  return { pidFile, pid, port };
}

/**
 * The worktree's own git directory: `<root>/.git` for the main checkout, the
 * `gitdir:` a linked worktree's `.git` file points at otherwise. Null when
 * neither can be read.
 */
function worktreeGitDir(worktreePath: string): string | null {
  const dotGit = join(worktreePath, ".git");
  try {
    if (statSync(dotGit).isDirectory()) return dotGit;
    const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf-8"));
    return match ? resolve(worktreePath, match[1].trim()) : null;
  } catch {
    return null;
  }
}

/**
 * Last write to the worktree's HEAD reflog — git appends to it on every
 * commit, checkout, reset, merge and rebase made in that worktree, and
 * nothing else touches it, so its mtime is when git work last happened there.
 * A file stat, not a spawn.
 */
function headReflogTime(worktreePath: string): string | null {
  const gitDir = worktreeGitDir(worktreePath);
  if (!gitDir) return null;
  try {
    return new Date(statSync(join(gitDir, "logs", "HEAD")).mtimeMs).toISOString();
  } catch {
    return null;
  }
}

/** The later of the run signal and the git signal; ties go to the run, which says more. */
export function pickLastActivity(runAt: string | null, gitAt: string | null): WorktreeLastActivity | null {
  const run = runAt && Number.isFinite(Date.parse(runAt)) ? runAt : null;
  const git = gitAt && Number.isFinite(Date.parse(gitAt)) ? gitAt : null;
  if (run && (!git || Date.parse(run) >= Date.parse(git))) return { at: run, source: "run" };
  return git ? { at: git, source: "git" } : null;
}

async function describeWorktree(worktree: GitWorktree, servedRoot: string | null): Promise<WorktreeEntry> {
  const dirtyFiles = await countDirtyFiles(worktree);
  const runs = summariseRuns(worktree.path);
  return {
    path: worktree.path,
    branch: worktree.branch,
    head: worktree.head,
    isAnchor: worktree.isMain,
    isServed: servedRoot !== null && worktree.path === servedRoot,
    detached: worktree.detached,
    bare: worktree.bare,
    dirty: dirtyFiles === null ? null : dirtyFiles > 0,
    dirtyFiles,
    runs,
    server: readServerPresence(worktree.path),
    lastActivity: pickLastActivity(runs.lastActivityAt, worktree.bare ? null : headReflogTime(worktree.path)),
  };
}

/**
 * How many worktrees are looked at together. Starting git holds this server's
 * only thread for a moment, so with sixty at once nothing else was answered
 * for seconds.
 */
const WORKTREES_AT_ONCE = 4;

/** What runs in a worktree now, read again without asking git about its files. */
export function withRunsNow(entry: WorktreeEntry): WorktreeEntry {
  return { ...entry, runs: summariseRuns(entry.path), server: readServerPresence(entry.path) };
}

/** Build the full answer for one served project. Exported for tests. */
export async function collectWorktrees(projectDir: string): Promise<WorktreeEntry[]> {
  const worktrees = await listWorktrees(projectDir);
  if (worktrees.length === 0) return [];
  const servedRoot = getWorktreeRoot(projectDir);
  const entries = new Array<WorktreeEntry>(worktrees.length);
  let next = 0;
  const look = async (): Promise<void> => {
    while (next < worktrees.length) {
      const at = next++;
      entries[at] = await describeWorktree(worktrees[at]!, servedRoot);
    }
  };
  await Promise.all(Array.from({ length: WORKTREES_AT_ONCE }, look));
  return entries;
}

// ---------------------------------------------------------------------------
// Removal
// ---------------------------------------------------------------------------

/** One worktree's answer to a removal request. */
export interface WorktreeRemovalResult {
  /** The path as the request named it. */
  path: string;
  branch: string | null;
  removed: boolean;
  /** Refused before git was asked — the reason is the server's, not git's. */
  refused: boolean;
  /** Why it was not removed; null when it was. */
  error: string | null;
}

/** `git worktree remove` deletes the working files; a large checkout takes a while. */
const GIT_REMOVE_TIMEOUT_MS = 120_000;

/** Whether a pid names a process that exists. EPERM means it exists under another user. */
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function canonical(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/**
 * Why a worktree must not be removed, or null when it may be. Checked against
 * a fresh read of the registry, never the cached answer: a run that started
 * since the page last polled still refuses.
 */
export function removalRefusal(entry: WorktreeEntry): string | null {
  if (entry.isAnchor) return "The main checkout cannot be deleted.";
  if (entry.bare) return "A bare repository entry cannot be deleted.";
  if (entry.isServed) return "This dashboard is serving this worktree; switch to another worktree first.";
  if (entry.runs.running > 0) {
    const title = entry.runs.latest?.status === "running" ? entry.runs.latest.taskTitle : null;
    return `A task is running in this worktree${title ? ` (${title})` : ""}; stop it before deleting.`;
  }
  if (entry.server.pid !== null && pidAlive(entry.server.pid)) {
    return "An n-dx server is running from this worktree; stop it before deleting.";
  }
  return null;
}

/**
 * Remove each named worktree with `git worktree remove --force`, one at a
 * time (git serialises on the shared `.git` anyway), and answer per path.
 *
 * `--force` once: the operator confirmed a permanent delete, so uncommitted
 * and untracked files go with it. Not twice — a *locked* worktree stays put
 * and its lock reason comes back as the error. The branch is never deleted,
 * so committed work survives.
 *
 * Each worktree's state is read again just before its own delete, never once
 * for the batch: an earlier delete can take minutes, and a task or server
 * that started in a later worktree meanwhile must still refuse it. The
 * worktree is reserved before that read and until git answers, so this
 * server's execute route cannot start a run in it in between.
 */
export async function removeWorktrees(projectDir: string, paths: readonly string[]): Promise<WorktreeRemovalResult[]> {
  const results: WorktreeRemovalResult[] = [];
  for (const path of [...new Set(paths)]) {
    const release = reserveWorktreeRemoval(path);
    try {
      results.push(await removeOneWorktree(projectDir, path));
    } finally {
      release();
    }
  }
  return results;
}

async function removeOneWorktree(projectDir: string, path: string): Promise<WorktreeRemovalResult> {
  const entries = await collectWorktrees(projectDir);
  const entry = entries.find((e) => e.path === path) ?? entries.find((e) => e.path === canonical(path));
  if (!entry) {
    return { path, branch: null, removed: false, refused: true, error: "Not a worktree of this repository." };
  }
  // A start this server has accepted but whose run record is not written yet.
  const refusal = removalRefusal(entry)
    ?? (hasExecutionInFlight(entry.path) ? "A task is starting in this worktree; stop it before deleting." : null);
  if (refusal) return { path, branch: entry.branch, removed: false, refused: true, error: refusal };
  const anchor = entries.find((e) => e.isAnchor)?.path ?? projectDir;
  const result = await exec("git", ["worktree", "remove", "--force", entry.path], {
    cwd: anchor,
    timeout: GIT_REMOVE_TIMEOUT_MS,
  });
  const ok = result.launched && !result.error && result.exitCode === 0;
  return {
    path,
    branch: entry.branch,
    removed: ok,
    refused: false,
    error: ok ? null : (result.stderr.trim().split("\n")[0] || result.error?.message || `git exited with ${result.exitCode}`),
  };
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

const WORKTREES_PATH = "/api/worktrees";
const WORKTREES_REMOVE_PATH = "/api/worktrees/remove";

/** Handle POST /api/worktrees/remove — `{ paths: string[] }` → `{ results }`. */
async function handleRemove(req: IncomingMessage, res: ServerResponse, ctx: ServerContext): Promise<void> {
  const body = await readJsonObject(req, res);
  if (typeof body === "string") {
    errorResponse(res, 400, body);
    return;
  }
  const paths = body.paths;
  if (!Array.isArray(paths) || paths.length === 0 || !paths.every((p) => typeof p === "string" && p.length > 0)) {
    errorResponse(res, 400, "paths must be a non-empty array of worktree paths");
    return;
  }
  const results = await removeWorktrees(ctx.projectDir, paths as string[]);
  // The next read must not be served the list from before the removal.
  invalidateWorktreesAnswer();
  jsonResponse(res, 200, { results });
}

export interface WorktreesRouteOptions {
  /** Where a change to another worktree's runs is announced as `hench:run-changed`. */
  broadcast?: WebSocketBroadcaster;
  /** Caches to drop when any runs directory changes — see `ensureWorktreeRunWatcher`. */
  onStatusInvalidate?: () => void;
}

/**
 * Watch every non-served worktree's `.hench/runs/`, so a run file saved there
 * — a claim takeover stamped mid-run, a run starting or finishing — reaches
 * the Sessions tray as a push rather than on its next poll. The served
 * worktree is already watched by start.ts. Re-checked on every request, cached
 * answer or not, so a worktree whose runs directory appears later is picked up.
 */
function watchOtherWorktreeRuns(entries: WorktreeEntry[], options: WorktreesRouteOptions): void {
  // Nothing to announce to — and registering anyway would claim the
  // directory's one watcher slot with a silent watcher.
  if (!options.broadcast) return;
  for (const entry of entries) {
    if (entry.isServed || entry.bare) continue;
    ensureWorktreeRunWatcher(join(resolveLayout(entry.path).henchDir, "runs"), options.broadcast, options.onStatusInvalidate);
  }
}

/** Every worktree of the repository, at most {@link WORKTREES_CACHE_TTL_MS} old. */
export async function readWorktrees(projectDir: string): Promise<WorktreeEntry[]> {
  const now = Date.now();
  if (
    worktreesCache &&
    worktreesCache.projectDir === projectDir &&
    now - worktreesCache.timestamp < WORKTREES_CACHE_TTL_MS
  ) {
    return worktreesCache.entries;
  }

  const entries = await collectWorktrees(projectDir);
  worktreesCache = { projectDir, timestamp: now, entries };
  // A fresh `git worktree list` is the moment a removed worktree is known to
  // be gone: close its watcher now rather than accumulating dead handles for
  // the life of the server. Only on the fresh path — the cached answer may
  // trail a worktree another route just registered. The keep-set retains
  // every non-bare worktree, *including* the served one: `isServed` is
  // per-request (ctx is workspace-scoped), so excluding it here let a request
  // scoped to worktree B close the watcher an anchor-scoped request had
  // registered for B, and pushes to the anchor's Sessions view went dark.
  // Nothing registers a watcher for the request's own root, so keeping it in
  // the set closes nothing it shouldn't.
  pruneWorktreeRunWatchers(
    new Set(entries.filter((e) => !e.bare).map((e) => join(resolveLayout(e.path).henchDir, "runs"))),
  );
  return entries;
}

/** Handle GET /api/worktrees. Returns true if the request was handled. */
export async function handleWorktreesRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  options: WorktreesRouteOptions = {},
): Promise<boolean> {
  const url = (req.url || "/").split("?")[0];
  if (url === WORKTREES_REMOVE_PATH && req.method === "POST") {
    await handleRemove(req, res, ctx);
    return true;
  }
  if (url !== WORKTREES_PATH || (req.method || "GET") !== "GET") return false;

  const entries = await readWorktrees(ctx.projectDir);
  watchOtherWorktreeRuns(entries, options);
  jsonResponse(res, 200, entries);
  return true;
}
