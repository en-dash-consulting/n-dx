/**
 * The records the desktop app gets from the plan, and what it is told when
 * there is no plan to read. Pure.
 *
 * @module web/server/app/state
 */

import type { AppGap } from "../../shared/index.js";
import type { V2Tree } from "../rex-gateway.js";
import type { GroupRecords } from "./group.js";
import { planOf, type Composed } from "./plan.js";
import { composeProduct, composeProject, type ProjectFacts } from "./product.js";
import { composeRequests } from "./requests.js";

/** What reading the plan came to. `unread` counts the records in it that could not be read. */
export type PlanRead =
  | { of: "plan"; title: string; tree: V2Tree; unread: number }
  | { of: "none" | "old" | "broken" };

export interface PlanFacts {
  project: Omit<ProjectFacts, "title">;
  plan: PlanRead;
  /** The current git user, or null when that could not be told. */
  me: string | null;
}

export function composePlan({ project, plan: read, me }: PlanFacts): GroupRecords {
  const composed: Composed = { nodes: [], edges: [] };
  let firstKept: string | undefined;
  let leftOut = 0;

  if (read.of === "plan") {
    const plan = planOf(read.tree);
    const product = composeProduct(plan);
    const requests = composeRequests(plan, me);
    composed.nodes.push(...product.nodes, ...requests.nodes);
    composed.edges.push(...product.edges, ...requests.edges);
    ({ firstKept, leftOut } = requests);
  }

  const nodes = [
    { ...composeProject({ ...project, ...(read.of === "plan" ? { title: read.title } : {}) }), ...(firstKept ? { firstKept } : {}) },
    ...composed.nodes,
  ];
  const sent = new Set(nodes.map((n) => n.id));
  return {
    nodes,
    // A request can come after one that was left out.
    edges: composed.edges.filter((e) => sent.has(e.from) && sent.has(e.to)),
    gaps: planGaps(read),
    more: leftOut > 0 ? { request: leftOut } : {},
  };
}

/** What a person is told is missing from the plan. */
function planGaps(read: PlanRead): AppGap[] {
  const said = planGap(read);
  return said ? [{ about: "plan", said }] : [];
}

function planGap(read: PlanRead): string | null {
  switch (read.of) {
    case "none":
      return "This project has no plan yet.";
    case "old":
      return "This project's plan is in an older format that this app can't show.";
    case "broken":
      return "This project's plan could not be read.";
    case "plan":
      if (read.unread === 1) return "One record in this project's plan could not be read.";
      if (read.unread > 1) return `${read.unread} records in this project's plan could not be read.`;
      return read.tree.product.length + read.tree.changes.length === 0 ? "This project's plan is empty so far." : null;
  }
}
