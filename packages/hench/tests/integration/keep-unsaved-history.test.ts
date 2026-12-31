// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitMayFail, setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * A `--keep-unsaved` run reads every commit made while it ran, on any branch,
 * whatever the person set for git. Whole runs in a real repository with a
 * stand-in agent.
 */

let p: KeepUnsavedProject;

beforeEach(async () => {
  p = await setupKeepUnsavedProject();
  p.put(".gitignore", `${p.read(".gitignore")}secret.env\n`);
  p.git("commit", "-qam", "ignore one");
  p.put("secret.env", "PASSWORD=1\n");
});
afterEach(async () => { await p.dispose(); });

/** A commit of everything in the folder on a branch of its own; the folder, the index and the branch stay as they are. */
function backUp(ref: string, ...add: string[]): string {
  const env = { ...process.env, GIT_INDEX_FILE: join(p.gitDir(), "backup-index") };
  for (const args of [["read-tree", "HEAD"], add]) p.gitWith(env, ...args);
  const commit = p.git("commit-tree", "-p", "HEAD", "-m", "backup", p.gitWith(env, "write-tree").trim()).trim();
  p.git("update-ref", ref, commit);
  return commit.slice(0, 8);
}
const EVERYTHING = ["add", "-A"];

describe("what git ignored before, in a commit the person's settings leave out of `git log`", () => {
  it.each(["off", "combined", "dense-combined", "first-parent"])("is found in a merge with log.diffMerges=%s", async (mode) => {
    p.git("config", "log.diffMerges", mode);
    p.cli.script(p.agent(() => {
      const main = p.git("branch", "--show-current").trim();
      p.git("commit", "-qm", "wip", "--", "app.txt");
      p.git("checkout", "-q", "-b", "side", "HEAD~1");
      p.put("side.txt", "side\n");
      p.git("add", "side.txt");
      p.git("commit", "-qm", "side");
      p.git("checkout", "-q", main);
      p.git("merge", "-q", "--no-commit", "side");
      p.put("conf.env", p.read("secret.env"));
      p.git("add", "conf.env");
      p.git("commit", "-qm", "join");
      p.git("rm", "-q", "conf.env");
      p.git("commit", "-qm", "clean up");
    }, null));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/ {2}conf\.env in commit [0-9a-f]{8} \(it holds the same as secret\.env\)/);
  });

  it("is found outside the project's folder with diff.relative, and so is a file that was unsaved there", async () => {
    // The project is a folder of the repository from here on.
    const top = p.projectDir;
    const inner = join(top, "app");
    mkdirSync(inner);
    for (const name of p.git("ls-tree", "--name-only", "HEAD").split("\n").filter(Boolean)) {
      if (name !== ".gitignore") renameSync(join(top, name), join(inner, name));
    }
    p.put("above.txt", "one\n");
    p.put(".gitignore", ".run-logs/\n.hench/\n.rex/execution-log*.jsonl\n.rex/.cache/\nsecret.env\n");
    p.git("add", "-A");
    p.git("commit", "-qm", "a folder of its own");
    p.git("config", "diff.relative", "true");
    p.put("above.txt", "the person's\n");
    p.moveInto("app");
    const password = "PASSWORD=1\n";
    p.cli.script(p.agent(() => {
      writeFileSync(join(top, "conf.env"), password);
      p.git("add", "../conf.env", "../above.txt");
      p.git("commit", "-qm", "wip");
    }, null));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/ {2}conf\.env in commit [0-9a-f]{8} \(it holds the same as secret\.env\)/);
    expect(run.error).toContain("  above.txt");
  });
});

describe("a commit on another branch", () => {
  it.each([
    "refs/heads/backup", "refs/tags/backup", "refs/backup/1",
  ])("%s: the run fails and names what was unsaved or ignored", async (ref) => {
    p.leaveUnsavedFiles();
    const before = p.stateOf(["other.txt", "keep.txt", "notes.txt"]);
    let commit = "";
    p.cli.script(p.agent(() => {
      p.put("conf.env", p.read("secret.env"));
      commit = backUp(ref, ...EVERYTHING);
      p.remove("conf.env");
    }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toContain("they were committed on another branch while it was running:");
    for (const path of ["keep.txt", "notes.txt", "other.txt"]) expect(run.error).toContain(`  ${path} in commit ${commit}\n`);
    expect(run.error).toContain(`  conf.env in commit ${commit} (it holds the same as secret.env)`);
    expect(run.error).not.toContain("app.txt");
    expect(p.stateOf(["other.txt", "keep.txt", "notes.txt"])).toEqual(before);
    expect(p.committedSince(run.startHead!)).toEqual([]);
  });

  it("is found by what a file was before the build changed it, and by what was staged", async () => {
    p.put("other.txt", "the person's staged words\n");
    p.git("add", "other.txt");
    p.put("other.txt", "the person's later words\n");
    p.cli.script(p.agent(() => {
      p.git("branch", "backup", p.git("commit-tree", "-p", "HEAD", "-m", "backup", p.git("write-tree").trim()).trim());
    }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/ {2}other\.txt in commit [0-9a-f]{8}\n/);
  });

  it("is found after it was pushed and deleted here", async () => {
    const remote = `${p.projectDir}-remote`;
    p.cleanup.push(remote);
    p.git("init", "-q", "--bare", remote);
    p.git("remote", "add", "origin", remote);
    p.leaveUnsavedFiles();
    p.cli.script(p.agent(() => {
      backUp("refs/heads/backup", ...EVERYTHING);
      p.git("push", "-q", "origin", "backup");
      p.git("branch", "-q", "-D", "backup");
    }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/ {2}notes\.txt in commit [0-9a-f]{8}\n/);
  });

  it("is told once, so the next run of a loop is not failed for it", async () => {
    p.leaveUnsavedFiles();
    p.cli.script(
      p.agent(() => {
        backUp("refs/heads/backup", ...EVERYTHING);
        p.git("commit", "-qm", "feat: the app", "--", "app.txt");
        p.remove("new.txt");
      }, null),
      p.agent(() => p.put("app.txt", "the second run's change\n")),
    );

    const { runs } = await p.cmd({ loop: "true" });

    expect(runs.map((run) => [run.status, run.error?.includes("on another branch")])).toEqual([["failed", true], ["completed", undefined]]);
  });

  it("does not stand in the way when somebody else made it: the same file names, with other content", async () => {
    p.leaveUnsavedFiles();
    p.cli.script(p.agent(() => {
      const elsewhere = `${p.projectDir}-elsewhere`;
      p.cleanup.push(elsewhere);
      p.git("worktree", "add", "-q", "-b", "theirs", elsewhere, "HEAD");
      writeFileSync(join(elsewhere, "other.txt"), "somebody else's edit\n");
      p.git("-C", elsewhere, "commit", "-qam", "their work");
    }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status, run.error).toBe("completed");
  });

  it("is as before without the option", async () => {
    p.cli.script(p.agent(() => {
      p.put("conf.env", p.read("secret.env"));
      backUp("refs/heads/backup", "add", "conf.env");
      p.remove("conf.env");
    }));

    const run = await p.run();

    expect(run.status, run.error).toBe("completed");
  });
});

describe("commits from before the build", () => {
  it("are not said to be made while it was running when the agent merges them", async () => {
    const main = p.git("branch", "--show-current").trim();
    p.git("checkout", "-q", "-b", "older");
    p.git("add", "-f", "secret.env");
    p.git("commit", "-qm", "a password by accident");
    p.git("rm", "-q", "--cached", "secret.env");
    p.put("lib.txt", "a library\n");
    p.git("add", "lib.txt");
    p.git("commit", "-qm", "out again");
    p.git("checkout", "-q", main);
    p.cli.script(p.agent(() => {
      p.git("commit", "-qm", "wip", "--", "app.txt");
      gitMayFail(p.projectDir, "merge", "-q", "--no-edit", "older");
    }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status, run.error).toBe("completed");
    expect(p.git("log", "--format=%s")).toContain("out again");
  });
});

describe("a short password", () => {
  it.each(["hunter2", "1234"])("%j is known by its content under another name", async (password) => {
    p.put("secret.env", password);
    p.cli.script(p.agent(() => p.put("conf.env", password)));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toContain("  conf.env (it holds the same as secret.env)");
  });

  it.each(["{}\n", "true\n", "18\n", "", "null"])("%j is in many files, and does not stand in the way", async (content) => {
    p.put("secret.env", content);
    p.cli.script(p.agent(() => p.put("data.txt", content)));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status, run.error).toBe("completed");
  });
});

describe("an unsaved file", () => {
  it("that a filter must change and cannot does not keep the build from starting", async () => {
    p.put(".gitattributes", "*.big filter=big\n");
    p.git("add", ".gitattributes");
    p.git("commit", "-qm", "big files");
    p.put("video.big", "a very large file\n");
    p.git("config", "filter.big.clean", "false");
    p.git("config", "filter.big.required", "true");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status, run.error).toBe("completed");
    expect(p.read("video.big")).toBe("a very large file\n");
  });

  it("with quotes, a backslash and a line break in its name is found in another branch's commit", async () => {
    const name = 'my "best"\\ n\u00f6tes\nof it.txt';
    p.put(name, "the person's notes\n");
    p.cli.script(p.agent(() => { backUp("refs/heads/backup", "add", "-A"); }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toContain(`  ${name} in commit `);
  });
});
