/**
 * What the app remembers between launches, in `<userData>/desktop-state.json`:
 * the last repository and worktree, whether the sidebar was open, the `ndx`
 * the user chose, whether the app checks for updates on its own and how it
 * installs them, whether a hub stopped for an update is to be started, whether
 * projects open in the new look, and whether that look may notify.
 * Nothing credential-shaped is ever written here.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";

import type { Selection } from "../shared/addresses.js";
import { isGrouping } from "../shared/ipc.js";
import type { Grouping } from "../shared/monitor-model.js";
import { isInstallMode, type InstallMode } from "../shared/quiet-update.js";
import { isPort } from "./home.js";

export interface Prefs {
  sidebarOpen: boolean;
  selection: Selection | null;
  /** All runs' grouping. */
  grouping: Grouping;
  /** The `ndx` picked with "Choose ndx…": an absolute path, or null. */
  ndxBin: string | null;
  /** Automatic update checks (packaged builds only); "Check for Updates…" works either way. */
  updateChecks: boolean;
  /** "Install updates": automatically when agents are quiet, or ask first (the Mac). */
  installUpdates: InstallMode;
  /** The hub was stopped for an update: the next launch runs `ndx hub start`, which brings back its queue. */
  resumeHub: boolean;
  /** The port that hub was stopped on, where its hand-over waits; null for the configured one (and in files from before it was kept). */
  resumeHubPort: number | null;
  /** "New look (preview)": projects open on their new pages instead of the dashboard. */
  newLook: boolean;
  /** "Notifications" in the new look: say when a build is ready or needs somebody. */
  notifications: boolean;
}

export const DEFAULT_PREFS: Prefs = { sidebarOpen: true, selection: null, grouping: "status", ndxBin: null, updateChecks: true, installUpdates: "auto", resumeHub: false, resumeHubPort: null, newLook: false, notifications: true };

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
    installUpdates: isInstallMode(raw.installUpdates) ? raw.installUpdates : DEFAULT_PREFS.installUpdates,
    resumeHub: raw.resumeHub === true,
    resumeHubPort: raw.resumeHub === true && isPort(raw.resumeHubPort) ? raw.resumeHubPort : null,
    newLook: raw.newLook === true,
    notifications: typeof raw.notifications === "boolean" ? raw.notifications : DEFAULT_PREFS.notifications,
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
