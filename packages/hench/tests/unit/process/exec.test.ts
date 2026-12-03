import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock child_process before importing the module under test.
//
// `exec` SPAWNS rather than calling execFile: execFile builds its own options
// object for spawn and drops anything outside its curated set, `detached`
// included, so it cannot make a child a process-group leader. execFile stays
// mocked because execStdout and getCurrentHead still use it.
vi.mock("node:child_process", () => ({
  execFile: vi.fn(),
  execFileSync: vi.fn(),
  spawn: vi.fn(),
}));

import { EventEmitter } from "node:events";
import { execFile, execFileSync, spawn } from "node:child_process";
import { exec, execStdout, execShellCmd, getCurrentHead } from "../../../src/process/exec.js";

const mockExecFile = vi.mocked(execFile);
const mockExecFileSync = vi.mocked(execFileSync);
const mockSpawn = vi.mocked(spawn);
/** On Windows the git helpers run git by the absolute path PATH gives, never by bare name. */
const GIT = process.platform === "win32" ? expect.stringMatching(/[\\/]git\.(exe|com)$/i) : "git";

/**
 * Minimal spawn stand-in: emits stream data, then `close`.
 *
 * Events fire asynchronously because `exec` attaches its listeners right after
 * spawn returns. No pid, so terminateProcessTree short-circuits to a direct kill
 * rather than calling process.kill(-pid) for real on the host.
 */
function fakeSpawn(out = "", err = "", code: number | null = 0) {
  const calls: { cmd: string; args: string[]; opts: Record<string, unknown> }[] = [];
  const impl = ((cmd: string, args: string[], opts: Record<string, unknown>) => {
    calls.push({ cmd, args, opts });
    const child = new EventEmitter() as EventEmitter & Record<string, unknown>;
    const stdout = new EventEmitter();
    const stderr = new EventEmitter();
    Object.assign(child, {
      pid: undefined,
      exitCode: null,
      signalCode: null,
      stdout,
      stderr,
      stdin: { end: () => {} },
      kill: () => true,
    });
    setImmediate(() => {
      if (out) stdout.emit("data", Buffer.from(out));
      if (err) stderr.emit("data", Buffer.from(err));
      child.emit("close", code, null);
    });
    return child as unknown as ReturnType<typeof spawn>;
  }) as unknown as typeof spawn;
  return { impl, calls };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("exec", () => {
  it("resolves with structured output on success", async () => {
    mockSpawn.mockImplementation(fakeSpawn("hello world\n").impl);

    const result = await exec("echo", ["hello"], { cwd: "/tmp", timeout: 5000 });

    expect(result.stdout).toBe("hello world\n");
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.error).toBeNull();
  });

  it("resolves with error info on failure (never rejects)", async () => {
    mockSpawn.mockImplementation(fakeSpawn("", "some error\n", 1).impl);

    const result = await exec("false", [], { cwd: "/tmp", timeout: 5000 });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe("some error\n");
    // execFile handed back its own Error; the equivalent is synthesized now, so
    // this pins content rather than object identity.
    expect(result.error).toBeInstanceOf(Error);
    expect(result.error?.message).toContain("some error");
  });

  it("passes cwd to spawn but keeps the timeout and maxBuffer itself", async () => {
    const spawned = fakeSpawn();
    mockSpawn.mockImplementation(spawned.impl);

    await exec("ls", ["-la"], { cwd: "/home", timeout: 10000, maxBuffer: 2048 });

    // Neither `timeout` nor `maxBuffer` is spawn's business now. exec owns the
    // timer so a timeout can kill the whole tree — execFile's timeout signalled
    // only the process it spawned, so anything that process started kept running
    // after the caller was told the command stopped — and it buffers output itself
    // so maxBuffer is enforced there. See @n-dx/llm-client's process-tree module.
    expect(spawned.calls[0]!.cmd).toBe("ls");
    expect(spawned.calls[0]!.args).toEqual(["-la"]);
    expect(spawned.calls[0]!.opts.cwd).toBe("/home");
    expect(spawned.calls[0]!.opts).not.toHaveProperty("timeout");
    expect(spawned.calls[0]!.opts).not.toHaveProperty("maxBuffer");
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
});

describe("execShellCmd", () => {
  // The shell is resolved per platform (see buildShellInvocation in
  // @n-dx/llm-client): `sh -c` where a POSIX shell exists, cmd.exe on a
  // Windows box without one. These cases pin the re-export through both
  // branches rather than assuming the host's, which is what made the old
  // unconditional `sh` assertion pass on Git Bash and fail from PowerShell.
  it("wraps command in sh -c where a POSIX shell is available", async () => {
    const spawned = fakeSpawn("ok");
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
    // No `timeout` key — exec owns the timer. A shell is the case that most needs
    // it: `sh` dies on signal, the command it started does not.
    expect(spawned.calls[0]!.opts).not.toHaveProperty("timeout");
  });

  it("falls back to cmd.exe on a Windows box with no POSIX shell", async () => {
    const spawned = fakeSpawn("ok");
    mockSpawn.mockImplementation(spawned.impl);

    await execShellCmd("pnpm test", {
      cwd: "C:\\proj",
      timeout: 5000,
      _platform: "win32",
      _posixShellAvailable: false,
    });

    expect(spawned.calls[0]!.cmd).toBe("cmd.exe");
    expect(spawned.calls[0]!.args).toEqual(["/d", "/v:off", "/s", "/c", '"pnpm test"']);
    expect(spawned.calls[0]!.opts.windowsVerbatimArguments).toBe(true);
  });

  it("marks a shell that could not be spawned as not launched", async () => {
    // Callers infer pass/fail from exitCode; without this flag an unlaunchable
    // shell (exitCode 1, no output) is indistinguishable from a failing suite.
    mockSpawn.mockImplementation(((cmd: string, args: string[]) => {
      void cmd;
      void args;
      const child = new EventEmitter() as EventEmitter & Record<string, unknown>;
      Object.assign(child, {
        pid: undefined,
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
        stdin: { end: () => {} },
        kill: () => true,
      });
      setImmediate(() => child.emit("error", Object.assign(new Error("spawn sh ENOENT"), { code: "ENOENT" })));
      return child as unknown as ReturnType<typeof spawn>;
    }) as unknown as typeof spawn);

    const result = await execShellCmd("pnpm test", {
      cwd: "/tmp",
      timeout: 5000,
      _platform: "linux",
      _posixShellAvailable: true,
    });

    expect(result.launched).toBe(false);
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
      // env: the inherited one without git's repository-location variables.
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
