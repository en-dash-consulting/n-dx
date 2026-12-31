import { describe, it, expect, vi } from "vitest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { cleanupProjectDir } from "../../helpers/index.js";

/**
 * cleanupProjectDir is the shared teardown for every suite that builds a temp
 * project, so its contract is worth asserting directly rather than inferring
 * from whichever suite happens to fail.
 *
 * The Windows-specific hazard: a directory cannot be removed while any process
 * holds a handle inside it, and a handle belonging to a just-terminated child is
 * not necessarily released by the time teardown runs. POSIX allows unlinking an
 * open file, so on Linux/macOS these cases pass either way — they only have
 * teeth on Windows.
 */
describe("cleanupProjectDir", () => {
  it("removes the directory and its contents", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hench-cleanup-plain-"));
    await writeFile(join(dir, "file.txt"), "content", "utf-8");

    await cleanupProjectDir(dir);

    expect(existsSync(dir)).toBe(false);
  });

  it("is a no-op for a directory that is already gone", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hench-cleanup-missing-"));
    await cleanupProjectDir(dir);

    await expect(cleanupProjectDir(dir)).resolves.toBeUndefined();
  });

  it("waits out a child process still holding the directory as its cwd", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hench-cleanup-locked-"));

    // A process's current working directory is the handle that actually blocks
    // rmdir on Windows. A plain open file handle does not: Node opens files with
    // FILE_SHARE_DELETE, so the file can be unlinked while open. Reproducing the
    // real failure therefore means holding the directory as a cwd, which is what
    // every spawned child in these suites does.
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 700)"], {
      cwd: dir,
      stdio: "ignore",
    });
    await new Promise<void>((resolve) => child.once("spawn", () => resolve()));

    // Teardown starts while the child is alive, so the first rmdir attempt fails
    // with EBUSY. This passes only if cleanup retries; a helper that gave up (or
    // swallowed the error) would leave the directory behind.
    await cleanupProjectDir(dir);

    expect(existsSync(dir)).toBe(false);
  });

  it("reports a lock it cannot wait out as a warning, in bounded time", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hench-cleanup-fail-"));

    // The lock is this process's own cwd, not a child's. A child is the realistic
    // case but not a deterministic one — whether it has the directory locked at
    // the instant rmdir runs is a race, and that made this assertion flake about
    // one run in ten. Windows never lets a process delete its own cwd, so this
    // holds the lock for exactly as long as the assertion needs it.
    const origin = process.cwd();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      process.chdir(dir);

      // Resolving at all shows teardown gives up in bounded time: an unbounded
      // wait would hang here until the test timeout.
      await expect(cleanupProjectDir(dir)).resolves.toBeUndefined();

      if (process.platform === "win32") {
        // Teardown that cannot succeed must say so, but not fail a test whose
        // verdict is already decided: one warning, naming what was left behind.
        expect(warn).toHaveBeenCalledTimes(1);
        const message = String(warn.mock.calls[0][0]);
        expect(message).toContain(dir);
        expect(message).toMatch(/EBUSY|EPERM|ENOTEMPTY/);
        expect(existsSync(dir)).toBe(true);
      } else {
        // POSIX can unlink a directory that is still a process's cwd, so there is
        // nothing to wait out: removal succeeds and there is nothing to report.
        expect(warn).not.toHaveBeenCalled();
        expect(existsSync(dir)).toBe(false);
      }
    } finally {
      process.chdir(origin);
      warn.mockRestore();
      await cleanupProjectDir(dir);
    }

    // With the lock released, the same call removes the directory.
    expect(existsSync(dir)).toBe(false);
  });
});
