/**
 * The desktop app's answer as a whole: its version, its gaps and what it leaves out.
 *
 * @see src/server/app/state.ts
 */
import { describe, it, expect } from "vitest";
import type { V2Tree } from "../../../../src/server/rex-gateway.js";
import type { AppGap, AppState } from "../../../../src/shared/index.js";
import type { RunLiveness } from "../../../../src/server/run-liveness.js";
import type { JudgedRun } from "../../../../src/server/app/builds.js";
import { answerOf, groupOf } from "../../../../src/server/app/group.js";
import { runFactsOf } from "../../../../src/server/app/run-facts.js";
import { composePlan, composeWork, type PlanRead } from "../../../../src/server/app/state.js";

const NOW = new Date("2026-12-31T00:00:00.000Z");
const LATER = new Date("2026-12-31T01:00:00.000Z");
const change = (id: string, fields: Record<string, unknown> = {}) => ({ type: "change", id, title: id, slug: id, ...fields });
const plan = (changes: unknown[], unread = 0): PlanRead => ({ of: "plan", title: "Shop", tree: { product: [], changes } as unknown as V2Tree, unread });
const state = (
  read: PlanRead, now = NOW, unreadRuns: number | "all" = 0, unreadLogs = 0, runs: JudgedRun[] = [], unreadName = false,
): AppState => {
  const plan = composePlan(read, null);
  const building = { runs, today: "2026-12-31", stuckAfter: 3, whereIs: () => "unknown" as const };
  const work = composeWork({ project: { name: "shop" }, plan, building, unreadRuns, unreadLogs, unreadName, trying: { can: [] } });
  return JSON.parse(answerOf([groupOf(work), groupOf(plan.product)], now)) as AppState;
};

describe("the plan and its builds, answered", () => {
  it("keeps its version while only the clock moves, and changes it with a record", () => {
    const first = state(plan([change("a")]));
    const later = state(plan([change("a")]), LATER);
    expect(later.now).not.toBe(first.now);
    expect(later.version).toBe(first.version);
    expect(state(plan([change("a", { status: "completed" })])).version).not.toBe(first.version);
  });

  it("leaves nothing out of a small plan", () => {
    expect(state(plan([change("a")]))).toMatchObject({ contract: 1, more: {}, gaps: [] });
  });

  it("offers only the acts that would do something now", () => {
    const area = { type: "area", id: "p", title: "Checkout", slug: "checkout" };
    const withPart = (changes: unknown[]): PlanRead => ({ ...plan([]), tree: { product: [area], changes } } as unknown as PlanRead);
    // What is saved can be built at once, so these go together.
    const always = ["read", "save", "build-now", "save-files", "my-version-back"];
    for (const read of [plan([]), withPart([]), withPart([change("a", { status: "completed" })])]) expect(state(read).can).toEqual(always);
    const builds = ["stop-build", "carry-on"];
    expect(state(plan([change("a")])).can).toEqual([...always, "agree", ...builds]);
    const two = state(withPart([change("a"), change("b")])).can;
    expect(two).toHaveLength(10);
    expect(two).toEqual(expect.arrayContaining([...always, "agree", "sort-into", "build-sooner", ...builds]));
    for (const of of ["none", "old", "broken"] as const) expect(state({ of }).can).toEqual([]);
  });

  it("calls nothing missing from a plan that was read and has nothing in it yet", () => {
    expect(state(plan([])).gaps).toEqual([]);
  });

  it("counts closed requests left out, and drops an edge to one", () => {
    const closed = Array.from({ length: 201 }, (_, i) =>
      change(`k${i}`, { status: "completed", completedAt: new Date(Date.UTC(2026, 0, 1 + i, 12)).toISOString() }));
    const { more, edges, nodes } = state(plan([change("a", { blockedBy: ["k0", "k200"] }), ...closed]));
    expect(more).toEqual({ request: 1 });
    expect(edges).toEqual([{ kind: "after", from: "a", to: "k200" }]);
    expect(nodes[0]).toMatchObject({ kind: "project", label: "Shop", firstKept: "2026-01-01" });
  });

  it("says how many builds' records could not be read", () => {
    expect(state(plan([change("a")]), NOW, 1).gaps).toEqual([{ about: "runs", said: "The record of one build could not be read." }]);
    expect(state(plan([change("a")]), NOW, 3).gaps).toEqual([{ about: "runs", said: "The records of 3 builds could not be read." }]);
    expect(state(plan([change("a")]), NOW, "all").gaps).toEqual([{ about: "runs", said: "The records of this project's builds could not be read." }]);
  });

  const running = (taskId: string, liveness: RunLiveness, pid: number | null = 7): JudgedRun =>
    ({ ...runFactsOf({ id: `r-${taskId}`, taskId, status: "running", pid })!, log: { stages: new Set(), lines: [] }, liveness });
  const astray = (read: PlanRead, ...runs: JudgedRun[]) => state(read, NOW, 0, 0, runs).gaps.filter((g) => g.about === "runs").map((g) => g.said);

  it.each<[string, PlanRead]>([["can't be read", { of: "broken" }], ["is an old one", { of: "old" }], ["lost the request", plan([change("a")])]])(
    "says a build is running when the plan %s", (_, read) => {
      expect(astray(read, running("gone", "live"))).toEqual(["One build is running that could not be matched to a request."]);
      expect(astray(read, running("gone", "live"), running("lost", "unknown"))).toEqual(["2 builds are running that could not be matched to a request."]);
    });

  it("says nothing of one in the plan, on another computer, ended, or not known to run", () => {
    expect(astray(plan([change("a")]), running("a", "live"))).toEqual([]);
    expect(astray({ of: "broken" }, running("x", "foreign"), running("y", "orphaned"), running("z", "unknown", null))).toEqual([]);
  });

  it("says the project's own name could not be read", () => {
    expect(state(plan([change("a")]), NOW, 0, 0, [], true).gaps)
      .toEqual([{ about: "code", said: "The file that names this project could not be read, so its name or summary may be missing." }]);
  });

  it("says how many builds' logs could not be read", () => {
    expect(state(plan([change("a")]), NOW, 0, 1).gaps).toEqual([{ about: "logs", said: "The log of one build could not be read." }]);
    expect(state(plan([change("a")]), NOW, 1, 2).gaps).toEqual([
      { about: "runs", said: "The record of one build could not be read." },
      { about: "logs", said: "The logs of 2 builds could not be read." },
    ]);
  });

  it.each<[string, PlanRead, string, AppGap["why"]?]>([
    ["a project without n-dx", { of: "unset" }, "n-dx isn't set up in this project yet. You can do that on its dashboard.", "not set up"],
    ["no plan", { of: "none" }, "This project has no plan yet.", "no plan"],
    [
      "an old plan", { of: "old" },
      "This project's plan is in an older format that these pages can't show. Its dashboard still shows it.", "older plan",
    ],
    ["an unreadable plan", { of: "broken" }, "This project's plan could not be read."],
    ["one unread record", plan([change("a")], 1), "One record in this project's plan could not be read."],
    ["several unread records", plan([], 3), "3 records in this project's plan could not be read."],
  ])("says so in one sentence for %s, and still names the project", (_, read, said, why) => {
    const answer = state(read);
    expect(answer.gaps).toEqual([{ about: "plan", said, ...(why ? { why } : {}) }]);
    expect(answer.nodes[0]!.kind).toBe("project");
  });
});
