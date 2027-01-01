/**
 * How `ndx` ends while hench runs with `--keep-unsaved`.
 *
 * hench puts git's index back and settles its copy of the person's unsaved
 * files before it ends, and waits for the git it started. The tracker's usual
 * five seconds and then SIGKILL can cut that off. So while such a run is going,
 * ndx passes each signal on to hench alone and waits for it:
 *
 * - The first Ctrl-C has no limit: the person can press again.
 * - The second makes hench kill the AI and clean up for five seconds at most.
 * - The third ends hench, and ndx with it.
 * - After SIGTERM or a closed terminal nobody can, and hench goes on to the
 *   second step by itself (`packages/hench/src/process/careful-stop.ts`).
 *
 * hench is killed only when it is not gone well after its own limit. That is
 * said, like any end of it that came without the clean-up.
 */
import { writeSync } from "node:fs";

const SIGNAL_EXIT_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
const SIGNALS = Object.keys(SIGNAL_EXIT_CODES);

/** hench's own limits are 30 and 5 seconds, 5 seconds, and none. */
const LIMITS_MS = { alone: 45_000, second: 8_000, third: 1_000 };

const STOPPING =
  "\n\n⚠ Interrupt received. Stopping the build...\n" +
  "Nothing was reverted. Your files and what the run wrote are still in the folder.\n";
const NOT_CLEANED_UP =
  "\n⚠ n-dx ended before it could clean up: what the build staged may still be staged. " +
  "Look at what is staged before you commit.\n" +
  "If n-dx has a copy of your unsaved files as they were before the build, this shows it: ndx hench unsaved list\n";

/** Whether `hench <args>` is a run that keeps the person's unsaved files. */
export function keepsUnsaved(args) {
  return args[0] === "run"
    && args.some((arg) => arg === "--keep-unsaved" || arg === "--keep-unsaved=true")
    && !args.some((arg) => arg === "--dry-run" || arg === "--dry-run=true");
}

/** Straight to stderr and never a throw: the terminal can be gone. */
function say(text) {
  try {
    writeSync(2, text);
  } catch {
    // Nobody is there to read it.
  }
}

/**
 * Take the signals of this process over until `child`, a hench run, has ended.
 *
 * @param {import("node:child_process").ChildProcess} child
 * @param {object} options
 * @param {() => void} options.kill Kills the child and everything below it, without asking.
 * @returns {{
 *   ended: Promise<void>,
 *   stop: () => Promise<void>,
 *   exitCode: () => number | undefined,
 * }} `stop` asks for the end as SIGTERM does and waits for it; `exitCode` is
 *   what this process ends with after a signal, undefined without one.
 */
export function waitForKeepUnsaved(child, {
  kill, write = say, processRef = process, platform = process.platform, limitsMs = LIMITS_MS,
}) {
  let received;
  let asked = 0;
  /** The terminal is closed, or the signal came from a program: nobody can press again. */
  let isAlone = false;
  let timer;

  const killAfter = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(kill, ms);
  };

  const onSignal = (name) => {
    if (name !== "SIGHUP") asked++;
    const isFirst = received === undefined;
    if (!isFirst && (name === "SIGHUP" ? isAlone : asked < 2)) return;
    isAlone ||= name !== "SIGINT";
    if (isFirst) {
      received = name;
      write(STOPPING);
    }
    // On Windows a console gives Ctrl-C to hench as well, and a signal sent from here would end it at once.
    if (platform !== "win32") child.kill(name);
    else if (name !== "SIGINT") return void kill();
    if (asked > 2) killAfter(limitsMs.third);
    else if (asked === 2) killAfter(limitsMs.second);
    else if (isAlone) killAfter(limitsMs.alone);
  };

  const listeners = SIGNALS.map((name) => [name, () => onSignal(name)]);
  for (const [name, listener] of listeners) processRef.on(name, listener);
  // Writing to a terminal that is closed must not end this process before hench.
  const outputGone = () => {};
  const streams = [processRef.stdout, processRef.stderr].filter(Boolean);
  for (const stream of streams) stream.on("error", outputGone);

  const ended = new Promise((resolve) => {
    child.once("close", (_code, signal) => {
      clearTimeout(timer);
      for (const [name, listener] of listeners) processRef.removeListener(name, listener);
      if (received === undefined) for (const stream of streams) stream.removeListener("error", outputGone);
      // hench ends itself with one of these three, once it has cleaned up.
      if (signal && !SIGNALS.includes(signal)) write(NOT_CLEANED_UP);
      resolve();
    });
  });

  return {
    ended,
    stop: () => {
      if (received === undefined) onSignal("SIGTERM");
      return ended;
    },
    exitCode: () => (received === undefined ? undefined : SIGNAL_EXIT_CODES[received]),
  };
}
