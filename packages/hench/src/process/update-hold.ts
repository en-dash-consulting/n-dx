/**
 * Stop a multi-task run between two tasks while the hub holds new work for
 * an update.
 *
 * The desktop app asks the hub to hold before it replaces n-dx; a dashboard
 * `--loop`, `--iterations` or `--epic-by-epic` run would otherwise keep the
 * update waiting for its whole length. The project server that spawned the run
 * names the hub's hold file in `NDX_UPDATE_HOLD_FILE` (llm-client
 * `update-hold.ts`); a run from a terminal has no such variable and never
 * stops here.
 *
 * Checked only between tasks — after the previous task's commit and claim
 * release, before the next is selected — so no task is ever cut off. A hold
 * ends the process rather than waiting it out, because the files it runs from
 * are about to be replaced: the project server reads the outcome line and
 * the hub starts what is left once the update is done.
 *
 * @module hench/process/update-hold
 */

import { UPDATE_HOLD_ENV, heldForUpdateOutcome, readUpdateHold } from "../prd/llm-gateway.js";

let holdFile: string | null = null;

/** What a run that stops for a hold prints: a line for people, and the outcome for its server. */
export interface UpdateHoldStop {
  message: string;
  outcome: string;
}

/**
 * Take the hold file's path out of the environment, once, at the start of a
 * run. Removed from `env` so the vendor CLI, the test gate and anything else
 * the run spawns do not inherit it: only this process stops for a hold.
 */
export function takeUpdateHoldFile(env: NodeJS.ProcessEnv = process.env): void {
  const path = env[UPDATE_HOLD_ENV];
  delete env[UPDATE_HOLD_ENV];
  holdFile = path ? path : null;
}

/**
 * At a boundary between tasks: null when no hold is in force; otherwise what
 * to print — that the run stopped for an update and how much is left, and the
 * machine-readable outcome. The caller prints both and ends its loop without
 * touching the exit code.
 *
 * @param remaining Tasks of a fixed count still to run, or null for a run with no count.
 */
export function updateHoldStop(remaining: number | null, now = Date.now()): UpdateHoldStop | null {
  if (readUpdateHold(holdFile, now) === null) return null;
  const left = remaining === null
    ? "the rest of the loop starts again"
    : `${remaining} task${remaining === 1 ? "" : "s"} left start again`;
  return {
    message: `\nStopped for an update before the next task: ${left} once it is installed.`,
    outcome: heldForUpdateOutcome(remaining),
  };
}
