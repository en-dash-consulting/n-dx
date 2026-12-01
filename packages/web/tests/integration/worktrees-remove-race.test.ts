/**
 * Deleting several worktrees: each one's state is read again just before its
 * own delete, and a worktree being deleted refuses a run start.
 *
 * Real git in a throwaway repository. `exec` is wrapped, not replaced: the
 * wrapper lets a test act at the moment one delete is running, which is when
 * a task can start in the next worktree of the batch.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const hook = vi.hoisted(() => ({ beforeRemove: null as null | ((path: string) => void | Promise<void>) }));
vi.mock("@n-dx/llm-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@n-dx/llm-client")>();
  return {
    ...actual,
    exec: (async (cmd: string, args: string[], opts: never) => {
      if (cmd === "git" && args[0] === "worktree" && args[1] === "remove") await hook.beforeRemove?.(args[args.length - 1]);
      return actual.exec(cmd, args, opts);
    }) as typeof actual.exec,
  };
});

import { clearWorktreesCache, removeWorktrees } from "../../src/server/routes-worktrees.js";
import { closeWorktreeRunWatchers, handleHenchRoute } from "../../src/server/routes-hench.js";
import { reserveWorktreeRemoval, worktreeRemovalInProgress } from "../../src/server/worktree-removal-guard.js";
import type { ServerContext } from "../../src/server/types.js";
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

function startRunIn(worktree: string): void {
  const runsDir = join(worktree, ".hench", "runs");
  mkdirSync(runsDir, { recursive: true });
  writeFileSync(join(runsDir, "r1.json"), JSON.stringify({
    id: "r1", status: "running", taskTitle: "Ship it", startedAt: new Date().toISOString(),
    lastActivityAt: new Date().toISOString(), pid: process.pid,
  }));
}

beforeEach(() => {
  clearWorktreesCache();
  closeWorktreeRunWatchers();
  hook.beforeRemove = null;
  tmpRoot = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-worktrees-race-")));
  repo = join(tmpRoot, "main");
  mkdirSync(repo);
  git(repo, "init", "--quiet", "--initial-branch=main");
  git(repo, "commit", "--allow-empty", "--quiet", "-m", "root");
});

afterEach(async () => {
  hook.beforeRemove = null;
  await server?.close();
  server = null;
  closeWorktreeRunWatchers();
  if (tmpRoot) await removeTempDir(tmpRoot);
});

describe("removeWorktrees, several at once", () => {
  it("refuses a worktree whose task started while an earlier one was being deleted", async () => {
    const a = addWorktree("a");
    const b = addWorktree("b");
    hook.beforeRemove = (path) => { if (path === a) startRunIn(b); };

    const results = await removeWorktrees(repo, [a, b]);

    expect(results[0]).toMatchObject({ path: a, removed: true });
    expect(results[1]).toMatchObject({ path: b, removed: false, refused: true });
    expect(results[1].error).toContain("A task is running in this worktree");
    expect(existsSync(b)).toBe(true);
  });

  it("refuses a worktree whose server started while an earlier one was being deleted", async () => {
    const a = addWorktree("a");
    const b = addWorktree("b");
    hook.beforeRemove = (path) => {
      if (path === a) writeFileSync(join(b, ".n-dx-web.pid"), JSON.stringify({ pid: process.pid, port: 3999 }));
    };

    const results = await removeWorktrees(repo, [a, b]);

    expect(results[1]).toMatchObject({ path: b, removed: false, refused: true });
    expect(existsSync(b)).toBe(true);
  });

  it("holds a reservation only while that worktree's own delete runs, and releases it when git fails", async () => {
    const a = addWorktree("a");
    const b = addWorktree("b");
    git(repo, "worktree", "lock", b);
    const seen: Array<[string, boolean, boolean]> = [];
    hook.beforeRemove = (path) => { seen.push([path, worktreeRemovalInProgress(a), worktreeRemovalInProgress(b)]); };

    const results = await removeWorktrees(repo, [a, b]);

    expect(seen).toEqual([[a, true, false], [b, false, true]]);
    expect(results[1]).toMatchObject({ removed: false, refused: false });
    expect(worktreeRemovalInProgress(a)).toBe(false);
    expect(worktreeRemovalInProgress(b)).toBe(false);
  });
});

describe("POST /api/hench/execute in a worktree being deleted", () => {
  it("answers 409 and starts nothing", async () => {
    const side = addWorktree("side");
    const ctx = ctxFor(side);
    server = await startRouteTestServer((req, res) => handleHenchRoute(req, res, ctx));
    const release = reserveWorktreeRemoval(side);
    try {
      const res = await fetch(`${server.baseUrl}/api/hench/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: "t1" }),
      });
      expect(res.status).toBe(409);
      expect((await res.json() as { error: string }).error).toContain("being deleted");
    } finally {
      release();
    }
  });
});
