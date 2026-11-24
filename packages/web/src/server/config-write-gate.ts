/**
 * The dashboard's writes to n-dx's own config, coordinated with a run.
 *
 * A run's config backstop reverts any change to n-dx's config at its next
 * restore point and fails the run, because it cannot tell the user's save from
 * an agent's write. So while a run holds the config (its hold file under
 * hench's `locks/`), a settings save is not written: it waits here, in this
 * server's memory, and is applied when the hold goes. Every write, now or
 * deferred, is recorded as n-dx's own, so the next run does not refuse to
 * start on it.
 *
 * Nothing on disk is read to accept a save: the queue is this process's own,
 * filled only through the authenticated settings routes. The hold file decides
 * only whether to wait; a forged one delays a save, and a deleted one lets the
 * save land where the backstop reverts it, as before this gate existed.
 *
 * @module web/server/config-write-gate
 */

import { configRunHolder, noteOwnConfigWrite } from "@n-dx/llm-client";
import { errorMessage } from "./response-utils.js";

/** How a save went: written now, or waiting for the run that holds the config. */
export type ConfigWriteOutcome = "written" | "deferred";

interface DeferredWrite {
  projectDir: string;
  files: readonly string[];
  apply: () => void;
}

/** How often a deferred save checks whether the run has let go of the config. */
const DEFER_POLL_MS = 2_000;

const deferred: DeferredWrite[] = [];
let timer: ReturnType<typeof setInterval> | null = null;

/**
 * Write n-dx's config, or defer the write while a run holds it.
 *
 * @param files   Absolute paths the write touches.
 * @param now     The write, as computed for the file as it is now.
 * @param later   The write as it should be redone after the run, against the
 *                file as the run leaves it; defaults to `now`.
 */
export function writeOwnConfig(
  projectDir: string,
  files: readonly string[],
  now: () => void,
  later: () => void = now,
): ConfigWriteOutcome {
  const holder = configRunHolder(projectDir);
  if (!holder) {
    noteOwnConfigWrite(projectDir, files, now);
    return "written";
  }
  deferred.push({ projectDir, files: [...files], apply: later });
  console.log(
    `[config] A run (pid ${holder.pid}) holds n-dx's config; this settings save is applied when the run ends.`,
  );
  if (!timer) {
    timer = setInterval(applyDeferredConfigWrites, DEFER_POLL_MS);
    timer.unref?.();
  }
  return "deferred";
}

/**
 * Apply the deferred saves of every project no run holds any more, oldest
 * first. Returns how many were applied. A save that fails is reported and
 * dropped; it does not hold back the ones after it.
 */
export function applyDeferredConfigWrites(): number {
  let applied = 0;
  const held = new Map<string, boolean>();
  for (let i = 0; i < deferred.length; ) {
    const entry = deferred[i];
    let isHeld = held.get(entry.projectDir);
    if (isHeld === undefined) {
      isHeld = configRunHolder(entry.projectDir) !== null;
      held.set(entry.projectDir, isHeld);
    }
    if (isHeld) {
      i += 1;
      continue;
    }
    deferred.splice(i, 1);
    try {
      noteOwnConfigWrite(entry.projectDir, entry.files, entry.apply);
      applied += 1;
    } catch (err) {
      console.error(`[config] A settings save deferred during a run could not be applied: ${errorMessage(err)}`);
    }
  }
  if (deferred.length === 0 && timer) {
    clearInterval(timer);
    timer = null;
  }
  return applied;
}

/** How many saves for `projectDir` are waiting for a run to end. */
export function pendingConfigWrites(projectDir: string): number {
  return deferred.filter((entry) => entry.projectDir === projectDir).length;
}
