/**
 * The acts that edit the plan: saving a draft, agreeing on a finish line,
 * sorting a request into a part, and building it sooner. Pure: each takes the
 * plan and answers with the one to write, or throws {@link ActRefused}.
 *
 * A page's part is an area, and the plan places a change on an ability or a
 * rule, never on an area. {@link placeIn} is where the two meet.
 *
 * @module web/server/app/plan-acts
 */

import { addChangeNode, findNameCollision, recordPlacement, recordProposal, suggestPlacements } from "../rex-gateway.js";
import type { ChangeNode, RuleNode, V2Tree } from "../rex-gateway.js";
import type { AppActs, Draft } from "../../shared/index.js";
import { areaOf, clip, planOf, textOf, type Plan } from "./plan.js";
import { ActRefused } from "./refusal.js";
import { isClosed, isStep, partOfRequest, pendingInOrder, PRIORITIES } from "./requests.js";

export interface PlanEdit {
  /** The plan to write; the one passed in is not modified. */
  tree: V2Tree;
  /** The request it made or changed. */
  id: string;
  /** What the activity log says was done. */
  log: { event: string; detail: string };
}

type Request = RuleNode & ChangeNode;

/** The longest title a request takes from what was typed. All of it is kept as the request's intent. */
const TITLE_LENGTH = 120;

/** Save a draft as one change, with a task for each step in the order they are built. */
export function saveDraft(tree: V2Tree, { said, question, answer, draft }: AppActs["save"], now: Date): PlanEdit {
  const title = clip(said, TITLE_LENGTH);
  // Two open requests cannot show one name. The new one then shows what was typed.
  const named = draft.label !== title && !findNameCollision(tree.changes, draft.label);
  const added = addChangeNode(tree, {
    type: "change",
    title,
    ...(named ? { shortTitle: draft.label } : {}),
    summary: draft.plain,
    description: answer ? `${said}\n\n${question ? `${question}\n` : ""}${answer}` : said,
    acceptanceCriteria: draft.done,
    source: "app",
  }, { now });
  const { id } = added.node;

  let next = added.tree;
  let before: string | undefined;
  for (const step of draft.plan) {
    // The plan's files list tasks by name, so what each waits on is what keeps their order.
    const task = addChangeNode(next, {
      type: "task", parentId: id, title: step.replace(/\s+/g, " "), ...(before ? { blockedBy: [before] } : {}),
    }, { now });
    next = task.tree;
    before = task.node.id;
  }

  const part = draft.part === undefined ? undefined : partNamed(planOf(next), draft.part);
  if (part) next = placeIn(next, id, part, draft, now) ?? next;
  return { tree: next, id, log: { event: "item_added", detail: `Added change: ${title} (via app)` } };
}

/** Answer a request's open question, or set how anybody will know it is finished. */
export function agree(tree: V2Tree, { id, done, answer }: AppActs["agree"]): PlanEdit {
  const next = structuredClone(tree);
  const request = openRequest(planOf(next), id);
  if (answer !== undefined) {
    const question = textOf(request.question);
    if (!question) throw new ActRefused(409, "This request has no question waiting for an answer.");
    request.intent = [textOf(request.intent), `${question}\n${answer}`].filter(Boolean).join("\n\n");
    delete request.question;
  }
  if (done !== undefined) {
    // An ability it adds that took its criteria from the old finish line takes them from the new one.
    const before = JSON.stringify(request.acceptanceCriteria ?? []);
    for (const amendment of request.amends ?? []) {
      const { delta, criteria } = amendment;
      if (delta === "added" && criteria?.add && JSON.stringify(criteria.add.map((c) => c.text)) === before) {
        amendment.criteria = { ...criteria, add: criteriaOf(done) };
      }
    }
    request.acceptanceCriteria = done;
  }
  return { tree: next, id: request.id, log: { event: "item_edited", detail: "Agreed on what was asked (via app)" } };
}

/** Put a request in a part of the product, taking it out of the one it was in. */
export function sortInto(tree: V2Tree, args: AppActs["sort-into"], now: Date): PlanEdit {
  const next = structuredClone(tree);
  const plan = planOf(next);
  const request = openRequest(plan, args.id);
  const { id } = request;
  const part = partNamed(plan, args.part);
  if (!part) {
    throw new ActRefused(404, "That part is not in this project anymore.", [{ label: "Choose another part", open: `/ask/${id}` }]);
  }
  const edit = (sorted: V2Tree): PlanEdit => ({ tree: sorted, id, log: { event: "change_placed", detail: `in ${part.title} (via app)` } });
  if (partOfRequest(plan, request) === part && !request.needsPlacement) return edit(tree);

  const own = request.amends ?? [];
  delete request.amends;
  delete request.touches;
  request.needsPlacement = true;
  if (own.length === 0) {
    const placed = placeIn(next, id, part, draftOf(request), now);
    if (!placed) {
      throw new ActRefused(409, "This looks like a fix, and nothing in that part matches what it fixes.", [
        { label: "Choose another part", open: `/ask/${id}` },
      ]);
    }
    return edit(placed);
  }

  // What it adds goes with it, in the words it already had. An edit of something that exists can't.
  let moved = next;
  for (const { delta, type = "capability", title, summary, proposed, criteria } of own) {
    if (delta !== "added" || type === "area") {
      throw new ActRefused(409, "This request already says exactly what it changes, so it can't be put in another part.");
    }
    moved = recordProposal(moved, id, {
      type,
      under: part.id,
      title: title ?? request.title,
      ...(summary !== undefined ? { summary } : {}),
      ...(proposed !== undefined ? { proposed } : {}),
      ...(criteria?.add ? { criteria: { add: criteria.add } } : {}),
    }, now).tree;
  }
  return edit(moved);
}

/**
 * Move a request up the order things are built in: to the lowest priority that
 * puts it before one it now comes after, so there is still room above it.
 */
export function buildSooner(tree: V2Tree, { id: ref }: AppActs["build-sooner"]): PlanEdit {
  const { id, priority: own = "medium" } = openRequest(planOf(tree), ref);
  const waitingBehind = (plan: Plan): number => pendingInOrder(plan).findIndex((r) => r.id === id);
  const before = waitingBehind(planOf(tree));
  const edit = (sooner: V2Tree, detail: string): PlanEdit =>
    ({ tree: sooner, id, log: { event: "item_edited", detail: `${detail} (via app)` } });
  if (before === 0) return edit(tree, "Already first to be built");

  for (let level = PRIORITIES.indexOf(own); level >= 0; level--) {
    const next = structuredClone(tree);
    const plan = planOf(next);
    const request = openRequest(plan, id);
    const priority = PRIORITIES[level]!;
    request.priority = priority;
    // A step's own priority counts before its request's, so a lower one would hold it back.
    for (const step of (request.children ?? []).filter(isStep) as Request[]) {
      if (step.priority && PRIORITIES.indexOf(step.priority) > level) step.priority = priority;
    }
    if (waitingBehind(plan) < before) return edit(next, `Priority set to ${priority} to build it sooner`);
  }
  throw new ActRefused(409, "This request can't go any sooner. What comes before it is just as urgent, or has to be built first.");
}

/**
 * Place a request in `part`: on what it works on there when that is clear, and
 * otherwise as something new the part will do. A fix is never something new, so
 * one with nothing to work on there has no place in it: undefined.
 */
function placeIn(
  tree: V2Tree, id: string, part: RuleNode, { label, plain, done }: Omit<Draft, "plan">, now: Date,
): V2Tree | undefined {
  const plan = planOf(tree);
  const ranked = suggestPlacements(tree, [id], undefined, { area: part.id, now }).get(id)!;
  if ("error" in ranked) throw ranked.error;
  const { relation, tied, shortlist } = ranked.suggestion;
  // A rule kept in another part can bind this one. Placing on it would show the request over there.
  const best = shortlist.find((c) => areaOf(plan, plan.index.resolve(c.target))?.id === part.id);
  if (best && (relation === "touches" || (best.strength === "strong" && !tied))) {
    return recordPlacement(tree, id, { target: best.target, relation: "touches" }, now).tree;
  }
  // Rex also says "touches" of any title without a verb it knows, so that alone does not make it a fix.
  if (relation === "touches" && isFix(plan.index.resolve(id) as Request, label)) return undefined;
  return recordProposal(tree, id, {
    type: "capability",
    under: part.id,
    title: label,
    summary: plain,
    proposed: plain,
    ...(done.length > 0 ? { criteria: { add: criteriaOf(done) } } : {}),
  }, now).tree;
}

/** A finish line as the criteria of the ability it is for. */
function criteriaOf(done: string[]): Array<{ id: string; text: string }> {
  return done.map((text, i) => ({ id: `c${i + 1}`, text }));
}

/** "Fix the login" and "The login is broken", but not "Email me when a run fails". */
const FIX_WORDING = new RegExp("^\\s*(?:fix(?:es)?|hotfix|bugfix|repair|patch)\\b"
  + "|\\b(?:is|are|keeps?)\\s+(?:broken|crashing|failing)\\b|\\b(?:do(?:es)?n['’]t|do(?:es)? not|won['’]t|stopped)\\s+work", "i");

/** It is marked as a fix, or its words say something that is there is wrong. */
function isFix(request: Request, label: string): boolean {
  return request.fix === true || FIX_WORDING.test(request.title) || FIX_WORDING.test(label);
}

/** What a request already in the plan would have been drafted as. */
function draftOf(request: Request): Omit<Draft, "plan"> {
  const label = textOf(request.shortTitle) ?? request.title;
  return { label, plain: textOf(request.summary) ?? request.title, done: request.acceptanceCriteria ?? [] };
}

function partNamed(plan: Plan, ref: string): RuleNode | undefined {
  const node = plan.index.resolve(ref);
  return node?.type === "area" ? node : undefined;
}

function openRequest(plan: Plan, ref: string): Request {
  const node = plan.index.resolve(ref);
  if (node?.type !== "change") throw new ActRefused(404, "This request is not in the plan anymore.");
  if (isClosed(node)) throw new ActRefused(409, "This request is already finished or was called off, so it can't be changed.");
  return node as Request;
}
