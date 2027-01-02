/**
 * What runs in a linked worktree is ended when that worktree was removed, and
 * by nothing else: not by a git that fails to list the worktrees.
 *
 * @see src/server/workspaces.ts
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { DetectedCommand } from "../../../src/server/run-command-detect.js";
import { resetRunCommandJobs, runStatusOf, shutdownRunCommands, startRun } from "../../../src/server/run-slot.js";
import { createWorkspaceHooks } from "../../../src/server/start.js";
import type { ServerContext } from "../../../src/server/types.js";
import { WorkspaceRegistry } from "../../../src/server/workspaces.js";
import { assertFreshServerBuild } from "../../helpers/built-server-guard.js";
import { standInReportScript, startLivenessProbe, type LivenessProbe } from "../../helpers/stand-in-liveness.js";
import { removeTempDir } from "../../helpers/temp-dir.js";

const WITHIN = { timeout: 20_000, interval: 50 };
const AS_TESTER = ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false"];
const git = (cwd: string, ...args: string[]) => execFileSync("git", [...AS_TESTER, ...args], { cwd, stdio: "pipe" });

let root: string;
let repo: string;
let probe: LivenessProbe;
let registry: WorkspaceRegistry;

beforeAll(() => assertFreshServerBuild());

beforeEach(async () => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), "failed-look-")));
  repo = join(root, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q");
  git(repo, "commit", "-q", "--allow-empty", "-m", "first");
  git(repo, "worktree", "add", "-q", "-b", "feature", join(root, "feature"));
  probe = await startLivenessProbe();
  for (const [name, value] of Object.entries(probe.env)) vi.stubEnv(name, value);

  const ctx: ServerContext = { projectDir: repo, svDir: join(repo, ".sourcevision"), rexDir: join(repo, ".rex"), dev: false };
  const ws = { broadcast: () => {} } as unknown as Parameters<typeof createWorkspaceHooks>[0];
  const handles = { watchers: [], henchRunsDir: "", monitorIntervals: [] };
  registry = new WorkspaceRegistry({ anchor: { ctx, watcher: {} as never, handles }, hooks: createWorkspaceHooks(ws), refreshIntervalMs: 0 });
});

afterEach(async () => {
  try {
    registry.closeAll();
    await probe.stopSurvivors(10_000);
    await shutdownRunCommands();
  } finally {
    await probe.close();
    vi.unstubAllEnvs();
    resetRunCommandJobs();
    await removeTempDir(root);
  }
});

it("goes on through a failed look at the worktrees and a good one, and ends once its worktree is removed", async () => {
  await registry.refresh();
  const { ctx } = registry.get("feature")!;
  const app = join(root, "app.cjs");
  writeFileSync(app, standInReportScript("app"));
  startRun(ctx, { id: "test:app", label: "app", kind: "run", bin: process.execPath, args: [app] } as DetectedCommand);
  await probe.waitForRegistered(["app"], WITHIN.timeout);

  const head = join(repo, ".git", "HEAD"), was = readFileSync(head);
  writeFileSync(head, "broken");
  expect(() => git(repo, "worktree", "list")).toThrow();
  expect(await registry.refresh()).toEqual({ added: [], removed: [] });
  writeFileSync(head, was);
  expect(await registry.refresh()).toEqual({ added: [], removed: [] });
  // The same context: one that was released in between would have been built anew.
  expect(registry.get("feature")!.ctx).toBe(ctx);
  expect(runStatusOf(ctx).running).toBe(true);
  expect(probe.alive()).toEqual(["app"]);

  // Windows can't delete the folder a program runs in. Git says so there, and forgets the worktree all the same.
  spawnSync("git", ["worktree", "remove", "--force", join(root, "feature")], { cwd: repo });
  expect((await registry.refresh()).removed).toEqual(["feature"]);
  await vi.waitFor(() => expect(probe.alive()).toEqual([]), WITHIN);
  await vi.waitFor(() => expect(runStatusOf(ctx).running).toBe(false), WITHIN);
}, 90_000);
