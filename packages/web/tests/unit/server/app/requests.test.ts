/**
 * Requests and their steps, from the plan's change layer.
 *
 * @see src/server/app/requests.ts
 */
import { describe, it, expect } from "vitest";
import type { V2Tree } from "../../../../src/server/rex-gateway.js";
import { planOf } from "../../../../src/server/app/plan.js";
import { CLOSED_REQUESTS_SENT, composeRequests, readRequests } from "../../../../src/server/app/requests.js";

type Fields = Record<string, unknown>;
const ME = "Ann Lee <ann@shop.io>";
const node = (type: string, id: string, fields: Fields = {}) => ({ type, id, title: id, slug: id, ...fields });
const change = (id: string, fields: Fields = {}) => node("change", id, fields);
const compose = (changes: Fields[], product: Fields[] = [], me: string | null = ME) =>
  composeRequests(readRequests(planOf({ product, changes } as unknown as V2Tree), me), {
    runs: [], today: "2026-12-31", stuckAfter: 3, whereIs: () => "unknown",
  });
const one = (fields: Fields) => compose([change("c", fields)]).nodes[0]!;

describe("a request", () => {
  it("carries the plan's words under the contract's names", () => {
    expect(
      one({
        title: "Accept gift cards at checkout",
        shortTitle: "Gift cards",
        summary: "Customers can pay with a gift card.",
        acceptanceCriteria: ["A code takes its value off", "A card pays the rest"],
        priority: "critical",
      }),
    ).toEqual({
      id: "c",
      kind: "request",
      label: "Gift cards",
      said: "Accept gift cards at checkout",
      stage: "ready",
      done: "A code takes its value off\nA card pays the rest",
      plain: "Customers can pay with a gift card.",
      priority: "High",
      size: 0,
      order: 0,
    });
  });

  it("is an idea until a finish line is agreed", () => {
    expect(one({})).toMatchObject({ stage: "idea", done: "", priority: "Medium" });
    expect(one({ acceptanceCriteria: ["  "] }).stage).toBe("idea");
  });

  it("lists its steps as they are built, not by name, and survives two that wait on each other", () => {
    const steps = (children: Fields[]) => compose([change("c", { children })]).nodes.filter((n) => n.kind === "step").map((n) => n.id);
    expect(steps([node("task", "a", { blockedBy: ["b"] }), node("task", "b", { blockedBy: ["c1"] }), node("task", "c1")])).toEqual(["c1", "b", "a"]);
    expect(steps([node("task", "a", { blockedBy: ["b"] }), node("task", "b", { blockedBy: ["a"] })])).toHaveLength(2);
  });

  it("takes its finish line from its tasks when splitting it moved the criteria there", () => {
    const children = [
      node("task", "t1", { acceptanceCriteria: ["One"] }),
      node("task", "t2", { acceptanceCriteria: ["Two"] }),
      node("task", "off", { acceptanceCriteria: ["Never"], status: "cancelled" }),
    ];
    expect(one({ children })).toMatchObject({ stage: "ready", done: "One\nTwo", size: 2 });
  });

  it("takes no finish line from a change inside it that was called off", () => {
    const inside = (status: string) => one({ children: [change("in", { status, acceptanceCriteria: ["Exports a PDF"] })] });
    expect(inside("pending")).toMatchObject({ stage: "ready", done: "Exports a PDF" });
    expect(inside("cancelled")).toMatchObject({ stage: "idea", done: "" });
    expect(inside("deleted")).toMatchObject({ stage: "idea", done: "" });
  });

  it("is kept once completed or applied, and out when it was called off", () => {
    expect(one({ status: "completed", completedAt: "2026-12-01T10:00:00.000Z" })).toMatchObject({ stage: "kept", keptOn: "2026-12-01" });
    expect(one({ status: "completed", appliedAt: "2026-12-02T10:00:00.000Z" })).toMatchObject({ stage: "kept", keptOn: "2026-12-02" });
    const off = one({ status: "cancelled", endedAt: "2026-12-03T10:00:00.000Z" });
    expect(off.stage).toBe("out");
    expect(off).not.toHaveProperty("keptOn");
    expect(compose([change("x", { status: "deleted" })]).nodes).toEqual([]);
  });

  it("holds a question only when the record does", () => {
    expect(one({})).not.toHaveProperty("question");
    expect(one({ question: "Which card first?" }).question).toBe("Which card first?");
  });

  it("names its holder unless that is the current git user", () => {
    expect(one({ assignee: "Bo Chen <bo@shop.io>" }).holder).toBe("Bo Chen");
    expect(one({ assignee: "ANN@shop.io" })).not.toHaveProperty("holder");
    expect(one({})).not.toHaveProperty("holder");
    expect(compose([change("c", { assignee: ME })], [], null).nodes[0]!.holder).toBe("Ann Lee");
  });
});

describe("a step", () => {
  it("belongs to its request, in the plan's order, with a called-off task left out", () => {
    const { nodes, edges } = compose([
      change("c", {
        children: [
          node("task", "a", { status: "completed", summary: "Adds the box." }),
          node("task", "b", { status: "in_progress" }),
          node("task", "x", { status: "cancelled" }),
          node("task", "d", { status: "failing" }),
        ],
      }),
    ]);
    expect(nodes.slice(1)).toEqual([
      { id: "a", kind: "step", label: "a", state: "done", order: 0, note: "Adds the box." },
      { id: "b", kind: "step", label: "b", state: "working", order: 1 },
      { id: "d", kind: "step", label: "d", state: "next", order: 2 },
    ]);
    expect(edges).toEqual(["a", "b", "d"].map((from) => ({ kind: "step-of", from, to: "c" })));
  });
});

describe("what a request is tied to", () => {
  const product = [node("area", "pay", { children: [node("capability", "card")] }), node("area", "acct")];
  const edgesOf = (fields: Fields, others: Fields[] = []) =>
    compose([change("c", fields), ...others], product).edges.filter((e) => e.from === "c");

  it("is about the part it edits first, else the first it works on", () => {
    expect(edgesOf({ amends: [{ target: "card", delta: "modified" }], touches: ["acct"] })).toEqual([{ kind: "about", from: "c", to: "pay" }]);
    expect(edgesOf({ touches: ["acct", "card"] })).toEqual([{ kind: "about", from: "c", to: "acct" }]);
    expect(edgesOf({ touches: ["nowhere"] })).toEqual([]);
  });

  it("adds the abilities its amendments add, and is about the part they go in", () => {
    expect(edgesOf({ amends: [{ target: "gift", delta: "added", under: "pay" }] })).toEqual([
      { kind: "about", from: "c", to: "pay" },
      { kind: "adds", from: "c", to: "gift" },
    ]);
  });

  it("comes after the request a blocker is in, once, and never after itself", () => {
    const other = change("first", { children: [node("task", "t")] });
    expect(edgesOf({ blockedBy: ["first", "t", "c", "nowhere"] }, [other])).toEqual([{ kind: "after", from: "c", to: "first" }]);
  });
});

describe("which requests are sent, in what order", () => {
  it("puts pending ones as the queue would run them, then those it would not start, then closed ones newest first", () => {
    const { nodes } = compose([
      change("old", { status: "completed", completedAt: "2026-01-01T00:00:00.000Z" }),
      change("low", { priority: "low" }),
      change("waits", { priority: "critical", blockedBy: ["low"] }),
      change("later", { status: "deferred" }),
      change("high", { priority: "high" }),
      change("new", { status: "completed", completedAt: "2026-02-01T00:00:00.000Z" }),
      change("begun", { status: "in_progress", priority: "low" }),
    ]);
    expect(nodes.map((n) => n.id)).toEqual(["begun", "high", "low", "waits", "later", "new", "old"]);
    expect(nodes.map((n) => n.order)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("sends every open one and the newest closed ones, and counts the rest", () => {
    const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString();
    const closed = Array.from({ length: CLOSED_REQUESTS_SENT + 5 }, (_, i) =>
      change(`k${i}`, { status: "completed", completedAt: day(i), children: [node("task", `t${i}`, { status: "completed" })] }));
    const open = Array.from({ length: 250 }, (_, i) => change(`o${i}`));
    const { nodes, leftOut, firstKept } = compose([...closed, ...open]);
    const ids = new Set(nodes.map((n) => n.id));

    expect(leftOut).toBe(5);
    expect(nodes.filter((n) => n.kind === "request")).toHaveLength(450);
    expect(["k4", "t4"].some((id) => ids.has(id))).toBe(false);
    expect(ids.has("k5")).toBe(true);
    // The first day counts the ones left out.
    expect(firstKept).toBe("2026-01-01");
  });

  it("counts nothing when all of them are sent", () => {
    expect(compose([change("a")])).toMatchObject({ leftOut: 0 });
  });
});
