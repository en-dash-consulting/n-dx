/**
 * The quick review's undo: files copied before the fix session are put back
 * byte for byte, modes and links included, whether they were dirty (the task's
 * uncommitted work, a staged edit) or clean (read back from HEAD), and files
 * the session created or deleted are removed or brought back. The index is
 * written only where the session staged something.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changedIndexPaths, copyDirtyFiles, hashFiles, readIndex, restoreFiles, restoreIndex } from "../../src/agent/analysis/file-copies.js";
import { collectQuickFixDiff, writeQuickUndonePatch } from "../../src/agent/analysis/quick-review.js";
import { readIgnored } from "../../src/agent/analysis/ignored-paths.js";
import { diffDirtyState, readHead, snapshotDirtyState } from "../../src/agent/analysis/review-repairs.js";

const BINARY = Buffer.from([0, 255, 1, 254, 0x80, 0x0a, 0x0d]);

describe("file copies and restore", () => {
  let repo: string;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf-8" });
  const at = (path: string) => join(repo, path);

  /** Each path as git would see it: bytes, executable bit, link target, or absent. */
  const state = (paths: string[]) => paths.map((path) => {
    try {
      const entry = lstatSync(at(path));
      if (entry.isSymbolicLink()) return [path, `link:${readlinkSync(at(path))}`];
      return [path, readFileSync(at(path)).toString("base64"), (entry.mode & 0o111) !== 0];
    } catch {
      return [path, "absent"];
    }
  });

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "hench-file-copies-"));
    git("init", "-q");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    git("config", "commit.gpgsign", "false");
    mkdirSync(at("src/deep"), { recursive: true });
    writeFileSync(at("src/clean.ts"), "export const clean = 1;\n");
    writeFileSync(at("src/deep/gone.ts"), "gone\n");
    writeFileSync(at("run.sh"), "#!/bin/sh\necho hi\n");
    chmodSync(at("run.sh"), 0o755);
    writeFileSync(at("blob.bin"), BINARY);
    writeFileSync(at("staged.ts"), "base\n");
    symlinkSync("src/clean.ts", at("link"));
    git("add", "-A");
    git("commit", "-qm", "base");
    // The task's work, not committed: one staged edit, one new file.
    writeFileSync(at("staged.ts"), "task's staged edit\n");
    git("add", "staged.ts");
    writeFileSync(at("src/work.ts"), "export const work = 'task';\n");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("throws instead of reading a tree git cannot report as clean", async () => {
    const snapshot = await snapshotDirtyState(repo);
    writeFileSync(at(".git/index"), "not an index");
    await expect(snapshotDirtyState(repo)).rejects.toThrow(/^git status /);
    rmSync(at(".git"), { recursive: true, maxRetries: 10, retryDelay: 100 });
    await expect(copyDirtyFiles(repo, snapshot)).rejects.toThrow();
  });

  it("tells a branch with no commit from one whose commit cannot be read", async () => {
    expect(await readHead(repo)).toBe(git("rev-parse", "HEAD").trim());
    git("checkout", "-q", "--orphan", "fresh");
    expect(await readHead(repo)).toBeUndefined();
    expect((await copyDirtyFiles(repo, await snapshotDirtyState(repo))).head).toBeUndefined();
    writeFileSync(at(".git/refs/heads/fresh"), "garbage\n");
    await expect(readHead(repo)).rejects.toThrow(/HEAD/);
  });

  it("knows an ignored file and the files in an ignored folder, not one added there later", async () => {
    writeFileSync(at(".gitignore"), "*.log\nbuild/\ndist/\n");
    for (const folder of ["build", "logs", "empty", "dist"]) mkdirSync(at(folder));
    writeFileSync(at("build/x"), "");
    // Decomposed on disk; git on macOS prints it composed.
    writeFileSync(at("build/cafe\u0301"), "");
    writeFileSync(at("logs/a.log"), "");
    const { wasIgnored: ignored } = await readIgnored(repo);
    expect(["build/x", "build/", "build/cafe\u0301", "build/caf\u00e9", "logs/a.log"].filter((path) => !ignored(path))).toEqual([]);
    expect(["build/later", "build", "build/x/y", "logs/a.log/z", "logs/new.ts", "empty/new.ts", "dist/", "dist/new.js", "src/work.ts", "staged.ts"].filter(ignored)).toEqual([]);
  });

  it("does not call a file git tracks ignored, beside ignored files or under a rule", async () => {
    for (const folder of ["build", "all"]) mkdirSync(at(folder));
    const tracked = ["build/kept.js", "all/kept.js", "kept.log"];
    for (const path of [...tracked, "build/private.txt"]) writeFileSync(at(path), "");
    git("add", ...tracked);
    git("commit", "-qm", "tracked builds", "--", ...tracked);
    writeFileSync(at(".gitignore"), "*.log\nbuild/\nall/\n");
    const { wasIgnored: ignored } = await readIgnored(repo);
    expect(tracked.filter(ignored)).toEqual([]);
    expect(ignored("build/private.txt")).toBe(true);
  });

  it("puts back every file a session touched, dirty or clean, created or deleted, and leaves the index alone", async () => {
    const before = await snapshotDirtyState(repo);
    const copies = await copyDirtyFiles(repo, before);
    const all = ["src/clean.ts", "src/deep/gone.ts", "run.sh", "blob.bin", "staged.ts", "link", "src/work.ts", "src/new.ts", "src/made/new.ts"];
    const expected = state(all);
    const index = git("diff", "--cached", "--name-status");

    // The session: edits clean and dirty files, drops an exec bit, replaces a
    // link with a file, deletes a file (and its folder), creates files.
    writeFileSync(at("src/clean.ts"), "broken\n");
    rmSync(at("src/deep"), { recursive: true, maxRetries: 10, retryDelay: 100 });
    chmodSync(at("run.sh"), 0o644);
    writeFileSync(at("blob.bin"), "text now");
    writeFileSync(at("staged.ts"), "fix of the staged edit\n");
    rmSync(at("link"));
    writeFileSync(at("link"), "not a link\n");
    writeFileSync(at("src/work.ts"), "export const work = 'broken';\n");
    writeFileSync(at("src/new.ts"), "new\n");
    mkdirSync(at("src/made"));
    writeFileSync(at("src/made/new.ts"), "new\n");

    const touched = diffDirtyState(before, await snapshotDirtyState(repo));
    expect(touched.sort()).toEqual([...all].sort());
    await restoreFiles(copies, touched);

    expect(state(all)).toEqual(expected);
    expect(git("diff", "--cached", "--name-status")).toBe(index);
    expect(git("show", ":staged.ts")).toBe("task's staged edit\n");
  });

  it("diffs only what changed since the copies: not the task's own uncommitted work, whatever git is configured to print", async () => {
    git("config", "diff.noprefix", "true");
    const copies = await copyDirtyFiles(repo, await snapshotDirtyState(repo));
    writeFileSync(at("staged.ts"), "the fix\n");
    writeFileSync(at("src/new file.ts"), "new\n");
    rmSync(at("src/deep/gone.ts"));
    chmodSync(at("run.sh"), 0o644);
    writeFileSync(at("src/clean.ts"), "export const clean = 2;\n");
    git("commit", "-qm", "the session's commit", "--", "src/clean.ts");
    mkdirSync(at("tests"));
    writeFileSync(at("tests/a.test.ts"), "expect(2)\n");

    const paths = ["staged.ts", "src/new file.ts", "src/deep/gone.ts", "src/clean.ts", "tests/a.test.ts", "src/work.ts"];
    const scope = await collectQuickFixDiff(copies, paths);

    // src/work.ts was touched but ended as it was.
    expect(scope.files).toEqual(["src/clean.ts", "src/deep/gone.ts", "src/new file.ts", "staged.ts", "tests/a.test.ts"]);
    expect(scope.diff).toContain("diff --git a/staged.ts b/staged.ts\n");
    expect(scope.diff).toContain("-task's staged edit\n+the fix\n");
    expect(scope.diff).not.toContain("base");
    expect(scope.diff).toContain("-export const clean = 1;\n+export const clean = 2;\n");
    expect(scope.diff).toMatch(/deleted file mode 100644[\s\S]*-gone\n/);
    // A test the fix changed is shown to the check.
    expect(scope.diff).toContain("+expect(2)\n");

    if (process.platform !== "win32") {
      expect((await collectQuickFixDiff(copies, ["run.sh"])).diff).toMatch(/old mode 100755\nnew mode 100644/);
    }
    const cut = await collectQuickFixDiff(copies, paths, 250);
    expect(cut.omittedFiles.length).toBeGreaterThan(0);
    expect([...cut.files, ...cut.omittedFiles].sort()).toEqual([...scope.files].sort());
  });

  it("reads a clean file back from the HEAD the copies were taken at, after the session committed", async () => {
    const copies = await copyDirtyFiles(repo, await snapshotDirtyState(repo));
    const expected = state(["src/clean.ts"]);
    writeFileSync(at("src/clean.ts"), "broken and committed\n");
    git("commit", "-qm", "the session's commit", "--", "src/clean.ts");

    await restoreFiles(copies, ["src/clean.ts"]);

    expect(state(["src/clean.ts"])).toEqual(expected);
    expect(git("status", "--porcelain", "--", "src/clean.ts")).toBe(" M src/clean.ts\n");
  });

  it("puts back the files and the index after a session staged, unstaged and renamed, and keeps what somebody else staged since", async () => {
    const before = await snapshotDirtyState(repo);
    const copies = await copyDirtyFiles(repo, before);
    const index = await readIndex(copies.root);
    const listed = git("ls-files", "--stage");
    const all = ["src/clean.ts", "src/renamed.ts", "staged.ts", "src/work.ts", "blob.bin", "moved.bin", "src/deep/gone.ts"];
    const expected = state(all);

    git("mv", "src/clean.ts", "src/renamed.ts");
    writeFileSync(at("staged.ts"), "broken\n");
    git("add", "staged.ts", "src/work.ts");
    git("rm", "-q", "--cached", "src/deep/gone.ts");
    // Renamed with the new name only noted, which git reports as an unstaged rename.
    renameSync(at("blob.bin"), at("moved.bin"));
    git("add", "-N", "moved.bin");

    const touched = diffDirtyState(before, await snapshotDirtyState(repo));
    expect(touched).toEqual(expect.arrayContaining(["src/clean.ts", "src/renamed.ts", "staged.ts", "blob.bin", "moved.bin"]));
    const staged = changedIndexPaths(index, await readIndex(copies.root));
    writeFileSync(at("theirs.ts"), "theirs\n");
    git("add", "theirs.ts");

    await restoreFiles(copies, touched);
    await restoreIndex(copies, index, staged);

    expect(state(all)).toEqual(expected);
    expect(git("ls-files", "--stage").split("\n").filter((line) => !line.endsWith("\ttheirs.ts")).join("\n")).toBe(listed);
    expect(git("ls-files", "theirs.ts")).toBe("theirs.ts\n");
  });

  it.each(["with a commit", "on an unborn branch"])("puts a file only announced with git add -N back as announced, and a staged empty one as staged, %s", async (branch) => {
    if (branch === "on an unborn branch") git("checkout", "-q", "--orphan", "fresh");
    const announced = ["new.ts", "later gone.ts", "[x]*.ts", "src/clean.ts"];
    for (const path of ["empty.ts", "[x]*.ts", "new.ts", "later gone.ts"]) writeFileSync(at(path), "");
    git("add", "empty.ts");
    git("rm", "-q", "--cached", "src/clean.ts");
    for (const path of announced) git("--literal-pathspecs", "add", "-N", "--", path);
    const index = await readIndex(repo);
    const listed = git("ls-files", "--stage");
    const staged = git("diff", "--cached", "--name-status");

    for (const path of announced) writeFileSync(at(path), "filled\n");
    writeFileSync(at("empty.ts"), "filled\n");
    git("add", "-A");
    rmSync(at("later gone.ts"));
    const changed = changedIndexPaths(index, await readIndex(repo)).filter((path) => path !== "src/work.ts");
    expect(changed.sort()).toEqual([...announced, "empty.ts"].sort());
    git("rm", "-q", "--cached", "src/work.ts");
    await restoreIndex({ root: repo, head: await readHead(repo) }, index, changed);

    expect(git("ls-files", "--stage")).toBe(listed);
    expect(git("diff", "--cached", "--name-status")).toBe(staged);
    expect(changedIndexPaths(index, await readIndex(repo))).toEqual([]);
    expect(staged).toContain("A\tempty.ts");
    expect(staged).not.toContain("new.ts");
    expect(readFileSync(at("new.ts"), "utf-8")).toBe("filled\n");
  });

  it("tells an announced file from an empty one staged since", async () => {
    writeFileSync(at("new.ts"), "");
    git("add", "-N", "new.ts");
    const index = await readIndex(repo);
    git("add", "new.ts");
    expect(changedIndexPaths(index, await readIndex(repo))).toEqual(["new.ts"]);
  });

  it("restores a file replaced by a folder and a folder replaced by a file, committed or not", async () => {
    // Uncommitted ones of the task's own.
    writeFileSync(at("plain"), "task's file\n");
    mkdirSync(at("dir"));
    writeFileSync(at("dir/a.ts"), "a\n");
    const before = await snapshotDirtyState(repo);
    const copies = await copyDirtyFiles(repo, before);
    const all = ["staged.ts", "run.sh", "plain", "src/deep/gone.ts", "dir/a.ts"];
    const expected = state(all);
    const status = git("status", "--porcelain", "--untracked-files=all");

    for (const file of ["staged.ts", "run.sh", "plain"]) {
      rmSync(at(file));
      mkdirSync(at(`${file}/inner`), { recursive: true });
      writeFileSync(at(`${file}/inner/x.ts`), "x\n");
    }
    for (const folder of ["src/deep", "dir"]) {
      rmSync(at(folder), { recursive: true, maxRetries: 10, retryDelay: 100 });
      writeFileSync(at(folder), "a file now\n");
    }

    const touched = diffDirtyState(before, await snapshotDirtyState(repo));
    // The check can still be shown it.
    expect((await collectQuickFixDiff(copies, touched)).files).toEqual(expect.arrayContaining(["dir", "dir/a.ts", "plain", "plain/inner/x.ts"]));
    await restoreFiles(copies, touched);

    expect(state(all)).toEqual(expected);
    expect(git("status", "--porcelain", "--untracked-files=all")).toBe(status);
  });

  it.skipIf(process.platform === "win32")("removes nothing through a link that took a folder's place", async () => {
    mkdirSync(at("other"));
    writeFileSync(at("other/gone.ts"), "another file of the same name\n");
    const before = await snapshotDirtyState(repo);
    const copies = await copyDirtyFiles(repo, before);
    rmSync(at("src/deep"), { recursive: true, maxRetries: 10, retryDelay: 100 });
    symlinkSync("../other", at("src/deep"));

    await restoreFiles(copies, diffDirtyState(before, await snapshotDirtyState(repo)));

    expect(readFileSync(at("other/gone.ts"), "utf-8")).toBe("another file of the same name\n");
    expect(readFileSync(at("src/deep/gone.ts"), "utf-8")).toBe("gone\n");
  });

  it("saves a patch of the files as they are now, later edits and undecodable bytes included, that applies again", async () => {
    const copies = await copyDirtyFiles(repo, await snapshotDirtyState(repo));
    const henchDir = at(".hench");
    const paths = ["staged.ts", "blob.bin", "src/new.ts", "latin.txt"];
    expect(await writeQuickUndonePatch(henchDir, "run-1", copies, paths)).toBeUndefined();

    writeFileSync(at("staged.ts"), "the fix\n");
    writeFileSync(at("blob.bin"), Buffer.from([0, 9, 9]));
    writeFileSync(at("src/new.ts"), "new\n");
    writeFileSync(at("latin.txt"), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
    const fixed = await hashFiles(repo, paths);
    writeFileSync(at("staged.ts"), "the fix\nsomebody's later edit\n");
    expect(await hashFiles(repo, paths)).not.toBe(fixed);
    const now = state(paths);

    const patch = await writeQuickUndonePatch(henchDir, "run-1", copies, paths);
    expect(patch).toBe(join(henchDir, "reviews", "run-1-quick-undone.patch"));
    expect(readFileSync(patch!, "latin1")).toContain("+somebody's later edit\n");

    await restoreFiles(copies, paths);
    git("apply", patch!);
    expect(state(paths)).toEqual(now);
  });

  it("refuses to put back a repository made inside this one, and removes nothing", async () => {
    const copies = await copyDirtyFiles(repo, await snapshotDirtyState(repo));
    mkdirSync(at("inner"));
    execFileSync("git", ["init", "-q"], { cwd: at("inner") });
    writeFileSync(at("inner/a.ts"), "a\n");
    await expect(restoreFiles(copies, ["src/work.ts", "inner/"])).rejects.toThrow(/inner\/ is a repository of its own/);
    expect(readFileSync(at("inner/a.ts"), "utf-8")).toBe("a\n");
  });
});
