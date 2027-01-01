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
 * {@link PARENT_PID_ENV} naming itself and, for a node child, an IPC channel.
 * The child takes the channel closing as its parent's death, and polls the pid
 * as a backup. When either says the parent is gone, the child terminates its
 * own descendants and exits.
 *
 * The channel is the signal that counts on Windows. There `process.ppid` never
 * changes, so the poll can only ask whether something answers at the parent's
 * pid, and Windows hands a freed pid to the next process quickly: once a
 * long-lived process (a browser tab, a service) takes it, the poll reads the
 * parent as alive for as long as that process runs. The operating system closes
 * a dead process's end of the channel whatever its pid becomes, so the child
 * sees the death at once.
 *
 * A spawner that gives the child a channel says so with
 * {@link PARENT_CHANNEL_ENV}, set to the same pid. The mark is what lets the
 * child believe a closed channel while something still answers at the pid: the
 * dead parent as a zombie its own parent has not reaped yet (POSIX), or a
 * process that took its freed pid (Windows). An inherited copy cannot be
 * mistaken for it: the watch removes both variables when it reads them, and only
 * a spawner that also gives a channel sets the mark.
 *
 * On Windows the child must be spawned outside the parent's job object
 * ({@link parentWatchSpawnOptions}), or it dies with the parent before it can
 * look — and its descendants behind a shell are left unreachable.
 *
 * Only a child that installs {@link watchParentProcess} may be spawned that way:
 * a detached child that does not watch outlives the parent on Windows.
 *
 * The parent usually also holds the read ends of the child's stdout and stderr.
 * Once it is dead every write there fails with EPIPE, and an unhandled stream
 * `error` would crash the child at the first line its shutdown logs. Installing
 * the watch therefore also ignores EPIPE on both streams, for the watching
 * process itself only. A process it starts with inherited output writes to the
 * same dead pipes without that protection: hench under `ndx work` is not
 * covered, because `ndx` takes the variables, so hench's own watch is a no-op.
 *
 * TWIN: `packages/core/child-lifecycle.js` (`watchParentProcess`) — the
 * orchestration tier cannot import this module. `tests/unit/tree-kill-parity.test.js`
 * keeps the env names in step.
 *
 * @module @n-dx/llm-client/parent-watch
 */

import { terminateOwnTree } from "./process-tree.js";

/** The env var a parent sets to its own pid for a child that watches it. */
export const PARENT_PID_ENV = "NDX_PARENT_PID";

/**
 * The env var a parent sets, to its own pid again, only when it also gives the
 * child an IPC channel: this channel is mine, so its close is my death.
 */
export const PARENT_CHANNEL_ENV = "NDX_PARENT_CHANNEL";

/** How often the child checks its parent. */
const DEFAULT_PARENT_POLL_MS = 500;

export interface WatchParentOptions {
  /** Runs once when the parent is gone. Defaults to {@link terminateOwnTree}. */
  onParentGone?: () => void | Promise<void>;
  /** Defaults to `process.env`. Both variables are removed from it once read, so this process's own children inherit neither. */
  env?: NodeJS.ProcessEnv;
  intervalMs?: number;
  /** Defaults to the live `process.ppid`. */
  ppid?: () => number;
  /** Defaults to a signal-0 probe. */
  isAlive?: (pid: number) => boolean;
  /**
   * The parent-lifetime channel: `disconnect` fires when the parent's end
   * closes. Defaults to this process's IPC channel when it has one (a
   * `parentWatch` spawn of node gives it one), else none. The watch unrefs it,
   * so the channel never keeps this process alive.
   */
  channel?: ParentChannel | null;
  /**
   * Whether this process had an IPC channel that has already closed. Defaults
   * to `process.connected === false` (it is undefined without a channel).
   */
  channelClosed?: () => boolean;
  /** The streams whose EPIPE is ignored while watching. Defaults to `process.stdout` and `process.stderr`. */
  outputs?: readonly OutputStream[];
}

/** What the watch needs of an output stream: its `error` event. */
export interface OutputStream {
  on(event: "error", listener: (err: NodeJS.ErrnoException) => void): unknown;
  removeListener(event: "error", listener: (err: NodeJS.ErrnoException) => void): unknown;
}

/** What the watch needs of an IPC channel: its close, and not to be kept alive by it. */
export interface ParentChannel {
  once(event: "disconnect", listener: () => void): unknown;
  unref(): void;
}

/** This process's IPC channel, or null when it was spawned without one. */
function processChannel(): ParentChannel | null {
  const channel = process.channel;
  if (!channel) return null;
  return {
    once: (event, listener) => process.once(event, listener),
    unref: () => channel.unref(),
  };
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

/** EPIPE is the dead parent's pipe; anything else stays an uncaught exception. */
function ignoreBrokenPipe(err: NodeJS.ErrnoException): void {
  if (err.code !== "EPIPE") throw err;
}

/**
 * Watch the parent named by {@link PARENT_PID_ENV}; returns the function that
 * stops watching. A no-op unless the variable names this process's actual
 * parent or its spawner marked the channel as its own, so a value inherited from
 * further up (or exported by hand) is ignored.
 *
 * The parent is gone when the IPC channel to it closes, when its pid stops
 * answering, or when this process was reparented (POSIX). Neither the channel
 * nor the timer keeps this process alive.
 *
 * Without a channel, the pid is all there is, and on Windows a recycled pid
 * hides the parent's death for as long as the process that took it runs: a
 * minute, or the rest of the day. A `parentWatch` spawn of node always gets
 * one; only a child spawned some other way is left with the pid alone.
 *
 * A parent can die before this runs, while a large CLI is still loading its
 * modules (POSIX: this process is then already reparented). When
 * {@link PARENT_CHANNEL_ENV} equals the pid and this process has a channel, the
 * channel is the parent's own and decides whatever the pid says: already closed
 * means gone, even if a zombie or a process that reused the pid still answers;
 * open means the close is watched, with the poll as a backup when the pid is this
 * process's parent.
 *
 * Without that mark, a live pid that is not the parent is an inherited value and
 * is ignored, and a parent that died during loading leaves a dead pid that is not
 * this process's parent, which reads like a value inherited from further up. The IPC channel tells them apart, because it always
 * leads to the process that really spawned this one. Already closed: the parent
 * is gone. Open: the spawner may be alive and have passed on a stale value, so
 * the dead pid stops nothing and the channel is watched instead. A parent that
 * did die, but whose close is still unread, is caught by that `disconnect`.
 * With neither, the value is ignored. A spawner that closes the channel on
 * purpose reads as gone, as it does for a pid that is this process's parent.
 *
 * While the watch is installed, and during the shutdown it starts, EPIPE on
 * stdout and stderr is ignored: the parent that died usually held their read
 * ends. Any other stream error is still uncaught. A no-op call adds no listener.
 */
export function watchParentProcess(opts: WatchParentOptions = {}): () => void {
  const env = opts.env ?? process.env;
  const raw = env[PARENT_PID_ENV];
  const mark = env[PARENT_CHANNEL_ENV];
  delete env[PARENT_PID_ENV];
  delete env[PARENT_CHANNEL_ENV];
  const parentPid = Number(raw);
  const ppid = opts.ppid ?? (() => process.ppid);
  if (!raw || !Number.isInteger(parentPid) || parentPid <= 0) return () => {};

  const isAlive = opts.isAlive ?? signalZero;
  const onParentGone = opts.onParentGone ?? (async () => { await terminateOwnTree(); });
  const channel = opts.channel === undefined ? processChannel() : opts.channel;
  const closed = (opts.channelClosed ?? (() => process.connected === false))();
  const ownsChannel = mark === raw && (closed || channel !== null);
  const namesParent = ppid() === parentPid;
  if (!ownsChannel && !namesParent && isAlive(parentPid)) return () => {};
  // The parent's own channel, or a dead pid that is not the parent's, about
  // which only the channel can say more.
  const alreadyGone = (ownsChannel || !namesParent) && closed;
  if (!namesParent && !alreadyGone && !channel) return () => {};

  const outputs: readonly OutputStream[] = opts.outputs ?? [process.stdout, process.stderr];
  for (const stream of outputs) stream.on("error", ignoreBrokenPipe);

  let watching = true;
  let timer: NodeJS.Timeout | undefined;
  const gone = (): void => {
    if (!watching) return;
    watching = false;
    clearInterval(timer);
    void Promise.resolve().then(onParentGone).catch(() => {});
  };
  if (alreadyGone) {
    gone();
  } else if (namesParent) {
    timer = setInterval(() => {
      if (ppid() === parentPid && isAlive(parentPid)) return;
      gone();
    }, opts.intervalMs ?? DEFAULT_PARENT_POLL_MS);
    timer.unref();
  }
  if (channel) {
    channel.unref();
    channel.once("disconnect", gone);
  }
  return () => {
    watching = false;
    clearInterval(timer);
    for (const stream of outputs) stream.removeListener("error", ignoreBrokenPipe);
  };
}
