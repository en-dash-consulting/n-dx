/**
 * What the app remembers between launches, in `<userData>/desktop-state.json`:
 * the last repository and worktree, and whether the sidebar was open.
 * Nothing credential-shaped is ever written here.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { Selection } from "../shared/addresses.js";

export interface Prefs {
  sidebarOpen: boolean;
  selection: Selection | null;
}

export const DEFAULT_PREFS: Prefs = { sidebarOpen: true, selection: null };

export function parsePrefs(value: unknown): Prefs {
  if (typeof value !== "object" || value === null) return { ...DEFAULT_PREFS };
  const raw = value as Record<string, unknown>;
  const sel = raw.selection as Record<string, unknown> | null | undefined;
  const selection =
    sel && typeof sel === "object" && typeof sel.projectId === "string" && sel.projectId
      ? { projectId: sel.projectId, worktreeKey: typeof sel.worktreeKey === "string" && sel.worktreeKey ? sel.worktreeKey : null }
      : null;
  return { sidebarOpen: typeof raw.sidebarOpen === "boolean" ? raw.sidebarOpen : DEFAULT_PREFS.sidebarOpen, selection };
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
