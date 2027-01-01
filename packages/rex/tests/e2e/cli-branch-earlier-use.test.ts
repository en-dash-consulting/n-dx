/**
 * A branch name used again after its first branch merged: the rows that
 * already named it where the new branch left the default branch belong to the
 * earlier branch, so the new one has no work set, and `rex branch show` and
 * `rex next` say the same thing in each state. Against the built CLI, in
 * temporary repositories.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { FIXTURE_TASK, copyV2Fixture } from "../helpers/v2-fixture.js";
import { handleAssignToBranch } from "../../src/cli/mcp-tools/assign-to-branch.js";
import { handleGetNextTask } from "../../src/cli/mcp-tools/get-next-task.js";
import { resolveStore } from "../../src/store/index.js";
import { withHarnessEnv } from "../../../../tests/hermetic-harness.mjs";

const cliPath = join(fileURLToPath(import.meta.url), "..", "..", "..", "dist", "cli", "index.js");
/** A second, low-priority task in the fixture change: picked only through a work set. */
const LOW_TASK = "c0000000-0000-4000-8000-0000000000a1";
const EARLIER_LINE = "1 task on feat/x comes from an earlier branch of this name; it is not in this branch's set";
const FINISHED = "This branch's work set is finished: all its tasks are done; selection stays narrowed to it, and --any picks outside it";

let dir: string;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd: dir, encoding: "utf-8" }).trim();
const rex = (...args: string[]) => {
  const out = spawnSync("node", [cliPath, ...args, dir], withHarnessEnv({ encoding: "utf-8" as const, timeout: 20000 }));
  expect(out.status, out.stderr).toBe(0);
  return out.stdout;
};
const json = (...args: string[]) => JSON.parse(rex(...args, "--format=json"));

async function init(defaultBranch: string): Promise<void> {
  await copyV2Fixture(join(dir, ".rex"), "lf");
  await writeFile(
    join(dir, ".rex", "changes", "add-apple-pay", "polish-the-sheet.md"),
    `---\nid: "${LOW_TASK}"\ntype: "task"\ntitle: "Polish the sheet"\nslug: "polish-the-sheet"\npriority: "low"\n---\n`,
  );
  git("init", "-q", "-b", defaultBranch);
  git("add", "-A");
  git("commit", "-q", "-m", "init");
}

/** Finish LOW_TASK on feat/x, merge feat/x into `base`, delete it and cut feat/x again. */
function finishMergeAndReuse(base: string): void {
  git("checkout", "-q", "-b", "feat/x");
  rex("branch", "add", LOW_TASK);
  rex("update", LOW_TASK, "--status=completed");
  git("add", "-A");
  git("commit", "-q", "-m", "finish");
  git("checkout", "-q", base);
  git("merge", "-q", "--no-ff", "-m", "merge feat/x", "feat/x");
  git("branch", "-q", "-D", "feat/x");
  git("checkout", "-q", "-b", "feat/x");
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "rex-e2e-branch-earlier-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("a work set and an earlier branch of the same name", () => {
  it("a branch cut again under a merged branch's name has no work set, and every reader says so", async () => {
    await init("main");
    finishMergeAndReuse("main");

    const show = rex("branch", "show");
    expect(show).toContain("Branch feat/x has no work set");
    expect(show).toContain(EARLIER_LINE);
    const shown = json("branch", "show");
    expect(shown).toMatchObject({ hasWorkSet: false, finished: false, changes: [], earlierUse: { branch: "feat/x", ids: [LOW_TASK] } });

    const next = json("next");
    expect(next.item.id).toBe(FIXTURE_TASK);
    expect(next.workSetBranch).toBeUndefined();
    expect(next.earlierUse).toMatchObject({ ids: [LOW_TASK], message: EARLIER_LINE });
    const text = rex("next");
    expect(text).toContain(EARLIER_LINE);
    expect(text).not.toContain("work set is finished");
    expect(text).not.toContain("Nothing left");
  });

  it("a set finished on this branch still narrows selection and says it is finished", async () => {
    await init("main");
    git("checkout", "-q", "-b", "feat/y");
    rex("branch", "add", LOW_TASK);
    rex("update", LOW_TASK, "--status=completed");

    expect(rex("branch", "show")).toContain(FINISHED);
    expect(json("branch", "show")).toMatchObject({ hasWorkSet: true, finished: true, changes: [] });
    const next = json("next");
    expect(next).toMatchObject({ item: null, workSetBranch: "feat/y", message: FINISHED });
    expect(next.earlierUse).toBeUndefined();
    expect(rex("next")).toContain(FINISHED);
    expect(json("next", "--any").item.id).toBe(FIXTURE_TASK);
  });

  it("a branch rebased onto a default branch that moved keeps its own set", async () => {
    await init("main");
    git("checkout", "-q", "-b", "feat/z");
    rex("branch", "add", LOW_TASK);
    git("add", "-A");
    git("commit", "-q", "-m", "assign");
    git("checkout", "-q", "main");
    await writeFile(join(dir, "README.md"), "moved\n");
    git("add", "-A");
    git("commit", "-q", "-m", "main moves");
    git("checkout", "-q", "feat/z");
    git("rebase", "-q", "main");

    const next = json("next");
    expect(next.item.id).toBe(LOW_TASK);
    expect(next.workSetBranch).toBe("feat/z");
    expect(next.earlierUse).toBeUndefined();
    expect(json("branch", "show")).toMatchObject({ hasWorkSet: true, finished: false });
    expect(rex("branch", "show")).toContain("Polish the sheet");
  });

  /** Assign LOW_TASK on feat/x and leave it open, merge feat/x into main, delete it and cut feat/x again. */
  function leaveOpenMergeAndReuse(): void {
    git("checkout", "-q", "-b", "feat/x");
    rex("branch", "add", LOW_TASK);
    git("add", "-A");
    git("commit", "-q", "-m", "assign");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "merge feat/x", "feat/x");
    git("branch", "-q", "-D", "feat/x");
    git("checkout", "-q", "-b", "feat/x");
  }

  /** The reused branch holds LOW_TASK as its own: shown in its set, picked by `rex next`, no earlier-use line. */
  function expectAdopted(): void {
    const shown = json("branch", "show");
    expect(shown).toMatchObject({ hasWorkSet: true, finished: false });
    expect(shown.earlierUse).toBeUndefined();
    expect(shown.changes.flatMap((c: { units: Array<{ id: string }> }) => c.units.map((u) => u.id))).toEqual([LOW_TASK]);
    const next = json("next");
    expect(next.item.id).toBe(LOW_TASK);
    expect(next.workSetBranch).toBe("feat/x");
  }

  it("rex branch add adopts an open task an earlier branch of the name left, instead of saying it is already on", async () => {
    await init("main");
    leaveOpenMergeAndReuse();
    expect(json("branch", "show")).toMatchObject({ hasWorkSet: false, earlierUse: { ids: [LOW_TASK] } });

    const added = rex("branch", "add", LOW_TASK);
    expect(added).toContain("Added to feat/x");
    expect(added).not.toContain("Already on");
    expectAdopted();
    expect(rex("branch", "add", LOW_TASK)).toContain("Already on feat/x");

    // Merged and reused once more, the adopted row is the earlier branch's again.
    git("add", "-A");
    git("commit", "-q", "-m", "adopt");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "merge feat/x again", "feat/x");
    git("branch", "-q", "-D", "feat/x");
    git("checkout", "-q", "-b", "feat/x");
    expect(json("branch", "show")).toMatchObject({ hasWorkSet: false, earlierUse: { ids: [LOW_TASK] } });
    expect(rex("branch", "add", LOW_TASK)).toContain("Added to feat/x");
    expectAdopted();
  });

  it("removing the earlier task and adding it again also puts it in this branch's set", async () => {
    await init("main");
    leaveOpenMergeAndReuse();
    rex("branch", "remove", LOW_TASK);
    expect(rex("branch", "add", LOW_TASK)).toContain("Added to feat/x");
    expectAdopted();
  });

  it("MCP assign_to_branch adopts it the same way", async () => {
    await init("main");
    leaveOpenMergeAndReuse();

    const res = await handleAssignToBranch(dir, join(dir, ".rex"), { ids: [LOW_TASK] });
    expect(res.isError).toBeFalsy();
    const body = JSON.parse(res.content[0].text);
    expect(body.assigned.map((u: { id: string }) => u.id)).toEqual([LOW_TASK]);
    expect(body.unchanged).toEqual([]);
    expectAdopted();
  });

  /**
   * Hal's trigger: feat/x holds FIXTURE_TASK done and LOW_TASK pending, main
   * takes in both rows by a squash-merge with LOW_TASK open, and feat/x merges
   * main. Its merge-base is now main's tip, where every row names feat/x.
   */
  function squashIntoMainAndMergeBack(): void {
    git("checkout", "-q", "-b", "feat/x");
    rex("branch", "add", FIXTURE_TASK, LOW_TASK);
    rex("update", FIXTURE_TASK, "--status=completed");
    git("add", "-A");
    git("commit", "-q", "-m", "work");
    git("checkout", "-q", "main");
    git("merge", "-q", "--squash", "feat/x");
    git("commit", "-q", "-m", "squash feat/x");
    git("checkout", "-q", "feat/x");
    git("merge", "-q", "--no-edit", "main");
  }

  /** Every reader narrows to feat/x's set, with LOW_TASK in it. */
  async function expectNarrowedToLowTask(): Promise<void> {
    const shown = json("branch", "show");
    expect(shown).toMatchObject({ hasWorkSet: true, finished: false });
    expect(shown.earlierUse).toBeUndefined();
    expect(shown.changes.flatMap((c: { units: Array<{ id: string }> }) => c.units.map((u) => u.id))).toEqual([LOW_TASK]);
    const next = json("next");
    expect(next.item.id).toBe(LOW_TASK);
    expect(next.workSetBranch).toBe("feat/x");
    expect(next.earlierUse).toBeUndefined();
    const mcp = await handleGetNextTask(await resolveStore(join(dir, ".rex")), {}, undefined, dir);
    const body = JSON.parse(mcp.content[0].text);
    expect(body).toMatchObject({ item: { id: LOW_TASK }, workSetBranch: "feat/x" });
    expect(body.earlierUse).toBeUndefined();
  }

  it("the first assignment records the branch's fork point in its git config section", async () => {
    await init("main");
    git("checkout", "-q", "-b", "feat/x");
    rex("branch", "add", LOW_TASK);
    expect(git("config", "--get", "branch.feat/x.ndxWorkSetBase")).toBe(git("merge-base", "HEAD", "main"));
  });

  it("a live branch keeps its set after the default branch takes in its rows and it merges them back", async () => {
    await init("main");
    squashIntoMainAndMergeBack();
    await expectNarrowedToLowTask();
  });

  it("without the git config marker, a set lost to a moved merge-base is reported with rex branch add, which takes it back", async () => {
    await init("main");
    squashIntoMainAndMergeBack();
    // A fresh clone or another machine: the marker is checkout-local.
    git("config", "--unset", "branch.feat/x.ndxWorkSetBase");

    const readd = `rex branch add ${LOW_TASK}`;
    const next = json("next");
    expect(next.workSetBranch).toBeUndefined();
    expect(next.earlierUse).toMatchObject({ readopt: [LOW_TASK] });
    expect([...next.earlierUse.ids].sort()).toEqual([FIXTURE_TASK, LOW_TASK].sort());
    expect(next.earlierUse.message).toContain(readd);
    expect(rex("next")).toContain(readd);
    const shown = json("branch", "show");
    expect(shown).toMatchObject({ hasWorkSet: false, earlierUse: { readopt: [LOW_TASK] } });
    expect(rex("branch", "show")).toContain(readd);
    const mcp = await handleGetNextTask(await resolveStore(join(dir, ".rex")), {}, undefined, dir);
    expect(JSON.parse(mcp.content[0].text).earlierUse).toMatchObject({ readopt: [LOW_TASK] });

    expect(rex("branch", "add", LOW_TASK)).toContain("Added to feat/x");
    // Re-adopted, LOW_TASK is in the set; the done task it did not take back stays earlier use, without the warning.
    const after = json("next");
    expect(after).toMatchObject({ item: { id: LOW_TASK }, workSetBranch: "feat/x", earlierUse: { ids: [FIXTURE_TASK] } });
    expect(after.earlierUse.readopt).toBeUndefined();
    expect(json("branch", "show")).toMatchObject({ hasWorkSet: true, finished: false });
    expect(git("config", "--get", "branch.feat/x.ndxWorkSetBase")).toBe(git("merge-base", "HEAD", "main"));
  });

  /** A third open task, for new work on feat/x that does not take LOW_TASK back. */
  const NEW_TASK = "c0000000-0000-4000-8000-0000000000a2";
  async function addNewTask(): Promise<void> {
    await writeFile(
      join(dir, ".rex", "changes", "add-apple-pay", "wire-the-receipt.md"),
      `---\nid: "${NEW_TASK}"\ntype: "task"\ntitle: "Wire the receipt"\nslug: "wire-the-receipt"\npriority: "high"\n---\n`,
    );
    git("add", "-A");
    git("commit", "-q", "-m", "new task");
  }

  /** Every reader still names LOW_TASK with `rex branch add`, while narrowing to NEW_TASK. */
  async function expectReaddWarning(): Promise<void> {
    const readd = `rex branch add ${LOW_TASK}`;
    const next = json("next");
    expect(next).toMatchObject({ item: { id: NEW_TASK }, workSetBranch: "feat/x", earlierUse: { readopt: [LOW_TASK] } });
    expect(next.earlierUse.message).toContain(readd);
    expect(next.earlierUse.message).toContain("if they are this branch's");
    expect(rex("next")).toContain(readd);
    expect(json("branch", "show")).toMatchObject({ hasWorkSet: true, earlierUse: { readopt: [LOW_TASK] } });
    expect(rex("branch", "show")).toContain(readd);
    const mcp = await handleGetNextTask(await resolveStore(join(dir, ".rex")), {}, undefined, dir);
    expect(JSON.parse(mcp.content[0].text)).toMatchObject({ item: { id: NEW_TASK }, earlierUse: { readopt: [LOW_TASK] } });
  }

  /** No reader warns any more. */
  async function expectNoWarning(): Promise<void> {
    expect(json("next").earlierUse?.readopt).toBeUndefined();
    expect(json("branch", "show").earlierUse?.readopt).toBeUndefined();
    const mcp = await handleGetNextTask(await resolveStore(join(dir, ".rex")), {}, undefined, dir);
    expect(JSON.parse(mcp.content[0].text).earlierUse?.readopt).toBeUndefined();
    expect(spawnSync("git", ["config", "--get", "branch.feat/x.ndxWorkSetReadopt"], { cwd: dir }).status).not.toBe(0);
  }

  it("without the marker, assigning other work names the open task it does not take back, and readers keep naming it until it is re-added", async () => {
    await init("main");
    await addNewTask();
    squashIntoMainAndMergeBack();
    git("config", "--unset", "branch.feat/x.ndxWorkSetBase");

    const added = spawnSync("node", [cliPath, "branch", "add", NEW_TASK, dir], withHarnessEnv({ encoding: "utf-8" as const, timeout: 20000 }));
    expect(added.status, added.stderr).toBe(0);
    expect(added.stdout).toContain("Added to feat/x");
    expect(added.stdout + added.stderr).toContain(`rex branch add ${LOW_TASK}`);
    expect(git("config", "--get", "branch.feat/x.ndxWorkSetBase")).toBe(git("merge-base", "HEAD", "main"));
    await expectReaddWarning();

    expect(rex("branch", "add", LOW_TASK)).toContain("Added to feat/x");
    await expectNoWarning();
  });

  it("without the marker, MCP assign_to_branch names the open task it does not take back, and the warning ends when it is finished", async () => {
    await init("main");
    await addNewTask();
    squashIntoMainAndMergeBack();
    git("config", "--unset", "branch.feat/x.ndxWorkSetBase");

    const res = await handleAssignToBranch(dir, join(dir, ".rex"), { ids: [NEW_TASK] });
    expect(res.isError).toBeFalsy();
    const body = JSON.parse(res.content[0].text);
    expect(body.assigned.map((u: { id: string }) => u.id)).toEqual([NEW_TASK]);
    expect(body.earlierUse).toMatchObject({ branch: "feat/x", readopt: [LOW_TASK] });
    expect(body.earlierUse.message).toContain(`rex branch add ${LOW_TASK}`);
    await expectReaddWarning();

    rex("update", LOW_TASK, "--status=completed");
    expect(json("next").earlierUse?.readopt).toBeUndefined();
    // The next assignment drops the finished task from the marker.
    rex("branch", "add", NEW_TASK);
    await expectNoWarning();
  });

  it("without the marker, a task blocked while other work is assigned is kept in the marker, and the warning returns when it reopens", async () => {
    await init("main");
    await addNewTask();
    squashIntoMainAndMergeBack();
    git("config", "--unset", "branch.feat/x.ndxWorkSetBase");

    rex("update", LOW_TASK, "--status=blocked");
    const added = spawnSync("node", [cliPath, "branch", "add", NEW_TASK, dir], withHarnessEnv({ encoding: "utf-8" as const, timeout: 20000 }));
    expect(added.status, added.stderr).toBe(0);
    // Blocked, it cannot be added now: no suggestion names it.
    expect(added.stdout + added.stderr).not.toContain(`rex branch add ${LOW_TASK}`);
    expect(git("config", "--get", "branch.feat/x.ndxWorkSetReadopt")).toBe(LOW_TASK);
    const blocked = json("next");
    expect(blocked).toMatchObject({ item: { id: NEW_TASK }, workSetBranch: "feat/x" });
    expect(blocked.earlierUse?.readopt).toBeUndefined();
    expect(rex("branch", "show")).not.toContain(`rex branch add ${LOW_TASK}`);

    rex("update", LOW_TASK, "--status=pending");
    await expectReaddWarning();
  });

  it("an earlier branch whose rows are all done gets the plain earlier-use line, not the warning", async () => {
    await init("main");
    finishMergeAndReuse("main");
    const next = json("next");
    expect(next.earlierUse).toMatchObject({ message: EARLIER_LINE });
    expect(next.earlierUse.readopt).toBeUndefined();
  });

  it("without a default branch to read the fork point from, every row counts, as before", async () => {
    await init("trunk");
    finishMergeAndReuse("trunk");

    expect(json("branch", "show")).toMatchObject({ hasWorkSet: true, finished: true });
    expect(json("next")).toMatchObject({ item: null, workSetBranch: "feat/x", message: FINISHED });
  });
});
