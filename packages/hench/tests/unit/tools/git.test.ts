import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, execSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { toolGit, tokenizeArgs, assertSafeGitArgs } from "../../../src/tools/git.js";
import { GuardError } from "../../../src/guard/paths.js";
import type { ToolGuard } from "../../../src/tools/contracts.js";
import { initGitFixtureRepoSync, RM_RETRY } from "../../helpers/index.js";
import { createToolSandbox } from "../../../src/guard/sandbox.js";
import { detectSandboxBackend } from "../../../src/prd/llm-gateway.js";
// toolGit now spawns `git` with an explicit argv and NO shell. The
// `itNeedsPosixShell` guard is kept on cases that assert on git's real output
// only so this suite still skips cleanly on a machine without git-friendly
// tooling; the injection cases below run everywhere, since their whole point is
// that no shell is involved.
import { itNeedsPosixShell } from "../../helpers/posix-shell.js";
import { removeTempDir } from "../../../../../tests/temp-dir.mjs";

function createGitGuard(allowedGitSubcommands: string[]): ToolGuard {
  return {
    checkPath(filepath: string): string {
      return filepath;
    },
    isPathAllowed(): boolean {
      return true;
    },
    checkCommand(): void {},
    checkGitSubcommand(subcommand: string): void {
      if (!allowedGitSubcommands.includes(subcommand)) {
        throw new Error(`Git subcommand "${subcommand}" not allowed. Allowed: ${allowedGitSubcommands.join(", ")}`);
      }
      this.__commandsRun += 1;
      this.__auditLog.push({ operation: "git" });
    },
    recordFileRead(): void {},
    recordFileWrite(): void {},
    maxFileSize: 1024 * 1024,
    commandTimeout: 30_000,
    __commandsRun: 0,
    __auditLog: [] as Array<{ operation: string }>,
  } as ToolGuard & { __commandsRun: number; __auditLog: Array<{ operation: string }> };
}

const DEFAULT_ALLOWED_GIT_SUBCOMMANDS = [
  "status", "add", "commit", "diff", "log",
  "branch", "checkout", "stash", "show", "rev-parse",
];

describe("toolGit", () => {
  let projectDir: string;
  let guard: ToolGuard & { __commandsRun: number; __auditLog: Array<{ operation: string }> };

  beforeEach(async () => {
    projectDir = await mkdtemp(join(tmpdir(), "hench-test-git-"));
    guard = createGitGuard(DEFAULT_ALLOWED_GIT_SUBCOMMANDS);
    initGitFixtureRepoSync(projectDir);
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true, ...RM_RETRY });
  });

  describe("options that escape the guarded project", () => {
    // `blockedPaths` guards the file tools only; `git log --output=<path>`
    // writes wherever it is told, and the exec-ish options run programs.
    it("refuses --output in both spellings, and -o where it means --output", () => {
      expect(() => assertSafeGitArgs("log", ["--output=/tmp/pwned", "-1"])).toThrow(GuardError);
      expect(() => assertSafeGitArgs("log", ["--output", "/tmp/pwned"])).toThrow(GuardError);
      expect(() => assertSafeGitArgs("diff", ["-o", "x"])).toThrow(GuardError);
      expect(() => assertSafeGitArgs("show", ["--output-directory=/tmp"])).toThrow(GuardError);
      // `git commit -o` is `--only`; the agent may use it.
      expect(() => assertSafeGitArgs("commit", ["-o", "-m", "x"])).not.toThrow();
    });

    it("refuses the options that make git run a chosen program", () => {
      for (const opt of ["--exec-path=/tmp", "--upload-pack=sh", "--receive-pack=sh", "--config-env=x=Y"]) {
        expect(() => assertSafeGitArgs("log", [opt]), opt).toThrow(GuardError);
      }
    });

    it("leaves ordinary flags alone, including ones that are global elsewhere", () => {
      expect(() => assertSafeGitArgs("log", ["--oneline", "-c", "-n", "5"])).not.toThrow();
      expect(() => assertSafeGitArgs("rev-parse", ["--git-dir"])).not.toThrow();
      expect(() => assertSafeGitArgs("diff", ["-C", "--stat"])).not.toThrow();
    });

    it("is enforced by toolGit before anything is spawned", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "log", args: "--output=/tmp/pwned" }),
      ).rejects.toThrow(/not allowed/);
      expect(existsSync("/tmp/pwned")).toBe(false);
    });
  });

  describe("repository hooks", () => {
    /** A pre-commit hook in `.husky/`, opted in via core.hooksPath (the test gitconfig points hooks elsewhere). */
    async function installHook(body: string): Promise<void> {
      const hooksDir = join(projectDir, ".husky");
      await mkdir(hooksDir, { recursive: true });
      await writeFile(join(hooksDir, "pre-commit"), body);
      await chmod(join(hooksDir, "pre-commit"), 0o755);
      execFileSync("git", ["config", "core.hooksPath", ".husky"], { cwd: projectDir });
    }

    itNeedsPosixShell("runs the checkout's pre-commit hook, as a human commit would", async () => {
      await installHook("#!/bin/sh\necho ran > hook-ran.txt\n");
      await writeFile(join(projectDir, "b.txt"), "b");
      await toolGit(guard, projectDir, { subcommand: "add", args: "b.txt" });
      await toolGit(guard, projectDir, { subcommand: "commit", args: '-m "via hench"' });
      expect(execFileSync("git", ["log", "-1", "--format=%s"], { cwd: projectDir, encoding: "utf-8" }).trim()).toBe("via hench");
      expect(existsSync(join(projectDir, "hook-ran.txt"))).toBe(true);
    });

    itNeedsPosixShell("lets a failing pre-commit hook reject the commit", async () => {
      await installHook("#!/bin/sh\necho 'lint failed' >&2\nexit 1\n");
      await writeFile(join(projectDir, "b.txt"), "b");
      await toolGit(guard, projectDir, { subcommand: "add", args: "b.txt" });
      const out = await toolGit(guard, projectDir, { subcommand: "commit", args: '-m "rejected"' });
      expect(out).toContain("lint failed");
      expect(() => execFileSync("git", ["rev-parse", "HEAD"], { cwd: projectDir, stdio: "ignore" })).toThrow();
    });

    // The git tool's child runs inside the OS sandbox, and git starts the hook
    // as its own child, so the hook inherits the confinement. Skips where the
    // backend cannot apply a profile (a harness that is itself sandboxed).
    const live = detectSandboxBackend();
    describe.skipIf(!live.available)(`live ${live.name}`, () => {
      it("confines a pre-commit hook run through the tool to the project", async () => {
        const real = realpathSync(projectDir);
        const outside = realpathSync(await mkdtemp(join(tmpdir(), "hench-git-outside-")));
        try {
          await installHook([
            "#!/bin/sh",
            "echo ran > hook-ran.txt",
            `echo escaped > '${join(outside, "escaped")}' 2>/dev/null`,
            "exit 0",
            "",
          ].join("\n"));
          const sandbox = createToolSandbox(real, { setting: { mode: "on", toolNetwork: "none", source: "default" } })!;
          // The suite's global gitconfig lives outside the sandbox's read roots;
          // give the confined git an identity through the environment instead.
          const childEnv = {
            ...process.env,
            GIT_CONFIG_GLOBAL: "/dev/null",
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
          };
          const confined = Object.assign(Object.create(guard), { sandbox, childEnv }) as ToolGuard;
          try {
            await writeFile(join(real, "b.txt"), "b");
            await toolGit(confined, real, { subcommand: "add", args: "b.txt" });
            await toolGit(confined, real, { subcommand: "commit", args: '-m "confined"' });
          } finally {
            sandbox.dispose();
          }
          expect(execFileSync("git", ["log", "-1", "--format=%s"], { cwd: real, encoding: "utf-8" }).trim()).toBe("confined");
          expect(existsSync(join(real, "hook-ran.txt"))).toBe(true);
          expect(existsSync(join(outside, "escaped"))).toBe(false);
        } finally {
          await removeTempDir(outside);
        }
      });
    });
  });

  describe("allowed subcommands", () => {
    itNeedsPosixShell("runs git status", async () => {
      const result = await toolGit(guard, projectDir, { subcommand: "status" });
      expect(result).toContain("branch");
    });

    itNeedsPosixShell("runs git rev-parse", async () => {
      const result = await toolGit(guard, projectDir, {
        subcommand: "rev-parse",
        args: "--git-dir",
      });
      expect(result).toContain(".git");
    });

    it("runs git branch", async () => {
      const result = await toolGit(guard, projectDir, { subcommand: "branch" });
      // Either shows branches or nothing if no commits yet
      expect(typeof result).toBe("string");
    });

    itNeedsPosixShell("runs git log on repo with commits", async () => {
      await writeFile(join(projectDir, "test.txt"), "hello");
      execSync("git add test.txt", { cwd: projectDir });
      execFileSync("git", ["commit", "-m", "test commit"], { cwd: projectDir });

      const result = await toolGit(guard, projectDir, { subcommand: "log" });
      expect(result).toContain("test commit");
    });

    itNeedsPosixShell("runs git diff", async () => {
      await writeFile(join(projectDir, "test.txt"), "hello");
      execSync("git add test.txt", { cwd: projectDir });
      execFileSync("git", ["commit", "-m", "initial"], { cwd: projectDir });
      await writeFile(join(projectDir, "test.txt"), "hello world");

      const result = await toolGit(guard, projectDir, { subcommand: "diff" });
      expect(result).toContain("hello world");
    });
  });

  describe("disallowed subcommands", () => {
    it("rejects push", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "push" }),
      ).rejects.toThrow("not allowed");
    });

    it("rejects reset", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "reset" }),
      ).rejects.toThrow("not allowed");
    });

    it("rejects pull", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "pull" }),
      ).rejects.toThrow("not allowed");
    });

    it("rejects fetch", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "fetch" }),
      ).rejects.toThrow("not allowed");
    });

    it("rejects clone", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "clone" }),
      ).rejects.toThrow("not allowed");
    });

    it("rejects clean", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "clean" }),
      ).rejects.toThrow("not allowed");
    });

    it("rejects rebase", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "rebase" }),
      ).rejects.toThrow("not allowed");
    });

    it("rejects merge", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "merge" }),
      ).rejects.toThrow("not allowed");
    });
  });

  describe("command injection prevention", () => {
    it("rejects subcommand with shell injection via semicolon", async () => {
      // Attempt to inject a command via subcommand field
      await expect(
        toolGit(guard, projectDir, { subcommand: "status; rm -rf /" }),
      ).rejects.toThrow("not allowed");
    });

    it("rejects subcommand with shell injection via &&", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "status && rm -rf /" }),
      ).rejects.toThrow("not allowed");
    });

    it("rejects subcommand with backtick injection", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "status`whoami`" }),
      ).rejects.toThrow("not allowed");
    });

    it("rejects subcommand with $() injection", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "status$(whoami)" }),
      ).rejects.toThrow("not allowed");
    });

    it("does not execute a shell command injected through args (no shell)", async () => {
      // The real hole: args were tokenized, re-joined into a string, and run by
      // `sh -c`, so `"--short; echo pwned > f"` executed the echo+redirect. With
      // an argv spawn the whole thing is one literal argument to git — git fails
      // on the unknown flag and no file is written.
      const marker = join(projectDir, "pwned.txt");
      const result = await toolGit(guard, projectDir, {
        subcommand: "status",
        args: '"--short; echo pwned > ' + marker + '"',
      });
      expect(existsSync(marker)).toBe(false);
      expect(typeof result).toBe("string");
    });

    it("does not execute a newline-injected command through args", async () => {
      const marker = join(projectDir, "nl-pwned.txt");
      await toolGit(guard, projectDir, {
        subcommand: "status",
        args: "--short\ntouch " + marker,
      });
      expect(existsSync(marker)).toBe(false);
    });

    it("passes a quoted argument through as a single token", () => {
      expect(tokenizeArgs('commit -m "a message with spaces"')).toEqual([
        "commit", "-m", "a message with spaces",
      ]);
      expect(tokenizeArgs('log --format="%H"')).toEqual(["log", "--format=%H"]);
      // A metacharacter-laden value stays one token — never split into a
      // second command.
      expect(tokenizeArgs('"--short; rm -rf /"')).toEqual(["--short; rm -rf /"]);
    });

    it("properly handles quoted args without injection", async () => {
      const result = await toolGit(guard, projectDir, {
        subcommand: "log",
        args: '--oneline -n 1 --format="%H"',
      });
      // Should return something (empty or hash) without error
      expect(typeof result).toBe("string");
    });

    it("handles args with special characters safely", async () => {
      await writeFile(join(projectDir, "test.txt"), "hello");
      execSync("git add test.txt", { cwd: projectDir });
      execFileSync("git", ["commit", "-m", "test commit"], { cwd: projectDir });

      // Args with special chars should be handled safely
      const result = await toolGit(guard, projectDir, {
        subcommand: "log",
        args: "-1 --pretty=format:'%s'",
      });
      expect(typeof result).toBe("string");
    });
  });

  describe("guard integration", () => {
    itNeedsPosixShell("uses guard allowlist instead of hardcoded list", async () => {
      // Create a guard with custom git subcommand allowlist
      const customGuard = createGitGuard(["status", "log"]);

      // status should work
      const result = await toolGit(customGuard, projectDir, { subcommand: "status" });
      expect(result).toContain("branch");

      // checkout should be blocked (not in custom list)
      await expect(
        toolGit(customGuard, projectDir, { subcommand: "checkout" }),
      ).rejects.toThrow("not allowed");
    });

    it("records git operations in policy audit log", async () => {
      await toolGit(guard, projectDir, { subcommand: "status" });
      expect(guard.__commandsRun).toBe(1);

      const entries = guard.__auditLog;
      expect(entries.length).toBeGreaterThanOrEqual(1);
      expect(entries.some(e => e.operation === "git")).toBe(true);
    });
  });

  describe("error message clarity", () => {
    it("includes allowed subcommands in error message", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "forbidden" }),
      ).rejects.toThrow(/Allowed:/);
    });

    it("includes the attempted subcommand in error message", async () => {
      await expect(
        toolGit(guard, projectDir, { subcommand: "forbidden" }),
      ).rejects.toThrow(/forbidden/);
    });
  });

  describe("output handling", () => {
    itNeedsPosixShell("returns (no output) for commands with empty output", async () => {
      // A diff with no changes returns empty output
      const result = await toolGit(guard, projectDir, { subcommand: "diff" });
      expect(result).toBe("(no output)");
    });

    itNeedsPosixShell("captures stderr output", async () => {
      // Asking for a non-existent branch should produce stderr
      const result = await toolGit(guard, projectDir, {
        subcommand: "branch",
        args: "-d nonexistent",
      });
      expect(result).toContain("error");
    });
  });
});
