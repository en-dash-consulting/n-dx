import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { EventEmitter } from "node:events";
import type { Readable } from "node:stream";

// Mock child_process before importing the module under test
vi.mock("node:child_process", () => ({
  execFile: vi.fn(),
  execFileSync: vi.fn(),
  spawn: vi.fn(),
}));

import { execFile, execFileSync, spawn } from "node:child_process";
import { exec, execStdout, execShellCmd, buildShellInvocation, hasPosixShell, resolveShellKind, getCurrentHead, getWorktreeRoot, getGitCommonDir, listWorktrees, spawnTool, spawnManaged, killWithFallback, ProcessPool, ProcessLimitError, quoteWindowsToken, buildWindowsCliCommandLine, spawnCli, diagnoseCliInvocation, isCliNotFoundError, diagnoseCliNotFound, isPosixFreezeKillEnabled } from "../../src/exec.js";
import { join, resolve } from "node:path";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fakeSpawn } from "../helpers/fake-spawn.js";

const mockExecFile = vi.mocked(execFile);
const mockExecFileSync = vi.mocked(execFileSync);
const mockSpawn = vi.mocked(spawn);
/**
 * The git the cwd-taking helpers run: on Windows the absolute path PATH gives
 * (a bare name would be looked up in the project first), the bare name elsewhere.
 */
const GIT = process.platform === "win32" ? expect.stringMatching(/[\\/]git\.(exe|com)$/i) : "git";

/** Create a mock ChildProcess with event emitter and optional pipe streams. */
function createMockChild(opts?: { pipe?: boolean }) {
  const child = new EventEmitter() as EventEmitter & {
    stdout: Readable | null;
    stderr: Readable | null;
    unref: ReturnType<typeof vi.fn>;
    pid: number;
  };
  child.unref = vi.fn();
  child.pid = 12345;

  if (opts?.pipe) {
    const stdout = new EventEmitter() as Readable;
    const stderr = new EventEmitter() as Readable;
    child.stdout = stdout;
    child.stderr = stderr;
  } else {
    child.stdout = null;
    child.stderr = null;
  }

  return child;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("exec", () => {
  // exec spawns rather than calling execFile: execFile builds its own options
  // object for spawn and silently drops anything outside its curated set,
  // `detached` included, so it cannot make a child a process-group leader. These
  // mock spawn and assert its event shape (data on the streams, then `close`).

  it("resolves with structured output on success", async () => {
    mockSpawn.mockImplementation(fakeSpawn({ stdout: "hello world\n" }).impl);

    const result = await exec("echo", ["hello"], { cwd: "/tmp", timeout: 5000 });

    expect(result.stdout).toBe("hello world\n");
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.error).toBeNull();
  });

  it("resolves with error info on failure (never rejects)", async () => {
    mockSpawn.mockImplementation(fakeSpawn({ stderr: "some error\n", code: 1 }).impl);

    const result = await exec("false", [], { cwd: "/tmp", timeout: 5000 });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe("some error\n");
    // execFile handed back its own Error; the equivalent is now synthesized, so
    // this pins the content rather than object identity.
    expect(result.error).toBeInstanceOf(Error);
    expect(result.error?.message).toContain("false");
    expect(result.error?.message).toContain("some error");
    expect((result.error as { code?: number }).code).toBe(1);
  });

  it("returns null exitCode when the command is killed by a signal", async () => {
    // Not only our own timeout: an outside signal reports the same way, which the
    // ExecResult contract has always promised ("null when the process was killed").
    mockSpawn.mockImplementation(fakeSpawn({ signal: "SIGTERM" }).impl);

    const result = await exec("sleep", ["100"], { cwd: "/tmp", timeout: 60000 });

    expect(result.exitCode).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
    expect((result.error as { killed?: boolean }).killed).toBe(true);
  });

  it("passes cwd, env and piped stdio to spawn, and keeps the timeout itself", async () => {
    const spawned = fakeSpawn();
    mockSpawn.mockImplementation(spawned.impl);

    await exec("ls", ["-la"], {
      cwd: "/home",
      timeout: 10000,
      maxBuffer: 2048,
      env: { PATH: "/usr/bin" },
      _platform: "linux",
    });

    const opts = spawned.calls[0]!.opts;
    expect(spawned.calls[0]!.cmd).toBe("ls");
    expect(spawned.calls[0]!.args).toEqual(["-la"]);
    expect(opts.cwd).toBe("/home");
    expect(opts.env).toEqual({ PATH: "/usr/bin" });
    // stdio is a genuinely-forwarded option, and the proof that options now reach
    // the child at all: execFile would have discarded it.
    expect(opts.stdio).toEqual(["pipe", "pipe", "pipe"]);
    // Neither of these belongs to spawn: exec owns the timer so it can kill the
    // tree, and buffers output itself so maxBuffer is enforced here.
    expect(opts).not.toHaveProperty("timeout");
    expect(opts).not.toHaveProperty("maxBuffer");
  });

  it("asks for a process-group leader on POSIX and not on Windows", async () => {
    // The whole point of spawning: `detached` makes the child a group leader so a
    // timeout can signal the group. Under execFile this option was dropped, which
    // is why the POSIX tree kill silently did nothing.
    for (const [platform, expected] of [["linux", true], ["win32", undefined]] as const) {
      const spawned = fakeSpawn();
      mockSpawn.mockReset();
      mockSpawn.mockImplementation(spawned.impl);

      await exec("ls", ["-la"], { cwd: "/home", timeout: 10000, _platform: platform });

      expect(spawned.calls[0]!.opts.detached).toBe(expected);
    }
  });

  it("leaves the child in this process's group when treeKill is off", async () => {
    const spawned = fakeSpawn();
    mockSpawn.mockImplementation(spawned.impl);

    await exec("ls", [], { cwd: "/tmp", timeout: 5000, treeKill: false, _platform: "linux" });

    expect(spawned.calls[0]!.opts).not.toHaveProperty("detached");
  });

  it("reports the spawned pid to onSpawn, as a process group exactly when the child was detached", async () => {
    const cases = [
      { platform: "linux", treeKill: true, group: true },
      { platform: "linux", treeKill: false, group: false },
      { platform: "win32", treeKill: true, group: false },
    ] as const;
    for (const { platform, treeKill, group } of cases) {
      mockSpawn.mockReset();
      mockSpawn.mockImplementation((() => {
        const child = new EventEmitter() as EventEmitter & Record<string, unknown>;
        Object.assign(child, { pid: 4242, exitCode: null, signalCode: null, stdout: null, stderr: null, stdin: null });
        setImmediate(() => child.emit("close", 0, null));
        return child as unknown as ReturnType<typeof spawn>;
      }) as unknown as typeof spawn);
      const onSpawn = vi.fn();

      await exec("ls", [], { cwd: "/tmp", timeout: 5000, treeKill, onSpawn, _platform: platform });

      expect(onSpawn).toHaveBeenCalledTimes(1);
      expect(onSpawn).toHaveBeenCalledWith({ pid: 4242, group });
    }
  });

  it("does not call onSpawn when nothing was spawned", async () => {
    const onSpawn = vi.fn();
    const failure = Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });
    mockSpawn.mockImplementation(fakeSpawn({ spawnError: failure }).impl);
    await exec("nope", [], { cwd: "/tmp", timeout: 5000, onSpawn });
    await exec("nope", [], { cwd: "/tmp", timeout: 5000, onSpawn, signal: AbortSignal.abort() });

    expect(onSpawn).not.toHaveBeenCalled();
  });

  it("closes stdin immediately so a child reading stdin cannot hang", async () => {
    // Regression: stdio is piped, and a child that reads stdin in a non-TTY (e.g.
    // `rex add` calling readStdin()) waits forever for an EOF nobody sends.
    const spawned = fakeSpawn({ stdout: "ok" });
    mockSpawn.mockImplementation(spawned.impl);

    await exec("cat", [], { cwd: "/tmp", timeout: 5000 });

    expect(spawned.children[0]!.stdinEnded).toBe(true);
  });

  it("enforces maxBuffer by stopping the command", async () => {
    // maxBuffer used to be execFile's job. Now it is ours, so it needs its own
    // coverage: past the ceiling the command is stopped rather than buffered.
    mockSpawn.mockImplementation(fakeSpawn({ stdout: "way past the ceiling", hang: true }).impl);

    const result = await exec("noisy", [], { cwd: "/tmp", timeout: 60000, maxBuffer: 4 });

    expect(result.exitCode).toBeNull();
    expect(result.error?.message).toContain("maxBuffer");
    expect((result.error as { code?: string }).code).toBe("ERR_CHILD_PROCESS_STDIO_MAXBUFFER");
  });

  it("gives up on its own timer when the command never finishes", async () => {
    // The timeout is not spawn's, so something has to prove ours still fires. A
    // child that never closes would hang forever without it.
    mockSpawn.mockImplementation(fakeSpawn({ hang: true }).impl);

    vi.useFakeTimers();
    try {
      const pending = exec("sleep", ["600"], { cwd: "/tmp", timeout: 5000, _platform: "linux" });
      await vi.advanceTimersByTimeAsync(5000);
      const result = await pending;

      expect(result.exitCode).toBe(null);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops a running command when its AbortSignal aborts, without waiting for the timeout", async () => {
    const spawned = fakeSpawn({ hang: true });
    mockSpawn.mockImplementation(spawned.impl);
    const controller = new AbortController();

    const pending = exec("sleep", ["600"], { cwd: "/tmp", timeout: 600_000, signal: controller.signal, _platform: "linux" });
    controller.abort();
    const result = await pending;

    expect(result.exitCode).toBeNull();
    expect(result.launched).toBe(true);
    expect((result.error as { killed?: boolean }).killed).toBe(true);
    expect(result.error?.message).not.toContain("timed out");
  });

  it("does not spawn when its AbortSignal is already aborted", async () => {
    const result = await exec("sleep", ["1"], { cwd: "/tmp", timeout: 1000, signal: AbortSignal.abort() });

    expect(mockSpawn).not.toHaveBeenCalled();
    expect(result).toMatchObject({ exitCode: null, launched: false });
  });

  it("resolves with exitCode 1 when the spawn itself fails", async () => {
    const failure = Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });
    mockSpawn.mockImplementation(fakeSpawn({ spawnError: failure }).impl);

    const result = await exec("nope", [], { cwd: "/tmp", timeout: 5000 });

    expect(result.exitCode).toBe(1);
    expect(result.error?.message).toContain("ENOENT");
  });

  it("handles a child with no stdio streams gracefully", async () => {
    mockSpawn.mockImplementation((() => {
      const child = new EventEmitter() as EventEmitter & Record<string, unknown>;
      Object.assign(child, {
        pid: 1,
        exitCode: null,
        signalCode: null,
        stdout: null,
        stderr: null,
        stdin: null,
      });
      setImmediate(() => child.emit("close", 0, null));
      return child as unknown as ReturnType<typeof spawn>;
    }) as unknown as typeof spawn);

    const result = await exec("test", [], { cwd: "/tmp", timeout: 5000 });

    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
  });
});

describe("freeze-verify-kill is opt-in (BETA)", () => {
  // The freeze path replaces a sweep that has far more mileage, and its POSIX
  // behaviour is not yet proven against real processes in CI. Default-off is the
  // whole point of the flag, so it is asserted rather than assumed.

  it("is disabled by default", () => {
    expect(isPosixFreezeKillEnabled({})).toBe(false);
    expect(isPosixFreezeKillEnabled({ NDX_POSIX_FREEZE_KILL: "" })).toBe(false);
    expect(isPosixFreezeKillEnabled({ NDX_POSIX_FREEZE_KILL: "0" })).toBe(false);
    // Not switchable by an arbitrary truthy string: an experimental flag should
    // take a deliberate value, not anything non-empty.
    expect(isPosixFreezeKillEnabled({ NDX_POSIX_FREEZE_KILL: "maybe" })).toBe(false);
  });

  it("accepts the same spellings as the other NDX_* opt-ins", () => {
    for (const value of ["1", "true", "yes"]) {
      expect(isPosixFreezeKillEnabled({ NDX_POSIX_FREEZE_KILL: value })).toBe(true);
    }
  });

});

describe("execStdout", () => {
  it("returns only stdout, ignoring errors", async () => {
    mockExecFile.mockImplementation((_cmd, _args, _opts, callback) => {
      (callback as Function)(new Error("exit 1"), "output text", "error text");
      return {} as ReturnType<typeof execFile>;
    });

    const result = await execStdout("git", ["status"], { cwd: "/tmp", timeout: 5000 });

    expect(result).toBe("output text");
  });

  it("returns empty string when stdout is null", async () => {
    mockExecFile.mockImplementation((_cmd, _args, _opts, callback) => {
      (callback as Function)(null, null, null);
      return {} as ReturnType<typeof execFile>;
    });

    const result = await execStdout("test", [], { cwd: "/tmp", timeout: 5000 });

    expect(result).toBe("");
  });
});

describe("buildShellInvocation", () => {
  // Pure function — these run on every platform, which is the point: the win32
  // decision must be assertable from CI's Linux runner.
  it("uses sh -c on POSIX", () => {
    expect(buildShellInvocation("echo hi | head", "linux", true)).toEqual({
      cmd: "sh",
      args: ["-c", "echo hi | head"],
      kind: "posix",
    });
  });

  it("prefers sh -c on win32 when a POSIX shell is resolvable", () => {
    // Git for Windows boxes keep byte-identical POSIX semantics — the fix must
    // not quietly reinterpret their commands under cmd.exe.
    expect(buildShellInvocation("ls *.ts", "win32", true)).toEqual({
      cmd: "sh",
      args: ["-c", "ls *.ts"],
      kind: "posix",
    });
  });

  it("falls back to cmd.exe on win32 when no POSIX shell is resolvable", () => {
    expect(buildShellInvocation("npm run test", "win32", false)).toEqual({
      cmd: "cmd.exe",
      args: ["/d", "/v:off", "/s", "/c", '"npm run test"'],
      kind: "cmd",
    });
  });

  it("ignores the probe off win32 — POSIX never routes through cmd.exe", () => {
    for (const platform of ["linux", "darwin"] as const) {
      expect(buildShellInvocation("echo hi", platform, false).cmd).toBe("sh");
    }
  });

  it("wraps the cmd.exe command line in exactly one quote pair", () => {
    // `/s` strips the outermost pair and leaves the rest verbatim, so quotes
    // the caller put around a spaced path must survive untouched.
    const { args } = buildShellInvocation('vitest run "src/a b/x.test.ts"', "win32", false);
    expect(args[4]).toBe('"vitest run "src/a b/x.test.ts""');
  });
});

describe("resolveShellKind", () => {
  // Pure when both arguments are given — the guard's tests inject the kind, so
  // the decision itself must be assertable from any CI runner.
  it("is posix off win32 regardless of the probe", () => {
    for (const platform of ["linux", "darwin"] as const) {
      expect(resolveShellKind(platform, true)).toBe("posix");
      expect(resolveShellKind(platform, false)).toBe("posix");
    }
  });

  it("is posix on win32 when sh is resolvable, cmd when it is not", () => {
    expect(resolveShellKind("win32", true)).toBe("posix");
    expect(resolveShellKind("win32", false)).toBe("cmd");
  });

  it("agrees with buildShellInvocation's kind", () => {
    for (const platform of ["linux", "win32"] as const) {
      for (const sh of [true, false]) {
        expect(resolveShellKind(platform, sh)).toBe(buildShellInvocation("x", platform, sh).kind);
      }
    }
  });
});

describe("hasPosixShell", () => {
  it("is true off win32 without probing PATH", () => {
    expect(hasPosixShell("linux")).toBe(true);
    expect(hasPosixShell("darwin")).toBe(true);
    expect(mockExecFileSync).not.toHaveBeenCalled();
  });
});

describe("execShellCmd", () => {
  it("wraps command in sh -c", async () => {
    const spawned = fakeSpawn({ stdout: "ok" });
    mockSpawn.mockImplementation(spawned.impl);

    await execShellCmd("echo hello | head", {
      cwd: "/tmp",
      timeout: 5000,
      _platform: "linux",
      _posixShellAvailable: true,
    });

    expect(spawned.calls[0]!.cmd).toBe("sh");
    expect(spawned.calls[0]!.args).toEqual(["-c", "echo hello | head"]);
    expect(spawned.calls[0]!.opts.cwd).toBe("/tmp");
    // No `timeout` key: exec owns the timer so it can kill the tree. A shell is
    // the case that most needs it — `sh` dies on signal while the command it
    // started does not.
    expect(spawned.calls[0]!.opts).not.toHaveProperty("timeout");
    // POSIX must not pick up the cmd.exe-only verbatim flag.
    expect(spawned.calls[0]!.opts).not.toHaveProperty("windowsVerbatimArguments");
  });

  it("returns ExecResult from the shell invocation", async () => {
    mockSpawn.mockImplementation(fakeSpawn({ stdout: "hello\n" }).impl);

    const result = await execShellCmd("echo hello", {
      cwd: "/tmp",
      timeout: 5000,
      _platform: "linux",
      _posixShellAvailable: true,
    });

    expect(result.stdout).toBe("hello\n");
    expect(result.exitCode).toBe(0);
    expect(result.launched).toBe(true);
  });

  it("spawns cmd.exe verbatim on a win32 box with no POSIX shell", async () => {
    const spawned = fakeSpawn({ stdout: "ok" });
    mockSpawn.mockImplementation(spawned.impl);

    await execShellCmd("npm run test", {
      cwd: "C:\\proj",
      timeout: 5000,
      _platform: "win32",
      _posixShellAvailable: false,
    });

    expect(spawned.calls[0]!.cmd).toBe("cmd.exe");
    expect(spawned.calls[0]!.args).toEqual(["/d", "/v:off", "/s", "/c", '"npm run test"']);
    // Without this, Node re-quotes the already-self-quoted line and /s strips
    // the wrong pair.
    expect(spawned.calls[0]!.opts.windowsVerbatimArguments).toBe(true);
  });

  it("reports launched:false when the shell itself cannot be spawned", async () => {
    // The original defect: `sh` missing on Windows produced exitCode 1 with no
    // output, which every caller read as "the command ran and failed".
    const enoent = Object.assign(new Error("spawn sh ENOENT"), { code: "ENOENT" });
    mockSpawn.mockImplementation(fakeSpawn({ spawnError: enoent }).impl);

    const result = await execShellCmd("npm run test", {
      cwd: "/tmp",
      timeout: 5000,
      _platform: "linux",
      _posixShellAvailable: true,
    });

    expect(result.launched).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.error?.message).toContain("ENOENT");
  });

  it("reports launched:true for a shell that ran and exited non-zero", async () => {
    // The discriminator has to separate these two cases, not just flag the
    // failing one — a real test failure must stay reportable as such.
    mockSpawn.mockImplementation(fakeSpawn({ stderr: "1 failed", code: 1 }).impl);

    const result = await execShellCmd("npm run test", {
      cwd: "/tmp",
      timeout: 5000,
      _platform: "linux",
      _posixShellAvailable: true,
    });

    expect(result.launched).toBe(true);
    expect(result.exitCode).toBe(1);
  });
});

describe("getCurrentHead", () => {
  it("returns trimmed HEAD hash on success", () => {
    mockExecFileSync.mockReturnValue("abc123\n");

    expect(getCurrentHead("/project")).toBe("abc123");
    expect(mockExecFileSync).toHaveBeenCalledWith(
      GIT,
      ["rev-parse", "HEAD"],
      // stderr is captured, not inherited: probing a directory that may not be
      // a repository must not print `fatal: not a git repository` to the user.
      { cwd: "/project", env: expect.any(Object), windowsHide: true, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] },
    );
  });

  it("returns undefined when git fails", () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error("not a git repo");
    });

    expect(getCurrentHead("/tmp")).toBeUndefined();
  });
});

/**
 * Argv and null-path behaviour only. What these helpers do against real
 * repositories, linked worktrees and non-repo directories — the part a mocked
 * git cannot tell us — is covered in
 * tests/integration/git-worktree-helpers.test.ts.
 *
 * The cwd values here are deliberately paths that do not exist, so the
 * realpath step falls through to the unresolved absolute path and the
 * assertions stay independent of the host filesystem.
 */
describe("getWorktreeRoot", () => {
  it("asks git for the worktree toplevel", () => {
    mockExecFileSync.mockReturnValue("/does/not/exist/project\n");

    expect(getWorktreeRoot("/does/not/exist/project/src")).toBe(
      "/does/not/exist/project",
    );
    expect(mockExecFileSync).toHaveBeenCalledWith(
      GIT,
      ["rev-parse", "--show-toplevel"],
      {
        cwd: "/does/not/exist/project/src",
        env: expect.any(Object),
        windowsHide: true,
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  });

  it("returns null when git fails", () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error("not a git repository");
    });

    expect(getWorktreeRoot("/tmp")).toBeNull();
  });

  it("returns null on empty output", () => {
    mockExecFileSync.mockReturnValue("\n");

    expect(getWorktreeRoot("/tmp")).toBeNull();
  });
});

describe("getGitCommonDir", () => {
  it("asks git for the common git dir", () => {
    mockExecFileSync.mockReturnValue("/does/not/exist/project/.git\n");

    expect(getGitCommonDir("/does/not/exist/project")).toBe(
      "/does/not/exist/project/.git",
    );
    expect(mockExecFileSync).toHaveBeenCalledWith(
      GIT,
      ["rev-parse", "--git-common-dir"],
      {
        cwd: "/does/not/exist/project",
        env: expect.any(Object),
        windowsHide: true,
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  });

  // `--git-common-dir` reports a bare `.git` in a main checkout. Returning
  // that verbatim would give callers a path that only means anything while
  // the process happens to be in that directory.
  it("resolves a cwd-relative answer against cwd", () => {
    mockExecFileSync.mockReturnValue(".git\n");

    expect(getGitCommonDir("/does/not/exist/project")).toBe(
      resolve("/does/not/exist/project", ".git"),
    );
  });

  it("returns null when git fails", () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error("not a git repository");
    });

    expect(getGitCommonDir("/tmp")).toBeNull();
  });
});

/**
 * Porcelain parsing and the empty-list paths. The shape of real output —
 * which entry git lists first, what a detached or bare entry looks like —
 * is pinned against real repositories in
 * tests/integration/git-worktree-helpers.test.ts.
 *
 * Paths do not exist, so realpath falls through and the assertions stay
 * independent of the host filesystem.
 */
describe("listWorktrees", () => {
  const MAIN = "/does/not/exist/project";
  const LINKED = "/does/not/exist/project-side";

  it("asks git for the porcelain worktree list with a short timeout", async () => {
    const spawned = fakeSpawn({ stdout: `worktree ${MAIN}\nHEAD aaa111\nbranch refs/heads/main\n\n` });
    mockSpawn.mockImplementation(spawned.impl);

    await listWorktrees(MAIN);

    expect(spawned.calls).toHaveLength(1);
    expect(spawned.calls[0].cmd).toEqual(GIT);
    expect(spawned.calls[0].args).toEqual(["worktree", "list", "--porcelain"]);
    expect(spawned.calls[0].opts.cwd).toBe(MAIN);
    // Captured, never inherited: probing a non-repository must not print
    // `fatal: not a git repository` onto the user's terminal.
    expect(spawned.calls[0].opts.stdio).toEqual(["pipe", "pipe", "pipe"]);
  });

  it("main checkout only", async () => {
    mockSpawn.mockImplementation(
      fakeSpawn({ stdout: `worktree ${MAIN}\nHEAD aaa111\nbranch refs/heads/main\n\n` }).impl,
    );

    expect(await listWorktrees(MAIN)).toEqual([
      { path: MAIN, branch: "main", head: "aaa111", isMain: true, detached: false, bare: false },
    ]);
  });

  it("main checkout plus a linked worktree, main first", async () => {
    mockSpawn.mockImplementation(
      fakeSpawn({
        stdout: [
          `worktree ${MAIN}`, "HEAD aaa111", "branch refs/heads/main", "",
          `worktree ${LINKED}`, "HEAD bbb222", "branch refs/heads/side", "",
        ].join("\n"),
      }).impl,
    );

    expect(await listWorktrees(LINKED)).toEqual([
      { path: MAIN, branch: "main", head: "aaa111", isMain: true, detached: false, bare: false },
      { path: LINKED, branch: "side", head: "bbb222", isMain: false, detached: false, bare: false },
    ]);
  });

  it("detached worktree has no branch", async () => {
    mockSpawn.mockImplementation(
      fakeSpawn({
        stdout: [
          `worktree ${MAIN}`, "HEAD aaa111", "branch refs/heads/main", "",
          `worktree ${LINKED}`, "HEAD bbb222", "detached", "",
        ].join("\n"),
      }).impl,
    );

    const [, detached] = await listWorktrees(MAIN);
    expect(detached).toEqual({
      path: LINKED, branch: null, head: "bbb222", isMain: false, detached: true, bare: false,
    });
  });

  it("bare repository has neither branch nor HEAD", async () => {
    mockSpawn.mockImplementation(
      fakeSpawn({ stdout: `worktree ${MAIN}.git\nbare\n\n` }).impl,
    );

    expect(await listWorktrees(MAIN)).toEqual([
      { path: `${MAIN}.git`, branch: null, head: null, isMain: true, detached: false, bare: true },
    ]);
  });

  // `locked` and `prunable` exist today; a future git may add more. None of
  // them should empty the list or attach to the wrong entry.
  it("skips attribute lines it does not know", async () => {
    mockSpawn.mockImplementation(
      fakeSpawn({
        stdout: [
          `worktree ${MAIN}`, "HEAD aaa111", "branch refs/heads/main", "",
          `worktree ${LINKED}`, "HEAD bbb222", "detached", "locked reason with spaces", "prunable gitdir file points to non-existent location", "",
        ].join("\n"),
      }).impl,
    );

    const list = await listWorktrees(MAIN);
    expect(list.map((w) => w.path)).toEqual([MAIN, LINKED]);
    expect(list[1].detached).toBe(true);
  });

  it("returns [] outside a repository", async () => {
    mockSpawn.mockImplementation(
      fakeSpawn({ stderr: "fatal: not a git repository (or any of the parent directories): .git\n", code: 128 }).impl,
    );

    expect(await listWorktrees("/does/not/exist/plain-dir")).toEqual([]);
  });

  it("returns [] when git is not installed", async () => {
    const failure = Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" });
    mockSpawn.mockImplementation(fakeSpawn({ spawnError: failure }).impl);

    expect(await listWorktrees(MAIN)).toEqual([]);
  });

  it("returns [] when git produces no entries", async () => {
    mockSpawn.mockImplementation(fakeSpawn({ stdout: "" }).impl);

    expect(await listWorktrees(MAIN)).toEqual([]);
  });
});

describe("spawnTool", () => {
  it("resolves with exit code on success (inherit stdio)", async () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    const promise = spawnTool("node", ["script.js"], { cwd: "/project" });

    // Simulate process exit
    child.emit("close", 0);

    const result = await promise;

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
    expect(mockSpawn).toHaveBeenCalledWith("node", ["script.js"], {
      cwd: "/project",
      env: undefined,
      stdio: "inherit",
      windowsHide: true,
    });
  });

  it("resolves with non-zero exit code on failure", async () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    const promise = spawnTool("node", ["bad.js"]);
    child.emit("close", 1);

    const result = await promise;
    expect(result.exitCode).toBe(1);
  });

  it("captures stdout and stderr when stdio is pipe", async () => {
    const child = createMockChild({ pipe: true });
    mockSpawn.mockReturnValue(child as never);

    const promise = spawnTool("node", ["script.js"], { stdio: "pipe" });

    // Simulate output
    child.stdout!.emit("data", Buffer.from("hello "));
    child.stdout!.emit("data", Buffer.from("world\n"));
    child.stderr!.emit("data", Buffer.from("warning\n"));
    child.emit("close", 0);

    const result = await promise;

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("hello world\n");
    expect(result.stderr).toBe("warning\n");
    expect(mockSpawn).toHaveBeenCalledWith("node", ["script.js"], {
      cwd: undefined,
      env: undefined,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
  });

  it("resolves with exitCode 1 on spawn error", async () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    const promise = spawnTool("nonexistent", []);
    child.emit("error", new Error("ENOENT"));

    const result = await promise;
    expect(result.exitCode).toBe(1);
  });

  it("handles detached mode — fire and forget", async () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    const result = await spawnTool("node", ["daemon.js"], { detached: true });

    expect(result.exitCode).toBe(0);
    expect(child.unref).toHaveBeenCalled();
    expect(mockSpawn).toHaveBeenCalledWith("node", ["daemon.js"], {
      cwd: undefined,
      env: undefined,
      stdio: "ignore",
      detached: true,
      windowsHide: true,
    });
  });

  it("defaults exitCode to 1 when close code is null", async () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    const promise = spawnTool("node", ["script.js"]);
    child.emit("close", null);

    const result = await promise;
    expect(result.exitCode).toBe(1);
  });

  it("passes env to spawn options", async () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    const env = { ...process.env, FOO: "bar" };
    const promise = spawnTool("node", ["script.js"], { env });
    child.emit("close", 0);

    await promise;

    expect(mockSpawn).toHaveBeenCalledWith("node", ["script.js"], {
      cwd: undefined,
      env,
      stdio: "inherit",
      windowsHide: true,
    });
  });
});

describe("spawnManaged", () => {
  it("parentWatch: tells the child this pid and runs this process's own node, not a PATH shim", () => {
    mockSpawn.mockReturnValue(createMockChild({ pipe: true }) as never);

    spawnManaged("node", ["cli.js", "work"], { stdio: "pipe", parentWatch: true, env: { KEEP: "1" } });

    const [cmd, args, options] = mockSpawn.mock.calls.at(-1)!;
    expect(cmd).toBe(process.execPath);
    expect(args).toEqual(["cli.js", "work"]);
    expect(options!.env).toEqual({ KEEP: "1", NDX_PARENT_PID: String(process.pid) });
    expect(options!.detached).toBe(process.platform === "win32" ? true : undefined);
    // An IPC channel: its close is the death signal a recycled pid cannot fake.
    expect(options!.stdio).toEqual(["ignore", "pipe", "pipe", "ipc"]);
  });

  it("parentWatch: offers the IPC channel to node only, and unrefs this end", () => {
    const child = Object.assign(createMockChild({ pipe: true }), { channel: { unref: vi.fn() } });
    mockSpawn.mockReturnValue(child as never);
    spawnManaged("node", ["cli.js"], { parentWatch: true });
    expect(mockSpawn.mock.calls.at(-1)![2]!.stdio).toEqual(["inherit", "inherit", "inherit", "ipc"]);
    expect(child.channel.unref).toHaveBeenCalledTimes(1);

    mockSpawn.mockReturnValue(createMockChild({ pipe: true }) as never);
    spawnManaged("ndx", ["work"], { stdio: "pipe", parentWatch: true });
    expect(mockSpawn.mock.calls.at(-1)![2]!.stdio).toEqual(["ignore", "pipe", "pipe"]);
  });

  it("without parentWatch: leaves the command and env alone", () => {
    mockSpawn.mockReturnValue(createMockChild({ pipe: true }) as never);

    spawnManaged("node", ["cli.js"], { stdio: "pipe", env: { KEEP: "1" } });

    const [cmd, , options] = mockSpawn.mock.calls.at(-1)!;
    expect(cmd).toBe("node");
    expect(options!.env).toEqual({ KEEP: "1" });
    expect(options!.detached).toBeUndefined();
    expect(options!.stdio).toEqual(["ignore", "pipe", "pipe"]);
  });

  it("resolves done promise when child exits (inherit stdio)", async () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    const handle = spawnManaged("node", ["script.js"], { cwd: "/project" });

    expect(handle.pid).toBe(12345);
    child.emit("close", 0);

    const result = await handle.done;
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
  });

  it("captures piped stdout and stderr", async () => {
    const child = createMockChild({ pipe: true });
    mockSpawn.mockReturnValue(child as never);

    const handle = spawnManaged("node", ["script.js"], { stdio: "pipe" });

    child.stdout!.emit("data", Buffer.from("output\n"));
    child.stderr!.emit("data", Buffer.from("warning\n"));
    child.emit("close", 0);

    const result = await handle.done;
    expect(result.stdout).toBe("output\n");
    expect(result.stderr).toBe("warning\n");
  });

  it("appends stdout and stderr to logFile instead of buffering them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "spawn-managed-log-"));
    try {
      const logFile = join(dir, "child.log");
      const child = createMockChild();
      mockSpawn.mockReturnValue(child as never);

      const handle = spawnManaged("node", ["serve.js"], { stdio: "pipe", logFile });

      expect(existsSync(logFile)).toBe(true);
      const stdio = mockSpawn.mock.calls.at(-1)![2]!.stdio as unknown[];
      expect(stdio[0]).toBe("ignore");
      expect(typeof stdio[1]).toBe("number");
      expect(stdio[2]).toBe(stdio[1]);
      child.emit("close", 0);
      expect((await handle.done).stdout).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("streams stdout chunks through onStdout as they arrive", async () => {
    const child = createMockChild({ pipe: true });
    mockSpawn.mockReturnValue(child as never);

    const chunks: string[] = [];
    const handle = spawnManaged("node", ["script.js"], {
      stdio: "pipe",
      onStdout: (chunk) => chunks.push(chunk),
    });

    child.stdout!.emit("data", Buffer.from("phase 1\n"));
    // Each chunk must be delivered while the child is still running —
    // this is what lets a dashboard show live progress.
    expect(chunks).toEqual(["phase 1\n"]);

    child.stdout!.emit("data", Buffer.from("phase 2\n"));
    child.emit("close", 0);

    const result = await handle.done;
    expect(chunks).toEqual(["phase 1\n", "phase 2\n"]);
    // The result still carries the full accumulated text.
    expect(result.stdout).toBe("phase 1\nphase 2\n");
  });

  it("kill sends signal to child process", async () => {
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn().mockReturnValue(true);
    mockSpawn.mockReturnValue(child as never);

    const handle = spawnManaged("node", ["script.js"]);

    expect(handle.kill("SIGINT")).toBe(true);
    expect(child.kill).toHaveBeenCalledWith("SIGINT");

    child.emit("close", null, "SIGINT");
    const result = await handle.done;
    expect(result.exitCode).toBeNull();
  });

  it("kill returns false when child already exited", async () => {
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn().mockImplementation(() => {
      throw new Error("process already exited");
    });
    mockSpawn.mockReturnValue(child as never);

    const handle = spawnManaged("node", ["script.js"]);

    expect(handle.kill("SIGTERM")).toBe(false);

    child.emit("close", 0);
    await handle.done;
  });

  it("resolves with exitCode 1 on spawn error", async () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    const handle = spawnManaged("nonexistent", []);
    child.emit("error", new Error("ENOENT"));

    const result = await handle.done;
    expect(result.exitCode).toBe(1);
  });

  it("kills child and resolves with null exitCode on timeout", async () => {
    vi.useFakeTimers();
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn().mockReturnValue(true);
    mockSpawn.mockReturnValue(child as never);

    const handle = spawnManaged("node", ["slow.js"], { timeout: 5000 });

    // Advance past the timeout
    vi.advanceTimersByTime(5000);

    const result = await handle.done;
    expect(result.exitCode).toBeNull();
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    vi.useRealTimers();
  });

  it("clears SIGKILL escalation when child exits after timeout", async () => {
    vi.useFakeTimers();
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn().mockReturnValue(true);
    mockSpawn.mockReturnValue(child as never);

    const handle = spawnManaged("node", ["slow.js"], { timeout: 5000 });

    vi.advanceTimersByTime(5000);
    const result = await handle.done;
    expect(result.exitCode).toBeNull();
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    child.emit("close", 0);
    vi.advanceTimersByTime(5000);
    expect(child.kill).not.toHaveBeenCalledWith("SIGKILL");

    vi.useRealTimers();
  });

  it("clears timeout when child exits before deadline", async () => {
    vi.useFakeTimers();
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn();
    mockSpawn.mockReturnValue(child as never);

    const handle = spawnManaged("node", ["fast.js"], { timeout: 10000 });

    // Child exits normally before the timeout
    child.emit("close", 0);

    const result = await handle.done;
    expect(result.exitCode).toBe(0);
    expect(child.kill).not.toHaveBeenCalled();

    vi.useRealTimers();
  });
});

describe("spawnTool timeout", () => {
  it("kills child and resolves with null exitCode on timeout", async () => {
    vi.useFakeTimers();
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn().mockReturnValue(true);
    mockSpawn.mockReturnValue(child as never);

    const promise = spawnTool("node", ["slow.js"], { timeout: 3000 });

    vi.advanceTimersByTime(3000);

    const result = await promise;
    expect(result.exitCode).toBeNull();
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    vi.useRealTimers();
  });

  it("clears SIGKILL escalation when child exits after timeout", async () => {
    vi.useFakeTimers();
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn().mockReturnValue(true);
    mockSpawn.mockReturnValue(child as never);

    const promise = spawnTool("node", ["slow.js"], { timeout: 3000 });

    vi.advanceTimersByTime(3000);
    const result = await promise;
    expect(result.exitCode).toBeNull();
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    child.emit("close", 0);
    vi.advanceTimersByTime(5000);
    expect(child.kill).not.toHaveBeenCalledWith("SIGKILL");

    vi.useRealTimers();
  });

  it("escalates to SIGKILL after grace period", async () => {
    vi.useFakeTimers();
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn().mockReturnValue(true);
    mockSpawn.mockReturnValue(child as never);

    spawnTool("node", ["stuck.js"], { timeout: 1000 });

    // Trigger initial timeout
    vi.advanceTimersByTime(1000);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    // Advance to SIGKILL escalation (5 seconds)
    vi.advanceTimersByTime(5000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");

    vi.useRealTimers();
  });

  it("clears timeout when child exits before deadline", async () => {
    vi.useFakeTimers();
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn();
    mockSpawn.mockReturnValue(child as never);

    const promise = spawnTool("node", ["fast.js"], { timeout: 10000 });

    child.emit("close", 0);

    const result = await promise;
    expect(result.exitCode).toBe(0);
    expect(child.kill).not.toHaveBeenCalled();

    vi.useRealTimers();
  });

  it("does not apply timeout when timeout is 0", async () => {
    vi.useFakeTimers();
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn();
    mockSpawn.mockReturnValue(child as never);

    const promise = spawnTool("node", ["script.js"], { timeout: 0 });

    // Advance well past what would be a timeout
    vi.advanceTimersByTime(60000);
    expect(child.kill).not.toHaveBeenCalled();

    child.emit("close", 0);
    const result = await promise;
    expect(result.exitCode).toBe(0);

    vi.useRealTimers();
  });
});

describe("ProcessPool", () => {
  it("rejects limit < 1", () => {
    expect(() => new ProcessPool(0)).toThrow(RangeError);
    expect(() => new ProcessPool(-1)).toThrow(RangeError);
  });

  it("exposes limit and active count", () => {
    const pool = new ProcessPool(3);
    expect(pool.limit).toBe(3);
    expect(pool.active).toBe(0);
  });

  it("tracks active count for spawn()", async () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    const pool = new ProcessPool(2);
    const promise = pool.spawn("node", ["a.js"]);
    expect(pool.active).toBe(1);

    child.emit("close", 0);
    await promise;
    expect(pool.active).toBe(0);
  });

  it("tracks active count for spawnManaged()", async () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    const pool = new ProcessPool(2);
    const handle = pool.spawnManaged("node", ["a.js"]);
    expect(pool.active).toBe(1);

    child.emit("close", 0);
    await handle.done;

    // Allow the .then cleanup to run
    await new Promise((r) => setTimeout(r, 0));
    expect(pool.active).toBe(0);
  });

  it("throws ProcessLimitError when pool is full (spawn)", () => {
    const children = [createMockChild(), createMockChild()];
    let idx = 0;
    mockSpawn.mockImplementation(() => children[idx++] as never);

    const pool = new ProcessPool(2);
    pool.spawn("node", ["a.js"]);
    pool.spawn("node", ["b.js"]);

    expect(() => pool.spawn("node", ["c.js"])).toThrow(ProcessLimitError);
    expect(() => pool.spawn("node", ["c.js"])).toThrow("Concurrent process limit reached (max 2)");
  });

  it("throws ProcessLimitError when pool is full (spawnManaged)", () => {
    const children = [createMockChild(), createMockChild()];
    let idx = 0;
    mockSpawn.mockImplementation(() => children[idx++] as never);

    const pool = new ProcessPool(2);
    pool.spawnManaged("node", ["a.js"]);
    pool.spawnManaged("node", ["b.js"]);

    expect(() => pool.spawnManaged("node", ["c.js"])).toThrow(ProcessLimitError);
  });

  it("releases slot after process completes, allowing new spawns", async () => {
    const child1 = createMockChild();
    const child2 = createMockChild();
    let idx = 0;
    const children = [child1, child2];
    mockSpawn.mockImplementation(() => children[idx++] as never);

    const pool = new ProcessPool(1);
    const p1 = pool.spawn("node", ["a.js"]);
    expect(pool.active).toBe(1);

    // Can't spawn more
    expect(() => pool.spawn("node", ["b.js"])).toThrow(ProcessLimitError);

    // Complete first process
    child1.emit("close", 0);
    await p1;
    expect(pool.active).toBe(0);

    // Now we can spawn again
    const p2 = pool.spawn("node", ["b.js"]);
    expect(pool.active).toBe(1);
    child2.emit("close", 0);
    await p2;
  });
});

describe("killWithFallback", () => {
  it("sends SIGTERM and resolves when process exits within grace period", async () => {
    vi.useFakeTimers();
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn().mockReturnValue(true);
    mockSpawn.mockReturnValue(child as never);

    const handle = spawnManaged("node", ["script.js"]);
    const shutdownPromise = killWithFallback(handle, 5_000);

    // SIGTERM should be sent immediately
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    // Process exits cleanly before grace period
    child.emit("close", 0);

    await shutdownPromise;

    // SIGKILL should NOT have been sent
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    vi.useRealTimers();
  });

  it("sends SIGKILL after grace period if process does not exit", async () => {
    vi.useFakeTimers();
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn().mockReturnValue(true);
    mockSpawn.mockReturnValue(child as never);

    const handle = spawnManaged("node", ["stuck.js"]);
    const shutdownPromise = killWithFallback(handle, 2_000);

    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    // Advance past the grace period — process still running
    await vi.advanceTimersByTimeAsync(2_000);

    // SIGKILL should have been sent
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");

    // Process finally exits (after SIGKILL)
    child.emit("close", null);
    await shutdownPromise;

    expect(vi.getTimerCount()).toBe(0);

    vi.useRealTimers();
  });

  it("resolves immediately when pid is undefined", async () => {
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn();
    child.pid = undefined as unknown as number;
    mockSpawn.mockReturnValue(child as never);

    const handle = spawnManaged("node", ["script.js"]);
    // Should resolve without sending any signals
    await killWithFallback(handle, 5_000);

    expect(child.kill).not.toHaveBeenCalled();
  });

  it("does not send SIGKILL when process exits right at grace period boundary", async () => {
    vi.useFakeTimers();
    const child = createMockChild() as ReturnType<typeof createMockChild> & {
      kill: ReturnType<typeof vi.fn>;
    };
    child.kill = vi.fn().mockReturnValue(true);
    mockSpawn.mockReturnValue(child as never);

    const handle = spawnManaged("node", ["script.js"]);
    const shutdownPromise = killWithFallback(handle, 1_000);

    // Process exits just before the grace period
    child.emit("close", 0);
    await vi.advanceTimersByTimeAsync(500);

    await shutdownPromise;

    // Only SIGTERM, no SIGKILL
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    vi.useRealTimers();
  });
});

// ---------------------------------------------------------------------------
// quoteWindowsToken
// ---------------------------------------------------------------------------

describe("quoteWindowsToken", () => {
  it("quotes a plain token unconditionally", () => {
    expect(quoteWindowsToken("claude")).toBe('"claude"');
  });

  it("quotes a plain flag unconditionally", () => {
    expect(quoteWindowsToken("--print")).toBe('"--print"');
  });

  it("quotes a path without spaces unconditionally", () => {
    expect(quoteWindowsToken("C:\\tools\\claude.cmd")).toBe('"C:\\tools\\claude.cmd"');
  });

  it("wraps a token with spaces in double quotes", () => {
    expect(quoteWindowsToken("hello world")).toBe('"hello world"');
  });

  it("wraps a binary path with spaces in double quotes", () => {
    expect(quoteWindowsToken("C:\\Program Files\\claude\\claude.cmd")).toBe(
      '"C:\\Program Files\\claude\\claude.cmd"',
    );
  });

  it("escapes embedded double quotes by doubling them", () => {
    expect(quoteWindowsToken('has"quote')).toBe('"has""quote"');
  });

  it("escapes embedded double quotes and wraps when both spaces and quotes present", () => {
    expect(quoteWindowsToken('say "hello"')).toBe('"say ""hello"""');
  });

  // --- audit-remediation edge cases (GH #37 / #68) ---

  it("quotes a token containing cmd.exe metacharacters (no space/quote)", () => {
    // C:\Users\Tom&Jerry\out.txt — the & would split the command if unquoted.
    expect(quoteWindowsToken("C:\\Users\\Tom&Jerry\\out.txt")).toBe(
      '"C:\\Users\\Tom&Jerry\\out.txt"',
    );
  });

  it("turns an empty token into a quoted empty string", () => {
    expect(quoteWindowsToken("")).toBe('""');
  });

  it("doubles a trailing backslash run before the appended closing quote", () => {
    // A spaced path ending in a backslash must not merge with the next arg.
    expect(quoteWindowsToken("C:\\dir with space\\")).toBe('"C:\\dir with space\\\\"');
  });

  it("doubles a backslash run immediately preceding an embedded quote", () => {
    // token: a\"b  →  backslash doubled, quote doubled
    expect(quoteWindowsToken('a\\"b')).toBe('"a\\\\""b"');
  });

  it("does not double interior backslashes not adjacent to a quote", () => {
    expect(quoteWindowsToken("a\\b\\c")).toBe('"a\\b\\c"');
  });
});

// ---------------------------------------------------------------------------
// buildWindowsCliCommandLine
// ---------------------------------------------------------------------------

describe("buildWindowsCliCommandLine", () => {
  it("quotes every arg and leaves a bare binary name unquoted", () => {
    expect(buildWindowsCliCommandLine("claude", ["--print", "hello"])).toBe(
      'claude "--print" "hello"',
    );
  });

  // Quoting the command name suppresses cmd.exe PATHEXT resolution, so cmd
  // matches an exact filename on PATH and finds the extensionless POSIX script
  // that pnpm/npm global installs place beside the .CMD shim — CreateProcess
  // then fails with "The system cannot find the path specified."
  it("leaves bare names unquoted so cmd.exe PATHEXT resolution still applies", () => {
    for (const bare of ["pnpm", "claude", "codex", "node", "some-cli", "cli_v2.1"]) {
      expect(buildWindowsCliCommandLine(bare, ["--version"])).toBe(`${bare} "--version"`);
    }
  });

  it("quotes a binary path that contains spaces", () => {
    expect(
      buildWindowsCliCommandLine("C:\\Program Files\\claude\\claude.cmd", ["--print"]),
    ).toBe('"C:\\Program Files\\claude\\claude.cmd" "--print"');
  });

  it("quotes a binary that contains a path separator or metacharacter", () => {
    expect(buildWindowsCliCommandLine("C:\\tools\\claude.cmd", [])).toBe(
      '"C:\\tools\\claude.cmd"',
    );
    expect(buildWindowsCliCommandLine("./local-cli", [])).toBe('"./local-cli"');
    expect(buildWindowsCliCommandLine("weird&name", [])).toBe('"weird&name"');
    expect(buildWindowsCliCommandLine("", ["--print"])).toBe('"" "--print"');
  });

  it("quotes an arg that contains spaces", () => {
    expect(buildWindowsCliCommandLine("claude", ["--print", "hello world"])).toBe(
      'claude "--print" "hello world"',
    );
  });

  it("handles empty args list", () => {
    expect(buildWindowsCliCommandLine("claude", [])).toBe("claude");
  });

  it("keeps an empty positional arg as a quoted empty string", () => {
    expect(buildWindowsCliCommandLine("claude", ["", "--print"])).toBe(
      'claude "" "--print"',
    );
  });

  it("quotes both binary and arg when both contain spaces", () => {
    expect(
      buildWindowsCliCommandLine("C:\\My Tools\\claude.cmd", ["--message", "hi there"]),
    ).toBe('"C:\\My Tools\\claude.cmd" "--message" "hi there"');
  });
});

// ---------------------------------------------------------------------------
// spawnCli
// ---------------------------------------------------------------------------

describe("spawnCli", () => {
  // cmd.exe is spawned from SystemRoot; pin it so the Windows cases read the same on every host.
  beforeEach(() => {
    vi.stubEnv("SystemRoot", "C:\\Windows");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("on non-Windows, spawns the binary directly without shell", () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    spawnCli("claude", ["--print", "hello"], { _platform: "linux" });

    expect(mockSpawn).toHaveBeenCalledWith(
      "claude",
      ["--print", "hello"],
      expect.objectContaining({ cwd: undefined, env: undefined }),
    );
    const spawnOpts = mockSpawn.mock.calls[0][2] as Record<string, unknown>;
    expect(spawnOpts.shell).toBeFalsy();
    expect(spawnOpts.windowsVerbatimArguments).toBeUndefined();
  });

  it("leads its own process group only when asked, and only where there are groups", () => {
    mockSpawn.mockReturnValue(createMockChild() as never);
    for (const [treeKill, _platform] of [[true, "linux"], [false, "linux"], [true, "win32"]] as const) {
      spawnCli("app", [], { treeKill, _platform });
    }
    const detached = mockSpawn.mock.calls.map((call) => (call[2] as { detached?: boolean }).detached);
    expect(detached).toEqual([true, undefined, undefined]);
  });

  it("on Windows, spawns via cmd.exe with windowsVerbatimArguments and no shell", () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    spawnCli("claude.cmd", ["--print", "hi"], { _platform: "win32" });

    expect(mockSpawn).toHaveBeenCalledWith(
      "C:\\Windows\\System32\\cmd.exe",
      ["/d", "/v:off", "/s", "/c", '"claude.cmd "--print" "hi""'],
      expect.objectContaining({ windowsVerbatimArguments: true }),
    );
    const spawnOpts = mockSpawn.mock.calls[0][2] as Record<string, unknown>;
    expect(spawnOpts.shell).toBeFalsy();
  });

  it("on Windows, quotes binary path with spaces in the verbatim command line", () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    spawnCli("C:\\Program Files\\claude\\claude.cmd", ["--print"], { _platform: "win32" });

    expect(mockSpawn).toHaveBeenCalledWith(
      "C:\\Windows\\System32\\cmd.exe",
      ["/d", "/v:off", "/s", "/c", '""C:\\Program Files\\claude\\claude.cmd" "--print""'],
      expect.objectContaining({ windowsVerbatimArguments: true }),
    );
  });

  // Spawned by bare name with cwd = the project, Windows looks for cmd.exe in
  // the project first: a committed cmd.exe would run every vendor CLI spawn.
  it("on Windows, runs cmd.exe from SystemRoot, never by bare name", () => {
    mockSpawn.mockReturnValue(createMockChild() as never);
    vi.stubEnv("SystemRoot", "D:\\WinRoot");

    spawnCli("claude", ["-p"], { _platform: "win32", cwd: "C:\\project", searchPathOnly: true, env: { PATH: "" } });

    expect(mockSpawn.mock.calls[0][0]).toBe("D:\\WinRoot\\System32\\cmd.exe");
  });

  // Path-only is the default: a vendor spawn that does not ask for it (Sidecar
  // sessions) still keeps cmd.exe, and everything it starts, out of the project.
  it("on Windows, keeps the child out of cwd by default, and only an explicit false opts out", () => {
    mockSpawn.mockReturnValue(createMockChild() as never);
    const env = { PATH: "", KEEP: "1" };

    spawnCli("claude", ["-p"], { _platform: "win32", cwd: "C:\\project", env });
    spawnCli("rex", ["status"], { _platform: "win32", cwd: "C:\\project", env, searchPathOnly: false });

    const [byDefault, optedOut] = mockSpawn.mock.calls.map((call) => (call[2] as { env?: NodeJS.ProcessEnv }).env);
    expect(byDefault).toMatchObject({ KEEP: "1", NoDefaultCurrentDirectoryInExePath: "1" });
    expect(optedOut).toBe(env);
  });

  it("returns the live ChildProcess", () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    const result = spawnCli("claude", ["--print"], { _platform: "linux" });

    expect(result).toBe(child);
  });

  it("passes cwd and env to spawn", () => {
    const child = createMockChild();
    mockSpawn.mockReturnValue(child as never);

    const env = { PATH: "/usr/bin" };
    spawnCli("claude", [], { cwd: "/work", env, _platform: "linux" });

    expect(mockSpawn).toHaveBeenCalledWith(
      "claude",
      [],
      expect.objectContaining({ cwd: "/work", env }),
    );
  });
});

// ---------------------------------------------------------------------------
// diagnoseCliInvocation
// ---------------------------------------------------------------------------

describe("diagnoseCliInvocation", () => {
  it("returns onPath:true with trimmed resolved path when binary is on PATH", () => {
    mockExecFileSync.mockReturnValue("/usr/local/bin/claude\n");

    const result = diagnoseCliInvocation("claude");

    expect(result.onPath).toBe(true);
    expect(result.resolvedPath).toBe("/usr/local/bin/claude");
    expect(result.message).toContain("/usr/local/bin/claude");
  });

  it("message names the invocability cause when binary is on PATH", () => {
    mockExecFileSync.mockReturnValue("/usr/local/bin/claude\n");

    const result = diagnoseCliInvocation("claude");

    expect(result.message).toMatch(/not.*invokable|\.cmd shim|spaces/i);
  });

  it("includes generic fix hint (no configKey) when binary is on PATH", () => {
    mockExecFileSync.mockReturnValue("/usr/local/bin/claude\n");

    const result = diagnoseCliInvocation("claude");

    expect(result.message).toMatch(/full.*path|path.*explicitly/i);
  });

  it("includes configKey in fix hint when binary is on PATH", () => {
    mockExecFileSync.mockReturnValue("C:\\tools\\claude.cmd\r\n");

    const result = diagnoseCliInvocation("claude", "llm.claude.cli_path");

    expect(result.onPath).toBe(true);
    expect(result.resolvedPath).toBe("C:\\tools\\claude.cmd");
    expect(result.message).toContain("llm.claude.cli_path");
  });

  it("picks the first non-empty line from multi-line where output", () => {
    mockExecFileSync.mockReturnValue("C:\\tools\\claude.cmd\r\nC:\\other\\claude.exe\r\n");

    const result = diagnoseCliInvocation("claude");

    expect(result.resolvedPath).toBe("C:\\tools\\claude.cmd");
  });

  it("returns onPath:false with null resolvedPath when binary not found", () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error("not found");
    });

    const result = diagnoseCliInvocation("claude");

    expect(result.onPath).toBe(false);
    expect(result.resolvedPath).toBeNull();
    expect(result.message).toMatch(/not found.*PATH|PATH.*not found/i);
  });

  it("includes generic install hint (no configKey) when binary not found", () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error("not found");
    });

    const result = diagnoseCliInvocation("claude");

    expect(result.message).toMatch(/install.*claude/i);
  });

  it("includes configKey in fix hint when binary not found", () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error("not found");
    });

    const result = diagnoseCliInvocation("codex", "llm.codex.cli_path");

    expect(result.onPath).toBe(false);
    expect(result.message).toContain("llm.codex.cli_path");
  });

  it("message names the binary when not found", () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error("not found");
    });

    const result = diagnoseCliInvocation("mybin");

    expect(result.message).toContain("mybin");
  });

  // --- absolute-path diagnosis (audit-remediation, GH #68) ---
  // `where` errors ('Invalid pattern') on absolute paths, so an absolute
  // configured cli_path must be diagnosed via existsSync, not resolveExecutablePath.

  it("diagnoses an existing absolute path as present-but-failed (existsSync branch)", () => {
    // process.execPath is a real absolute path — existsSync returns true.
    const result = diagnoseCliInvocation(process.execPath, "llm.claude.cli_path");

    expect(result.onPath).toBe(true);
    expect(result.resolvedPath).toBe(process.execPath);
    expect(result.message).toContain("exists but could not be run");
    expect(result.message).toContain("llm.claude.cli_path");
    // where/which must NOT be consulted for absolute paths.
    expect(mockExecFileSync).not.toHaveBeenCalled();
  });

  it("diagnoses a missing absolute path as 'configured path does not exist'", () => {
    const missing = resolve("definitely-not-a-real-binary-xyz.cmd");

    const result = diagnoseCliInvocation(missing, "llm.codex.cli_path");

    expect(result.onPath).toBe(false);
    expect(result.resolvedPath).toBeNull();
    expect(result.message).toContain("configured path does not exist");
    expect(result.message).toContain(missing);
    expect(result.message).toContain("llm.codex.cli_path");
    expect(mockExecFileSync).not.toHaveBeenCalled();
  });

  it("does not produce a nested '/path/to/C:\\...' hint for an absolute path", () => {
    const missing = resolve("nope-missing-binary.cmd");

    const result = diagnoseCliInvocation(missing, "llm.codex.cli_path");

    expect(result.message).not.toContain("/path/to/");
  });

  it("modernizes the on-PATH message away from stale 'not directly invokable' wording", () => {
    mockExecFileSync.mockReturnValue("/usr/local/bin/claude\n");

    const result = diagnoseCliInvocation("claude", "llm.claude.cli_path");

    expect(result.message).not.toContain("not directly invokable");
    expect(result.message).toMatch(/exited non-zero|PATH.*mismatch|broken .cmd shim/i);
  });
});

// ---------------------------------------------------------------------------
// isCliNotFoundError — anchored not-found detection
// ---------------------------------------------------------------------------

describe("isCliNotFoundError", () => {
  it("matches cmd.exe 'is not recognized' naming the binary", () => {
    const stderr =
      "'claude.cmd' is not recognized as an internal or external command,\r\n" +
      "operable program or batch file.";
    expect(isCliNotFoundError(stderr, "claude.cmd")).toBe(true);
  });

  it("matches when the binary appears as a full path", () => {
    const bin = "C:\\tools\\claude.cmd";
    const stderr = `'${bin}' is not recognized as an internal or external command`;
    expect(isCliNotFoundError(stderr, bin)).toBe(true);
  });

  it("matches via basename when stderr names only the basename", () => {
    const stderr = "'claude.cmd' is not recognized as an internal or external command";
    expect(isCliNotFoundError(stderr, "C:\\tools\\claude.cmd")).toBe(true);
  });

  it("does NOT match generic task stderr that doesn't name the binary", () => {
    // A legitimate run whose subcommand printed a generic Windows error must
    // not be misclassified as a missing CLI.
    const stderr = "The system cannot find the file specified.\nfoo.txt could not be opened";
    expect(isCliNotFoundError(stderr, "claude")).toBe(false);
  });

  it("does NOT match when there is no not-found phrase at all", () => {
    expect(isCliNotFoundError("claude: some other failure", "claude")).toBe(false);
  });

  it("returns false for empty stderr", () => {
    expect(isCliNotFoundError("", "claude")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// diagnoseCliNotFound — anchoring + existsSync/PATH reality check
// ---------------------------------------------------------------------------

describe("diagnoseCliNotFound", () => {
  it("returns null (no reality check) when stderr has no not-found phrase", () => {
    // No PATH lookup should happen — fast path.
    expect(diagnoseCliNotFound("codex exited with code 1", "codex")).toBeNull();
    expect(mockExecFileSync).not.toHaveBeenCalled();
  });

  it("classifies the definitive cmd.exe 'is not recognized' as not-found", () => {
    const bin = resolve("missing-claude.cmd");
    const stderr = `'${bin}' is not recognized as an internal or external command`;
    const msg = diagnoseCliNotFound(stderr, bin, "llm.claude.cli_path");
    expect(msg).not.toBeNull();
    expect(msg).toContain("llm.claude.cli_path");
    expect(msg).toContain("is not recognized"); // raw detail preserved
  });

  it("classifies a genuinely missing binary even when cmd omits the name (generic path message)", () => {
    // Real win32 behaviour: cmd.exe prints "The system cannot find the path
    // specified." with NO binary name for a missing absolute path.
    const missing = resolve("no-such-binary.cmd");
    const stderr = "The system cannot find the path specified.";
    const msg = diagnoseCliNotFound(stderr, missing, "llm.codex.cli_path");
    expect(msg).not.toBeNull();
    expect(msg).toContain("configured path does not exist");
  });

  it("does NOT reclassify a generic error from an EXISTING binary's own work", () => {
    // process.execPath exists → the generic stderr is the CLI's own output.
    const msg = diagnoseCliNotFound(
      "The system cannot find the file specified.",
      process.execPath,
    );
    expect(msg).toBeNull();
  });
});

describe("spawnTool — detached with a log file", () => {
  it("wires the child's stdout and stderr to the file, detaches, unrefs, and returns the pid", async () => {
    const { mkdtempSync, rmSync, existsSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "spawn-log-"));
    const logFile = join(dir, "child.log");
    const unref = vi.fn();
    let captured: Record<string, unknown> | undefined;
    vi.mocked(spawn).mockImplementation(((_cmd: string, _args: string[], opts: Record<string, unknown>) => {
      captured = opts;
      return { pid: 4242, unref } as never;
    }) as never);
    try {
      const result = await spawnTool("node", ["-e", "1"], { detached: true, detachedLogFile: logFile });
      expect(result).toEqual({ exitCode: 0, pid: 4242, stdout: "", stderr: "" });
      expect(unref).toHaveBeenCalledTimes(1);
      expect(captured?.detached).toBe(true);
      const stdio = captured?.stdio as unknown[];
      expect(stdio[0]).toBe("ignore");
      expect(typeof stdio[1]).toBe("number");
      expect(stdio[2]).toBe(stdio[1]);
      expect(existsSync(logFile)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("discards output when no log file is given", async () => {
    const unref = vi.fn();
    let captured: Record<string, unknown> | undefined;
    vi.mocked(spawn).mockImplementation(((_cmd: string, _args: string[], opts: Record<string, unknown>) => {
      captured = opts;
      return { pid: 7, unref } as never;
    }) as never);
    const result = await spawnTool("node", ["-e", "1"], { detached: true });
    expect(result.pid).toBe(7);
    expect(captured?.stdio).toBe("ignore");
  });
});
