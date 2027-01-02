// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * A commit hook can take minutes, and the person goes on working: what they
 * stage or commit while n-dx's own commit is being made stays theirs.
 */

let p: KeepUnsavedProject;
/** What somebody does while n-dx takes files out of its own commit again, just before it amends. */
let beforeAmend: (() => void) | undefined;
let isHookSeen = true;

vi.mock("../../src/process/scratch-index.js", async (original) => {
  const real = await original<typeof import("../../src/process/scratch-index.js")>();
  const resetEntries: typeof real.resetEntries = async (projectDir, paths, scratch, opts) => {
    await real.resetEntries(projectDir, paths, scratch, opts);
    if (!opts?.tree) return;
    beforeAmend?.();
    beforeAmend = undefined;
  };
  return { ...real, resetEntries };
});
vi.mock("../../src/guard/git-hooks.js", async (original) => {
  const real = await original<typeof import("../../src/guard/git-hooks.js")>();
  return { ...real, hasPreCommitHook: async (dir: string) => isHookSeen && await real.hasPreCommitHook(dir) };
});

beforeEach(async () => { p = await setupKeepUnsavedProject("hench-during-commit-"); });
afterEach(async () => {
  beforeAmend = undefined;
  isHookSeen = true;
  await p.dispose();
});

/**
 * A `pre-commit` hook n-dx does not know of, so it can't look at the commit
 * before git makes it, and puts it right after. With the look: keep-unsaved-look.test.ts.
 */
const unseenHook = (...lines: string[]): void => {
  isHookSeen = false;
  p.hook("pre-commit", ...lines);
};

/** Lines of a hook that stand for the person in another terminal: git's own variables are not set there. */
const person = (...lines: string[]): string[] =>
  ["(", "unset GIT_INDEX_FILE GIT_DIR GIT_PREFIX GIT_EXEC_PATH GIT_EDITOR GIT_AUTHOR_DATE", ...lines, ")"];

/** {@link person}, the first time a hook runs only. */
const once = (...lines: string[]): string[] => person("[ -e .git/once ] && exit 0", "touch .git/once", ...lines);

const headSubject = (): string => p.git("log", "-1", "--format=%s").trim();
const personsCommit = (): string => p.read(".git/persons").trim();
/** Their staged file goes into a commit of their own. */
const COMMITS_KEEP = ["git commit -q --no-verify -m 'my own work' -- keep.txt", "git rev-parse HEAD > .git/persons"];
/** A new file of theirs does: after `git add -A` n-dx's commit has the staged one already. */
const COMMITS_MINE = [
  "echo mine > mine.txt", "git add mine.txt",
  "git commit -q --no-verify -m 'my own work' -- mine.txt", "git rev-parse HEAD > .git/persons",
];
/** What they do with n-dx's commit itself, once it is made: a file of theirs goes in, or one of their own takes its place. */
const TAKES_OVER: ReadonlyArray<[string, string[]]> = [
  ["amend n-dx's", ["git add notes.txt", "git commit -q --amend --no-edit --no-verify", "git rev-parse HEAD > .git/persons"]],
  ["make n-dx's again", [
    "git reset -q --soft HEAD~1", "git add notes.txt", "git commit -q --no-verify -m 'my own work'", "git rev-parse HEAD > .git/persons",
  ]],
];
/** What moves HEAD and makes no commit, by the hook it happens in: n-dx's commit is still its own. */
const MOVES_ONLY: ReadonlyArray<[string, "pre-commit" | "post-commit", string[]]> = [
  ["a hook stashes what is not staged, and takes it back", "pre-commit", ["git stash push -q --keep-index", "git stash pop -q"]],
  ["a hook resets the index", "pre-commit", ["git reset -q"]],
  ["somebody stashes their files, and takes them back", "post-commit", person("git stash -q", "git stash pop -q --index")],
  ["somebody looks at another branch", "post-commit", person(
    "git stash -q", "git switch -q --detach HEAD~1", "git switch -q -", "git stash pop -q --index",
  )],
];
const inCommit = (commit: string): string[] =>
  p.git("show", "--no-renames", "--name-only", "--format=", commit).split("\n")
    .filter((path) => path && !path.includes(".rex/")).sort();

describe("a file somebody stages while n-dx's commit runs", () => {
  const STAGES = person("echo 'second version' > app.txt", "git add app.txt", "echo 'third version' > app.txt");

  it.each(["pre-commit", "commit-msg", "post-commit"])("keeps and names the version that is nowhere else, staged during the %s hook", async (hook) => {
    p.leaveUnsavedFiles();
    p.hook(hook, ...STAGES);
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("completed");
    expect(p.git("show", "HEAD:app.txt")).toBe("the run's change\n");
    expect(p.git("show", ":app.txt")).toBe("second version\n");
    expect(p.read("app.txt")).toBe("third version\n");
    expect(p.output().match(/n-dx left them staged:\n {2}app\.txt/g)).toHaveLength(1);
  });

  it("is brought up to date when a hook formats it, as before", async () => {
    p.leaveUnsavedFiles();
    p.hook("pre-commit", "echo 'formatted' > app.txt", "git add app.txt");
    p.cli.script(p.agent());

    await p.run({ keepUnsaved: true });

    expect(p.git("show", "HEAD:app.txt")).toBe("formatted\n");
    expect(p.staged()).toEqual(["keep.txt"]);
    expect(p.output()).not.toContain("left them staged");
  });
});

describe("a commit somebody makes while n-dx's commit runs", () => {
  it("stays as it is after n-dx's, and the run says what it holds", async () => {
    p.leaveUnsavedFiles();
    p.hook("post-commit", ...once(...COMMITS_KEEP));
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([p.head(), headSubject()]).toEqual([personsCommit(), "my own work"]);
    expect(inCommit("HEAD")).toEqual(["keep.txt"]);
    expect(inCommit("HEAD~1")).toEqual(["app.txt", "new.txt"]);
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/committed while it was running:\n {2}keep\.txt/);
  });

  it("keeps n-dx from taking files out of its own, so the run fails and names them", async () => {
    p.leaveUnsavedFiles();
    unseenHook("git add -A");
    p.hook("post-commit", ...once(...COMMITS_MINE));
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(p.head()).toBe(personsCommit());
    expect(run.status).toBe("failed");
    for (const path of ["other.txt", "notes.txt"]) {
      expect(inCommit("HEAD~1")).toContain(path);
      expect(run.error).toContain(`  ${path}`);
    }
  });

  it("keeps n-dx from it also when it came just before n-dx takes them out", async () => {
    p.leaveUnsavedFiles();
    unseenHook("git add -A");
    beforeAmend = () => {
      p.put("mine.txt", "mine\n");
      p.git("add", "mine.txt");
      p.git("commit", "-q", "--no-verify", "-m", "my own work", "--", "mine.txt");
      p.put(".git/persons", p.head());
    };
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([p.head(), headSubject()]).toEqual([personsCommit(), "my own work"]);
    expect(run.status).toBe("failed");
    expect(run.error).toContain("  notes.txt");
    expect(p.output()).not.toContain("out of it.");
  });

  it.each(TAKES_OVER)("stays as they made it when they %s", async (_how, lines) => {
    p.leaveUnsavedFiles();
    p.hook("post-commit", ...once(...lines));
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(p.head()).toBe(personsCommit());
    expect(inCommit("HEAD")).toContain("notes.txt");
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/committed while it was running:\n[^]* {2}notes\.txt/);
    expect(p.output()).not.toContain("out of it.");
  });

  it.each(MOVES_ONLY)("is not what n-dx takes its own for when %s", async (_what, hook, lines) => {
    p.leaveUnsavedFiles();
    unseenHook(...(hook === "pre-commit" ? lines : []), "git add -A");
    if (hook === "post-commit") p.hook(hook, ...once(...lines));
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status, run.error).toBe("completed");
    expect(inCommit("HEAD").filter((path) => /keep|other|notes/.test(path))).toEqual([]);
    expect(p.output()).toContain("out of it.");
  });

  it("is not needed for their files to stay in n-dx's: a branch they made there keeps it, and the run says so", async () => {
    p.leaveUnsavedFiles();
    unseenHook("git add -A");
    p.hook("post-commit", ...once("git switch -q -c other"));
    const branch = p.git("symbolic-ref", "--short", "HEAD").trim();
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([inCommit(branch), run.status]).toEqual([expect.arrayContaining(["notes.txt"]), "failed"]);
    expect(run.error).toContain("  notes.txt");
  });

  it("is told from n-dx's also where git keeps no reflog, by what it follows", async () => {
    p.git("config", "core.logAllRefUpdates", "false");
    rmSync(join(p.projectDir, ".git/logs"), { recursive: true, maxRetries: 10, retryDelay: 100 });
    p.leaveUnsavedFiles();
    unseenHook("git add -A");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("completed");
    expect(inCommit("HEAD")).not.toContain("notes.txt");
  });

  it("stays as it is when it came first and git refuses n-dx's", async () => {
    p.leaveUnsavedFiles();
    p.hook("pre-commit", ...once(...COMMITS_KEEP));
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([p.head(), inCommit("HEAD")]).toEqual([personsCommit(), ["keep.txt"]]);
    expect(run.status).toBe("failed");
    expect(p.read("app.txt")).toBe("the run's change\n");
  });
});

describe("the completion of the task, when the agent commits for itself", () => {
  const agentCommits = (message: string): void => {
    p.git("add", "--", "new.txt");
    p.git("commit", "-q", "--no-verify", "-m", "feat: the app", "-m", message, "--", "app.txt", "new.txt");
  };
  beforeEach(async () => {
    await p.setAutoCommit(true);
    p.git("commit", "-qam", "test: autoCommit", "--no-verify");
    p.leaveUnsavedFiles();
  });

  it("goes into the agent's commit, which names the task", async () => {
    const from = p.head();
    p.cli.script(p.agent(() => agentCommits("N-DX-Item: task-1"), null));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("completed");
    expect(p.git("rev-list", "--count", `${from}..HEAD`).trim()).toBe("1");
  });

  it("never goes into a commit the person made after it", async () => {
    let theirs = "";
    p.cli.script(p.agent(() => {
      agentCommits("N-DX-Item: task-1");
      p.put("mine.txt", "mine\n");
      p.git("add", "mine.txt");
      p.git("commit", "-q", "--no-verify", "-m", "my own work", "--", "mine.txt");
      theirs = p.head();
    }, null));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("completed");
    expect(p.git("log", "--format=%H", "-2").split("\n")).toContain(theirs);
    expect(p.git("show", "--name-only", "--format=", "HEAD")).toContain(".rex/");
  });
});

describe("the commit of the plan before the build", () => {
  beforeEach(() => {
    p.leaveUnsavedFiles();
    p.put(".rex/pending-proposals.json", "[]\n");
  });

  it("that a hook put the person's files into is put right", async () => {
    const from = p.head();
    unseenHook("git add -A");

    await p.start();

    expect(p.committedSince(from)).toEqual([]);
    await p.end();
  });

  it("does not start the build when a commit of theirs followed and n-dx can't put it right", async () => {
    unseenHook("git add -A");
    p.hook("post-commit", ...once(...COMMITS_MINE));

    await expect(p.start()).rejects.toThrow(/The build did not start\.\n[^]*committed while it was running:\n[^]*other\.txt/);

    expect(p.head()).toBe(personsCommit());
    await p.end();
  });

  it.each(TAKES_OVER)("stays as they made it when they %s, and the build does not start", async (_how, lines) => {
    p.hook("post-commit", ...once(...lines));

    await expect(p.start()).rejects.toThrow(/The build did not start\.\n[^]*committed while it was running:\n[^]*notes\.txt/);

    expect(p.head()).toBe(personsCommit());
    await p.end();
  });

  it("does not start the build when it holds a file git ignores and n-dx can't put it right", async () => {
    p.put(".git/info/exclude", "secret.env\n");
    p.put("secret.env", "PASSWORD=hunter2\n");
    unseenHook("git add -f secret.env");
    p.hook("post-commit", ...once(...COMMITS_MINE));

    await expect(p.start()).rejects.toThrow(/The build did not start\.\n⚠ Git ignored these before the build[^]*secret\.env/);

    expect(existsSync(join(p.projectDir, "secret.env"))).toBe(true);
    await p.end();
  });
});
