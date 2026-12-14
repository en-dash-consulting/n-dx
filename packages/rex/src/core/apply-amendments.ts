/**
 * Apply a change's amendments to the product layer (rex schema v2).
 *
 * Deterministic and model-free: the result depends on the tree, the change and
 * the options alone. Pure: works on a copy of the tree and returns it, so a
 * refused apply leaves the caller's tree as it was. Writing the result is the
 * caller's job (`writePrdModel`, under the PRD lock). Wired to nothing yet,
 * like the other v2 modules.
 *
 * Per amendment, in the order the change lists them:
 *
 * - **added** creates a capability `under` an area or capability, titled
 *   `title`, with `proposed` as its statement and `criteria.add` as its
 *   criteria. With `type: "constraint"` it creates a constraint `under` any
 *   live product node instead, with `proposed` as its statement and the
 *   amendment's `requirements` and `appliesTo`; a constraint has no capability criteria.
 *   With `type: "area"` (only a generated home writes one) it creates an area
 *   at the product root, with no `under` and `proposed` as its summary.
 *   `target` names the new node: a display id (`A4.9`) becomes its
 *   `displayId` and the id comes from `newId`; anything else is the id.
 * - **modified** edits a live capability or constraint: `proposed`, when
 *   present, replaces the statement (it is the reviewed text by the time a
 *   change is applied); `criteria.remove`, `replace` and `add` edit criteria
 *   by id, in that order. A requirement linked to a replaced criterion takes
 *   its new text, and one linked to a removed criterion goes, so the
 *   requirements never restate a rule the criteria dropped.
 * - **removed** retires the node: its status becomes `deleted`, the tombstone
 *   status every v2 rule skips. The file stays, with its History. The rules
 *   skip a tombstone's whole subtree, so a node with live descendants is
 *   refused unless the same change removes each of them too.
 *
 * Every amended node gets a History line in its body. Added and modified nodes
 * get `metAt` = {@link specHash} of the new spec (statement and criteria, never
 * the body) and lose `revisedAt`. The change gets `appliedAt`, the timestamp the
 * caller passes, and each amendment's `target` (and an added one's `under`) is
 * rewritten to the node id it resolved to, since a display id may later name
 * another node. Then `appliedAmendsHash` ({@link amendsHash} of the rewritten amends), so
 * an amendment edited after apply is reported ({@link amendsEditedAfterApply}),
 * not silently ignored. Applying confirms the change's targets, so its
 * `needsPlacement` is cleared. A change that only touches nodes gets these
 * stamps and leaves the product layer untouched.
 *
 * A modified or removed amendment with `base` (the target's spec hash when it
 * was drafted) is refused when the target's spec before this change no longer
 * hashes to it, unless the caller passes `force`: another edit changed the
 * node since, and applying would silently revert it.
 *
 * An open change whose live work ({@link unfinishedWork}) is not all completed
 * is refused, naming it: an applied change takes no new task and leaves the
 * change in flight, so its work closes first. A dry run passes
 * `allowOpenWork`, since it judges the amendments alone.
 *
 * Any problem refuses the whole apply with {@link ApplyAmendmentsError},
 * listing every problem found. Last, the v2 rules run on the result: an error
 * finding the input tree did not have refuses the apply too, with the findings,
 * except `change-placed-at-close` on another change: that appears only when
 * this apply makes placement possible.
 *
 * @module rex/core/apply-amendments
 */

import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Requirement } from "../schema/v1.js";
import { RequirementSchema } from "../schema/validate.js";
import { isDisplayId, type Amendment, type ChangeNode, type CriteriaDelta, type Criterion } from "../schema/v2.js";
import { checkV2Rules, dependsOnCycles, isAppliedChange, isOpenChange, specHash, type RuleFinding, type RuleNode, type V2Tree } from "../schema/v2-rules.js";
import { isUsableFrozenSlug, slugifyTitle } from "../store/folder-tree-serializer.js";
import { SUCCESSFUL_CHILD_STATUSES } from "./parent-completion.js";

export interface ApplyAmendmentsOptions {
  /** ISO timestamp stamped as the change's `appliedAt`. */
  appliedAt: string;
  /** Date written on History lines, and the reference time for the rules run on the result. */
  now: Date;
  /** Id for a node added under a display id. Default `randomUUID`. */
  newId?: () => string;
  /** Apply amendments whose `base` no longer matches their target's spec. */
  force?: boolean;
  /** Ids of live product nodes treated as retired by this change's removals too: a dry run's stand-in for other open changes' removals. */
  alsoRemoving?: ReadonlySet<string>;
  /** Apply although live tasks or nested changes are not completed: a dry run judging the amendments alone. */
  allowOpenWork?: boolean;
}

export interface AppliedAmendment {
  delta: Amendment["delta"];
  /** Id of the product node created, edited or retired. */
  nodeId: string;
  summary: string;
}

export interface ApplyAmendmentsResult {
  /** The tree with the amendments applied; the input tree is not modified. */
  tree: V2Tree;
  applied: AppliedAmendment[];
}

/** The problem a `modified` amendment with neither `proposed` nor a criteria delta reports. */
export const NOTHING_TO_MODIFY = "nothing to modify: no proposed text or capability criteria delta";

export class ApplyAmendmentsError extends Error {
  readonly problems: readonly string[];
  /** The rule findings the result introduced, when that is why apply refused. */
  readonly findings: readonly RuleFinding[];

  constructor(change: string, problems: readonly string[], findings: readonly RuleFinding[] = []) {
    super(`Cannot apply change ${change}: ${problems.join("; ")}`);
    this.name = "ApplyAmendmentsError";
    this.problems = problems;
    this.findings = findings;
  }
}

const HISTORY_HEADING = "## History";

/** Apply the amendments of the change `changeRef` (id, display id or alias) to `tree`. */
export function applyAmendments(tree: V2Tree, changeRef: string, options: ApplyAmendmentsOptions): ApplyAmendmentsResult {
  const next = structuredClone(tree);
  const change = resolve(next.changes, changeRef);
  if (!change || change.type !== "change") {
    throw new ApplyAmendmentsError(changeRef, [`no live change "${changeRef}"`]);
  }
  const label = change.displayId ?? change.id;
  if (!isOpenChange(change)) {
    const edited = editedAfterApply(change);
    const problems = isAppliedChange(change) ? [`already applied at ${change.appliedAt}`, ...(edited ? [edited] : [])] : [`it is ${change.status}`];
    throw new ApplyAmendmentsError(label, problems);
  }
  const unfinished = options.allowOpenWork ? [] : unfinishedWork(change);
  if (unfinished.length > 0) {
    throw new ApplyAmendmentsError(label, [`${describeWork(unfinished)} not completed; a change applies once its work is done`]);
  }
  const unapplied = options.allowOpenWork ? [] : unappliedNestedChanges(change);
  if (unapplied.length > 0) {
    throw new ApplyAmendmentsError(label, [`${describeWork(unapplied)} not applied; ${NESTED_FIRST}`]);
  }

  const amends = change.amends ?? [];
  const context: ApplyContext = { options, removing: new Set([...removedIds(next.product, amends), ...(options.alsoRemoving ?? [])]) };
  const date = options.now.toISOString().slice(0, 10);
  const problems: string[] = [];
  const applied: AppliedAmendment[] = [];
  /** Per amendment index, its target (and an added one's under) as node ids. */
  const stableRefs = new Map<number, { target: string; under?: string }>();
  for (const [i, amendment] of amends.entries()) {
    const fail = (message: string): void => {
      problems.push(`amendment ${i + 1} (${amendment.delta} ${amendment.target}): ${message}`);
    };
    if (amendment.base !== undefined && !checkBase(tree, next, amendment, options, fail)) continue;
    const node = APPLY[amendment.delta](next, amendment, context, fail);
    if (!node) continue;
    node.body = appendHistory(node.body, `- ${date} ${label} ${amendment.delta}: ${amendment.summary}`);
    applied.push({ delta: amendment.delta, nodeId: node.id, summary: amendment.summary });
    const under = amendment.delta === "added" && amendment.under !== undefined ? resolve(next.product, amendment.under)?.id : undefined;
    stableRefs.set(i, { target: node.id, ...(under !== undefined ? { under } : {}) });
  }
  if (problems.length > 0) throw new ApplyAmendmentsError(label, problems);

  // Stored by id: a display id can later name another node, which would rewrite this change's history.
  for (const [i, refs] of stableRefs) Object.assign(amends[i], refs);
  change.appliedAt = options.appliedAt;
  change.appliedAmendsHash = amendsHash(amends);
  delete change.needsPlacement;

  // Apply edits no other change, so another change's new change-placed-at-close
  // only means this apply gave the product layer its first capability or
  // constraint: a change that closed unplaced before is now placeable. Rules
  // report it; it is not this change's breakage, and refusing would leave the
  // product layer with nothing to place on forever.
  const introduced = newErrors(tree, next, options.now).filter((f) => f.rule !== "change-placed-at-close" || f.nodeId === change.id);
  if (introduced.length > 0) {
    throw new ApplyAmendmentsError(label, introduced.map((f) => `the result breaks ${f.rule}: ${f.message}`), introduced);
  }
  return { tree: next, applied };
}

/** What {@link applyAmendments} would refuse a change with, split by whether another open change causes it. */
export interface AmendmentProblems {
  /** Problems the amendments have against the product layer alone: refused now and after any other change closes. */
  always: readonly string[];
  /** Problems only other open changes cause: apply refuses until they are applied or closed. Empty when `always` is not. */
  pending: readonly string[];
  /** The open changes (display id or id) that amend, touch or sit in the way of what this change's amendments target; empty when `pending` is. */
  blockedBy: readonly string[];
}

export const NO_PROBLEMS: AmendmentProblems = { always: [], pending: [], blockedBy: [] };

/** Warnings for the `pending` problems of a stored change, naming the open changes in the way. */
export function pendingWarnings(pending: readonly string[], blockedBy: readonly string[]): string[] {
  if (pending.length === 0) return [];
  const who = blockedBy.length ? `Open change ${blockedBy.join(", ")} stands in the way` : "Another open change stands in the way";
  return [`${who}, so apply_change refuses until it is applied or closed: ${pending.join("; ")}`];
}

/**
 * The problems {@link applyAmendments} would refuse the change `changeRef`
 * with, or none. A dry run for the write tools that store amendments
 * (add_item, place_change): nothing edits an amendment once stored, so one
 * apply would always refuse is refused up front, in apply's own words.
 *
 * A problem that goes away when no other open change is in the way (a removal
 * of a node another open change still amends, or of one whose live descendants
 * another open change removes) is `pending`, not `always`. It is found by
 * running apply again on a tree where the other open changes' amends and
 * touches are gone and their removals count as done. Runs with `force`, since
 * a base that goes stale is apply's to judge later, and discards the result,
 * so no stamp (`appliedAt`, `metAt`) reaches the caller's tree.
 */
export function applyAmendmentsProblems(tree: V2Tree, changeRef: string, now: Date): AmendmentProblems {
  const full = dryRun(tree, changeRef, now);
  if (full.length === 0) return NO_PROBLEMS;
  const change = resolve(tree.changes, changeRef) as OpenChange | undefined;
  if (!change) return { always: full, pending: [], blockedBy: [] };

  const others = otherOpenChanges(tree.changes, change);
  const alsoRemoving = new Set<string>();
  for (const other of others) removedIds(tree.product, other.amends ?? []).forEach((id) => alsoRemoving.add(id));
  const alone = structuredClone(tree);
  const strip = (nodes: RuleNode[]): void => {
    for (const node of nodes) {
      if (node.type === "change" && node.id !== change.id && isOpenChange(node)) {
        delete node.amends;
        delete node.touches;
      }
      strip(node.children ?? []);
    }
  };
  strip(alone.changes);
  // What apply says with the others out of the way: its message can differ from the full run's (fewer descendants listed), so it stands as is.
  const always = dryRun(alone, changeRef, now, alsoRemoving);
  // A change that is refused anyway has nothing pending to warn about.
  const pending = always.length ? [] : full;
  return {
    always,
    pending,
    blockedBy: pending.length ? blockingChanges(tree, change, others) : [],
  };
}

function dryRun(tree: V2Tree, changeRef: string, now: Date, alsoRemoving?: ReadonlySet<string>): readonly string[] {
  try {
    applyAmendments(tree, changeRef, { appliedAt: now.toISOString(), now, force: true, allowOpenWork: true, ...(alsoRemoving ? { alsoRemoving } : {}) });
    return [];
  } catch (error) {
    if (error instanceof ApplyAmendmentsError) return error.problems;
    throw error;
  }
}

/** The live tasks and nested changes under `change` that are not completed: what its completion and its apply wait on. */
export function unfinishedWork(change: RuleNode): RuleNode[] {
  return (change.children ?? []).filter(
    (c) => (c.type === "task" || c.type === "change") && c.status !== "deleted" && !SUCCESSFUL_CHILD_STATUSES.has(c.status ?? "pending"),
  );
}

/** Why a container waits for the changes nested in it. */
export const NESTED_FIRST = "a change applies after the changes nested in it";

/**
 * The live changes nested directly in `change` that are not applied yet. A
 * container applies only once this is empty, so inner amendments land first.
 */
export function unappliedNestedChanges(change: RuleNode): RuleNode[] {
  return (change.children ?? []).filter((c) => c.type === "change" && c.status !== "deleted" && isOpenChange(c));
}

/** Names `nodes` for a refusal, with the verb: `task T-1, change CH-2 are`. */
export function describeWork(nodes: readonly RuleNode[]): string {
  return `${nodes.map((c) => `${c.type} ${c.displayId ?? c.id}`).join(", ")} ${nodes.length > 1 ? "are" : "is"}`;
}

type OpenChange = ChangeNode & RuleNode;

/** Every open change in `nodes` (and below) other than `change`. */
function otherOpenChanges(nodes: readonly RuleNode[], change: RuleNode): OpenChange[] {
  return nodes.flatMap((node) => [
    ...(node.type === "change" && node.id !== change.id && isOpenChange(node) ? [node as OpenChange] : []),
    ...otherOpenChanges(node.children ?? [], change),
  ]);
}

/** Labels of the `others` that amend, add under or touch a node `change`'s amendments target, or one below it. */
function blockingChanges(tree: V2Tree, change: OpenChange, others: readonly OpenChange[]): string[] {
  const hit = new Set<string>();
  for (const amendment of change.amends ?? []) {
    const target = resolve(tree.product, amendment.target, { throughDeleted: true });
    if (target) [target, ...liveDescendants(target)].forEach((n) => hit.add(n.id));
  }
  const names = (refs: readonly string[]): boolean =>
    refs.some((ref) => {
      const node = resolve(tree.product, ref, { throughDeleted: true });
      return node !== undefined && hit.has(node.id);
    });
  const refs = (o: OpenChange): string[] => [
    ...(o.amends ?? []).flatMap((a) => (a.delta === "added" ? (a.under !== undefined ? [a.under] : []) : [a.target])),
    ...(o.touches ?? []),
  ];
  return others.filter((o) => names(refs(o))).map((o) => o.displayId ?? o.id);
}

// ── Applied amends ───────────────────────────────────────────────

/**
 * The hash `appliedAmendsHash` records: SHA-256 hex of the amends as JSON with
 * object keys sorted, so key order never reads as an edit.
 */
export function amendsHash(amends: readonly Amendment[]): string {
  return createHash("sha256").update(canonicalJson(amends)).digest("hex");
}

/**
 * What an apply preview was judged on: SHA-256 hex of the change's amends and,
 * for each node an amendment names (its target, and an added one's `under`),
 * the live node it resolves to and that node's spec hash. An edit to an
 * amendment or to a targeted node's statement or criteria changes it; a
 * retitle does not. Undefined when `changeRef` names no live change.
 */
export function applyPreviewHash(tree: V2Tree, changeRef: string): string | undefined {
  const change = resolve(tree.changes, changeRef);
  if (!change || change.type !== "change") return undefined;
  const amends = change.amends ?? [];
  const targets = amends.flatMap((a) => [a.target, ...(a.delta === "added" && a.under !== undefined ? [a.under] : [])]).map((ref) => {
    const node = resolve(tree.product, ref);
    return node ? [ref, node.id, nodeSpecHash(node)] : [ref, null, null];
  });
  return createHash("sha256").update(canonicalJson({ change: change.id, amends, targets })).digest("hex");
}

export interface AmendsEditedAfterApply {
  /** Id of the applied change. */
  changeId: string;
  message: string;
}

/**
 * Applied changes whose amends no longer hash to their `appliedAmendsHash`:
 * an amendment edited or added after apply was never applied. A change applied
 * without the stamp cannot be checked and is not reported.
 */
export function amendsEditedAfterApply(tree: V2Tree): AmendsEditedAfterApply[] {
  const found: AmendsEditedAfterApply[] = [];
  const visit = (node: RuleNode): void => {
    const message = editedAfterApply(node);
    if (message) found.push({ changeId: node.id, message: `Change "${node.title}" ${message}` });
    for (const child of node.children ?? []) visit(child);
  };
  for (const node of tree.changes) visit(node);
  return found;
}

function editedAfterApply(change: RuleNode): string | undefined {
  if (change.type !== "change" || !isAppliedChange(change) || !change.appliedAmendsHash) return undefined;
  if (amendsHash(change.amends ?? []) === change.appliedAmendsHash) return undefined;
  return `had its amends edited after it was applied (appliedAmendsHash ${change.appliedAmendsHash}); the edits were never applied, so draft a new change for them`;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// ── Stale amendments and the result's rules ──────────────────────

/**
 * Whether `amendment`'s `base` still matches its target's spec before this
 * change (in `before`), or `force` is set; reports through `fail` when not.
 */
function checkBase(before: V2Tree, after: V2Tree, amendment: Amendment, { force }: ApplyAmendmentsOptions, fail: (message: string) => void): boolean {
  if (amendment.delta === "added") {
    fail("an added amendment has no base; its target does not exist until apply");
    return false;
  }
  const target = resolve(before.product, amendment.target, { throughDeleted: true });
  if (!target) {
    // Missing from the layer altogether: the delta reports it. Present only in `after`: an earlier amendment added it.
    if (resolve(after.product, amendment.target, { throughDeleted: true })) fail(`base is set, but ${amendment.target} did not exist before this change`);
    return true;
  }
  const current = nodeSpecHash(target);
  if (current === amendment.base || force) return true;
  fail(`base ${amendment.base} no longer matches the target's spec ${current}; another edit changed it since this amendment was drafted (pass force to apply anyway)`);
  return false;
}

/** Error findings in `after` that `before` did not have, compared by rule, node and message. */
export function newErrors(before: V2Tree, after: V2Tree, now: Date): RuleFinding[] {
  const key = (f: RuleFinding): string => `${f.rule}\0${f.nodeId}\0${f.message}`;
  const errors = (t: V2Tree): RuleFinding[] => checkV2Rules(t, { now }).filter((f) => f.severity === "error");
  const had = new Set(errors(before).map(key));
  const fresh = errors(after).filter((f) => !had.has(key(f)));
  if (!fresh.some((f) => f.rule === "depends-on-acyclic")) return fresh;
  // Retiring a member only shrinks or splits a dependsOn knot, which renames
  // its finding. A cycle whose members were all in one cycle before is that
  // knot, not a new one; anything else (a new dependsOn edge) is new.
  const beforeCycles = dependsOnCycles(before).map((ids) => new Set(ids));
  const afterCycles = new Map(dependsOnCycles(after).map((ids) => [ids[0], ids]));
  const preexisting = (f: RuleFinding): boolean => {
    const members = afterCycles.get(f.nodeId);
    return members !== undefined && beforeCycles.some((cycle) => members.every((id) => cycle.has(id)));
  };
  return fresh.filter((f) => f.rule !== "depends-on-acyclic" || !preexisting(f));
}

// ── Deltas ───────────────────────────────────────────────────────

interface ApplyContext {
  options: ApplyAmendmentsOptions;
  /** Ids of the live product nodes this change's removed amendments retire. */
  removing: ReadonlySet<string>;
}

/** Applies one amendment to the product layer and returns the node it acted on, or reports through `fail`. */
type DeltaApply = (
  tree: V2Tree,
  amendment: Amendment,
  context: ApplyContext,
  fail: (message: string) => void,
) => RuleNode | undefined;

const applyAdded: DeltaApply = ({ product, changes }, amendment, { options }, fail) => {
  // Retired nodes and changes count too: a reused id would share a state.yaml row with them.
  if (resolve([...product, ...changes], amendment.target, { includeDeleted: true })) {
    return void fail("a node in either layer, retired ones included, already has this id");
  }
  const type = amendment.type ?? "capability";
  if (type === "area") return addArea(product, amendment, options, fail);
  const constraint = type === "constraint";
  if (!amendment.under) {
    return void fail(`an added ${type} needs under (its parent ${constraint ? "product node" : "area or capability"})`);
  }
  const parent = resolve(product, amendment.under);
  if (!parent || (!constraint && parent.type !== "area" && parent.type !== "capability")) {
    return void fail(`under "${amendment.under}" is not a live ${constraint ? "product node" : "area or capability"}`);
  }
  const title = amendment.title?.trim();
  if (!title) return void fail(`an added ${type} needs a title`);
  const fields = constraint ? constraintFields(amendment, fail) : capabilityFields(amendment, fail);
  if (!fields) return undefined;

  const display = isDisplayId(amendment.target);
  const id = display ? (options.newId ?? randomUUID)() : amendment.target;
  if (display && resolve([...product, ...changes], id, { includeDeleted: true })) {
    return void fail(`the new id ${id} is already taken`);
  }
  const node = {
    id,
    type,
    title,
    slug: freeSlug(title, id, parent.children ?? []),
    ...(display ? { displayId: amendment.target } : {}),
    ...(amendment.proposed !== undefined ? { statement: amendment.proposed } : {}),
    ...fields,
    status: "pending",
  } as RuleNode;
  stampMet(node);
  parent.children = [...(parent.children ?? []), node];
  return node;
};

/**
 * A new area at the product root, from a generated home's amendment: `title`,
 * and `proposed` as its summary. An area holds no criteria or requirements,
 * and does not nest, so `under` is refused.
 */
function addArea(product: RuleNode[], amendment: Amendment, options: ApplyAmendmentsOptions, fail: (message: string) => void): RuleNode | undefined {
  if (amendment.under !== undefined) return void fail("an added area sits at the product root; it takes no under");
  if (amendment.criteria?.add?.length || amendment.criteria?.replace?.length || amendment.criteria?.remove?.length) {
    return void fail("an area has no capability criteria");
  }
  const title = amendment.title?.trim();
  if (!title) return void fail("an added area needs a title");
  const display = isDisplayId(amendment.target);
  const id = display ? (options.newId ?? randomUUID)() : amendment.target;
  const summary = amendment.proposed?.trim();
  const node = {
    id,
    type: "area",
    title,
    slug: freeSlug(title, id, product),
    ...(display ? { displayId: amendment.target } : {}),
    ...(summary ? { summary } : {}),
    status: "pending",
  } as RuleNode;
  product.push(node);
  return node;
}

/** A new capability's criteria, from `criteria.add`; undefined after reporting a problem. */
function capabilityFields(amendment: Amendment, fail: (message: string) => void): { criteria?: Criterion[] } | undefined {
  if (amendment.criteria?.replace?.length || amendment.criteria?.remove?.length) {
    return void fail("a new capability has no capability criteria to replace or remove; use criteria.add");
  }
  const criteria = amendment.criteria?.add ?? [];
  const duplicate = firstDuplicate(criteria.map((c) => c.id));
  if (duplicate) return void fail(`criterion ${duplicate} is added twice`);
  return criteria.length ? { criteria: criteria.map((c) => ({ ...c })) } : {};
}

const AppliesToSchema = z.union([z.literal("all"), z.array(z.string())]);

/** A new constraint's `requirements` and `appliesTo`, from the amendment; undefined after reporting a problem. */
function constraintFields(amendment: Amendment, fail: (message: string) => void): { requirements?: Requirement[]; appliesTo?: "all" | string[] } | undefined {
  const { criteria, requirements, appliesTo } = amendment;
  let ok = true;
  if (criteria?.add?.length || criteria?.replace?.length || criteria?.remove?.length) {
    ok = false;
    fail("a constraint has no capability criteria; state it in proposed and list its requirements");
  }
  const parsedRequirements = z.array(RequirementSchema).optional().safeParse(requirements);
  if (!parsedRequirements.success) {
    ok = false;
    fail("requirements must be a list of requirements");
  }
  const parsedAppliesTo = AppliesToSchema.optional().safeParse(appliesTo);
  if (!parsedAppliesTo.success) {
    ok = false;
    fail('appliesTo must be "all" or a list of product node references');
  }
  if (!ok) return undefined;
  return {
    ...(parsedRequirements.data?.length ? { requirements: parsedRequirements.data as Requirement[] } : {}),
    ...(parsedAppliesTo.data !== undefined ? { appliesTo: parsedAppliesTo.data } : {}),
  };
}

/** Criteria after a delta, and every id that does not fit them. */
export interface CriteriaDeltaResult {
  criteria: Criterion[];
  /** One message per misfit id; the delta applies only when empty. */
  problems: string[];
}

/**
 * Apply `delta` to a capability's `criteria`: remove, then replace, then add.
 * Removing or replacing an id the criteria lack, or adding one they have, is a
 * problem. Pure.
 */
export function applyCriteriaDelta(criteria: readonly Criterion[], delta: CriteriaDelta | undefined): CriteriaDeltaResult {
  let next = [...criteria];
  const problems: string[] = [];
  const has = (id: string): boolean => next.some((c) => c.id === id);
  for (const id of delta?.remove ?? []) {
    if (!has(id)) problems.push(`criterion ${id} to remove does not exist`);
    next = next.filter((c) => c.id !== id);
  }
  for (const replacement of delta?.replace ?? []) {
    if (!has(replacement.id)) problems.push(`criterion ${replacement.id} to replace does not exist`);
    next = next.map((c) => (c.id === replacement.id ? { ...replacement } : c));
  }
  for (const added of delta?.add ?? []) {
    if (has(added.id)) problems.push(`criterion ${added.id} to add already exists`);
    else next.push({ ...added });
  }
  return { criteria: next, problems };
}

/**
 * The delta that sets each of `set` (replacing an id `current` has, adding a
 * new one) and removes `remove`, or undefined when both are empty. Ids that do
 * not fit are left for {@link applyCriteriaDelta} to report. Pure.
 */
export function upsertCriteriaDelta(current: readonly Criterion[], set: readonly Criterion[], remove: readonly string[]): CriteriaDelta | undefined {
  if (!set.length && !remove.length) return undefined;
  const ids = new Set(current.map((c) => c.id));
  const add = set.filter((c) => !ids.has(c.id));
  const replace = set.filter((c) => ids.has(c.id));
  return {
    ...(add.length ? { add: [...add] } : {}),
    ...(replace.length ? { replace: [...replace] } : {}),
    ...(remove.length ? { remove: [...remove] } : {}),
  };
}

const applyModified: DeltaApply =({ product }, amendment, _options, fail) => {
  const node = resolve(product, amendment.target);
  if (!node || (node.type !== "capability" && node.type !== "constraint")) {
    return void fail("not a live capability or constraint");
  }
  const delta = amendment.criteria;
  const hasCriteriaDelta = Boolean(delta?.add?.length || delta?.replace?.length || delta?.remove?.length);
  if (amendment.proposed === undefined && !hasCriteriaDelta) return void fail(NOTHING_TO_MODIFY);
  if (hasCriteriaDelta && node.type !== "capability") return void fail("a constraint has no capability criteria");

  const { criteria, problems } = applyCriteriaDelta(node.type === "capability" ? node.criteria ?? [] : [], delta);
  if (problems.length) return void problems.forEach(fail);

  if (amendment.proposed !== undefined) node.statement = amendment.proposed;
  if (node.type === "capability" && hasCriteriaDelta) {
    followCriteria(node, node.criteria ?? [], delta!);
    if (criteria.length) node.criteria = criteria;
    else delete node.criteria;
  }
  stampMet(node);
  return node;
};

/**
 * Keep a capability's requirements in step with a criteria delta: the
 * requirement linked to a replaced criterion takes its new text as title and
 * acceptance criterion (its linked tests and command stay), and the one linked
 * to a removed criterion goes. A criterion's requirement is the one its
 * `requirement` field names, else `<capability id>:<criterion id>`, the id the
 * migration gives it. Requirements linked to no criterion are left alone.
 */
function followCriteria(node: RuleNode, before: readonly Criterion[], delta: CriteriaDelta): void {
  const requirements = node.requirements as Requirement[] | undefined;
  if (!requirements?.length) return;
  const linked = (id: string): string => {
    const named = before.find((c) => c.id === id)?.requirement;
    return typeof named === "string" ? named : `${node.id}:${id}`;
  };
  const removed = new Set((delta.remove ?? []).map(linked));
  const replaced = new Map((delta.replace ?? []).map((c) => [linked(c.id), c.text] as const));
  const next = requirements
    .filter((r) => !removed.has(r.id))
    .map((r) => {
      const text = replaced.get(r.id);
      return text === undefined ? r : { ...r, title: text.trim().replace(/[.;:,]+$/, ""), acceptanceCriteria: [text] };
    });
  if (next.length) node.requirements = next;
  else delete node.requirements;
}

const applyRemoved: DeltaApply = ({ product }, amendment, { removing }, fail) => {
  // An earlier amendment may have retired an ancestor of a target this change also removes.
  const node = resolve(product, amendment.target, { throughDeleted: true });
  if (!node) return void fail("not a live product node");
  const kept = liveDescendants(node).filter((d) => !removing.has(d.id));
  if (kept.length > 0) {
    return void fail(`live descendants ${kept.map((d) => d.displayId ?? d.id).join(", ")} would be hidden; remove them in this change too`);
  }
  node.status = "deleted";
  delete node.revisedAt;
  return node;
};

const APPLY: Readonly<Record<Amendment["delta"], DeltaApply>> = {
  added: applyAdded,
  modified: applyModified,
  removed: applyRemoved,
};

// ── Helpers ──────────────────────────────────────────────────────

/** Record that the node's current spec is met: `metAt` is its hash, and it is no longer revised. */
export function stampMet(node: RuleNode): void {
  if (node.type === "capability" || node.type === "constraint") node.metAt = nodeSpecHash(node);
  delete node.revisedAt;
}

/** {@link specHash} of the node's spec: a capability's statement and criteria, a constraint's statement, nothing for an area. */
export function nodeSpecHash(node: RuleNode): string {
  if (node.type === "capability") return specHash({ statement: node.statement, criteria: node.criteria });
  return specHash({ statement: node.type === "constraint" ? node.statement : undefined });
}

/**
 * The first live node in `nodes` (depth first) whose id, display id or alias is
 * `ref`. `includeDeleted` matches retired nodes too; `throughDeleted` still
 * skips them but searches their subtrees.
 */
export function resolve(
  nodes: readonly RuleNode[],
  ref: string,
  { includeDeleted = false, throughDeleted = false } = {},
): RuleNode | undefined {
  for (const node of nodes) {
    const retired = node.status === "deleted" && !includeDeleted;
    if (retired && !throughDeleted) continue;
    if (!retired && (node.id === ref || node.displayId === ref || node.aliases?.includes(ref))) return node;
    const hit = resolve(node.children ?? [], ref, { includeDeleted, throughDeleted });
    if (hit) return hit;
  }
  return undefined;
}

/**
 * The slug for a new node: its title's slug, or that slug with the first six
 * id characters when a sibling holds it already (compared ignoring case, as
 * the writer does, which refuses any clash left) or it cannot be frozen
 * (`con`, `aux`, `nul` on Windows, or `index`: the writer refuses those too). Existing siblings keep
 * their frozen slugs.
 */
export function freeSlug(title: string, id: string, siblings: readonly { slug: string }[]): string {
  const taken = new Set(siblings.map((s) => s.slug.toLowerCase()));
  const base = slugifyTitle(title);
  if (!taken.has(base) && isUsableFrozenSlug(base)) return base;
  return `${base}-${id.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6) || "item"}`;
}

/** Ids of the live product nodes the removed amendments in `amends` target, resolved before any is applied. */
function removedIds(product: readonly RuleNode[], amends: readonly Amendment[]): Set<string> {
  const ids = new Set<string>();
  for (const amendment of amends) {
    if (amendment.delta !== "removed") continue;
    const node = resolve(product, amendment.target, { throughDeleted: true });
    if (node) ids.add(node.id);
  }
  return ids;
}

/** Every live node below `node`; a retired child's subtree is already hidden. */
export function liveDescendants(node: RuleNode): RuleNode[] {
  return (node.children ?? []).flatMap((child) => (child.status === "deleted" ? [] : [child, ...liveDescendants(child)]));
}

function firstDuplicate(values: readonly string[]): string | undefined {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) return value;
    seen.add(value);
  }
  return undefined;
}

/**
 * `body` with `line` appended to its History section, which is created at the end when missing.
 * The line is collapsed to one: a newline would let "## ..." become a body heading and split History.
 */
export function appendHistory(body: string | undefined, rawLine: string): string {
  const line = rawLine.replace(/\s+/g, " ").trim();
  const text = (body ?? "").trimEnd();
  const lines = text === "" ? [] : text.split("\n");
  const section = historySection(lines);
  if (!section) return [...(lines.length ? [...lines, ""] : []), HISTORY_HEADING, "", line].join("\n");
  const { start, end } = section;
  // Insert after the section's last non-blank line, keeping blank lines before the next heading.
  let at = end;
  while (at > start + 1 && lines[at - 1].trim() === "") at--;
  // A list line straight after prose would join its paragraph.
  const gap = at === start + 1 || !lines[at - 1].startsWith("- ") ? [""] : [];
  return [...lines.slice(0, at), ...gap, line, ...lines.slice(at)].join("\n");
}

/**
 * `body` without its History section, trimmed: the notes it holds outside
 * History. Empty when the body is only History (or none), as one a change's
 * apply created is.
 */
export function bodyNotes(body: string | undefined): string {
  const lines = (body ?? "").split("\n");
  const section = historySection(lines);
  return (section ? [...lines.slice(0, section.start), ...lines.slice(section.end)] : lines).join("\n").trim();
}

/** The History section of `lines`: its heading's index to the next `#` or `##` heading's (or the end). */
function historySection(lines: readonly string[]): { start: number; end: number } | undefined {
  const start = lines.findIndex((l) => l.trim() === HISTORY_HEADING);
  if (start === -1) return undefined;
  const end = lines.findIndex((l, i) => i > start && /^#{1,2} /.test(l));
  return { start, end: end === -1 ? lines.length : end };
}
