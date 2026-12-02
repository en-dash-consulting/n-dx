/**
 * A `--plan-queue` track after the first runs in a worktree of its own: its
 * command adds the worktree (or reuses the one a past plan made) and every
 * step targets it, never this checkout. Two tracks started at once therefore
 * each meet a clean tree at hench's dirty-tree gate.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { cmdPlanQueue } from "../../src/cli/commands/plan-queue.js";
import { performPreRunCommitGateIfNeeded } from "../../src/agent/lifecycle/pre-run-commit-gate.js";
import type { PlannedLane, QueuePlan } from "../../src/queue/plan-queue.js";
import { DEFAULT_HENCH_CONFIG } from "../../src/schema/v1.js";
import { RM_RETRY } from "../helpers/index.js";

const FIXTURE = join(import.meta.dirname, "../../../rex/tests/fixtures/v2-tree");
const APPLE_PAY = "c0000000-0000-4000-8000-000000000001";
const GIFT_CARDS = "d0000000-0000-4000-8000-000000000001";

let base: string;
let main: string;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });

async function plan(dir: string): Promise<QueuePlan> {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    await cmdPlanQueue(dir, { format: "json" });
    return JSON.parse(String(log.mock.calls.at(-1)?.[0])) as QueuePlan;
  } finally {
    log.mockRestore();
  }
}

/** A step's argv: whitespace-separated words, a double-quoted path kept whole. */
function words(step: string): string[] {
  return [...step.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
}

/** Run a lane's git steps, as a shell in `cwd` would before its first `work` step. */
function runSetup(lane: PlannedLane, cwd: string = main): void {
  for (const step of lane.command.split(" && ").filter((s) => s.startsWith("git "))) {
    const [, ...args] = words(step);
    git(cwd, ...args);
  }
}

/** The directory every `work` step of `lane` runs in; `.` is the checkout the plan was made in. */
function workTargets(lane: PlannedLane): string[] {
  return lane.command.split(" && ").filter((s) => / work --task=/.test(s)).map((s) => {
    const target = words(s).at(-1)!;
    return target === "." ? main : target;
  });
}

/** Hench's dirty-tree gate for an autonomous run (`--auto`) in `dir`, unattended. */
function gate(dir: string): Promise<"proceed" | "stop"> {
  return performPreRunCommitGateIfNeeded({ projectDir: dir, henchDir: join(dir, ".hench"), autonomous: true, deps: { isTTY: false } });
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "hench-plan-queue-lanes-")));
  main = join(base, "shop");
  await mkdir(main);
  git(main, "init", "--quiet");
  const rex = join(main, ".rex");
  await cp(FIXTURE, rex, { recursive: true });
  await writeFile(join(rex, "config.json"), JSON.stringify({ schema: "rex/v1", project: "shop", adapter: "file" }));
  // Two changes with disjoint touches: two tracks.
  const applePay = join(rex, "changes", "add-apple-pay", "index.md");
  await writeFile(applePay, (await readFile(applePay, "utf-8")).replace('priority: "high"', 'priority: "high"\ntouches: ["a0000000-0000-4000-8000-000000000002"]'));
  await mkdir(join(rex, "changes", "add-gift-cards"));
  await writeFile(
    join(rex, "changes", "add-gift-cards", "index.md"),
    `---\nid: "${GIFT_CARDS}"\ntype: "change"\ntitle: "Add gift cards"\nslug: "add-gift-cards"\ntouches: ["a0000000-0000-4000-8000-000000000001"]\npriority: "low"\n---\n`,
  );
  await writeFile(
    join(rex, "changes", "add-gift-cards", "redeem-a-card.md"),
    `---\nid: "d0000000-0000-4000-8000-000000000002"\ntype: "task"\ntitle: "Redeem a card"\nslug: "redeem-a-card"\n---\n`,
  );
  await mkdir(join(main, ".hench"));
  await writeFile(join(main, ".hench", "config.json"), JSON.stringify(DEFAULT_HENCH_CONFIG()));
  git(main, "add", "-A");
  git(main, "commit", "--quiet", "-m", "seed");
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true, ...RM_RETRY });
});

describe("plan-queue tracks in worktrees of their own", () => {
  it("gives the second track a command that adds its worktree beside the main checkout and runs every step there", async () => {
    const p = await plan(main);
    expect(p.lanes.map((l) => l.changeId)).toEqual([APPLE_PAY, GIFT_CARDS]);
    const [first, second] = p.lanes;

    expect(first.ownWorktree).toBe(false);
    expect(first.worktree).toBeUndefined();
    expect(workTargets(first)).toEqual([main]);

    const path = join(dirname(main), `${basename(main)}-worktrees`, "track-d0000000");
    expect(second.worktree).toEqual({ path, branch: "ndx/track-d0000000", setup: "new" });
    expect(second.command).toBe(
      `git -C "${main}" worktree add -b ndx/track-d0000000 "${path}" && n-dx work --task=d0000000-0000-4000-8000-000000000002 --auto "${path}"`,
    );
  });

  it("adds the worktree to this repository, from this checkout's HEAD, whichever shell the command is pasted into", async () => {
    const second = (await plan(main)).lanes[1];
    const other = join(base, "other");
    await mkdir(other);
    git(other, "init", "--quiet");
    git(other, "commit", "--quiet", "--allow-empty", "-m", "other repository");

    runSetup(second, other);
    const [there] = workTargets(second);
    expect(await realpath(git(there, "rev-parse", "--path-format=absolute", "--git-common-dir").trim()))
      .toBe(await realpath(join(main, ".git")));
    expect(git(there, "rev-parse", "HEAD").trim()).toBe(git(main, "rev-parse", "HEAD").trim());
  });

  it("starts both tracks at once without either tripping the dirty-tree gate", async () => {
    const [first, second] = (await plan(main)).lanes;
    runSetup(second);
    const [here] = workTargets(first);
    const [there] = workTargets(second);
    expect(there).not.toBe(main);

    // Both runs pass the gate together, then each edits its own checkout…
    expect(await Promise.all([gate(here), gate(there)])).toEqual(["proceed", "proceed"]);
    await writeFile(join(here, "apple-pay.ts"), "export {};\n");
    await writeFile(join(there, "gift-cards.ts"), "export {};\n");
    // …and neither sees the other's edits.
    expect(git(main, "status", "--porcelain")).toContain("apple-pay.ts");
    expect(git(main, "status", "--porcelain")).not.toContain("gift-cards.ts");
    expect(git(there, "status", "--porcelain")).not.toContain("apple-pay.ts");
    expect(git(there, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("ndx/track-d0000000");
  });

  it("the second track starting after the first has edited this checkout still meets a clean tree", async () => {
    const [first, second] = (await plan(main)).lanes;
    const [here] = workTargets(first);
    expect(await gate(here)).toBe("proceed");
    await writeFile(join(here, "apple-pay.ts"), "export {};\n");

    runSetup(second);
    const [there] = workTargets(second);
    expect(await gate(there)).toBe("proceed");
    // In this checkout the same gate stops: the first track's edits are here.
    expect(await gate(main)).toBe("stop");
  });

  it("reuses the worktree a past plan added, with no git step", async () => {
    runSetup((await plan(main)).lanes[1]);
    const again = (await plan(main)).lanes[1];
    expect(again.worktree).toMatchObject({ branch: "ndx/track-d0000000", setup: "reuse" });
    expect(again.command).not.toContain("worktree add");
    expect(workTargets(again)).toEqual([again.worktree!.path]);
    expect(workTargets(again)).not.toContain(main);
  });

  it("adds a track worktree that was removed by hand afresh, never reusing its missing directory", async () => {
    runSetup((await plan(main)).lanes[1]);
    const added = (await plan(main)).lanes[1].worktree!.path;
    await rm(added, { recursive: true, force: true, ...RM_RETRY });
    // Another worktree whose directory is away too (an unmounted volume, say).
    const away = join(base, "away");
    git(main, "worktree", "add", "--quiet", "-b", "away", away);
    await rm(away, { recursive: true, force: true, ...RM_RETRY });

    const again = (await plan(main)).lanes[1];
    expect(again.worktree).toMatchObject({ branch: "ndx/track-d0000000", setup: "add" });
    // The entry git lists for the missing directory, in git's spelling of it.
    expect(again.worktree!.stale?.map((p) => resolve(p))).toEqual([resolve(added)]);
    expect(again.command).not.toContain("worktree prune");
    runSetup(again);
    const [there] = workTargets(again);
    expect(await gate(there)).toBe("proceed");
    expect(git(there, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("ndx/track-d0000000");
    // Only the entry in the track's way was removed: the other is still listed, its admin dir kept.
    expect(git(main, "worktree", "list", "--porcelain")).toContain("branch refs/heads/away");
  });

  it("names no worktree for a change that is not committed at HEAD, until it is", async () => {
    const task = join(main, ".rex", "changes", "add-gift-cards", "issue-a-card.md");
    await writeFile(task, `---\nid: "d0000000-0000-4000-8000-000000000003"\ntype: "task"\ntitle: "Issue a card"\nslug: "issue-a-card"\n---\n`);

    const captured = (await plan(main)).lanes[1];
    expect(captured.changeId).toBe(GIFT_CARDS);
    expect(captured.ownWorktree).toBe(true);
    expect(captured.worktree).toBeUndefined();
    expect(captured.command).not.toContain("worktree add");
    expect(workTargets(captured)).toEqual([main, main]);

    git(main, "add", "-A");
    git(main, "commit", "--quiet", "-m", "capture");
    const committed = (await plan(main)).lanes[1];
    expect(committed.worktree).toMatchObject({ branch: "ndx/track-d0000000", setup: "new" });
    runSetup(committed);
    // The worktree it adds holds every task the plan names.
    for (const id of committed.tasks.map((t) => t.id)) {
      expect(git(workTargets(committed)[0], "grep", "-l", id, "--", ".rex")).not.toBe("");
    }
  });

  it("names no track worktree whose branch is behind this checkout's HEAD, reused or added", async () => {
    runSetup((await plan(main)).lanes[1]);
    const path = (await plan(main)).lanes[1].worktree!.path;
    await writeFile(join(main, "later.ts"), "export {};\n");
    git(main, "add", "-A");
    git(main, "commit", "--quiet", "-m", "later");

    const behind = (await plan(main)).lanes[1];
    expect(behind.worktree).toBeUndefined();
    expect(workTargets(behind)).toEqual([main]);

    // Removed properly, the branch alone is left: still behind, so not added either.
    git(main, "worktree", "remove", path);
    expect((await plan(main)).lanes[1].worktree).toBeUndefined();

    // Brought up to HEAD, it is used again.
    git(main, "branch", "-f", "ndx/track-d0000000", "HEAD");
    expect((await plan(main)).lanes[1].worktree).toMatchObject({ branch: "ndx/track-d0000000", setup: "add" });
  });
});
