/**
 * A generated home for a change that has nowhere to go.
 *
 * Apply needs a change to amend or touch a product node (`change-has-target`).
 * A change created on a product layer with no capability to place it on, or
 * one nothing on the layer is relevant to, would otherwise be refused at apply
 * with no way forward but writing the product layer by hand. Instead, apply
 * gives it a home derived from the change itself, with no model call:
 *
 * - **Capability**: the change's title; its summary (or intent, or title) as
 *   the statement; the acceptance criteria of the change and its live tasks,
 *   de-duplicated, as capability criteria `c1`, `c2`, ….
 * - **Area**: the change's containing change when it is nested, otherwise the
 *   project (the PRD title). A live area with that title is reused; otherwise
 *   the change adds one at the product root.
 *
 * Both are recorded on the change as `added` amendments, so the change's own
 * record, its History lines and the commit show what was generated, and apply
 * writes them like any other amendment. Ids derive from the change's id, so a
 * preview and the apply that follows it generate the same nodes.
 *
 * A change is given a home only when it is open, not a spike, amends and
 * touches nothing, and rex's placement rules rank no candidate as strong or
 * possible. When one does rank, apply refuses and names it: placing the change
 * on a node that already exists is a person's choice, and a generated
 * duplicate would split the requirement in two.
 *
 * @module rex/core/generated-home
 */

import { createHash } from "node:crypto";
import type { Amendment, Criterion } from "../schema/v2.js";
import { indexTree, isOpenChange, type RuleNode, type V2Tree } from "../schema/v2-rules.js";
import { applyAmendments, ApplyAmendmentsError, type ApplyAmendmentsOptions, type ApplyAmendmentsResult } from "./apply-amendments.js";
import { ChangePlacementError, suggestPlacement } from "./change-place.js";

/** The title an unset PRD reads as (`store/prd-model-reader.ts`): not a project name to give an area. */
const DEFAULT_PRD_TITLE = "PRD";

/** The `summary` every generated amendment carries, so its History line says where the node came from. */
export const GENERATED_HOME_SUMMARY = "generated on apply: the change had no product node to place on";

export interface GeneratedHomeOptions {
  /** The PRD's title (`product/index.md`), used as the area's title for a change that is not nested. */
  productTitle?: string;
}

export interface GeneratedHome {
  /** The `added` amendments recorded on the change: the area (when new), then the capability. */
  amendments: Amendment[];
  area: { id: string; title: string; created: boolean };
  capability: { id: string; title: string };
}

/** A candidate strong or possible enough that apply names it instead of generating a home. */
export interface RelevantPlacement {
  target: string;
  title: string;
  type: string;
  strength: "strong" | "possible";
}

export type GeneratedHomeResult =
  | { kind: "none" }
  | { kind: "relevant"; candidate: RelevantPlacement }
  | { kind: "generated"; tree: V2Tree; home: GeneratedHome };

/**
 * What the change `changeRef` needs before apply: nothing (`none`: it has a
 * target, is a spike, or is not open), a person's placement on a relevant node
 * (`relevant`), or a generated home (`generated`, with a copy of `tree` whose
 * change carries the home's amendments). Pure: `tree` is never modified.
 */
export function generateHome(tree: V2Tree, changeRef: string, options: GeneratedHomeOptions = {}): GeneratedHomeResult {
  const index = indexTree(tree);
  const change = index.resolve(changeRef);
  if (!change || change.type !== "change" || !isOpenChange(change)) return { kind: "none" };
  if (change.spike === true || change.amends?.length || change.touches?.length) return { kind: "none" };

  const relevant = relevantCandidate(tree, change.id);
  if (relevant) return { kind: "relevant", candidate: relevant };

  const parentOf = new Map(index.entries.map((e) => [e.node.id, e.parent]));
  const container = parentOf.get(change.id);
  const areaTitle = (container?.type === "change" ? container.title : projectTitle(options.productTitle)) ?? change.title;
  const existing = index.entries.find(
    ({ node, root }) => root === "product" && node.type === "area" && sameTitle(node.title, areaTitle),
  )?.node;

  const areaId = existing?.id ?? derivedId(change.id, "area");
  const capabilityId = derivedId(change.id, "capability");
  const criteria = changeCriteria(change);
  const statement = firstText(change.summary, change.intent) ?? change.title;

  const amendments: Amendment[] = [
    ...(existing ? [] : [{ target: areaId, delta: "added" as const, type: "area" as const, title: areaTitle, summary: GENERATED_HOME_SUMMARY }]),
    {
      target: capabilityId,
      delta: "added",
      under: areaId,
      title: change.title,
      proposed: statement,
      ...(criteria.length ? { criteria: { add: criteria } } : {}),
      summary: GENERATED_HOME_SUMMARY,
    },
  ];

  const next = structuredClone(tree);
  const copy = indexTree(next).resolve(change.id)!;
  copy.amends = amendments;
  return {
    kind: "generated",
    tree: next,
    home: {
      amendments,
      area: { id: areaId, title: existing?.title ?? areaTitle, created: !existing },
      capability: { id: capabilityId, title: change.title },
    },
  };
}

/**
 * {@link applyAmendments}, after giving the change a generated home when it
 * needs one. A change with a relevant candidate is refused, naming it, rather
 * than meeting `change-has-target` with no way forward.
 */
export function applyAmendmentsWithHome(
  tree: V2Tree,
  changeRef: string,
  options: ApplyAmendmentsOptions,
  homeOptions: GeneratedHomeOptions = {},
): ApplyAmendmentsResult & { home?: GeneratedHome } {
  const home = generateHome(tree, changeRef, homeOptions);
  if (home.kind === "relevant") {
    const change = indexTree(tree).resolve(changeRef)!;
    const label = change.displayId ?? change.id;
    const { candidate } = home;
    throw new ApplyAmendmentsError(label, [
      `it neither amends nor touches a product node, and ${candidate.type} "${candidate.title}" (${candidate.target}) is a ${candidate.strength} match: ` +
        `place it there (rex change place ${label} --target=${candidate.target} --relation=touches), or mark it a spike`,
    ]);
  }
  if (home.kind === "none") return applyAmendments(tree, changeRef, options);
  return { ...applyAmendments(home.tree, changeRef, options), home: home.home };
}

function relevantCandidate(tree: V2Tree, changeId: string): RelevantPlacement | undefined {
  let shortlist;
  try {
    shortlist = suggestPlacement(tree, changeId).shortlist;
  } catch (err) {
    if (err instanceof ChangePlacementError) return undefined;
    throw err;
  }
  const best = shortlist.find((c) => c.strength !== "weak");
  if (!best) return undefined;
  const node = indexTree(tree).resolve(best.target);
  return { target: best.target, title: node?.title ?? best.target, type: node?.type ?? "capability", strength: best.strength as "strong" | "possible" };
}

/** The change's own acceptance criteria, then each live task's, de-duplicated, as capability criteria. */
function changeCriteria(change: RuleNode): Criterion[] {
  const texts: string[] = [...stringList(change.acceptanceCriteria)];
  for (const child of change.children ?? []) {
    if (child.type !== "task" || child.status === "deleted" || child.status === "cancelled") continue;
    texts.push(...stringList(child.acceptanceCriteria));
  }
  const seen = new Set<string>();
  const criteria: Criterion[] = [];
  for (const raw of texts) {
    const text = raw.trim();
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    criteria.push({ id: `c${criteria.length + 1}`, text });
  }
  return criteria;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function firstText(...values: unknown[]): string | undefined {
  for (const v of values) if (typeof v === "string" && v.trim()) return v.trim();
  return undefined;
}

function projectTitle(title: string | undefined): string | undefined {
  const t = title?.trim();
  return t && t !== DEFAULT_PRD_TITLE ? t : undefined;
}

function sameTitle(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** A UUID-shaped id derived from the change's id, so a preview and its apply name the same nodes. */
function derivedId(changeId: string, role: "area" | "capability"): string {
  const h = createHash("sha256").update(`${changeId}:generated-home:${role}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
