/**
 * What a build has to know of the folder it is asked for in: the plan as its
 * files hold it now, which step comes next, and what else is built there.
 *
 * @module web/server/app/build-folder
 */

import type { AppActs } from "../../shared/index.js";
import { errorMessage } from "../response-utils.js";
import { addChangeNode, isAppliedChange, loadPrdModel, prdLayout, rexDirHoldsPrd } from "../rex-gateway.js";
import type { ChangeNode, RuleNode, V2Tree } from "../rex-gateway.js";
import { dashboardExecutionsFor, isTaskStarting } from "../routes-hench.js";
import { shownTitle } from "../prd-io.js";
import type { ServerContext } from "../types.js";
import { notInLine, runsNow } from "./app-groups.js";
import { put, takeBack, type Begun } from "./build-begun.js";
import {
  builtAlready, busyWith, hasQuestion, inTheProject, markedBlocked, mayStillWork, noFinishLine, notInPlan, notStarted, oldPlan, planUnreadable,
  waitsForSomething, waitsUntil, withoutSteps, type Asked, type Named,
} from "./build-refusals.js";
import { buildOf, buildsIn, callOff, isBusy, putBuild, type Build } from "./build-store.js";
import type { JudgedRun } from "./builds.js";
import { waitingHere, type Through } from "./hub-link.js";
import { canGoSooner, type PlanEdit } from "./plan-acts.js";
import { besideChanges, replaceCopy } from "./plan-copy.js";
import { momentSaid } from "./plan-limit.js";
import { clip, planOf, textOf, type Plan } from "./plan.js";
import type { ActRefused } from "./refusal.js";
import { finishLine, hasOnlyCalledOff, inBuildOrder, isAgreed, isClosed, isStep, requestOf, withEnclosing } from "./requests.js";

/** The request a build is of, with the plan it is in. */
export interface Wanted {
  asked: Asked;
  plan: Plan;
  request: RuleNode;
}

/** Read the plan from its files: a step that just ended is in them before the server's copy has it. */
export async function wanted(ctx: ServerContext, { id, without = [] }: AppActs["build-now"]): Promise<Wanted | ActRefused> {
  const asked: Asked = { id, without, requestOf: () => undefined };
  let plan: Plan;
  try {
    if (await prdLayout(ctx.rexDir) !== "v2") return rexDirHoldsPrd(ctx.rexDir) ? oldPlan() : planUnreadable(asked);
    const { tree, warnings } = await loadPrdModel(ctx.rexDir);
    plan = planOf(tree);
    // The start route and the pages go by the copy, and a build that just ended wrote to the plan.
    await replaceCopy(ctx, besideChanges(tree, warnings));
  } catch (err) {
    console.warn(`[app-build] the plan could not be read: ${errorMessage(err)}`);
    return planUnreadable(asked);
  }
  const request = plan.index.resolve(id);
  if (request?.type !== "change") return notInPlan();
  return { asked: { id: request.id, without, requestOf: (task) => namedIn(plan, task) }, plan, request };
}

function namedIn(plan: Plan, task: string): Named | undefined {
  const request = requestOf(plan, plan.index.resolve(task)), steps = (request?.children ?? []).filter(isStep);
  const isBuilt = steps.length > 0 && steps.every((step) => step.status === "completed");
  return request && { id: request.id, label: clip(shownTitle(request), 80), isBuilt };
}

/** Why nothing is built for this request as it stands, or null. */
export function notBuildable({ request }: Wanted): ActRefused | null {
  if (isAppliedChange(request)) return inTheProject();
  if (request.status === "completed") return builtAlready(request.id);
  if (isClosed(request)) return notInPlan();
  const question = textOf(request.question);
  return question ? hasQuestion(request.id, question) : null;
}

export type Next = { of: "step"; id: string; status: string | undefined } | { of: "built" } | { of: "waits"; refusal: ActRefused };

/** The first unfinished step whose own blockers are finished, or the request itself when nobody split it. */
export function nextStep({ asked, plan, request }: Wanted): Next {
  const waits = (node: RuleNode): RuleNode[] => (node.blockedBy ?? []).flatMap((ref) => plan.index.resolve(ref) ?? [])
    .filter((other) => other.status !== "completed" && !isClosed(other));
  const waitsFor = (blockers: RuleNode[]): Next => {
    const other = blockers.map((b) => asked.requestOf(b.id)).find((r) => r && r.id !== request.id);
    return { of: "waits", refusal: other ? waitsUntil(other) : waitsForSomething() };
  };
  if (request.status === "completed" || isAppliedChange(request)) return { of: "built" };
  const before = waits(request);
  if (before.length > 0) return waitsFor(before);

  const steps = inBuildOrder(plan, (request.children ?? []).filter(isStep));
  if (hasOnlyCalledOff(request)) return { of: "waits", refusal: withoutSteps(request.id) };
  if (steps.length === 0) return { of: "step", id: request.id, status: request.status };
  const left = steps.filter((step) => step.status !== "completed");
  if (left.length === 0) return { of: "built" };
  const ready = left.find((step) => waits(step).length === 0);
  return ready ? { of: "step", id: ready.id, status: ready.status } : waitsFor(waits(left[0]!));
}

/** Those a request is inside of that somebody marked as blocked. Building it changes nothing about them. */
export const markedAround = ({ plan, request }: Pick<Wanted, "plan" | "request">): string[] =>
  withEnclosing(plan, request).filter((node) => node !== request && node.status === "blocked").map((node) => node.id);

/**
 * Why a request that somebody marked as blocked, or whose next step is, or one
 * it is inside of, isn't built by itself, or null. One that waits for something
 * says that instead. `released` once the person said to build it anyway, which
 * is no answer to what was never agreed on. After that it is the list of those
 * around it that were marked then.
 */
export function markedAsBlocked(now: Wanted, released: boolean | readonly string[] = false): ActRefused | null {
  const { asked, plan, request } = now, next = nextStep(now);
  if (next.of !== "step") return null;
  const isMarked = request.status === "blocked" || next.status === "blocked";
  if (isMarked && !isAgreed(request)) return noFinishLine(request.id);
  if (released === true) return null;
  if (isMarked) return markedBlocked(asked);
  const around = markedAround(now).find((id) => !released || !released.includes(id));
  return around ? markedBlocked(asked, namedIn(plan, around)) : null;
}

/**
 * What the plan says once a build of the request starts. The request itself is
 * in progress, which its last step doesn't end: that is for the person to do,
 * by keeping it. Only tasks leave it open like that, so one that nobody split
 * gets one step, in its own words. Each of `failing` was given up on, and
 * pressing the button is the retry.
 */
export function begin(
  tree: V2Tree, asked: Asked, { step, failing, released }: { step: string; failing: readonly string[]; released: boolean }, now: Date,
): PlanEdit & { step: string; begun: Begun } {
  let next = structuredClone(tree), plan = planOf(next);
  const { id } = asked, log = { event: "item_edited", detail: "Started building it (via app)" };
  const request = plan.index.resolve(id);
  if (!request) throw notInPlan();
  // Any of it can have changed since it was asked about.
  const cant = notBuildable({ asked, plan, request }) ?? markedAsBlocked({ asked, plan, request }, released);
  if (cant) throw cant;
  const begun: Begun = { nodes: [] };
  for (const ref of [...failing, step]) {
    const node = plan.index.resolve(ref);
    if (node && (node.status === "failing" || node.status === "blocked")) put(begun, node, "pending", now);
  }
  let first = step;
  if (step === id && !(request.children ?? []).some(isStep)) {
    const was = request.status, { title, intent } = request as RuleNode & ChangeNode;
    // The plan would take the finish line from one that is in progress already.
    request.status = "pending";
    const added = addChangeNode(next, {
      type: "task", parentId: id, title, acceptanceCriteria: finishLine(request), ...(intent && intent !== title ? { description: intent } : {}),
    }, { now });
    next = added.tree;
    plan = planOf(next);
    first = begun.added = added.node.id;
    plan.index.resolve(id)!.status = was;
  }
  put(begun, plan.index.resolve(id)!, "in_progress", now);
  return { tree: next, id, log, step: first, begun };
}

/** Why this one is not started while `other` is built, or null for one that is not in the plan. */
export async function busyNow(ctx: ServerContext, { asked, plan }: Pick<Wanted, "asked" | "plan">, other: Named | null): Promise<ActRefused> {
  return busyWith(asked, other, other !== null && canGoSooner(plan.tree, asked.id, await notInLine(ctx, new Date())));
}

/** It works on this computer, as far as can be told. One of another computer changes nothing here. */
const worksHere = (run: JudgedRun): boolean => run.liveness === "live" || (run.liveness === "unknown" && run.pid !== null);

/** The run of one of the request's tasks that may still be working. */
export async function liveRunOf(ctx: ServerContext, { plan, request }: Pick<Wanted, "plan" | "request">): Promise<JudgedRun | undefined> {
  return (await runsNow(ctx, new Date())).find((run) => worksHere(run) && requestOf(plan, plan.index.resolve(run.taskId)) === request);
}

export const whenStarted = (run: Pick<JudgedRun, "startedAt"> | undefined): string | undefined =>
  (run?.startedAt ? `on ${momentSaid(Date.parse(run.startedAt), Date.now())}` : undefined);

/**
 * Whether a busy build we know of is still coming. One that waited can have
 * been taken out of the queue by somebody else, or never have got there: then
 * its record says from here on that it did not start.
 */
export async function isGoingOn(ctx: ServerContext, known: Build): Promise<boolean> {
  if (known.phase !== "waiting") return true;
  const waiting = await waitingHere(known);
  if (waiting === null || waiting.includes(known.step)) return true;
  // It may be starting this very moment.
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  const now = buildOf(ctx, known.request);
  if (now !== known) return now !== undefined && isBusy(now);
  if (isTaskStarting(ctx, known.step)) return true;
  callOff(ctx, known.step);
  const { said } = notStarted({ id: known.request, without: known.without, requestOf: () => undefined }).reply;
  const { begun: _begun, ...lost } = known;
  putBuild(ctx, { ...lost, phase: "failed", trouble: said });
  await takeBack(ctx, known);
  return false;
}

/**
 * Why nothing can start or be put back in this folder now, or null: something
 * else is starting, running or waiting for its turn, or a build of this very
 * request that is not one of ours. `own` is the step that is ours to start.
 */
export async function inTheWay(
  ctx: ServerContext, through: Through, now: Wanted, own?: string,
): Promise<ActRefused | null> {
  const { asked, plan, request } = now;
  for (const { request: id } of buildsIn(ctx)) {
    const other = id === request.id ? undefined : buildOf(ctx, id);
    if (other && isBusy(other) && await isGoingOn(ctx, other)) return busyNow(ctx, now, asked.requestOf(other.step) ?? null);
  }

  const going = new Map<string, JudgedRun | undefined>(dashboardExecutionsFor(ctx.projectDir).map((e) => [e.taskId, undefined]));
  for (const run of await runsNow(ctx, new Date())) if (worksHere(run)) going.set(run.taskId, run);
  for (const [task, run] of going) {
    const its = asked.requestOf(task);
    if (its?.id === request.id) return mayStillWork(request.id, whenStarted(run));
    return busyNow(ctx, now, its ?? null);
  }
  const waiting = through.prefix ? await waitingHere(through) ?? [] : [];
  const next = waiting.find((task) => task !== own && requestOf(plan, plan.index.resolve(task)) !== request);
  return next === undefined ? null : busyNow(ctx, now, asked.requestOf(next) ?? null);
}
