/**
 * `ndx work` on a branch with a work set (tasks assigned to it with
 * `rex branch add`): autoselection, the menu, the queue-priority peek, `--loop`
 * and `--plan-queue` pick only from the set; `--any` (no `workSetDir`) picks
 * outside it; an explicit `--task` bypasses it; a spent set says so. The
 * default branch and a branch with no assignment select as before.
 *
 * Every test works on a temp copy of rex's v2 fixture in a fresh git repository.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { appendFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveStore, isChangeLayerStore } from "@n-dx/rex";
import type { PRDStore } from "@n-dx/rex";
import { getActionableTasks, selectTaskEntry } from "../../src/agent/planning/brief.js";
import {
  branchWork,
  branchWorkSet,
  loadV2Tree,
  WORK_SET_FINISHED,
  WorkSetExhaustedError,
} from "../../src/agent/planning/work-selection.js";
import { cmdRun, peekNextTaskPriority, refuseEpicFlagsOnV2 } from "../../src/cli/commands/run.js";
import { cmdPlanQueue } from "../../src/cli/commands/plan-queue.js";
import type { QueuePlan } from "../../src/queue/plan-queue.js";
import { DEFAULT_HENCH_CONFIG } from "../../src/schema/v1.js";
import { TaskClaims } from "../../src/process/task-claims.js";
import { RM_RETRY } from "../helpers/index.js";

const FIXTURE = join(import.meta.dirname, "../../../rex/tests/fixtures/v2-tree");
/** CH-1's task "Wire the button": what selection picks with no work set. */
const WIRE_ID = "c0000000-0000-4000-8000-000000000002";
/** A low-priority task this suite adds to CH-1: picked only through the work set. */
const DOCS_ID = "c0000000-0000-4000-8000-0000000000d0";
const BRANCH = "feat/docs";

let root: string;
let rexDir: string;

function git(...args: string[]): string {
  return execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...args], {
    cwd: root,
    encoding: "utf-8",
  }).trim();
}

async function store(): Promise<PRDStore> {
  const s = await resolveStore(rexDir);
  expect(isChangeLayerStore(s)).toBe(true);
  return s;
}

/** The unit autoselection picks; `workSetDir` absent is `--any`. */
async function pick(options: { workSetDir?: string; taskId?: string } = {}): Promise<string> {
  const s = await store();
  const tree = (await loadV2Tree(s))!;
  return (await selectTaskEntry((await s.loadDocument()).items, { tree, ...options })).item.id;
}

async function plan(flags: Record<string, string> = {}): Promise<QueuePlan & { workSetBranch?: string }> {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    await cmdPlanQueue(root, { format: "json", ...flags });
    return JSON.parse(String(log.mock.calls.at(-1)?.[0]));
  } finally {
    log.mockRestore();
  }
}

/**
 * Check {@link BRANCH} out and assign DOCS_ID to it there. The assignment is
 * committed on the branch: one already on main where the branch left it
 * would belong to an earlier branch of that name.
 */
async function assignDocsAndCheckout(): Promise<void> {
  git("checkout", "-q", "-b", BRANCH);
  await appendFile(
    join(rexDir, "changes", "add-apple-pay", "state.yaml"),
    `  "${DOCS_ID}":\n    delivery: {"branch":"${BRANCH}"}\n`,
  );
  git("add", "-A");
  git("commit", "-q", "-m", "assign docs");
}

/** Make DOCS_ID wait on WIRE_ID, which is not in the work set. */
async function blockDocsOnWire(): Promise<void> {
  await writeFile(
    join(rexDir, "changes", "add-apple-pay", "write-the-docs.md"),
    `---\nid: "${DOCS_ID}"\ntype: "task"\ntitle: "Write the docs"\nslug: "write-the-docs"\npriority: "low"\nblockedBy:\n  - "${WIRE_ID}"\n---\n`,
  );
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "hench-v2-work-set-"));
  rexDir = join(root, ".rex");
  await cp(FIXTURE, rexDir, { recursive: true });
  await writeFile(join(rexDir, "config.json"), JSON.stringify({ schema: "rex/v1", project: "shop", adapter: "file" }));
  await writeFile(
    join(rexDir, "changes", "add-apple-pay", "write-the-docs.md"),
    `---\nid: "${DOCS_ID}"\ntype: "task"\ntitle: "Write the docs"\nslug: "write-the-docs"\npriority: "low"\n---\n`,
  );
  await mkdir(join(root, ".hench"));
  await writeFile(join(root, ".hench", "config.json"), JSON.stringify(DEFAULT_HENCH_CONFIG()));
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true, ...RM_RETRY });
});

describe("selection without a work set is unchanged", () => {
  it("on the default branch", async () => {
    expect(await pick({ workSetDir: root })).toBe(WIRE_ID);
    expect(branchWorkSet((await loadV2Tree(await store()))!, root)).toBeNull();
    expect((await plan()).workSetBranch).toBeUndefined();
  });

  it("on a branch with no assignment", async () => {
    git("checkout", "-q", "-b", "feat/nothing");
    expect(await pick({ workSetDir: root })).toBe(WIRE_ID);
    expect((await getActionableTasks(await store(), 20, undefined, undefined, root)).map((t) => t.id))
      .toEqual([WIRE_ID, DOCS_ID]);
  });

  it("on the default branch even when another branch has a set", async () => {
    await assignDocsAndCheckout();
    git("checkout", "-q", "main");
    expect(await pick({ workSetDir: root })).toBe(WIRE_ID);
  });

  it("on a branch cut again under a merged branch's name, which names the earlier branch's tasks", async () => {
    await assignDocsAndCheckout();
    await (await store()).updateItem(DOCS_ID, { status: "completed" });
    git("add", "-A");
    git("commit", "-q", "-m", "docs done");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "merge", BRANCH);
    git("branch", "-q", "-D", BRANCH);
    git("checkout", "-q", "-b", BRANCH);

    expect(await pick({ workSetDir: root })).toBe(WIRE_ID);
    const tree = (await loadV2Tree(await store()))!;
    const read = branchWork(tree, root);
    expect(read.workSet).toBeNull();
    expect(read.earlierUse).toMatchObject({ branch: BRANCH, ids: [DOCS_ID] });
    expect((await plan()).workSetBranch).toBeUndefined();
  });
});

describe("on a branch with a work set", () => {
  beforeEach(assignDocsAndCheckout);

  it("autoselection picks only from the set; --any picks outside it", async () => {
    expect(await pick({ workSetDir: root })).toBe(DOCS_ID);
    expect(await pick()).toBe(WIRE_ID);
  });

  it("the menu and the queue-priority peek read the same set", async () => {
    const s = await store();
    expect((await getActionableTasks(s, 20, undefined, undefined, root)).map((t) => t.id)).toEqual([DOCS_ID]);
    expect(await peekNextTaskPriority(s, undefined, undefined, undefined, undefined, undefined, undefined, root))
      .toBe("low");
    expect(await peekNextTaskPriority(s)).toBe("high");
  });

  it("an explicit --task outside the set runs", async () => {
    expect(await pick({ workSetDir: root, taskId: WIRE_ID })).toBe(WIRE_ID);
  });

  it("--loop works through the set, then stops on the work-set sentinel", async () => {
    const s = await store();
    expect(await pick({ workSetDir: root })).toBe(DOCS_ID);
    await s.updateItem(DOCS_ID, { status: "completed" });
    const spent = pick({ workSetDir: root });
    await expect(spent).rejects.toBeInstanceOf(WorkSetExhaustedError);
    // Every unit done: the set is finished, as rex next and `rex branch show` say.
    await expect(spent).rejects.toThrow(WORK_SET_FINISHED);
    expect(WORK_SET_FINISHED).toBe(
      "This branch's work set is finished: all its tasks are done; selection stays narrowed to it, and --any picks outside it",
    );
    // --any still finds the rest of the PRD.
    expect(await pick()).toBe(WIRE_ID);
  });

  it("a set whose task waits on one outside it is blocked, naming the blocker, not finished", async () => {
    await blockDocsOnWire();
    const blocked = pick({ workSetDir: root });
    await expect(blocked).rejects.toMatchObject({ name: "WorkSetExhaustedError", blocked: true });
    await expect(blocked).rejects.toThrow(
      "Nothing in this branch's work set can be picked: its 1 open task is blocked; --any picks outside it\n" +
        `  ${DOCS_ID} "Write the docs" [pending]: blocked by "Wire the button" (${WIRE_ID}) (pending, outside this branch's work set)`,
    );
    expect(await pick()).toBe(WIRE_ID);
  });

  it("a set whose task's own status becomes blocked keeps it, and is blocked naming its status, not finished", async () => {
    const s = await store();
    expect(branchWorkSet((await loadV2Tree(s))!, root)?.ids).toEqual([DOCS_ID]);
    await s.updateItem(DOCS_ID, { status: "blocked" });
    const workSet = branchWorkSet((await loadV2Tree(s))!, root);
    expect(workSet).toMatchObject({ branch: BRANCH, ids: [DOCS_ID], blocked: [{ id: DOCS_ID, status: "blocked", reasons: ["it is blocked"] }] });
    const blocked = pick({ workSetDir: root });
    await expect(blocked).rejects.toMatchObject({ name: "WorkSetExhaustedError", blocked: true });
    await expect(blocked).rejects.toThrow(`  ${DOCS_ID} "Write the docs" [blocked]: it is blocked`);
  });

  it("--plan-queue on a set whose only task is blocked names it and fails", async () => {
    await (await store()).updateItem(DOCS_ID, { status: "blocked" });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await cmdPlanQueue(root, {});
      const out = log.mock.calls.map((c) => String(c[0])).join("\n");
      expect(out).toContain(`"Write the docs" [blocked]: it is blocked`);
      expect(out).not.toContain(WORK_SET_FINISHED);
      expect(process.exitCode).toBe(1);
    } finally {
      log.mockRestore();
      process.exitCode = undefined;
    }
  });

  it("--plan-queue --format=json on a blocked set lists each unit with its reasons and fails", async () => {
    await (await store()).updateItem(DOCS_ID, { status: "blocked" });
    try {
      const out = await plan();
      expect(out).toMatchObject({
        workSetBranch: BRANCH,
        blocked: [{ id: DOCS_ID, title: "Write the docs", status: "blocked", reasons: ["it is blocked"] }],
      });
      expect(out.lanes).toEqual([]);
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = undefined;
    }
  });

  it("--plan-queue --format=json on a finished set says so and exits 0", async () => {
    await (await store()).updateItem(DOCS_ID, { status: "completed" });
    try {
      const out = (await plan()) as QueuePlan & { message?: string; blocked?: unknown };
      expect(out.message).toBe(WORK_SET_FINISHED);
      expect(out.blocked).toBeUndefined();
      expect(process.exitCode).toBeUndefined();
    } finally {
      process.exitCode = undefined;
    }
  });

  it("a set whose task another worktree holds is blocked, naming the holder", async () => {
    const claims = TaskClaims.forProject(root);
    await claims.store.claim(DOCS_ID, { worktreeRoot: "/elsewhere", pid: process.pid });
    const s = await store();
    const tree = (await loadV2Tree(s))!;
    const blocked = selectTaskEntry((await s.loadDocument()).items, { tree, workSetDir: root, claims });
    await expect(blocked).rejects.toMatchObject({ blocked: true });
    await expect(blocked).rejects.toThrow(`"Write the docs" [pending]: claimed by another worktree: /elsewhere`);
  });

  it("an empty set empties the menu", async () => {
    const s = await store();
    await s.updateItem(DOCS_ID, { status: "completed" });
    expect(await getActionableTasks(s, 20, undefined, undefined, root)).toEqual([]);
  });

  it("--plan-queue plans only the set, and --any plans outside it", async () => {
    const inSet = await plan();
    expect(inSet.workSetBranch).toBe(BRANCH);
    expect(inSet.lanes.flatMap((l) => l.tasks.map((t) => t.id))).toEqual([DOCS_ID]);
    const any = await plan({ any: "true" });
    expect(any.workSetBranch).toBeUndefined();
    expect(any.lanes.flatMap((l) => l.tasks.map((t) => t.id)).sort()).toEqual([WIRE_ID, DOCS_ID].sort());
  });

  it("--plan-queue says when the set is spent", async () => {
    await (await store()).updateItem(DOCS_ID, { status: "completed" });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await cmdPlanQueue(root, {});
      expect(log.mock.calls.map((c) => String(c[0]))).toContain(WORK_SET_FINISHED);
    } finally {
      log.mockRestore();
    }
  });

  describe("through `hench run` itself (dry run)", () => {
    /** A configured vendor whose CLI is found, so a dry run reaches selection; node stands in for the binary. */
    beforeEach(async () => {
      await writeFile(join(root, ".n-dx.json"), JSON.stringify({ llm: { vendor: "claude" } }));
      await writeFile(join(root, ".n-dx.local.json"), JSON.stringify({ llm: { claude: { cli_path: process.execPath } } }));
      await writeFile(join(root, ".gitignore"), ".n-dx.local.json\n");
      git("add", "-A");
      git("commit", "-q", "-m", "vendor");
      vi.spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    async function dryRun(flags: Record<string, string>): Promise<string> {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        await cmdRun(root, { ...flags, "dry-run": "true" });
        return log.mock.calls.map((c) => c.map(String).join(" ")).join("\n");
      } finally {
        log.mockRestore();
      }
    }

    it("--auto runs the set's task; with --any, the PRD's next task", async () => {
      // The brief names its unit under "## Current task"; siblings appear elsewhere in it.
      expect(await dryRun({ auto: "true" })).toContain(`ID: ${DOCS_ID}`);
      expect(await dryRun({ auto: "true" })).not.toContain(`ID: ${WIRE_ID}`);
      expect(await dryRun({ auto: "true", any: "true" })).toContain(`ID: ${WIRE_ID}`);
    });

    it("an explicit --task outside the set runs", async () => {
      expect(await dryRun({ auto: "true", task: WIRE_ID })).toContain(`ID: ${WIRE_ID}`);
    });

    it("--loop on a spent set ends cleanly, saying so", async () => {
      await (await store()).updateItem(DOCS_ID, { status: "completed" });
      git("add", "-A");
      git("commit", "-q", "-m", "docs done");
      const out = await dryRun({ loop: "true" });
      expect(out).toContain(`${WORK_SET_FINISHED} — loop finished after 0 task(s).`);
      expect(out).not.toContain("All tasks complete");
    });

    it("--loop on a blocked set names why and stops without success", async () => {
      await blockDocsOnWire();
      git("add", "-A");
      git("commit", "-q", "-m", "docs wait on wire");
      try {
        const out = await dryRun({ loop: "true" });
        expect(out).toContain("Nothing in this branch's work set can be picked: its 1 open task is blocked; --any picks outside it");
        expect(out).toContain(`"Write the docs" [pending]: blocked by "Wire the button" (${WIRE_ID})`);
        expect(out).toContain("Loop stopped after 0 task(s).");
        expect(out).not.toContain("loop finished");
        expect(process.exitCode).toBe(1);
      } finally {
        process.exitCode = undefined;
      }
    });

    it("--loop and --auto on a set whose task became blocked name it and stop without success", async () => {
      await (await store()).updateItem(DOCS_ID, { status: "blocked" });
      git("add", "-A");
      git("commit", "-q", "-m", "docs blocked");
      try {
        const out = await dryRun({ loop: "true" });
        expect(out).toContain("Nothing in this branch's work set can be picked: its 1 open task is blocked; --any picks outside it");
        expect(out).toContain(`"Write the docs" [blocked]: it is blocked`);
        expect(out).toContain("Loop stopped after 0 task(s).");
        expect(out).not.toContain("loop finished");
        expect(out).not.toContain(WORK_SET_FINISHED);
        expect(process.exitCode).toBe(1);
      } finally {
        process.exitCode = undefined;
      }
      await expect(dryRun({ auto: "true" })).rejects.toThrow(`"Write the docs" [blocked]: it is blocked`);
    });

    it("--auto on a spent set fails with the work-set message", async () => {
      await (await store()).updateItem(DOCS_ID, { status: "completed" });
      git("add", "-A");
      git("commit", "-q", "-m", "docs done");
      await expect(dryRun({ auto: "true" })).rejects.toThrow(WORK_SET_FINISHED);
    });
  });

  /**
   * Hal's trigger: main takes in the branch's rows by a squash-merge with
   * DOCS_ID open, and the branch merges main, so its merge-base is main's tip.
   * `marker` records the fork point as `rex branch add` does on first assign.
   */
  function squashIntoMainAndMergeBack(marker: boolean): void {
    if (marker) git("config", `branch.${BRANCH}.ndxWorkSetBase`, git("merge-base", "HEAD", "main"));
    git("checkout", "-q", "main");
    git("merge", "-q", "--squash", BRANCH);
    git("commit", "-q", "-m", "squash");
    git("checkout", "-q", BRANCH);
    git("merge", "-q", "--no-edit", "main");
  }

  describe("after the default branch takes in the set's rows", () => {
    beforeEach(async () => {
      await writeFile(join(root, ".n-dx.json"), JSON.stringify({ llm: { vendor: "claude" } }));
      await writeFile(join(root, ".n-dx.local.json"), JSON.stringify({ llm: { claude: { cli_path: process.execPath } } }));
      await writeFile(join(root, ".gitignore"), ".n-dx.local.json\n");
      git("add", "-A");
      git("commit", "-q", "-m", "vendor");
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    /** A dry `hench run`: stdout and stderr lines. */
    async function dryRun(flags: Record<string, string>): Promise<{ out: string; err: string }> {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const lines = (spy: typeof log) => spy.mock.calls.map((c) => c.map(String).join(" ")).join("\n");
      try {
        await cmdRun(root, { ...flags, "dry-run": "true" });
        return { out: lines(log), err: lines(error) };
      } finally {
        log.mockRestore();
        error.mockRestore();
      }
    }

    it("with the git config marker, selection still narrows to the set", async () => {
      squashIntoMainAndMergeBack(true);
      const seen: string[] = [];
      const s = await store();
      const entry = await selectTaskEntry((await s.loadDocument()).items, {
        tree: (await loadV2Tree(s))!,
        workSetDir: root,
        onEarlierUse: (use) => seen.push(use.message),
      });
      expect(entry.item.id).toBe(DOCS_ID);
      expect(seen).toEqual([]);
      expect((await dryRun({ auto: "true" })).out).toContain(`ID: ${DOCS_ID}`);
      expect((await dryRun({ loop: "true", iterations: "1" })).out).toContain(`ID: ${DOCS_ID}`);
    });

    it("without it, single, --auto and --loop runs warn naming rex branch add", async () => {
      squashIntoMainAndMergeBack(false);
      const readd = `rex branch add ${DOCS_ID}`;
      const seen: Array<{ message: string; readopt?: readonly string[] }> = [];
      const s = await store();
      const entry = await selectTaskEntry((await s.loadDocument()).items, {
        tree: (await loadV2Tree(s))!,
        workSetDir: root,
        onEarlierUse: (use) => seen.push(use),
      });
      expect(entry.item.id).toBe(WIRE_ID);
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ readopt: [DOCS_ID] });
      expect(seen[0].message).toContain(readd);
      for (const flags of [{}, { auto: "true" }, { loop: "true", iterations: "1" }]) {
        expect((await dryRun(flags)).err).toContain(readd);
      }
    });

    it("after an assignment records the marker at the moved merge-base, runs keep warning about the task it listed", async () => {
      squashIntoMainAndMergeBack(false);
      // What `rex branch add` records on a markerless branch when DOCS_ID stays out of the set.
      git("config", `branch.${BRANCH}.ndxWorkSetBase`, git("merge-base", "HEAD", "main"));
      git("config", `branch.${BRANCH}.ndxWorkSetReadopt`, DOCS_ID);
      const readd = `rex branch add ${DOCS_ID}`;
      for (const flags of [{}, { auto: "true" }, { loop: "true", iterations: "1" }]) {
        expect((await dryRun(flags)).err).toContain(readd);
      }
      await (await store()).updateItem(DOCS_ID, { status: "completed" });
      expect((await dryRun({})).err).not.toContain(readd);
    });
  });

  it("--epic-by-epic is still refused: a v2 tree has no epics to walk", async () => {
    const refusal = await refuseEpicFlagsOnV2(rexDir, { "epic-by-epic": "true" });
    expect(refusal?.message).toMatch(/no epic level/);
  });
});
