/**
 * Terminate a child process and everything beneath it.
 *
 * Killing a process does not kill what it started. Signalling only the direct
 * child leaves its descendants running — still holding file handles, still
 * writing to the workspace — which for an autonomous agent means work continuing
 * underneath a caller that has already been told the command stopped.
 *
 * This is the single termination contract for the foundation tier: callers ask
 * for a tree kill and never test `process.platform` themselves. POSIX signals the
 * process group; Windows runs `taskkill /T /F`. Both fall back to killing the
 * direct child if the tree-wide attempt fails or leaves it running.
 *
 * ## Windows: libuv reaps some trees for you, but not the ones that matter
 *
 * libuv assigns every non-detached child it spawns to a global job object with
 * KILL_ON_JOB_CLOSE, so a tree of node processes collapses when the middle one
 * dies. That covers node-spawned node, and nothing else: `sh`, `cmd`, `make`,
 * python, and pnpm/npm shims all use plain CreateProcess, and their children
 * survive. Measured on Windows with a 700ms timeout — a node intermediate left a
 * dead grandchild after 4 writes; `sh` in the same position left a live one that
 * went on to write 15. Since the interesting commands are exactly the ones behind
 * a shell, the job object cannot be relied on.
 *
 * ## TWIN
 *
 * This logic is intentionally duplicated in `packages/core/child-lifecycle.js`
 * (`terminateTree`): the orchestration tier must not import from packages
 * (spawn-only rule), which rules out consuming this module from there. The same
 * constraint already forces a twin of `quoteWindowsToken` — see
 * `tests/unit/windows-quoting-parity.test.js`. Both twins derive the Windows kill
 * argv from {@link treeKillCommand}, and `tests/unit/tree-kill-parity.test.js`
 * fails if they diverge.
 *
 * @module @n-dx/llm-client/process-tree
 */

import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** Grace period before escalating a tree kill, and the bound on each wait. */
const DEFAULT_FORCE_KILL_TIMEOUT_MS = 5_000;

/** How often {@link waitForGroupExit} re-probes the group. */
const GROUP_POLL_INTERVAL_MS = 25;

/**
 * Whether `platform` supports POSIX process groups.
 *
 * Deliberately NOT exported: callers should ask for a tree kill and let this
 * module pick the strategy. An exported capability flag invites callers to branch
 * on the platform themselves, which is how scattered platform conditionals start.
 */
function supportsProcessGroups(platform: NodeJS.Platform): boolean {
  return platform !== "win32";
}

/**
 * Spawn options a child needs in order to be tree-killable later.
 *
 * POSIX: `detached: true` makes the child a process-group leader, which is what
 * lets `process.kill(-pgid)` reach grandchildren. Windows: nothing — `detached`
 * there means "new console", not "new process group", and taskkill walks the tree
 * by PID regardless. Worse, a detached child on Windows would escape libuv's job
 * object, so passing `detached` there would remove protection rather than add it.
 */
export function treeKillSpawnOptions(
  platform: NodeJS.Platform = process.platform,
): { detached?: boolean } {
  return supportsProcessGroups(platform) ? { detached: true } : {};
}

/**
 * The Windows tree-kill command, as argv.
 *
 * `/T` terminates the whole tree rooted at the PID — the closest analogue to
 * signalling a process group. `/F` is not optional: `taskkill /T` without it
 * posts WM_CLOSE, which only a process pumping a window-message loop acts on, and
 * node children do not. Windows has no graceful phase to skip here either, since
 * `process.kill(pid, "SIGTERM")` is already `TerminateProcess`.
 *
 * Factored out so the orchestration-tier twin can be compared against it — see
 * the TWIN note in the module docblock.
 */
export function treeKillCommand(pid: number): { command: string; args: string[] } {
  return { command: "taskkill", args: ["/PID", String(pid), "/T", "/F"] };
}

const DEFAULT_TASKKILL_SYNC_TIMEOUT_MS = 10_000;

/** Injectable seams for {@link terminateTreeByPidSync}. Defaults are the real thing. */
export interface TerminateByPidOptions {
  platform?: NodeJS.Platform;
  /** Injectable for the Windows path, so both branches are testable on any host. */
  execFileSyncImpl?: typeof execFileSync;
  /** Injectable signaller for the POSIX path and for the single-process fallback. */
  killImpl?: (pid: number, signal: NodeJS.Signals) => void;
  /** Bound on the Windows taskkill, so a wedged one cannot block the caller. */
  timeoutMs?: number;
}

/**
 * Terminate a process and its descendants, given only a PID — synchronously.
 *
 * {@link terminateProcessTree} is the richer, asynchronous form, but it needs
 * the live `ChildProcess` to watch for exit. A caller that recorded a PID and
 * then lost the handle — a detached child whose pid went to a manifest, read
 * back by a later process — has only this. The hazard it exists for is
 * Windows: `process.kill(pid)` is `TerminateProcess` on that one process, so a
 * vendor CLI beneath the recorded process keeps running, and keeps whatever
 * console window it opened.
 *
 * Order: the platform's tree primitive first (`taskkill /T /F`, or a POSIX
 * group signal for a child spawned with {@link treeKillSpawnOptions}), then a
 * plain kill of the process itself. Never throws — every target here is
 * something the caller already believes is finished or unwanted.
 */
export function terminateTreeByPidSync(pid: number, opts: TerminateByPidOptions = {}): void {
  const {
    platform = process.platform,
    execFileSyncImpl = execFileSync,
    killImpl = (p, signal) => process.kill(p, signal),
    timeoutMs = DEFAULT_TASKKILL_SYNC_TIMEOUT_MS,
  } = opts;

  if (supportsProcessGroups(platform)) {
    try {
      // Negative pid: the group the detached child leads.
      killImpl(-pid, "SIGTERM");
      return;
    } catch {
      // Not a group leader, or already gone — fall through.
    }
  } else if (runTaskkillSync(pid, execFileSyncImpl, timeoutMs) === "exited-zero") {
    return;
  }

  try {
    killImpl(pid, "SIGTERM");
  } catch {
    // Already gone.
  }
}

/**
 * `taskkill /T /F` on `pid`, synchronously. `exited-zero`: it ran and succeeded.
 * `ran`: it ran and exited non-zero — usually "process not found", a normal
 * race during termination, so the tree walk still happened. Otherwise the
 * {@link FailedProcessLookup} saying why it did not run.
 */
function runTaskkillSync(
  pid: number,
  execFileSyncImpl: typeof execFileSync,
  timeoutMs: number,
): "exited-zero" | "ran" | FailedProcessLookup {
  const { command, args } = treeKillCommand(pid);
  try {
    execFileSyncImpl(command, args, { stdio: "ignore", windowsHide: true, timeout: timeoutMs });
    return "exited-zero";
  } catch (error) {
    // execFileSync throws for a non-zero exit too; that error carries a numeric status.
    if (typeof (error as { status?: unknown } | null)?.status === "number") return "ran";
    const reason = failureReason(error);
    return { command: taskkillLabel(command, args), reason: reason === "ETIMEDOUT" ? "timeout" : reason };
  }
}

function taskkillLabel(command: string, args: string[]): string {
  return [command, ...args].join(" ");
}

/** Injectable seams. Defaults are the real thing; tests replace them. */
export interface TerminateTreeOptions {
  /** Grace period before escalating, and the bound on each wait phase. */
  forceKillTimeoutMs?: number;
  /** Linux only: root of the proc filesystem, read before any `ps`. Defaults to `/proc`. */
  procDir?: string;
  /**
   * POSIX graceful path: timeout for each lookup that finds descendants.
   * Defaults to `forceKillTimeoutMs`. A short grace on a loaded host would
   * otherwise make the read come back empty and leave descendants running, so
   * callers with a short grace pass a longer scan budget. Not used by `freeze`.
   */
  scanTimeoutMs?: number;
  /**
   * Overridable so both strategies are exercised on any host. CI runs on a
   * single platform at a time, so without this seam one branch ships untested.
   */
  platform?: NodeJS.Platform;
  /** Injectable spawn for the Windows path. */
  spawnImpl?: typeof spawn;
  /** Injectable group signaller for the POSIX path. */
  killGroup?: (pid: number, signal: NodeJS.Signals | 0) => void;
  /**
   * POSIX only: freeze the tree with SIGSTOP, prove it is frozen, then SIGKILL —
   * instead of signalling SIGTERM and sweeping. Defaults to false.
   *
   * Use it for timeouts and runaways, where the goal is that the command has
   * definitively stopped. Do NOT use it for graceful shutdown: a frozen process
   * cannot act on SIGTERM (the signal queues until SIGCONT), so freezing forfeits
   * the flush a clean shutdown wants. The two policies are mutually exclusive by
   * construction, not by preference — see {@link freezeAndKillPosixTree}.
   *
   * No effect on Windows, which has no pure-JS pause.
   */
  freeze?: boolean;
  /**
   * POSIX only: the child was spawned with {@link treeKillSpawnOptions}, so its
   * pid is its process group's id. Then a child that has already exited is not
   * taken as proof the tree is gone: a shell can exit while a background worker
   * it started stays in its group (and holds its stdout, so the caller has seen
   * `exit` but not `close`). The group is probed, and stopped if it has members
   * — see {@link stopExitedLeaderGroup}. Defaults to false: without it an exited
   * child's pid may belong to nothing, or to an unrelated process by now.
   */
  spawnedAsGroupLeader?: boolean;
  /**
   * The caller has not yet seen the child's `close`: something still holds its
   * output open, so a child that has already exited is not taken as proof the
   * tree is gone. On Windows, which has no group to probe, the result reports
   * `exitedWithOutputOpen` instead of not-needed. On POSIX it counts only with
   * `spawnedAsGroupLeader`: when the exited leader's group is empty, whatever
   * holds the output left the group, and the result reports
   * `outputHeldOutsideGroup` instead of not-needed. Either way nothing is found
   * or stopped. Defaults to false.
   */
  outputStillOpen?: boolean;
}

function isChildRunning(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Await `promise`, giving up after `timeoutMs`, always clearing the timer.
 *
 * `Promise.race([p, delay(ms)])` looks equivalent but leaks: when `p` wins, the
 * losing timer stays armed, and an armed timer holds the event loop open. A CLI
 * that finished its work immediately after a kill therefore sat idle for the
 * whole grace period before exiting — 5s by default.
 *
 * Only the RACED waits need this. The polling `delay()` calls below are awaited
 * directly, so their timer always fires and never outlives its await.
 */
function raceWithTimeout(promise: Promise<unknown>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.then(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

function waitForChildExit(child: ChildProcess): Promise<void> {
  if (!isChildRunning(child)) return Promise.resolve();

  return new Promise((resolve) => {
    const done = (): void => {
      child.removeListener("close", done);
      child.removeListener("exit", done);
      resolve();
    };
    child.once("close", done);
    child.once("exit", done);
  });
}

/** SIGTERM the direct child, escalating to SIGKILL if it outlives the grace period. */
async function terminateChildProcess(
  child: ChildProcess,
  forceKillTimeoutMs: number,
): Promise<void> {
  if (!isChildRunning(child)) return;

  try {
    child.kill("SIGTERM");
  } catch {
    return; // already gone
  }

  await raceWithTimeout(waitForChildExit(child), forceKillTimeoutMs);
  if (!isChildRunning(child)) return;

  try {
    child.kill("SIGKILL");
  } catch {
    return;
  }

  await raceWithTimeout(waitForChildExit(child), forceKillTimeoutMs);
}

/**
 * Whether a process group still has any member.
 *
 * Signal 0 runs the kernel's existence/permission check without delivering
 * anything, so this is a probe rather than a kill.
 *
 * PID-REUSE SAFETY: a pgid stays allocated while the group has members, and a
 * pgid is its leader's PID, so that PID cannot be recycled underneath us while
 * anyone is still in the group. Probing immediately before signalling therefore
 * cannot target an unrelated process. If the group drains in between, the
 * follow-up signal fails with ESRCH and is swallowed.
 */
function groupHasMembers(
  pgid: number,
  killGroup: NonNullable<TerminateTreeOptions["killGroup"]>,
): boolean {
  try {
    killGroup(pgid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Wait (bounded) for every member of a process group to exit.
 *
 * Polls rather than awaiting the child's "exit" event: the direct child is only
 * one member, and a tree kill has to care about all of them.
 */
async function waitForGroupExit(
  pgid: number,
  killGroup: NonNullable<TerminateTreeOptions["killGroup"]>,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (!groupHasMembers(pgid, killGroup)) return;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return;
    await delay(Math.min(GROUP_POLL_INTERVAL_MS, remaining));
  }
}

/** A lookup command that did not produce a usable process table, and why. */
export interface FailedProcessLookup {
  /** The command as run, e.g. `ps -A -o pid=,ppid=,state=`. */
  command: string;
  /** Spawn error code (EPERM, EACCES, ENOENT…), `exit <code>`, `signal <name>`, `timeout`, or `missing own pid`. */
  reason: string;
}

/**
 * What a tree kill could see of the process table. Resolved by
 * {@link terminateProcessTree} and {@link terminateOwnTree}; callers that ignore
 * it lose nothing they had before.
 *
 * `complete` is the only field that speaks for the whole kill, and it is never
 * true when the table was unread or came from a source without process state:
 * then descendants that left the process group may have been missed.
 */
export interface TreeKillResult {
  /**
   * `read`: every lookup the kill needed produced a table. `unread`: at least
   * one did not, so descendants found only through the table may survive.
   * `not-needed`: this path never consults the table (Windows taskkill, a
   * child already gone or without a pid, or a group whose leader had exited —
   * see `leaderExited`).
   */
  table: "read" | "unread" | "not-needed";
  /** The command that produced the last table read, or null when none was. */
  tableSource: string | null;
  /** Whether every table read carried process state (needed to prove a freeze). */
  stateKnown: boolean;
  /** Each lookup that failed, in order, de-duplicated. */
  failedLookups: FailedProcessLookup[];
  /**
   * True only when the table was not needed, or was read with state — and, on
   * Windows, only when taskkill ran and did not exit non-zero with the child still running; under freeze, only when the freeze was
   * confirmed (see `freezeUnconfirmed`).
   */
  complete: boolean;
  /**
   * Windows: `taskkill /T` did not run, or ran and exited non-zero while the
   * child kept running (`failedLookups` names the command and why: an error
   * code, `timeout`, or `exit <code>`). The fallback targets only the direct
   * child and may itself fail, so the process tree may still be running. A non-zero exit after the
   * child had exited is taskkill's "process not found" race and is not set. `table` stays `not-needed`: Windows reads no table.
   * `complete` is false whenever this is set.
   */
  treeWalkFailed?: true;
  /**
   * The command had already exited, but its process group still had members,
   * which were signalled. Its descendants that had left the group could not be
   * found: their parent links led to the exited leader and are gone, so no
   * table would show them. `complete` is false whenever this is set.
   */
  leaderExited?: true;
  /**
   * Windows: the command had already exited, but its output was still held
   * open (`outputStillOpen`), so processes it started may still be running.
   * Windows has no group to probe and the exited pid has no tree left for
   * taskkill, so none were found or signalled. `complete` is false whenever
   * this is set.
   */
  exitedWithOutputOpen?: true;
  /**
   * POSIX: the command, a group leader, had already exited and its process
   * group was empty, but its output was still held open (`outputStillOpen`): a
   * process it started had left the group (`detached`, setsid) and may still be
   * running. Its parent link led to the exited leader, so no table shows it;
   * nothing was found or signalled. `complete` is false whenever this is set.
   */
  outputHeldOutsideGroup?: true;
  /**
   * POSIX freeze: the deadline passed before one table read showed no new
   * descendant and every known one stopped or gone. Every process found was
   * still killed, but one may have forked after the last read, so its child may
   * still be running. `complete` is false whenever this is set.
   */
  freezeUnconfirmed?: true;
}

/** Why a lookup failed, or what it produced when it did not. */
type LookupOutcome<T> = { ok: true; value: T } | { ok: false; reason: string };

/**
 * Run a command and return its stdout, bounded.
 *
 * Failure is reported apart from empty output: a refused exec (EPERM/EACCES,
 * which is how a sandbox denies setuid `ps` on macOS), any other spawn error, an
 * exit `acceptExit` rejects (by default any non-zero one), a signal, or the
 * deadline. Treating any of those as "" is what once let a refused `ps` read as
 * "no children". A rejected exit's reason carries stderr's first line, which is
 * what tells pgrep's refusal apart from its "no match".
 */
function captureStdout(
  spawnImpl: typeof spawn,
  command: string,
  args: string[],
  timeoutMs: number,
  acceptExit: (code: number, stderr: string) => boolean = (code) => code === 0,
): Promise<LookupOutcome<string>> {
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    let settled = false;
    // Held so the deadline can be cleared once the command reports back. Left
    // armed, it would hold the event loop for the remainder of timeoutMs after
    // this promise already resolved — `ps` returns in milliseconds while
    // timeoutMs is the full kill grace period.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (outcome: LookupOutcome<string>): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };

    let proc: ChildProcess;
    try {
      proc = spawnImpl(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      finish({ ok: false, reason: failureReason(error) });
      return;
    }
    proc.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString();
    });
    proc.stderr?.on("data", (chunk: Buffer) => {
      err += chunk.toString();
    });
    proc.once("close", (code: number | null, signal: NodeJS.Signals | null) => {
      if (signal) finish({ ok: false, reason: `signal ${signal}` });
      else if (code !== null && !acceptExit(code, err)) {
        const detail = err.trim().split("\n")[0];
        finish({ ok: false, reason: detail ? `exit ${code}: ${detail}` : `exit ${code}` });
      } else finish({ ok: true, value: out });
    });
    proc.once("error", (error: Error) => finish({ ok: false, reason: failureReason(error) }));
    timer = setTimeout(() => {
      finish({ ok: false, reason: "timeout" });
      // A lookup past its deadline is abandoned, not left running.
      proc.kill?.("SIGKILL");
    }, timeoutMs);
  });
}

function failureReason(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && code.length > 0) return code;
  return error instanceof Error ? error.message : String(error);
}

/** One snapshot of the process table: who parents whom, and who is stopped. */
interface ProcessTable {
  childrenOf: Map<number, number[]>;
  stateOf: Map<number, string>;
}

/** One attempt to read the table. `table` is empty unless `read`. */
interface ProcessTableRead {
  read: boolean;
  table: ProcessTable;
  /** The command that produced the table, when `read`. */
  source: string | null;
  /** Whether every row carried a process state. */
  hasState: boolean;
  failures: FailedProcessLookup[];
}

/** One process, as a lookup reports it. Only `ps` and /proc know its state. */
export interface ProcessRow {
  pid: number;
  ppid: number;
  state?: string;
}

/** What a table read needs: how to spawn, how long each lookup may take, where to look. */
interface LookupContext {
  spawnImpl: typeof spawn;
  timeoutMs: number;
  platform: NodeJS.Platform;
  /** Root of the Linux proc filesystem. Injectable so the reader runs on any host. */
  procDir: string;
}

/** One way of listing processes. `rootPid` is the pid whose descendants are wanted. */
interface ProcessLookup {
  command: string;
  list(ctx: LookupContext, rootPid: number): Promise<LookupOutcome<ProcessRow[]>>;
}

const DEFAULT_PROC_DIR = "/proc";
const PS_ARGS = ["-A", "-o", "pid=,ppid=,state="];
/** Absolute: a sandbox's PATH may not reach it. See {@link LSOF_LOOKUP}. */
const LSOF_PATH = "/usr/sbin/lsof";
const LSOF_ARGS = ["-b", "-w", "-a", "-d", "cwd", "-F", "pRg"];

/** Parse `ps -A -o pid=,ppid=,state=` output. A row without a state keeps none. */
export function parsePsListing(text: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of text.split("\n")) {
    const [pidText, ppidText, stateText] = line.trim().split(/\s+/);
    const pid = Number.parseInt(pidText ?? "", 10);
    const ppid = Number.parseInt(ppidText ?? "", 10);
    if (!Number.isInteger(pid) || !Number.isInteger(ppid)) continue;
    rows.push(stateText ? { pid, ppid, state: stateText } : { pid, ppid });
  }
  return rows;
}

/**
 * Parse lsof's `-F pRg` field output: one `p<pid>` line opens each process, and
 * `R<ppid>` names its parent. Other fields (`g`, and the `f` descriptor lsof
 * always adds) carry nothing a parent walk needs. A process without `R` is
 * skipped rather than given a guessed parent.
 */
export function parseLsofFields(text: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  let pid: number | null = null;
  let ppid: number | null = null;
  const flush = (): void => {
    if (pid !== null && ppid !== null) rows.push({ pid, ppid });
  };
  for (const line of text.split("\n")) {
    const value = Number.parseInt(line.slice(1), 10);
    if (line.startsWith("p")) {
      flush();
      pid = Number.isInteger(value) ? value : null;
      ppid = null;
    } else if (line.startsWith("R")) {
      ppid = Number.isInteger(value) ? value : null;
    }
  }
  flush();
  return rows;
}

/**
 * Parse one `/proc/<pid>/stat` line: `pid (comm) state ppid pgrp …`.
 *
 * `comm` is the executable name and may hold spaces and parentheses of its own,
 * so the fields after it start at the LAST `)`, never the first.
 */
export function parseProcStat(text: string): ProcessRow | null {
  const close = text.lastIndexOf(")");
  if (close < 0) return null;
  const pid = Number.parseInt(text, 10);
  const [state, ppidText] = text.slice(close + 1).trim().split(/\s+/);
  const ppid = Number.parseInt(ppidText ?? "", 10);
  if (!Number.isInteger(pid) || !Number.isInteger(ppid) || !state) return null;
  return { pid, ppid, state };
}

/** Run `task`, or report `timeout` once `timeoutMs` passes. Clears its timer either way. */
async function withDeadline<T>(task: Promise<LookupOutcome<T>>, timeoutMs: number): Promise<LookupOutcome<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<LookupOutcome<T>>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, reason: "timeout" }), timeoutMs);
  });
  return Promise.race([task, expired]).finally(() => clearTimeout(timer));
}

/**
 * Linux: read `/proc/<pid>/stat` for every pid. No exec, so nothing setuid and
 * nothing a sandbox's exec rules can refuse; and lsof is often not installed.
 * A process that exits between the directory listing and the read is skipped:
 * it is gone, which is the one thing a tree kill wants of it.
 */
const PROC_LOOKUP: ProcessLookup = {
  command: "/proc/<pid>/stat",
  list: ({ procDir, timeoutMs }) =>
    withDeadline(
      (async (): Promise<LookupOutcome<ProcessRow[]>> => {
        let entries: string[];
        try {
          entries = await readdir(procDir);
        } catch (error) {
          return { ok: false, reason: failureReason(error) };
        }
        const rows: ProcessRow[] = [];
        for (const entry of entries) {
          if (!/^\d+$/.test(entry)) continue;
          let text: string;
          try {
            text = await readFile(join(procDir, entry, "stat"), "utf8");
          } catch (error) {
            const code = (error as { code?: unknown }).code;
            if (code === "ENOENT" || code === "ESRCH") continue;
            return { ok: false, reason: failureReason(error) };
          }
          const row = parseProcStat(text);
          if (row) rows.push(row);
        }
        return { ok: true, value: rows };
      })(),
      timeoutMs,
    ),
};

/**
 * `ps -A -o pid=,ppid=,state=`: `=` suppresses headers, and it behaves the same
 * on Linux and macOS. State comes from the SAME call as parentage deliberately —
 * the freeze path needs both every pass, and asking twice would double the
 * spawns for no new information. On macOS it is setuid, which a sandbox may
 * refuse to exec.
 */
const PS_LOOKUP: ProcessLookup = {
  command: ["ps", ...PS_ARGS].join(" "),
  list: async ({ spawnImpl, timeoutMs }) => {
    const outcome = await captureStdout(spawnImpl, "ps", PS_ARGS, timeoutMs);
    return outcome.ok ? { ok: true, value: parsePsListing(outcome.value) } : outcome;
  },
};

/**
 * macOS, when `ps` is refused: lsof is not setuid there, and under hench's
 * Seatbelt profile it lists sandboxed children and children with a group of
 * their own, each with the right ppid. `-d cwd` with `-a` asks for one
 * descriptor per process instead of every open file; `-b` keeps it from
 * blocking on a stale mount; `-w` drops warnings. No process state.
 */
const LSOF_LOOKUP: ProcessLookup = {
  command: [LSOF_PATH, ...LSOF_ARGS].join(" "),
  list: async ({ spawnImpl, timeoutMs }) => {
    const outcome = await captureStdout(spawnImpl, LSOF_PATH, LSOF_ARGS, timeoutMs);
    return outcome.ok ? { ok: true, value: parseLsofFields(outcome.value) } : outcome;
  },
};

/**
 * Whether a pgrep exit means "ran, matched nothing" rather than "refused".
 * pgrep exits 1 for no match; macOS refuses with 3, or with a "sysmond" error
 * when the sandbox denies the mach lookup it lists processes through.
 */
export function pgrepExitIsListing(code: number, stderr: string): boolean {
  return (code === 0 || code === 1) && !stderr.includes("sysmond");
}

/**
 * macOS, last: `pgrep -P <parent>`, walked one parent at a time from the root.
 * pgrep lists no state, and walks only one subtree, so it first lists this
 * process's siblings: our own pid must be among them, or the answer is not a
 * process listing. The walk shares one deadline, so a deep tree cannot spend
 * a lookup's timeout per level.
 */
const PGREP_LOOKUP: ProcessLookup = {
  command: "pgrep -P <pid>",
  list: async ({ spawnImpl, timeoutMs }, rootPid) => {
    const deadline = Date.now() + timeoutMs;
    const rows: ProcessRow[] = [];
    const parents = [process.ppid, rootPid];
    const walked = new Set<number>();
    while (parents.length > 0) {
      const parent = parents.shift()!;
      if (walked.has(parent)) continue;
      walked.add(parent);
      const remaining = deadline - Date.now();
      if (remaining <= 0) return { ok: false, reason: "timeout" };
      const outcome = await captureStdout(spawnImpl, "pgrep", ["-P", String(parent)], remaining, pgrepExitIsListing);
      if (!outcome.ok) return outcome;
      for (const line of outcome.value.split("\n")) {
        const pid = Number.parseInt(line.trim(), 10);
        if (!Number.isInteger(pid)) continue;
        rows.push({ pid, ppid: parent });
        // Our siblings only prove the listing; the walk stays in the root's subtree.
        if (parent !== process.ppid) parents.push(pid);
      }
    }
    return { ok: true, value: rows };
  },
};

/** The lookups to try, in order. Windows reads no table. */
function lookupsFor(platform: NodeJS.Platform): ProcessLookup[] {
  if (platform === "linux") return [PROC_LOOKUP, PS_LOOKUP];
  if (platform === "darwin") return [PS_LOOKUP, LSOF_LOOKUP, PGREP_LOOKUP];
  return [PS_LOOKUP];
}

/**
 * Read the process table once, trying each of the platform's lookups until one
 * produces a table.
 *
 * Linux reads /proc before spawning anything; macOS tries `ps`, then lsof, then
 * pgrep; any other POSIX platform has `ps` only. A lookup that fails — refused,
 * a non-zero exit, a deadline, or a listing that holds neither this process nor
 * `rootPid` (a filtered, truncated or otherwise wrong answer, empty included) —
 * is recorded and the next is tried. A table read by a fallback is still read;
 * the earlier failures stay listed.
 */
async function readProcessTable(ctx: LookupContext, rootPid: number): Promise<ProcessTableRead> {
  const anchors = [process.pid, rootPid];
  const failures: FailedProcessLookup[] = [];
  for (const lookup of lookupsFor(ctx.platform)) {
    const outcome = await lookup.list(ctx, rootPid);
    if (!outcome.ok) {
      failures.push({ command: lookup.command, reason: outcome.reason });
      continue;
    }
    const rows = outcome.value;
    if (!rows.some((row) => anchors.includes(row.pid))) {
      failures.push({ command: lookup.command, reason: "missing own pid" });
      continue;
    }
    const table: ProcessTable = { childrenOf: new Map(), stateOf: new Map() };
    for (const { pid, ppid, state } of rows) {
      if (state) table.stateOf.set(pid, state);
      const siblings = table.childrenOf.get(ppid);
      if (siblings) siblings.push(pid);
      else table.childrenOf.set(ppid, [pid]);
    }
    const hasState = rows.every((row) => row.state !== undefined);
    return { read: true, table, source: lookup.command, hasState, failures };
  }
  return { read: false, table: { childrenOf: new Map(), stateOf: new Map() }, source: null, hasState: false, failures };
}

/**
 * Collects what every table read during one kill saw, so the kill can report
 * it. One unread pass makes the whole kill `unread`: whatever that pass was
 * meant to find is unknown.
 */
class TableReport {
  private reads = 0;
  private unread = false;
  private stateKnown = true;
  private source: string | null = null;
  private readonly failed: FailedProcessLookup[] = [];

  record(read: ProcessTableRead): ProcessTable {
    this.reads += 1;
    if (read.read) {
      this.source = read.source;
      if (!read.hasState) this.stateKnown = false;
    } else {
      this.unread = true;
      this.stateKnown = false;
    }
    for (const failure of read.failures) {
      if (!this.failed.some((f) => f.command === failure.command && f.reason === failure.reason)) {
        this.failed.push(failure);
      }
    }
    return read.table;
  }

  result(): TreeKillResult {
    if (this.reads === 0) return notNeeded();
    const table = this.unread ? "unread" : "read";
    return {
      table,
      tableSource: this.source,
      stateKnown: this.stateKnown,
      failedLookups: [...this.failed],
      complete: table === "read" && this.stateKnown,
    };
  }
}

function notNeeded(): TreeKillResult {
  return { table: "not-needed", tableSource: null, stateKnown: false, failedLookups: [], complete: true };
}

/**
 * The warning a caller prints for a tree kill that could not confirm every
 * descendant stopped, or null when there is nothing to warn about (the kill was
 * `complete`, or there is no result). Names each lookup command that could not
 * be run, so the operator can see what the environment refused.
 */
export function describeIncompleteTreeKill(result: TreeKillResult | undefined): string | null {
  if (!result || result.complete) return null;
  if (result.treeWalkFailed) {
    // A taskkill that ran and exited non-zero failed; one with any other reason never ran.
    const failures = result.failedLookups.map((f) =>
      /^(exit |no exit code$)/.test(f.reason) ? `\`${f.command}\` failed (${f.reason})` : `could not run \`${f.command}\` (${f.reason})`);
    const what = failures.length > 0 ? failures.join("; ") : "could not walk the process tree";
    return `The process tree kill ${what}; the fallback targets only the direct child, ` +
      "and the process tree may still be running.";
  }
  if (result.leaderExited) {
    return "The command had already exited while processes it started were still running; " +
      "they were signalled, but any that left its process group could not be found.";
  }
  if (result.exitedWithOutputOpen) {
    return "The command had already exited while processes it started still held its output; " +
      "they could not be found or stopped on Windows, and may still be running.";
  }
  if (result.outputHeldOutsideGroup) {
    return "The command had already exited while a process it started outside its process group " +
      "still held its output; it could not be found or stopped, and may still be running.";
  }
  if (result.freezeUnconfirmed && result.table === "read" && result.stateKnown) {
    return "The process tree kill could not confirm every process the command started had stopped " +
      "before its time ran out; those it found were killed, but any started since may still be running.";
  }
  const failures = result.failedLookups.map((f) => `could not run \`${f.command}\` (${f.reason})`);
  const because = failures.length > 0 ? `: ${failures.join("; ")}` : "";
  const what = result.table === "read" && result.tableSource
    ? `read the process table only from \`${result.tableSource}\`, which carries no process state`
    : "could not read the process table";
  return `The process tree kill ${what}${because}. Child processes may still be running.`;
}

/**
 * Whether a process is incapable of forking: stopped ('T') or already dead but
 * unreaped ('Z').
 *
 * A zombie counts. It cannot execute, so it satisfies what the freeze is for, and
 * insisting on 'T' would spin until its parent reaps it. macOS decorates state
 * with flags ("T+"), hence the prefix test rather than equality.
 */
function isFrozenState(state: string | undefined): boolean {
  return state === undefined || state.startsWith("T") || state.startsWith("Z");
}

/** Breadth-first descendants of `rootPid` from an already-read table. */
function descendantsFrom(table: ProcessTable, rootPid: number): number[] {
  const found: number[] = [];
  const queue = [rootPid];
  const seen = new Set<number>([rootPid]);
  while (queue.length > 0) {
    const next = queue.shift()!;
    for (const kid of table.childrenOf.get(next) ?? []) {
      if (seen.has(kid)) continue;
      seen.add(kid);
      found.push(kid);
      queue.push(kid);
    }
  }
  return found;
}

/**
 * Every descendant pid of `rootPid`, deepest last.
 *
 * Used because a process group is not always available — see
 * {@link terminatePosixTree}.
 */
async function posixDescendants(rootPid: number, ctx: LookupContext, report: TableReport): Promise<number[]> {
  const table = report.record(await readProcessTable(ctx, rootPid));
  return descendantsFrom(table, rootPid);
}

/** Whether a single pid is still alive. Signal 0 is a probe, not a kill. */
function pidIsAlive(
  pid: number,
  signalPid: NonNullable<TerminateTreeOptions["killGroup"]>,
): boolean {
  try {
    signalPid(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Send a signal, reporting whether it was accepted rather than throwing. */
function trySignal(
  signalPid: NonNullable<TerminateTreeOptions["killGroup"]>,
  pid: number,
  signal: NodeJS.Signals,
): boolean {
  try {
    signalPid(pid, signal);
    return true;
  } catch {
    return false;
  }
}

/**
 * POSIX: freeze the tree, prove it is frozen, then kill it.
 *
 * WHY FREEZE FIRST. The alternative — enumerate, then signal — is inference. Its
 * hole is reparenting: a descendant whose parent dies is adopted by init, and the
 * pid->ppid link the enumeration depends on dissolves at exactly the moment the
 * killing starts. Freezing first closes that hole rather than working around it,
 * because reparenting only happens when a parent EXITS and nothing exits until
 * the enumeration is finished.
 *
 * WHY IT TERMINATES. SIGSTOP cannot be caught, blocked, or ignored, and a stopped
 * process cannot execute, so it cannot fork. But SIGSTOP is not instant: a member
 * outside the root's group, stopped on its own, can still fork before it stops,
 * and its child appears only in a later snapshot. So every snapshot both
 * discovers (stopping anything new) and verifies, and the loop ends at a FIXPOINT:
 * one snapshot that finds no new descendant and shows every known member stopped
 * or gone. Then nothing in the tree can fork, so nothing new can appear. Not a
 * fixed number of rounds — "two passes is usually enough" is not a guarantee.
 * The deadline bounds it: past it the kill proceeds best-effort and the result
 * says the freeze was not confirmed (`freezeUnconfirmed`).
 *
 * WHY SIGKILL AND NEVER SIGTERM. A stopped process does not act on SIGTERM: the
 * signal simply queues until something sends SIGCONT. SIGKILL is delivered to
 * stopped processes without resuming them. Restoring a graceful phase would mean
 * SIGCONT per process, which reopens the fork window and forfeits the guarantee —
 * so freezing and graceful termination are mutually exclusive, and this path is
 * only for timeouts and runaways. The graceful policy lives in the non-freeze
 * branch of {@link terminateProcessTree} and is unchanged.
 *
 * REMAINING LIMIT: a deliberate double-fork daemon escapes parentage by design.
 * No enumeration finds it. That is a policy question — whether agent-run commands
 * may daemonize at all — not a detection one.
 */
async function freezeAndKillPosixTree(
  child: ChildProcess,
  rootPid: number,
  forceKillTimeoutMs: number,
  killGroup: NonNullable<TerminateTreeOptions["killGroup"]>,
  lookup: Omit<LookupContext, "timeoutMs">,
): Promise<TreeKillResult> {
  // A real process group (exec detaches the root) freezes in one atomic signal,
  // but it is not the whole tree: a descendant that started a group of its own
  // is outside it, so the table is still read. Without a group (the execFile
  // case, and anything spawned without `detached`) freeze the root alone.
  const pgid = -rootPid;
  const groupFrozen = trySignal(killGroup, pgid, "SIGSTOP");
  if (!groupFrozen) trySignal(killGroup, rootPid, "SIGSTOP");
  const frozen = new Set<number>([rootPid]);

  // Then close over the descendants. The root and every group member are
  // stopped, not dead, so their ppid links hold in every read below. The table
  // carries no group ids, so a member already stopped with the group takes a
  // second, harmless SIGSTOP. A table without state (lsof, pgrep) reads every
  // member as frozen: unproven, and the report says so.
  const report = new TableReport();
  const readTable = async (): Promise<ProcessTable> =>
    report.record(await readProcessTable({ ...lookup, timeoutMs: forceKillTimeoutMs }, rootPid));

  // Discovery and verification are one loop: every snapshot is searched for new
  // descendants, and the freeze is confirmed only by a snapshot that finds none
  // AND shows every known member stopped or gone. A member stopped on its own
  // may still be running in an earlier snapshot, and can fork before it stops;
  // its child appears only in a later one. If the deadline passes first, kill
  // anyway — a bounded best-effort kill beats hanging — and report it unconfirmed.
  const deadline = Date.now() + forceKillTimeoutMs;
  let confirmed = false;
  for (;;) {
    const table = await readTable();
    const fresh = descendantsFrom(table, rootPid).filter((pid) => !frozen.has(pid));
    for (const pid of fresh) {
      trySignal(killGroup, pid, "SIGSTOP");
      frozen.add(pid);
    }
    if (fresh.length === 0 && [...frozen].every((pid) => isFrozenState(table.stateOf.get(pid)))) {
      confirmed = true;
      break;
    }
    if (Date.now() >= deadline) break;
    // New arrivals are re-read at once; otherwise wait for a member to stop.
    if (fresh.length === 0) await delay(Math.min(GROUP_POLL_INTERVAL_MS, Math.max(0, deadline - Date.now())));
  }

  // Leaves before parents: `frozen` was filled root-first in breadth-first order,
  // so reversing takes children before the parents that spawned them. With a
  // group, its leader goes last, with the group signal.
  for (const pid of [...frozen].reverse()) {
    if (groupFrozen && pid === rootPid) continue;
    if (pidIsAlive(pid, killGroup)) trySignal(killGroup, pid, "SIGKILL");
  }
  if (groupFrozen) {
    trySignal(killGroup, pgid, "SIGKILL");
    await waitForGroupExit(pgid, killGroup, forceKillTimeoutMs);
  }

  await raceWithTimeout(waitForChildExit(child), forceKillTimeoutMs);
  const result = report.result();
  return confirmed ? result : { ...result, complete: false, freezeUnconfirmed: true };
}

/**
 * POSIX: signal the whole process group, then sweep any descendant the group kill
 * could not reach.
 *
 * THE GROUP IS OFTEN NOT THERE. A group kill only works when the child was
 * spawned with {@link treeKillSpawnOptions}, and `child_process.execFile` cannot
 * do that: it builds its own options object for `spawn` and silently drops
 * anything outside its curated set, `detached` included. (Verified: passing
 * `stdio: "ignore"` to execFile is likewise ignored and the streams are still
 * piped.) So for every caller that buffers output through execFile, `kill(-pid)`
 * fails with ESRCH and the descendants survive — which is exactly what shipped
 * and what ubuntu CI caught: a timed-out command kept writing 13 more files.
 *
 * The sweep therefore does not depend on how the child was spawned. The group
 * kill is kept as the fast path because it is atomic and cheap when available.
 */
async function terminatePosixTree(
  child: ChildProcess,
  forceKillTimeoutMs: number,
  killGroup: NonNullable<TerminateTreeOptions["killGroup"]>,
  lookup: Omit<LookupContext, "timeoutMs">,
  freeze: boolean,
  scanTimeoutMs: number,
): Promise<TreeKillResult> {
  if (!isChildRunning(child)) return notNeeded();
  if (!child.pid) {
    await terminateChildProcess(child, forceKillTimeoutMs);
    return notNeeded();
  }

  const rootPid = child.pid;

  // Timeouts and runaways take the freeze path: stop everything, prove it stopped,
  // then SIGKILL. Graceful callers fall through to the SIGTERM sweep below, which
  // gives descendants a chance to exit cleanly. The two are mutually exclusive —
  // SIGTERM does nothing to a stopped process.
  if (freeze) {
    return freezeAndKillPosixTree(child, rootPid, forceKillTimeoutMs, killGroup, lookup);
  }

  const pgid = -rootPid;

  // Collect descendants BEFORE signalling: once the direct child dies its
  // children are reparented to init and the pid->ppid links to it are gone.
  // An unread table yields none, and the report says so; the group and the
  // direct child are still signalled below exactly as with a readable one.
  const report = new TableReport();
  const descendants = await posixDescendants(rootPid, { ...lookup, timeoutMs: scanTimeoutMs }, report);

  let groupSignalled = false;
  try {
    killGroup(pgid, "SIGTERM");
    groupSignalled = true;
  } catch {
    // No group of its own (the common execFile case) or already exited. The
    // descendant sweep below covers it; do not return early.
  }

  if (groupSignalled) {
    // Wait on the GROUP, not the direct child. A shell commonly exits promptly on
    // SIGTERM while the command it started ignores it, so the child's exit says
    // nothing about whether the tree is gone.
    await waitForGroupExit(pgid, killGroup, forceKillTimeoutMs);
    if (groupHasMembers(pgid, killGroup)) {
      try {
        killGroup(pgid, "SIGKILL");
      } catch {
        // Group may have drained between the probe and the signal — ignore.
      }
      await waitForGroupExit(pgid, killGroup, forceKillTimeoutMs);
    }
  }

  // Sweep whatever the group kill did not reach, leaves before parents so a
  // parent cannot spawn a replacement after its child was taken.
  const stragglers = [...descendants].reverse().filter((pid) => pidIsAlive(pid, killGroup));
  for (const pid of stragglers) {
    try {
      killGroup(pid, "SIGTERM");
    } catch {
      // Already gone.
    }
  }

  if (stragglers.length > 0) {
    const deadline = Date.now() + forceKillTimeoutMs;
    while (Date.now() < deadline && stragglers.some((pid) => pidIsAlive(pid, killGroup))) {
      await delay(Math.min(GROUP_POLL_INTERVAL_MS, Math.max(0, deadline - Date.now())));
    }
    for (const pid of stragglers) {
      if (!pidIsAlive(pid, killGroup)) continue;
      try {
        killGroup(pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
  }

  // The direct child last: it may have ignored the group signal, and it is the
  // one whose exit the caller is awaiting.
  await terminateChildProcess(child, forceKillTimeoutMs);
  return report.result();
}

/**
 * Windows: `taskkill /T /F`, then fall back to the direct child.
 *
 * NO FREEZE-VERIFY-KILL HERE, and it is not an omission. Windows has no SIGSTOP:
 * libuv maps the signals it supports onto TerminateProcess, so `freeze` has no
 * effect on this branch. Every real equivalent needs native code —
 * NtSuspendProcess, per-thread SuspendThread, debugger attach, or a Job Object
 * with JOB_OBJECT_LIMIT_ACTIVE_PROCESS = 1 (containment by denying process
 * creation rather than by pausing). So the POSIX path can be made definitive and
 * this one cannot; `taskkill /T` remains a tree walk.
 *
 * ITS FAILURE MODE IS THE MIRROR IMAGE OF POSIX'S. POSIX reparents orphans, so a
 * link to a dead parent disappears — which is why the POSIX path freezes before
 * enumerating. Windows never reparents, so the link survives its parent's death
 * and can instead dangle onto a RECYCLED pid. taskkill walks those links, so in
 * principle it can miss a tree or reach an unrelated process that inherited the
 * number. Job Objects avoid both, being membership rather than inference.
 *
 * NOT USED: Job Objects are the architecturally correct primitive — a job with
 * JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE reaps its whole tree with semantics exactly
 * analogous to a process group. Creating one requires a native addon, which would
 * put a compiled dependency in a pure-JS package.
 *
 * LIMITATION: taskkill is spawned during termination. If this process is itself
 * force-killed (TerminateProcess, Task Manager "End task"), no handler runs and
 * this never executes — the tree then survives unless the host placed it in a job
 * object.
 */
async function terminateWindowsTree(
  child: ChildProcess,
  forceKillTimeoutMs: number,
  spawnImpl: typeof spawn,
): Promise<FailedProcessLookup | null> {
  if (!child.pid) {
    await terminateChildProcess(child, forceKillTimeoutMs);
    return null;
  }

  const outcome = await runTaskkill(child.pid, forceKillTimeoutMs, spawnImpl);

  await raceWithTimeout(waitForChildExit(child), forceKillTimeoutMs);
  const outlivedTaskkill = isChildRunning(child);
  if (outlivedTaskkill) {
    // taskkill did not get it (or never ran): still deal with the direct child.
    await terminateChildProcess(child, forceKillTimeoutMs);
  }
  if ("failed" in outcome) return outcome.failed;
  const reason = taskkillExitFailure(outcome.exitCode, outlivedTaskkill);
  return reason ? { command: outcome.command, reason } : null;
}

/**
 * Why a taskkill that ran left the tree kill incomplete, or null when it did not.
 *
 * Incomplete only when taskkill exited non-zero AND the child was still running
 * after the wait, which leaves only the direct-child fallback: taskkill reported
 * its own failure and the surviving child confirms it, so the process tree may
 * still be running. A non-zero exit after the child had exited is the usual
 * "process not found" race and counts as complete.
 *
 * TWIN: mirrored by `taskkillExitFailure` in `packages/core/child-lifecycle.js`;
 * `tests/unit/tree-kill-parity.test.js` fails if they diverge.
 */
export function taskkillExitFailure(exitCode: number | null, childOutlivedTaskkill: boolean): string | null {
  if (!childOutlivedTaskkill || exitCode === 0) return null;
  return exitCode === null ? "no exit code" : `exit ${exitCode}`;
}

/**
 * Run `taskkill /T /F` on `pid` and wait, bounded, for it to report back.
 *
 * `exitCode` when the tree walk ran: taskkill spawned and closed before the
 * deadline. Non-zero usually means "process not found", a normal race when the
 * child had already exited, so the caller judges it against the child's state.
 * Otherwise `failed`: the command and why it did not run — the spawn error
 * code, the `error` event's code, or `timeout`.
 */
async function runTaskkill(
  pid: number,
  timeoutMs: number,
  spawnImpl: typeof spawn,
): Promise<{ command: string; exitCode: number | null } | { failed: FailedProcessLookup }> {
  const { command, args } = treeKillCommand(pid);
  const label = taskkillLabel(command, args);
  let killer: ChildProcess;
  try {
    // Plain argv spawn, not the cmd.exe-wrapping spawnCli: taskkill is a real
    // .exe on PATH rather than a .cmd shim, so the wrapper buys nothing, and
    // importing spawnCli here would put an import cycle between this module and
    // exec.ts. No shell is involved either way.
    killer = spawnImpl(command, args, { stdio: "ignore", windowsHide: true });
  } catch (error) {
    return { failed: { command: label, reason: failureReason(error) } };
  }

  // Bounded: a taskkill that never reports back must not wedge the caller.
  // The first of `error` and `close` decides: a taskkill that cannot start
  // (ENOENT, EACCES, …) emits `error` and then `close` with a negative code,
  // and that `close` must not turn the failure into success.
  let failure: string | null = "timeout";
  let exitCode: number | null = null;
  let settled = false;
  await raceWithTimeout(
    new Promise<void>((resolve) => {
      const settle = (reason: string | null, code: number | null = null): void => {
        if (settled) return;
        settled = true;
        failure = reason;
        exitCode = code;
        resolve();
      };
      killer.once("close", (code: number | null) => settle(null, code));
      killer.once("error", (error: Error) => settle(failureReason(error)));
    }),
    timeoutMs,
  );
  return failure === null ? { command: label, exitCode } : { failed: { command: label, reason: failure } };
}

/**
 * POSIX: the direct child, a group leader, has exited; stop what is left of
 * its group.
 *
 * Nothing in the group and the output closed: nothing of it is running, so the
 * kill was not needed. Nothing in the group but the output still open
 * (`outputStillOpen`): whatever holds it left the group and cannot be found, so
 * nothing is signalled and the result reports `outputHeldOutsideGroup`.
 * Otherwise the group is signalled as {@link terminatePosixTree} does — SIGTERM,
 * a bounded wait, then SIGKILL — or SIGKILLed at once under `freeze`, whose
 * callers have given up on a graceful stop. The probe comes first because of
 * the PID-REUSE SAFETY note on {@link groupHasMembers}: while the group has a
 * member the leader's pid cannot be recycled, so `-pid` reaches only this group.
 * That holds only while the group stays populated: if every member left it
 * (setsid) and the pid was reused before the probe, `-pid` could reach an
 * unrelated group. A documented limitation, not handled.
 *
 * `complete` only for an empty group with its output closed: a descendant that
 * started a group of its own was a child of a process now gone, so no table
 * links it to this command any more.
 */
async function stopExitedLeaderGroup(
  pid: number,
  forceKillTimeoutMs: number,
  killGroup: NonNullable<TerminateTreeOptions["killGroup"]>,
  freeze: boolean,
  outputStillOpen: boolean,
): Promise<TreeKillResult> {
  const pgid = -pid;
  if (!groupHasMembers(pgid, killGroup)) {
    return outputStillOpen ? { ...notNeeded(), complete: false, outputHeldOutsideGroup: true } : notNeeded();
  }

  if (!freeze) {
    trySignal(killGroup, pgid, "SIGTERM");
    await waitForGroupExit(pgid, killGroup, forceKillTimeoutMs);
  }
  if (groupHasMembers(pgid, killGroup)) {
    trySignal(killGroup, pgid, "SIGKILL");
    await waitForGroupExit(pgid, killGroup, forceKillTimeoutMs);
  }
  return { ...notNeeded(), complete: false, leaderExited: true };
}

/**
 * Terminate a child and every process beneath it, using whichever primitive the
 * platform provides.
 *
 * Children must be spawned with {@link treeKillSpawnOptions} for the POSIX path
 * to reach grandchildren. Never rejects. Resolves what the kill could see of the
 * process table ({@link TreeKillResult}); Windows never reads one, and reports
 * `treeWalkFailed` when taskkill could not run, or exited non-zero and left the
 * child to the direct-child fallback. A child that
 * has already exited resolves not-needed, unless it was `spawnedAsGroupLeader`
 * and its group still has members (stopped, `leaderExited`), or its
 * `outputStillOpen` — on POSIX only with `spawnedAsGroupLeader` and an empty
 * group (`outputHeldOutsideGroup`), on Windows always (`exitedWithOutputOpen`);
 * neither of those signals anything.
 */
export async function terminateProcessTree(
  child: ChildProcess,
  {
    forceKillTimeoutMs = DEFAULT_FORCE_KILL_TIMEOUT_MS,
    platform = process.platform,
    spawnImpl = spawn,
    killGroup = (pid, signal) => {
      process.kill(pid, signal);
    },
    freeze = false,
    scanTimeoutMs = forceKillTimeoutMs,
    procDir = DEFAULT_PROC_DIR,
    spawnedAsGroupLeader = false,
    outputStillOpen = false,
  }: TerminateTreeOptions = {},
): Promise<TreeKillResult> {
  if (!isChildRunning(child)) {
    if (supportsProcessGroups(platform)) {
      if (spawnedAsGroupLeader && child.pid) {
        return stopExitedLeaderGroup(child.pid, forceKillTimeoutMs, killGroup, freeze, outputStillOpen);
      }
      return notNeeded();
    }
    // Windows has no group to probe. It reports this case and leaves finding
    // those processes to the Windows sweep for descendants taskkill /T missed.
    if (outputStillOpen) return { ...notNeeded(), complete: false, exitedWithOutputOpen: true };
    return notNeeded();
  }

  if (supportsProcessGroups(platform)) {
    const lookup = { spawnImpl, platform, procDir };
    return terminatePosixTree(child, forceKillTimeoutMs, killGroup, lookup, freeze, scanTimeoutMs);
  }
  const failed = await terminateWindowsTree(child, forceKillTimeoutMs, spawnImpl);
  return failed ? treeWalkFailed(failed) : notNeeded();
}

/** Windows: taskkill did not run or did not stop the child, leaving only the direct-child fallback. */
function treeWalkFailed(failed: FailedProcessLookup): TreeKillResult {
  return { ...notNeeded(), failedLookups: [failed], complete: false, treeWalkFailed: true };
}

/**
 * Spawn options for a child that watches this process (see `parent-watch.ts`).
 *
 * Windows: `detached`, the one way to keep the child out of libuv's job object.
 * Inside it, the child dies at the instant this process does, before it can
 * notice, and the descendants it started through a shell outlive both with
 * nothing alive above them to walk the tree from. Outside it, the child lives to
 * see its parent gone and kills its own, still intact, tree. POSIX: nothing — a
 * child there outlives a killed parent anyway, and stays in its group.
 */
export function parentWatchSpawnOptions(
  platform: NodeJS.Platform = process.platform,
): { detached?: boolean } {
  return supportsProcessGroups(platform) ? {} : { detached: true };
}

/** Injectable seams for {@link terminateOwnTree}. */
export interface TerminateOwnTreeOptions {
  platform?: NodeJS.Platform;
  pid?: number;
  spawnImpl?: typeof spawn;
  execFileSyncImpl?: typeof execFileSync;
  killImpl?: (pid: number, signal: NodeJS.Signals | 0) => void;
  forceKillTimeoutMs?: number;
  /** Linux only: root of the proc filesystem. Defaults to `/proc`. */
  procDir?: string;
}

/**
 * Terminate every descendant of this process, then this process.
 *
 * Windows: `taskkill /T /F` on our own pid — the tree is walked while every link
 * in it is alive, and the walk ends with this process. POSIX: SIGTERM each
 * descendant (deepest first), SIGKILL any still there after the grace period,
 * then SIGTERM ourselves, so the program's own stop handling runs last.
 * Resolves what the descendant lookup could see ({@link TreeKillResult}); on
 * Windows, `treeWalkFailed` when taskkill could not run — though there the
 * fallback kill usually ends this process before anyone reads the result.
 */
export async function terminateOwnTree(opts: TerminateOwnTreeOptions = {}): Promise<TreeKillResult> {
  const {
    platform = process.platform,
    pid = process.pid,
    spawnImpl = spawn,
    execFileSyncImpl = execFileSync,
    killImpl = (p, signal) => { process.kill(p, signal); },
    forceKillTimeoutMs = DEFAULT_FORCE_KILL_TIMEOUT_MS,
    procDir = DEFAULT_PROC_DIR,
  } = opts;

  if (!supportsProcessGroups(platform)) {
    // terminateTreeByPidSync's order, keeping taskkill's outcome for the result.
    const outcome = runTaskkillSync(pid, execFileSyncImpl, DEFAULT_TASKKILL_SYNC_TIMEOUT_MS);
    if (outcome !== "exited-zero") trySignal(killImpl, pid, "SIGTERM");
    return typeof outcome === "object" ? treeWalkFailed(outcome) : notNeeded();
  }

  const report = new TableReport();
  const lookup = { spawnImpl, platform, procDir, timeoutMs: forceKillTimeoutMs };
  const descendants = await posixDescendants(pid, lookup, report);
  const live = [...descendants].reverse().filter((p) => trySignal(killImpl, p, "SIGTERM"));
  const deadline = Date.now() + forceKillTimeoutMs;
  while (Date.now() < deadline && live.some((p) => pidIsAlive(p, killImpl))) {
    await delay(GROUP_POLL_INTERVAL_MS);
  }
  for (const p of live) {
    if (pidIsAlive(p, killImpl)) trySignal(killImpl, p, "SIGKILL");
  }
  trySignal(killImpl, pid, "SIGTERM");
  return report.result();
}
