import { describe, expect, it } from "vitest";

import {
  buildSidebar,
  parseProjectsAnswer,
  parseWorkspacesAnswer,
  projectForDirectory,
  reconcileSelection,
  type HubProject,
  type Workspace,
} from "../../src/shared/sidebar-model.js";

/** Shaped like `GET /api/hub/projects` (ProjectView in packages/web/src/hub/project-view.ts). */
const PROJECTS_ANSWER = {
  apiVersion: 1,
  projects: [
    { id: "web", name: "web", repoRoot: "/code/web", worktrees: ["/code/web"], port: 51001, pid: 11, lastSeen: null, ndxBin: "/x", status: { state: "healthy", pid: 11, port: 51001 } },
    { id: "api", name: "api", repoRoot: "/code/api", worktrees: ["/code/api", "/code/api-feat"], port: 51002, pid: 12, lastSeen: null, ndxBin: "/x", status: { state: "healthy" } },
    { id: "old", name: "old", repoRoot: "/code/old", worktrees: ["/code/old"], port: null, pid: null, lastSeen: null, ndxBin: "/x", status: { state: "stopped" } },
    { id: "boot", name: "boot", repoRoot: "/code/boot", worktrees: ["/code/boot"], status: { state: "starting" } },
  ],
};

/** Shaped like `GET /p/api/api/workspaces` (WorkspaceSummary in packages/web/src/server/workspaces.ts). */
const API_WORKSPACES = {
  anchor: "api",
  workspaces: [
    { key: "api-feat", path: "/code/api-feat", branch: "feat/login", isAnchor: false, active: false },
    { key: "api", path: "/code/api", branch: "main", isAnchor: true, active: true },
  ],
};

function fixture() {
  const projects = parseProjectsAnswer(PROJECTS_ANSWER)!;
  const workspaces = new Map<string, Workspace[] | null>([
    ["api", parseWorkspacesAnswer(API_WORKSPACES)!],
    // Healthy to the hub, but its server did not answer us.
    ["web", null],
  ]);
  return { projects, workspaces };
}

describe("parseProjectsAnswer", () => {
  it("keeps what the sidebar needs and drops malformed entries", () => {
    const projects = parseProjectsAnswer({ projects: [...PROJECTS_ANSWER.projects, null, { name: "no id" }, { id: "" }] })!;
    expect(projects.map((p) => p.id)).toEqual(["web", "api", "old", "boot"]);
    expect(projects[1]).toEqual({ id: "api", name: "api", repoRoot: "/code/api", worktrees: ["/code/api", "/code/api-feat"], state: "healthy" });
  });

  it("is null for an answer that is not a project list", () => {
    expect(parseProjectsAnswer(null)).toBeNull();
    expect(parseProjectsAnswer({ error: "nope" })).toBeNull();
  });

  it("names a project by its id when the name is missing", () => {
    expect(parseProjectsAnswer({ projects: [{ id: "x1" }] })![0]).toMatchObject({ name: "x1", state: "stopped" });
  });
});

describe("parseWorkspacesAnswer", () => {
  it("marks the anchor from either the flag or the anchor key", () => {
    const parsed = parseWorkspacesAnswer({ anchor: "a", workspaces: [{ key: "a", path: "/a", branch: null }, { key: "b", path: "/b", branch: "" }] })!;
    expect(parsed).toEqual([
      { key: "a", path: "/a", branch: null, isAnchor: true },
      { key: "b", path: "/b", branch: null, isAnchor: false },
    ]);
    expect(parseWorkspacesAnswer({})).toBeNull();
  });
});

describe("buildSidebar", () => {
  it("lists every repository by name with its status, unreachable ones included", () => {
    const { projects, workspaces } = fixture();
    const repos = buildSidebar(projects, workspaces, null);
    expect(repos.map((r) => [r.id, r.status, r.statusLabel])).toEqual([
      ["api", "reachable", "Running"],
      ["boot", "starting", "Starting"],
      ["old", "unavailable", "Unavailable"],
      ["web", "unavailable", "Unavailable"],
    ]);
    expect(repos.every((r) => !r.selected && r.worktrees.length === 0)).toBe(true);
  });

  it("expands the selected repository, anchor first, labelled by branch", () => {
    const { projects, workspaces } = fixture();
    const api = buildSidebar(projects, workspaces, { projectId: "api", worktreeKey: null }).find((r) => r.id === "api")!;
    expect(api.selected).toBe(true);
    expect(api.worktrees).toEqual([
      { key: "api", label: "main", isAnchor: true, selected: true },
      { key: "api-feat", label: "feat/login", isAnchor: false, selected: false },
    ]);
  });

  it("highlights the selected worktree by key", () => {
    const { projects, workspaces } = fixture();
    const api = buildSidebar(projects, workspaces, { projectId: "api", worktreeKey: "api-feat" }).find((r) => r.id === "api")!;
    expect(api.worktrees.map((w) => [w.key, w.selected])).toEqual([
      ["api", false],
      ["api-feat", true],
    ]);
  });

  it("labels a detached worktree by its directory", () => {
    const projects: HubProject[] = [{ id: "p", name: "p", repoRoot: "/r", worktrees: [], state: "healthy" }];
    const workspaces = new Map([["p", [{ key: "k", path: "/r/wt/detached-1", branch: null, isAnchor: true }]]]);
    expect(buildSidebar(projects, workspaces, { projectId: "p", worktreeKey: null })[0].worktrees[0].label).toBe("detached-1");
  });

  it("treats a healthy project whose workspaces are not fetched yet as reachable", () => {
    const projects: HubProject[] = [{ id: "p", name: "p", repoRoot: "/r", worktrees: [], state: "healthy" }];
    expect(buildSidebar(projects, new Map(), null)[0].status).toBe("reachable");
  });
});

describe("reconcileSelection", () => {
  it("keeps a registered repository even while it is unavailable", () => {
    const { projects, workspaces } = fixture();
    expect(reconcileSelection({ projectId: "web", worktreeKey: null }, projects, workspaces)).toEqual({ projectId: "web", worktreeKey: null });
  });

  it("falls back to the anchor when the worktree is gone or is the anchor", () => {
    const { projects, workspaces } = fixture();
    expect(reconcileSelection({ projectId: "api", worktreeKey: "deleted" }, projects, workspaces)).toEqual({ projectId: "api", worktreeKey: null });
    expect(reconcileSelection({ projectId: "api", worktreeKey: "api" }, projects, workspaces)).toEqual({ projectId: "api", worktreeKey: null });
    expect(reconcileSelection({ projectId: "api", worktreeKey: "api-feat" }, projects, workspaces)).toEqual({ projectId: "api", worktreeKey: "api-feat" });
  });

  it("picks the first reachable repository when the remembered one is unregistered", () => {
    const { projects, workspaces } = fixture();
    expect(reconcileSelection({ projectId: "gone", worktreeKey: "k" }, projects, workspaces)).toEqual({ projectId: "api", worktreeKey: null });
    expect(reconcileSelection(null, projects, workspaces)).toEqual({ projectId: "api", worktreeKey: null });
  });

  it("is null with nothing registered", () => {
    expect(reconcileSelection(null, [], new Map())).toBeNull();
  });
});

describe("projectForDirectory", () => {
  it("matches a repository root or a registered worktree", () => {
    const { projects } = fixture();
    expect(projectForDirectory(projects, "/code/api-feat")?.id).toBe("api");
    expect(projectForDirectory(projects, "/code/web")?.id).toBe("web");
    expect(projectForDirectory(projects, "/code/other")).toBeNull();
  });
});
