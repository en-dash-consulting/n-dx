// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { utimes } from "node:fs/promises";
import { join } from "node:path";
import { detectSandboxBackend } from "../../src/prd/llm-gateway.js";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * Around a commit of a `--keep-unsaved` build: git's automatic clean-up, which
 * would take its index for the person's, and a git that was ended after it had
 * made the commit.
 */

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject("hench-clean-up-"); });
afterEach(async () => { await p.dispose(); });

const MESSAGE = ".hench-commit-msg.txt";
const CLEAN_UP = /maintenance run|gc --auto/;
const THREE_WEEKS_MS = 21 * 24 * 60 * 60 * 1000;

/** Enough loose objects that git wants to clean up after the next commit. */
function makeCleanUpDue(): void {
  p.git("config", "gc.auto", "1");
  p.git("config", "gc.autoDetach", "false");
  const paths = Array.from({ length: 1_500 }, (_, i) => `.git/small/${i}`);
  for (const path of paths) p.put(path, `${path}\n`);
  execFileSync("git", ["hash-object", "-w", "--stdin-paths"], { cwd: p.projectDir, input: paths.join("\n"), stdio: "pipe" });
}

/** The version of `keep.txt` the person staged three weeks ago is nowhere but in git by now. */
async function ageStaged(): Promise<void> {
  const object = p.git("rev-parse", ":keep.txt").trim();
  p.put("keep.txt", "edited further\n");
  const old = new Date(Date.now() - THREE_WEEKS_MS);
  await utimes(join(p.projectDir, ".git/objects", object.slice(0, 2), object.slice(2)), old, old);
}

/** The build's work is staged beside the person's files; gives back what was unsaved before. */
async function stageWork() {
  p.leaveUnsavedFiles();
  const unsavedBefore = await p.start();
  p.put("app.txt", "the run's change\n");
  p.git("add", "app.txt");
  p.put(MESSAGE, "feat: the app\n");
  return unsavedBefore;
}

/** What git says it starts while `work` runs, its hooks' git commands included. */
async function traceOf(work: () => Promise<void>): Promise<string> {
  p.put(".git/trace", "");
  vi.stubEnv("GIT_TRACE", join(p.projectDir, ".git/trace"));
  try {
    await work();
  } finally {
    vi.stubEnv("GIT_TRACE", undefined);
  }
  return p.read(".git/trace");
}

const commitStagedWork = async (unsavedBefore: Awaited<ReturnType<typeof stageWork>>): Promise<void> =>
  (await import("../../src/process/unsaved-commits.js")).commitStagedWork(p.projectDir, MESSAGE, unsavedBefore);

describe("git's automatic clean-up", () => {
  const isSandboxed = detectSandboxBackend().available;

  describe.each([["off"], ["on"]])("with the sandbox around hooks %s", (sandbox) => {
    it.skipIf(sandbox === "on" && !isSandboxed).each([["pre-commit"], ["post-commit"]])(
      "does not start for a commit from an index of its own, nor from its %s hook", async (hook) => {
        vi.stubEnv("NDX_SANDBOX", sandbox);
        if (sandbox === "on") {
          // The suite's own git settings are in a file a confined hook may not read.
          vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
          p.git("config", "user.name", "Pat");
          p.git("config", "user.email", "pat@example.com");
        }
        const unsavedBefore = await stageWork();
        p.git("clone", "-q", "--bare", ".", ".git/copy.git");
        p.hook(hook, "git fetch -q .git/copy.git && echo fetched >> .git/fetched");
        makeCleanUpDue();

        const own = await traceOf(() => commitStagedWork(unsavedBefore));

        expect(p.git("show", "HEAD:app.txt")).toBe("the run's change\n");
        expect(p.read(".git/fetched")).toBe("fetched\n");
        expect(own).toContain("git fetch");
        expect(own).not.toMatch(CLEAN_UP);

        // With the real index git may, and the trace shows it.
        const { execGitMutation } = await import("../../src/process/git-mutation.js");
        const plain = await traceOf(() => execGitMutation(p.projectDir, ["commit", "-q", "--allow-empty", "-m", "plain"], 60_000));
        expect(plain).toMatch(CLEAN_UP);
        await p.end();
      },
    );
  });

  it("leaves a version that is only staged, also an old one", async () => {
    p.leaveUnsavedFiles();
    await ageStaged();
    makeCleanUpDue();
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.git("show", ":keep.txt")).toBe("the person's staged edit\n");
    p.git("commit", "-qm", "my own work");
    expect(p.git("show", "HEAD:keep.txt")).toBe("the person's staged edit\n");
  });

  it.each([
    ["pre-commit", "git gc -q"], ["post-commit", "git gc -q"],
    ["pre-commit", "git maintenance run"], ["post-commit", "git maintenance run"],
  ])("leaves such a version too when a %s hook asks for it with `%s`", async (hook, command) => {
    const unsavedBefore = await stageWork();
    await ageStaged();
    p.hook(hook, `${command} && echo cleaned >> .git/cleaned`);

    await commitStagedWork(unsavedBefore);

    expect(p.read(".git/cleaned")).toBe("cleaned\n");
    expect(p.git("show", ":keep.txt")).toBe("the person's staged edit\n");
    await p.end();
  });

  it("is turned off beside what the caller set for git, which counts for git and its hooks", async () => {
    const unsavedBefore = await stageWork();
    p.hook("pre-commit", "git config user.name > .git/seen", "git config gc.auto >> .git/seen");
    vi.stubEnv("GIT_CONFIG_PARAMETERS", "'user.name=Somebody O'\\''Else'");

    await commitStagedWork(unsavedBefore);

    expect(p.read(".git/seen")).toBe("Somebody O'Else\n0\n");
    expect(p.git("cat-file", "commit", "HEAD")).toMatch(/^committer Somebody O'Else </m);
    await p.end();
  });
});

describe("a commit git has made before it was ended", () => {
  const PRINTS_A_LOT = "yes 'a long line of a hook' | head -c 1500000";
  const made = (from: string): string[] =>
    p.git("log", "--format=%s", `${from}..HEAD`).split("\n").filter((subject) => subject === "feat: the app");

  it("counts when a hook after it printed too much", async () => {
    p.leaveUnsavedFiles();
    const from = p.head();
    p.hook("pre-commit", "echo formatted > app.txt", "git add app.txt");
    p.hook("post-commit", PRINTS_A_LOT);
    // The agent staged a version that only the index holds, which the build's own takes the place of.
    p.cli.script(p.agent(() => {
      p.put("app.txt", "staged in between\n");
      p.git("add", "app.txt");
      p.put("app.txt", "the run's change\n");
    }));

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error?.slice(0, 300)]).toEqual(["completed", undefined]);
    expect(made(from)).toHaveLength(1);
    expect(p.git("show", "HEAD:app.txt")).toBe("formatted\n");
    expect(p.staged()).toEqual(["keep.txt"]);
  });

  it("is not there when a hook before it printed too much", async () => {
    p.leaveUnsavedFiles();
    const from = p.head();
    p.hook("pre-commit", PRINTS_A_LOT);
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(made(from)).toEqual([]);
  });

  it.each([
    ["counts when a signal from elsewhere ended git", true],
    ["is not there when such a signal came first, and that still fails", false],
  ])("%s", async (_what, isMade) => {
    const unsavedBefore = await stageWork();
    const from = p.head();
    const { commitAndSettle } = await import("../../src/process/unsaved-commits.js");

    const commit = commitAndSettle(p.projectDir, async () => {
      if (isMade) p.git("commit", "-q", "-m", "feat: the app", "-m", "N-DX-Item: task-1", "--", "app.txt");
      throw Object.assign(new Error("Command was killed with SIGKILL: git commit"), { killed: true, signal: "SIGKILL" });
    }, unsavedBefore);

    if (isMade) await commit;
    else await expect(commit).rejects.toThrow("SIGKILL");
    expect(made(from)).toHaveLength(isMade ? 1 : 0);
    await p.end();
  });
});
