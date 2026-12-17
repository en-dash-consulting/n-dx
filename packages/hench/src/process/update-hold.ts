/**
 * Stop a multi-task run between two tasks while the hub holds new work for
 * an update.
 *
 * The desktop app asks the hub to hold before it replaces n-dx; a dashboard
 * `--loop`, `--iterations` or `--epic-by-epic` run would otherwise keep the
 * update waiting for its whole length. The project server that spawned the run
 * names the hub's hold file in `NDX_UPDATE_HOLD_FILE` and a fresh outcome file
 * in `NDX_RUN_OUTCOME_FILE` (llm-client `update-hold.ts`); a run from a
 * terminal has neither and never stops here.
 *
 * Checked only between tasks — after the previous task's commit and claim
 * release, before the next is selected — so no task is ever cut off. A hold
 * ends the process rather than waiting it out, because the files it runs from
 * are about to be replaced: the outcome goes to the outcome file, never stdout
 * (which carries the agent's text), and the hub starts what is left once the
 * update is done.
 *
 * @module hench/process/update-hold
 */

import { RUN_OUTCOME_ENV, UPDATE_HOLD_ENV, readUpdateHold, writeHeldForUpdateOutcome } from "../prd/llm-gateway.js";

let holdFile: string | null = null;
let outcomeFile: string | null = null;

/**
 * Take the hold and outcome files' paths out of the environment, once, at the
 * start of a run. Removed from `env` so the vendor CLI, the test gate and
 * anything else the run spawns do not inherit them: only this process stops
 * for a hold.
 */
export function takeUpdateHoldFile(env: NodeJS.ProcessEnv = process.env): void {
  const hold = env[UPDATE_HOLD_ENV];
  const outcome = env[RUN_OUTCOME_ENV];
  delete env[UPDATE_HOLD_ENV];
  delete env[RUN_OUTCOME_ENV];
  holdFile = hold ? hold : null;
  outcomeFile = outcome ? outcome : null;
}

/**
 * At a boundary between tasks: null when no hold is in force; otherwise the
 * outcome is recorded for the project server and this returns the line to
 * print for people — that the run stopped for an update and how much is left.
 * The caller prints it and ends its loop without touching the exit code.
 *
 * A run with no outcome file never stops: its server could not tell the stop
 * from a finished run, and the rest of the run would be lost.
 *
 * @param remaining Tasks of a fixed count still to run, or null for a run with no count.
 */
export function updateHoldStop(remaining: number | null, now = Date.now()): string | null {
  if (!outcomeFile || readUpdateHold(holdFile, now) === null) return null;
  writeHeldForUpdateOutcome(outcomeFile, remaining);
  const left = remaining === null
    ? "the rest of the loop starts again"
    : `${remaining} task${remaining === 1 ? "" : "s"} left start again`;
  return `\nStopped for an update before the next task: ${left} once it is installed.`;
}
