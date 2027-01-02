/**
 * The two groups of records the desktop app gets from a project's plan and
 * builds, and what it is told when either could not be read. Pure.
 *
 * @module web/server/app/state
 */

import type { AppActName, AppGap } from "../../shared/index.js";
import type { V2Tree } from "../rex-gateway.js";
import type { JudgedRun } from "./builds.js";
import type { GroupRecords } from "./group.js";
import { planOf, type Composed } from "./plan.js";
import { composeProduct, composeProject, type ProjectFacts } from "./product.js";
import { composeRequests, readRequests, type Building, type PlanRequests } from "./requests.js";
import type { TryingNow } from "./try-acts.js";

/**
 * What reading the plan came to. `unread` counts the records in it that could not be read. "unset": n-dx isn't set up in
 * the project, so there is no plan either.
 */
export type PlanRead =
  | { of: "plan"; title: string; tree: V2Tree; unread: number }
  | { of: "unset" | "none" | "old" | "broken" };

/** The plan, read once: its product as a group, and its requests for {@link composeWork}. */
export interface ReadPlan {
  of: PlanRead["of"];
  title?: string;
  product: GroupRecords;
  requests: PlanRequests;
}

/** `me` is the current git user, or null when that could not be told. */
export function composePlan(read: PlanRead, me: string | null): ReadPlan {
  const gaps = planGaps(read);
  if (read.of !== "plan") {
    return { of: read.of, product: { nodes: [], edges: [], gaps }, requests: { requests: [], owners: new Map() } };
  }
  const plan = planOf(read.tree);
  const product = composeProduct(plan);
  const requests = readRequests(plan, me);
  return { of: "plan", title: read.title, product: { ...product, gaps, can: actsOn(product, requests) }, requests };
}

/** The acts this server has that would do something with the plan as it is. */
function actsOn(product: Composed, { requests }: PlanRequests): AppActName[] {
  const open = requests.filter((r) => !r.completed && !r.applied && !r.calledOff).length;
  const hasParts = product.nodes.some((n) => n.kind === "part");
  // What is saved can be built at once, also the very first request.
  const can: AppActName[] = ["read", "save", "build-now", "save-files", "my-version-back"];
  if (open > 0) can.push("agree", "stop-build", "carry-on");
  if (open > 0 && hasParts) can.push("sort-into");
  if (open > 1) can.push("build-sooner");
  return can;
}

export interface WorkFacts {
  project: Omit<ProjectFacts, "title">;
  plan: ReadPlan;
  building: Building;
  /** How many run records could not be read. */
  unreadRuns: number | "all";
  /** How many builds' logs could not be read. */
  unreadLogs: number;
  /** The file the project's name is in could not be read, or its name is not text. */
  unreadName: boolean;
  /** The project's own app, and what can be done with it. */
  trying: TryingNow;
}

/** The project, and every request with what was built for it. */
export function composeWork(
  { project, plan, building, unreadRuns, unreadLogs, unreadName, trying: { tryIt, can } }: WorkFacts,
): GroupRecords {
  const astray = building.runs.filter((run) => runsHere(run) && !plan.requests.owners.has(run.taskId)).length;
  const { nodes, edges, leftOut, firstKept } = composeRequests(plan.requests, building);
  const own = { ...composeProject({ ...project, title: plan.title }), ...(firstKept ? { firstKept } : {}), ...(tryIt ? { tryIt } : {}) };
  const all = [own, ...nodes];
  const sent = new Set([...plan.product.nodes, ...all].map((n) => n.id));
  return {
    nodes: all,
    // A request can come after one that was left out.
    edges: edges.filter((e) => sent.has(e.from) && sent.has(e.to)),
    gaps: [
      ...(unreadRuns !== 0 ? [{ about: "runs" as const, said: runsGap(unreadRuns) }] : []),
      ...(unreadLogs > 0 ? [{ about: "logs" as const, said: logsGap(unreadLogs) }] : []),
      ...(astray > 0 ? [{ about: "runs" as const, said: astrayGap(astray) }] : []),
      ...(unreadName
        ? [{ about: "code" as const, said: "The file that names this project could not be read, so its name or summary may be missing." }]
        : []),
    ],
    more: leftOut > 0 ? { request: leftOut } : {},
    can: nodes.some((n) => n.filesKept !== undefined) ? [...can, "files-back", "files-fine"] : can,
  };
}

/** A process of this computer is building it, also when it has gone quiet. */
function runsHere(run: JudgedRun): boolean {
  return run.liveness === "live" || (run.liveness === "unknown" && run.pid !== null);
}

function astrayGap(count: number): string {
  return `${count === 1 ? "One build is" : `${count} builds are`} running that could not be matched to a request.`;
}

function runsGap(unread: number | "all"): string {
  if (unread === "all") return "The records of this project's builds could not be read.";
  return unread === 1 ? "The record of one build could not be read." : `The records of ${unread} builds could not be read.`;
}

function logsGap(unread: number): string {
  return unread === 1 ? "The log of one build could not be read." : `The logs of ${unread} builds could not be read.`;
}

/** What a person is told is missing from the plan. */
function planGaps(read: PlanRead): AppGap[] {
  const gap = planGap(read);
  return gap ? [{ about: "plan", ...gap }] : [];
}

function planGap(read: PlanRead): Omit<AppGap, "about"> | null {
  switch (read.of) {
    case "unset":
      return { said: "n-dx isn't set up in this project yet. You can do that on its dashboard.", why: "not set up" };
    case "none":
      return { said: "This project has no plan yet.", why: "no plan" };
    case "old":
      return {
        said: "This project's plan is in an older format that these pages can't show. Its dashboard still shows it.", why: "older plan",
      };
    case "broken":
      return { said: "This project's plan could not be read." };
    case "plan":
      if (read.unread === 1) return { said: "One record in this project's plan could not be read." };
      // One with nothing in it was read too, so nothing is missing from it.
      return read.unread > 1 ? { said: `${read.unread} records in this project's plan could not be read.` } : null;
  }
}
