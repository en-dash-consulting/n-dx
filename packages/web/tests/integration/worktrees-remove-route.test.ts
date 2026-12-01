/**
 * POST /api/worktrees/remove and the last-activity field of GET /api/worktrees,
 * against a throwaway repository in the OS temp directory.
 *
 * Real git: the route's value is that `git worktree remove` really runs, and
 * that its refusals (main checkout, served worktree, running task) are made
 * against git's own registry. Every worktree here is created and deleted
 * inside the temp repository — nothing touches the repository under test.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { ServerContext } from "../../src/server/types.js";
import {
  clearWorktreesCache,
  handleWorktreesRoute,
  pickLastActivity,
  type WorktreeEntry,
  type WorktreeRemovalResult,
} from "../../src/server/routes-worktrees.js";
import { closeWorktreeRunWatchers } from "../../src/server/routes-hench.js";
import { startRouteTestServer, type RouteTestServer } from "../helpers/server-route-test-support.js";
import { removeTempDir } from "../helpers/temp-dir.js";

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

function ctxFor(projectDir: string): ServerContext {
  return { projectDir, svDir: join(projectDir, ".sourcevision"), rexDir: join(projectDir, ".rex"), dev: false };
}

let tmpRoot: string;
let repo: string;
let server: RouteTestServer | null = null;

function addWorktree(name: string): string {
  const path = join(tmpRoot, name);
  git(repo, "worktree", "add", "--quiet", "-b", name, path);
  return path;
}

async function remove(paths: string[], servedFrom = repo): Promise<{ status: number; results: WorktreeRemovalResult[] }> {
  server = await startRouteTestServer((req, res) => handleWorktreesRoute(req, res, ctxFor(servedFrom)));
  const res = await fetch(`${server.baseUrl}/api/worktrees/remove`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paths }),
  });
  const body = await res.json() as { results: WorktreeRemovalResult[] };
  return { status: res.status, results: body.results };
}

beforeEach(() => {
  clearWorktreesCache();
  closeWorktreeRunWatchers();
  tmpRoot = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-worktrees-remove-")));
  repo = join(tmpRoot, "main");
  mkdirSync(repo);
  git(repo, "init", "--quiet", "--initial-branch=main");
  git(repo, "commit", "--allow-empty", "--quiet", "-m", "root");
});

afterEach(async () => {
  await server?.close();
  server = null;
  closeWorktreeRunWatchers();
  if (tmpRoot) await removeTempDir(tmpRoot);
});

describe("POST /api/worktrees/remove", () => {
  it("removes a linked worktree, keeps its branch, and reports it per worktree", async () => {
    const side = addWorktree("side");
    writeFileSync(join(side, "uncommitted.txt"), "goes with it\n");

    const { status, results } = await remove([side]);

    expect(status).toBe(200);
    expect(results).toEqual([{ path: side, branch: "side", removed: true, refused: false, error: null }]);
    expect(existsSync(side)).toBe(false);
    expect(git(repo, "worktree", "list", "--porcelain")).not.toContain(side);
    expect(git(repo, "branch", "--list", "side")).toContain("side");
  });

  it("refuses the main checkout, a running task and an unknown path, and still removes the rest", async () => {
    const busy = addWorktree("busy");
    const idle = addWorktree("idle");
    mkdirSync(join(busy, ".hench", "runs"), { recursive: true });
    writeFileSync(join(busy, ".hench", "runs", "r1.json"), JSON.stringify({
      id: "r1", status: "running", taskTitle: "Ship it", startedAt: new Date().toISOString(),
    }));

    const { results } = await remove([repo, busy, join(tmpRoot, "nowhere"), idle]);
    const by = new Map(results.map((r) => [r.path, r]));

    expect(by.get(repo)).toMatchObject({ removed: false, refused: true, error: "The main checkout cannot be deleted." });
    expect(by.get(busy)).toMatchObject({ removed: false, refused: true });
    expect(by.get(busy)?.error).toContain("A task is running in this worktree (Ship it)");
    expect(by.get(join(tmpRoot, "nowhere"))).toMatchObject({ removed: false, refused: true, error: "Not a worktree of this repository." });
    expect(by.get(idle)).toMatchObject({ removed: true, error: null });
    expect(existsSync(repo)).toBe(true);
    expect(existsSync(busy)).toBe(true);
    expect(existsSync(idle)).toBe(false);
  });

  it("refuses the worktree the request is served from", async () => {
    const side = addWorktree("side");
    const { results } = await remove([side], side);
    expect(results[0]).toMatchObject({ removed: false, refused: true });
    expect(results[0].error).toContain("This dashboard is serving this worktree");
    expect(existsSync(side)).toBe(true);
  });

  it("reports git's own failure for a locked worktree", async () => {
    const locked = addWorktree("locked");
    git(repo, "worktree", "lock", "--reason", "kept", locked);
    const { results } = await remove([locked]);
    expect(results[0]).toMatchObject({ removed: false, refused: false });
    expect(results[0].error).toMatch(/locked/i);
    expect(existsSync(locked)).toBe(true);
  });

  it("answers 400 for a body with no paths", async () => {
    server = await startRouteTestServer((req, res) => handleWorktreesRoute(req, res, ctxFor(repo)));
    const res = await fetch(`${server.baseUrl}/api/worktrees/remove`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paths: [] }),
    });
    expect(res.status).toBe(400);
  });
});

describe("GET /api/worktrees last activity", () => {
  it("dates each worktree from its HEAD reflog, or a newer hench run", async () => {
    const side = addWorktree("side");
    const future = new Date(Date.now() + 60_000).toISOString();
    mkdirSync(join(side, ".hench", "runs"), { recursive: true });
    writeFileSync(join(side, ".hench", "runs", "r1.json"), JSON.stringify({
      id: "r1", status: "completed", startedAt: future, finishedAt: future,
    }));

    server = await startRouteTestServer((req, res) => handleWorktreesRoute(req, res, ctxFor(repo)));
    const list = await (await fetch(`${server.baseUrl}/api/worktrees`)).json() as WorktreeEntry[];

    const main = list.find((w) => w.path === repo)!;
    expect(main.lastActivity?.source).toBe("git");
    expect(Number.isFinite(Date.parse(main.lastActivity!.at))).toBe(true);
    expect(list.find((w) => w.path === side)!.lastActivity).toEqual({ at: future, source: "run" });
  });

  it("picks the later signal and tolerates either missing", () => {
    expect(pickLastActivity(null, null)).toBeNull();
    expect(pickLastActivity("2026-01-02T00:00:00.000Z", "2026-01-01T00:00:00.000Z")).toEqual({ at: "2026-01-02T00:00:00.000Z", source: "run" });
    expect(pickLastActivity("2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z")).toEqual({ at: "2026-01-02T00:00:00.000Z", source: "git" });
    expect(pickLastActivity("not a date", null)).toBeNull();
  });
});
