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
import { answersIn } from "./act-args.js";
import { areaOf, clip, oneLine, planOf, textOf, type Plan } from "./plan.js";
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

/** Saving the same thing again this soon is a button pressed twice, or an answer that never arrived. */
const SAME_SAVE_MS = 60_000;

/** How many things a fix can be of are offered at once. A page can offer the rest: any in the part is taken. */
const MOST_OFFERED = 6;

/**
 * Save a draft as one change, with a task for each step in the order they are
 * built. Without one, what was typed is a change nobody agreed on yet. Saved
 * twice in a row, it is the one that is there already.
 */
export function saveDraft(tree: V2Tree, args: AppActs["save"], now: Date): PlanEdit {
  const { said, draft } = args;
  const title = clip(said, TITLE_LENGTH);
  // Two open requests cannot show one name. The new one then shows what was typed.
  const named = draft && draft.label !== title && !findNameCollision(tree.changes, draft.label);
  const added = addChangeNode(tree, {
    type: "change",
    title,
    ...(named ? { shortTitle: draft.label } : {}),
    ...(draft ? { summary: draft.plain, acceptanceCriteria: draft.done } : {}),
    description: wordsOf(args),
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
    if (placed === "unclear") {
      throw newOrFix("It's a fix, sort it later", (fix) => ({ act: "save", args: { ...args, draft: { ...draft, fix } } }));
    }
    // A fix of nothing certain in that part waits to be sorted, where a person says what it fixes.
    if (placed !== "nothing-to-fix") next = placed;
  }
  const twin = savedJustNow(planOf(next), id, draft?.label, now);
  if (twin) return { tree, id: twin, log: { event: "item_edited", detail: "Already saved (via app)" } };
  return { tree: next, id, log: { event: "item_added", detail: `Added change: ${title} (via app)` } };
}

/**
 * What was typed, each answer under what was asked, and what the plan took for
 * granted. That was written before the person changed any line, so the lines win.
 */
function wordsOf(args: AppActs["save"]): string {
  const answers = answersIn(args).map(({ question, answer }) => (question ? `${question}\n${answer}` : answer));
  const assumed = args.draft?.assumed;
  const granted = assumed ? [`Taken for granted, unless what was agreed on says otherwise: ${assumed}`] : [];
  return [args.said, ...answers, ...granted].join("\n\n");
}

/**
 * The open request that was saved a moment ago and is the same as the one with
 * `id` in every way a person can see. `label` is the name that one was to have:
 * it shows what was typed instead when the first one took the name.
 */
function savedJustNow(plan: Plan, id: string, label: string | undefined, now: Date): string | undefined {
  const seen = (request: RuleNode): string => {
    const { title, intent, summary, acceptanceCriteria, fix, children } = request as Request;
    // The files keep no order of their own, so a step's place is what it waits for.
    const steps = ((children ?? []) as Request[])
      .map((step) => [step.title, ...(step.blockedBy ?? []).map((before) => plan.index.resolve(before)?.title)].join("\n")).sort();
    return JSON.stringify([title, intent, summary, acceptanceCriteria, fix, steps, partOfRequest(plan, request)?.id].map((v) => v ?? null));
  };
  const own = plan.index.resolve(id) as Request;
  const mine = seen(own);
  return (plan.tree.changes as Request[]).find((other) => {
    const age = Math.abs(now.getTime() - Date.parse(other.createdAt ?? ""));
    const sameName = other.shortTitle === own.shortTitle || other.shortTitle === label;
    return other.id !== id && age < SAME_SAVE_MS && !isClosed(other) && sameName && seen(other) === mine;
  })?.id;
}

/**
 * Answer a request's open question, or set how anybody will know it is
 * finished. An answer to a question that is no longer the open one is refused.
 */
export function agree(tree: V2Tree, { id, done, question: answered, answer }: AppActs["agree"]): PlanEdit {
  const next = structuredClone(tree);
  const request = openRequest(planOf(next), id);
  if (answer !== undefined) {
    const question = textOf(request.question);
    if (!question) throw new ActRefused(409, "This request has no question waiting for an answer.");
    if (answered !== undefined && oneLine(answered) !== oneLine(question)) {
      throw new ActRefused(409, "The question changed while you were answering, so nothing was saved.",
        [{ label: "See the question", open: `/ask/${request.id}` }], { needs: "changed-since" });
    }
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

/**
 * Put a request in a part of the product, taking it out of the one it was in.
 * A fix goes on what it fixes there, which a person says when it is not clear.
 */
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
  if (request.spike) {
    throw new ActRefused(409, "This request is something to find out. It changes nothing in the product, so it has no part.");
  }
  const own = request.amends ?? [];
  const fix = args.fixes === undefined ? args.fix : true;
  if (fix && own.some(({ delta }) => delta === "added" || delta === "removed")) {
    throw new ActRefused(409, "This request already says what it adds or takes out, so it is not a fix.");
  }
  if (fix !== undefined) request.fix = fix;
  if (args.fixes === undefined && partOfRequest(plan, request) === part && !request.needsPlacement) {
    return edit(fix === undefined ? tree : next);
  }

  delete request.amends;
  delete request.touches;
  request.needsPlacement = true;
  if (own.length === 0) {
    const as = (answer: { fix: boolean } | { fixes: string }): ActCall =>
      ({ act: "sort-into", args: { id: args.id, part: args.part, ...answer } });
    const fixed = args.fixes === undefined ? undefined : fixableIn(plan, part).find((node) => node === plan.index.resolve(args.fixes!));
    if (fixed) return edit(recordPlacement(next, id, { target: fixed.id, relation: "touches" }, now).tree);
    const placed = args.fixes === undefined ? placeIn(next, id, part, draftOf(request), now) : "nothing-to-fix";
    if (placed === "unclear") throw newOrFix("It's a fix", (isFix) => as({ fix: isFix }));
    if (placed !== "nothing-to-fix") return edit(placed);

    const offered = fixableIn(plan, part, rankedIn(next, id, part, now).shortlist.map((c) => c.target)).slice(0, MOST_OFFERED);
    const said = offered.length > 0
      ? "What does this fix? Choose what does not work as it should."
      : "There is nothing in that part yet that this could fix.";
    throw new ActRefused(409, said, [
      ...offered.map((node) => ({ label: clip(node.title, 120), ...as({ fixes: node.id }) })),
      { label: "Choose another part", open: `/ask/${id}` }, { label: SOMETHING_NEW, ...as({ fix: false }) },
    ]);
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

interface ActCall { act: AppActName; args: Record<string, unknown> }

const SOMETHING_NEW = "It's something new";

/** Asks the person which it is: each way on is the same act, with their answer in it. `aFix` says what that one does. */
function newOrFix(aFix: string, as: (fix: boolean) => ActCall): ActRefused {
  const ways: WayOn[] = [{ label: SOMETHING_NEW, ...as(false) }, { label: aFix, ...as(true) }];
  return new ActRefused(409, "Is this something new, or does it fix something that does not work?", ways);
}

/** What a fix in `part` can be of: its abilities and the rules kept in it, those in `first` before the others. */
function fixableIn(plan: Plan, part: RuleNode, first: string[] = []): RuleNode[] {
  const all = plan.index.entries.map((e) => e.node)
    .filter((node) => (node.type === "capability" || node.type === "constraint") && areaOf(plan, node)?.id === part.id);
  const likely = first.flatMap((id) => all.find((node) => node.id === id) ?? []);
  return [...new Set([...likely, ...all])];
}

/** What the request with `id` could work on in `part`, the likeliest first. */
function rankedIn(tree: V2Tree, id: string, part: RuleNode, now: Date) {
  const ranked = suggestPlacements(tree, [id], undefined, { area: part.id, now }).get(id)!;
  if ("error" in ranked) throw ranked.error;
  return ranked.suggestion;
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
 * the AI read or a person said, never a guess from its words, and sharing a word
 * with something that exists does not make a request about it.
 */
function placeIn(
  tree: V2Tree, id: string, part: RuleNode, { label, plain, done }: Omit<Draft, "plan" | "fix">, now: Date,
): V2Tree | "nothing-to-fix" | "unclear" {
  const plan = planOf(tree);
  const { fix } = plan.index.resolve(id) as Request;
  const { tied, shortlist } = rankedIn(tree, id, part, now);
  // A rule kept in another part can bind this one. Placing on it would show the request over there.
  const best = shortlist.find((c) => areaOf(plan, plan.index.resolve(c.target))?.id === part.id);
  // A fix is of something there, so the only match is it, however weak.
  if (best && !tied && (fix || best.strength === "strong")) {
    return recordPlacement(tree, id, { target: best.target, relation: "touches" }, now).tree;
  }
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
