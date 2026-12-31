/**
 * Everything asked for: the `request` and `step` records, from the plan's
 * change layer and what building them came to. Pure.
 *
 * It is done in two parts, because a build writes its records every few
 * seconds and the plan seldom changes: `readRequests` reads the plan, and
 * `composeRequests` adds the builds to what that kept.
 *
 * Every open change is sent. Of the closed ones only the newest are, so the
 * answer stays small on a project with years of history; the rest are counted.
 *
 * @module web/server/app/requests
 */

import { findActionableWork, isAppliedChange, isOpenChange } from "../rex-gateway.js";
import type { ChangeNode, RuleNode } from "../rex-gateway.js";
import { shownTitle } from "../prd-io.js";
import { identityKey, parseIdentity } from "../../shared/index.js";
import type { AppEdge, AppNode, WhereItIs } from "../../shared/index.js";
import { agreedLines } from "./agreed-lines.js";
import {
  buildRecords, buildsByRequest, isLive, makersOf, stepProgress, troubleWith, type JudgedRun, type Owner, type RequestBuilds,
} from "./builds.js";
import { areaOf, clip, textOf, type Composed, type Plan } from "./plan.js";
import { addedAbilities } from "./product.js";
import { stageOf, type RequestStage } from "./request-stage.js";

/** Closed requests sent, newest first. */
export const CLOSED_REQUESTS_SENT = 200;

/** Rex's priorities, first to last. A change without one is selected as medium. */
export const PRIORITIES = ["critical", "high", "medium", "low"] as const;
const PRIORITY_WORD = { critical: "High", high: "High", medium: "Medium", low: "Low" } as const;

/** A request as the plan alone tells it. */
export interface PlanRequest {
  node: AppNode;
  steps: AppNode[];
  edges: AppEdge[];
  /** Its finish line, a sentence each. */
  done: string[];
  applied: boolean;
  completed: boolean;
  calledOff: boolean;
  /** A request inside it is still open. */
  innerOpen: boolean;
  /** The day it closed, as `YYYY-MM-DD`; nothing when that was not recorded. */
  closedOn?: string;
}

export interface PlanRequests {
  /** Open ones in the queue's order, then closed ones, newest first. */
  requests: PlanRequest[];
  /** Whose work each task is, by task id. */
  owners: ReadonlyMap<string, Owner>;
}

/** What building came to, and the day it is read on. */
export interface Building {
  runs: readonly JudgedRun[];
  /** `YYYY-MM-DD`. */
  today: string;
  /** Failures in a row that stop a step from being started again. */
  stuckAfter: number;
  whereIs: (commits: readonly string[]) => WhereItIs;
}

export interface ComposedRequests extends Composed {
  /** Closed requests left out. */
  leftOut: number;
  /** The day the first result was kept, those left out included. */
  firstKept?: string;
}

/** `me` is the current git user: a request of their own names no holder. */
export function readRequests(plan: Plan, me: string | null): PlanRequests {
  const changes = plan.index.entries.map((e) => e.node).filter((n) => n.type === "change");
  const pending = pendingInOrder(plan);
  const closed = changes.filter(isClosed).sort((a, b) => closedTime(b) - closedTime(a));
  const owners = new Map<string, Owner>();
  const requests = [...pending, ...closed].map((change): PlanRequest => {
    const steps = inBuildOrder(plan, (change.children ?? []).filter(isStep));
    const done = finishLine(change);
    const applied = isAppliedChange(change);
    const completed = change.status === "completed";
    const closedOn = closedAt(change)?.slice(0, 10);
    owners.set(change.id, { request: change.id });
    for (const child of change.children ?? []) {
      if (child.type !== "change") own(owners, child, change.id, isStep(child) ? child.id : undefined);
    }
    return {
      node: requestNode(change, done, steps.length, me),
      steps: steps.map(stepNode),
      edges: requestEdges(plan, change),
      done, applied, completed,
      calledOff: !applied && !completed && isClosed(change),
      innerOpen: (change.children ?? []).some((c) => c.type === "change" && !isClosed(c)),
      ...(closedOn ? { closedOn } : {}),
    };
  });
  return { requests, owners };
}

/** A subtask is built as part of its task. */
function own(owners: Map<string, Owner>, node: RuleNode, request: string, step: string | undefined): void {
  owners.set(node.id, { request, ...(step ? { step } : {}) });
  for (const child of node.children ?? []) own(owners, child, request, step);
}

export function composeRequests({ requests, owners }: PlanRequests, building: Building): ComposedRequests {
  const builds = buildsByRequest(building.runs, owners);
  const staged = requests.map((request) => {
    const its = builds.get(request.node.id);
    return { request, its, stage: requestStage(request, its, building.today) };
  });
  // A result nobody has decided on is never one of those left out.
  const isShut = (stage: RequestStage): boolean => stage === "kept" || stage === "out";
  const shut = staged.filter((s) => isShut(s.stage));
  const sent = [...staged.filter((s) => !isShut(s.stage)), ...shut.slice(0, CLOSED_REQUESTS_SENT)];

  const makers = makersOf(sent.flatMap((s) => s.its ?? []));

  const nodes: AppNode[] = [];
  const edges: AppEdge[] = [];
  sent.forEach(({ request, its, stage }, order) => {
    const steps = stepsOf(request, its);
    nodes.push({ ...request.node, stage, order, size: steps.length, ...builtFields(request, its, stage, building) });
    edges.push(...request.edges);
    for (const step of steps) {
      const run = its?.newest.get(step.id) ?? (request.steps.length === 0 ? its?.newest.get(null) : undefined);
      nodes.push(run ? { ...step, ...stepProgress(run) } : step);
      edges.push({ kind: "step-of", from: step.id, to: request.node.id });
    }
    if (!its) return;
    const records = buildRecords(request.node.id, its, makers, (run) =>
      owners.get(run.taskId)?.step ?? (request.steps.length === 0 ? steps[0]?.id : undefined));
    nodes.push(...records.nodes);
    edges.push(...records.edges);
  });

  const firstKept = shut.flatMap((s) => (s.stage === "kept" && s.request.closedOn) || []).sort()[0];
  return { nodes, edges, leftOut: Math.max(0, shut.length - CLOSED_REQUESTS_SENT), ...(firstKept ? { firstKept } : {}) };
}

function requestStage(request: PlanRequest, builds: RequestBuilds | undefined, today: string): RequestStage {
  const last = builds?.runs[0];
  return stageOf({
    ...request,
    agreed: request.done.length > 0,
    workLeft: !request.completed && (request.innerOpen || request.steps.some((s) => s.state !== "done")),
    live: builds?.runs.some(isLive) ?? false,
    ...(last ? { last: { completed: last.status === "completed", committed: last.commits.length > 0, finishedAt: last.finishedAt } } : {}),
  }, today);
}

/** What a request only has once something was built for it. */
function builtFields(
  { steps, done, completed, closedOn }: PlanRequest, builds: RequestBuilds | undefined, stage: RequestStage, building: Building,
): Partial<AppNode> {
  const built = stage === "trying" || stage === "kept";
  const passed = [...(builds?.newest.values() ?? [])].filter((r) => r.status === "completed").flatMap((r) => r.passedTests);
  const isDone = (id: string | null): boolean => completed || steps.some((s) => s.id === id && s.state === "done");
  const trouble = builds && !built && stage !== "out" ? troubleWith(builds, isDone, building.stuckAfter) : undefined;
  return {
    ...trouble,
    ...((built || stage === "building") && done.length > 0 ? { lines: agreedLines(done, passed) } : {}),
    ...(built ? { where: building.whereIs(builds?.runs.flatMap((r) => r.commits.map((c) => c.sha)) ?? []) } : {}),
    ...(stage === "kept" && closedOn ? { keptOn: closedOn } : {}),
  };
}

/**
 * A request nobody split is built as one step. It has no task of its own, so
 * once a build of it is recorded, one stands in to carry its progress.
 */
function stepsOf({ node, steps, completed }: PlanRequest, builds: RequestBuilds | undefined): AppNode[] {
  if (steps.length > 0 || !builds) return steps;
  return [{ id: `${node.id}:step`, kind: "step", label: node.label, state: completed ? "done" : "next", order: 0 }];
}

/**
 * Nothing is left to build: applied, completed or called off. Rex's
 * `isOpenChange` still counts a completed change that is not applied yet.
 */
export function isClosed(change: RuleNode): boolean {
  return !isOpenChange(change) || change.status === "completed";
}

/** The requests still open, in the order they would be built. */
export function pendingInOrder(plan: Plan): RuleNode[] {
  return inQueueOrder(plan, plan.index.entries.map((e) => e.node).filter((n) => n.type === "change" && !isClosed(n)));
}

/** Steps as they are built: one that waits on another comes after it. The plan's files list them by name. */
function inBuildOrder(plan: Plan, steps: RuleNode[]): RuleNode[] {
  const seen = new Set<RuleNode>();
  const out: RuleNode[] = [];
  const add = (step: RuleNode): void => {
    // Also ends the walk when steps wait on each other in a circle.
    if (seen.has(step)) return;
    seen.add(step);
    for (const ref of step.blockedBy ?? []) {
      const before = plan.index.resolve(ref);
      if (before && steps.includes(before)) add(before);
    }
    out.push(step);
  };
  steps.forEach(add);
  return out;
}

/** When it closed. A migrated change was applied long after it was completed, so that comes last. */
function closedAt(change: RuleNode): string | undefined {
  return change.completedAt ?? change.endedAt ?? change.appliedAt;
}

function closedTime(change: RuleNode): number {
  return Date.parse(closedAt(change) ?? change.lastModified ?? "") || 0;
}

/**
 * The order the queue would build them in: rex's own selection, then those it
 * would not start yet (waiting on another, or not sorted into the plan), by
 * priority and then as the plan lists them.
 */
function inQueueOrder(plan: Plan, open: RuleNode[]): RuleNode[] {
  const rank = new Map<RuleNode, number>();
  for (const unit of findActionableWork(plan.tree)) {
    for (let node: RuleNode | undefined = unit.change; node; node = plan.parentOf.get(node)) {
      if (!rank.has(node)) rank.set(node, rank.size);
    }
  }
  const last = rank.size;
  const priority = (node: RuleNode): number => PRIORITIES.indexOf((node as ChangeNode).priority ?? "medium");
  const place = (node: RuleNode): number => rank.get(node) ?? last + priority(node);
  return [...open].sort((a, b) => place(a) - place(b));
}

/**
 * How anybody will know it is finished: its own criteria. Splitting a change
 * moves them to its tasks, so one without any has what its tasks say.
 */
function finishLine(node: RuleNode): string[] {
  const own = Array.isArray(node.acceptanceCriteria) ? node.acceptanceCriteria.flatMap((line) => textOf(line) ?? []) : [];
  if (own.length > 0) return own;
  return (node.children ?? []).filter((c) => (c.type === "change" && !isCalledOff(c)) || isStep(c)).flatMap(finishLine);
}

/** Who asked for it is not recorded, so `source` is left out. */
function requestNode(change: RuleNode, done: string[], size: number, me: string | null): AppNode {
  const plain = textOf((change as ChangeNode).summary);
  const question = textOf(change.question);
  const holder = holderOf(change, me);
  return {
    id: change.id,
    kind: "request",
    label: clip(shownTitle(change), 80),
    said: change.title,
    done: done.join("\n"),
    ...(plain ? { plain } : {}),
    ...(question ? { question } : {}),
    priority: PRIORITY_WORD[(change as ChangeNode).priority ?? "medium"],
    size,
    ...(holder ? { holder } : {}),
  };
}

function holderOf(change: RuleNode, me: string | null): string | undefined {
  const assignee = textOf(change.assignee);
  if (!assignee || (me !== null && identityKey(assignee) === identityKey(me))) return undefined;
  return parseIdentity(assignee).name ?? assignee;
}

/** A request is about one part: the first it edits, else the first it works on. */
export function partOfRequest(plan: Plan, request: RuleNode): RuleNode | undefined {
  const { amends = [], touches = [] } = request as ChangeNode;
  return [...amends.map((a) => (a.delta === "added" ? (a.under ?? a.target) : a.target)), ...touches]
    .map((ref) => areaOf(plan, plan.index.resolve(ref)))
    .find((area) => area !== undefined);
}

function requestEdges(plan: Plan, node: RuleNode): AppEdge[] {
  const { blockedBy = [] } = node as ChangeNode;
  const edges: AppEdge[] = [];

  const about = partOfRequest(plan, node);
  if (about) edges.push({ kind: "about", from: node.id, to: about.id });

  const after = new Set(blockedBy.flatMap((ref) => requestOf(plan, plan.index.resolve(ref))?.id ?? []));
  for (const id of after) if (id !== node.id) edges.push({ kind: "after", from: node.id, to: id });

  const adds = new Set(addedAbilities(node).map(({ target }) => plan.index.resolve(target)?.id ?? target));
  for (const id of adds) edges.push({ kind: "adds", from: node.id, to: id });
  return edges;
}

/** The change a blocker belongs to: itself, or the one its task is in. */
function requestOf(plan: Plan, node: RuleNode | undefined): RuleNode | undefined {
  let current = node;
  while (current && current.type !== "change") current = plan.parentOf.get(current);
  return current;
}

function isCalledOff(node: RuleNode): boolean {
  return node.status === "deleted" || node.status === "cancelled";
}

/** A task that is done or still to do; one that was called off is not a step. */
export function isStep(node: RuleNode): boolean {
  return node.type === "task" && !isCalledOff(node);
}

function stepNode(step: RuleNode, order: number): AppNode {
  const note = textOf(step.summary);
  return {
    id: step.id,
    kind: "step",
    label: clip(shownTitle(step), 80),
    state: step.status === "completed" ? "done" : step.status === "in_progress" ? "working" : "next",
    order,
    ...(note ? { note } : {}),
  };
}
