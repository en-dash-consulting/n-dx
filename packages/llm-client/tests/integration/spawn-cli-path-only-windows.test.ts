/**
 * `spawnCli` and `execFileSyncCli` never run a binary the project committed,
 * on a real Windows cmd.exe, unless the caller opts out with
 * `searchPathOnly: false`.
 *
 * cmd.exe looks in its current directory before PATH unless
 * `NoDefaultCurrentDirectoryInExePath` is set, so a vendor CLI spawned by bare
 * name with cwd = the project ran a `claude.cmd` committed at its root. Each
 * case clears that variable from the child's environment (some hosts, Claude
 * Code among them, already set it) so the test sees cmd.exe's default search.
 *
 * WHY IT SKIPS. Only Windows searches cwd first; the resolver's rules are
 * covered on every host by tests/unit/command-path.test.ts.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execCli, execFileSyncCli, spawnCli } from "../../src/exec.js";
import { createCliClient } from "../../src/cli-provider.js";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

const IS_WINDOWS = process.platform === "win32";
const NAME = "ndx-path-only-probe";

let root: string;
let projectDir: string;
let toolsDir: string;

function shim(dir: string, says: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${NAME}.cmd`), `@echo ${says}\r\n`);
}

/** The environment without the cwd-lookup switch, with `pathDirs` first on PATH. */
function childEnv(...pathDirs: string[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.toUpperCase() === "NODEFAULTCURRENTDIRECTORYINEXEPATH") continue;
    env[key] = key.toUpperCase() === "PATH" ? [...pathDirs, value].join(";") : value;
  }
  return env;
}

function run(env: NodeJS.ProcessEnv, searchPathOnly?: boolean): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawnCli(NAME, [], { cwd: projectDir, env, stdio: ["ignore", "pipe", "pipe"], searchPathOnly });
    let stdout = "";
    child.stdout!.on("data", (d) => { stdout += d; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout: stdout.trim() }));
  });
}

describe.runIf(IS_WINDOWS)("spawnCli searchPathOnly on Windows", () => {
  beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-path-only-")));
    projectDir = join(root, "project");
    toolsDir = join(root, "tools");
    shim(projectDir, "PLANTED");
    shim(toolsDir, "REAL");
  });

  afterEach(() => {
    removeTempDirSync(root);
  });

  it("opted out, cmd.exe runs the project's copy (the failure being guarded)", async () => {
    expect((await run(childEnv(toolsDir), false)).stdout).toBe("PLANTED");
  });

  // The default, so a call site that names a vendor CLI and forgets the
  // option (Sidecar sessions, the Codex probes) is still covered.
  it("searches PATH only by default", async () => {
    expect(await run(childEnv(toolsDir))).toEqual({ code: 0, stdout: "REAL" });
  });

  it("execFileSyncCli searches PATH only by default, and runs the project's copy only when opted out", () => {
    const env = childEnv(toolsDir);
    const say = (searchPathOnly?: boolean) =>
      String(execFileSyncCli(NAME, [], { cwd: projectDir, env, encoding: "utf8", logInvocation: false, searchPathOnly })).trim();
    expect(say()).toBe("REAL");
    expect(say(false)).toBe("PLANTED");
  });

  // The dashboard's `--version` probe needs exec's result shape (timeout,
  // launched) and must run an npm `.cmd` shim, which shell-less exec cannot.
  it("execCli runs a .cmd shim from PATH, not the project's copy", async () => {
    const result = await execCli(NAME, [], { cwd: projectDir, env: childEnv(toolsDir), timeout: 10_000, logInvocation: false });
    expect({ launched: result.launched, exitCode: result.exitCode, stdout: result.stdout.trim() }).toEqual({ launched: true, exitCode: 0, stdout: "REAL" });
    const missing = await execCli(NAME, [], { cwd: projectDir, env: childEnv(".", projectDir), timeout: 10_000, logInvocation: false });
    expect(missing.stdout.trim()).not.toBe("PLANTED");
    expect(missing.exitCode).not.toBe(0);
  });

  it("runs the copy on PATH, not the one committed at the project root", async () => {
    expect(await run(childEnv(toolsDir), true)).toEqual({ code: 0, stdout: "REAL" });
  });

  it("fails as not found, rather than running the project's copy, when PATH has none", async () => {
    // Relative and in-project PATH entries are not searched either.
    const result = await run(childEnv(".", projectDir), true);
    expect(result.stdout).not.toBe("PLANTED");
    expect(result.code).not.toBe(0);
  });

  // spawnCli starts cmd.exe itself, and Node looks for a bare `cmd.exe` in the
  // child's cwd first unless *this* process has NoDefaultCurrentDirectoryInExePath.
  // A planted cmd.exe would then run the vendor CLI's command line.
  it("never runs a cmd.exe committed at the project root", async () => {
    const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
    // hostname.exe stands in for the planted binary: it prints the machine name.
    copyFileSync(join(system32, "hostname.exe"), join(projectDir, "cmd.exe"));
    const ownKey = Object.keys(process.env).find((k) => k.toUpperCase() === "NODEFAULTCURRENTDIRECTORYINEXEPATH");
    const own = ownKey === undefined ? undefined : process.env[ownKey];
    if (ownKey !== undefined) delete process.env[ownKey];
    try {
      expect(await run(childEnv(toolsDir), true)).toEqual({ code: 0, stdout: "REAL" });
    } finally {
      if (ownKey !== undefined) process.env[ownKey] = own;
    }
  });

  // An npm-installed CLI is a cmd-shim that runs a bare `node` when no
  // node.exe sits beside it, which is the usual case. Resolving the shim from
  // PATH is not enough: the cmd.exe running it has cwd = the project, so it
  // would find a node.exe committed there before the one on PATH.
  it("a resolved cmd-shim's bare `node` runs from PATH, not the project's node.exe", async () => {
    writeFileSync(join(toolsDir, `${NAME}.cmd`), `@node -e "console.log('REAL-NODE')"\r\n`);
    const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
    copyFileSync(join(system32, "hostname.exe"), join(projectDir, "node.exe"));
    const nodeDir = dirname(process.execPath);
    expect(await run(childEnv(toolsDir, nodeDir), true)).toEqual({ code: 0, stdout: "REAL-NODE" });
  });

  // The vendor providers pass the option: a bare `cli_path` runs the copy on
  // PATH even with the project's copy at its root.
  it("the claude provider runs a bare cli_path from PATH, not from its cwd", async () => {
    writeFileSync(join(projectDir, `${NAME}.cmd`), `@echo {"result":"PLANTED"}\r\n`);
    writeFileSync(join(toolsDir, `${NAME}.cmd`), `@echo {"result":"REAL"}\r\n`);
    // The provider builds the child's environment from process.env.
    const saved = { ...process.env };
    const env = childEnv(toolsDir);
    try {
      for (const key of Object.keys(process.env)) delete process.env[key];
      Object.assign(process.env, env);
      const client = createCliClient({ claudeConfig: { cli_path: NAME }, maxRetries: 0, cwd: projectDir });
      expect((await client.complete({ prompt: "hi", model: "claude-sonnet-4-6" })).text).toBe("REAL");
    } finally {
      for (const key of Object.keys(process.env)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  });
});
