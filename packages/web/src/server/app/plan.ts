/**
 * What every composer of the desktop app's answer reads: the plan with its
 * lookups built once, and the rules for turning a record's text into a label.
 * Pure.
 *
 * @module web/server/app/plan
 */

import { indexTree } from "../rex-gateway.js";
import type { RuleNode, TreeIndex, V2Tree } from "../rex-gateway.js";
import type { AppEdge, AppNode } from "../../shared/index.js";

export interface Plan {
  tree: V2Tree;
  index: TreeIndex;
  parentOf: ReadonlyMap<RuleNode, RuleNode | undefined>;
}

/** Nodes and edges one composer adds to the answer. */
export interface Composed {
  nodes: AppNode[];
  edges: AppEdge[];
}

export function planOf(tree: V2Tree): Plan {
  const index = indexTree(tree);
  return { tree, index, parentOf: new Map(index.entries.map((e) => [e.node, e.parent])) };
}

/** The live area a product node sits in, itself when it is one. */
export function areaOf(plan: Plan, node: RuleNode | undefined): RuleNode | undefined {
  let current = node;
  while (current && current.type !== "area") current = plan.parentOf.get(current);
  return current;
}

/** A non-empty string, trimmed; anything else is undefined. */
export function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** `text` with every run of spaces and line breaks as one space. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** `text` on one line, cut at a word so it is at most `max` long. The pages refuse a longer label. */
export function clip(text: string, max: number): string {
  const line = oneLine(text);
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
