// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * A disk too full for the copy of a person's unsaved files. The room is the
 * only thing made up here: how much a real disk has left is not a test's to say.
 */

const disk = vi.hoisted(() => ({ left: undefined as number | undefined, full: false }));

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return {
    ...real,
    statfs: async (path: string) => (disk.left === undefined ? real.statfs(path) : { bavail: disk.left, bsize: 1 }),
    copyFile: async (...args: Parameters<typeof real.copyFile>) => {
      if (disk.full) throw Object.assign(new Error(`ENOSPC: no space left on device, copyfile '${String(args[0])}'`), { code: "ENOSPC" });
      return real.copyFile(...args);
    },
  };
});

const CODE = "unsaved-no-room";
let p: KeepUnsavedProject;

beforeEach(async () => {
  p = await setupKeepUnsavedProject();
  p.leaveUnsavedFiles();
});
afterEach(async () => {
  Object.assign(disk, { left: undefined, full: false });
  await p.dispose();
});

const refusals = async () => {
  const { resolveRun } = await import("../../src/cli/commands/run-resolve.js");
  return (await resolveRun(p.projectDir, { task: "task-1", auto: "true", "keep-unsaved": "true" })).refusals;
};

describe("a disk with no room for the copy", () => {
  it("is told before the run, by comparing the room with the size of the files", async () => {
    // "the person's edit\n", "the person's staged edit\n", "the person's notes\n"
    disk.left = 18 + 25 + 19;
    expect((await refusals()).map((r) => r.code)).not.toContain(CODE);

    disk.left -= 1;
    const refusal = (await refusals()).find((r) => r.code === CODE);
    expect(refusal!.message).toMatch(/no room for a copy of the unsaved files\.\nNothing was changed\.$/);
    expect(refusal!.files).toBeUndefined();
    expect(existsSync(p.copiesDir())).toBe(false);
  });

  it("does not count a file git was told to ignore, of which no copy is made", async () => {
    p.put("large.bin", "x".repeat(1_000));
    p.git("add", "large.bin");
    p.git("commit", "-qm", "large", "--", "large.bin");
    p.git("rm", "-q", "--cached", "large.bin");
    p.put("large.bin", "y".repeat(1_000));
    p.put(".gitignore", `${p.read(".gitignore")}large.bin\n`);
    disk.left = 999;
    expect((await refusals()).map((r) => r.code)).not.toContain(CODE);
  });

  it("is no matter in a folder that is in no git repository, which is what is said", async () => {
    rmSync(join(p.projectDir, ".git"), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    disk.left = 0;
    const codes = (await refusals()).map((r) => r.code);
    expect(codes).toContain("unsaved-no-git");
    expect(codes).not.toContain(CODE);
  });

  it("keeps the run from starting when it fills up during the copy, with a code and no path", async () => {
    disk.full = true;
    const { error, runs } = await p.cmd();

    expect((error as Error & { code?: string }).code).toBe("NDX_CLI_UNSAVED_NO_ROOM");
    expect(error!.message).toMatch(/no room for a copy/);
    expect(error!.message).not.toContain(p.projectDir);
    expect([runs, p.cli.invocations, p.copies()]).toEqual([[], [], []]);
    expect(p.read("other.txt")).toBe("the person's edit\n");
  });
});
