/**
 * Worktrees this server is deleting right now.
 *
 * `removeWorktrees` reserves a worktree before it reads the worktree's state
 * and holds the reservation until git has answered; the execute route refuses
 * to start a run in a reserved worktree. Both sides act synchronously on this
 * set, so a start and a delete in one server process cannot pass each other.
 *
 * It is in-process only: a run or server started from a terminal in that
 * worktree does not consult it. The fresh state read each delete makes just
 * before git runs is what covers those.
 */

import { realpathSync } from "node:fs";

const removing = new Map<string, number>();

function keyOf(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/** Reserve a worktree for deletion. Call the returned function when git has answered, whatever the answer. */
export function reserveWorktreeRemoval(path: string): () => void {
  const key = keyOf(path);
  removing.set(key, (removing.get(key) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (removing.get(key) ?? 1) - 1;
    if (left > 0) removing.set(key, left);
    else removing.delete(key);
  };
}

/** Whether this server is deleting the worktree at `path`. */
export function worktreeRemovalInProgress(path: string): boolean {
  return removing.has(keyOf(path));
}
