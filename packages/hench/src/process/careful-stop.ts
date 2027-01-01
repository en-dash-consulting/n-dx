/**
 * How an invocation with `--keep-unsaved` ends on a signal: not before the git
 * it started, and not without its clean-up, or with a word that it is missing.
 *
 * One {@link CarefulStop} takes SIGINT, SIGTERM and SIGHUP from before the lock
 * until the copy of the person's files is settled; the runs join it.
 *
 * 1. The first signal asks the AI to stop. A commit that is being made is
 *    stopped and waited for, because its hooks go on without n-dx otherwise,
 *    and no other one starts. The invocation then ends the way it always does.
 * 2. The second one kills the AI, and a second later what a stopped commit's
 *    hooks left running. The invocation goes no further than its next git
 *    command; the clean-up runs instead, for five seconds at most.
 * 3. The third one ends n-dx.
 *
 * A closed terminal sends SIGHUP more than once, and `ndx` then sends SIGTERM,
 * so neither is a second one. As nobody can press a key then, nor after a
 * SIGTERM, the second follows by itself after a while.
 *
 * @module hench/process/careful-stop
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { constants } from "node:os";
import { info } from "../types/output.js";
import { isPidAlive } from "./run-liveness.js";
import {
  killVendorProcesses, RunInterruptedError, setInterruptOwner,
  type InstallRunInterruptOptions, type InterruptOwner, type RunInterrupt, type StopSignal,
} from "./run-interrupt.js";

const SIGNALS: readonly StopSignal[] = ["SIGINT", "SIGTERM", "SIGHUP"];
const CLEAN_UP_MS = 5_000;
/** How long hooks that were asked to end may go on while the clean-up waits for them. */
const HOOKS_MS = 1_000;
/** How long the ordinary end may take when no one is there to press again. */
const ALONE_MS = 30_000;

/**
 * What a signal does to a git command: `hooks` is a commit that runs the
 * person's hooks, and is stopped. A terminal sends the signal to git as well,
 * which ends it. `repeatable` ones then run again; `once` is for a commit
 * without hooks, which may have been made.
 */
export type GitKind = "hooks" | "once" | "repeatable";

interface Child {
  pid: number;
  group: boolean;
}

/** What a git command needs to know to be stopped. */
export interface GitCall {
  signal?: AbortSignal;
  onSpawn: (child: Child) => void;
}

export interface CarefulStopOptions {
  /** Puts the index back and settles the copy. Called again, it gives back the same end. */
  cleanUp: () => Promise<void>;
  /** Whether there is something to clean up that has not been. */
  isLeft: () => boolean;
  /** Says what is left, as the process ends. Must be synchronous. */
  sayLeft: () => void;
  /** Whether a git is writing the index. Killing it then would leave its lock. */
  isIndexLocked?: () => boolean;
  target?: Pick<NodeJS.Process, "on" | "removeListener">;
  exit?: (code: number) => void;
  cleanUpMs?: number;
  aloneMs?: number;
}

/** In here git goes on after a signal: a commit's own check, or the clean-up. */
const goesOn = new AsyncLocalStorage<true>();

/** Run the clean-up so that no signal keeps its git from running. */
export const cleaningUp = <T>(work: () => Promise<T>): Promise<T> => goesOn.run(true, work);

let current: CarefulStop | undefined;

/** The one of this process; undefined without `--keep-unsaved`. */
export function carefulStop(): CarefulStop | undefined {
  return current;
}

/**
 * Run `work` to its end whatever signal comes, for a commit and the check of
 * what its hooks did. Without `--keep-unsaved` it is just `work`.
 */
export function toItsEnd<T>(work: () => Promise<T>): Promise<T> {
  return current ? current.finish(work) : work();
}

/** {@link CarefulStop.step} of this process's; without `--keep-unsaved` it is just `work`. */
export function startStep<T>(work: () => Promise<T>): Promise<T> {
  return current ? current.step(work) : work();
}

/**
 * For each question: a terminal that closes at one can make `readline` fail,
 * which would end n-dx on the spot. It counts as the closed terminal it is.
 */
export function hearClosedTerminal(readline: NodeJS.EventEmitter): void {
  if (current) readline.on("error", () => current?.onTerminalGone());
}

/**
 * Ask git something whose answer does not say how git ended. When a signal came
 * meanwhile it is asked again: that can have ended git too, and no answer reads
 * like "there is no merge".
 */
export async function askAgain<T>(ask: () => Promise<T>): Promise<T> {
  const before = current?.signals;
  const answer = await ask();
  return current?.signals === before ? answer : askAgain(ask);
}

export class CarefulStop implements InterruptOwner {
  /** How many signals came, also those that change nothing here. */
  signals = 0;
  private readonly aborted = new AbortController();
  private received: StopSignal | undefined;
  /** Signals that somebody sent on purpose; SIGHUP is none of them. */
  private asked = 0;
  /** The invocation goes no further than its next git command. */
  private isHeld = false;
  private readonly runs = new Set<InstallRunInterruptOptions>();
  private readonly commits = new Set<{ stop: AbortController; child?: Child }>();
  /** Git processes that run, for the end of this one. */
  private readonly children = new Set<Child>();
  private readonly open = new Set<Promise<unknown>>();
  private steps = 0;
  /** A step of the start threw, so the invocation ends by itself and says why. */
  private isUnwinding = false;
  private isEnding = false;
  private abandon: (() => void) | undefined;
  private alone: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners: Array<[string, (...args: never[]) => void]>;
  private readonly target: Pick<NodeJS.Process, "on" | "removeListener">;

  constructor(private readonly opts: CarefulStopOptions) {
    this.target = opts.target ?? process;
    this.listeners = [
      ...SIGNALS.map((name): [string, () => void] => [name, () => {
        this.signals++;
        this.onSignal(name);
      }]),
      ["beforeExit", () => { if (opts.isLeft()) void this.cleanUpAndExit(); }],
      ["exit", () => this.onExit()],
    ];
    for (const [name, listener] of this.listeners) this.target.on(name as "exit", listener as () => void);
    for (const stream of [process.stdout, process.stderr]) stream.on("error", this.onTerminalGone);
    current = this;
    setInterruptOwner(this);
  }

  dispose(): void {
    clearTimeout(this.alone);
    for (const [name, listener] of this.listeners) this.target.removeListener(name, listener as () => void);
    for (const stream of [process.stdout, process.stderr]) stream.removeListener("error", this.onTerminalGone);
    if (current !== this) return;
    current = undefined;
    setInterruptOwner(undefined);
  }

  /** Nobody reads the output or answers any more, and that must not end n-dx: it counts as a closed terminal. */
  readonly onTerminalGone = (): void => this.onSignal("SIGHUP");

  private onSignal(name: StopSignal): void {
    if (name !== "SIGHUP") this.asked++;
    if (name !== "SIGINT") this.alone ??= setTimeout(() => void this.cleanUpAndExit(), this.opts.aloneMs ?? ALONE_MS);
    if (!this.received) return this.onFirst(name);
    if (name === "SIGHUP" || this.asked < 2) return;
    if (this.asked > 2) return this.exit();
    if (this.runs.size === 0) info("\nSecond interrupt — cleaning up, then exiting.");
    for (const run of this.runs) run.onForce?.(name);
    void this.cleanUpAndExit();
  }

  private onFirst(name: StopSignal): void {
    this.received = name;
    this.aborted.abort(new RunInterruptedError(name));
    for (const { stop } of this.commits) stop.abort();
    if (this.runs.size === 0) info(`\nReceived ${name} — stopping…`);
    for (const run of this.runs) run.onStop?.(name);
    if (this.runs.size + this.steps === 0 && !this.isUnwinding) this.abandon?.();
  }

  private exit(): void {
    (this.opts.exit ?? ((code) => process.exit(code)))(1);
  }

  /** The AI is killed, and the clean-up runs beside the invocation, which waits at its next git command. */
  private async cleanUpAndExit(): Promise<void> {
    if (this.isEnding) return;
    this.isEnding = true;
    this.isHeld = true;
    for (const { stop } of this.commits) stop.abort();
    const limit = setTimeout(() => this.exit(), this.opts.cleanUpMs ?? CLEAN_UP_MS);
    const hooks = setInterval(() => this.endHooks(), HOOKS_MS);
    try {
      await killVendorProcesses();
      await Promise.allSettled(this.open);
      await this.opts.cleanUp();
    } catch {
      // What is left is said as the process ends.
    }
    clearInterval(hooks);
    if (this.isUnwinding) return;
    clearTimeout(limit);
    this.exit();
  }

  /**
   * End for good what hooks of a stopped commit left: one that ignores signals
   * would take the clean-up's time. Git itself ends at the first one, and lets
   * go of its locks; while it has not, or another git holds the index, nothing
   * is done.
   */
  private endHooks(): void {
    if (this.opts.isIndexLocked?.()) return;
    for (const { child } of this.commits) {
      if (!child?.group || isPidAlive(child.pid)) continue;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // Gone already.
      }
    }
  }

  private onExit(): void {
    for (const { pid, group } of this.children) {
      try {
        process.kill(group ? -pid : pid, "SIGTERM");
      } catch {
        // Gone already.
      }
    }
    if (this.opts.isLeft()) this.opts.sayLeft();
  }

  attach(opts: InstallRunInterruptOptions): RunInterrupt {
    const isStopping = (): boolean => this.received !== undefined;
    this.runs.add(opts);
    return {
      signal: this.aborted.signal,
      get stopping() {
        return isStopping();
      },
      dispose: () => { this.runs.delete(opts); },
    };
  }

  private async tracked<T>(work: Promise<T>): Promise<T> {
    this.open.add(work);
    try {
      return await work;
    } finally {
      this.open.delete(work);
    }
  }

  finish<T>(work: () => Promise<T>): Promise<T> {
    return this.tracked(goesOn.run(true, work));
  }

  /**
   * A step of the start that writes: it runs to its end, its own checks
   * included, and only then a signal that came in between ends the start.
   */
  async step<T>(work: () => Promise<T>): Promise<T> {
    this.steps++;
    try {
      const result = await this.finish(work);
      if (this.received) throw new RunInterruptedError(this.received);
      return result;
    } catch (err) {
      this.isUnwinding = true;
      throw err;
    } finally {
      this.steps--;
    }
  }

  /**
   * The invocation, or its end as soon as a signal comes while neither a run
   * nor a step of the start is there to stop: looking around can take minutes.
   */
  async until<T>(invocation: Promise<T>): Promise<T> {
    const stopped = new Promise<never>((_resolve, reject) => {
      this.abandon = () => {
        this.isHeld = true;
        void Promise.allSettled(this.open).then(() => reject(new RunInterruptedError(this.received!)));
      };
    });
    invocation.catch(() => undefined);
    return Promise.race([invocation, stopped]);
  }

  /** Run a git command, or not: see the module's text. */
  async git<T>(kind: GitKind, run: (call: GitCall) => Promise<T>): Promise<T> {
    if (this.isHeld && !goesOn.getStore()) return new Promise<never>(() => {});
    const hooks = kind === "hooks";
    const { signals } = this;
    if (hooks && this.received) throw new RunInterruptedError(this.received);
    const commit: { stop: AbortController; child?: Child } = { stop: new AbortController() };
    if (hooks) this.commits.add(commit);
    const onSpawn: GitCall["onSpawn"] = (spawned) => {
      commit.child = spawned;
      this.children.add(spawned);
    };
    try {
      return await this.tracked(run({ onSpawn, ...(hooks ? { signal: commit.stop.signal } : {}) }));
    } catch (err) {
      if (commit.stop.signal.aborted) throw new RunInterruptedError(this.received!);
      const isKilled = (err as { signal?: unknown } | undefined)?.signal !== undefined;
      if (kind !== "repeatable" || !isKilled || this.signals === signals) throw err;
    } finally {
      this.commits.delete(commit);
      if (commit.child) this.children.delete(commit.child);
    }
    return this.git(kind, run);
  }

  /** End the process with the signal it got, as it would have without the clean-up. */
  async endWithSignal(): Promise<void> {
    const name = this.received ?? "SIGTERM";
    process.kill(process.pid, name);
    // The signal ends the process in a moment. This is for one that something else listens to.
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    process.exit(128 + constants.signals[name]);
  }
}
