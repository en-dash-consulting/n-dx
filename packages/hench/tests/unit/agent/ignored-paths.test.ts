import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { walkIgnoredFolders } from "../../../src/agent/analysis/ignored-paths.js";

/** The walk of the folders git ignores as a whole: what it records, and when it stops. */
describe("walkIgnoredFolders", () => {
  let root: string;
  const put = (...paths: string[]): void => {
    for (const path of paths) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), "");
    }
  };
  const walk = async (folders: string[], bounds?: { perFolder: number; total: number }) => {
    const { files, whole, repositories } = await walkIgnoredFolders(root, folders, bounds);
    return { files: [...files].sort(), whole: [...whole].sort(), repositories: [...repositories] };
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "hench-ignored-walk-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it("records files at every depth, and nothing for an empty folder", async () => {
    put("a/x", "a/deep/er/y", "b/z");
    mkdirSync(join(root, "a/empty"));
    mkdirSync(join(root, "c"));
    expect(await walk(["a/", "b/", "c/"])).toEqual({ files: ["a/deep/er/y", "a/x", "b/z"], whole: [], repositories: [] });
  });

  // Creating a link needs a privilege on Windows.
  it.skipIf(process.platform === "win32")("records a link as a file and never follows it", async () => {
    put("outside/secret", "a/x");
    symlinkSync(join(root, "outside"), join(root, "a/folder"));
    symlinkSync(join(root, "a"), join(root, "a/loop"));
    symlinkSync("nowhere", join(root, "a/dangling"));
    expect(await walk(["a/"])).toEqual({ files: ["a/dangling", "a/folder", "a/loop", "a/x"], whole: [], repositories: [] });
  });

  it("covers a folder that is gone as a whole", async () => {
    expect(await walk(["gone/"])).toEqual({ files: [], whole: ["gone/"], repositories: [] });
  });

  // Windows has no such mode, and root reads everything.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("covers only the unreadable folder as a whole", async () => {
    put("a/x", "a/locked/y");
    chmodSync(join(root, "a/locked"), 0o000);
    try {
      expect(await walk(["a/"])).toEqual({ files: ["a/x"], whole: ["a/locked/"], repositories: [] });
    } finally {
      chmodSync(join(root, "a/locked"), 0o755);
    }
  });

  it("covers a nested repository as a whole, also one linked by a `.git` file", async () => {
    put("a/x", "a/repo/.git/HEAD", "a/repo/y", "a/worktree/.git", "a/worktree/z");
    expect(await walk(["a/"])).toEqual({
      files: ["a/x"], whole: ["a/repo/", "a/worktree/"], repositories: ["a/repo/", "a/worktree/"],
    });
  });

  it("covers a folder past its bound as a whole, and counts its folders too", async () => {
    put("big/1", "big/2", "big/deep/3", "small/1", "small/2", "small/3");
    expect(await walk(["big/", "small/"], { perFolder: 3, total: 100 }))
      .toEqual({ files: ["small/1", "small/2", "small/3"], whole: ["big/"], repositories: [] });
  });

  it("covers what is left as a whole past the total, large folders before small ones", async () => {
    put("big/1/2/3/x", "big/1/2/3/y", "small/x", "small/y");
    expect(await walk(["big/", "small/"], { perFolder: 100, total: 4 }))
      .toEqual({ files: ["small/x", "small/y"], whole: ["big/"], repositories: [] });
  });

  it("charges the total no more than one folder's bound for a flat large folder", async () => {
    put(...Array.from({ length: 30 }, (_, i) => `flat/${i}`), "small/deep/x");
    expect(await walk(["flat/", "small/"], { perFolder: 5, total: 10 }))
      .toEqual({ files: ["small/deep/x"], whole: ["flat/"], repositories: [] });
  });
});
