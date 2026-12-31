/**
 * The acts that edit the plan.
 *
 * @see src/server/app/plan-acts.ts
 */
import { describe, it, expect } from "vitest";
import type { ChangeNode, RuleNode, V2Tree } from "../../../../src/server/rex-gateway.js";
import { agree, buildSooner, saveDraft, sortInto } from "../../../../src/server/app/plan-acts.js";
import { planOf } from "../../../../src/server/app/plan.js";
import { ActRefused } from "../../../../src/server/app/refusal.js";
import { partOfRequest, pendingInOrder } from "../../../../src/server/app/requests.js";

type Fields = Record<string, unknown>;
const NOW = new Date("2026-12-31T10:00:00.000Z");
const node = (type: string, id: string, fields: Fields = {}) => ({ type, id, title: id, slug: id, ...fields });
const change = (id: string, fields: Fields = {}) => node("change", id, fields);

const PRODUCT = [
  node("area", "checkout", { title: "Checkout", children: [node("capability", "card", { title: "Pay by card" })] }),
  node("area", "account", { title: "Account" }),
];
const plan = (...changes: Fields[]): V2Tree => ({ product: PRODUCT, changes }) as unknown as V2Tree;
const find = (tree: V2Tree, id: string) => planOf(tree).index.resolve(id) as RuleNode & ChangeNode;
const partOf = (tree: V2Tree, id: string) => partOfRequest(planOf(tree), find(tree, id))?.id;
const order = (tree: V2Tree) => pendingInOrder(planOf(tree)).map((c) => c.id);
const refusal = (act: () => unknown): ActRefused => {
  try {
    act();
  } catch (err) {
    if (err instanceof ActRefused) return err;
    throw err;
  }
  throw new Error("It was not refused");
};

const DRAFT = {
  label: "Gift cards", plain: "Customers can use a gift card.",
  done: ["A code takes its value off", "A used code is refused"], plan: ["Store the codes", "Accept a code"],
};
const SAID = "Add gift cards for the holidays";

describe("saving a draft", () => {
  it("makes one change with its criteria and a task for each step, in order", () => {
    const { tree, id } = saveDraft(plan(), { said: SAID, answer: "Only ours", draft: DRAFT }, NOW);
    expect(tree.changes).toHaveLength(1);
    const saved = find(tree, id);
    expect(saved).toMatchObject({
      title: SAID, shortTitle: "Gift cards", summary: DRAFT.plain, acceptanceCriteria: DRAFT.done, intent: `${SAID}\n\nOnly ours`,
    });
    const [first, second] = saved.children!;
    expect([first!.title, second!.title]).toEqual(DRAFT.plan);
    expect(first!.blockedBy).toBeUndefined();
    expect(second!.blockedBy).toEqual([first!.id]);
    for (const saidNothing of [saved, first!, second!]) expect(saidNothing).not.toHaveProperty("run");
  });

  it("leaves it to be sorted when no part is clear", () => {
    for (const part of [undefined, "gone", "card"]) {
      const { tree, id } = saveDraft(plan(), { said: SAID, draft: { ...DRAFT, ...(part ? { part } : {}) } }, NOW);
      expect(find(tree, id).needsPlacement).toBe(true);
    }
  });

  it("puts something new in its part as a new ability", () => {
    const { tree, id } = saveDraft(plan(), { said: SAID, draft: { ...DRAFT, part: "account" } }, NOW);
    expect(partOf(tree, id)).toBe("account");
    const saved = find(tree, id);
    expect(saved.needsPlacement).toBeUndefined();
    expect(saved.amends).toMatchObject([{ delta: "added", type: "capability", under: "account", title: "Gift cards" }]);
  });

  it("does not take something new for a fix because it mentions a failure", () => {
    for (const label of ["Email me when a nightly run fails", "Show a list of known bugs", "Keep a copy of a broken upload"]) {
      const { tree, id } = saveDraft(plan(), { said: label, draft: { ...DRAFT, label, part: "account" } }, NOW);
      expect([label, partOf(tree, id)]).toEqual([label, "account"]);
      const later = saveDraft(plan(), { said: label, draft: { ...DRAFT, label } }, NOW);
      expect(partOf(sortInto(later.tree, { id: later.id, part: "account" }, NOW).tree, later.id)).toBe("account");
    }
    for (const label of ["Fix the login crash", "The login page is broken", "Signing in doesn't work"]) {
      const { tree, id } = saveDraft(plan(), { said: label, draft: { ...DRAFT, label, part: "account" } }, NOW);
      expect([label, partOf(tree, id)]).toEqual([label, undefined]);
    }
  });

  it("puts a fix on what it fixes", () => {
    const draft = { ...DRAFT, label: "Card payment fails", part: "checkout" };
    const { tree, id } = saveDraft(plan(), { said: "When I pay by card it fails", draft }, NOW);
    expect(find(tree, id)).toMatchObject({ touches: ["card"] });
    expect(partOf(tree, id)).toBe("checkout");
  });

  it("shows what was typed when an open request has the draft's name", () => {
    const { tree, id } = saveDraft(plan(change("a", { title: "gift  CARDS" })), { said: SAID, draft: DRAFT }, NOW);
    expect(find(tree, id)).not.toHaveProperty("shortTitle");
  });

  it("does not modify the plan it was given", () => {
    const before = plan(change("a"));
    const copy = structuredClone(before);
    saveDraft(before, { said: SAID, draft: { ...DRAFT, part: "checkout" } }, NOW);
    expect(before).toEqual(copy);
  });
});

describe("agreeing", () => {
  it("sets the finish line of an idea", () => {
    expect(find(agree(plan(change("a")), { id: "a", done: ["It opens"] }).tree, "a").acceptanceCriteria).toEqual(["It opens"]);
  });

  it("keeps the answer beside the question, and closes the question", () => {
    const asked = change("a", { intent: "Gift cards", question: "Which cards?" });
    const answered = find(agree(plan(asked), { id: "a", answer: "Only ours" }).tree, "a");
    expect(answered.intent).toBe("Gift cards\n\nWhich cards?\nOnly ours");
    expect(answered).not.toHaveProperty("question");
  });

  it("leaves an open question open when only the finish line is agreed", () => {
    expect(find(agree(plan(change("a", { question: "Which?" })), { id: "a", done: ["x"] }).tree, "a").question).toBe("Which?");
  });

  it("refuses an answer nobody asked for, a request that is gone and one that is closed", () => {
    expect(refusal(() => agree(plan(change("a")), { id: "a", answer: "Yes" })).status).toBe(409);
    expect(refusal(() => agree(plan(), { id: "a", done: ["x"] })).status).toBe(404);
    expect(refusal(() => agree(plan(change("a", { status: "completed" })), { id: "a", done: ["x"] })).status).toBe(409);
    expect(refusal(() => agree(plan(), { id: "checkout", done: ["x"] })).reply.ways.length).toBeGreaterThan(0);
  });
});

describe("sorting into a part", () => {
  it("always leaves the request in the part that was chosen", () => {
    for (const fields of [{ needsPlacement: true }, { touches: ["card"] }]) {
      const { tree } = sortInto(plan(change("a", fields)), { id: "a", part: "account" }, NOW);
      expect(partOf(tree, "a")).toBe("account");
      expect(find(tree, "a").needsPlacement).toBeUndefined();
    }
  });

  it("takes what a request adds along, in its own words", () => {
    const added = { target: "new", delta: "added", type: "capability", under: "checkout", title: "Gift cards", proposed: "A card pays." };
    const { tree } = sortInto(plan(change("a", { amends: [added] })), { id: "a", part: "account" }, NOW);
    expect(find(tree, "a").amends).toMatchObject([{ delta: "added", under: "account", title: "Gift cards", proposed: "A card pays." }]);
  });

  it("changes nothing when it is there already", () => {
    const before = plan(change("a", { touches: ["card"] }));
    expect(sortInto(before, { id: "a", part: "checkout" }, NOW).tree).toBe(before);
  });

  it("refuses a part that is gone, and a request that says what it changes elsewhere", () => {
    expect(refusal(() => sortInto(plan(change("a")), { id: "a", part: "gone" }, NOW)).reply.ways).toEqual([
      { label: "Choose another part", open: "/ask/a" },
    ]);
    const edits = change("a", { amends: [{ target: "card", delta: "modified", summary: "x", proposed: "y" }] });
    expect(refusal(() => sortInto(plan(edits), { id: "a", part: "account" }, NOW)).status).toBe(409);
  });
});

describe("building it sooner", () => {
  const placed = { touches: ["card"] };

  it("passes a request before it at the lowest priority that does", () => {
    const { tree } = buildSooner(plan(change("a", placed), change("b", { ...placed, priority: "low" })), { id: "b" });
    expect(order(tree)).toEqual(["b", "a"]);
    expect(find(tree, "b").priority).toBe("high");
  });

  it("raises a step whose own priority holds it back", () => {
    const b = change("b", { ...placed, children: [node("task", "t", { priority: "low" })] });
    const { tree } = buildSooner(plan(change("a", placed), b), { id: "b" });
    expect(order(tree)).toEqual(["b", "a"]);
  });

  it("changes nothing when it is first", () => {
    const before = plan(change("a", placed), change("b", placed));
    expect(buildSooner(before, { id: "a" }).tree).toBe(before);
  });

  it("says so when it can't go any sooner", () => {
    const top = { ...placed, priority: "critical" };
    expect(refusal(() => buildSooner(plan(change("a", top), change("b", top)), { id: "b" })).status).toBe(409);
  });
});
