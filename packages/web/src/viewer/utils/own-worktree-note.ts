/**
 * The line under a planned lane that must run in a worktree of its own, in
 * hench's wording. Live's Ready next and the Sidecar run-plan card both show it.
 * The viewer's gateway is at its export cap, so this mirrors `OWN_WORKTREE_NOTE`,
 * `WORKTREE_LANE_NOTE` and `laneWorktreeNote` in `shared/queue-plan.ts` (which
 * the Guide packet uses); a unit test holds them equal.
 */

import type { PlannedLane } from "../external.js";

export const OWN_WORKTREE_NOTE =
  "Run this track in its own worktree: its command targets the current checkout, and two runs in one checkout collide.";

export const WORKTREE_LANE_NOTE =
  "Runs in a worktree of its own, which its command creates or reuses, so it can start beside the other tracks.";

/** The line under a lane that must run in a worktree of its own; null for a lane that runs here. */
export function laneWorktreeNote(lane: Pick<PlannedLane, "ownWorktree" | "worktree">): string | null {
  if (!lane.ownWorktree) return null;
  return lane.worktree ? WORKTREE_LANE_NOTE : OWN_WORKTREE_NOTE;
}
