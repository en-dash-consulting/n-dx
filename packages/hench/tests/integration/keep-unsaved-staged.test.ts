// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * What somebody staged while a `--keep-unsaved` build ran and then edited
 * further: only the index holds that version, so the end of the build does not
 * take it out. Everything else goes back to what the last commit holds.
 */

let p: KeepUnsavedProject;

beforeEach(async () => {
  p = await setupKeepUnsavedProject();
  p.put("page.txt", "the page\n");
  p.git("add", "page.txt");
  p.git("commit", "-qm", "page");
  p.leaveUnsavedFiles();
});
afterEach(async () => { await p.dispose(); });

const LEFT = "so n-dx left them staged";
/** Everything staged besides the person's own file, with what is staged of it. */
const staged = (): Record<string, string> => Object.fromEntries(
  p.git("diff", "--cached", "--name-only").split("\n").filter((path) => path && path !== "keep.txt")
    .map((path) => [path, p.git("ls-files", "-s", "--", path) ? p.git("show", `:${path}`) : "deleted"]),
);
/** A build that fails, because it writes over a file of the person's, with `meanwhile` going on beside it. */
const failing = (meanwhile: () => void) => p.agent(() => { meanwhile(); p.put("other.txt", "the build's version\n"); });
const stageThenEdit = (path: string): void => {
  p.put(path, "as it was staged\n");
  p.git("add", path);
  p.put(path, "edited further\n");
};

describe("a version staged during a build that is nowhere else", () => {
  it("stays staged when the build ends without its commit, and is named once", async () => {
    p.cli.script(failing(() => { stageThenEdit("page.txt"); stageThenEdit("draft.txt"); }));

    const { runs } = await p.cmd();

    expect(runs.map((run) => run.status)).toEqual(["failed"]);
    // app.txt, which the build staged and nobody changed after that, is not among them.
    expect(staged()).toEqual({ "page.txt": "as it was staged\n", "draft.txt": "as it was staged\n" });
    expect(p.read("page.txt")).toBe("edited further\n");
    expect(p.output().split(LEFT)).toHaveLength(2);
    expect(p.output()).toMatch(/left them staged:\n {2}draft\.txt\n {2}page\.txt/);
  });

  it("stays staged when the build does not get as far as its first task", async () => {
    await p.start();
    stageThenEdit("page.txt");
    p.git("add", "other.txt");

    await p.end();

    expect(staged()).toMatchObject({ "page.txt": "as it was staged\n" });
    expect(p.output()).toMatch(/left them staged:\n {2}page\.txt/);
  });

  it("stays staged when the file is gone since, or git was told not to look at it", async () => {
    p.cli.script(failing(() => {
      stageThenEdit("page.txt");
      p.git("update-index", "--assume-unchanged", "page.txt");
      stageThenEdit("draft.txt");
      p.remove("draft.txt");
    }));

    await p.cmd();

    expect(staged()).toEqual({ "page.txt": "as it was staged\n", "draft.txt": "as it was staged\n" });
  });

  it("is a deletion too, when the file is there again and holds something else", async () => {
    p.cli.script(failing(() => {
      p.git("rm", "-q", "page.txt");
      p.put("page.txt", "another page\n");
    }));

    await p.cmd();

    expect(staged()).toEqual({ "page.txt": "deleted" });
    expect(p.output()).toMatch(/left them staged:\n {2}page\.txt/);
  });

  it.skipIf(process.platform === "win32")("is a permission too, when it was only staged", async () => {
    p.cli.script(failing(() => { p.git("update-index", "--chmod=+x", "page.txt"); }));

    await p.cmd();

    expect(p.git("ls-files", "-s", "page.txt")).toMatch(/^100755 /);
    expect(p.output()).toMatch(/left them staged:\n {2}page\.txt/);
  });

  it("is the newest one when somebody staged another after n-dx staged the file", async () => {
    const { rememberStaged, unstageOwnWork } = await import("../../src/process/unsaved-commits.js");
    await p.start();
    stageThenEdit("page.txt");
    await rememberStaged(p.projectDir);
    p.git("add", "page.txt");
    p.put("page.txt", "staged later\n");
    p.git("add", "page.txt");
    p.put("page.txt", "edited once more\n");

    await unstageOwnWork(p.projectDir, []);

    expect(p.git("show", ":page.txt")).toBe("staged later\n");
    await p.end();
  });

  it("ends an attended loop too: the next task would commit it", async () => {
    await p.start();
    stageThenEdit("page.txt");
    const { unstageOwnWork } = await import("../../src/process/unsaved-commits.js");
    const { shouldStopForUncommittedWork } = await import("../../src/cli/commands/run.js");
    expect(await shouldStopForUncommittedWork(p.projectDir, false, false, [])).toBe(false);

    await unstageOwnWork(p.projectDir, []);

    const exitCode = process.exitCode;
    const stops = await shouldStopForUncommittedWork(p.projectDir, false, false, []);
    process.exitCode = exitCode;
    expect(stops).toBe(true);
    // Following that advice would stage the file's newer version over it.
    expect(p.output()).not.toMatch(/git add -- .*page\.txt/);
    await p.end();
  });
});

it("a build that commits its work stages and commits the newer version, as before", async () => {
  p.cli.script(p.agent(() => stageThenEdit("page.txt")));

  const { runs } = await p.cmd();

  expect(runs.map((run) => run.status)).toEqual(["completed"]);
  expect(p.git("show", "HEAD:page.txt")).toBe("edited further\n");
  expect(staged()).toEqual({});
  expect(p.output()).not.toContain(LEFT);
});

describe("what is unstaged as before, because nothing is lost by it", () => {
  it.each<[string, () => void]>([
    ["a file nobody changed after it was staged", () => { p.put("page.txt", "staged\n"); p.git("add", "page.txt"); }],
    ["a plan file n-dx staged for a commit the hook refused, and wrote again after", () => {
      p.git("add", ".rex");
      p.put(".rex/prd_tree/scripted-task.md", `${p.read(".rex/prd_tree/scripted-task.md")}\n`);
      p.git("add", ".rex");
    }],
    ["one that has only other permissions since", () => {
      p.put("page.txt", "staged\n");
      p.git("add", "page.txt");
      chmodSync(join(p.projectDir, "page.txt"), 0o755);
    }],
    ["a permission the file has too", () => {
      chmodSync(join(p.projectDir, "page.txt"), 0o755);
      p.git("add", "page.txt");
      p.put("page.txt", "edited further\n");
    }],
    ["a deletion", () => { p.git("rm", "-q", "page.txt"); }],
    ["a deletion of a file that is there again as it was", () => { p.git("rm", "-q", "--cached", "page.txt"); }],
    ["a file marked with git add -N", () => { p.put("new-one.txt", "new\n"); p.git("add", "-N", "new-one.txt"); }],
    ["a file that was empty when it was staged", () => {
      p.put("new-one.txt", "");
      p.git("add", "new-one.txt");
      p.put("new-one.txt", "new\n");
    }],
  ])("%s", async (_what, meanwhile) => {
    p.cli.script(failing(meanwhile));

    await p.cmd();

    expect(staged()).toEqual({});
    expect(p.output()).not.toContain(LEFT);
  });
});
