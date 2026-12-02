/**
 * Queue planner: which ready tasks can run side by side, and in what order.
 *
 * Rule-based and advisory. A pure function over the ready list (selection
 * order, claims already passed over), each task's tags, effective tier,
 * blockers and parent change, each change's `touches`, and the runs active
 * now. It reads no file, clock or process; `cli/commands/plan-queue.ts` does
 * the reading, and nothing here starts, claims or writes anything.
 *
 * A lane is one branch in one worktree running its tasks one after another.
 * Rules:
 * - a lane holds 1 to {@link LANE_TASK_CAP} tasks of one parent change, each
 *   with effective tier light or standard, in dependency order;
 * - lanes offered together come from changes with pairwise disjoint touches,
 *   and a change with no touches is never paired with another lane;
 * - tasks tagged one of {@link COLD_ONLY_TAGS} are excluded (run them alone);
 * - a change whose track worktree has a live run is excluded until it ends;
 * - at most `runLimit - activeRuns` lanes are offered.
 *
 * Every task given appears exactly once in the output, in a lane or in
 * `excluded`, with a one-line reason.
 *
 * @module hench/queue/plan-queue
 */

/** Tags that keep a task out of every lane: it needs a cold, solo run. */
export const COLD_ONLY_TAGS = ["review-critical", "migration", "cross-package"] as const;

/** Tasks one lane holds at most. */
export const LANE_TASK_CAP = 3;

/** Tiers a lane accepts. */
const LANE_TIERS: ReadonlySet<string> = new Set(["light", "standard"]);

export interface QueueTask {
  id: string;
  title: string;
  /** The parent change; a task-less change is its own parent. */
  changeId: string;
  /** Own tags and the parent change's. */
  tags: readonly string[];
  /** Effective tier: saved run.tier, else the change's run.tier, else the hench default. */
  tier: string;
  /** Where {@link tier} came from, for the reason line. */
  tierSource: "task.run.tier" | "change.run.tier" | "default";
  /**
   * Open blockers. Empty for a ready task. A task that is not yet ready is
   * given only when every open blocker is another task given here under the
   * same change, so a lane can run it after them.
   */
  blockedBy: readonly string[];
}

export interface QueueChange {
  id: string;
  title: string;
  /** Product node ids the change touches. */
  touches: readonly string[];
}

/** Live runs in one worktree. */
export interface WorktreeActiveRuns {
  path: string;
  runs: number;
}

/** Hench runs active now, per worktree. */
export interface ActiveRunCount {
  /** `repository`: every worktree git lists; `worktree`: git could not list them, so this one alone. */
  scope: "repository" | "worktree";
  /** The worktree the plan is for. */
  worktreePath: string;
  byWorktree: readonly WorktreeActiveRuns[];
}

export interface PlanQueueInput {
  /** Candidate tasks, ready ones in selection-comparator order. */
  tasks: readonly QueueTask[];
  changes: ReadonlyMap<string, QueueChange>;
  activeRuns: ActiveRunCount;
  /** `guard.maxConcurrentProcesses`. */
  runLimit: number;
  /**
   * Builds the command that runs a lane's task ids in order: in `worktree`
   * when one is given, else in the current checkout.
   */
  command: (taskIds: readonly string[], worktree?: LaneWorktree) => string;
  /**
   * The worktree a change's lane runs in when it cannot run here; undefined
   * when none can be named (outside a repository, or one whose base may not
   * hold the change). Without it every lane's command targets the current
   * checkout. Asked for every candidate change: one it names for `reuse` with
   * a run live in it (in {@link activeRuns}) is kept out of every track, since
   * that run is working the change there.
   */
  worktreeFor?: (change: QueueChange) => LaneWorktree | undefined;
}

/** The worktree a lane that cannot run in this checkout runs in. */
export interface LaneWorktree {
  path: string;
  branch: string;
  /**
   * How the lane's command gets it: `new` adds the worktree on a new branch
   * from this checkout's HEAD, `add` adds it on the branch, which already
   * exists, and `reuse` runs in the worktree that already has the branch.
   */
  setup: "new" | "add" | "reuse";
  /**
   * Worktrees git still lists whose directories are gone (removed by hand)
   * and that hold the branch or the path, so the add would be refused: the
   * command runs `git worktree remove --force` on each of these paths first,
   * and on no other entry. Absent when nothing is in the way.
   */
  stale?: string[];
}

export interface PlannedTask {
  id: string;
  title: string;
  reason: string;
}

export interface PlannedLane {
  command: string;
  changeId: string;
  /** The change's title; its id when the PRD does not name it. */
  changeTitle: string;
  /**
   * The lane must run in a worktree of its own: true for every lane after the
   * first, and for lane 1 too while a run is live in this worktree. Two runs
   * in one checkout collide — the later one meets the earlier one's
   * uncommitted edits — so such a lane's command creates or reuses its
   * {@link worktree} and runs there, never here.
   */
  ownWorktree: boolean;
  /** Where an `ownWorktree` lane's command runs; absent when no worktree could be named, and the command targets `.`. */
  worktree?: LaneWorktree;
  tasks: PlannedTask[];
}

/** What a lane that needs its own worktree is told, in the text plan, when its command targets the current checkout. */
export const OWN_WORKTREE_NOTE =
  "Run this track in its own worktree: its command targets the current checkout, and two runs in one checkout collide.";

/** What a lane whose command creates or reuses a worktree of its own is told: it is safe to start beside the others. */
export const WORKTREE_LANE_NOTE =
  "Runs in a worktree of its own, which its command creates or reuses, so it can start beside the other tracks.";

export interface QueuePlan {
  lanes: PlannedLane[];
  excluded: PlannedTask[];
  /** Live runs in every worktree of the repository (this one alone when git could not list them). */
  activeRuns: number;
  activeRunsByWorktree: WorktreeActiveRuns[];
  runLimit: number;
  /** One line on the plan as a whole; says why when there are no lanes. */
  summary: string;
}

/** `tasks` with every blocker before what it blocks, otherwise in the given order. */
function dependencyOrder(tasks: readonly QueueTask[]): QueueTask[] {
  const ids = new Set(tasks.map((t) => t.id));
  const placed = new Set<string>();
  const out: QueueTask[] = [];
  const rest = [...tasks];
  while (rest.length > 0) {
    const i = rest.findIndex((t) => t.blockedBy.every((b) => placed.has(b) || !ids.has(b)));
    // A cycle cannot be ordered; keep the given order for what is left.
    const [next] = rest.splice(i === -1 ? 0 : i, 1);
    placed.add(next.id);
    out.push(next);
  }
  return out;
}

function sharedTouch(a: QueueChange, b: QueueChange): string | undefined {
  const theirs = new Set(b.touches);
  return a.touches.find((t) => theirs.has(t));
}

export function planQueue(input: PlanQueueInput): QueuePlan {
  const { tasks, changes, runLimit } = input;
  const activeRunsByWorktree = input.activeRuns.byWorktree.map((w) => ({ ...w }));
  const activeRuns = activeRunsByWorktree.reduce((sum, w) => sum + w.runs, 0);
  const excluded: PlannedTask[] = [];
  const exclude = (t: QueueTask, reason: string): void => {
    excluded.push({ id: t.id, title: t.title, reason });
  };
  const changeOf = (t: QueueTask): QueueChange =>
    changes.get(t.changeId) ?? { id: t.changeId, title: t.changeId, touches: [] };

  // ── Per-task rules ───────────────────────────────────────────────────────
  const eligible: QueueTask[] = [];
  for (const t of tasks) {
    const cold = COLD_ONLY_TAGS.find((tag) => t.tags.includes(tag));
    if (cold) {
      exclude(t, `tagged ${cold}: cold-only, run it on its own`);
    } else if (!LANE_TIERS.has(t.tier)) {
      exclude(t, `effective tier ${t.tier} (${t.tierSource}): tracks take light or standard only`);
    } else {
      eligible.push(t);
    }
  }

  // A not-yet-ready task whose blocker was excluded cannot follow it in a lane.
  let laneable = eligible;
  for (;;) {
    const ids = new Set(laneable.map((t) => t.id));
    const stranded = laneable.filter((t) => t.blockedBy.some((b) => !ids.has(b)));
    if (stranded.length === 0) break;
    for (const t of stranded) {
      const missing = t.blockedBy.find((b) => !ids.has(b)) as string;
      exclude(t, `waits on ${missing}, which is not in a track`);
    }
    const gone = new Set(stranded.map((t) => t.id));
    laneable = laneable.filter((t) => !gone.has(t.id));
  }

  // ── Candidate lanes: one per change, in order of its best task ─────────
  const byChange = new Map<string, QueueTask[]>();
  for (const t of laneable) {
    const group = byChange.get(t.changeId) ?? [];
    group.push(t);
    byChange.set(t.changeId, group);
  }
  const candidates = [...byChange.entries()].map(([changeId, group]) => {
    const ordered = dependencyOrder(group);
    // The cap keeps a prefix of the dependency order, so a kept task's
    // blockers are kept too; an over-cap task waits for a later plan.
    for (const t of ordered.slice(LANE_TASK_CAP)) {
      exclude(t, `over the ${LANE_TASK_CAP}-task track cap for change ${changeId}; plan again after the track ends`);
    }
    return { change: changeOf(group[0]), tasks: ordered.slice(0, LANE_TASK_CAP) };
  });

  // ── Lanes offered together ────────────────────────────────────────────
  const free = Math.max(0, runLimit - activeRuns);
  const liveIn = (path: string): number => activeRunsByWorktree.find((w) => w.path === path)?.runs ?? 0;
  const chosen: typeof candidates = [];
  for (const lane of candidates) {
    const why = ((): string | undefined => {
      // Its track worktree has a run live: a second run of the change, there
      // or anywhere, would meet that run's edits.
      const track = input.worktreeFor?.(lane.change);
      if (track?.setup === "reuse" && liveIn(track.path) > 0) {
        return `a run is live in change ${lane.change.id}'s track worktree ${track.path}; plan again after it ends`;
      }
      if (chosen.length >= free) {
        return free === 0
          ? `no free run slot: ${activeRuns} active of ${runLimit}`
          : `no free run slot: ${free} free of ${runLimit}, taken by earlier tracks`;
      }
      if (chosen.length === 0) return undefined;
      const first = chosen[0].change;
      if (first.touches.length === 0) return `track 1 (change ${first.id}) has no touches, so it runs alone`;
      if (lane.change.touches.length === 0) return `change ${lane.change.id} has no touches, so it is never paired with another track`;
      for (const other of chosen) {
        const overlap = sharedTouch(lane.change, other.change);
        if (overlap) return `change ${lane.change.id} touches ${overlap}, as change ${other.change.id} in an earlier track does`;
      }
      return undefined;
    })();
    if (why) for (const t of lane.tasks) exclude(t, why);
    else chosen.push(lane);
  }

  // A run live in this worktree already has the checkout, so lane 1 cannot run here either.
  const hereBusy = activeRunsByWorktree.some((w) => w.path === input.activeRuns.worktreePath && w.runs > 0);
  const lanes: PlannedLane[] = chosen.map((lane, i) => {
    const ownWorktree = i > 0 || hereBusy;
    const worktree = ownWorktree ? input.worktreeFor?.(lane.change) : undefined;
    return {
      command: input.command(lane.tasks.map((t) => t.id), worktree),
      changeId: lane.change.id,
      changeTitle: lane.change.title,
      ownWorktree,
      ...(worktree ? { worktree } : {}),
      tasks: lane.tasks.map((t, j) => ({
        id: t.id,
        title: t.title,
        reason:
          `track ${i + 1}, step ${j + 1} of ${lane.tasks.length}: change ${lane.change.id}, tier ${t.tier}` +
          (t.blockedBy.length > 0 ? `, after ${t.blockedBy.join(", ")}` : ""),
      })),
    };
  });

  const plural = (n: number): string => `${n} live run${n === 1 ? "" : "s"}`;
  const elsewhere = activeRunsByWorktree
    .filter((w) => w.path !== input.activeRuns.worktreePath)
    .reduce((sum, w) => sum + w.runs, 0);
  const scopeNote =
    input.activeRuns.scope === "repository"
      ? ` ${plural(elsewhere)} in other worktrees.`
      : " Live runs counted in this worktree only: git could not list the repository's worktrees.";

  const verdict =
    tasks.length === 0
      ? "No ready tasks."
      : free === 0
        ? `No tracks: ${activeRuns} run${activeRuns === 1 ? "" : "s"} active of a limit of ${runLimit}, so no run slot is free.`
        : lanes.length === 0
          ? "No tracks: every ready task is excluded."
          : `${lanes.length} track${lanes.length === 1 ? "" : "s"} for ${free} free run slot${free === 1 ? "" : "s"} (${activeRuns} active of ${runLimit}).`;
  const worktreeNote =
    lanes.length === 0
      ? ""
      : hereBusy
        ? " A run is live in this worktree, so every track must run in its own worktree."
        : lanes.length > 1
          ? " Track 1 runs in this worktree; every later track must run in its own worktree."
          : "";
  const summary = verdict + worktreeNote + scopeNote;

  return { lanes, excluded, activeRuns, activeRunsByWorktree, runLimit, summary };
}
