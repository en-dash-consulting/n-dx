/**
 * The project, its parts, what it does and its rules, from the plan's product layer.
 *
 * @see src/server/app/product.ts
 */
import { describe, it, expect } from "vitest";
import type { V2Tree } from "../../../../src/server/rex-gateway.js";
import { clip, planOf } from "../../../../src/server/app/plan.js";
import { composeProduct, composeProject } from "../../../../src/server/app/product.js";

type Fields = Record<string, unknown>;
const node = (type: string, id: string, fields: Fields = {}) => ({ type, id, title: id, slug: id, ...fields });
const compose = (product: Fields[], changes: Fields[] = []) => composeProduct(planOf({ product, changes } as unknown as V2Tree));

describe("composeProject", () => {
  it("is named by the plan, and by the project when nobody named the plan", () => {
    expect(composeProject({ title: "Bakery", name: "shop" }).label).toBe("Bakery");
    expect(composeProject({ title: "PRD", name: "shop" }).label).toBe("shop");
    expect(composeProject({ name: "shop" }).label).toBe("shop");
  });

  it("leaves out a summary nobody wrote", () => {
    expect(composeProject({ name: "shop" })).toEqual({ id: "project", kind: "project", label: "shop", open: true });
    expect(composeProject({ name: "shop", description: "Sells bread." }).summary).toBe("Sells bread.");
  });
});

describe("composeProduct", () => {
  it("sends live areas with the first paragraph of their summary, and what sits in them", () => {
    const { nodes, edges } = compose([
      node("area", "pay", {
        title: "Checkout",
        summary: "Customers pay.\n\n---\n\nOld notes.",
        children: [node("capability", "card", { metAt: "h", children: [node("capability", "refund")] }), node("constraint", "safe")],
      }),
      node("area", "gone", { status: "deleted", children: [node("capability", "never")] }),
    ]);
    expect(nodes).toEqual([
      { id: "pay", kind: "part", label: "Checkout", one: "Customers pay.", order: 0 },
      { id: "card", kind: "ability", label: "card", state: "works", order: 0 },
      { id: "refund", kind: "ability", label: "refund", state: "planned", order: 1 },
      { id: "safe", kind: "rule", label: "safe" },
    ]);
    expect(edges).toEqual([
      { kind: "ability-of", from: "card", to: "pay" },
      { kind: "ability-of", from: "refund", to: "pay" },
      { kind: "rule-of", from: "safe", to: "pay" },
    ]);
  });

  it("says building only once work on a change to it has begun, and works while a met one is edited", () => {
    const amends = [{ target: "new", delta: "modified" }, { target: "old", delta: "modified" }];
    const product = [node("capability", "new"), node("capability", "old", { metAt: "h" })];
    const states = (change: Fields) => compose(product, [node("change", "c", { amends, ...change })]).nodes.map((n) => n.state);
    expect(states({ status: "pending" })).toEqual(["planned", "works"]);
    expect(states({ status: "in_progress" })).toEqual(["building", "works"]);
    expect(states({ children: [node("task", "t", { status: "in_progress" })] })).toEqual(["building", "works"]);
    // Built and not kept yet, and one whose build was stopped.
    expect(states({ status: "in_progress", children: [node("task", "t", { status: "completed" })] })).toEqual(["building", "works"]);
    expect(states({ status: "in_progress", children: [node("task", "t")] })).toEqual(["planned", "works"]);
  });

  it("lists an ability an open change adds before the product holds it, once", () => {
    const adds = (extra: Fields = {}) => [{ target: "gift", delta: "added", title: "Gift cards", under: "pay", ...extra }];
    const { nodes, edges } = compose([node("area", "pay")], [
      node("change", "a", { amends: adds() }),
      node("change", "b", { amends: adds(), status: "in_progress" }),
      node("change", "rule", { amends: adds({ target: "r", type: "constraint" }) }),
      node("change", "dropped", { amends: adds({ target: "d" }), status: "cancelled" }),
    ]);
    expect(nodes.filter((n) => n.kind === "ability")).toEqual([
      { id: "gift", kind: "ability", label: "Gift cards", state: "building", order: 0 },
    ]);
    expect(edges).toEqual([{ kind: "ability-of", from: "gift", to: "pay" }]);
  });

  it("says works once a change is finished, applied or not, but not for what the change takes away", () => {
    const done = (delta: string) => node("change", "c", { status: "completed", amends: [{ target: "x", delta }] });
    const stateOf = (delta: string) => compose([node("capability", "x")], [done(delta)]).nodes[0]!.state;
    expect(stateOf("modified")).toBe("works");
    expect(stateOf("removed")).toBe("planned");
  });

  it("says works for an ability a finished change added, whatever other changes say of it", () => {
    const adds = [{ target: "gift", delta: "added", title: "Gift cards" }];
    const by = (...statuses: string[]) =>
      compose([], statuses.map((status, i) => node("change", `c${i}`, { amends: adds, status }))).nodes.map((n) => n.state);
    expect(by("completed")).toEqual(["works"]);
    expect(by("pending", "completed", "in_progress")).toEqual(["works"]);
    expect(by("in_progress", "pending")).toEqual(["building"]);
  });

  it("ties a rule outside any area to a part only when it holds exactly one", () => {
    const areas = [node("area", "a", { children: [node("capability", "x")] }), node("area", "b")];
    const ruleEdges = (appliesTo: unknown) => compose([...areas, node("constraint", "r", { appliesTo })]).edges.filter((e) => e.kind === "rule-of");
    expect(ruleEdges(["x", "a"])).toEqual([{ kind: "rule-of", from: "r", to: "a" }]);
    expect(ruleEdges(["a", "b"])).toEqual([]);
    expect(ruleEdges("all")).toEqual([]);
  });
});

describe("clip", () => {
  it("keeps a label within its limit, cut at a word", () => {
    expect(clip("Short\n one", 60)).toBe("Short one");
    expect(clip("Accept gift cards at checkout", 20)).toBe("Accept gift cards…");
    expect(clip("x".repeat(30), 10)).toBe(`${"x".repeat(9)}…`);
  });
});
