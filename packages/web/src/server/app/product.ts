/**
 * What the project is and what it does: the `project`, `part`, `ability` and
 * `rule` records, from the plan's product layer. Pure.
 *
 * @module web/server/app/product
 */

import { isOpenChange } from "../rex-gateway.js";
import type { ChangeNode, RuleNode } from "../rex-gateway.js";
import type { AppEdge, AppNode } from "../../shared/index.js";
import { areaOf, clip, textOf, type Composed, type Plan } from "./plan.js";

/** The answer holds one project, so its id only has to be stable. */
export const PROJECT_ID = "project";

/** The title rex gives a plan nobody named. It says nothing, and the pages never say "PRD". */
const UNNAMED_PLAN = "PRD";

export interface ProjectFacts {
  /** The plan's own title. */
  title?: string;
  /** The project's name outside the plan, used when the plan has none. */
  name: string;
  description?: string;
}

/** Who uses it and what it runs on are left out: nothing records them. */
export function composeProject(facts: ProjectFacts): AppNode {
  const title = textOf(facts.title);
  const summary = textOf(facts.description);
  return {
    id: PROJECT_ID,
    kind: "project",
    label: clip(title && title !== UNNAMED_PLAN ? title : facts.name, 60),
    ...(summary ? { summary } : {}),
    open: true,
  };
}

export function composeProduct(plan: Plan): Composed {
  const nodes: AppNode[] = [];
  const edges: AppEdge[] = [];
  const building = nodesBeingBuilt(plan);
  const built = nodesBuilt(plan);
  let parts = 0;
  let abilities = 0;

  for (const { node, root } of plan.index.entries) {
    if (root !== "product") continue;
    if (node.type === "area") {
      const one = textOf(node.summary)?.split(/\n\s*\n/)[0];
      nodes.push({ id: node.id, kind: "part", label: clip(node.title, 60), ...(one ? { one } : {}), order: parts++ });
    } else if (node.type === "capability") {
      // One that was met still works while a change edits it.
      const state = node.metAt || built.has(node) ? "works" : building.has(node) ? "building" : "planned";
      nodes.push({ id: node.id, kind: "ability", label: clip(node.title, 120), state, order: abilities++ });
      const part = areaOf(plan, node);
      if (part) edges.push({ kind: "ability-of", from: node.id, to: part.id });
    } else if (node.type === "constraint") {
      nodes.push({ id: node.id, kind: "rule", label: clip(node.title, 120) });
      const part = partOfRule(plan, node);
      if (part) edges.push({ kind: "rule-of", from: node.id, to: part.id });
    }
  }

  const coming = comingAbilities(plan, abilities);
  return { nodes: [...nodes, ...coming.nodes], edges: [...edges, ...coming.edges] };
}

/** Abilities an open change adds, which the product layer does not hold until the change is applied. */
function comingAbilities(plan: Plan, firstOrder: number): Composed {
  const nodes = new Map<string, AppNode>();
  const edges: AppEdge[] = [];
  for (const { node: change } of plan.index.entries) {
    if (!isOpenChange(change)) continue;
    const state = isBuilt(change) ? "works" : isUnderWay(change) ? "building" : "planned";
    for (const { target, title, under } of addedAbilities(change)) {
      if (plan.index.resolve(target)) continue;
      const known = nodes.get(target);
      if (known) {
        if (state === "works" || (state === "building" && known.state === "planned")) known.state = state;
        continue;
      }
      const label = clip(title ?? change.title, 120);
      nodes.set(target, { id: target, kind: "ability", label, state, order: firstOrder + nodes.size });
      const part = areaOf(plan, under ? plan.index.resolve(under) : undefined);
      if (part) edges.push({ kind: "ability-of", from: target, to: part.id });
    }
  }
  return { nodes: [...nodes.values()], edges };
}

/** The capabilities `change` adds, as its amendments name them. */
export function addedAbilities(change: RuleNode): Array<{ target: string; title?: string; under?: string }> {
  return ((change as ChangeNode).amends ?? []).filter((a) => a.delta === "added" && (a.type ?? "capability") === "capability");
}

/**
 * Work on the change has begun: being placed is not enough to say it is being
 * built. One that was begun stays in progress when its build stops, so its tasks
 * say whether it is: one of them is, or all are done and nobody has kept it yet.
 */
function isUnderWay(change: RuleNode): boolean {
  const tasks = (change.children ?? []).filter((c) => c.type === "task" && c.status !== "cancelled" && c.status !== "deleted");
  return tasks.some((t) => t.status === "in_progress") || (change.status === "in_progress" && tasks.every((t) => t.status === "completed"));
}

/** The work is finished, though an open change is not applied yet: its request is sent as trying or kept. */
function isBuilt(change: RuleNode): boolean {
  return change.status === "completed";
}

/** What a finished change not applied yet has built. A node it removes was not built by it. */
function nodesBuilt(plan: Plan): Set<RuleNode> {
  const out = new Set<RuleNode>();
  for (const { node } of plan.index.entries) {
    if (!isOpenChange(node) || !isBuilt(node)) continue;
    for (const { target, delta } of (node as ChangeNode).amends ?? []) {
      const amended = delta === "removed" ? undefined : plan.index.resolve(target);
      if (amended) out.add(amended);
    }
  }
  return out;
}

function nodesBeingBuilt(plan: Plan): Set<RuleNode> {
  const out = new Set<RuleNode>();
  for (const { node } of plan.index.entries) {
    if (!isOpenChange(node) || !isUnderWay(node)) continue;
    for (const { target } of (node as ChangeNode).amends ?? []) {
      const amended = plan.index.resolve(target);
      if (amended) out.add(amended);
    }
  }
  return out;
}

/** The one part a rule holds. A rule that binds several, or everything, names none. */
function partOfRule(plan: Plan, rule: RuleNode): RuleNode | undefined {
  const own = areaOf(plan, rule);
  if (own) return own;
  const appliesTo = rule.type === "constraint" ? rule.appliesTo : undefined;
  if (!Array.isArray(appliesTo)) return undefined;
  const parts = new Set(appliesTo.map((ref) => areaOf(plan, plan.index.resolve(ref))));
  return parts.size === 1 ? [...parts][0] : undefined;
}
