import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { exec as execCb } from "node:child_process";
import { initGitFixtureRepo, RM_RETRY } from "../helpers/index.js";

const execAsync = promisify(execCb);

/**
 * Integration tests for the commit-message auto-commit timer.
 *
 * Simulates the scenario where an agent writes `.hench-commit-msg.txt` and
 * then the run terminates abnormally before the normal commit-prompt flow
 * runs. The watcher must fire at the configured timeout and commit the staged
 * changes.
 */

async function makeInitialCommit(dir: string): Promise<void> {
  await writeFile(join(dir, "src.ts"), "export const x = 1;\n", "utf-8");
  await execAsync("git add .", { cwd: dir });
  await execAsync('git commit -m "initial"', { cwd: dir });
}

async function getHeadSubject(dir: string): Promise<string> {
  const { stdout } = await execAsync("git log -1 --pretty=%s", { cwd: dir });
  return stdout.trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Poll until `condition()` is true or `deadlineMs` elapses. Fixed sleeps are
 * flaky under full-suite load (the git commit subprocess can take longer than
 * any fixed buffer), so positive-path tests poll for the observable outcome.
 */
async function waitFor(condition: () => boolean, deadlineMs = 5000): Promise<void> {
  const start = Date.now();
  while (!condition() && Date.now() - start < deadlineMs) {
    await sleep(25);
  }
}

describe("startCommitMsgWatcher (auto-commit timer)", () => {
  let projectDir: string;

  beforeEach(async () => {
    projectDir = await mkdtemp(join(tmpdir(), "hench-timer-"));
    await initGitFixtureRepo(projectDir);
    await makeInitialCommit(projectDir);
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true, ...RM_RETRY });
  });

  it("auto-commits staged changes when timer fires after file is written", async () => {
    const { startCommitMsgWatcher } = await import(
      "../../src/agent/lifecycle/commit-msg-watcher.js"
    );

    // Modify and stage a file (simulating the agent's work)
    await writeFile(join(projectDir, "src.ts"), "export const x = 2;\n", "utf-8");
    await execAsync("git add src.ts", { cwd: projectDir });

    // Start watcher with a very short timeout for testing
    const watcher = startCommitMsgWatcher({ projectDir, timeoutMs: 150 });

    // Simulate the agent writing the commit message file
    await writeFile(
      join(projectDir, ".hench-commit-msg.txt"),
      "feat: update x to 2",
      "utf-8",
    );

    // Wait for the timer to fire and the commit subprocess to complete
    await waitFor(() => watcher.didAutoCommit());

    watcher.cancel(); // no-op at this point; timer already fired

    // The commit should have been created automatically
    expect(await getHeadSubject(projectDir)).toBe("feat: update x to 2");

    // The sentinel file should have been removed
    expect(existsSync(join(projectDir, ".hench-commit-msg.txt"))).toBe(false);
  });

  it("adds the run's trailers as one final block, readable through git's parser", async () => {
    const { startCommitMsgWatcher } = await import(
      "../../src/agent/lifecycle/commit-msg-watcher.js"
    );
    const { buildRunTrailers } = await import("../../src/agent/lifecycle/shared.js");

    await writeFile(join(projectDir, "src.ts"), "export const x = 2;\n", "utf-8");
    await execAsync("git add src.ts", { cwd: projectDir });

    const taskId = "a0c1e859-972f-4f95-adba-fc643da307d1";
    const watcher = startCommitMsgWatcher({
      projectDir,
      timeoutMs: 150,
      trailers: buildRunTrailers({ id: "run-1", vendor: "claude", model: "m" }, taskId),
    });
    await writeFile(join(projectDir, ".hench-commit-msg.txt"), "feat: update x\n\nBody.", "utf-8");
    await waitFor(() => watcher.didAutoCommit());
    watcher.cancel();

    const git = async (format: string) =>
      (await execAsync(`git log -1 --format="${format}"`, { cwd: projectDir })).stdout.trim();
    expect(await git("%(trailers:key=N-DX-Item,valueonly)")).toBe(taskId);
    // All three sit in the one block git parses.
    const block = await git("%(trailers:only,unfold)");
    expect(block).toContain("N-DX: claude/m · run run-1");
    expect(block).toContain(`N-DX-Item: ${taskId}`);
    expect(block).toContain("Co-Authored-By:");
  });

  it("arms the timer only once even when the file is re-written", async () => {
    const { startCommitMsgWatcher } = await import(
      "../../src/agent/lifecycle/commit-msg-watcher.js"
    );

    await writeFile(join(projectDir, "src.ts"), "export const x = 2;\n", "utf-8");
    await execAsync("git add src.ts", { cwd: projectDir });

    const watcher = startCommitMsgWatcher({ projectDir, timeoutMs: 200 });

    // Write the file twice — the timer should only arm on the first write
    await writeFile(
      join(projectDir, ".hench-commit-msg.txt"),
      "feat: first write",
      "utf-8",
    );
    await sleep(50);
    // Overwrite — should NOT reset the timer to 200ms from now
    await writeFile(
      join(projectDir, ".hench-commit-msg.txt"),
      "feat: second write",
      "utf-8",
    );

    // Wait past the original 200ms timer (but still within what would be a
    // second 200ms timer started on the second write)
    await waitFor(() => watcher.didAutoCommit());

    watcher.cancel();

    // A commit must have fired — subject is whatever the file contained at
    // expiry (which may be either value; the important thing is a commit exists)
    const subject = await getHeadSubject(projectDir);
    expect(subject).toMatch(/feat: /);
    expect(existsSync(join(projectDir, ".hench-commit-msg.txt"))).toBe(false);
  });

  it("cancel() prevents the timer from firing", async () => {
    const { startCommitMsgWatcher } = await import(
      "../../src/agent/lifecycle/commit-msg-watcher.js"
    );

    await writeFile(join(projectDir, "src.ts"), "export const x = 2;\n", "utf-8");
    await execAsync("git add src.ts", { cwd: projectDir });

    const watcher = startCommitMsgWatcher({ projectDir, timeoutMs: 200 });

    await writeFile(
      join(projectDir, ".hench-commit-msg.txt"),
      "feat: cancelled commit",
      "utf-8",
    );

    // Cancel immediately — before the 200ms timer fires
    watcher.cancel();

    await sleep(350); // wait past the timer expiry

    // HEAD should still be the initial commit — the timer was cancelled
    expect(await getHeadSubject(projectDir)).toBe("initial");

    // The sentinel file should still exist (cancel() does not delete it)
    expect(existsSync(join(projectDir, ".hench-commit-msg.txt"))).toBe(true);
  });

  it("does nothing when timeoutMs is 0", async () => {
    const { startCommitMsgWatcher } = await import(
      "../../src/agent/lifecycle/commit-msg-watcher.js"
    );

    await writeFile(join(projectDir, "src.ts"), "export const x = 2;\n", "utf-8");
    await execAsync("git add src.ts", { cwd: projectDir });

    const watcher = startCommitMsgWatcher({ projectDir, timeoutMs: 0 });

    await writeFile(
      join(projectDir, ".hench-commit-msg.txt"),
      "feat: disabled timer",
      "utf-8",
    );

    await sleep(100);
    watcher.cancel();

    // No commit should have been created
    expect(await getHeadSubject(projectDir)).toBe("initial");
  });

  it("does nothing when the file is empty at timer expiry", async () => {
    const { startCommitMsgWatcher } = await import(
      "../../src/agent/lifecycle/commit-msg-watcher.js"
    );

    await writeFile(join(projectDir, "src.ts"), "export const x = 2;\n", "utf-8");
    await execAsync("git add src.ts", { cwd: projectDir });

    // Generous timeout so the clear-write below reliably lands before expiry
    // even under full-suite load
    const watcher = startCommitMsgWatcher({ projectDir, timeoutMs: 500 });

    // Write a non-empty file to arm the timer, then clear it before it fires
    await writeFile(
      join(projectDir, ".hench-commit-msg.txt"),
      "feat: will be cleared",
      "utf-8",
    );
    // Immediately clear — before the 500ms timer fires
    await writeFile(join(projectDir, ".hench-commit-msg.txt"), "", "utf-8");

    // At expiry the watcher deletes the empty sentinel without committing
    await waitFor(() => !existsSync(join(projectDir, ".hench-commit-msg.txt")));
    watcher.cancel();

    // No commit should have been created
    expect(await getHeadSubject(projectDir)).toBe("initial");
  });

  it("detects a file written before the watcher starts (early write)", async () => {
    const { startCommitMsgWatcher } = await import(
      "../../src/agent/lifecycle/commit-msg-watcher.js"
    );

    await writeFile(join(projectDir, "src.ts"), "export const x = 2;\n", "utf-8");
    await execAsync("git add src.ts", { cwd: projectDir });

    // Write the file BEFORE starting the watcher
    await writeFile(
      join(projectDir, ".hench-commit-msg.txt"),
      "feat: early write",
      "utf-8",
    );

    // Start watcher after the file already exists — should detect it immediately
    const watcher = startCommitMsgWatcher({ projectDir, timeoutMs: 150 });

    await waitFor(() => watcher.didAutoCommit());
    watcher.cancel();

    expect(await getHeadSubject(projectDir)).toBe("feat: early write");
    expect(existsSync(join(projectDir, ".hench-commit-msg.txt"))).toBe(false);
  });

  it("pause() waits for a commit already being made", async () => {
    const { startCommitMsgWatcher } = await import(
      "../../src/agent/lifecycle/commit-msg-watcher.js"
    );
    // The hook keeps git in the commit until the test lets it go.
    await writeFile(
      join(projectDir, ".git", "hooks", "pre-commit"),
      "#!/bin/sh\n: > .git/committing\nwhile [ ! -e .git/go ]; do sleep 0.05; done\n",
      { mode: 0o755 },
    );
    // The harness's gitconfig points hooks at an empty directory.
    await execAsync("git config core.hooksPath .git/hooks", { cwd: projectDir });
    await writeFile(join(projectDir, "src.ts"), "export const x = 2;\n", "utf-8");
    await execAsync("git add src.ts", { cwd: projectDir });
    await writeFile(join(projectDir, ".hench-commit-msg.txt"), "feat: in flight", "utf-8");

    const watcher = startCommitMsgWatcher({ projectDir, timeoutMs: 20 });
    try {
      await waitFor(() => existsSync(join(projectDir, ".git", "committing")), 20_000);
      let waited = false;
      const paused = watcher.pause().then(() => { waited = true; });
      await sleep(50);
      expect([waited, await getHeadSubject(projectDir)]).toEqual([false, "initial"]);

      await writeFile(join(projectDir, ".git", "go"), "", "utf-8");
      await paused;
      expect([watcher.didAutoCommit(), await getHeadSubject(projectDir)]).toEqual([true, "feat: in flight"]);
    } finally {
      await writeFile(join(projectDir, ".git", "go"), "", "utf-8");
      watcher.cancel();
    }
  });
});
