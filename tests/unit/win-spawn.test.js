/**
 * Unit tests for packages/core/win-spawn.js.
 *
 * Covers:
 *  - quoteWindowsToken / buildWindowsCliCommandLine: same edge-case table as the
 *    parity test (smoke-tests the twin is well-formed).
 *  - execFileSyncCli: runs a real process synchronously; verifies it works on the
 *    current platform and that the Windows path routes through cmd.exe.
 *  - spawnSyncCli: the same invocation, returning stderr on success too.
 *  - spawnCli: spawns a real child process; verifies it works on the current
 *    platform and that stdin piping works.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  quoteWindowsToken,
  buildWindowsCliCommandLine,
  execFileSyncCli,
  spawnSyncCli,
  spawnCli,
  assertNoWindowsEnvExpansion,
} from "../../packages/core/win-spawn.js";
import { removeTempDirSync } from "../temp-dir.mjs";

// ---------------------------------------------------------------------------
// quoteWindowsToken
// ---------------------------------------------------------------------------

describe("quoteWindowsToken", () => {
  it("wraps a plain token in double quotes", () => {
    expect(quoteWindowsToken("hello")).toBe('"hello"');
  });

  it("wraps an empty token in double quotes", () => {
    expect(quoteWindowsToken("")).toBe('""');
  });

  it("doubles embedded double quotes", () => {
    expect(quoteWindowsToken('say "hi"')).toBe('"say ""hi"""');
  });

  it("doubles backslashes before a closing quote (trailing backslash)", () => {
    expect(quoteWindowsToken("C:\\dir with space\\")).toBe('"C:\\dir with space\\\\"');
  });

  it("doubles backslashes before an embedded quote", () => {
    // token: a\"b (a, \, ", b)  →  "a\\""b" (outer quotes + doubled-\ + doubled-")
    expect(quoteWindowsToken('a\\"b')).toBe('"a\\\\""b"');
  });

  it("preserves non-adjacent backslashes unchanged", () => {
    expect(quoteWindowsToken("C:\\tools\\claude.cmd")).toBe('"C:\\tools\\claude.cmd"');
  });

  it("quotes cmd metacharacter tokens unconditionally", () => {
    const token = "C:\\Users\\Tom&Jerry\\out.txt";
    const result = quoteWindowsToken(token);
    expect(result.startsWith('"')).toBe(true);
    expect(result.endsWith('"')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// buildWindowsCliCommandLine
// ---------------------------------------------------------------------------

describe("buildWindowsCliCommandLine", () => {
  it("quotes args and leaves a bare binary name unquoted", () => {
    expect(buildWindowsCliCommandLine("node", ["--version"])).toBe(
      'node "--version"',
    );
  });

  // A quoted command name defeats cmd.exe PATHEXT resolution — see the
  // rationale on buildWindowsCliCommandLine in packages/llm-client/src/exec.ts.
  it("leaves bare names unquoted so cmd.exe PATHEXT resolution still applies", () => {
    expect(buildWindowsCliCommandLine("pnpm", ["build"])).toBe('pnpm "build"');
  });

  it("handles a spaced binary path", () => {
    const line = buildWindowsCliCommandLine("C:\\Program Files\\node\\node.exe", ["arg"]);
    expect(line).toBe('"C:\\Program Files\\node\\node.exe" "arg"');
  });

  it("handles zero args", () => {
    expect(buildWindowsCliCommandLine("claude", [])).toBe("claude");
  });
});

// ---------------------------------------------------------------------------
// execFileSyncCli — functional smoke test (runs a real process)
// ---------------------------------------------------------------------------

describe("execFileSyncCli", () => {
  it("runs node --version and returns a version string", () => {
    const out = execFileSyncCli(process.execPath, ["--version"], {
      encoding: "utf-8",
      stdio: "pipe",
    });
    expect(String(out).trim()).toMatch(/^v\d+\.\d+/);
  });

  it("throws when the binary does not exist", () => {
    expect(() =>
      execFileSyncCli("__ndx_nonexistent_binary__", ["--version"], {
        encoding: "utf-8",
        stdio: "pipe",
      }),
    ).toThrow();
  });

  it("passes stdin input to the process", () => {
    const script = `process.stdin.setEncoding('utf-8'); let d=''; process.stdin.on('data', c => d+=c); process.stdin.on('end', () => process.stdout.write(d.trim()));`;
    const out = execFileSyncCli(process.execPath, ["-e", script], {
      input: "hello from stdin",
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    expect(String(out)).toBe("hello from stdin");
  });

  if (process.platform === "win32") {
    it("on Windows: uses cmd.exe invocation (windowsVerbatimArguments)", () => {
      // If the Windows path were broken (e.g. using shell:true instead of cmd.exe),
      // a token with a backslash-quoted string would fail. We can verify the
      // basic cmd.exe path works by running a simple command.
      const out = execFileSyncCli(process.execPath, ["-e", "process.stdout.write('ok')"], {
        encoding: "utf-8",
        stdio: "pipe",
      });
      expect(String(out)).toBe("ok");
    });
  }
});

// ---------------------------------------------------------------------------
// spawnCli — functional smoke test
// ---------------------------------------------------------------------------

describe("spawnSyncCli", () => {
  it("returns stdout and stderr of a successful run instead of dropping stderr", () => {
    const r = spawnSyncCli(process.execPath, ["-e", "process.stdout.write('out'); process.stderr.write('warned')"], {
      encoding: "utf-8",
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("out");
    expect(r.stderr).toBe("warned");
  });

  it("returns a non-zero exit with its stdin input delivered, without throwing", () => {
    const r = spawnSyncCli(
      process.execPath,
      ["-e", "process.stdin.on('data', (d) => { process.stderr.write(String(d)); process.exit(3); })"],
      { encoding: "utf-8", input: "fed" },
    );
    expect(r.status).toBe(3);
    expect(r.stderr).toBe("fed");
  });
});

describe("spawnCli", () => {
  it("spawns a child process that exits 0", async () => {
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawnCli(process.execPath, ["-e", "process.exit(0)"], {
        stdio: "pipe",
      });
      child.on("close", resolve);
      child.on("error", reject);
    });
    expect(exitCode).toBe(0);
  });

  it("delivers stdin to the child process", async () => {
    const script = `process.stdin.setEncoding('utf-8'); let d=''; process.stdin.on('data', c => d+=c); process.stdin.on('end', () => { process.stdout.write(d.trim()); process.exit(0); });`;
    const output = await new Promise((resolve, reject) => {
      const child = spawnCli(process.execPath, ["-e", script], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      let out = "";
      child.stdout.on("data", (chunk) => { out += chunk; });
      child.stdin.on("error", () => {});
      child.stdin.write("test payload");
      child.stdin.end();
      child.on("close", () => resolve(out));
      child.on("error", reject);
    });
    expect(output).toBe("test payload");
  });

  it("returns a child with kill() method", () => {
    const child = spawnCli(process.execPath, ["-e", "setTimeout(()=>{},9999)"], {
      stdio: "pipe",
    });
    expect(typeof child.kill).toBe("function");
    child.kill("SIGTERM");
  });
});

// ---------------------------------------------------------------------------
// assertNoWindowsEnvExpansion — the refusal, exercised directly so it runs on
// every platform (execFileSyncCli / spawnCli only reach it on win32)
// ---------------------------------------------------------------------------

describe("assertNoWindowsEnvExpansion (core twin)", () => {
  it("refuses a variable the environment defines, case-insensitively", () => {
    expect(() => assertNoWindowsEnvExpansion(["model%INJECT%"], { INJECT: "x" })).toThrow(/%INJECT%/);
    expect(() => assertNoWindowsEnvExpansion(["%inject%"], { INJECT: "x" })).toThrow(/Refusing to spawn/);
  });

  it("refuses cmd.exe's own dynamic variables, which no environment lists", () => {
    for (const token of ["m%CMDCMDLINE:~-1%", "x%CD%y", "%RANDOM%", "%ERRORLEVEL%", "%=C:%", "%=ExitCode%", "m%__APPDIR__%", "m%__CD__:~-1%"]) {
      expect(() => assertNoWindowsEnvExpansion([token], {}), token).toThrow(/would expand/);
    }
  });

  it("reads the name before a modifier", () => {
    expect(() => assertNoWindowsEnvExpansion(["x%OS:~0,3%y"], { OS: "Windows_NT" })).toThrow(/%OS:~0,3%/);
    expect(() => assertNoWindowsEnvExpansion(['x%OS:W=" & whoami & echo %y'], { OS: "Windows_NT" })).toThrow(
      /Refusing to spawn/,
    );
  });

  it("refuses a token holding a line break", () => {
    expect(() => assertNoWindowsEnvExpansion(["a\necho SECOND"], {})).toThrow(/line break/);
    expect(() => assertNoWindowsEnvExpansion(["a\r\necho SECOND"], {})).toThrow(/line break/);
  });

  it("leaves a lone percent sign and an unresolvable name alone", () => {
    expect(() => assertNoWindowsEnvExpansion(["C:\\Users\\100%cool\\claude.cmd"], { PATH: "" })).not.toThrow();
    expect(() => assertNoWindowsEnvExpansion(["50%undefined_var%x"], { PATH: "" })).not.toThrow();
    expect(() => assertNoWindowsEnvExpansion(["%undefined_var:~1%"], { PATH: "" })).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// PATH-only lookup on a real Windows cmd.exe (TWIN of llm-client's
// spawn-cli-path-only-windows integration test). `ndx pair` runs its reviewer
// and the `claude` checks through these helpers with cwd = the project.
// ---------------------------------------------------------------------------

describe.runIf(process.platform === "win32")("PATH-only lookup on Windows (core twin)", () => {
  const NAME = "ndx-core-path-only-probe";
  const NO_CWD = "NODEFAULTCURRENTDIRECTORYINEXEPATH";
  let root;
  let projectDir;
  let toolsDir;

  function shim(dir, body) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${NAME}.cmd`), `${body}\r\n`);
  }

  /** process.env without the cwd-lookup switch (Claude Code sets it), `pathDirs` first on PATH. */
  function childEnv(...pathDirs) {
    const env = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (key.toUpperCase() === NO_CWD) continue;
      env[key] = key.toUpperCase() === "PATH" ? [...pathDirs, value].join(";") : value;
    }
    return env;
  }

  function run(env, options = {}) {
    return new Promise((resolve, reject) => {
      const child = spawnCli(NAME, [], { cwd: projectDir, env, stdio: ["ignore", "pipe", "pipe"], ...options });
      let stdout = "";
      child.stdout.on("data", (d) => { stdout += d; });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout: stdout.trim() }));
    });
  }

  /** Run `fn` with this process's own cwd-lookup switch removed. */
  async function withoutOwnSwitch(fn) {
    const key = Object.keys(process.env).find((k) => k.toUpperCase() === NO_CWD);
    const own = key === undefined ? undefined : process.env[key];
    if (key !== undefined) delete process.env[key];
    try {
      return await fn();
    } finally {
      if (key !== undefined) process.env[key] = own;
    }
  }

  beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-core-path-only-")));
    projectDir = join(root, "project");
    toolsDir = join(root, "tools");
    shim(projectDir, "@echo PLANTED");
    shim(toolsDir, "@echo REAL");
  });

  afterEach(() => {
    removeTempDirSync(root);
  });

  it("spawnCli runs the copy on PATH by default, and the project's copy only when opted out", async () => {
    expect(await run(childEnv(toolsDir))).toEqual({ code: 0, stdout: "REAL" });
    expect((await run(childEnv(toolsDir), { searchPathOnly: false })).stdout).toBe("PLANTED");
  });

  it("execFileSyncCli and spawnSyncCli run the copy on PATH by default", () => {
    const options = { cwd: projectDir, env: childEnv(toolsDir), encoding: "utf-8", logInvocation: false };
    expect(String(execFileSyncCli(NAME, [], options)).trim()).toBe("REAL");
    expect(String(spawnSyncCli(NAME, [], options).stdout).trim()).toBe("REAL");
    expect(String(execFileSyncCli(NAME, [], { ...options, searchPathOnly: false })).trim()).toBe("PLANTED");
  });

  it("fails as not found, rather than running the project's copy, when PATH has none", async () => {
    const result = await run(childEnv(".", projectDir));
    expect(result.stdout).not.toBe("PLANTED");
    expect(result.code).not.toBe(0);
  });

  it("never runs a cmd.exe committed at the project root", async () => {
    const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
    copyFileSync(join(system32, "hostname.exe"), join(projectDir, "cmd.exe"));
    expect(await withoutOwnSwitch(() => run(childEnv(toolsDir)))).toEqual({ code: 0, stdout: "REAL" });
  });

  it("a resolved cmd-shim's bare `node` runs from PATH, not the project's node.exe", async () => {
    shim(toolsDir, `@node -e "console.log('REAL-NODE')"`);
    const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
    copyFileSync(join(system32, "hostname.exe"), join(projectDir, "node.exe"));
    expect(await run(childEnv(toolsDir, dirname(process.execPath)))).toEqual({ code: 0, stdout: "REAL-NODE" });
  });
});
