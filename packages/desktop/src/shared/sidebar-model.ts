/**
 * The Repositories section of the sidebar, built from the hub's answers.
 *
 * Inputs are untrusted JSON: `GET /api/hub/projects` (`{ projects: ProjectView[] }`,
 * packages/web/src/hub/project-view.ts) and, per project, `GET /p/<id>/api/workspaces`
 * (`{ anchor, workspaces: WorkspaceSummary[] }`, packages/web/src/server/
 * routes-workspaces.ts). The workspaces answer is read rather than `/api/live`
 * or `/api/worktrees` because it is the project server's in-memory registry:
 * keys included, no `git status` per worktree, no run scan.
 *
 * An unreachable project stays in the list marked unavailable; one bad entry
 * never empties the sidebar.
 */

import type { Selection } from "./addresses.js";

/** One registered project, reduced to what the sidebar shows. */
export interface HubProject {
  id: string;
  name: string;
  repoRoot: string;
  /** Worktree roots registered under the project, `repoRoot` included. */
  worktrees: string[];
  /** The hub supervisor's `ChildState`: starting, healthy, unreachable, stopped. */
  state: string;
}

export interface Workspace {
  key: string;
  path: string;
  branch: string | null;
  isAnchor: boolean;
}

/** A project's workspaces, or `null` when its server did not answer. */
export type WorkspacesByProject = ReadonlyMap<string, readonly Workspace[] | null>;

export type RepoStatus = "reachable" | "starting" | "unavailable";

export interface SidebarWorktree {
  key: string;
  /** Branch, else directory name. */
  label: string;
  isAnchor: boolean;
  selected: boolean;
}

export interface SidebarRepo {
  id: string;
  name: string;
  status: RepoStatus;
  statusLabel: string;
  selected: boolean;
  /** Listed only for the selected repository, anchor first. */
  worktrees: SidebarWorktree[];
}

const STATUS_LABEL: Record<RepoStatus, string> = {
  reachable: "Running",
  starting: "Starting",
  unavailable: "Unavailable",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/** The project list from `GET /api/hub/projects`, or null when the answer is not one. */
export function parseProjectsAnswer(body: unknown): HubProject[] | null {
  if (!isRecord(body) || !Array.isArray(body.projects)) return null;
  const projects: HubProject[] = [];
  for (const entry of body.projects) {
    if (!isRecord(entry) || !nonEmptyString(entry.id)) continue;
    const status = isRecord(entry.status) ? entry.status : {};
    projects.push({
      id: entry.id,
      name: nonEmptyString(entry.name) ? entry.name : entry.id,
      repoRoot: typeof entry.repoRoot === "string" ? entry.repoRoot : "",
      worktrees: Array.isArray(entry.worktrees) ? entry.worktrees.filter((w): w is string => typeof w === "string") : [],
      state: typeof status.state === "string" ? status.state : "stopped",
    });
  }
  return projects;
}

/** The workspace list from `GET /p/<id>/api/workspaces`, or null when the answer is not one. */
export function parseWorkspacesAnswer(body: unknown): Workspace[] | null {
  if (!isRecord(body) || !Array.isArray(body.workspaces)) return null;
  const anchor = typeof body.anchor === "string" ? body.anchor : null;
  const workspaces: Workspace[] = [];
  for (const entry of body.workspaces) {
    if (!isRecord(entry) || !nonEmptyString(entry.key)) continue;
    workspaces.push({
      key: entry.key,
      path: typeof entry.path === "string" ? entry.path : "",
      branch: nonEmptyString(entry.branch) ? entry.branch : null,
      isAnchor: entry.isAnchor === true || entry.key === anchor,
    });
  }
  return workspaces;
}

function lastSegment(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function repoStatus(project: HubProject, workspaces: readonly Workspace[] | null | undefined): RepoStatus {
  if (project.state === "starting") return "starting";
  if (project.state !== "healthy") return "unavailable";
  // Healthy to the hub but silent to us: its server is not answering now.
  return workspaces === null ? "unavailable" : "reachable";
}

export function buildSidebar(
  projects: readonly HubProject[],
  workspaces: WorkspacesByProject,
  selection: Selection | null,
): SidebarRepo[] {
  return [...projects]
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((project) => {
      const known = workspaces.get(project.id);
      const status = repoStatus(project, known);
      const selected = selection?.projectId === project.id;
      const listed = selected && known ? [...known].sort((a, b) => Number(b.isAnchor) - Number(a.isAnchor)) : [];
      return {
        id: project.id,
        name: project.name,
        status,
        statusLabel: STATUS_LABEL[status],
        selected,
        worktrees: listed.map((w) => ({
          key: w.key,
          label: w.branch ?? lastSegment(w.path),
          isAnchor: w.isAnchor,
          selected: selection?.worktreeKey === null ? w.isAnchor : w.key === selection?.worktreeKey,
        })),
      };
    });
}

/**
 * The selection to show, given what the hub now lists. A remembered repository
 * that is still registered is kept even while unavailable; one that is gone
 * falls back to the first reachable repository. A worktree key the project no
 * longer has falls back to its anchor.
 */
export function reconcileSelection(
  selection: Selection | null,
  projects: readonly HubProject[],
  workspaces: WorkspacesByProject,
): Selection | null {
  if (selection && projects.some((p) => p.id === selection.projectId)) {
    const known = workspaces.get(selection.projectId);
    if (selection.worktreeKey !== null && known) {
      const match = known.find((w) => w.key === selection.worktreeKey);
      if (!match || match.isAnchor) return { projectId: selection.projectId, worktreeKey: null };
    }
    return selection;
  }
  const ordered = [...projects].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const first = ordered.find((p) => repoStatus(p, workspaces.get(p.id)) === "reachable") ?? ordered[0];
  return first ? { projectId: first.id, worktreeKey: null } : null;
}

/** The registered project serving `dir` (its repository root or one of its worktrees), if any. */
export function projectForDirectory(projects: readonly HubProject[], dir: string): HubProject | null {
  return projects.find((p) => p.repoRoot === dir || p.worktrees.includes(dir)) ?? null;
}
