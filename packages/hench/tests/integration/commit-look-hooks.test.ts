/**
 * The look at a commit before git makes it, and the project's own hooks around
 * it: with a stand-in for the sandbox, without one, and, where a sandbox works,
 * with the real one.
 */

import { describe, it, expect, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareConfinedHooks, type AfterCommit, type BeforeCommit } from "../../src/guard/git-hooks.js";
import { detectSandboxBackend, exec } from "../../src/prd/llm-gateway.js";
import { execGitMutation } from "../../src/process/git-mutation.js";
import { initGitFixtureRepoSync } from "../helpers/index.js";

const on = { mode: "on" as const, toolNetwork: "none" as const, source: "default" as const };
const off = { mode: "off" as const, toolNetwork: "none" as const, source: "local-config" as const };
const bwrap = { name: "bwrap" as const, available: true };

const made: string[] = [];
function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hench-look-hooks-")));
  made.push(dir);
  return dir;
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf-8" });

/** A repository with these hooks and a staged `work.txt`. */
function repoWithHooks(hooks: Record<string, string>): string {
  const project = tempDir();
  initGitFixtureRepoSync(project);
  mkdirSync(join(project, ".husky"));
  for (const [name, body] of Object.entries(hooks)) {
    writeFileSync(join(project, ".husky", name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(project, ".husky", name), 0o755);
  }
  git(project, "config", "core.hooksPath", ".husky");
  writeFileSync(join(project, "work.txt"), "work\n");
  git(project, "add", "work.txt");
  return project;
}

// The stand-in is a shell script, and a sandbox exists only on macOS and Linux.
describe.skipIf(process.platform === "win32")("a look at a commit before git makes it", () => {
  /** Commits what is staged. The sandbox here is a `bwrap` that only marks what it runs. */
  async function commit(project: string, setting: typeof on | typeof off, beforeCommit?: BeforeCommit, afterCommit?: AfterCommit) {
    const bin = tempDir();
    const standIn = '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nBOXED=boxed; export BOXED\nexec "$@"\n';
    writeFileSync(join(bin, "bwrap"), standIn, { mode: 0o755 });
    const hooks = (await prepareConfinedHooks(project, { setting, backend: bwrap, beforeCommit, afterCommit }))!;
    try {
      return await hooks.answering!(() => exec("git", ["-c", `core.hooksPath=${hooks.hooksPath}`, "commit", "-q", "-m", "x"], {
        cwd: project, timeout: 30_000, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      }));
    } finally {
      hooks.dispose();
    }
  }

  it.each([
    ["in the sandbox", on, "boxed"],
    ["without one", off, "plain"],
  ])("comes after the project's hook, and the other hooks follow, %s", async (_how, setting, kind) => {
    const project = repoWithHooks({
      "pre-commit": 'echo "pre-commit ${BOXED:-plain}" >> order.txt\ngit add order.txt',
      "commit-msg": 'echo "commit-msg ${BOXED:-plain} $1" >> order.txt',
    });
    let seen = "";

    const result = await commit(project, setting, async () => {
      writeFileSync(join(project, "order.txt"), "look\n", { flag: "a" });
      seen = git(project, "diff", "--cached", "--name-only");
    });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(seen).toContain("order.txt");
    expect(readFileSync(join(project, "order.txt"), "utf-8"))
      .toBe(`pre-commit ${kind}\nlook\ncommit-msg ${kind} .git/COMMIT_EDITMSG\n`);
  });

  it("is there without a hook of the project's, and keeps git from committing when it fails", async () => {
    const project = repoWithHooks({});
    await expect(commit(project, off, async () => { throw new Error("no look"); })).rejects.toThrow("no look");
    expect(git(project, "diff", "--cached", "--name-only")).toBe("work.txt\n");
  });

  it("does not come when the project's own hook says no", async () => {
    const project = repoWithHooks({ "pre-commit": "exit 3" });
    let looks = 0;
    const result = await commit(project, off, async () => { looks++; });
    expect([result.exitCode, looks]).toEqual([1, 0]);
  });

  it("is refused by the hook itself when the process that looks is gone", async () => {
    const project = repoWithHooks({});
    const hooks = (await prepareConfinedHooks(project, { setting: off, backend: bwrap, beforeCommit: async () => undefined }))!;
    const copy = join(tempDir(), "pre-commit");
    writeFileSync(copy, readFileSync(join(hooks.hooksPath, "pre-commit")));
    hooks.dispose();

    const result = await exec("sh", [copy], { cwd: project, timeout: 10_000 });

    expect([result.exitCode, result.stderr]).toEqual([1, expect.stringContaining("could not check what this commit would hold")]);
  });

  it.each([
    ["in the sandbox", on, "boxed"],
    ["without one", off, "plain"],
  ])("is followed by what comes after the commit, and then by the project's own post-commit, %s", async (_how, setting, kind) => {
    const project = repoWithHooks({ "post-commit": 'echo "post-commit ${BOXED:-plain}" >> order.txt\necho said\necho said >&2' });
    let said = "";
    const result = await commit(project, setting, undefined, async () => {
      said = git(project, "log", "-1", "--format=%s");
      writeFileSync(join(project, "order.txt"), "after\n", { flag: "a" });
    });
    expect([result.exitCode, result.stdout, result.stderr, said]).toEqual([0, "", "", "x\n"]);
    expect(readFileSync(join(project, "order.txt"), "utf-8")).toBe(`after\npost-commit ${kind}\n`);
  });

  it("throws what failed after the commit, which is there, and the project's hook has run", async () => {
    const project = repoWithHooks({ "post-commit": "echo ran > hook-ran.txt" });
    await expect(commit(project, off, undefined, async () => { throw new Error("not written"); })).rejects.toThrow("not written");
    expect([git(project, "log", "-1", "--format=%s"), existsSync(join(project, "hook-ran.txt"))]).toEqual(["x\n", true]);
  });

  it("does not keep the project's post-commit waiting when it gets no answer", async () => {
    const project = repoWithHooks({ "post-commit": "echo ran > hook-ran.txt" }), ran = join(project, "hook-ran.txt");
    await commit(project, off, undefined, () => vi.waitFor(() => expect(existsSync(ran)).toBe(true), { timeout: 60_000, interval: 50 }));
  }, 90_000);
});

const live = detectSandboxBackend();
describe.skipIf(!live.available)(`a look at a commit with the ${live.name} sandbox on`, () => {
  it("comes after the hook, and there is no commit when it fails", async () => {
    vi.stubEnv("NDX_SANDBOX", "on");
    const project = repoWithHooks({ "pre-commit": "echo ran > hook-ran.txt" });
    const commit = (beforeCommit: BeforeCommit): Promise<void> =>
      execGitMutation(project, ["commit", "-q", "-m", "looked at"], 30_000, undefined, { beforeCommit });

    await expect(commit(async () => { throw new Error("no look"); })).rejects.toThrow("no look");
    expect(git(project, "diff", "--cached", "--name-only")).toBe("work.txt\n");

    rmSync(join(project, "hook-ran.txt"));
    let hadRun = false;
    await commit(async () => { hadRun = existsSync(join(project, "hook-ran.txt")); });
    expect([hadRun, git(project, "log", "-1", "--format=%s").trim()]).toEqual([true, "looked at"]);
  });
});
