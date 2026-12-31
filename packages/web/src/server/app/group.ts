/**
 * The one shape every part of the desktop app's answer has: a group of records
 * that is composed, serialized and hashed once, then kept (`kept.ts`).
 *
 * The answer's version is a hash of its groups' hashes, so an unchanged answer
 * is recognised without building it, and a changed one is put together from
 * text that is already serialized. Pure.
 *
 * @module web/server/app/group
 */

import { createHash } from "node:crypto";
import { APP_CONTRACT } from "../../shared/index.js";
import type { AppGap, AppState } from "../../shared/index.js";
import type { Composed } from "./plan.js";

/** What a group adds to the answer. Nothing in it may change only because the clock moved. */
export interface GroupRecords extends Composed {
  gaps?: AppGap[];
  more?: AppState["more"];
  /** The acts these records make possible. */
  can?: AppState["can"];
}

export interface Group {
  hash: string;
  /** The members of each list, serialized, without the brackets. */
  nodes: string;
  edges: string;
  gaps: string;
  more: AppState["more"];
  can: AppState["can"];
}

export function groupOf({ nodes, edges, gaps = [], more = {}, can = [] }: GroupRecords): Group {
  const text = { nodes: members(nodes), edges: members(edges), gaps: members(gaps) };
  const hash = createHash("sha256");
  for (const part of [text.nodes, text.edges, text.gaps, JSON.stringify([more, can])]) hash.update(part).update("\n");
  return { ...text, more, can, hash: hash.digest("base64url") };
}

/** Changes whenever a record in any group does. */
export function versionOf(groups: readonly Group[]): string {
  const hash = createHash("sha256").update(String(APP_CONTRACT));
  for (const group of groups) hash.update(group.hash);
  return hash.digest("base64url");
}

/** The whole answer as JSON: an `AppState`. */
export function answerOf(groups: readonly Group[], now: Date): string {
  const list = (part: "nodes" | "edges" | "gaps"): string => `[${groups.flatMap((g) => g[part] || []).join(",")}]`;
  const more: AppState["more"] = Object.assign({}, ...groups.map((g) => g.more));
  const can = groups.flatMap((g) => g.can);
  return `{"contract":${APP_CONTRACT},"version":${JSON.stringify(versionOf(groups))},"now":${JSON.stringify(now.toISOString())}`
    + `,"nodes":${list("nodes")},"edges":${list("edges")},"gaps":${list("gaps")}`
    + `,"can":${JSON.stringify(can)},"more":${JSON.stringify(more)}}`;
}

function members(records: readonly unknown[]): string {
  return JSON.stringify(records).slice(1, -1);
}
