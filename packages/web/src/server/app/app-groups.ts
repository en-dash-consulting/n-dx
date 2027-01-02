/**
 * The groups of records in the desktop app's answer, each kept per workspace
 * until what it was read from changes.
 *
 * To add a group: give {@link Slot} another `Kept<Group>`, and read it in
 * {@link groupsFor} with a key that holds everything it depends on, watching
 * each file before opening it. One that can be slow or fail on its own is read
 * in the background instead: see `care-groups.ts`.
 *
 * @module web/server/app/app-groups
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveLayout } from "@n-dx/llm-client";
import { isRecord } from "../../shared/index.js";
import type { AppNode, HubAdmissionHeader } from "../../shared/index.js";
import { loadPRDSync, prdCopyPath } from "../prd-io.js";
import { errorMessage } from "../response-utils.js";
import { loadPrdModel, prdLayout, resolveActor, rexDirHoldsPrd } from "../rex-gateway.js";
import type { RuleNode } from "../rex-gateway.js";
import { dashboardExecutionsFor } from "../routes-hench.js";
import { projectNameOf } from "../routes-project.js";
import { isProjectInitialized } from "../routes-static.js";
import { collectLiveLocks, judgeRunLiveness, livenessInputOf, locksDirOf, type LiveLock } from "../run-liveness.js";
import { maxFailedAttemptsOf } from "../stuck-tasks.js";
import type { ServerContext } from "../types.js";
import { WorkspaceScoped } from "../workspace-scoped.js";
import { askedBuilds } from "./build-state.js";
import type { JudgedRun, Owner } from "./builds.js";
import { CodeGroup, ComputerGroup, UsageGroup } from "./care-groups.js";
import { dayHere } from "./day-here.js";
import { groupOf, type Group } from "./group.js";
import { Kept, type KeptValue, type ReadFiles } from "./kept.js";
import type { ProjectFacts } from "./product.js";
import { filesAbout, type RunFacts } from "./run-facts.js";
import { RunFiles } from "./run-files.js";
import { composePlan, composeWork, type PlanRead, type ReadPlan } from "./state.js";
import { Trying } from "./try-acts.js";
import { UnsavedNow } from "./unsaved-now.js";
import { Whereabouts } from "./where.js";

/** One workspace's kept values: one of each, whatever happens. */
class Slot {
  readonly project = new Kept<{ facts: Omit<ProjectFacts, "title">; unread: boolean }>();
  readonly plan = new Kept<ReadPlan & { group: Group }>();
  readonly runs = new RunFiles();
  readonly stuckAfter = new Kept<number>();
  readonly where = new Whereabouts();
  readonly unsaved = new UnsavedNow();
  readonly trying = new Trying();
  readonly work = new Kept<{ group: Group; runs: Set<string> }>();
  readonly code = new CodeGroup();
  readonly usage = new UsageGroup();
  readonly computer = new ComputerGroup();
}

const slots = new WorkspaceScoped<Slot>(() => new Slot());

/** Forget what is kept for a workspace the server no longer serves. */
export function dropAppGroups(ctx: Pick<ServerContext, "workspace" | "projectDir">): void {
  slots.delete(ctx);
}

/** Workspaces with something kept. @internal for tests */
export function keptWorkspaceCount(): number {
  return slots.size;
}

/** Every run recorded in the project, and whether those that say they are going really are. */
export async function runsNow(ctx: ServerContext, now: Date): Promise<JudgedRun[]> {
  const { projectDir } = ctx, { henchDir } = resolveLayout(projectDir);
  return judge((await slots.get(ctx).runs.read(join(henchDir, "runs"), projectDir)).runs, henchDir, projectDir, now);
}

const recordsNow = async (ctx: ServerContext, now: Date): Promise<AppNode[]> =>
  (await groupsFor(ctx, now)).flatMap((group) => JSON.parse(`[${group.nodes}]`) as AppNode[]);

/** The AIs as the pages are shown them. */
export async function assistantsNow(ctx: ServerContext, now: Date): Promise<AppNode[]> {
  return (await recordsNow(ctx, now)).filter((node) => node.kind === "assistant");
}

/** The requests that are being built, wait to be kept or were given up on, so nothing in line comes after them. */
export async function notInLine(ctx: ServerContext, now: Date): Promise<Set<string>> {
  const isOut = ({ stage, held, turn }: AppNode): boolean => turn === undefined && ((stage !== "ready" && stage !== "idea") || held === "failed");
  return new Set((await recordsNow(ctx, now)).filter((node) => node.kind === "request" && isOut(node)).map((node) => node.id));
}

/**
 * `now` says which day it is, whether a build still reports, and what is due to
 * be looked at again. `admission` is what the hub said of its queue.
 */
export async function groupsFor(ctx: ServerContext, now: Date, admission: HubAdmissionHeader | null = null): Promise<Group[]> {
  const slot = slots.get(ctx);
  const { projectDir } = ctx;
  const plan = await planFor(ctx);
  const project = await slot.project.get(projectDir, (files) => {
    files.watch(join(projectDir, "package.json"));
    const { name, description, unread } = projectNameOf(projectDir);
    return { facts: { name, description: description ?? undefined }, unread };
  });

  const { henchDir } = resolveLayout(projectDir);
  const { runs, broken, silent, id: runsId } = await slot.runs.read(join(henchDir, "runs"), projectDir);
  const judged = judge(runs, henchDir, projectDir, now);
  const stuckAfter = await slot.stuckAfter.get(henchDir, (files) => readStuckAfter(join(henchDir, "config.json"), files));
  const newestFirst = [...runs].sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));
  slot.where.check(projectDir, newestFirst.flatMap((r) => r.commits.map((c) => c.sha)));

  // While something is built, its files are the build's to change.
  if (!judged.some((run) => run.liveness === "live")) slot.unsaved.check(projectDir, filesOfLast(newestFirst, plan.value.requests.owners));

  const today = dayHere(now);
  const trying = slot.trying.get(ctx, now.getTime());
  const asked = askedBuilds(ctx, admission, now.getTime());
  const key = [
    plan.id, project.id, runsId, broken, silent, judged.flatMap((r) => r.liveness ?? []), stuckAfter.id, slot.where.id, slot.unsaved.id, today, trying,
    [...asked],
  ];
  const work = await slot.work.get(JSON.stringify(key), () => {
    const records = composeWork({
      project: project.value.facts,
      unreadName: project.value.unread,
      plan: plan.value,
      building: {
        runs: judged, asked, today, stuckAfter: stuckAfter.value, whereIs: (commits) => slot.where.of(commits), unsaved: (path) => slot.unsaved.of(path),
      },
      unreadRuns: broken,
      unreadLogs: silent,
      trying,
    });
    return { group: groupOf(records), runs: new Set(records.nodes.filter((n) => n.kind === "run").map((n) => n.id)) };
  });
  const at = now.getTime();
  return [work.value.group, plan.value.group, ...await Promise.all([
    slot.code.get(ctx, at),
    slot.usage.get(ctx, judged, `${runsId}`, work, at),
    slot.computer.get(ctx, project.value.facts.name, judged, at),
  ])];
}

/** The files the newest build of each request is about. */
function filesOfLast(newestFirst: readonly RunFacts[], owners: ReadonlyMap<string, Owner>): string[] {
  const seen = new Set<string>();
  return newestFirst.flatMap((run) => {
    const request = owners.get(run.taskId)?.request;
    if (request === undefined || seen.has(request)) return [];
    seen.add(request);
    return filesAbout(run);
  });
}

/** These were saved just now, so the next answer does not offer them again. */
export function savedNow(ctx: ServerContext, paths: readonly string[]): void {
  slots.get(ctx).unsaved.saved(paths);
}

/** The plan as the pages see it, kept until it changes. */
export async function planFor(ctx: ServerContext): Promise<KeptValue<ReadPlan & { group: Group }>> {
  const { projectDir, rexDir } = ctx;
  const [layout, me] = await Promise.all([prdLayout(rexDir), resolveActor(projectDir)]);
  // In the key, so that setting the project up is noticed. One that has a plan is set up, whatever else it lacks.
  const held = layout === "v2" ? "v2" : rexDirHoldsPrd(rexDir) ? "old" : isProjectInitialized(ctx) ? "none" : "unset";
  return slots.get(ctx).plan.get(JSON.stringify([rexDir, held, me]), async (files) => {
    const read = composePlan(held === "v2" ? await readPlan(rexDir, files) : { of: held }, me);
    return { ...read, group: groupOf(read.product) };
  });
}

/** Whether each run still recorded as going really is, by the rule the Live page uses. */
function judge(runs: readonly RunFacts[], henchDir: string, projectDir: string, now: Date): JudgedRun[] {
  let locks: LiveLock[] | undefined;
  const context = {
    // Only a record without a process id needs them.
    get liveLocks(): LiveLock[] {
      return (locks ??= collectLiveLocks(locksDirOf(henchDir)));
    },
    now: now.getTime(),
  };
  return runs.map((run) => (run.status === "running"
    ? { ...run, liveness: judgeRunLiveness(livenessInputOf(run), context, dashboardExecutionsFor(projectDir)).liveness }
    : run));
}

function readStuckAfter(path: string, files: ReadFiles): number {
  files.watch(path);
  if (!existsSync(path)) return maxFailedAttemptsOf(null);
  try {
    const config: unknown = JSON.parse(readFileSync(path, "utf-8"));
    return maxFailedAttemptsOf(isRecord(config) ? config : null);
  } catch (err) {
    console.warn(`[app-state] build settings could not be read: ${errorMessage(err)}`);
    return maxFailedAttemptsOf(null);
  }
}

/**
 * The plan from the server's parsed copy, which its watcher keeps current.
 * Reading a large plan from its files takes seconds, so that is only for a
 * project whose copy is not written yet, and what comes of it is not kept.
 */
async function readPlan(rexDir: string, files: ReadFiles): Promise<PlanRead> {
  files.watch(prdCopyPath(rexDir));
  try {
    const copy = loadPRDSync(rexDir);
    // A copy without the product layer was written before the plan was migrated.
    if (copy?.product) {
      const tree = { product: copy.product, changes: copy.items as unknown as RuleNode[] };
      return { of: "plan", title: copy.title, tree, unread: copy.unread ?? 0 };
    }
    files.doNotKeep();
    const { title, tree, warnings } = await loadPrdModel(rexDir);
    return { of: "plan", title, tree, unread: warnings.filter((w) => w.skipped).length };
  } catch (err) {
    files.doNotKeep();
    console.warn(`[app-state] plan could not be read: ${errorMessage(err)}`);
    return { of: "broken" };
  }
}
