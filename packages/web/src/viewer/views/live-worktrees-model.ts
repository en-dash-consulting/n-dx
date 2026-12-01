/**
 * Reading `GET /api/worktrees` for the Live page's worktree list: row order,
 * the last-activity label, which rows may be deleted, the one confirmation a
 * delete asks, and the notice its answer becomes.
 *
 * Pure, so the rules are tested without rendering. `live-worktrees.ts` lays
 * them out; the server (`routes-worktrees.ts`, `removalRefusal`) re-checks
 * every refusal here against a fresh read, so this copy only decides what the
 * page offers.
 *
 * @module web/viewer/views/live-worktrees-model
 */

import type { WorktreeEntry } from "../hooks/index.js";
import { formatSince } from "../utils/format.js";

/** A worktree's display name: its branch, else its directory name. */
export function worktreeName(entry: Pick<WorktreeEntry, "branch" | "path">): string {
  return entry.branch ?? entry.path.split(/[\\/]/).filter(Boolean).pop() ?? entry.path;
}

/**
 * Why this row offers no Delete, or null when it does. Mirrors the server's
 * refusals that the list can already see.
 */
export function deleteBlock(entry: WorktreeEntry): string | null {
  if (entry.isAnchor) return "The main checkout cannot be deleted";
  if (entry.bare) return "A bare repository entry cannot be deleted";
  if (entry.isServed) return "This dashboard is serving this worktree";
  if (entry.runs.running > 0) return "A task is running in this worktree";
  return null;
}

/** The main checkout first, then most recently worked in; never-worked last. */
export function sortWorktrees(entries: readonly WorktreeEntry[]): WorktreeEntry[] {
  const at = (e: WorktreeEntry): number => {
    const t = e.lastActivity ? Date.parse(e.lastActivity.at) : NaN;
    return Number.isFinite(t) ? t : -Infinity;
  };
  return [...entries].sort((a, b) =>
    Number(b.isAnchor) - Number(a.isAnchor) || at(b) - at(a) || a.path.localeCompare(b.path));
}

/** "Working now", "Last work 3h ago · git", or "No recorded work". */
export function lastActivityLabel(entry: WorktreeEntry): string {
  if (entry.runs.running > 0) return "Working now";
  const since = entry.lastActivity ? formatSince(entry.lastActivity.at) : null;
  if (!entry.lastActivity || since === null) return "No recorded work";
  return `Last work ${since} · ${entry.lastActivity.source === "run" ? "hench run" : "git"}`;
}

/**
 * The single confirmation a delete asks — one worktree or many, the same
 * question once. It says the deletion is permanent, names what goes, and
 * what stays (the branch).
 */
export function deletePrompt(entries: readonly WorktreeEntry[]): string {
  const one = entries.length === 1;
  const dirty = entries.reduce((n, e) => n + (e.dirtyFiles ?? 0), 0);
  const lost = dirty > 0
    ? ` ${dirty} uncommitted ${dirty === 1 ? "change is" : "changes are"} lost with ${one ? "it" : "them"}.`
    : "";
  const head = one
    ? `Permanently delete the worktree ${worktreeName(entries[0])}?\n${entries[0].path}`
    : `Permanently delete these ${entries.length} worktrees?\n${entries.map((e) => `• ${worktreeName(e)} — ${e.path}`).join("\n")}`;
  const files = one ? "Its working files are" : "Their working files are";
  const kept = one ? "Its branch and commits are kept." : "Their branches and commits are kept.";
  return `${head}\n\n${files} deleted from disk and cannot be recovered.${lost} ${kept}`;
}

/** Mirrors WorktreeRemovalResult in server/routes-worktrees.ts. */
export interface WorktreeRemovalResult {
  path: string;
  branch: string | null;
  removed: boolean;
  refused: boolean;
  error: string | null;
}

/** "Deleted 2 worktrees · 1 not deleted"; the per-row reasons sit on the rows. */
export function removalNotice(results: readonly WorktreeRemovalResult[]): string {
  const removed = results.filter((r) => r.removed).length;
  const failed = results.length - removed;
  const parts: string[] = [];
  if (removed > 0) parts.push(`Deleted ${removed} ${removed === 1 ? "worktree" : "worktrees"}`);
  if (failed > 0) parts.push(`${failed} not deleted`);
  return parts.join(" · ") || "Nothing deleted";
}
