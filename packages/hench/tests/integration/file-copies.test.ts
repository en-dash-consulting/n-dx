/**
 * The quick review's undo: files copied before the fix session are put back
 * byte for byte, modes and links included, whether they were dirty (the task's
 * uncommitted work, a staged edit) or clean (read back from HEAD), and files
 * the session created or deleted are removed or brought back. The index is
 * never written.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyDirtyFiles, restoreFiles } from "../../src/agent/analysis/file-copies.js";
import { collectQuickFixDiff } from "../../src/agent/analysis/quick-review.js";
import { diffDirtyState, snapshotDirtyState } from "../../src/agent/analysis/review-repairs.js";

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
    rmSync(repo, { recursive: true, force: true });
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
    rmSync(at("src/deep"), { recursive: true });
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
});
