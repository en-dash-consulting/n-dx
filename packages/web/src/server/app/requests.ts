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
import type { AgreedLine, AppEdge, AppNode, FileShown, ToSave, WhereItIs } from "../../shared/index.js";
import {
  buildRecords, buildsByRequest, isLive, makersOf, stepProgress, troubleWith, type JudgedRun, type Owner, type RequestBuilds,
} from "./builds.js";
import { dayHere } from "./day-here.js";
import { listed } from "./plain.js";
import { areaOf, clip, textOf, type Composed, type Plan } from "./plan.js";
import { addedAbilities } from "./product.js";
import { stageOf, type RequestStage, type Trouble } from "./request-stage.js";
import { filesAbout } from "./run-facts.js";

/** Closed requests sent, newest first. */
export const CLOSED_REQUESTS_SENT = 200;

/** Rex's priorities, first to last. A change without one is selected as medium. */
export const PRIORITIES = ["critical", "high", "medium", "low"] as const;
const PRIORITY_WORD = { critical: "High", high: "High", medium: "Medium", low: "Low" } as const;

/** Why an open request would not be started now. The first that applies is said, so what no press gets past comes first. */
const HOLDS = ["no steps", "no part", "put off", "blocked", "waits", "nothing to wait for"] as const;

interface Hold {
  why: (typeof HOLDS)[number];
  /** The request or step it is about. */
  id: string;
}

/** A request as the plan alone tells it. */
export interface PlanRequest {
  node: AppNode;
  /** Its place among the requests the plan would start, from 1. What is being built is among them. */
  turn?: number;
  steps: AppNode[];
  edges: AppEdge[];
  /** Its finish line, a sentence each. */
  done: string[];
  applied: boolean;
  completed: boolean;
  calledOff: boolean;
  /** It is open still, and every step and request in it is done. */
  built: boolean;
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

/** A build this app asked for, where no run's record says it, or not all of it. */
export interface AskedBuild {
  /** "going" from the press until it ended. "done" is one that left only its copy of the person's files. */
  is: "waiting" | "going" | "stopped" | "failed" | "done";
  /** The task that was sent. */
  step: string;
  since: string;
  /** When its step was started, while that runs or is being stopped. */
  began?: string;
  /** The run it came to. */
  run?: string;
  /** Its place in line, from 1. */
  place?: number;
  trouble?: string;
  troubleWhy?: string;
  /** What it did is still in the folder, and it can be tried again to set it aside. */
  stillInFolder?: true;
  /** What a finished step made is not saved in the project yet. */
  notSaved?: true;
  /** The person's own files that were changed, saved in the project, or staged otherwise, while it was built. */
  filesKept?: string[];
  /** What there is to say of them. */
  filesSaid?: string;
}

/** What building came to, and the day it is read on. */
export interface Building {
  /** By the request's id. */
  asked?: ReadonlyMap<string, AskedBuild>;
  runs: readonly JudgedRun[];
  /** `YYYY-MM-DD`. */
  today: string;
  /** Failures in a row that stop a step from being started again. */
  stuckAfter: number;
  whereIs: (commits: readonly string[]) => WhereItIs;
  /** The file as it is now, when it is unsaved and can be saved. Without it nothing is offered. */
  unsaved?: (path: string) => FileShown | undefined;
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
    const innerOpen = (change.children ?? []).some((c) => c.type === "change" && !isClosed(c));
    owners.set(change.id, { request: change.id });
    for (const child of change.children ?? []) {
      if (child.type !== "change") own(owners, child, change.id, isStep(child) ? child.id : undefined);
    }
    return {
      node: requestNode(change, done, steps.length, me),
      ...(turn ? { turn } : {}),
      steps: steps.map(stepNode),
      edges: requestEdges(plan, change),
      done, applied, completed,
      calledOff: !applied && !completed && isClosed(change),
      built: !isClosed(change) && !innerOpen && steps.length > 0 && steps.every((s) => s.status === "completed"),
      innerOpen,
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
  const builds = buildsByRequest(withStillGoing(requests, building), owners);
  const staged = requests.map((request) => {
    const its = builds.get(request.node.id), asked = building.asked?.get(request.node.id);
    return { request, its, asked, stage: askedStage(request, its, asked) ?? requestStage(request, its, building.today) };
  });
  const turns = turnsOf(staged, building.stuckAfter);
  // A result nobody has decided on is never one of those left out.
  const isShut = (stage: RequestStage): boolean => stage === "kept" || stage === "out";
  const shut = staged.filter((s) => isShut(s.stage));
  const sent = [...staged.filter((s) => !isShut(s.stage)), ...shut.slice(0, CLOSED_REQUESTS_SENT)];

  const makers = makersOf(sent.flatMap((s) => s.its ?? []));
  const unsettled = new Set([...(building.asked?.values() ?? [])].flatMap(({ filesKept }) => filesKept ?? []));

  const nodes: AppNode[] = [];
  const edges: AppEdge[] = [];
  sent.forEach(({ request, its, asked, stage }, order) => {
    const steps = stepsOf(request, its), isComing = stage === "building" && !its?.runs.some(isLive), turn = turns.get(request);
    nodes.push({
      ...request.node, ...(turn ? { turn } : {}), stage, order, size: steps.length,
      ...builtFields(request, its, stage, building), ...askedFields(asked, stage, isComing), ...toSaveField(its, asked, stage, building, unsettled),
    });
    edges.push(...request.edges);
    if (asked && isComing) {
      const run = comingRun(request.node.id, asked);
      nodes.push(run);
      edges.push({ kind: "run-of", from: run.id, to: request.node.id });
    }
    for (const step of steps) {
      const run = its?.newest.get(step.id) ?? (request.steps.length === 0 ? its?.newest.get(null) : undefined);
      nodes.push(run ? { ...step, ...stepProgress(run) } : step);
      edges.push({ kind: "step-of", from: step.id, to: request.node.id });
    }
    if (!its) return;
    const records = buildRecords(request.node.id, its, makers, (run) =>
      owners.get(run.taskId)?.step ?? (request.steps.length === 0 ? steps[0]?.id : undefined));
    // A build the person stopped did not go wrong, though its record says it failed.
    const wasStopped = asked?.is === "stopped" ? asked.run : undefined;
    nodes.push(...records.nodes.map((n) => (n.id === wasStopped && n.failed ? withoutFailure(n) : n)));
    edges.push(...records.edges);
  });

  const firstKept = shut.flatMap((s) => (s.stage === "kept" && s.request.closedOn) || []).sort()[0];
  const leftOut = shut.slice(CLOSED_REQUESTS_SENT).filter((s) => s.stage === "kept").length;
  return { nodes, edges, leftOut, ...(firstKept ? { firstKept } : {}) };
}

/**
 * The runs, where the one a start of this app came to goes on until that build
 * is over: a run that is stopped or fails ends its record a moment before. One
 * that finished its step is over, and the next step is what comes.
 */
function withStillGoing(requests: readonly PlanRequest[], { runs, asked }: Building): readonly JudgedRun[] {
  const going = new Set(requests.flatMap((request) => {
    const { step, began } = asked?.get(request.node.id) ?? {};
    if (began === undefined || isStepDone(request, step!)) return [];
    const its = runs.filter((run) => run.taskId === step && (run.startedAt ?? "") >= began);
    return its.sort((a, b) => b.startedAt!.localeCompare(a.startedAt!)).slice(0, 1).filter((run) => !isLive(run));
  }));
  return going.size === 0 ? runs : runs.map((run) => (going.has(run) ? { ...run, status: "running", liveness: "live" } : run));
}

const isStepDone = ({ steps, completed }: PlanRequest, id: string | null): boolean =>
  completed || steps.some((s) => s.id === id && s.state === "done");

/**
 * The numbers in line: only what still waits has one. What is being built, was
 * stopped or failed too often to be started again is not in anybody's way.
 */
function turnsOf(
  staged: ReadonlyArray<{ request: PlanRequest; its: RequestBuilds | undefined; stage: RequestStage }>, stuckAfter: number,
): Map<PlanRequest, number> {
  const waiting = staged.filter(({ request, its, stage }) =>
    request.turn !== undefined && isWaiting(stage) && !troubleOfRequest(request, its, stuckAfter)?.stuck).map(({ request }) => request);
  return new Map(waiting.sort((a, b) => a.turn! - b.turn!).map((request, i) => [request, i + 1]));
}

const isWaiting = (stage: RequestStage): boolean => stage === "idea" || stage === "ready";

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

/**
 * What this app knows of a build before a run records it and after a person
 * stopped it. The plan and a run that is going know better.
 */
function askedStage(request: PlanRequest, builds: RequestBuilds | undefined, asked: AskedBuild | undefined): RequestStage | undefined {
  if (!asked || request.calledOff || builds?.runs.some(isLive)) return undefined;
  // The last step is finished a moment before the build is over.
  if (asked.is === "going") return "building";
  if (request.applied || request.completed || request.built) return undefined;
  return asked.is === "waiting" ? "building" : asked.is === "stopped" ? "out" : undefined;
}

/** It takes the place of what the runs say went wrong, except of why a build that has a record of its own failed. */
function askedFields(asked: AskedBuild | undefined, stage: RequestStage, isComing: boolean): Partial<AppNode> {
  if (!asked) return {};
  const { is, filesKept, filesSaid, trouble, troubleWhy, stillInFolder, notSaved } = asked;
  const names = filesKept ? { filesKept } : {};
  if (stage === "building") return { ...(isComing ? NO_TROUBLE : {}), ...names };
  const files = { ...(filesSaid ? { troubleWhy: filesSaid } : {}), ...names };
  const why = { ...(troubleWhy ? { troubleWhy } : {}), ...(stillInFolder ? { stillInFolder } : {}) };
  if (stage === "out" && is === "stopped") return { outWas: "building", ...NO_TROUBLE, ...(trouble ? { trouble } : {}), ...why, ...files };
  // The page of one that is built offers to save it. Carrying on with one that isn't does it first.
  if (stage === "trying" && notSaved) return { notSaved, trouble, ...why, ...files };
  const isOpen = stage === "idea" || stage === "ready";
  return { ...(is === "failed" && isOpen ? { ...(trouble ? { ...NO_TROUBLE, trouble } : {}), ...why } : {}), ...files };
}

/** As many as a page offers at once. */
const MOST_TO_SAVE = 200;

/**
 * The person's files its last build is about, when that did not finish and as
 * long as they are unsaved. Those a build of any request changed, which are the
 * `unsettled`, are decided on first. Of a file the AI only named, no more is
 * said than that.
 */
function toSaveField(
  builds: RequestBuilds | undefined, asked: AskedBuild | undefined, stage: RequestStage, { unsaved }: Building, unsettled: ReadonlySet<string>,
): { toSave?: ToSave } {
  const last = builds?.runs[0], isOver = stage === "idea" || stage === "ready" || (stage === "out" && asked?.is === "stopped");
  if (!last || !isOver || isLive(last) || last.status === "completed") return {};
  const files = filesAbout(last).filter((path) => !unsettled.has(path)).flatMap((path) => unsaved?.(path) ?? []);
  if (files.length === 0) return {};
  const said = last.mentioned
    ? { said: `The AI mentioned ${listed(files.map(({ path }) => path))}, which ${files.length === 1 ? "isn't" : "aren't"} saved yet.` } : {};
  return { toSave: {
    files: files.slice(0, MOST_TO_SAVE), ...(files.length > MOST_TO_SAVE ? { more: files.length - MOST_TO_SAVE } : {}), ...said,
  } };
}

/** Takes the place of what the runs said, and is not sent. */
const NO_TROUBLE = { trouble: undefined, troubleWhy: undefined, stuck: undefined, elsewhere: undefined };

/** A build that has no record yet: it waits for its turn, or is starting, or goes on with the next step. */
function comingRun(request: string, { is, since, place }: AskedBuild): AppNode {
  return {
    id: `${request}:waiting`, kind: "run", label: "Build", state: is === "waiting" ? "waiting" : "working", startedAt: since,
    ...(is === "waiting" && place !== undefined ? { place } : {}),
  };
}

function withoutFailure({ failed: _failed, ...run }: AppNode): AppNode {
  return run as AppNode;
}

/** What a request has from its builds, and what holds it: that can be a build that failed. */
function builtFields(
  request: PlanRequest, builds: RequestBuilds | undefined, stage: RequestStage, building: Building,
): Partial<AppNode> {
  const { done, closedOn, holds, turn } = request;
  const built = stage === "trying" || stage === "kept";
  const trouble = !built && stage !== "out" ? troubleOfRequest(request, builds, building.stuckAfter) : undefined;
  // The plan still has a turn for one that failed too often, and nothing starts it.
  const held = turn !== undefined && trouble?.stuck ? "failed" : heldBy(holds, builds);
  return {
    ...trouble,
    ...(held ? { held } : {}),
    // No run records that a test checks a certain line, so each is the person's to check.
    ...((built || stage === "building") && done.length > 0 ? { lines: done.map((said): AgreedLine => ({ said, by: "you" })) } : {}),
    ...(built ? { where: building.whereIs(builds?.runs.flatMap((r) => r.commits.map((c) => c.sha)) ?? []) } : {}),
    ...(stage === "kept" && closedOn ? { keptOn: closedOn } : {}),
  };
}

/** What is wrong with its newest build, while a step of it is not done. */
function troubleOfRequest(request: PlanRequest, builds: RequestBuilds | undefined, stuckAfter: number): Trouble | undefined {
  return builds && troubleWith(builds, (id) => isStepDone(request, id), stuckAfter);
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
export function startableIn(plan: Plan): RuleNode[] {
  return [...new Set<RuleNode>(findActionableWork(plan.tree).map((unit) => unit.change))];
}

/** Steps as they are built: one that waits on another comes after it. The plan's files list them by name. */
export function inBuildOrder(plan: Plan, steps: RuleNode[]): RuleNode[] {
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
export function withEnclosing(plan: Plan, change: RuleNode): RuleNode[] {
  const parent = plan.parentOf.get(change);
  return [change, ...(parent ? withEnclosing(plan, parent) : [])];
}

/**
 * Why rex would not start it: what holds the change or one it is inside, else
 * what holds its open steps. One that only holds other changes is never started itself.
 */
function holdsOf(plan: Plan, change: RuleNode, steps: readonly RuleNode[]): Hold[] {
  if (steps.length === 0 && changeWorkShape(change) === "container") return [];
  if (hasOnlyCalledOff(change)) return [{ why: "no steps", id: change.id }];
  const holds = withEnclosing(plan, change).flatMap((node) => holdsOn(plan, node))
    // What it still needs says why, so its own hold is not said beside that.
    .filter(({ why, id }) => why !== "blocked" || id !== change.id || !isHeldAsIdea(change));
  return holds.length > 0 ? holds : steps.filter((s) => s.status !== "completed").flatMap((step) => holdsOn(plan, step));
}

/** It was split, and every step of it was called off. Rex starts none of it then, not even the request itself. */
export const hasOnlyCalledOff = (change: RuleNode): boolean => changeWorkShape(change) === "tasks" && !(change.children ?? []).some(isStep);

function holdsOn(plan: Plan, node: RuleNode): Hold[] {
  const { index } = plan, { id, status, blockedBy = [] } = node as ChangeNode;
  // Rex goes on waiting for one that was called off, which nobody will ever finish.
  const before = blockedBy.map((ref) => index.resolve(ref)).filter((other) => other?.status !== "completed");
  const why: Array<Hold["why"] | false> = [
    status === "deferred" && "put off",
    status === "blocked" && "blocked",
    before.length > 0 && (before.every((other) => isOver(plan, other)) ? "nothing to wait for" : "waits"),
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

  // A request that is finished is kept first. A step has no more than its own status.
  const before = blockedBy.map((ref) => plan.index.resolve(ref))
    .filter((other) => !isOver(plan, other) || (other?.type === "change" && other.status === "completed"));
  const after = new Set(before.flatMap((other) => requestOf(plan, other)?.id ?? []));
  for (const id of after) if (id !== node.id) edges.push({ kind: "after", from: node.id, to: id });

  const adds = new Set(addedAbilities(node).map(({ target }) => plan.index.resolve(target)?.id ?? target));
  for (const id of adds) edges.push({ kind: "adds", from: node.id, to: id });
  return edges;
}

/** The change a blocker belongs to: itself, or the one its task is in. */
export function requestOf(plan: Plan, node: RuleNode | undefined): RuleNode | undefined {
  let current = node;
  while (current && current.type !== "change") current = plan.parentOf.get(current);
  return current;
}

/** Nothing can wait for it anymore: it is finished, was called off or is gone, or the request it is a step of is closed. */
export function isOver(plan: Plan, node: RuleNode | undefined): boolean {
  const request = requestOf(plan, node);
  return !node || !request || node.status === "completed" || isCalledOff(node) || isClosed(request);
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
