// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";
import {
  announce, hasTerminal, isAlive, openTerminal, pauseGitAt, pidOf, startRealRun, slowGit, type RealRun,
} from "../helpers/real-keep-unsaved-run.js";

/**
 * What a signal leaves of a `--keep-unsaved` run: the index and the person's
 * files as they were, or a word about it, and no git still at work.
 */

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject("hench-stop-"); });
afterEach(async () => { await p.dispose(); });

const NOT_CLEANED_UP = /what the build staged may still be staged/;

/** The person's unsaved files, and one git ignores. */
function leaveFiles(): void {
  p.leaveUnsavedFiles();
  p.put(".git/info/exclude", "secret.env\n");
  p.put("secret.env", "PASSWORD=hunter2\n");
}

const locks = (): string[] => readdirSync(join(p.henchDir, "locks")).filter((name) => name.endsWith(".lock"));

/** One of the plan's own files is unsaved too, so the start makes a commit. */
function leavePlanFile(): void {
  p.put(".rex/pending-proposals.json", "[]\n");
}

describe.skipIf(process.platform === "win32")("while the agent works", () => {
  /** It ignores a request to stop, as one that hangs does. */
  const STUBBORN = [
    "trap '' INT TERM", "echo \"the build's version\" > other.txt", "git add -f secret.env",
    announce("agent"), "sleep 30 & wait", "sleep 30",
  ];

  it("a second Ctrl-C ends it at once, and what it staged is unstaged", async () => {
    leaveFiles();
    const run = startRealRun(p, { turn: STUBBORN });
    const agent = await pidOf(p, "agent", run);

    run.kill("SIGINT");
    setTimeout(() => run.kill("SIGINT"), 150);
    const ended = await run.ended;

    expect(ended.code).toBe(1);
    expect(isAlive(agent)).toBe(false);
    expect(p.staged()).toEqual(["keep.txt"]);
    expect(run.output()).toMatch(/not as they were[^]*other\.txt/);
    expect(run.output()).not.toMatch(NOT_CLEANED_UP);
    expect(p.copies()).toHaveLength(1);
  });

  it("a third ends n-dx immediately, and it says what may be left and how to see the copy", async () => {
    leaveFiles();
    const makeGitSlow = slowGit(p);
    const run = startRealRun(p, { turn: STUBBORN });
    await pidOf(p, "agent", run);

    makeGitSlow();
    run.kill("SIGINT");
    setTimeout(() => run.kill("SIGINT"), 150);
    setTimeout(() => run.kill("SIGINT"), 1_000);
    const ended = await run.ended;

    expect(ended.code).toBe(1);
    expect(run.output()).toMatch(NOT_CLEANED_UP);
    expect(run.output()).toContain("ndx hench unsaved list");
    expect(locks()).toEqual([]);
  });

  it("a clean-up that takes longer than five seconds is cut, and n-dx says so", async () => {
    leaveFiles();
    const makeGitSlow = slowGit(p);
    const run = startRealRun(p, { turn: STUBBORN });
    await pidOf(p, "agent", run);

    makeGitSlow();
    run.kill("SIGINT");
    setTimeout(() => run.kill("SIGINT"), 150);
    const ended = await run.ended;

    expect(ended.code).toBe(1);
    expect(run.output()).toMatch(NOT_CLEANED_UP);
  });
});

describe.skipIf(process.platform === "win32")("a second Ctrl-C that ends the clean-up's own git too, as a terminal's does", () => {
  const twice = async (run: RealRun): Promise<void> => {
    await pidOf(p, "ready", run);
    run.kill("SIGINT");
    await pidOf(p, "git", run);
    run.kill("SIGINT");
    await run.ended;
  };
  const NOT_PUT_BACK = /could not be (put back|checked)/;
  /**
   * In place of the shell, so that the signal finds it: a program that is only
   * just being started outlives its shell, and n-dx waits for its output.
   */
  const WAITING = "exec sleep 30";

  it("what the build staged is unstaged all the same", async () => {
    leaveFiles();
    pauseGitAt(p, "reset");

    const run = startRealRun(p, { turn: ["echo \"the build's\" > app.txt", "git add app.txt", announce("ready"), WAITING] });
    await twice(run);

    expect(p.staged()).toEqual(["keep.txt"]);
    expect(run.output()).not.toMatch(NOT_PUT_BACK);
  });

  it("a merge somebody started is not taken for none", async () => {
    p.git("checkout", "-q", "-b", "feature");
    p.put("feature.txt", "the other branch's file\n");
    p.git("add", "feature.txt");
    p.git("commit", "-qm", "feature");
    p.git("checkout", "-q", "-");
    p.put("notes.txt", "the person's notes\n");
    // The last time n-dx asks, after the run: nothing looks again.
    pauseGitAt(p, "MERGE_HEAD", 3);

    const run = startRealRun(p, { turn: ["git merge -q --no-ff --no-commit feature", announce("ready"), WAITING] });
    await twice(run);

    expect(p.staged()).toEqual(["feature.txt"]);
    expect(run.output()).toContain("Git is in the middle of a merge");
  });
});

describe.skipIf(process.platform === "win32")("while n-dx commits", () => {
  /** A hook that puts everything into the commit, and is then still at work. */
  const SWEEPING = ["git add -A", announce("hook"), "sleep 3"];

  it.each([
    ["SIGHUP", "the plan before the build"], ["SIGTERM", "the plan before the build"],
    ["SIGHUP", "the build's work"], ["SIGTERM", "the build's work"],
  ] as const)("%s stops the git that commits %s, and nothing of the person's is in a commit", async (signal, what) => {
    leaveFiles();
    if (what === "the plan before the build") leavePlanFile();
    const head = p.head();
    p.hook("pre-commit", ...SWEEPING);
    const run = startRealRun(p, { turn: ["echo \"the build's\" > app.txt", "echo 'feat: the app' > .hench-commit-msg.txt"] });
    const hook = await pidOf(p, "hook", run);

    run.kill(signal);
    await run.ended;

    expect(isAlive(hook)).toBe(false);
    expect(p.committedSince(head).filter((path) => /keep|other|notes|secret/.test(path))).toEqual([]);
    expect(p.staged()).toEqual(["keep.txt"]);
    expect([p.read("other.txt"), p.read("notes.txt")]).toEqual(["the person's edit\n", "the person's notes\n"]);
    expect(run.output()).not.toMatch(NOT_CLEANED_UP);
  });

  it("a commit the person makes meanwhile stays as it is when n-dx's is stopped", async () => {
    leaveFiles();
    p.hook(
      "pre-commit", "(", "unset GIT_INDEX_FILE GIT_DIR GIT_PREFIX",
      "git commit -q --no-verify -m mine -- keep.txt", "git rev-parse HEAD > .git/persons", ")", announce("hook"), "sleep 3",
    );
    const run = startRealRun(p, { turn: ["echo \"the build's\" > app.txt", "echo 'feat: the app' > .hench-commit-msg.txt"] });
    await pidOf(p, "hook", run);

    run.kill("SIGTERM");
    await run.ended;

    expect(p.head()).toBe(p.read(".git/persons").trim());
    expect(p.git("show", "--name-only", "--format=", "HEAD").trim()).toBe("keep.txt");
  });

  // `script` holds the terminal's other end, so killing it closes the terminal, as closing the window does.
  it.skipIf(!hasTerminal()).each(["the plan before the build", "the build's work"])(
    "a terminal that closes stops the git that commits %s, and the files are as they were",
    async (what) => {
      leaveFiles();
      if (what === "the plan before the build") leavePlanFile();
      const head = p.head();
      p.hook("pre-commit", ...SWEEPING);
      const window = openTerminal(p, ["echo \"the build's\" > app.txt", "echo 'feat: the app' > .hench-commit-msg.txt"]);
      const hook = await pidOf(p, "hook", window);
      const hench = parseInt(locks()[0]!, 10);

      window.close();
      await vi.waitFor(() => expect(isAlive(hench)).toBe(false), { timeout: 30_000, interval: 50 });

      expect(isAlive(hook)).toBe(false);
      expect(p.committedSince(head).filter((path) => /keep|other|notes|secret/.test(path))).toEqual([]);
      expect(p.staged()).toEqual(["keep.txt"]);
      expect([p.read("other.txt"), p.copies()]).toEqual(["the person's edit\n", []]);
      expect(locks()).toEqual([]);
    },
  );

  it.skipIf(!hasTerminal())("a terminal that closes at a question ends the build like any other stop", async () => {
    leaveFiles();
    const head = p.head();
    const window = openTerminal(p, ["echo \"the build's\" > app.txt", "git add app.txt"], "--approve-diff");
    await vi.waitFor(() => expect(window.output()).toContain("Approve these changes?"), { timeout: 30_000, interval: 50 });

    window.close();
    const hench = await pidOf(p, "closed", window);
    // Asked twice, so it does not wait half a minute for an answer first.
    for (const after of [0, 150]) setTimeout(() => { if (isAlive(hench)) process.kill(hench, "SIGTERM"); }, after);
    await vi.waitFor(() => expect(isAlive(hench)).toBe(false), { timeout: 30_000, interval: 50 });

    expect([p.copies(), p.staged(), p.head(), locks()]).toEqual([[], ["keep.txt"], head, []]);
  });

  /** A hook that keeps the person's files away for as long as it checks. */
  const HIDING = ["cp other.txt .git/held", "git checkout -q HEAD -- other.txt", announce("hook"), "sleep 3", "cp .git/held other.txt"];

  it("one Ctrl-C while it commits the plan names the files that are not as they were, and the copy", async () => {
    leaveFiles();
    leavePlanFile();
    p.hook("pre-commit", ...HIDING);
    const run = startRealRun(p);
    await pidOf(p, "hook", run);

    run.kill("SIGINT");
    const ended = await run.ended;

    expect(ended).not.toEqual({ code: 0, signal: null });
    expect(run.output()).toMatch(/not as they were[^]*other\.txt[^]*n-dx kept a copy of them/);
    expect(p.copies()).toHaveLength(1);
    expect(p.staged()).toEqual(["keep.txt"]);
  });

  it("one Ctrl-C while it commits the plan leaves no copy when every file is as it was", async () => {
    leaveFiles();
    leavePlanFile();
    p.hook("pre-commit", announce("hook"), "sleep 3");
    const run = startRealRun(p);
    await pidOf(p, "hook", run);

    run.kill("SIGINT");
    const ended = await run.ended;

    expect(ended.signal).toBe("SIGINT");
    expect(p.copies()).toEqual([]);
    expect(p.staged()).toEqual(["keep.txt"]);
  });
});

describe.skipIf(process.platform === "win32")("while the hook runs that follows a commit n-dx has made", () => {
  beforeEach(() => {
    leaveFiles();
    p.hook("post-commit", announce("hook"), "sleep 30");
  });
  const isMade = (head: string): void => {
    expect(p.git("rev-list", "--count", `${head}..HEAD`).trim()).toBe("1");
    expect(p.git("status", "--porcelain", "--", ".rex", "app.txt").trim()).toBe("");
    expect([p.copies(), p.staged()]).toEqual([[], ["keep.txt"]]);
  };

  it.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)("%s ends the start, and the plan's commit is not said to have failed", async (signal) => {
    leavePlanFile();
    const head = p.head();
    const run = startRealRun(p);
    await pidOf(p, "hook", run);

    run.kill(signal);
    const ended = await run.ended;

    expect(ended.signal, run.output()).toBe(signal);
    isMade(head);
    expect(run.output()).not.toMatch(/Could not commit|not as they were|has a copy|kept a copy/);
  });

  it.skipIf(!hasTerminal())("a terminal that closes leaves no copy of the plan's files either", async () => {
    leavePlanFile();
    const head = p.head();
    const window = openTerminal(p, []);
    await pidOf(p, "hook", window);
    const hench = parseInt(locks()[0]!, 10);

    window.close();
    await vi.waitFor(() => expect(isAlive(hench)).toBe(false), { timeout: 30_000, interval: 50 });

    isMade(head);
  });

  /** What somebody did with the commit before the signal: it was made, but n-dx may not write it again. */
  const GOES_ON: ReadonlyArray<[string, string[]]> = [
    ["amended it", ["git commit -q --amend --only --no-verify -m 'my words'"]],
    ["made another on top", ["echo mine > mine.txt", "git add mine.txt", "git commit -q --no-verify -m 'my own work' -- mine.txt"]],
  ];
  const thenSlow = (lines: string[]): void => p.hook(
    "post-commit", "[ -e .git/once ] && exit 0", "touch .git/once",
    "(", "unset GIT_INDEX_FILE GIT_DIR GIT_PREFIX GIT_EXEC_PATH", ...lines, ")", announce("hook"), "sleep 30",
  );

  it.each(GOES_ON)("one Ctrl-C does not make n-dx say it could not commit the plan once somebody %s", async (_what, lines) => {
    leavePlanFile();
    thenSlow(lines);
    const run = startRealRun(p);
    await pidOf(p, "hook", run);
    const head = p.head();

    run.kill("SIGINT");
    await run.ended;

    expect([p.head(), p.copies(), p.staged()]).toEqual([head, [], ["keep.txt"]]);
    expect(run.output()).not.toMatch(/Could not commit|not as they were|has a copy|kept a copy/);
  });

  it.each(GOES_ON)("nor take back the completion of the build once somebody %s", async (_what, lines) => {
    thenSlow(lines);
    const run = startRealRun(p, { turn: ["echo \"the build's\" > app.txt", "echo 'feat: the app' > .hench-commit-msg.txt"] });
    await pidOf(p, "hook", run);
    const head = p.head();

    run.kill("SIGINT");
    await run.ended;

    expect([p.head(), p.git("status", "--porcelain", "--", ".rex", "app.txt").trim()]).toEqual([head, ""]);
    expect(run.output()).not.toContain("Commit failed");
  });

  it("one Ctrl-C does not take back the completion the build's commit holds", async () => {
    const head = p.head();
    const run = startRealRun(p, { turn: ["echo \"the build's\" > app.txt", "echo 'feat: the app' > .hench-commit-msg.txt"] });
    await pidOf(p, "hook", run);

    run.kill("SIGINT");
    await run.ended;

    isMade(head);
    expect(run.output()).not.toContain("Commit failed");
  });
});

describe.skipIf(process.platform === "win32")("while n-dx takes out of its own commit what a hook put in", () => {
  const THEIRS = /keep|other|notes|secret/;
  const TURN = ["echo \"the build's\" > app.txt", "echo 'feat: the app' > .hench-commit-msg.txt"];
  const ADDING = ["git add keep.txt other.txt notes.txt", "git add -f secret.env"];
  /** A later hook puts them in by amending; where git keeps no reflog, that commit still counts as n-dx's. */
  const PUTS_IN = [
    "[ -e .git/once ] && exit 0", "touch .git/once",
    // An index of its own: what it stages is in the commit and nowhere else.
    'cp "${GIT_INDEX_FILE:-.git/index}" .git/hook-index', "GIT_INDEX_FILE=.git/hook-index; export GIT_INDEX_FILE",
    ...ADDING, "git commit -q --amend --no-edit --no-verify",
  ];
  beforeEach(() => {
    leaveFiles();
    p.git("config", "core.logAllRefUpdates", "false");
    rmSync(join(p.projectDir, ".git/logs"), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  const held = (head: string): string[] => p.committedSince(head).filter((path) => THEIRS.test(path));

  it.each([
    ["the build's work", 1], ["the build's work", 2], ["the plan before the build", 1], ["the plan before the build", 2],
  ] as const)("a signal that ends the git doing it, for %s, does not leave them in (%i Ctrl-C)", async (what, presses) => {
    if (what === "the plan before the build") leavePlanFile();
    const head = p.head();
    p.hook("post-commit", ...PUTS_IN, announce("ready"));
    pauseGitAt(p, "--amend", 1, true);
    const run = startRealRun(p, { turn: TURN });
    for (const name of ["git", "git2"].slice(0, presses)) {
      await pidOf(p, name, run);
      run.kill("SIGINT");
    }
    await run.ended;

    expect(p.git("log", "--format=%s", `${head}..HEAD`).trim(), run.output()).not.toBe("");
    expect(held(head)).toEqual([]);
    expect(p.staged()).toEqual(["keep.txt"]);
    expect(run.output()).not.toMatch(/did not commit them|were committed while/);
  });

  /** Both kinds of stop leave it running: it ignores every signal that can be ignored. */
  const DEAF = [...PUTS_IN, "trap '' INT TERM HUP", announce("ready"), ...Array.from({ length: 30 }, () => "sleep 1")];

  it("a hook that ignores every signal does not use up the time for it", async () => {
    const head = p.head();
    // They are in the commit already when the hook starts to wait.
    p.hook("post-commit", ...DEAF);
    const run = startRealRun(p, { turn: TURN });
    const hook = await pidOf(p, "ready", run);

    run.kill("SIGINT");
    setTimeout(() => run.kill("SIGINT"), 150);
    await run.ended;

    expect(isAlive(hook)).toBe(false);
    expect(held(head), run.output()).toEqual([]);
    expect(p.staged()).toEqual(["keep.txt"]);
    expect(run.output()).not.toMatch(NOT_CLEANED_UP);
  });

  it("when n-dx is ended before that, it says that its last commit can hold files of theirs", async () => {
    const head = p.head();
    p.hook("post-commit", ...DEAF);
    const run = startRealRun(p, { turn: TURN });
    await pidOf(p, "ready", run);

    for (const after of [0, 150, 300]) setTimeout(() => run.kill("SIGINT"), after);
    await run.ended;

    expect(held(head)).not.toEqual([]);
    expect(run.output()).toMatch(NOT_CLEANED_UP);
    expect(run.output()).toMatch(/last commit can hold files of yours[^]*before you share it/);
  });

  it("one Ctrl-C while it looks at the commit before git makes it leaves no commit that holds them", async () => {
    const head = p.head();
    p.hook("pre-commit", ...ADDING, announce("ready"));
    pauseGitAt(p, "--index-info");
    const run = startRealRun(p, { turn: TURN });
    await pidOf(p, "git", run);

    run.kill("SIGINT");
    await run.ended;

    expect(p.head()).toBe(head);
    expect(p.staged()).toEqual(["keep.txt"]);
    expect(p.copies()).toEqual([]);
  });
});
