/**
 * What the app remembers between launches, in `<userData>/desktop-state.json`:
 * the last repository and worktree, whether the sidebar was open, the `ndx`
 * the user chose, and whether the app checks for updates on its own. Nothing credential-shaped is ever written here.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";

import type { Selection } from "../shared/addresses.js";
import { isGrouping } from "../shared/ipc.js";
import type { Grouping } from "../shared/monitor-model.js";

export interface Prefs {
  sidebarOpen: boolean;
  selection: Selection | null;
  /** All runs' grouping. */
  grouping: Grouping;
  /** The `ndx` picked with "Choose ndx…": an absolute path, or null. */
  ndxBin: string | null;
  /** Automatic update checks (packaged builds only); "Check for Updates…" works either way. */
  updateChecks: boolean;
}

export const DEFAULT_PREFS: Prefs = { sidebarOpen: true, selection: null, grouping: "status", ndxBin: null, updateChecks: true };

export function parsePrefs(value: unknown): Prefs {
  if (typeof value !== "object" || value === null) return { ...DEFAULT_PREFS };
  const raw = value as Record<string, unknown>;
  const sel = raw.selection as Record<string, unknown> | null | undefined;
  const selection =
    sel && typeof sel === "object" && typeof sel.projectId === "string" && sel.projectId
      ? { projectId: sel.projectId, worktreeKey: typeof sel.worktreeKey === "string" && sel.worktreeKey ? sel.worktreeKey : null }
      : null;
  return {
    sidebarOpen: typeof raw.sidebarOpen === "boolean" ? raw.sidebarOpen : DEFAULT_PREFS.sidebarOpen,
    selection,
    grouping: isGrouping(raw.grouping) ? raw.grouping : DEFAULT_PREFS.grouping,
    ndxBin: typeof raw.ndxBin === "string" && isAbsolute(raw.ndxBin) ? raw.ndxBin : null,
    updateChecks: typeof raw.updateChecks === "boolean" ? raw.updateChecks : DEFAULT_PREFS.updateChecks,
  };
}

export function loadPrefs(file: string): Prefs {
  try {
    return parsePrefs(JSON.parse(readFileSync(file, "utf-8")));
  } catch {
    // First launch or an unreadable file: defaults, rewritten on the next change.
    return { ...DEFAULT_PREFS };
  }
}

/** Atomic: a half-written file read at the next launch would lose the selection. */
export function savePrefs(file: string, prefs: Prefs): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(prefs, null, 2)}\n`, "utf-8");
  renameSync(tmp, file);
}
