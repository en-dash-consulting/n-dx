/**
 * `hench run --keep-unsaved` as a whole: what a signal does to it, and that it
 * ends with the index and the copy settled before it gives back its lock.
 *
 * @module hench/cli/commands/keep-unsaved-invocation
 */

import { existsSync, writeSync } from "node:fs";
import { endKeepUnsaved, isKeepUnsavedOpen, KeepUnsavedRefusal } from "../../agent/lifecycle/keep-unsaved-start.js";
import { CarefulStop } from "../../process/careful-stop.js";
import { RunInterruptedError } from "../../process/run-interrupt.js";
import { CLI_ERROR_CODES } from "../../prd/llm-gateway.js";
import { realIndexPath } from "../../process/scratch-index.js";
import { formatNotCleanedUp } from "../../process/unsaved-messages.js";
import { CLIError } from "../errors.js";

/** Straight to stderr, for the last moment of the process. Never throws: the terminal can be gone. */
function sayLast(text: string): void {
  try {
    writeSync(2, `${text}\n`);
  } catch {
    // Nobody is there to read it.
  }
}

/**
 * Run `invocation`. A signal that comes before its first run or after its last
 * one ends the process with that signal, once everything is settled.
 *
 * @param release Gives back the process lock, which is held until the copy is settled.
 */
export async function runKeepingUnsaved(
  dir: string,
  invocation: () => Promise<void>,
  release: () => Promise<void> | undefined,
): Promise<void> {
  // Outside a repository there is none, and the invocation says so.
  const index = await realIndexPath(dir).catch(() => undefined);
  const stop = new CarefulStop({
    cleanUp: () => endKeepUnsaved(dir),
    isLeft: () => isKeepUnsavedOpen(dir),
    sayLeft: () => sayLast(formatNotCleanedUp(dir)),
    isIndexLocked: () => index !== undefined && existsSync(`${index}.lock`),
  });
  let isInterrupted = false;
  try {
    await stop.until(invocation());
  } catch (err) {
    // n-dx could not be sure of the person's files.
    // Its code is how the dashboard tells a full disk from the rest.
    if (err instanceof KeepUnsavedRefusal) {
      throw new CLIError(err.message, undefined, err.code === "unsaved-no-room" ? CLI_ERROR_CODES.UNSAVED_NO_ROOM : undefined);
    }
    if (!(err instanceof RunInterruptedError)) throw err;
    isInterrupted = true;
  } finally {
    await endKeepUnsaved(dir);
    await release();
    stop.dispose();
  }
  if (isInterrupted) await stop.endWithSignal();
}
