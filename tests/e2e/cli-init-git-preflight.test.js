/**
 * Regression tests for the git-repository preflight in `ndx init`.
 *
 * Pins:
 *   1. When the target directory is not inside a git working tree and the
 *      run is non-interactive, init completes successfully and the summary
 *      surfaces a persistent warning about disabled auto-commits.
 *   2. When the target directory IS inside a git working tree, no warning
 *      is emitted — the check is silent.
 *
 * The interactive prompt path is not exercised here (execFileSync gives no
 * TTY); the non-interactive branch is the contract for CI / scripted use.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile, chmod, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { withHarnessEnv } from "../hermetic-harness.mjs";

const isWin = process.platform === "win32";
const PATH_SEP = isWin ? ";" : ":";

const CLI_PATH = join(import.meta.dirname, "../../packages/core/cli.js");

async function writeFakeBinary(filePath, { stdout = "", exitCode = 0 } = {}) {
  if (isWin) {
    const cmdPath = filePath + ".cmd";
    const lines = ["@echo off"];
    if (stdout) lines.push(`echo ${stdout}`);
    if (exitCode !== 0) lines.push(`exit /b ${exitCode}`);
    await writeFile(cmdPath, lines.join("\r\n") + "\r\n");
    return cmdPath;
  }
  const lines = ["#!/bin/sh"];
  if (stdout) lines.push(`echo '${stdout}'`);
  if (exitCode !== 0) lines.push(`exit ${exitCode}`);
  await writeFile(filePath, lines.join("\n") + "\n");
  await chmod(filePath, 0o755);
  return filePath;
}

// TESTING.md Family 3. `ndx init` spawns rex and sourcevision in turn, which
// takes a few seconds idle and more than the old fixed 25s under a loaded
// affected gate, where this file was killed mid-init on 2026-10-14 and then
// passed 6/6 standalone. The spawn guardrail scales with the same multiplier as
// every other budget, and the test timeout stays above it so a real hang is
// reported as the spawn timing out rather than as an opaque test timeout.
const BUDGET_MULTIPLIER = Number(process.env["NDX_TEST_TIME_MULTIPLIER"] ?? 20);
const SPAWN_TIMEOUT = 25_000 * BUDGET_MULTIPLIER;
const TEST_TIMEOUT = SPAWN_TIMEOUT + 30_000;

function run(args, opts = {}) {
  return execFileSync("node", [CLI_PATH, ...args], {
    encoding: "utf-8",
    timeout: SPAWN_TIMEOUT,
    stdio: "pipe",
    ...withHarnessEnv(opts),
  });
}

describe("ndx init: git preflight", { timeout: TEST_TIMEOUT }, () => {
  let tmpDir;
  let binDir;
  let initEnv;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "ndx-init-git-"));
    binDir = await mkdtemp(join(tmpdir(), "ndx-init-git-bin-"));
    await writeFakeBinary(join(binDir, "codex"), { stdout: "ok" });
    initEnv = {
      ...process.env,
      PATH: `${binDir}${PATH_SEP}${process.env.PATH ?? ""}`,
      CLAUDE_CLI_PATH: "/nonexistent/path/to/claude",
    };
  });

  afterEach(async () => {
    // Windows may not have released the exited child's handles on the dirs yet (EBUSY).
    await rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(binDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("Claude discovery explains an unanswered git check without running the local binary", async () => {
    execFileSync("git", ["init", "-q"], { cwd: tmpDir });
    const skipped = await writeFakeBinary(join(binDir, "private-claude"), { stdout: "SHOULD_NOT_RUN" });
    await writeFile(join(tmpDir, ".n-dx.local.json"), JSON.stringify({ cli: { claudePath: skipped } }));
    await writeFakeBinary(join(binDir, "git"), { stdout: "fatal: detected dubious ownership", exitCode: 128 });
    // Only git is broken: on Windows the classifier reaches hench through
    // cmd.exe, which a real PATH always finds in System32.
    const system32 = process.platform === "win32" ? `${PATH_SEP}${join(process.env.SystemRoot ?? "C:\\Windows", "System32")}` : "";
    const env = { ...initEnv, HOME: tmpDir, USERPROFILE: tmpDir, PATH: `${binDir}${system32}` };
    delete env.CLAUDE_CLI_PATH;
    const moduleUrl = pathToFileURL(join(import.meta.dirname, "../../packages/core/claude-integration.js")).href;
    const probe = `import { discoverClaudeCli } from ${JSON.stringify(moduleUrl)}; console.log(JSON.stringify(discoverClaudeCli(${JSON.stringify(tmpDir)})));`;
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", probe], { env, encoding: "utf8", timeout: SPAWN_TIMEOUT });
    expect(output).toContain("cli.claudePath in .n-dx.local.json");
    expect(output).toContain("git could not confirm the local file is untracked");
    expect(output).not.toContain(skipped);
    expect(output).not.toContain("SHOULD_NOT_RUN");
  });

  it("emits a persistent auto-commit warning when the target is not a git repo (non-interactive)", () => {
    const output = run(["init", "--provider=codex", "--no-claude", tmpDir], { env: initEnv });
    expect(output).toContain("not a git repository");
    expect(output).toContain("auto-commit features are disabled");
    // The init still completes — surfaces of the recap remain present.
    expect(output).toContain("LLM configuration");
    // No `.git` was created because the user could not be prompted.
    expect(existsSync(join(tmpDir, ".git"))).toBe(false);
  });

  it("stays silent about git when the target is already inside a git working tree", async () => {
    // Marker file: a `.git` directory is sufficient — the preflight is a pure
    // filesystem walk, no git binary spawn needed.
    await mkdir(join(tmpDir, ".git"));

    const output = run(["init", "--provider=codex", "--no-claude", tmpDir], { env: initEnv });
    expect(output).not.toContain("not a git repository");
    expect(output).not.toContain("auto-commit features are disabled");
    expect(output).toContain("LLM configuration");
    // No baseline commit attempt for pre-existing repos — the commit step
    // only runs when this `ndx init` invocation created the repo itself.
    expect(output).not.toContain("Initial git commit created");
    expect(output).not.toContain("Initial git commit skipped");
  });

  // `--git` / `--no-git` answer the prompt ahead of time. Without them a run
  // with no TTY can never create a repository, which is what the dashboard's
  // setup wizard (piped stdio) and scripted inits hit.
  it("creates the repository when --git answers the prompt in a non-interactive run", () => {
    const output = run(["init", "--provider=codex", "--no-claude", "--git", tmpDir], { env: initEnv });
    expect(existsSync(join(tmpDir, ".git"))).toBe(true);
    expect(output).not.toContain("not a git repository");
    expect(output).not.toContain("auto-commit features are disabled");
    expect(output).toContain("LLM configuration");
  });

  it("keeps the warning and writes nothing when --no-git declines the prompt", () => {
    const output = run(["init", "--provider=codex", "--no-claude", "--no-git", tmpDir], { env: initEnv });
    expect(existsSync(join(tmpDir, ".git"))).toBe(false);
    expect(output).toContain("not a git repository");
    expect(output).toContain("auto-commit features are disabled");
  });

  it("rejects --git and --no-git together rather than picking one", () => {
    expect(() => run(["init", "--provider=codex", "--no-claude", "--git", "--no-git", tmpDir], { env: initEnv }))
      .toThrow(/--git and --no-git cannot be combined/);
    expect(existsSync(join(tmpDir, ".git"))).toBe(false);
  });

  it("does not attempt the baseline commit in non-interactive runs (no consent)", () => {
    // Without a TTY, runGitPreflight returns `non-interactive` and the
    // baseline commit step is skipped entirely.  Pin the absence so a future
    // refactor doesn't accidentally trigger a spawn against `git commit`
    // outside an init'd repo.
    const output = run(["init", "--provider=codex", "--no-claude", tmpDir], { env: initEnv });
    expect(output).not.toContain("Initial git commit created");
    expect(output).not.toContain("Initial git commit skipped");
    expect(output).not.toContain("creating the initial n-dx commit failed");
  });
});
