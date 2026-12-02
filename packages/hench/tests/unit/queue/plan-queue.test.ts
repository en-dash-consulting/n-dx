import { describe, it, expect } from "vitest";
import type { V2Tree } from "@n-dx/rex";
import { planQueue, COLD_ONLY_TAGS, OWN_WORKTREE_NOTE, WORKTREE_LANE_NOTE } from "../../../src/queue/plan-queue.js";
import type { ActiveRunCount, QueuePlan } from "../../../src/queue/plan-queue.js";
import { formatPlan, laneCommand, laneWorktreeFor, queueInputFromTree } from "../../../src/cli/commands/plan-queue.js";

type Node = V2Tree["changes"][number];

let seq = 0;
function task(title: string, extra: Partial<Node> = {}): Node {
  return { id: `t-${title}`, type: "task", title, slug: `t-${++seq}`, status: "pending", ...extra } as Node;
}
function change(id: string, children: Node[], extra: Partial<Node> = {}): Node {
  return { id, type: "change", title: `Change ${id}`, slug: id, status: "pending", children, ...extra } as Node;
}

/** The plan for `changes`, as the CLI builds it, with `activeRuns` of `runLimit` in use. */
function plan(
  changes: Node[],
  opts: { activeRuns?: number; runLimit?: number; defaultTier?: string; activeRunCount?: ActiveRunCount } = {},
): QueuePlan {
  const input = queueInputFromTree({ product: [], changes }, { defaultTier: opts.defaultTier ?? "standard" });
  return planQueue({
    ...input,
    activeRuns: opts.activeRunCount ?? {
      scope: "repository",
      worktreePath: "/repo",
      byWorktree: [{ path: "/repo", runs: opts.activeRuns ?? 0 }],
    },
    runLimit: opts.runLimit ?? 3,
    command: (ids) => laneCommand("ndx", ids, new Set(input.tasks.filter((t) => t.blockedBy.length > 0).map((t) => t.id))),
  });
}

const laneIds = (p: QueuePlan): string[][] => p.lanes.map((l) => l.tasks.map((t) => t.id));
const excludedReason = (p: QueuePlan, id: string): string | undefined => p.excluded.find((t) => t.id === id)?.reason;

/** Every candidate appears exactly once, in a lane or excluded, with a reason. */
function expectEachOnce(p: QueuePlan, ids: string[]): void {
  const seen = [...p.lanes.flatMap((l) => l.tasks), ...p.excluded];
  expect(seen.map((t) => t.id).sort()).toEqual([...ids].sort());
  for (const t of seen) expect(t.reason.length).toBeGreaterThan(0);
}

describe("planQueue", () => {
  it("groups tasks of one parent change into one lane with its exact command", () => {
    const p = plan([change("A", [task("a1"), task("a2")], { touches: ["cap-1"] })]);
    expect(laneIds(p)).toEqual([["t-a1", "t-a2"]]);
    expect(p.lanes[0].command).toBe("ndx work --task=t-a1 --auto . && ndx work --task=t-a2 --auto .");
    expect(p.lanes[0].changeId).toBe("A");
    expectEachOnce(p, ["t-a1", "t-a2"]);
  });

  it("caps a lane at 3 tasks and gives the overflow a reason", () => {
    const p = plan([change("A", ["1", "2", "3", "4"].map((n) => task(`a${n}`)), { touches: ["cap-1"] })]);
    expect(laneIds(p)).toEqual([["t-a1", "t-a2", "t-a3"]]);
    expect(excludedReason(p, "t-a4")).toMatch(/3-task track cap/);
    expectEachOnce(p, ["t-a1", "t-a2", "t-a3", "t-a4"]);
  });

  it("excludes a heavy task, whether its tier is its own, its change's or the default", () => {
    const own = plan([change("A", [task("a1", { run: { tier: "heavy" } }), task("a2")], { touches: ["x"] })]);
    expect(laneIds(own)).toEqual([["t-a2"]]);
    expect(excludedReason(own, "t-a1")).toMatch(/tier heavy \(task\.run\.tier\)/);

    const fromChange = plan([change("A", [task("a1")], { touches: ["x"], run: { tier: "heavy" } })]);
    expect(excludedReason(fromChange, "t-a1")).toMatch(/tier heavy \(change\.run\.tier\)/);

    const ownWins = plan([change("A", [task("a1", { run: { tier: "light" } })], { run: { tier: "heavy" } })]);
    expect(laneIds(ownWins)).toEqual([["t-a1"]]);

    const byDefault = plan([change("A", [task("a1")])], { defaultTier: "heavy" });
    expect(excludedReason(byDefault, "t-a1")).toMatch(/tier heavy \(default\)/);
  });

  it.each(COLD_ONLY_TAGS)("excludes a task tagged %s with a reason naming the tag", (tag) => {
    const p = plan([change("A", [task("a1", { tags: [tag] }), task("a2")], { touches: ["x"] })]);
    expect(laneIds(p)).toEqual([["t-a2"]]);
    expect(excludedReason(p, "t-a1")).toContain(`tagged ${tag}`);
  });

  it("reads a cold-only tag on the parent change as the task's", () => {
    const p = plan([change("A", [task("a1")], { tags: ["migration"] })]);
    expect(p.lanes).toEqual([]);
    expect(excludedReason(p, "t-a1")).toContain("tagged migration");
  });

  it("runs a dependency chain in dependency order inside one lane", () => {
    // a1 waits on a2, a2 on a3: only a3 is ready, the others follow it.
    const p = plan([
      change("A", [
        task("a1", { blockedBy: ["t-a2"] }),
        task("a2", { blockedBy: ["t-a3"] }),
        task("a3"),
      ], { touches: ["x"] }),
    ]);
    expect(laneIds(p)).toEqual([["t-a3", "t-a2", "t-a1"]]);
    expect(p.lanes[0].tasks[1].reason).toContain("after t-a3");
    // A step can exit 0 without completing its task, so each blocked step
    // refuses to start while its blocker is open; the unblocked head is unchanged.
    expect(p.lanes[0].command).toBe(
      "ndx work --task=t-a3 --auto . && " +
        "ndx work --task=t-a2 --require-unblocked --auto . && " +
        "ndx work --task=t-a1 --require-unblocked --auto .",
    );
    expectEachOnce(p, ["t-a1", "t-a2", "t-a3"]);
  });

  it("leaves out a blocked task whose blocker is not in a lane", () => {
    const p = plan([change("A", [task("a1", { tags: ["migration"] }), task("a2", { blockedBy: ["t-a1"] })])]);
    expect(p.lanes).toEqual([]);
    expect(excludedReason(p, "t-a2")).toMatch(/waits on t-a1/);
  });

  it("does not offer a task blocked by work outside its change", () => {
    const p = plan([
      change("A", [task("a1")], { touches: ["x"] }),
      change("B", [task("b1", { blockedBy: ["t-a1"] })], { touches: ["y"] }),
    ]);
    expectEachOnce(p, ["t-a1"]);
  });

  it("pairs changes with disjoint touches and keeps overlapping ones apart", () => {
    const p = plan([
      change("A", [task("a1")], { touches: ["cap-1", "cap-2"], priority: "high" }),
      change("B", [task("b1")], { touches: ["cap-2"], priority: "medium" }),
      change("C", [task("c1")], { touches: ["cap-3"], priority: "low" }),
    ]);
    expect(laneIds(p)).toEqual([["t-a1"], ["t-c1"]]);
    expect(excludedReason(p, "t-b1")).toMatch(/touches cap-2, as change A/);
    expectEachOnce(p, ["t-a1", "t-b1", "t-c1"]);
  });

  it("never pairs a change with no touches with another lane", () => {
    const first = plan([
      change("A", [task("a1")], { priority: "high" }),
      change("B", [task("b1")], { touches: ["cap-1"], priority: "low" }),
    ]);
    expect(laneIds(first)).toEqual([["t-a1"]]);
    expect(excludedReason(first, "t-b1")).toMatch(/track 1 \(change A\) has no touches/);

    const later = plan([
      change("A", [task("a1")], { touches: ["cap-1"], priority: "high" }),
      change("B", [task("b1")], { priority: "low" }),
    ]);
    expect(laneIds(later)).toEqual([["t-a1"]]);
    expect(excludedReason(later, "t-b1")).toMatch(/change B has no touches/);
  });

  it("offers no more lanes than the free run slots", () => {
    const changes = ["A", "B", "C"].map((id, i) => change(id, [task(`${id}1`)], { touches: [`cap-${i}`] }));
    const one = plan(changes, { activeRuns: 2, runLimit: 3 });
    expect(one.lanes).toHaveLength(1);
    expect(one.excluded.every((t) => /no free run slot/.test(t.reason))).toBe(true);
    expect(one).toMatchObject({ activeRuns: 2, runLimit: 3 });
  });

  it("with the run limit full, offers no lanes and says why", () => {
    const p = plan([change("A", [task("a1")], { touches: ["x"] })], { activeRuns: 3, runLimit: 3 });
    expect(p.lanes).toEqual([]);
    expect(p.summary).toMatch(/3 runs active of a limit of 3/);
    expect(excludedReason(p, "t-a1")).toMatch(/no free run slot: 3 active of 3/);
  });

  it("counts live runs in every worktree against the limit and reports the split", () => {
    const changes = ["A", "B"].map((id, i) => change(id, [task(`${id}1`)], { touches: [`cap-${i}`] }));
    const byWorktree = [
      { path: "/repo", runs: 1 },
      { path: "/repo/.claude/worktrees/x", runs: 1 },
      { path: "/repo-y", runs: 0 },
    ];
    const p = plan(changes, { runLimit: 3, activeRunCount: { scope: "repository", worktreePath: "/repo", byWorktree } });
    expect(p.activeRuns).toBe(2);
    expect(p.activeRunsByWorktree).toEqual(byWorktree);
    expect(p.lanes).toHaveLength(1);
    expect(p.summary).toMatch(/\(2 active of 3\)\..* 1 live run in other worktrees\.$/);
  });

  it("says when git could not list the worktrees, so only this one was counted", () => {
    const p = plan([change("A", [task("a1")], { touches: ["x"] })], {
      activeRunCount: { scope: "worktree", worktreePath: "/repo", byWorktree: [{ path: "/repo", runs: 0 }] },
    });
    expect(p.summary).toMatch(/counted in this worktree only: git could not list/);
  });

  it("passes over claimed and non-actionable tasks, as selection does", () => {
    const input = queueInputFromTree(
      { product: [], changes: [change("A", [task("a1"), task("a2"), task("a3", { status: "completed" })])] },
      { excludeIds: new Set(["t-a1"]), defaultTier: "standard" },
    );
    expect(input.tasks.map((t) => t.id)).toEqual(["t-a2"]);
  });
});

describe("lanes after the first need their own worktree", () => {
  const twoLanes = (): QueuePlan =>
    plan([
      change("A", [task("a1")], { touches: ["cap-1"], priority: "high" }),
      change("B", [task("b1")], { touches: ["cap-2"], priority: "low" }),
    ]);

  it("marks every lane after the first in the JSON, leaving the existing fields as they were", () => {
    const p = twoLanes();
    expect(p.lanes.map((l) => l.ownWorktree)).toEqual([false, true]);
    expect(Object.keys(p.lanes[0]).sort()).toEqual(["changeId", "changeTitle", "command", "ownWorktree", "tasks"]);
    expect(typeof p.lanes[0].changeTitle).toBe("string");
    expect(Object.keys(p).sort()).toEqual(["activeRuns", "activeRunsByWorktree", "excluded", "lanes", "runLimit", "summary"]);
    expect(p.lanes[1].command).toBe("ndx work --task=t-b1 --auto .");
  });

  it("says so in the summary and in each later lane's text block, and that lane 1 runs here", () => {
    const p = twoLanes();
    expect(p.summary).toBe(
      "2 tracks for 3 free run slots (0 active of 3). Track 1 runs in this worktree; every later track must run in its own worktree. 0 live runs in other worktrees.",
    );
    const text = formatPlan(p).join("\n");
    expect(text).toContain(`Track 1 (change A):\n  Runs in this worktree.\n  ndx work --task=t-a1 --auto .`);
    expect(text).toContain(`Track 2 (change B):\n  ${OWN_WORKTREE_NOTE}\n  ndx work --task=t-b1 --auto .`);
  });

  it("sends lane 1 to its own worktree too while a run is live in this one", () => {
    const busy = (runs: number): ActiveRunCount => ({
      scope: "repository",
      worktreePath: "/repo",
      byWorktree: [{ path: "/repo", runs }, { path: "/repo-y", runs: 0 }],
    });
    const changes = [
      change("A", [task("a1")], { touches: ["cap-1"], priority: "high" }),
      change("B", [task("b1")], { touches: ["cap-2"], priority: "low" }),
    ];
    const two = plan(changes, { activeRunCount: busy(1) });
    expect(two.lanes.map((l) => l.ownWorktree)).toEqual([true, true]);
    expect(two.summary).toContain("A run is live in this worktree, so every track must run in its own worktree.");
    const text = formatPlan(two).join("\n");
    expect(text).toContain(`Track 1 (change A):\n  ${OWN_WORKTREE_NOTE}`);
    expect(text).not.toContain("Runs in this worktree.");

    const one = plan([changes[0]], { activeRunCount: busy(1) });
    expect(one.lanes.map((l) => l.ownWorktree)).toEqual([true]);
    expect(formatPlan(one)).toContain(`  ${OWN_WORKTREE_NOTE}`);

    // A run in another worktree does not take this checkout.
    const elsewhere = plan(changes, {
      activeRunCount: { scope: "repository", worktreePath: "/repo", byWorktree: [{ path: "/repo", runs: 0 }, { path: "/repo-y", runs: 1 }] },
    });
    expect(elsewhere.lanes.map((l) => l.ownWorktree)).toEqual([false, true]);
  });

  it("words a one-track plan's text and summary with track, the ownWorktree field false and the JSON keys unchanged", () => {
    const p = plan([change("A", [task("a1"), task("a2")], { touches: ["cap-1"] })]);
    expect(p.lanes.map((l) => l.ownWorktree)).toEqual([false]);
    expect(p.summary).toBe("1 track for 3 free run slots (0 active of 3). 0 live runs in other worktrees.");
    expect(formatPlan(p)).toEqual([
      p.summary,
      "",
      "Track 1 (change A):",
      "  ndx work --task=t-a1 --auto . && ndx work --task=t-a2 --auto .",
      "  • a1 (t-a1): track 1, step 1 of 2: change A, tier standard",
      "  • a2 (t-a2): track 1, step 2 of 2: change A, tier standard",
    ]);
  });
});

describe("a later lane's command runs in a worktree of its own", () => {
  const wt = (path: string, branch: string | null, isMain = false) =>
    ({ path, branch, head: null, detached: false, bare: false, isMain });
  const worktrees = [wt("/src/shop", "main", true), wt("/src/elsewhere", "ndx/track-B")];
  /** These paths are made up: every one is taken to be on disk. */
  const present = () => true;

  it("adds a missing worktree before its steps, on a new or an existing branch, and reuses one that is there", () => {
    expect(laneCommand("ndx", ["t-1", "t-2"], new Set(["t-2"]), { path: "/w/track-x", branch: "ndx/track-x", setup: "new" })).toBe(
      'git worktree add -b ndx/track-x "/w/track-x" && ndx work --task=t-1 --auto "/w/track-x" && ndx work --task=t-2 --require-unblocked --auto "/w/track-x"',
    );
    expect(laneCommand("ndx", ["t-1"], new Set(), { path: "/w/track-x", branch: "ndx/track-x", setup: "add" })).toBe(
      'git worktree add "/w/track-x" ndx/track-x && ndx work --task=t-1 --auto "/w/track-x"',
    );
    expect(laneCommand("ndx", ["t-1"], new Set(), { path: "/w/a b", branch: "ndx/track-x", setup: "reuse" })).toBe(
      'ndx work --task=t-1 --auto "/w/a b"',
    );
  });

  it("runs its git step in the checkout the plan was made in, so pasting it elsewhere changes nothing", () => {
    expect(laneCommand("ndx", ["t-1"], new Set(), { path: "/w/track-x", branch: "ndx/track-x", setup: "new" }, "/src/my shop")).toBe(
      'git -C "/src/my shop" worktree add -b ndx/track-x "/w/track-x" && ndx work --task=t-1 --auto "/w/track-x"',
    );
    expect(laneCommand("ndx", ["t-1"], new Set(), { path: "/w/track-x", branch: "ndx/track-x", setup: "add" }, "/src/shop")).toBe(
      'git -C "/src/shop" worktree add "/w/track-x" ndx/track-x && ndx work --task=t-1 --auto "/w/track-x"',
    );
  });

  it("names the worktree that has the lane's branch, else one beside the main checkout", () => {
    const at = laneWorktreeFor(worktrees, "/src/shop", new Set(["ndx/track-C"]), present);
    const changeOf = (id: string) => ({ id, title: id, touches: [] });
    expect(at(changeOf("B"))).toEqual({ path: "/src/elsewhere", branch: "ndx/track-B", setup: "reuse" });
    expect(at(changeOf("C"))).toMatchObject({ branch: "ndx/track-C", setup: "add" });
    const fresh = at(changeOf("D0000000-more"))!;
    expect(fresh).toMatchObject({ branch: "ndx/track-D0000000", setup: "new" });
    expect(fresh.path.replace(/\\/g, "/")).toMatch(/\/src\/shop-worktrees\/track-D0000000$/);
  });

  it("never reuses this checkout, even when it has the lane's branch", () => {
    const at = laneWorktreeFor(worktrees, "/src/elsewhere", new Set(["ndx/track-B"]), present);
    const named = at({ id: "B", title: "B", touches: [] })!;
    expect(named.setup).toBe("add");
    expect(named.path).not.toBe("/src/elsewhere");
  });

  it("names none outside a repository", () => {
    expect(laneWorktreeFor([], "/lone", new Set())({ id: "A", title: "A", touches: [] })).toBeUndefined();
  });

  it("never reuses a listed worktree whose directory is gone, and removes that entry alone before the add", () => {
    const listed = [...worktrees, wt("/mnt/away", "ndx/track-Z")];
    const gone = (path: string) => path !== "/src/elsewhere" && path !== "/mnt/away";
    const at = laneWorktreeFor(listed, "/src/shop", new Set(["ndx/track-B"]), gone);
    const named = at({ id: "B", title: "B", touches: [] })!;
    expect(named).toMatchObject({ branch: "ndx/track-B", setup: "add", stale: ["/src/elsewhere"] });
    expect(named.path).not.toBe("/src/elsewhere");
    expect(laneCommand("ndx", ["t-1"], new Set(), named, "/src/shop")).toBe(
      `git -C "/src/shop" worktree remove --force "/src/elsewhere" && git -C "/src/shop" worktree add "${named.path}" ndx/track-B && ndx work --task=t-1 --auto "${named.path}"`,
    );
    // No repository-wide prune: another stale entry (an unmounted volume, say) is left listed.
    expect(laneCommand("ndx", ["t-1"], new Set(), named, "/src/shop")).not.toMatch(/worktree prune|\/mnt\/away/);
    // A lane no stale entry is in the way of removes nothing.
    expect(at({ id: "C", title: "C", touches: [] })).not.toHaveProperty("stale");
    // A stale entry the command could not spell names no worktree.
    const odd = laneWorktreeFor([wt("/src/shop", "main", true), wt("/src/$gone", "ndx/track-B")], "/src/shop", new Set(["ndx/track-B"]), (p) => p === "/src/shop");
    expect(odd({ id: "B", title: "B", touches: [] })).toBeUndefined();
  });

  it("names no worktree a pasted command could not spell, so the lane keeps the command that targets this checkout", () => {
    const changeOf = (id: string) => ({ id, title: id, touches: [] });
    // A path with `$` would expand in bash (`"/src/my$HOME"`), `%` in cmd, a backtick in PowerShell.
    for (const main of ["/src/my$shop", "/src/100%done", "/src/a`b", "/src/wow!", '/src/say"hi']) {
      expect(laneWorktreeFor([wt(main, "main", true)], main, new Set(), present)(changeOf("C1"))).toBeUndefined();
    }
    // This checkout is the `git -C` of every add.
    expect(laneWorktreeFor(worktrees, "/src/$elf", new Set(), present)(changeOf("C1"))).toBeUndefined();
    // A reused worktree's path is quoted the same way.
    expect(laneWorktreeFor([wt("/src/shop", "main", true), wt("/src/$x", "ndx/track-B")], "/src/shop", new Set(), present)(changeOf("B"))).toBeUndefined();
    // A change id is spelled bare in the branch name.
    for (const id of [";reboot;", "a b", "../x", "-rf"]) {
      expect(laneWorktreeFor(worktrees, "/src/shop", new Set(), present)(changeOf(id))).toBeUndefined();
    }
    // A UUID's prefix is fine.
    expect(laneWorktreeFor(worktrees, "/src/shop", new Set(), present)(changeOf("d0000000-0000-4000-8000-000000000001"))).toMatchObject({ setup: "new" });
  });

  it("keeps a change out of every track while a run is live in the worktree it would reuse", () => {
    const changes = [
      change("A", [task("a1")], { touches: ["cap-1"], priority: "high" }),
      change("B", [task("b2")], { touches: ["cap-2"], priority: "low" }),
      change("C", [task("c1")], { touches: ["cap-3"], priority: "low" }),
    ];
    const input = queueInputFromTree({ product: [], changes }, { defaultTier: "standard" });
    const withRuns = (runs: number) => planQueue({
      ...input,
      activeRuns: { scope: "repository", worktreePath: "/src/shop", byWorktree: [{ path: "/src/shop", runs: 0 }, { path: "/src/elsewhere", runs }] },
      runLimit: 3,
      command: (ids, worktree) => laneCommand("ndx", ids, new Set(), worktree),
      worktreeFor: laneWorktreeFor(worktrees, "/src/shop", new Set(), present),
    });

    const busy = withRuns(1);
    expect(busy.lanes.map((l) => l.changeId)).toEqual(["A", "C"]);
    expect(busy.lanes.some((l) => l.command.includes("/src/elsewhere"))).toBe(false);
    expect(excludedReason(busy, "t-b2")).toBe("a run is live in change B's track worktree /src/elsewhere; plan again after it ends");
    expectEachOnce(busy, ["t-a1", "t-b2", "t-c1"]);

    // Once that run ends the worktree is reused again.
    const idle = withRuns(0);
    expect(idle.lanes.map((l) => l.changeId)).toEqual(["A", "B", "C"]);
    expect(idle.lanes[1].worktree).toMatchObject({ path: "/src/elsewhere", setup: "reuse" });

    // The change is kept out even when it would be track 1, running here.
    const first = planQueue({
      ...queueInputFromTree({ product: [], changes: [changes[1]] }, { defaultTier: "standard" }),
      activeRuns: { scope: "repository", worktreePath: "/src/shop", byWorktree: [{ path: "/src/shop", runs: 0 }, { path: "/src/elsewhere", runs: 1 }] },
      runLimit: 3,
      command: (ids, worktree) => laneCommand("ndx", ids, new Set(), worktree),
      worktreeFor: laneWorktreeFor(worktrees, "/src/shop", new Set(), present),
    });
    expect(first.lanes).toEqual([]);
    expect(excludedReason(first, "t-b2")).toMatch(/track worktree \/src\/elsewhere/);
  });

  it("gives every lane after the first a command that never targets this checkout, and says so in the text plan", () => {
    const changes = [
      change("A", [task("a1")], { touches: ["cap-1"], priority: "high" }),
      change("B", [task("b1"), task("b2")], { touches: ["cap-2"], priority: "low" }),
    ];
    const input = queueInputFromTree({ product: [], changes }, { defaultTier: "standard" });
    const p = planQueue({
      ...input,
      activeRuns: { scope: "repository", worktreePath: "/src/shop", byWorktree: [{ path: "/src/shop", runs: 0 }] },
      runLimit: 3,
      command: (ids, worktree) => laneCommand("ndx", ids, new Set(), worktree),
      worktreeFor: laneWorktreeFor(worktrees, "/src/shop", new Set(), present),
    });
    expect(p.lanes[0].worktree).toBeUndefined();
    expect(p.lanes[0].command).toBe("ndx work --task=t-a1 --auto .");
    expect(p.lanes[1].worktree).toEqual({ path: "/src/elsewhere", branch: "ndx/track-B", setup: "reuse" });
    const steps = p.lanes[1].command.split(" && ");
    expect(steps).toHaveLength(2);
    for (const step of steps) expect(step.endsWith(' "/src/elsewhere"')).toBe(true);
    const text = formatPlan(p).join("\n");
    expect(text).toContain(`Track 2 (change B):\n  ${WORKTREE_LANE_NOTE}\n  ${p.lanes[1].command}`);
    expect(text).not.toContain(OWN_WORKTREE_NOTE);
  });
});
