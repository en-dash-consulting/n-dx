/**
 * Puts the desktop app's answer together from what was read. Pure: the clock
 * is passed in, and is the only thing `version` does not cover.
 *
 * @module web/server/app/state
 */

import { createHash } from "node:crypto";
import { APP_CONTRACT } from "../../shared/index.js";
import type { AppState } from "../../shared/index.js";
import type { V2Tree } from "../rex-gateway.js";
import { planOf, type Composed } from "./plan.js";
import { composeProduct, composeProject, type ProjectFacts } from "./product.js";
import { composeRequests } from "./requests.js";

/** What reading the plan came to. `unread` counts the records in it that could not be read. */
export type PlanRead =
  | { of: "plan"; title: string; tree: V2Tree; unread: number }
  | { of: "none" | "old" | "broken" };

export interface AppFacts {
  project: Omit<ProjectFacts, "title">;
  plan: PlanRead;
  /** The current git user, or null when that could not be told. */
  me: string | null;
}

export function composeState({ project, plan: read, me }: AppFacts, now: Date): AppState {
  const composed: Composed = { nodes: [], edges: [] };
  const more: AppState["more"] = {};
  let firstKept: string | undefined;

  if (read.of === "plan") {
    const plan = planOf(read.tree);
    const product = composeProduct(plan);
    const requests = composeRequests(plan, me);
    composed.nodes.push(...product.nodes, ...requests.nodes);
    composed.edges.push(...product.edges, ...requests.edges);
    firstKept = requests.firstKept;
    if (requests.leftOut > 0) more.request = requests.leftOut;
  }

  const nodes = [
    { ...composeProject({ ...project, ...(read.of === "plan" ? { title: read.title } : {}) }), ...(firstKept ? { firstKept } : {}) },
    ...composed.nodes,
  ];
  const sent = new Set(nodes.map((n) => n.id));
  const said = planGap(read);
  const body: Omit<AppState, "version" | "now"> = {
    contract: APP_CONTRACT,
    nodes,
    // A request can come after one that was left out.
    edges: composed.edges.filter((e) => sent.has(e.from) && sent.has(e.to)),
    gaps: said ? [{ about: "plan", said }] : [],
    can: [],
    more,
  };
  const version = createHash("sha256").update(JSON.stringify(body)).digest("base64url");
  return { ...body, version, now: now.toISOString() };
}

/** What a person is told is missing from the plan, or null when nothing is. */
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
