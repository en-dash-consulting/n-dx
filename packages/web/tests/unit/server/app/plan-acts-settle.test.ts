/**
 * What people settle about a saved request, in whatever order they do it:
 * nobody builds it before it is agreed on, and nobody overwrites anybody.
 *
 * @see src/server/app/plan-acts.ts
 */
import { describe, it, expect } from "vitest";
import { findActionableWork, type ChangeNode, type RuleNode, type V2Tree } from "../../../../src/server/rex-gateway.js";
import { agree, saveDraft, sortInto } from "../../../../src/server/app/plan-acts.js";
import { planOf } from "../../../../src/server/app/plan.js";
import { ActRefused, type Refusal } from "../../../../src/server/app/refusal.js";
import { composeRequests, partOfRequest, readRequests } from "../../../../src/server/app/requests.js";

type Fields = Record<string, unknown>;
const NOW = new Date("2026-12-31T10:00:00.000Z");
const node = (type: string, id: string, fields: Fields = {}) => ({ type, id, title: id, slug: id, ...fields });
const change = (id: string, fields: Fields = {}) => node("change", id, fields);
const SAID = "Add gift cards for the holidays";
const DONE = ["A code takes its value off", "A used code is refused"];
const DRAFT = { label: "Gift cards", plain: "Customers can use a gift card.", done: DONE, plan: ["Store the codes"], fix: false };

const ACCOUNT = node("area", "account", { title: "Account" });
const CHECKOUT = node("area", "checkout", { title: "Checkout", children: [node("capability", "card", { title: "Pay by card" })] });
const plan = (...changes: Fields[]): V2Tree => ({ product: [CHECKOUT, ACCOUNT], changes }) as unknown as V2Tree;
const find = (tree: V2Tree, id: string) => planOf(tree).index.resolve(id) as RuleNode & ChangeNode;
const picked = (tree: V2Tree) => findActionableWork(tree).map((unit) => unit.change.id);
/** The request as the pages get it. */
const shown = (tree: V2Tree, id: string) => composeRequests(readRequests(planOf(tree), null), {
  runs: [], today: "2026-12-31", stuckAfter: 3, whereIs: () => "here" as never,
}).nodes.find((n) => n.id === id)!;
const refusal = (act: () => unknown): Refusal & { status: number } => {
  try {
    act();
  } catch (err) {
    if (err instanceof ActRefused) return { ...err.reply, status: err.status };
    throw err;
  }
  throw new Error("It was not refused");
};

describe("a request nobody agreed to", () => {
  const products: [string, unknown[]][] = [["an empty plan", []], ["areas only", [ACCOUNT]], ["abilities", [CHECKOUT, ACCOUNT]]];

  it.each(products)("is not picked to be built, and is once it is agreed: %s", (_, product) => {
    const empty = { product, changes: [] } as unknown as V2Tree, saved = saveDraft(empty, { said: SAID }, NOW), { id } = saved;
    const sorted = product.length ? sortInto(saved.tree, { id, part: "account", fix: false }, NOW).tree : saved.tree;
    for (const tree of [saved.tree, sorted]) {
      expect(picked(tree)).toEqual([]);
      expect(shown(tree, id)).toMatchObject({ stage: "idea" });
      expect(shown(tree, id).held).not.toBe("blocked");
      expect(shown(tree, id)).not.toHaveProperty("turn");
    }
    const { tree } = agree(sorted, { id, done: DONE });
    expect(picked(tree)).toEqual([id]);
    expect(shown(tree, id)).toMatchObject({ stage: "ready", turn: 1 });
  });

  it("is not picked while a question is open, whichever is settled first", () => {
    const { tree, id } = saveDraft(plan(), { said: SAID, question: "Which cards?" }, NOW);
    const answer = { id, question: "Which cards?", answer: "Only ours" }, done = { id, done: DONE };
    for (const [first, second] of [[answer, done], [done, answer]] as const) {
      const sorted = sortInto(tree, { id, part: "account", fix: false }, NOW).tree, half = agree(sorted, first).tree;
      expect(picked(half)).toEqual([]);
      expect(shown(half, id)).not.toHaveProperty("held");
      expect(picked(agree(half, second).tree)).toEqual([id]);
    }
  });

  it("is not picked when a draft of it left a question open", () => {
    const { tree, id } = saveDraft(plan(), { said: SAID, question: "Which cards?", draft: { ...DRAFT, part: "account" } }, NOW);
    expect(find(tree, id).question).toBe("Which cards?");
    expect(picked(tree)).toEqual([]);
  });

  it("is picked right away when it was saved from a draft", () => {
    const { tree, id } = saveDraft(plan(), { said: SAID, draft: { ...DRAFT, part: "account" } }, NOW);
    expect(picked(tree)).toEqual([id]);
  });

  it("is still blocked when somebody put it on hold for a reason of their own, and agreeing does not release it", () => {
    for (const fields of [{ acceptanceCriteria: DONE, source: "app" }, {}]) {
      const tree = plan(change("a", { status: "blocked", touches: ["card"], ...fields }));
      expect(shown(tree, "a").held).toBe("blocked");
      expect(find(agree(tree, { id: "a", done: DONE }).tree, "a").status).toBe("blocked");
    }
  });

  it("stays blocked when somebody blocks it after it was agreed on elsewhere, whatever an open page still sends", () => {
    const { tree, id } = saveDraft(plan(), { said: SAID }, NOW);
    Object.assign(find(tree, id), { acceptanceCriteria: DONE, status: "blocked" });
    // It has to be put in a part either way, and is said to be blocked from then on.
    expect(shown(tree, id).held).toBe("no part");
    expect(shown(sortInto(tree, { id, part: "account", fix: false }, NOW).tree, id).held).toBe("blocked");
    expect(find(agree(tree, { id, done: DONE }).tree, id).status).toBe("blocked");
    expect(picked(agree(tree, { id, done: DONE }).tree)).toEqual([]);
  });

  it("holds what is inside it, and that is said", () => {
    const tree = plan(change("a", { status: "blocked", touches: ["card"], children: [change("b", { touches: ["card"], acceptanceCriteria: DONE })] }));
    expect(shown(tree, "b").held).toBe("blocked");
  });
});

describe("a question left for later", () => {
  it("is kept with the request, under what was answered already", () => {
    const before = [{ question: "Which shop?", answer: "The big one" }];
    const { tree, id } = saveDraft(plan(), { said: SAID, before, question: "Which cards?" }, NOW);
    expect(find(tree, id)).toMatchObject({ question: "Which cards?", intent: `${SAID}\n\nWhich shop?\nThe big one` });
    expect(shown(tree, id).question).toBe("Which cards?");
  });

  it("makes it another request than the same words without one", () => {
    const { tree, id } = saveDraft(plan(), { said: SAID, question: "Which cards?" }, NOW);
    find(tree, id).createdAt = NOW.toISOString();
    expect(saveDraft(tree, { said: SAID, question: "Which cards?" }, NOW).id).toBe(id);
    expect(saveDraft(tree, { said: SAID }, NOW).tree.changes).toHaveLength(2);
  });
});

describe("the ability a request adds", () => {
  const added = (tree: V2Tree, id: string) => find(tree, id).amends!.map(({ target: _, ...rest }) => rest);

  it("has the finish line as its criteria, whichever was settled first", () => {
    const { tree, id } = saveDraft(plan(), { said: SAID }, NOW), part = { id, part: "account", fix: false }, done = { id, done: DONE };
    const partFirst = agree(sortInto(tree, part, NOW).tree, done).tree, doneFirst = sortInto(agree(tree, done).tree, part, NOW).tree;
    expect(added(partFirst, id)).toEqual(added(doneFirst, id));
    expect(added(partFirst, id)[0]!.criteria!.add!.map((c) => c.text)).toEqual(DONE);
  });

  it("has them also when a question is answered between choosing the part and saying how it is finished", () => {
    const { tree, id } = saveDraft(plan(), { said: SAID, question: "Which cards?" }, NOW), part = { id, part: "account", fix: false };
    const answer = { id, question: "Which cards?", answer: "Only paper ones" }, sorted = sortInto(tree, part, NOW).tree;
    const oneByOne = agree(agree(sorted, answer).tree, { id, done: DONE }).tree, atOnce = agree(sorted, { ...answer, done: DONE }).tree;
    const partLast = sortInto(agree(tree, { ...answer, done: DONE }).tree, part, NOW).tree;
    for (const settled of [oneByOne, atOnce, partLast]) {
      expect(added(settled, id)[0]!.criteria!.add!.map((c) => c.text)).toEqual(DONE);
      expect(added(settled, id)).toEqual(added(partLast, id));
      expect(picked(settled)).toEqual([id]);
    }
  });

  it("keeps criteria of its own", () => {
    const criteria = { add: [{ id: "c1", text: "A card pays" }] };
    const amend = { target: "new", delta: "added", type: "capability", under: "account", title: "Gift cards", proposed: "a", criteria };
    expect(added(agree(plan(change("a", { amends: [amend] })), { id: "a", done: DONE }).tree, "a")[0]!.criteria).toEqual(criteria);
  });

  it("gets none when somebody else wrote down what is added", () => {
    const amend = { target: "new", delta: "added", type: "constraint", under: "account", title: "Safe codes", proposed: "Codes are secret." };
    expect(added(agree(plan(change("a", { amends: [amend] })), { id: "a", done: DONE }).tree, "a")[0]).not.toHaveProperty("criteria");
  });
});

describe("two people who settle the same thing", () => {
  const idea = plan(change("a", { status: "blocked", needsPlacement: true, question: "Which cards?" }));
  const answer = { id: "a", question: "Which cards?", answer: "Only ours" }, done = { id: "a", done: DONE };
  const since = { ok: false, status: 409, needs: "changed-since" };

  it("are both told it is done when they say the same", () => {
    for (const act of [answer, done]) {
      const { tree } = agree(idea, act);
      expect(agree(tree, act).tree).toBe(tree);
    }
    for (const fix of [{ fix: false }, { fixes: "card" }]) {
      const args = { id: "a", part: "checkout", ...fix }, { tree } = sortInto(idea, args, NOW);
      expect(sortInto(tree, args, NOW).tree).toBe(tree);
    }
  });

  it("are not both heard when they say different things: the second is refused", () => {
    expect(refusal(() => agree(agree(idea, done).tree, { id: "a", done: ["It opens"] }))).toMatchObject(since);
    for (const other of ["Everybody's", "ours", "Only ours\n\nand theirs"]) {
      expect(refusal(() => agree(agree(idea, answer).tree, { ...answer, answer: other }))).toMatchObject(since);
    }
    const sorted = sortInto(idea, { id: "a", part: "account", fix: false }, NOW).tree;
    expect(refusal(() => sortInto(sorted, { id: "a", part: "checkout" }, NOW)))
      .toMatchObject({ ...since, said: expect.stringContaining("Account"), ways: [{ open: "/requests/a" }] });
    expect(refusal(() => sortInto(sorted, { id: "a", part: "account", fix: true }, NOW))).toMatchObject(since);
  });

  it("are not both heard about what a fix repairs", () => {
    const two = { product: [node("area", "shop", { children: [node("capability", "x"), node("capability", "y")] })], changes: idea.changes };
    const { tree } = sortInto(two as unknown as V2Tree, { id: "a", part: "shop", fixes: "x" }, NOW);
    for (const other of [{ fixes: "y" }, { fix: false }]) {
      expect(refusal(() => sortInto(tree, { id: "a", part: "shop", ...other }, NOW))).toMatchObject(since);
    }
    expect(find(tree, "a").touches).toEqual(["x"]);
  });

  it("are told when another question is open by now, and where it is", () => {
    const tree = plan(change("a", { question: "Which shops?" }));
    expect(refusal(() => agree(tree, answer))).toEqual({
      ...since, said: "The question changed while you were answering, so nothing was saved.",
      ways: [{ label: "See the question", open: "/ask/a" }],
    });
  });

  it("settle a finish line only once when its steps hold it", () => {
    const tree = plan(change("a", { children: [node("task", "t", { acceptanceCriteria: DONE })] }));
    expect(agree(tree, done).tree).toBe(tree);
    expect(refusal(() => agree(tree, { id: "a", done: ["It opens"] }))).toMatchObject(since);
  });
});

describe("what a fix can be of", () => {
  const titles = ["Sign in", "Change a password", "Close an account", "See past orders", "Print a receipt", "Pick a language", "Add a photo"];
  const parts = [node("area", "members", { children: titles.map((title, i) => node("capability", `m${i}`, { title })) })];
  const tree = { product: parts, changes: [change("a", { title: "Dates are wrong", needsPlacement: true })] } as unknown as V2Tree;
  const waysOf = (args: Fields) => refusal(() => sortInto(tree, { id: "a", part: "members", ...args }, NOW)).ways;

  it("is offered whole when the likeliest are not it, and each one can be chosen", () => {
    const all = waysOf({ fix: true }).find((way) => way.label === "See all 7");
    if (!all || !("act" in all)) throw new Error("There is no way to see the others");
    const ways = waysOf(all.args), offered = ways.slice(0, -2);
    expect(offered.map((way) => way.label).sort()).toEqual([...titles].sort());
    expect(ways.slice(-2).map((way) => way.label)).toEqual(["Choose another part", "It's something new"]);
    for (const way of offered) {
      if (!("act" in way)) throw new Error(`${way.label} does nothing`);
      const sorted = sortInto(tree, way.args as Parameters<typeof sortInto>[1], NOW).tree;
      expect(partOfRequest(planOf(sorted), find(sorted, "a"))?.id).toBe("members");
    }
  });
});
