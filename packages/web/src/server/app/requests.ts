/**
 * Everything asked for: the `request` and `step` records, from the plan's
 * change layer. Pure.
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
import type { AppEdge, AppNode } from "../../shared/index.js";
import { areaOf, clip, textOf, type Composed, type Plan } from "./plan.js";
import { addedAbilities } from "./product.js";

/** Closed requests sent, newest first. */
export const CLOSED_REQUESTS_SENT = 200;

/** Rex's priorities, first to last. A change without one is selected as medium. */
const PRIORITIES = ["critical", "high", "medium", "low"] as const;
const PRIORITY_WORD = { critical: "High", high: "High", medium: "Medium", low: "Low" } as const;

export interface ComposedRequests extends Composed {
  /** Closed requests left out. */
  leftOut: number;
  /** The day the first result was kept, those left out included. */
  firstKept?: string;
}

/** `me` is the current git user: a request of their own names no holder. */
export function composeRequests(plan: Plan, me: string | null): ComposedRequests {
  const changes = plan.index.entries.map((e) => e.node).filter((n) => n.type === "change");
  const pending = inQueueOrder(plan, changes.filter((c) => !isClosed(c)));
  const closed = changes.filter(isClosed).sort((a, b) => closedTime(b) - closedTime(a));

  const nodes: AppNode[] = [];
  const edges: AppEdge[] = [];
  [...pending, ...closed.slice(0, CLOSED_REQUESTS_SENT)].forEach((change, order) => {
    const steps = (change.children ?? []).filter(isStep);
    nodes.push(requestNode(change, order, steps.length, me));
    edges.push(...requestEdges(plan, change));
    steps.forEach((step, at) => {
      nodes.push(stepNode(step, at));
      edges.push({ kind: "step-of", from: step.id, to: change.id });
    });
  });

  const firstKept = closed.flatMap((c) => keptOn(c) ?? []).sort()[0];
  return { nodes, edges, leftOut: Math.max(0, closed.length - CLOSED_REQUESTS_SENT), ...(firstKept ? { firstKept } : {}) };
}

/**
 * Nothing is left to build: applied, completed or called off. Rex's
 * `isOpenChange` still counts a completed change that is not applied yet.
 */
function isClosed(change: RuleNode): boolean {
  return !isOpenChange(change) || change.status === "completed";
}

/** Closed with its work kept. A change that was called off kept nothing. */
function isKept(change: RuleNode): boolean {
  return isAppliedChange(change) || change.status === "completed";
}

/** When it closed. A migrated change was applied long after it was completed, so that comes last. */
function closedAt(change: RuleNode): string | undefined {
  return change.completedAt ?? change.endedAt ?? change.appliedAt;
}

function closedTime(change: RuleNode): number {
  return Date.parse(closedAt(change) ?? change.lastModified ?? "") || 0;
}

/** The day it was kept, as `YYYY-MM-DD`; nothing when that was not recorded. */
function keptOn(change: RuleNode): string | undefined {
  return isKept(change) ? closedAt(change)?.slice(0, 10) : undefined;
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
  return own.length > 0 ? own : (node.children ?? []).filter((c) => (c.type === "change" && !isCalledOff(c)) || isStep(c)).flatMap(finishLine);
}

/** Who asked for it is not recorded, so `source` is left out. */
function requestNode(change: RuleNode, order: number, size: number, me: string | null): AppNode {
  const done = finishLine(change);
  const plain = textOf((change as ChangeNode).summary);
  const question = textOf(change.question);
  const holder = holderOf(change, me);
  const kept = keptOn(change);
  return {
    id: change.id,
    kind: "request",
    label: clip(shownTitle(change), 80),
    said: change.title,
    stage: isKept(change) ? "kept" : isClosed(change) ? "out" : done.length > 0 ? "ready" : "idea",
    done: done.join("\n"),
    ...(plain ? { plain } : {}),
    ...(question ? { question } : {}),
    priority: PRIORITY_WORD[(change as ChangeNode).priority ?? "medium"],
    size,
    order,
    ...(holder ? { holder } : {}),
    ...(kept ? { keptOn: kept } : {}),
  };
}

function holderOf(change: RuleNode, me: string | null): string | undefined {
  const assignee = textOf(change.assignee);
  if (!assignee || (me !== null && identityKey(assignee) === identityKey(me))) return undefined;
  return parseIdentity(assignee).name ?? assignee;
}

function requestEdges(plan: Plan, node: RuleNode): AppEdge[] {
  const { amends = [], touches = [], blockedBy = [] } = node as ChangeNode;
  const edges: AppEdge[] = [];

  // A request is about one part: the first it edits, else the first it works on.
  const about = [...amends.map((a) => (a.delta === "added" ? (a.under ?? a.target) : a.target)), ...touches]
    .map((ref) => areaOf(plan, plan.index.resolve(ref)))
    .find((area) => area !== undefined);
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
function isStep(node: RuleNode): boolean {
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
