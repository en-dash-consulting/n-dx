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

import { awaitsPlacement, changeWorkShape, findActionableWork, isAppliedChange, isOpenChange } from "../rex-gateway.js";
import type { ChangeNode, RuleNode } from "../rex-gateway.js";
import { shownTitle } from "../prd-io.js";
import { identityKey, parseIdentity } from "../../shared/index.js";
import type { AgreedLine, AppEdge, AppNode, WhereItIs } from "../../shared/index.js";
import {
  buildRecords, buildsByRequest, isLive, makersOf, stepProgress, troubleWith, type JudgedRun, type Owner, type RequestBuilds,
} from "./builds.js";
import { dayHere } from "./day-here.js";
import { areaOf, clip, textOf, type Composed, type Plan } from "./plan.js";
import { addedAbilities } from "./product.js";
import { stageOf, type RequestStage } from "./request-stage.js";

/** Closed requests sent, newest first. */
export const CLOSED_REQUESTS_SENT = 200;

/** Rex's priorities, first to last. A change without one is selected as medium. */
export const PRIORITIES = ["critical", "high", "medium", "low"] as const;
const PRIORITY_WORD = { critical: "High", high: "High", medium: "Medium", low: "Low" } as const;

/** Why an open request would not be started now. The first that applies is said. */
const HOLDS = ["put off", "blocked", "waits", "no part"] as const;

interface Hold {
  why: (typeof HOLDS)[number];
  /** The request or step it is about. */
  id: string;
}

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
  /** What keeps it from being started. Empty when it has a turn, and when nothing in it is left to start. */
  holds: Hold[];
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
  /** Kept requests left out. */
  leftOut: number;
  /** The day the first result was kept, those left out included. */
  firstKept?: string;
}

/** `me` is the current git user: a request of their own names no holder. */
export function readRequests(plan: Plan, me: string | null): PlanRequests {
  const changes = plan.index.entries.map((e) => e.node).filter((n) => n.type === "change");
  // Several steps of one request can be started; its turn is that of the first.
  const startable = startableIn(plan);
  const turns = new Map(startable.map((change, i) => [change, i + 1]));
  const pending = pendingInOrder(plan, startable);
  const closed = changes.filter(isClosed).sort((a, b) => closedTime(b) - closedTime(a));
  const owners = new Map<string, Owner>();
  const requests = [...pending, ...closed].map((change): PlanRequest => {
    const steps = inBuildOrder(plan, (change.children ?? []).filter(isStep));
    const done = finishLine(change);
    const applied = isAppliedChange(change);
    const completed = change.status === "completed";
    const closedOn = dayHere(closedAt(change) ?? "");
    const turn = turns.get(change);
    owners.set(change.id, { request: change.id });
    for (const child of change.children ?? []) {
      if (child.type !== "change") own(owners, child, change.id, isStep(child) ? child.id : undefined);
    }
    return {
      node: { ...requestNode(change, done, steps.length, me), ...(turn ? { turn } : {}) },
      steps: steps.map(stepNode),
      edges: requestEdges(plan, change),
      done, applied, completed,
      calledOff: !applied && !completed && isClosed(change),
      innerOpen: (change.children ?? []).some((c) => c.type === "change" && !isClosed(c)),
      ...(closedOn ? { closedOn } : {}),
      holds: turn || isClosed(change) ? [] : holdsOf(plan, change, steps),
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
  const leftOut = shut.slice(CLOSED_REQUESTS_SENT).filter((s) => s.stage === "kept").length;
  return { nodes, edges, leftOut, ...(firstKept ? { firstKept } : {}) };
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

/** What a request has from its builds, and what holds it: that can be a build that failed. */
function builtFields(
  { steps, done, completed, closedOn, holds }: PlanRequest, builds: RequestBuilds | undefined, stage: RequestStage, building: Building,
): Partial<AppNode> {
  const built = stage === "trying" || stage === "kept";
  const held = heldBy(holds, builds);
  const isDone = (id: string | null): boolean => completed || steps.some((s) => s.id === id && s.state === "done");
  const trouble = builds && !built && stage !== "out" ? troubleWith(builds, isDone, building.stuckAfter) : undefined;
  return {
    ...trouble,
    ...(held ? { held } : {}),
    // No run records that a test checks a certain line, so each is the person's to check.
    ...((built || stage === "building") && done.length > 0 ? { lines: done.map((said): AgreedLine => ({ said, by: "you" })) } : {}),
    ...(built ? { where: building.whereIs(builds?.runs.flatMap((r) => r.commits.map((c) => c.sha)) ?? []) } : {}),
    ...(stage === "kept" && closedOn ? { keptOn: closedOn } : {}),
  };
}

/** Hench puts off what it built when that failed or ran out of time. After any other end it stays in line. */
const PUTS_OFF = new Set(["failed", "timeout"]);

function heldBy(holds: readonly Hold[], builds: RequestBuilds | undefined): string | undefined {
  const failed = holds.some(({ why, id }) => why === "put off" && PUTS_OFF.has(builds?.runs.find((r) => r.taskId === id)?.status ?? ""));
  return failed ? "failed" : HOLDS.find((why) => holds.some((h) => h.why === why));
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
export function pendingInOrder(plan: Plan, startable: readonly RuleNode[] = startableIn(plan)): RuleNode[] {
  return inQueueOrder(plan, startable, plan.index.entries.map((e) => e.node).filter((n) => n.type === "change" && !isClosed(n)));
}

/** The requests rex would start, the next one first. */
function startableIn(plan: Plan): RuleNode[] {
  return [...new Set<RuleNode>(findActionableWork(plan.tree).map((unit) => unit.change))];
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
function inQueueOrder(plan: Plan, startable: readonly RuleNode[], open: RuleNode[]): RuleNode[] {
  const rank = new Map<RuleNode, number>();
  for (const change of startable) {
    for (const node of withEnclosing(plan, change)) if (!rank.has(node)) rank.set(node, rank.size);
  }
  const last = rank.size;
  const priority = (node: RuleNode): number => PRIORITIES.indexOf((node as ChangeNode).priority ?? "medium");
  const place = (node: RuleNode): number => rank.get(node) ?? last + priority(node);
  return [...open].sort((a, b) => place(a) - place(b));
}

/** A change and those it is inside, from the inside out. */
function withEnclosing(plan: Plan, change: RuleNode): RuleNode[] {
  const parent = plan.parentOf.get(change);
  return [change, ...(parent ? withEnclosing(plan, parent) : [])];
}

/**
 * Why rex would not start it: what holds the change or one it is inside, else
 * what holds its open steps. One that only holds other changes is never started itself.
 */
function holdsOf(plan: Plan, change: RuleNode, steps: readonly RuleNode[]): Hold[] {
  if (steps.length === 0 && changeWorkShape(change) === "container") return [];
  const holds = withEnclosing(plan, change).flatMap((node) => holdsOn(plan, node))
    // What it still needs says why, so its own hold is not said beside that.
    .filter(({ why, id }) => why !== "blocked" || id !== change.id || !isHeldAsIdea(change));
  return holds.length > 0 ? holds : steps.filter((s) => s.status !== "completed").flatMap((step) => holdsOn(plan, step));
}

function holdsOn({ index }: Plan, node: RuleNode): Hold[] {
  const { id, status, blockedBy = [] } = node as ChangeNode;
  const why: Array<Hold["why"] | false> = [
    status === "deferred" && "put off",
    status === "blocked" && "blocked",
    blockedBy.some((ref) => index.resolve(ref)?.status !== "completed") && "waits",
    awaitsPlacement(index, node) && "no part",
  ];
  return why.flatMap((w) => (w ? [{ why: w, id }] : []));
}

/**
 * How anybody will know it is finished: its own criteria. Splitting a change
 * moves them to its tasks, so one without any has what its tasks say.
 */
export function finishLine(node: RuleNode): string[] {
  const own = Array.isArray(node.acceptanceCriteria) ? node.acceptanceCriteria.flatMap((line) => textOf(line) ?? []) : [];
  if (own.length > 0) return own;
  return (node.children ?? []).filter((c) => (c.type === "change" && !isCalledOff(c)) || isStep(c)).flatMap(finishLine);
}

/** Somebody said how anybody will know it is finished, and no question about it is open. */
export function isAgreed(change: RuleNode): boolean {
  return finishLine(change).length > 0 && textOf(change.question) === undefined;
}

/** The source of a request that was saved here. */
export const APP_SOURCE = "app";

/**
 * This app keeps it from being built until somebody agrees on it. Rex knows no
 * idea, so its status says "blocked"; one somebody else blocked is not this.
 */
export function isHeldAsIdea(change: RuleNode): boolean {
  return change.status === "blocked" && (change as ChangeNode).source === APP_SOURCE && !isAgreed(change);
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
