/**
 * Requests and their steps, from the plan's change layer.
 *
 * @see src/server/app/requests.ts
 */
import { describe, it, expect } from "vitest";
import { findActionableWork, type V2Tree } from "../../../../src/server/rex-gateway.js";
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
      turn: 1,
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
    const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i, 12)).toISOString();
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

  it("counts only kept ones among those left out", () => {
    const at = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString();
    const closed = Array.from({ length: CLOSED_REQUESTS_SENT + 5 }, (_, i) =>
      change(`k${i}`, i < 3 ? { status: "cancelled", endedAt: at(i) } : { status: "completed", completedAt: at(i) }));
    expect(compose(closed).leftOut).toBe(2);
  });
});

describe("when a request would be started", () => {
  const product = [node("area", "pay", { children: [node("capability", "card")] })];
  const whenOf = (changes: Fields[]) => Object.fromEntries(compose(changes, product).nodes.filter((n) => n.kind === "request")
    .map((n) => [n.id, n.turn ?? n.held ?? null]));

  it("has a turn in the order of rex's own selection, or says what holds it", () => {
    const changes = [
      change("low", { priority: "low" }),
      change("later", { status: "deferred" }),
      change("stopped", { status: "blocked" }),
      change("inbox", { needsPlacement: true, priority: "critical" }),
      change("waits", { priority: "critical", blockedBy: ["low"] }),
      change("holds", { children: [change("inner", { priority: "high" }), change("inner-off", { status: "deferred" })] }),
      change("off", { status: "deferred", children: [change("in-off"), change("in-off-too", { children: [node("task", "t0")] })] }),
      change("again", { status: "failing", priority: "low" }),
      change("steps", { children: [node("task", "t1", { status: "completed" }), node("task", "t2", { priority: "critical" }), node("task", "t3")] }),
      change("step-off", { children: [node("task", "t4", { status: "deferred" }), node("task", "t5", { blockedBy: ["t4"] })] }),
      change("step-stopped", { children: [node("task", "t6", { status: "blocked" })] }),
      change("step-waits", { children: [node("task", "t7", { blockedBy: ["low"] })] }),
      change("built", { children: [node("task", "t8", { status: "completed", blockedBy: ["low"] })] }),
      change("both", { children: [change("inside", { priority: "low" }), node("task", "t9", { priority: "high" })] }),
    ];
    const when = whenOf(changes);
    expect(when).toMatchObject({
      later: "put off", stopped: "blocked", inbox: "no part", waits: "waits", "inner-off": "put off", "in-off": "put off", "in-off-too": "put off",
      "step-off": "put off", "step-stopped": "blocked", "step-waits": "waits",
      // They only hold others, or have nothing left to build.
      holds: null, off: null, built: null,
    });
    const started = Object.keys(when).filter((id) => typeof when[id] === "number").sort((a, b) => (when[a] as number) - (when[b] as number));
    const units = findActionableWork({ product, changes } as unknown as V2Tree).map((u) => u.change.id);
    expect(started).toEqual([...new Set(units)]);
    expect(started).toEqual(["again", "steps", "inner", "both", "low", "inside"]);
    expect(started.map((id) => when[id])).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("says first what nobody's press gets past", () => {
    const off = change("off", { status: "cancelled" });
    expect(whenOf([
      off, change("low"),
      change("loose", { needsPlacement: true, status: "blocked" }),
      change("loose-later", { needsPlacement: true, status: "deferred" }),
      change("no-steps", { children: [node("task", "t1", { status: "cancelled" }), node("task", "t2", { status: "deleted" })] }),
      change("no-steps-stopped", { status: "blocked", children: [node("task", "t3", { status: "cancelled" })] }),
      change("some-steps", { children: [node("task", "t4", { status: "cancelled" }), node("task", "t5")] }),
    ])).toMatchObject({
      loose: "no part", "loose-later": "no part", "no-steps": "no steps", "no-steps-stopped": "no steps", "some-steps": expect.any(Number),
    });
  });

  it("is not said to wait for one that was called off, or that is not in the plan anymore", () => {
    const changes = [
      change("off", { status: "cancelled" }), change("open"),
      change("for-nothing", { blockedBy: ["off"] }), change("for-gone", { blockedBy: ["gone"] }),
      change("stopped", { status: "blocked", blockedBy: ["off"] }), change("for-both", { blockedBy: ["off", "open"] }),
      change("step", { children: [node("task", "t1", { blockedBy: ["off"] })] }),
    ];
    expect(whenOf(changes)).toMatchObject({
      "for-nothing": "nothing to wait for", "for-gone": "nothing to wait for", stopped: "blocked", "for-both": "waits", step: "nothing to wait for",
    });
    const after = compose(changes, product).edges.filter((e) => e.kind === "after");
    expect(after).toEqual([{ kind: "after", from: "for-both", to: "open" }]);
  });

  it("waits for a step of another request only while that step is open", () => {
    const edges = (status: string) => compose([
      change("other", { children: [node("task", "first", { status }), node("task", "second")] }), change("c", { blockedBy: ["first"] }),
    ], product);
    expect(edges("pending").edges).toContainEqual({ kind: "after", from: "c", to: "other" });
    const done = edges("completed");
    expect(done.edges.filter((e) => e.kind === "after")).toEqual([]);
    expect(done.nodes.find((n) => n.id === "c")).toMatchObject({ turn: expect.any(Number) });
  });

  it("has neither once it is closed", () => {
    const { nodes } = compose([change("k", { status: "completed" }), change("x", { status: "cancelled" })]);
    for (const n of nodes) for (const field of ["turn", "held"]) expect(n).not.toHaveProperty(field);
  });
});
