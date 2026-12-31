/**
 * The process group a project's command leads: whether anything is left of it,
 * and ending it when only its number is known. Used by `run-keeper.ts`, and by
 * `run-slot.ts` for what a keeper that was killed left behind.
 *
 * A group's number is not given to another process while the group has members,
 * so each signal is sent only right after somebody was found in it. What left
 * the group on purpose (a daemon) is not found.
 *
 * Windows has no groups. There this goes by the command itself, and `taskkill`
 * ends what it leads to.
 *
 * @module web/server/run-group
 */

import { terminateTreeByPidSync } from "@n-dx/llm-client";

/** How long a group has to end after it was asked, and again after it was forced. */
const GRACE_MS = 5_000;
const LOOK_MS = 50;

/** Whether the group `pid` led has anybody in it. Never on Windows. */
export function groupHasMembers(pid: number): boolean {
  return responds(-pid);
}

function responds(target: number): boolean {
  try {
    process.kill(target, 0);
    return true;
  } catch {
    // Nobody is there, or this is Windows and a group was asked for.
    return false;
  }
}

/** Ask the group to end, wait, then force it and wait again. False when something is still there. */
export async function endGroup(pid: number): Promise<boolean> {
  const target = process.platform === "win32" ? pid : -pid;
  if (!responds(target)) return true;
  terminateTreeByPidSync(pid);
  if (await goneInTime(target)) return true;
  try {
    process.kill(target, "SIGKILL");
  } catch {
    // It ended just now, or it may not be ended. The wait tells which.
  }
  return goneInTime(target);
}

async function goneInTime(target: number): Promise<boolean> {
  for (const until = Date.now() + GRACE_MS; Date.now() < until;) {
    if (!responds(target)) return true;
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  }
  return !responds(target);
}
