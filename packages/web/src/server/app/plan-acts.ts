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
import type { AppActName, AppActs, Draft, WayOn } from "../../shared/index.js";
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

/**
 * Save a draft as one change, with a task for each step in the order they are
 * built. Without one, what was typed is a change nobody agreed on yet.
 */
export function saveDraft(tree: V2Tree, args: AppActs["save"], now: Date): PlanEdit {
  const { said, question, answer, draft } = args;
  const title = clip(said, TITLE_LENGTH);
  // Two open requests cannot show one name. The new one then shows what was typed.
  const named = draft && draft.label !== title && !findNameCollision(tree.changes, draft.label);
  const added = addChangeNode(tree, {
    type: "change",
    title,
    ...(named ? { shortTitle: draft.label } : {}),
    ...(draft ? { summary: draft.plain, acceptanceCriteria: draft.done } : {}),
    description: answer ? `${said}\n\n${question ? `${question}\n` : ""}${answer}` : said,
    source: "app",
  }, { now });
  const { id } = added.node;

  let next = added.tree;
  let before: string | undefined;
  for (const step of draft?.plan ?? []) {
    // The plan's files list tasks by name, so what each waits on is what keeps their order.
    const task = addChangeNode(next, {
      type: "task", parentId: id, title: step.replace(/\s+/g, " "), ...(before ? { blockedBy: [before] } : {}),
    }, { now });
    next = task.tree;
    before = task.node.id;
  }

  if (draft?.fix !== undefined) next = marked(next, id, draft.fix);
  const part = draft?.part === undefined ? undefined : partNamed(planOf(next), draft.part);
  if (draft && part) {
    const placed = placeIn(next, id, part, draft, now);
    if (placed === "unclear") throw newOrFix((fix) => ({ act: "save", args: { ...args, draft: { ...draft, fix } } }));
    // A fix of nothing in that part waits in the Inbox to be sorted.
    if (placed !== "nothing-to-fix") next = placed;
  }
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
    if (args.fix !== undefined) request.fix = args.fix;
    const as = (fix: boolean): ActCall => ({ act: "sort-into", args: { ...args, fix } });
    const placed = placeIn(next, id, part, draftOf(request), now);
    if (placed === "unclear") throw newOrFix(as);
    if (placed === "nothing-to-fix") {
      throw new ActRefused(409, "This is a fix, and nothing in that part matches what it fixes.", [
        { label: "Choose another part", open: `/ask/${id}` }, { label: SOMETHING_NEW, ...as(false) },
      ]);
    }
    return edit(placed);
  }
  if (args.fix) throw new ActRefused(409, "This request already says what it adds, so it is not a fix.");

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

interface ActCall { act: AppActName; args: Record<string, unknown> }

const SOMETHING_NEW = "It's something new";

/** Asks the person which it is: each way on is the same act, with their answer in it. */
function newOrFix(as: (fix: boolean) => ActCall): ActRefused {
  const said = "Is this something new, or does it fix something that does not work? Say which, so it goes in the right place.";
  const ways: WayOn[] = [{ label: SOMETHING_NEW, ...as(false) }, { label: "It's a fix", ...as(true) }];
  return new ActRefused(409, said, ways);
}

/** The plan with the request marked as a fix, or as not one. */
function marked(tree: V2Tree, id: string, fix: boolean): V2Tree {
  const next = structuredClone(tree);
  (planOf(next).index.resolve(id) as Request).fix = fix;
  return next;
}

/**
 * Place a request in `part`: on what it works on there when that is clear, and
 * otherwise as something new the part will do. A fix is never something new, so
 * one that matches nothing there has no place in it. Whether it is one is what
 * the AI read or a person said, never a guess from its words.
 */
function placeIn(
  tree: V2Tree, id: string, part: RuleNode, { label, plain, done }: Omit<Draft, "plan" | "fix">, now: Date,
): V2Tree | "nothing-to-fix" | "unclear" {
  const plan = planOf(tree);
  const ranked = suggestPlacements(tree, [id], undefined, { area: part.id, now }).get(id)!;
  if ("error" in ranked) throw ranked.error;
  const { relation, tied, shortlist } = ranked.suggestion;
  // A rule kept in another part can bind this one. Placing on it would show the request over there.
  const best = shortlist.find((c) => areaOf(plan, plan.index.resolve(c.target))?.id === part.id);
  if (best && (relation === "touches" || (best.strength === "strong" && !tied))) {
    return recordPlacement(tree, id, { target: best.target, relation: "touches" }, now).tree;
  }
  const { fix } = plan.index.resolve(id) as Request;
  if (fix !== false) return fix ? "nothing-to-fix" : "unclear";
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

/** What a request already in the plan would have been drafted as. */
function draftOf(request: Request): Omit<Draft, "plan" | "fix"> {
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
