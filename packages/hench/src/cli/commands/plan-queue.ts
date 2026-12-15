/**
 * `hench run --plan-queue` (`ndx work --plan-queue [--format=json] <dir>`).
 *
 * Reads what the queue planner (`queue/plan-queue.ts`) needs and prints its
 * plan. Advisory: it starts no run, claims no task and writes no file — the
 * claims store is opened read-only and the active-run count reads every
 * worktree's lock files without cleaning them.
 *
 * @module hench/cli/commands/plan-queue
 */

import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { findActionableWork, indexTree, loadPrdModel, resolveStore, validateRunSettings } from "../../prd/rex-gateway.js";
import type { V2Tree } from "../../prd/rex-gateway.js";
import { exec, listWorktrees, resolveTaskModel } from "../../prd/llm-gateway.js";
import type { GitWorktree } from "../../prd/llm-gateway.js";
import { loadConfig } from "../../store/config.js";
import { loadLLMConfig, resolveLLMVendor } from "../../store/project-config.js";
import { resolveHenchPaths, resolveHenchRexDir } from "../../store/paths.js";
import { branchWorkSet, loadV2Tree, workSetBlocked, workSetEndMessage } from "../../agent/planning/work-selection.js";
import { resolveProjectCliName } from "../../agent/planning/cli-identity.js";
import { TaskClaims } from "../../process/task-claims.js";
import { countActiveLocksReadOnly } from "../../process/limiter.js";
import { OWN_WORKTREE_NOTE, WORKTREE_LANE_NOTE, planQueue } from "../../queue/plan-queue.js";
import type { ActiveRunCount, LaneWorktree, QueueChange, QueuePlan, QueueTask } from "../../queue/plan-queue.js";
import { CLIError } from "../errors.js";
import { assertPrdFolderExists } from "./prd-folder.js";
import { result as output, warn } from "../output.js";

type TreeNode = V2Tree["changes"][number];

/** Statuses selection runs; a task in another status is never a candidate. */
const ACTIONABLE = new Set(["pending", "in_progress", "failing"]);

/** The tier `agent.execute` routes to, as a lane reads it: `free` runs on light. */
function defaultTier(tier: string): string {
  return tier === "free" ? "light" : tier;
}

/** The saved tier of a valid `run` block; a malformed block is ignored whole, as a run does. */
function savedTier(node: TreeNode): string | undefined {
  if (node.run === undefined) return undefined;
  const check = validateRunSettings(node.run);
  return check.ok ? check.value?.tier : undefined;
}

/** A change's `touches`: product node ids. Only changes carry the field. */
function touchesOf(change: TreeNode): string[] {
  const touches = change.type === "change" ? change.touches : undefined;
  return Array.isArray(touches) ? touches.filter((t): t is string => typeof t === "string") : [];
}

/**
 * The planner's input from a v2 tree: the ready units in selection order,
 * passing over `excludeIds`, then any open task of the same change whose
 * every open blocker is already a candidate, so a lane can run it after them.
 * With `workSet` (a branch work set), only its units are planned.
 */
export function queueInputFromTree(
  tree: V2Tree,
  options: { excludeIds?: ReadonlySet<string>; workSet?: ReadonlySet<string>; defaultTier: string },
): { tasks: QueueTask[]; changes: Map<string, QueueChange> } {
  const index = indexTree(tree);
  const units = findActionableWork(tree, {
    ...(options.excludeIds?.size ? { excludeIds: options.excludeIds } : {}),
    ...(options.workSet ? { workSet: options.workSet } : {}),
  });
  const changes = new Map<string, QueueChange>();
  const tasks: QueueTask[] = [];
  const candidates = new Set<string>();

  const toTask = (node: TreeNode, change: TreeNode, blockedBy: string[]): QueueTask => {
    const own = savedTier(node);
    const fromChange = node === change ? undefined : savedTier(change);
    return {
      id: node.id,
      title: node.title,
      changeId: change.id,
      tags: [...new Set([...(node.tags ?? []), ...(node === change ? [] : change.tags ?? [])])],
      tier: own ?? fromChange ?? options.defaultTier,
      tierSource: own ? "task.run.tier" : fromChange ? "change.run.tier" : "default",
      blockedBy,
    };
  };

  for (const u of units) {
    const change = u.change as TreeNode;
    if (!changes.has(change.id)) {
      changes.set(change.id, { id: change.id, title: change.title, touches: touchesOf(change) });
    }
    tasks.push(toTask(u.node as TreeNode, change, []));
    candidates.add(u.node.id);
  }

  // Blocked tasks that can follow candidates of their own change in one lane.
  const laneChanges = [...changes.keys()].map((id) => index.resolve(id)).filter((c): c is TreeNode => c !== undefined);
  for (let grew = true; grew; ) {
    grew = false;
    for (const change of laneChanges) {
      const siblings = new Set((change.children ?? []).map((c) => c.id));
      for (const task of change.children ?? []) {
        if (task.type !== "task" || candidates.has(task.id) || options.excludeIds?.has(task.id)) continue;
        if (options.workSet && !options.workSet.has(task.id)) continue;
        if (!ACTIONABLE.has(task.status ?? "pending")) continue;
        const open = (task.blockedBy ?? [])
          .map((ref) => index.resolve(ref))
          .filter((b) => b?.status !== "completed");
        if (open.length === 0) continue; // Runnable yet not selected: passed over for a reason of rex's.
        if (!open.every((b) => b !== undefined && siblings.has(b.id) && candidates.has(b.id))) continue;
        tasks.push(toTask(task, change, open.map((b) => (b as TreeNode).id)));
        candidates.add(task.id);
        grew = true;
      }
    }
  }
  return { tasks, changes };
}

/**
 * The command a lane runs: its tasks one after another, in the current
 * checkout, or in `worktree` for a lane that cannot run here
 * (`PlannedLane.ownWorktree`): first `git worktree add` when the worktree is
 * not there yet — after `git worktree remove --force` of each stale entry in
 * its way (`worktree.stale`), never a repository-wide prune — then every step
 * targets its path.
 * The git step runs in `repoDir` (`git -C`), the checkout the plan was made
 * in, so the command means the same whichever shell it is pasted into: run
 * from another worktree or repository, a bare `git worktree add` would branch
 * from that one's HEAD, or add a worktree of the other repository.
 * `&&` alone does not keep dependency order — an explicit `--task` ignores
 * blockers, and a run can exit 0 without completing its task (a transient
 * vendor error) — so a step for a task in `blocked` also passes
 * `--require-unblocked`, which refuses it while a blocker is open.
 */
export function laneCommand(
  cliName: string,
  taskIds: readonly string[],
  blocked: ReadonlySet<string> = new Set(),
  worktree?: LaneWorktree,
  repoDir?: string,
): string {
  const target = worktree ? `"${worktree.path}"` : ".";
  const git = repoDir ? `git -C "${repoDir}"` : "git";
  const setup = !worktree || worktree.setup === "reuse"
    ? []
    : [
      ...(worktree.stale ?? []).map((path) => `${git} worktree remove --force "${path}"`),
      worktree.setup === "new"
        ? `${git} worktree add -b ${worktree.branch} ${target}`
        : `${git} worktree add ${target} ${worktree.branch}`,
    ];
  const steps = taskIds.map((id) => `${cliName} work --task=${id}${blocked.has(id) ? " --require-unblocked" : ""} --auto ${target}`);
  return [...setup, ...steps].join(" && ");
}

/** The branch a change's lane runs on in a worktree of its own: one per change, so a later plan finds it again. */
export function laneBranch(changeId: string): string {
  return `ndx/track-${changeId.slice(0, 8)}`;
}

/**
 * Where each change's lane runs when it cannot run in `self`: the worktree
 * that already has the lane's branch, else a new one beside the main
 * checkout, in `<main>-worktrees/track-<id>`, on that branch (`add`) or on a
 * new one from `self`'s HEAD (`new`). `self` itself is never reused: if it
 * has the branch checked out, `git worktree add` refuses, and nothing runs
 * here. Names none outside a repository (`worktrees` empty).
 *
 * A listed worktree whose directory is gone (`prunable`: removed by hand
 * rather than with `git worktree remove`) is never reused — its path no
 * longer exists — and while it holds the branch or the path git refuses the
 * add, so the lane is added afresh with that entry in `stale`, for the
 * command to remove first. Other stale entries are left alone: one may be a
 * worktree on a volume that is only unmounted.
 *
 * The command is pasted into whatever shell the operator has, so it names no
 * worktree it cannot spell there: a path a double-quoted word does not carry
 * intact (see {@link UNQUOTABLE}), this checkout's included (its `git -C`)
 * and a stale entry's, or a change id whose first 8 characters are not a plain branch-name and
 * shell word. Such a lane keeps the command that targets `.`.
 */
export function laneWorktreeFor(
  worktrees: readonly GitWorktree[],
  self: string,
  branches: ReadonlySet<string>,
  exists: (path: string) => boolean = existsSync,
): (change: QueueChange) => LaneWorktree | undefined {
  const main = worktrees.find((wt) => wt.isMain) ?? worktrees[0];
  if (!main) return () => undefined;
  const root = join(dirname(main.path), `${basename(main.path)}-worktrees`);
  const selfKey = canonical(self);
  if (UNQUOTABLE.test(selfKey)) return () => undefined;
  const linked = worktrees.filter((wt) => !wt.bare && canonical(wt.path) !== selfKey);
  const live = linked.filter((wt) => exists(wt.path));
  const stale = linked.filter((wt) => !exists(wt.path));
  const named = (worktree: LaneWorktree): LaneWorktree | undefined => (UNQUOTABLE.test(worktree.path) ? undefined : worktree);
  return (change) => {
    const id = change.id.slice(0, 8);
    if (!BRANCH_WORD.test(id)) return undefined;
    const branch = laneBranch(change.id);
    const existing = live.find((wt) => wt.branch === branch);
    if (existing) return named({ path: existing.path, branch, setup: "reuse" });
    const path = join(root, `track-${id}`);
    const blocking = stale.filter((wt) => wt.branch === branch || canonical(wt.path) === canonical(path)).map((wt) => wt.path);
    if (blocking.some((p) => UNQUOTABLE.test(p))) return undefined;
    return named({ path, branch, setup: branches.has(branch) ? "add" : "new", ...(blocking.length > 0 ? { stale: blocking } : {}) });
  };
}

/**
 * Characters a double-quoted word does not keep literal in some shell a lane's
 * command is pasted into: `"` ends it; `$` and a backtick expand in bash and
 * PowerShell (a backtick is PowerShell's escape); `%` expands in cmd; `!` is
 * bash's history expansion and cmd's delayed expansion; a control character
 * breaks the line.
 */
const UNQUOTABLE = /["$`%!\p{Cc}]/u;

/** A change id's first 8 characters, usable bare in a branch name and a shell word (a UUID's are hex). */
const BRANCH_WORD = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** Local branches under `ndx/`, read-only; empty when git does not answer. */
async function laneBranches(dir: string): Promise<Set<string>> {
  const result = await exec("git", ["for-each-ref", "--format=%(refname:short)", "refs/heads/ndx/"], { cwd: dir, timeout: 15_000 });
  if (!result.launched || result.error || result.exitCode !== 0) return new Set();
  return new Set(result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
}

/** Whether `git` answered exit 0 in `cwd`; false when it failed or could not run. */
async function gitSays(cwd: string, args: string[]): Promise<{ ok: boolean; stdout: string }> {
  const result = await exec("git", args, { cwd, timeout: 15_000 });
  return { ok: result.launched && !result.error && result.exitCode === 0, stdout: result.launched ? result.stdout : "" };
}

/**
 * Whether the change stored in `folder` is at this checkout's HEAD as it
 * reads here: the folder is in HEAD's tree and git reports nothing in it
 * changed, staged or untracked. A worktree cut from HEAD then has the change
 * and every task of it the plan names; a change captured and not committed
 * yet would fail its first step there with `Task not found`.
 */
async function committedAtHead(dir: string, folder: string): Promise<boolean> {
  const rel = relative(dir, folder).replace(/\\/g, "/");
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return false;
  const [inHead, status] = await Promise.all([
    gitSays(dir, ["ls-tree", "-r", "--name-only", "HEAD", "--", rel]),
    gitSays(dir, ["status", "--porcelain", "--untracked-files=all", "--", rel]),
  ]);
  return inHead.ok && inHead.stdout.trim() !== "" && status.ok && status.stdout.trim() === "";
}

/**
 * The worktree each change's lane may run in, after
 * {@link laneWorktreeFor} names one: only where its base holds the change as
 * this checkout reads it. The change must be committed at HEAD
 * ({@link committedAtHead}), and a branch that already exists (`add`,
 * `reuse`) must contain HEAD — an older `ndx/track-<id>` branch, a past
 * plan's, may lack tasks added since and runs on stale code. Where either
 * fails the change gets none, and its lane keeps the command that targets the
 * current checkout, to be pasted into a worktree by hand.
 *
 * A `reuse` worktree with a run live in it is kept whatever its base, so the
 * planner can keep the change out of every track.
 */
export async function trackWorktrees(
  dir: string,
  changes: ReadonlyMap<string, QueueChange>,
  folders: ReadonlyMap<string, string>,
  geometry: (change: QueueChange) => LaneWorktree | undefined,
  activeRuns: ActiveRunCount,
): Promise<Map<string, LaneWorktree>> {
  const named = new Map<string, LaneWorktree>();
  await Promise.all([...changes.values()].map(async (change) => {
    const worktree = geometry(change);
    if (!worktree) return;
    if (worktree.setup === "reuse" && activeRuns.byWorktree.some((w) => w.path === worktree.path && w.runs > 0)) {
      named.set(change.id, worktree);
      return;
    }
    const folder = folders.get(change.id);
    if (!folder || !(await committedAtHead(dir, folder))) return;
    if (worktree.setup !== "new" && !(await gitSays(dir, ["merge-base", "--is-ancestor", "HEAD", `refs/heads/${worktree.branch}`])).ok) return;
    named.set(change.id, worktree);
  }));
  return named;
}

export function formatPlan(plan: QueuePlan): string[] {
  const lines = [plan.summary];
  plan.lanes.forEach((lane, i) => {
    lines.push("", `Track ${i + 1} (change ${lane.changeId}):`);
    if (lane.ownWorktree) lines.push(`  ${lane.worktree ? WORKTREE_LANE_NOTE : OWN_WORKTREE_NOTE}`);
    else if (plan.lanes.length > 1) lines.push("  Runs in this worktree.");
    lines.push(`  ${lane.command}`);
    for (const t of lane.tasks) lines.push(`  • ${t.title} (${t.id}): ${t.reason}`);
  });
  if (plan.excluded.length > 0) {
    lines.push("", "Not in a track:");
    for (const t of plan.excluded) lines.push(`  • ${t.title} (${t.id}): ${t.reason}`);
  }
  return lines;
}

/**
 * The path as `listWorktrees` spells it: `.native` returns the on-disk case
 * and long (not 8.3) names, so a mis-cased or short `dir` still matches its
 * listed worktree instead of being counted a second time.
 */
function canonical(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

/**
 * Live hench runs in every worktree of the repository containing `dir`, read
 * without writing: each worktree's lock files, found through its own layout.
 * Lanes started here share the machine with runs in sibling worktrees, so a
 * plan that counted only this worktree would offer more lanes than free slots.
 * The run limiter keeps its per-worktree scope; this count is advisory.
 * Outside a repository, or when git fails, only `dir` is counted.
 */
export async function countRepositoryActiveRuns(
  dir: string,
  worktrees?: readonly GitWorktree[],
): Promise<ActiveRunCount> {
  const self = canonical(dir);
  const listed = (worktrees ?? (await listWorktrees(dir))).filter((wt) => !wt.bare).map((wt) => wt.path);
  const scope = listed.length > 0 ? "repository" : "worktree";
  const paths = listed.length > 0 ? listed : [self];
  if (!paths.includes(self)) paths.unshift(self);
  const byWorktree = await Promise.all(
    paths.map(async (path) => ({ path, runs: await countActiveLocksReadOnly(resolveHenchPaths(path).henchDir) })),
  );
  return { scope, worktreePath: self, byWorktree };
}

export async function cmdPlanQueue(dir: string, flags: Record<string, string>): Promise<void> {
  const henchDir = resolveHenchPaths(dir).henchDir;
  const config = await loadConfig(henchDir, { onInvalid: "use-defaults", onWarning: (m) => warn(m) });
  const rexDir = resolveHenchRexDir(dir, config.rexDir);
  assertPrdFolderExists(dir, rexDir);
  const store = await resolveStore(rexDir);
  const tree = await loadV2Tree(store);
  if (!tree) {
    throw new CLIError(
      "--plan-queue plans a v2 PRD (product/ and changes/); this project is still on v1.",
      "Migrate it first: ndx migrate .",
    );
  }
  const llmConfig = await loadLLMConfig(henchDir);
  const tier = defaultTier(resolveTaskModel("agent.execute", llmConfig, { vendor: resolveLLMVendor(llmConfig) }).tier);
  // Every live claim, this worktree's own included: a task a running process
  // holds is not ready, and offering it would start a second run of it.
  const claimed = await TaskClaims.forProject(dir, { readOnly: true }).liveClaims();
  // On a branch with a work set only its tasks are planned, as `ndx work` picks; --any plans outside it.
  const workSet = branchWorkSet(tree, flags.any === "true" ? undefined : dir, { claims: claimed });
  const { tasks, changes } = queueInputFromTree(tree, {
    excludeIds: new Set(claimed.keys()),
    ...(workSet ? { workSet: new Set(workSet.ids) } : {}),
    defaultTier: tier,
  });
  const cliName = resolveProjectCliName(dir);
  const blocked = new Set(tasks.filter((t) => t.blockedBy.length > 0).map((t) => t.id));
  const worktrees = await listWorktrees(dir);
  const activeRuns = await countRepositoryActiveRuns(dir, worktrees);
  let named = new Map<string, LaneWorktree>();
  if (worktrees.length > 0) {
    // Each change's folder, to ask git whether it is committed; none read, none named.
    const folders = new Map<string, string>();
    await loadPrdModel(rexDir, { folders, warn: () => {} }).catch(() => folders.clear());
    const geometry = laneWorktreeFor(worktrees, dir, await laneBranches(dir));
    named = await trackWorktrees(dir, changes, folders, geometry, activeRuns);
  }
  const plan = planQueue({
    tasks,
    changes,
    activeRuns,
    runLimit: config.guard.maxConcurrentProcesses,
    command: (ids, worktree) => laneCommand(cliName, ids, blocked, worktree, canonical(dir)),
    worktreeFor: (change) => named.get(change.id),
  });

  // A work set with nothing to plan: finished is a clean end; open units none
  // of which can be picked are not, whichever format reports it.
  const setEnded = workSet !== null && workSet !== undefined && tasks.length === 0;
  const setBlocked = setEnded && workSetBlocked(workSet);
  if (setBlocked) process.exitCode = 1;
  if (flags.format === "json") {
    const ended = setEnded
      ? { message: workSetEndMessage(workSet), ...(setBlocked ? { blocked: workSet.blocked } : {}) }
      : {};
    output(JSON.stringify({ ...plan, ...(workSet ? { workSetBranch: workSet.branch } : {}), ...ended }, null, 2));
    return;
  }
  if (setEnded) {
    output(workSetEndMessage(workSet));
    return;
  }
  for (const line of formatPlan(plan)) output(line);
}
