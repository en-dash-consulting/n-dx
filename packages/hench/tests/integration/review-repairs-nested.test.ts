/**
 * Repairs (the review pass's, the quick review fix's) in a project nested
 * inside its repository. `git status --porcelain` names files from the
 * repository root whatever the cwd, so the snapshot has to read them from the
 * root, and the commit has to hand git root-anchored pathspecs: read from the
 * nested project, `apps/example/src/feature.ts` names a file that does not
 * exist.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  commitReviewRepairs,
  diffDirtyState,
  repairPathspecs,
  snapshotDirtyState,
} from "../../src/agent/analysis/review-repairs.js";

describe("review repairs in a nested project", () => {
  let repo: string;
  let project: string;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf-8" });

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "hench-nested-repairs-"));
    project = join(repo, "apps", "example");
    mkdirSync(join(project, "src"), { recursive: true });
    writeFileSync(join(project, "src", "feature.ts"), "export const feature = 'a';\n", "utf-8");
    writeFileSync(join(project, "old.ts"), "old\n", "utf-8");
    git("init", "-q");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    git("config", "commit.gpgsign", "false");
    git("add", "-A");
    git("commit", "-qm", "base");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it("sees an edit to a file of the nested project, by its repository path", async () => {
    const before = await snapshotDirtyState(project);
    writeFileSync(join(project, "src", "feature.ts"), "export const feature = 1;\n", "utf-8");
    const after = await snapshotDirtyState(project);

    expect(diffDirtyState(before, after)).toEqual(["apps/example/src/feature.ts"]);
  });

  it("tells a second edit to an already-dirty file apart from no edit", async () => {
    writeFileSync(join(project, "src", "feature.ts"), "export const feature = 1;\n", "utf-8");
    const before = await snapshotDirtyState(project);
    expect(diffDirtyState(before, await snapshotDirtyState(project))).toEqual([]);
    writeFileSync(join(project, "src", "feature.ts"), "export const feature = 2;\n", "utf-8");
    expect(diffDirtyState(before, await snapshotDirtyState(project))).toEqual(["apps/example/src/feature.ts"]);
  });

  // Windows has no execute bit for chmod to set, and git there runs with core.fileMode off.
  it.skipIf(process.platform === "win32")("sees a mode-only edit to an already-dirty file, unless core.fileMode is off", async () => {
    const script = join(project, "check.sh");
    writeFileSync(script, "#!/bin/sh\necho old\n", "utf-8");
    git("add", "-A");
    git("commit", "-qm", "script");
    writeFileSync(script, "#!/bin/sh\necho new\n", "utf-8");

    // Only the owner's bit is the one git records: group execute alone is still 100644.
    chmodSync(script, 0o654);
    const before = await snapshotDirtyState(project);
    chmodSync(script, 0o754);
    expect(diffDirtyState(before, await snapshotDirtyState(project))).toEqual(["apps/example/check.sh"]);

    git("config", "core.fileMode", "false");
    chmodSync(script, 0o644);
    const quiet = await snapshotDirtyState(project);
    chmodSync(script, 0o755);
    expect(diffDirtyState(quiet, await snapshotDirtyState(project))).toEqual([]);
  });

  it("commits an edit, a tracked deletion and a new file from inside the nested project", async () => {
    writeFileSync(join(project, "src", "feature.ts"), "export const feature = 1;\n", "utf-8");
    rmSync(join(project, "old.ts"));
    writeFileSync(join(project, "src", "new.ts"), "new\n", "utf-8");

    const sha = await commitReviewRepairs(project, {
      paths: ["apps/example/src/feature.ts", "apps/example/old.ts", "apps/example/src/new.ts"],
      runId: "run-1",
      taskId: "task-1",
      trailer: "Co-Authored-By: t <t@example.com>",
    });

    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(git("show", "--name-only", "--format=", sha!).trim().split("\n").sort()).toEqual([
      "apps/example/old.ts", "apps/example/src/feature.ts", "apps/example/src/new.ts",
    ]);
    expect(git("status", "--porcelain")).toBe("");
  });

  it("leaves out a removed file git never tracked, keeping a tracked deletion", async () => {
    rmSync(join(project, "old.ts"));
    writeFileSync(join(project, "src", "feature.ts"), "export const feature = 1;\n", "utf-8");

    const specs = await repairPathspecs(project, [
      "apps/example/old.ts", "apps/example/src/feature.ts", "apps/example/debug.ts",
    ]);
    expect(specs.add).toEqual([":(top,literal)apps/example/old.ts", ":(top,literal)apps/example/src/feature.ts"]);
    expect(specs.commit).toEqual(specs.add);

    const sha = await commitReviewRepairs(project, {
      paths: ["apps/example/src/feature.ts", "apps/example/debug.ts"],
      runId: "run-1",
      taskId: "task-1",
      trailer: "Co-Authored-By: t <t@example.com>",
    });
    expect(git("show", "--name-only", "--format=", sha!).trim()).toBe("apps/example/src/feature.ts");
  });

  // Creating a symlink on Windows needs a privilege CI runners may lack.
  it.skipIf(process.platform === "win32")("sees and commits a new symlink whose target does not exist", async () => {
    const before = await snapshotDirtyState(project);
    symlinkSync("generated/output", join(project, "current"));
    const changed = diffDirtyState(before, await snapshotDirtyState(project));
    expect(changed).toEqual(["apps/example/current"]);

    const sha = await commitReviewRepairs(project, {
      paths: changed,
      runId: "run-1",
      taskId: "task-1",
      trailer: "Co-Authored-By: t <t@example.com>",
    });
    expect(git("show", "--name-only", "--format=", sha!).trim()).toBe("apps/example/current");
    expect(git("status", "--porcelain")).toBe("");
  });

  // A symlink's target is bytes; Windows cannot hold these targets.
  it.skipIf(process.platform === "win32")("tells apart symlink targets that are distinct invalid UTF-8", async () => {
    const link = join(project, "current");
    symlinkSync(Buffer.from([0xff]), link);
    const before = await snapshotDirtyState(project);
    rmSync(link);
    symlinkSync(Buffer.from([0xfe]), link);
    expect(diffDirtyState(before, await snapshotDirtyState(project))).toEqual(["apps/example/current"]);
  });

  it.skipIf(process.platform === "win32")("refuses a repair whose path would sweep in a deletion staged beneath it", async () => {
    mkdirSync(join(project, "assets"));
    writeFileSync(join(project, "assets", "operator.txt"), "operator\n", "utf-8");
    git("add", "-A");
    git("commit", "-qm", "assets");
    // The operator stages the deletion; a repair then puts a symlink where the directory was.
    git("rm", "-q", "apps/example/assets/operator.txt");
    symlinkSync("generated/output", join(project, "assets"));

    await expect(commitReviewRepairs(project, {
      paths: ["apps/example/assets"],
      runId: "run-1",
      taskId: "task-1",
      trailer: "Co-Authored-By: t <t@example.com>",
    })).rejects.toThrow(/would also take these paths beneath them: apps\/example\/assets\/operator\.txt/);
    expect(git("log", "-1", "--format=%s").trim()).toBe("assets");
    expect(git("diff", "--cached", "--name-status")).toBe("D\tapps/example/assets/operator.txt\n");
  });

  it.skipIf(process.platform === "win32")("refuses a repair whose path would sweep in an unstaged deletion beneath it", async () => {
    mkdirSync(join(project, "assets"));
    writeFileSync(join(project, "assets", "operator.txt"), "operator\n", "utf-8");
    git("add", "-A");
    git("commit", "-qm", "assets");
    // The operator deleted the file without staging it; a repair then puts a symlink there.
    rmSync(join(project, "assets"), { recursive: true });
    symlinkSync("generated/output", join(project, "assets"));

    await expect(commitReviewRepairs(project, {
      paths: ["apps/example/assets"],
      runId: "run-1",
      taskId: "task-1",
      trailer: "Co-Authored-By: t <t@example.com>",
    })).rejects.toThrow(/would also take these paths beneath them: apps\/example\/assets\/operator\.txt/);
    expect(git("log", "-1", "--format=%s").trim()).toBe("assets");
    expect(git("diff", "--cached", "--name-status")).toBe("");
  });

  it("commits a deletion already staged, which is only in HEAD", async () => {
    git("rm", "-q", "apps/example/old.ts");
    const specs = await repairPathspecs(project, ["apps/example/old.ts"]);
    expect(specs).toEqual({ add: [], commit: [":(top,literal)apps/example/old.ts"] });

    const sha = await commitReviewRepairs(project, {
      paths: ["apps/example/old.ts"],
      runId: "run-1",
      taskId: "task-1",
      trailer: "Co-Authored-By: t <t@example.com>",
    });
    expect(git("show", "--name-only", "--format=", sha!).trim()).toBe("apps/example/old.ts");
  });
});
