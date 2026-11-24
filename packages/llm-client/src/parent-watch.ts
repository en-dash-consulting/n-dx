/**
 * A child that notices its parent is gone, and takes its own tree with it.
 *
 * A parent that is killed outright runs no cleanup. On Windows that is every
 * external kill: `process.kill(pid)` is TerminateProcess, so the web server's
 * SIGTERM handler, which stops its `ndx work` and `sv analyze` children, never
 * runs. libuv's job object reaps the node children that were spawned directly,
 * but anything behind a shell or a `.cmd` shim (a vendor CLI installed by npm, a
 * test runner, a dev server) breaks out of it and keeps running, still spending
 * tokens and still holding files in the project. On POSIX a SIGKILLed parent
 * leaves the same tree reparented to init.
 *
 * The fix without a native job object: the parent spawns the child with
 * {@link PARENT_PID_ENV} naming itself, and the child polls that pid. When it is
 * gone, the child terminates its own descendants and exits. On Windows the
 * child must be spawned outside the parent's job object
 * ({@link parentWatchSpawnOptions}), or it dies with the parent before it can
 * look — and its descendants behind a shell are left unreachable.
 *
 * Only a child that installs {@link watchParentProcess} may be spawned that way:
 * a detached child that does not watch outlives the parent on Windows.
 *
 * TWIN: `packages/core/child-lifecycle.js` (`watchParentProcess`) — the
 * orchestration tier cannot import this module. `tests/unit/tree-kill-parity.test.js`
 * keeps the env name in step.
 *
 * @module @n-dx/llm-client/parent-watch
 */

import { terminateOwnTree } from "./process-tree.js";

/** The env var a parent sets to its own pid for a child that watches it. */
export const PARENT_PID_ENV = "NDX_PARENT_PID";

/** How often the child checks its parent. */
const DEFAULT_PARENT_POLL_MS = 500;

export interface WatchParentOptions {
  /** Runs once when the parent is gone. Defaults to {@link terminateOwnTree}. */
  onParentGone?: () => void | Promise<void>;
  /** Defaults to `process.env`. The variable is removed from it once read, so this process's own children do not watch the same pid. */
  env?: NodeJS.ProcessEnv;
  intervalMs?: number;
  /** Defaults to the live `process.ppid`. */
  ppid?: () => number;
  /** Defaults to a signal-0 probe. */
  isAlive?: (pid: number) => boolean;
}

function signalZero(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: it exists, it is just not ours to signal.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Watch the parent named by {@link PARENT_PID_ENV}; returns the function that
 * stops watching. A no-op unless the variable names this process's actual
 * parent, so a value inherited from further up (or exported by hand) is ignored.
 *
 * The parent is gone when its pid stops answering, or when this process was
 * reparented (POSIX). The timer is unref'd: watching never keeps a process
 * alive. A recycled pid can hide the parent's death until the next poll after
 * the recycler exits; that is the price of a pid, and the poll is short.
 */
export function watchParentProcess(opts: WatchParentOptions = {}): () => void {
  const env = opts.env ?? process.env;
  const raw = env[PARENT_PID_ENV];
  delete env[PARENT_PID_ENV];
  const parentPid = Number(raw);
  const ppid = opts.ppid ?? (() => process.ppid);
  if (!raw || !Number.isInteger(parentPid) || parentPid <= 0 || ppid() !== parentPid) return () => {};

  const isAlive = opts.isAlive ?? signalZero;
  const onParentGone = opts.onParentGone ?? (() => terminateOwnTree());
  const timer = setInterval(() => {
    if (ppid() === parentPid && isAlive(parentPid)) return;
    clearInterval(timer);
    void Promise.resolve().then(onParentGone).catch(() => {});
  }, opts.intervalMs ?? DEFAULT_PARENT_POLL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
