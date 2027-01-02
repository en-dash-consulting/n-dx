/**
 * The contract between the main process and the two preloads.
 *
 * Sandboxed preloads cannot `require` a sibling module, so each preload
 * restates the channel names it uses; tests/unit/preload-parity.test.ts holds
 * them to the constants here. Nothing in this contract carries the token, a
 * nonce or a credentialed URL.
 */

import type { RunTarget, Selection } from "./addresses.js";
import { GROUPINGS, type Grouping, type MonitorModel } from "./monitor-model.js";
import type { UpdateStatus } from "./quiet-update.js";
import type { SetupNotice } from "./setup-model.js";
import type { SidebarRepo } from "./sidebar-model.js";

export const IPC = {
  /** shell → main (invoke): the current {@link ShellState}. */
  getState: "ndx-desktop:get-state",
  /** shell → main (send): one {@link ShellCommand}. */
  command: "ndx-desktop:command",
  /** main → shell: a new {@link ShellState}. */
  state: "ndx-desktop:state",
  /** dashboard → main (send): the dashboard's resolved theme, "light" or "dark". */
  dashboardTheme: "ndx-desktop:dashboard-theme",
  /** dashboard → main (send): whether something in the page lies over what its address names, true or false. */
  pageCovered: "ndx-desktop:page-covered",
  /** main → dashboard: show the page itself again. */
  uncoverPage: "ndx-desktop:uncover-page",
} as const;

export type Theme = "light" | "dark";

/** The Workspace section's entries: the global monitor's views. */
export const WORKSPACE_SECTIONS = ["overview", "all-runs", "attention", "queue"] as const;
export type WorkspaceSection = (typeof WORKSPACE_SECTIONS)[number];

export const WORKSPACE_SECTION_LABELS: Record<WorkspaceSection, string> = {
  overview: "Overview",
  "all-runs": "All runs",
  attention: "Attention",
  queue: "Queue",
};

export type Connection =
  | { kind: "connecting" }
  /** `ndx start` was spawned for this directory, or (null) `ndx hub start` after an update; waiting for the hub to answer. */
  | { kind: "starting"; projectDir: string | null }
  /** `warning`: the hub is older than the app supports (it stays usable), else null. */
  | { kind: "connected"; port: number; warning: string | null }
  /** No usable hub: what is missing and the one next step. */
  | { kind: "disconnected"; notice: SetupNotice };

/** What the main area shows: the dashboard view, or a shell-rendered Workspace view. */
export type MainView = { kind: "dashboard" } | { kind: "section"; section: WorkspaceSection };

export interface ShellState {
  connection: Connection;
  sidebarOpen: boolean;
  view: MainView;
  repositories: SidebarRepo[];
  selection: Selection | null;
  /** The dashboard view is laid over the main area; otherwise the shell draws it. */
  dashboardVisible: boolean;
  /** That view shows the new pages and covers the whole window, the shell's strip and sidebar included. */
  pageFills: boolean;
  theme: Theme;
  canGoBack: boolean;
  canGoForward: boolean;
  /** The machine-wide monitor, refreshed while connected. Read-only. */
  monitor: MonitorModel;
  /** All runs' grouping, remembered between launches. */
  grouping: Grouping;
  /** An app update in progress ("Update ready. Waiting for 2 tasks to finish."), or null. */
  update: UpdateStatus | null;
}

export type ShellCommand =
  | { type: "select-repo"; projectId: string }
  | { type: "select-worktree"; projectId: string; worktreeKey: string | null }
  | { type: "select-section"; section: WorkspaceSection }
  /** Open a monitor row in its project's dashboard; Back returns to the monitor. */
  | ({ type: "open-run" } & RunTarget)
  | { type: "set-grouping"; grouping: Grouping }
  | { type: "toggle-sidebar" }
  | { type: "back" }
  | { type: "forward" }
  | { type: "retry" }
  /** Main asks for the folder itself; the renderer never names a path. */
  | { type: "start-hub" }
  /** Main opens a file picker for the `ndx` binary. */
  | { type: "choose-ndx" }
  /** Install the update once quiet without asking; never stops a running task. */
  | { type: "update-now" }
  /** Let the queue go; not asked again for this version until tomorrow. */
  | { type: "update-later" };

/** What the shell preload exposes as `window.ndxDesktop`. */
export interface ShellApi {
  getState(): Promise<ShellState>;
  send(command: ShellCommand): void;
  /** Returns an unsubscribe function. */
  onState(listener: (state: ShellState) => void): () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isSection(value: unknown): value is WorkspaceSection {
  return typeof value === "string" && (WORKSPACE_SECTIONS as readonly string[]).includes(value);
}

function optionalId(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length > 0);
}

export function isGrouping(value: unknown): value is Grouping {
  return typeof value === "string" && (GROUPINGS as readonly string[]).includes(value);
}

/** A command from the renderer, validated field by field; null when malformed. */
export function parseShellCommand(value: unknown): ShellCommand | null {
  if (!isRecord(value) || typeof value.type !== "string") return null;
  switch (value.type) {
    case "select-repo":
      return typeof value.projectId === "string" && value.projectId ? { type: value.type, projectId: value.projectId } : null;
    case "select-worktree":
      if (typeof value.projectId !== "string" || !value.projectId) return null;
      if (value.worktreeKey !== null && (typeof value.worktreeKey !== "string" || !value.worktreeKey)) return null;
      return { type: value.type, projectId: value.projectId, worktreeKey: value.worktreeKey };
    case "select-section":
      return isSection(value.section) ? { type: value.type, section: value.section } : null;
    case "open-run": {
      if (typeof value.projectId !== "string" || !value.projectId) return null;
      const { worktreeKey, taskId, runId } = value;
      if (!optionalId(worktreeKey) || !optionalId(taskId) || !optionalId(runId)) return null;
      return { type: value.type, projectId: value.projectId, worktreeKey, taskId, runId };
    }
    case "set-grouping":
      return isGrouping(value.grouping) ? { type: value.type, grouping: value.grouping } : null;
    case "toggle-sidebar":
    case "back":
    case "forward":
    case "retry":
    case "start-hub":
    case "choose-ndx":
    case "update-now":
    case "update-later":
      return { type: value.type };
    default:
      return null;
  }
}

export function parseTheme(value: unknown): Theme | null {
  return value === "light" || value === "dark" ? value : null;
}
