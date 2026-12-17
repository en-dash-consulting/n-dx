/**
 * A git that hangs takes the same fallback as a git that fails.
 *
 * A fake `git` on PATH records that it ran, then sleeps far past this suite's
 * testTimeout. With the timeout shortened, every reader must return its
 * fallback; were any call unbounded, the test would hit testTimeout and fail.
 * No clock is read: the hang guard is the test timeout itself.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, writeFile, chmod, readFile } from "node:fs/promises";
import { join, delimiter } from "node:path";
import { tmpdir } from "node:os";
import {
  _setGitTimeoutForTests,
  resolveGitBranch,
  isDefaultBranch,
  currentWorkSetBranch,
  workSetForkPoint,
  readWorkSetBase,
  recordWorkSetBase,
  readWorkSetReadopt,
  recordWorkSetReadopt,
  readStateFilesAt,
} from "../../../src/store/branch-naming.js";

// A shell script on PATH is not something execFileSync("git") finds on Windows.
describe.skipIf(process.platform === "win32")("branch-naming git calls under a hung git", () => {
  let binDir: string;
  let log: string;
  let restoreTimeout: () => void;

  beforeEach(async () => {
    binDir = await mkdtemp(join(tmpdir(), "rex-hung-git-"));
    log = join(binDir, "calls.log");
    // `exec` so the timeout's SIGTERM reaches sleep itself and the pipe closes.
    await writeFile(join(binDir, "git"), `#!/bin/sh\necho "$1" >> "${log}"\nexec sleep 300\n`);
    await chmod(join(binDir, "git"), 0o755);
    vi.stubEnv("PATH", `${binDir}${delimiter}${process.env.PATH ?? ""}`);
    restoreTimeout = _setGitTimeoutForTests(200);
  });

  afterEach(async () => {
    restoreTimeout();
    vi.unstubAllEnvs();
    await rm(binDir, { recursive: true, force: true });
  });

  it("returns each reader's fallback instead of blocking", async () => {
    const sha = "a".repeat(40);
    expect(resolveGitBranch(binDir)).toBe("unknown");
    expect(isDefaultBranch(binDir, "main")).toBe(true);
    expect(currentWorkSetBranch(binDir)).toBeNull();
    expect(workSetForkPoint(binDir)).toBeNull();
    expect(readWorkSetBase(binDir, "feature/x")).toBeNull();
    expect(recordWorkSetBase(binDir, "feature/x", sha)).toBe(false);
    expect(readWorkSetReadopt(binDir, "feature/x")).toEqual([]);
    expect(recordWorkSetReadopt(binDir, "feature/x", ["t1"])).toBe(false);
    expect(readStateFilesAt(binDir, "HEAD", ".rex/changes", "t1")).toBeNull();

    // Every reader reached git, so each fallback came from a killed call.
    const calls = (await readFile(log, "utf-8")).trim().split("\n");
    expect(new Set(calls)).toEqual(new Set(["rev-parse", "symbolic-ref", "config", "grep"]));
  });
});
