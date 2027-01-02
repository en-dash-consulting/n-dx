// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * What a `--keep-unsaved` run does when a commit hook touches the person's
 * files, when it ends without its commit, and with the files `git status` does
 * not show. Whole runs in a real repository with a stand-in agent.
 */

const PERSONS = ["other.txt", "keep.txt", "notes.txt"];
const COPY_KEPT = "n-dx kept a copy of them as they were before the build, on this computer.";

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject(); });
afterEach(async () => { await p.dispose(); });

/** The sentence about the copy, without a path of it or a command. */
function expectToldWithCopy(error: string | undefined, ...paths: string[]): void {
  for (const path of paths) expect(error).toContain(`  ${path}`);
  expect(error!.split("\n")).toContain(COPY_KEPT);
  expect(error).not.toMatch(/ndx\/unsaved|hench unsaved/);
}

describe("a commit hook that touches a person's file", () => {
  it.each([
    ["changes it", "printf 'formatted\\n' > other.txt", ["other.txt"]],
    ["deletes it", "rm notes.txt", ["notes.txt"]],
  ])("%s: the run fails and names it, though the commit went through", async (_, line, paths) => {
    p.leaveUnsavedFiles();
    const from = p.head();
    p.hook("pre-commit", line);
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expectToldWithCopy(run.error, ...paths);
    expect(run.unsavedTouched).toEqual(paths);
    expect(p.committedSince(from)).toEqual(["app.txt", "new.txt"]);
    expect(p.copies()).toEqual([run.id]);
  });

  it("stashes them and is stopped: the run fails, names them and the stash, and put-back brings them back", async () => {
    p.leaveUnsavedFiles();
    const before = p.stateOf(PERSONS);
    const from = p.head();
    p.hook("pre-commit", "unset GIT_INDEX_FILE", "git stash push -q -u -- other.txt notes.txt keep.txt", "exit 1");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expectToldWithCopy(run.error, ...PERSONS);
    expect(run.error).toContain("Git's stash got a new entry while the build was running.");
    expect(p.head()).toBe(from);

    const { cmdUnsaved } = await import("../../src/cli/commands/unsaved.js");
    await cmdUnsaved(["put-back", p.projectDir], { format: "json" });
    expect(p.stateOf(PERSONS)).toEqual(before);
  });

  it("ends a loop at the task it happened in", async () => {
    const { resolveStore } = await import("@n-dx/rex");
    await (await resolveStore(p.rexDir)).addItem({ id: "task-2", title: "Second", status: "pending", level: "task" } as never);
    await (await resolveStore(p.rexDir)).addItem({ id: "task-3", title: "Third", status: "pending", level: "task" } as never);
    p.git("add", "-A");
    p.git("commit", "-qm", "more tasks");
    p.leaveUnsavedFiles();
    p.hook("pre-commit", "if grep -q second app.txt; then printf 'formatted\\n' > other.txt; fi");
    p.cli.script(p.agent());
    p.cli.script(p.agent(() => { p.put("app.txt", "second\n"); p.git("add", "app.txt"); }));
    p.cli.script(p.agent());

    const { runs } = await p.cmd({ iterations: "3" });

    expect(runs.map((run) => run.status)).toEqual(["completed", "failed"]);
    expectToldWithCopy(runs[1]!.error, "other.txt");
    expect(p.copies()).toEqual([runs[0]!.id]);
  });

  it("may take longer than 30 seconds, with the option only", async () => {
    const { commitTimeout } = await import("../../src/process/unsaved-start.js");
    expect(commitTimeout(p.projectDir)).toBe(30_000);
    p.leaveUnsavedFiles();
    await p.start();
    expect(commitTimeout(p.projectDir)).toBe(300_000);
    await p.end();
    expect(commitTimeout(p.projectDir)).toBe(30_000);
  });
});

describe("a run that ends without its commit", () => {
  it.each([true, false])("leaves every index entry as at the start (unsaved files: %s)", async (withUnsaved) => {
    if (withUnsaved) p.leaveUnsavedFiles();
    const before = p.git("ls-files", "-s");
    const from = p.head();
    p.hook("pre-commit", "exit 1");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(p.head()).toBe(from);
    expect(p.git("ls-files", "-s").split("\n").filter((l) => !l.includes(".rex/")))
      .toEqual(before.split("\n").filter((l) => !l.includes(".rex/")));
    expect(p.staged().filter((path) => !PERSONS.includes(path))).toEqual([]);
    expect([p.read("app.txt"), p.read("new.txt")]).toEqual(["the run's change\n", "the run's new file\n"]);
    expect(run.uncommittedPaths).toEqual(expect.arrayContaining(["app.txt", "new.txt"]));
  });
});

describe("files git ignored at the start", () => {
  beforeEach(() => {
    p.put(".gitignore", `${p.read(".gitignore")}secret.env\ngen/\n`);
    p.git("commit", "-qam", "ignore two");
    p.put("secret.env", "PASSWORD=1\n");
  });
  const unignore = () => p.put(".gitignore", p.read(".gitignore").replace("secret.env\n", ""));

  it("are never committed when the build takes them out of .gitignore", async () => {
    const from = p.head();
    p.cli.script(p.agent(unignore));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toContain("  secret.env");
    expect(p.head()).toBe(from);
    expect(p.staged()).toEqual([]);
    expect(p.git("log", "--all", "--format=%H", "--", "secret.env")).toBe("");
  });

  it("are named when the agent committed one itself", async () => {
    p.cli.script(p.agent(() => { p.git("add", "-f", "secret.env"); p.git("commit", "-qm", "feat: secret"); }, null));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toContain("  secret.env");
  });

  it("are named in one line when the build changed one, which no copy was kept of, and the run goes on", async () => {
    p.put("gen/out.js", "1\n");
    p.cli.script(p.agent(() => { p.put("secret.env", "PASSWORD=22\n"); p.put("gen/out.js", "22\n"); }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status, run.error).toBe("completed");
    const line = p.output().split("\n").find((l) => l.includes("secret.env"))!;
    expect(line).toMatch(/no copy/i);
    expect(p.output()).not.toContain("gen/out.js");
  });

  it("are never committed under another name, moved or copied, and the message says whose content it is", async () => {
    p.cli.script(p.agent(() => {
      p.put("settings.env", p.read("secret.env"));
      p.remove("secret.env");
    }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toContain("  settings.env (it holds the same as secret.env)");
    expect(p.git("log", "--all", "--format=%H", "--", "settings.env")).toBe("");
    expect(p.staged()).toEqual([]);
  });

  it("are named under another name when the agent committed one itself", async () => {
    p.cli.script(p.agent(() => {
      p.put("settings.env", p.read("secret.env"));
      p.git("add", "settings.env");
      p.git("commit", "-qm", "feat: settings");
    }, null));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/were committed while it was running:\n {2}settings\.env in commit [0-9a-f]{8} \(it holds the same as secret\.env\)/);
  });

  const commits = (message: string) => p.git("commit", "-qm", message);

  it("are named when the agent committed a copy and took it out in a later commit", async () => {
    p.cli.script(p.agent(() => {
      p.put("conf.env", p.read("secret.env"));
      p.git("add", "conf.env");
      commits("wip");
      p.git("rm", "-q", "conf.env");
      commits("clean up");
    }, null));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    const [wip] = p.git("log", "--format=%h", "--abbrev=8", "--grep=wip").split("\n");
    expect(run.error).toContain(`  conf.env in commit ${wip} (it holds the same as secret.env)`);
  });

  it("are named when the agent committed one it moved, with other line ends, and wrote over it", async () => {
    p.put(".gitattributes", "*.env text\n");
    p.git("add", ".gitattributes");
    commits("line ends");
    p.put("secret.env", "USER=me\r\nPASSWORD=1\r\n");
    p.cli.script(p.agent(() => {
      p.put("settings.env", p.read("secret.env"));
      p.remove("secret.env");
      p.git("add", "settings.env");
      commits("wip");
      p.put("settings.env", "PASSWORD=yours\n");
    }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/ {2}settings\.env in commit [0-9a-f]{8} \(it holds the same as secret\.env\)/);
  });

  it("do not stand in the way of a copy of what the project has committed already, or of a few common bytes", async () => {
    p.put("example.env", "PASSWORD=change me\n");
    p.put(".gitignore", `${p.read(".gitignore")}settings.json\n`);
    p.git("add", "example.env", ".gitignore");
    commits("an example");
    p.put("secret.env", p.read("example.env"));
    p.put("settings.json", "{}\n");
    p.cli.script(p.agent(() => {
      p.put("app/example.env", p.read("example.env"));
      p.put("app/data.json", "{}\n");
    }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status, run.error).toBe("completed");
    expect(p.git("show", "--name-only", "--format=", "HEAD")).toContain("app/example.env");
  });

  it("are named when a whole ignored folder is gone, or one inside a clean submodule is, each once", async () => {
    const origin = join(p.projectDir, "..", `${p.projectDir.split("/").pop()}-lib`);
    p.cleanup.push(origin);
    p.git("init", "-q", origin);
    p.git("-C", origin, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "lib");
    p.git("-c", "protocol.file.allow=always", "submodule", "--quiet", "add", origin, "lib");
    writeFileSync(join(p.projectDir, p.git("-C", "lib", "rev-parse", "--git-dir").trim().replace(/^.*\.git\//, ".git/"), "info", "exclude"), "own.txt\n");
    p.put("lib/own.txt", "the person's\n");
    p.git("commit", "-qm", "a library");
    p.put(".git/info/exclude", "vendored/\nkept/\n");
    p.put("vendored/deep/work.txt", "the person's\n");
    p.put("kept/a.txt", "a\n");
    p.cli.script(p.agent(() => {
      rmSync(join(p.projectDir, "vendored"), { recursive: true });
      p.remove("lib/own.txt");
      p.put("kept/b.txt", "b\n");
    }));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status, run.error).toBe("completed");
    const lines = p.output().split("\n").filter((line) => /vendored|own\.txt|kept\//.test(line));
    expect(lines).toEqual([
      "Git ignores these, and they changed or are gone since the build started: lib/own.txt, vendored/. n-dx kept no copy of them.",
    ]);
  });

  it("are committed as before without the option", async () => {
    const from = p.head();
    p.cli.script(p.agent(unignore));

    const run = await p.run();

    expect(run.status, run.error).toBe("completed");
    expect(p.committedSince(from)).toContain("secret.env");
  });
});

describe("files git was told not to look at", () => {
  it.each(["--assume-unchanged", "--skip-worktree"])("%s: recorded, copied and checked like the others", async (mark) => {
    p.git("update-index", mark, "other.txt");
    p.put("other.txt", "the person's hidden edit\n");
    const flag = p.git("ls-files", "-v", "other.txt");
    p.cli.script(p.agent(() => p.put("other.txt", "the build's version\n")));

    const run = await p.run({ keepUnsaved: true });

    expect(run.unsavedBefore!.map((file) => file.path)).toEqual(["other.txt"]);
    expect(run.status).toBe("failed");
    expectToldWithCopy(run.error, "other.txt");

    const { cmdUnsaved } = await import("../../src/cli/commands/unsaved.js");
    await cmdUnsaved(["put-back", p.projectDir], { format: "json" });
    expect(p.read("other.txt")).toBe("the person's hidden edit\n");
    expect(p.git("ls-files", "-v", "other.txt")).toBe(flag);
  });

  it("are left alone by a run that completes", async () => {
    p.git("update-index", "--skip-worktree", "other.txt");
    p.put("other.txt", "the person's hidden edit\n");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status, run.error).toBe("completed");
    expect([p.read("other.txt"), p.copies()]).toEqual(["the person's hidden edit\n", []]);
  });
});

describe("smaller", () => {
  it("does not say with --reset-deferred that the run will be refused, and starts it", async () => {
    const { resolveStore } = await import("@n-dx/rex");
    await (await resolveStore(p.rexDir)).updateItem("task-1", { status: "deferred" });
    p.git("add", "-A");
    p.git("commit", "-qm", "deferred");
    p.leaveUnsavedFiles();
    p.put(".rex/pending-proposals.json", "[]\n");
    const before = p.stateOf(PERSONS);
    p.cli.script(p.agent());

    const { error, runs } = await p.cmd({ "reset-deferred": "true" });

    expect(error).toBeUndefined();
    expect(p.output()).not.toMatch(/refuse/i);
    expect(runs.map((run) => [run.status, run.error])).toEqual([["completed", undefined]]);
    expect(p.stateOf(PERSONS)).toEqual(before);
  });

  it("removes at the next start what a killed run left of its temporary index", async () => {
    // A process id nobody has any more.
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    const left = join(p.gitDir(), `hench-commit-${gone}-abc`);
    mkdirSync(left);
    writeFileSync(join(left, "index"), "");

    await p.start();

    expect(existsSync(left)).toBe(false);
    await p.end();
  });
});
