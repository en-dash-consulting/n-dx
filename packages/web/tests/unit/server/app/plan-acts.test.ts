/**
 * The acts that edit the plan.
 *
 * @see src/server/app/plan-acts.ts
 */
import { describe, it, expect } from "vitest";
import type { ChangeNode, RuleNode, V2Tree } from "../../../../src/server/rex-gateway.js";
import { begin } from "../../../../src/server/app/build-folder.js";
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
  done: ["A code takes its value off", "A used code is refused"], plan: ["Store the codes", "Accept a code"], fix: false,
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

  it("keeps every answer under its question, oldest first, and what was taken for granted", () => {
    const before = [{ question: "Which cards?", answer: "The usual ones" }, { answer: "No, it's something else." }];
    const args = { said: SAID, before, question: "Which are usual?", answer: "Ours", draft: { ...DRAFT, assumed: "Only cards you sell." } };
    const { tree, id } = saveDraft(plan(), args, NOW);
    expect(find(tree, id).intent).toBe([
      SAID, "Which cards?\nThe usual ones", "No, it's something else.", "Which are usual?\nOurs", "Taken for granted, unless what was agreed on says otherwise: Only cards you sell.",
    ].join("\n\n"));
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

  it("puts a fix on what it fixes", () => {
    const draft = { ...DRAFT, label: "Card payment fails", part: "checkout", fix: true };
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

/** What the AI read of each decides, so the words are chosen to point the other way. */
const NEW = [
  "Tell me when a payment fails", "Email me when a nightly run fails", "Show a list of known bugs", "Keep a copy of a broken upload",
  "Fix a price for a whole year", "Let people report what doesn't work", "Repair bookings people can make online",
];
const FIXES = [
  "The total at checkout is wrong", "Signing in sends me to a blank page", "People get the same email twice", "The menu covers the text",
  "Dates show in the wrong order", "Nothing happens when I press Save", "Add the tax that is missing from the total",
];

describe("something new or a fix", () => {
  const save = (said: string, fix?: boolean) => {
    const { fix: _, ...unsaid } = DRAFT;
    return saveDraft(plan(), { said, draft: { ...unsaid, label: said, part: "account", ...(fix === undefined ? {} : { fix }) } }, NOW);
  };
  const waiting = (said: string) => plan(change("a", { title: said, needsPlacement: true }));

  it.each(NEW)("puts it in the part when the AI read it as new: %s", (said) => {
    const { tree, id } = save(said, false);
    expect(partOf(tree, id)).toBe("account");
    expect(find(tree, id).amends).toMatchObject([{ delta: "added", under: "account" }]);
    expect(partOf(sortInto(waiting(said), { id: "a", part: "account", fix: false }, NOW).tree, "a")).toBe("account");
  });

  it.each(FIXES)("never adds it as something new when the AI read it as a fix: %s", (said) => {
    const { tree, id } = save(said, true);
    expect(find(tree, id)).toMatchObject({ fix: true, needsPlacement: true });
    expect(find(tree, id)).not.toHaveProperty("amends");
    const { status, reply } = refusal(() => sortInto(waiting(said), { id: "a", part: "account", fix: true }, NOW));
    expect(status).toBe(409);
    expect(reply.ways).toEqual([
      { label: "Choose another part", open: "/ask/a" },
      { label: "It's something new", act: "sort-into", args: { id: "a", part: "account", fix: false } },
    ]);
  });

  it.each([...NEW, ...FIXES])("asks the person when nobody said which: %s", (said) => {
    for (const ask of [() => save(said), () => sortInto(waiting(said), { id: "a", part: "account" }, NOW)]) {
      const { status, reply } = refusal(ask);
      expect(status).toBe(409);
      expect(reply.ways.map((way) => way.label)).toEqual(["It's something new", expect.stringMatching(/^It's a fix/)]);
    }
  });

  it.each(["Tell me when a card runs out", "Paper receipts with a card number", "Cards people can send as a gift"])(
    "is not put on something that exists for one word they share: %s", (said) => {
      const draft = { ...DRAFT, label: said, part: "checkout" };
      for (const { tree, id } of [
        saveDraft(plan(), { said, draft }, NOW), sortInto(waiting(said), { id: "a", part: "checkout", fix: false }, NOW),
      ]) {
        expect(find(tree, id)).not.toHaveProperty("touches");
        expect(find(tree, id).amends).toMatchObject([{ delta: "added", under: "checkout" }]);
      }
      expect(refusal(() => sortInto(waiting(said), { id: "a", part: "checkout" }, NOW)).status).toBe(409);
    });

  it("does not ask when what it works on there is clear either way", () => {
    const { fix: _, ...unsaid } = DRAFT;
    const statement = "The page shows the total, tax, discount, shipping, currency, address, receipt number and delivery day before paying";
    const checkout = node("area", "checkout", { title: "Checkout", children: [node("capability", "total", { title: "See the total", statement })] });
    const said = `Move this to the top: ${statement}`;
    const before = { product: [checkout], changes: [] } as unknown as V2Tree;
    const { tree, id } = saveDraft(before, { said, draft: { ...unsaid, label: said, part: "checkout" } }, NOW);
    expect(find(tree, id).touches).toEqual(["total"]);
  });

  it("does not promise a place to a fix it can only keep for later", () => {
    const { reply } = refusal(() => save("The total is wrong"));
    expect(reply.said).toBe("Is this something new, or does it fix something that does not work?");
    expect(reply.ways.map((way) => way.label)).toEqual(["It's something new", "It's a fix, sort it later"]);
  });

  it("remembers what was said, so sorting it later does not ask", () => {
    const { tree, id } = saveDraft(plan(), { said: SAID, draft: DRAFT }, NOW);
    expect(partOf(sortInto(tree, { id, part: "account" }, NOW).tree, id)).toBe("account");
  });

  it("does not ask of a request that already says what it adds, and does not let it be a fix", () => {
    const added = { target: "new", delta: "added", type: "capability", under: "checkout", title: "Gift cards", proposed: "A card pays." };
    const adds = plan(change("a", { amends: [added], needsPlacement: true }));
    expect(partOf(sortInto(adds, { id: "a", part: "account" }, NOW).tree, "a")).toBe("account");
    expect(refusal(() => sortInto(adds, { id: "a", part: "account", fix: true }, NOW)).status).toBe(409);
  });
});

describe("sorting a fix", () => {
  const abilities = ["Sign in", "Change a password", "Close an account", "See past orders", "Print a receipt", "Pick a language", "Add a photo"];
  const parts = [
    PRODUCT[0], node("area", "members", { title: "Members", children: abilities.map((title, i) => node("capability", `m${i}`, { title })) }),
  ];
  const wrong = (fields: Fields = {}): V2Tree => (
    { product: parts, changes: [change("a", { title: "The past orders are in the wrong order", needsPlacement: true, ...fields })] } as unknown as V2Tree);
  const sort = (args: Fields, tree = wrong()) => sortInto(tree, { id: "a", part: "members", ...args }, NOW);

  it("asks what it fixes, the likeliest first, and each answer puts it there", () => {
    const { status, reply } = refusal(() => sort({ fix: true }, wrong({ title: "Orders and the language look odd" })));
    expect(status).toBe(409);
    expect(reply.said).toBe("What does this fix? Choose what does not work as it should.");
    const offered = reply.ways.slice(0, -3);
    expect(offered).toHaveLength(6);
    expect(offered.slice(0, 2).map((way) => way.label)).toEqual(["See past orders", "Pick a language"]);
    expect(reply.ways.slice(-3)).toEqual([
      { label: "See all 7", act: "sort-into", args: { id: "a", part: "members", all: true } },
      { label: "Choose another part", open: "/ask/a" },
      { label: "It's something new", act: "sort-into", args: { id: "a", part: "members", fix: false } },
    ]);
    for (const way of offered) {
      if (!("act" in way)) throw new Error(`${way.label} does nothing`);
      const { tree } = sortInto(wrong(), way.args as Parameters<typeof sortInto>[1], NOW);
      expect(find(tree, "a")).toMatchObject({ fix: true, touches: [way.args["fixes"]] });
      expect(partOf(tree, "a")).toBe("members");
      expect(find(tree, "a").needsPlacement).toBeUndefined();
    }
  });

  it("takes any ability of the part, not only one it offered", () => {
    expect(find(sort({ fixes: "m6" }).tree, "a").touches).toEqual(["m6"]);
  });

  it("asks again when what it fixes is gone, or is in another part", () => {
    for (const fixes of ["gone", "card", "members"]) {
      const { status, reply } = refusal(() => sort({ fixes }));
      expect(status).toBe(409);
      expect(reply.ways.length).toBeGreaterThan(2);
    }
  });

  it("says so when there is nothing in the part to fix", () => {
    const { reply } = refusal(() => sortInto(plan(change("a", { needsPlacement: true })), { id: "a", part: "account", fix: true }, NOW));
    expect(reply.said).toBe("There is nothing in that part yet that this could fix.");
  });

  it("records what a person says of one that is in that part already, and leaves it where it is", () => {
    for (const fix of [true, false]) {
      const { tree } = sort({ fix }, wrong({ needsPlacement: undefined, touches: ["m0"] }));
      expect(find(tree, "a")).toMatchObject({ fix, touches: ["m0"] });
    }
    expect(find(sort({ fixes: "m0" }, wrong({ needsPlacement: undefined, touches: ["m0"] })).tree, "a")).toMatchObject({ fix: true, touches: ["m0"] });
  });

  it.each([
    ["adds", { target: "new", delta: "added", type: "capability", under: "members", title: "Gift cards", proposed: "A card pays." }],
    ["takes out", { target: "m1", delta: "removed", summary: "It goes." }],
  ])("refuses to call one a fix that says what it %s, in the same part too", (_, amendment) => {
    for (const args of [{ fix: true }, { fixes: "m0" }]) {
      const { status, reply } = refusal(() => sort(args, wrong({ needsPlacement: undefined, amends: [amendment] })));
      expect(status).toBe(409);
      expect(reply.said).toBe("This request already says what it adds or takes out, so it is not a fix.");
    }
  });

  it("puts something to find out in no part, and offers nothing that would fail", () => {
    for (const args of [{}, { fix: true }, { fix: false }, { fixes: "m0" }]) {
      const { status, reply } = refusal(() => sort(args, wrong({ needsPlacement: undefined, spike: true })));
      expect(status).toBe(409);
      expect(reply.said).toBe("This request is something to find out. It changes nothing in the product, so it has no part.");
      expect(reply.ways).toEqual([{ label: "See pending work", open: "/pending" }]);
    }
  });
});

describe("saving the same thing twice", () => {
  const saved = (args: Parameters<typeof saveDraft>[1], secondsAgo: number) => {
    const { tree, id } = saveDraft(plan(), args, NOW);
    find(tree, id).createdAt = new Date(NOW.getTime() - secondsAgo * 1_000).toISOString();
    return { tree, id };
  };

  it.each<[string, Parameters<typeof saveDraft>[1]]>([
    ["a draft in a part", { said: SAID, draft: { ...DRAFT, part: "account" } }],
    ["a draft to be sorted", { said: SAID, draft: DRAFT }],
    ["words alone", { said: SAID, question: "Which cards?", answer: "Only ours" }],
  ])("a moment apart keeps one: %s", (_, args) => {
    const { tree, id } = saved(args, 5);
    const again = saveDraft(tree, args, NOW);
    expect(again.id).toBe(id);
    expect(again.tree).toBe(tree);
  });

  it("keeps one when the build of the first has begun already, which gave it a step of its own", () => {
    const args = { said: SAID, draft: { ...DRAFT, plan: [] } }, { tree, id } = saved(args, 5);
    const begun = begin(tree, { id, without: [], requestOf: () => undefined }, { step: id, failing: [], released: false }, NOW);
    expect(find(begun.tree, id).children).toMatchObject([{ id: begun.step, title: SAID }]);
    expect(saveDraft(begun.tree, args, NOW).id).toBe(id);
  });

  it("keeps both when anything differs, when the first is closed, and when it was a while ago", () => {
    const { tree } = saved({ said: SAID, draft: DRAFT }, 5);
    for (const draft of [
      { ...DRAFT, done: ["Something else"] }, { ...DRAFT, plan: [] }, { ...DRAFT, fix: true }, { ...DRAFT, part: "account" },
      { ...DRAFT, label: "Holiday cards" }, { ...DRAFT, plan: [...DRAFT.plan].reverse() },
    ]) {
      expect(saveDraft(tree, { said: SAID, draft }, NOW).tree.changes).toHaveLength(2);
    }
    // One dated two minutes from now was written by another clock, not a moment ago.
    for (const secondsAgo of [120, -120]) {
      expect(saveDraft(saved({ said: SAID, draft: DRAFT }, secondsAgo).tree, { said: SAID, draft: DRAFT }, NOW).tree.changes).toHaveLength(2);
    }
    const closed = saved({ said: SAID }, 5);
    find(closed.tree, closed.id).status = "completed";
    expect(saveDraft(closed.tree, { said: SAID }, NOW).tree.changes).toHaveLength(2);
  });
});

describe("saving what was typed without a draft", () => {
  it("keeps the words as an idea with nothing agreed, to be sorted", () => {
    const { tree, id } = saveDraft(plan(), { said: SAID, question: "Which cards?", answer: "Only ours" }, NOW);
    const saved = find(tree, id);
    expect(saved).toMatchObject({ title: SAID, intent: `${SAID}\n\nWhich cards?\nOnly ours`, needsPlacement: true });
    for (const nobodySaid of ["summary", "acceptanceCriteria", "children", "fix", "shortTitle"]) {
      expect(saved).not.toHaveProperty(nobodySaid);
    }
  });
});

describe("agreeing", () => {
  it("sets the finish line of an idea", () => {
    expect(find(agree(plan(change("a")), { id: "a", done: ["It opens"] }).tree, "a").acceptanceCriteria).toEqual(["It opens"]);
  });

  it("keeps the answer beside the question, and closes the question", () => {
    const asked = change("a", { intent: "Gift cards", question: "Which cards?" });
    const answered = find(agree(plan(asked), { id: "a", question: "Which cards?", answer: "Only ours" }).tree, "a");
    expect(answered.intent).toBe("Gift cards\n\nWhich cards?\nOnly ours");
    expect(answered).not.toHaveProperty("question");
  });

  it("takes an answer sent with the open question, whatever its spaces and line breaks", () => {
    const asked = change("a", { question: "Which cards\n  do you mean?" });
    const answered = find(agree(plan(asked), { id: "a", question: " Which  cards do\nyou mean? ", answer: "Ours" }).tree, "a");
    expect(answered.intent).toBe("Which cards\n  do you mean?\nOurs");
    expect(answered).not.toHaveProperty("question");
  });

  it("leaves an open question open when only the finish line is agreed", () => {
    expect(find(agree(plan(change("a", { question: "Which?" })), { id: "a", done: ["x"] }).tree, "a").question).toBe("Which?");
  });

  it("refuses an answer nobody asked for, a request that is gone and one that is closed", () => {
    const answer = { id: "a", question: "Which cards?", answer: "Yes" };
    expect(refusal(() => agree(plan(change("a")), answer)).reply.said).toBe("This request has no question waiting for an answer.");
    expect(refusal(() => agree(plan(), { id: "a", done: ["x"] })).status).toBe(404);
    expect(refusal(() => agree(plan(change("a", { status: "completed" })), { id: "a", done: ["x"] })).status).toBe(409);
    expect(refusal(() => agree(plan(), { id: "checkout", done: ["x"] })).reply.ways.length).toBeGreaterThan(0);
  });
});

describe("sorting into a part", () => {
  it("always leaves the request in the part that was chosen", () => {
    // One that waits to be sorted can name a part already, and nobody chose that.
    for (const fields of [{ needsPlacement: true }, { needsPlacement: true, touches: ["card"] }]) {
      const { tree } = sortInto(plan(change("a", fields)), { id: "a", part: "account", fix: false }, NOW);
      expect(partOf(tree, "a")).toBe("account");
      expect(find(tree, "a").needsPlacement).toBeUndefined();
    }
  });

  it("takes what a request adds along, in its own words", () => {
    const added = { target: "new", delta: "added", type: "capability", under: "checkout", title: "Gift cards", proposed: "A card pays." };
    const { tree } = sortInto(plan(change("a", { amends: [added], needsPlacement: true })), { id: "a", part: "account" }, NOW);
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

  it("counts nothing that is being built or was given up on as before it", () => {
    const building = change("a", { ...placed, children: [node("task", "t", { status: "in_progress" })] });
    const before = plan(building, change("b", placed), change("c", placed));
    expect(buildSooner(before, { id: "b" }, new Set(["a"])).tree).toBe(before);
    expect(order(buildSooner(before, { id: "c" }, new Set(["a"])).tree)).toEqual(["a", "c", "b"]);
  });

  it("says so when it can't go any sooner", () => {
    const top = { ...placed, priority: "critical" };
    expect(refusal(() => buildSooner(plan(change("a", top), change("b", top)), { id: "b" })).status).toBe(409);
  });
});
