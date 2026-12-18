/**
 * The hub's update hold, as this project server sees it.
 *
 * The hub gates only `POST /api/hench/execute`; while it holds new work for an
 * update, the work it does not see — an epic-by-epic start or resume, the
 * dashboard's background commands, Sidecar commands, rex's analyze job — is
 * refused here, from the hold file the hub gives this server in
 * `NDX_UPDATE_HOLD_FILE` (llm-client `update-hold.ts`). A server started
 * outside the hub has no such file and is never held.
 *
 * The path is taken out of the environment once, at startup
 * ({@link takeUpdateHoldFile}), so nothing this server spawns inherits it.
 * Only the runs that resume where they stopped — dashboard executions and
 * epic-by-epic — are given it, with a fresh outcome file each
 * ({@link holdableRun}); self-heal, Sidecar commands and the rest never stop
 * for a hold, because nothing would resume them.
 *
 * @module web/server/update-hold
 */

import type { ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { readUpdateHold, RUN_OUTCOME_ENV, takeHeldForUpdateOutcome, UPDATE_HOLD_ENV } from "@n-dx/llm-client";
import { errorResponse } from "./response-utils.js";

/** What a refused start says; the dashboard shows it as given. */
export const UPDATE_PAUSED_MESSAGE =
  "New work is paused for an update. It can start again once the update is installed.";

let holdFile: string | null = null;

/**
 * Take the hold file's path out of `env` and keep it here. Called once at
 * startup, before anything is spawned; a later call replaces it (tests).
 */
export function takeUpdateHoldFile(env: NodeJS.ProcessEnv = process.env): void {
  const path = env[UPDATE_HOLD_ENV];
  delete env[UPDATE_HOLD_ENV];
  holdFile = path ? path : null;
}

/** Whether the hub holds new work now. Read each call: the file comes and goes. */
export function heldForUpdate(): boolean {
  return readUpdateHold(holdFile) !== null;
}

/** Answer 503 with {@link UPDATE_PAUSED_MESSAGE} while held; true when it did. */
export function refuseWhileHeldForUpdate(res: ServerResponse): boolean {
  if (!heldForUpdate()) return false;
  errorResponse(res, 503, UPDATE_PAUSED_MESSAGE);
  return true;
}

/** A run that stops between tasks for a hold: what to add to its env, and its outcome once it exits. */
export interface HoldableRun {
  env: Record<string, string>;
  /** Read and remove the run's outcome file, after exit: what is left when it stopped for a hold, else null. Idempotent. */
  takeOutcome(): { remaining: number | null } | null;
}

/**
 * The hold file and a fresh outcome file for one run this server spawns to
 * resume after an update. Empty on a server the hub gave no hold file. The
 * outcome file sits beside the hold file, in the owner-only ndx home.
 */
export function holdableRun(): HoldableRun {
  if (!holdFile) return { env: {}, takeOutcome: () => null };
  const outcomeFile = join(dirname(holdFile), "run-outcomes", `${randomUUID()}.json`);
  return {
    env: { [UPDATE_HOLD_ENV]: holdFile, [RUN_OUTCOME_ENV]: outcomeFile },
    takeOutcome: () => takeHeldForUpdateOutcome(outcomeFile),
  };
}
