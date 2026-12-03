/**
 * The dashboard's writes to n-dx's own config, coordinated with a run.
 *
 * A run's config backstop reverts any change to n-dx's config at its next
 * restore point and fails the run, because it cannot tell the user's save from
 * an agent's write. So while a run holds the config (its hold file under
 * `<ndx home>/config-runs/`), a settings save is refused with a 409 that says a run is
 * in progress and to save again after it ends. Nothing is kept to apply later:
 * a save held in the server's memory would be lost on a restart, could fail
 * with nobody told, and was reported as saved while nothing was on disk. Every
 * write that does land is recorded as n-dx's own, so the next run does not
 * refuse to start on it.
 *
 * The hold file decides only whether to refuse. A forged one makes a save
 * refuse; a deleted one lets the save land where the backstop reverts it, as
 * before this gate existed. Neither gets a write accepted.
 *
 * `ndx config` (core's config.js) does not come through here: a terminal save
 * waits for the run in its own process, where Ctrl-C cancels it.
 *
 * @module web/server/config-write-gate
 */

import type { ServerResponse } from "node:http";
import {
  CONFIG_RUN_HOLD_STALE_MS,
  ConfigHeldError,
  configRunHolder,
  writeConfigUnlessHeld,
  type ConfigRunHold,
} from "@n-dx/llm-client";
import { jsonResponse } from "./response-utils.js";

/** The `code` a refused save's 409 body carries, for a client that tells it apart. */
export const CONFIG_HELD_BY_RUN = "config-held-by-run";

/** Thrown by {@link writeOwnConfig} while a run holds n-dx's config; nothing was written. */
export class ConfigHeldByRunError extends Error {
  readonly status = 409;
  constructor(readonly hold: ConfigRunHold) {
    super(
      `A run is in progress (pid ${hold.pid}, started ${hold.startedAt}) and holds n-dx's config, ` +
      "so this save was not made: the run would revert it and fail. Save again after the run ends. " +
      `If no run is in progress, remove ${hold.path}; it is ignored anyway once the run has not touched it for ` +
      `${CONFIG_RUN_HOLD_STALE_MS / 60_000} minutes.`,
    );
    this.name = "ConfigHeldByRunError";
  }
}

/** Throw {@link ConfigHeldByRunError} while a run holds `projectDir`'s config. */
export function refuseWhileRunHoldsConfig(projectDir: string): void {
  const hold = configRunHolder(projectDir);
  if (hold) throw new ConfigHeldByRunError(hold);
}

/**
 * Write n-dx's config as n-dx's own save, or refuse while a run holds it. The
 * hold is checked and the file written under the config write lock a starting
 * run takes for its hold and snapshot, so the save cannot land after a
 * snapshot taken between the check and the write.
 *
 * @param files  Absolute paths the write touches.
 * @throws {ConfigHeldByRunError} while a run holds the config; `write` is not called.
 */
export function writeOwnConfig<T>(projectDir: string, files: readonly string[], write: () => T): T {
  try {
    return writeConfigUnlessHeld(projectDir, files, write);
  } catch (err) {
    if (err instanceof ConfigHeldError) throw new ConfigHeldByRunError(err.hold);
    throw err;
  }
}

/** The 409 body for a save refused because a run holds the config. */
export function configHeldBody(err: ConfigHeldByRunError): Record<string, unknown> {
  return {
    error: err.message,
    code: CONFIG_HELD_BY_RUN,
    run: { pid: err.hold.pid, startedAt: err.hold.startedAt, hold: err.hold.path },
  };
}

/**
 * Answer `err` with its 409 when it is a save refused because a run holds the
 * config. Returns whether it answered, for a route's `catch` to try first.
 */
export function respondIfConfigHeld(res: ServerResponse, err: unknown): boolean {
  if (!(err instanceof ConfigHeldByRunError)) return false;
  jsonResponse(res, 409, configHeldBody(err));
  return true;
}
