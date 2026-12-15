/**
 * The hub's update hold, as this project server sees it.
 *
 * The hub gates only `POST /api/hench/execute`; while it holds new work for an
 * update, the work it does not see — an epic-by-epic start or resume, the
 * dashboard's background commands, rex's analyze job — is refused here, from
 * the same hold file the hub gives this server in `NDX_UPDATE_HOLD_FILE` and
 * this server's runs read between tasks (llm-client `update-hold.ts`). A
 * server started outside the hub has no such file and is never held.
 *
 * @module web/server/update-hold
 */

import type { ServerResponse } from "node:http";
import { readUpdateHold, UPDATE_HOLD_ENV } from "@n-dx/llm-client";
import { errorResponse } from "./response-utils.js";

/** What a refused start says; the dashboard shows it as given. */
export const UPDATE_PAUSED_MESSAGE =
  "New work is paused for an update. It can start again once the update is installed.";

/** Whether the hub holds new work now. Read each call: the file comes and goes. */
export function heldForUpdate(env: NodeJS.ProcessEnv = process.env): boolean {
  return readUpdateHold(env[UPDATE_HOLD_ENV]) !== null;
}

/** Answer 503 with {@link UPDATE_PAUSED_MESSAGE} while held; true when it did. */
export function refuseWhileHeldForUpdate(res: ServerResponse): boolean {
  if (!heldForUpdate()) return false;
  errorResponse(res, 503, UPDATE_PAUSED_MESSAGE);
  return true;
}
