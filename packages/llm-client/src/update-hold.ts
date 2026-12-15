/**
 * The hold the hub keeps on new work while n-dx is being updated, as a file.
 *
 * The hub's hold is in memory, and a dashboard loop runs in a process of its
 * own: `ndx work --loop` spawned by a project server. So while held, the hub
 * also keeps `<ndx home>/update-hold.json` (owner-only), naming the hold and
 * its expiry; the project servers pass its path to the runs they spawn in
 * {@link UPDATE_HOLD_ENV}, and hench reads it between tasks. A run started from
 * a terminal never gets the variable, so it never stops for an update.
 *
 * Reading fails open: a missing, expired, unreadable or malformed file is no
 * hold. A hub that crashed mid-hold therefore stops nothing past the expiry
 * it wrote, and a new hub removes whatever an old one left.
 *
 * A run that stops for a hold says so on stdout in one machine-readable line
 * ({@link heldForUpdateOutcome}), which the project server reads back from the
 * run's output, as it does every other outcome of a spawned `ndx work`.
 */

import { readFileSync, rmSync } from "node:fs";
import { writeOwnerOnlyFile } from "./auth-token.js";

/** The environment variable naming the hold file. Set only on runs a project server spawns. */
export const UPDATE_HOLD_ENV = "NDX_UPDATE_HOLD_FILE";

/** The hold file's name in the ndx home. */
export const UPDATE_HOLD_FILENAME = "update-hold.json";

/** What the hold file holds. */
export interface UpdateHold {
  /** Who holds it (the hub's holder, e.g. the desktop app). */
  holder: string;
  reason: string;
  since: string;
  /** When it lapses unless renewed. */
  expiresAt: string;
}

/** Write the hold, owner-only, replacing any earlier one. */
export function writeUpdateHold(path: string, hold: UpdateHold): void {
  writeOwnerOnlyFile(path, `${JSON.stringify(hold)}\n`);
}

/** Remove the hold file; not an error when there is none. */
export function removeUpdateHold(path: string): void {
  rmSync(path, { force: true });
}

/**
 * The hold in `path` while it is in force, else null. No path, no file, an
 * unreadable or malformed one, and one past its expiry are all no hold.
 */
export function readUpdateHold(path: string | null | undefined, now = Date.now()): UpdateHold | null {
  if (!path) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf-8"));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { holder, reason, since, expiresAt } = parsed as Record<string, unknown>;
  if (typeof holder !== "string" || typeof expiresAt !== "string") return null;
  const expires = Date.parse(expiresAt);
  if (!Number.isFinite(expires) || expires <= now) return null;
  return {
    holder,
    reason: typeof reason === "string" ? reason : "",
    since: typeof since === "string" ? since : "",
    expiresAt,
  };
}

/** The marker that opens a run's held-for-update outcome line. */
export const HELD_FOR_UPDATE_MARKER = "NDX_RUN_OUTCOME: held-for-update";

/**
 * The line a run prints when it stopped between tasks for an update:
 * `remaining` is how many tasks of a fixed count are left, or null for a run
 * with no count (`--loop`, `--epic-by-epic`).
 */
export function heldForUpdateOutcome(remaining: number | null): string {
  return `${HELD_FOR_UPDATE_MARKER} remaining=${remaining ?? "loop"}`;
}

/** Read {@link heldForUpdateOutcome}'s line back out of a run's output; null when it has none. */
export function parseHeldForUpdateOutcome(output: string): { remaining: number | null } | null {
  const at = output.lastIndexOf(HELD_FOR_UPDATE_MARKER);
  if (at < 0) return null;
  const match = /^ remaining=(\d+|loop)\b/.exec(output.slice(at + HELD_FOR_UPDATE_MARKER.length));
  if (!match) return null;
  return { remaining: match[1] === "loop" ? null : Number(match[1]) };
}
