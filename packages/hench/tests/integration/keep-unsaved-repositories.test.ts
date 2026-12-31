// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * `--keep-unsaved` and folders that are git repositories of their own. Their
 * branches, stash and ignored files are on no list the outer repository gives,
 * so the run does not start over an unsaved one.
 */

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject(); });
afterEach(async () => { await p.dispose(); });

const NAMED = /git repositories of their own[^]*\n {2}lib\nNothing was changed\./;

const inLib = (...args: string[]): string =>
  p.git("-C", "lib", "-c", "user.name=Lib", "-c", "user.email=lib@example.com", "-c", "commit.gpgsign=false", ...args);

/** A repository in `lib`, with one commit. */
function makeLib(): void {
  p.put("lib/a.txt", "one\n");
  p.git("init", "-q", "-b", "main", "lib");
  inLib("add", "-A");
  inLib("commit", "-qm", "first");
}

/** The same as a submodule the project has committed. */
function makeSubmodule(): void {
  makeLib();
  const origin = join(p.projectDir, "..", `${p.projectDir.split("/").pop()}-lib`);
  p.cleanup.push(origin);
  p.git("clone", "-q", "--bare", "lib", origin);
  rmSync(join(p.projectDir, "lib"), { recursive: true });
  p.git("-c", "protocol.file.allow=always", "submodule", "--quiet", "add", origin, "lib");
  p.git("commit", "-qm", "a library");
}

/** The start is refused, says so in `--resolve` too, and has touched nothing. */
async function expectRefused(): Promise<void> {
  const before = [p.head(), p.git("status", "--porcelain=v2", "--untracked-files=all")];
  const { resolveRun } = await import("../../src/cli/commands/run-resolve.js");
  const { refusals } = await resolveRun(p.projectDir, { task: "task-1", auto: "true", "keep-unsaved": "true" });

  const { error, runs } = await p.cmd();

  expect(error?.message).toMatch(NAMED);
  expect(refusals.find((refusal) => refusal.code === "unsaved-repository")).toMatchObject({ message: error!.message, files: ["lib"] });
  expect([runs, p.cli.invocations, p.copies()]).toEqual([[], [], []]);
  expect([p.head(), p.git("status", "--porcelain=v2", "--untracked-files=all")]).toEqual(before);
}

describe("a run with --keep-unsaved does not start", () => {
  it("over an untracked repository, with or without a commit", async () => {
    p.leaveUnsavedFiles();
    p.git("init", "-q", "lib");
    await expectRefused();
    makeLib();
    await expectRefused();
  });

  it("over a submodule that moved, was just added or was removed", async () => {
    makeSubmodule();
    inLib("commit", "-q", "--allow-empty", "-m", "second");
    await expectRefused();
    inLib("reset", "-q", "--hard", "HEAD~1");
    p.git("rm", "-q", "--cached", "lib");
    await expectRefused();
  });

  it("over a submodule with unsaved files, also when its settings hide them", async () => {
    makeSubmodule();
    p.put("lib/a.txt", "edited\n");
    await expectRefused();
    p.git("config", "submodule.lib.ignore", "all");
    await expectRefused();
  });
});

describe("a run with --keep-unsaved starts", () => {
  it("beside a submodule with nothing unsaved in it", async () => {
    makeSubmodule();
    p.leaveUnsavedFiles();
    p.cli.script(p.agent());

    const { error, runs } = await p.cmd();

    expect(error).toBeUndefined();
    expect(runs.map((run) => [run.status, run.error])).toEqual([["completed", undefined]]);
  });

  it("and what stands in a file's place then, a repository included, is kept whole when the file is put back", async () => {
    p.leaveUnsavedFiles();
    p.cli.script(p.agent(() => {
      p.remove("notes.txt");
      mkdirSync(join(p.projectDir, "notes.txt"));
      execFileSync("git", ["init", "-q"], { cwd: join(p.projectDir, "notes.txt") });
      p.put("notes.txt/.gitignore", "ignored.txt\n");
      p.put("notes.txt/ignored.txt", "the build's\n");
    }));
    const { runs } = await p.cmd();
    expect(runs.at(-1)!.unsavedTouched).toEqual(["notes.txt"]);

    const { cmdUnsaved } = await import("../../src/cli/commands/unsaved.js");
    await cmdUnsaved(["put-back", p.projectDir], { format: "json" });

    expect(p.read("notes.txt")).toBe("the person's notes\n");
    const kept = join(p.copiesDir(), runs[0]!.id, "replaced", "1", "in-the-way", "notes.txt");
    expect(readFileSync(join(kept, "ignored.txt"), "utf-8")).toBe("the build's\n");
    expect(existsSync(join(kept, ".git", "HEAD"))).toBe(true);
  });
});
