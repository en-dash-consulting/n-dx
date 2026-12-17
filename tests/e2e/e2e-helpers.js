/**
 * Shared E2E test helpers for n-dx CLI tests.
 *
 * Centralizes common patterns across 14+ test files:
 * - CLI path resolution
 * - Process spawn wrappers (run, runFail, runResult)
 * - Temp directory lifecycle management
 * - Project setup fixtures (.rex, .hench, .sourcevision)
 *
 * @module tests/e2e/e2e-helpers
 */

import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Path to the main n-dx CLI entry point. */
export const CLI_PATH = join(import.meta.dirname, "../../packages/core/cli.js");

/**
 * Default timeout for CLI commands (ms).
 *
 * This is a hang guardrail, not an assertion surface: every command here is
 * expected to finish. The budget must cover a cold Node start plus the
 * sub-CLIs an orchestration command spawns (`n-dx ci` runs sourcevision
 * analyze and rex validate), and it has to hold while the rest of the
 * monorepo suite saturates the machine. At 10s it did not — spawns were
 * SIGTERMed and the assertion then compared exit code 143 against the real
 * expectation, which looked like a product failure. Override with
 * NDX_E2E_TIMEOUT_MS on unusually slow hardware.
 */
export const DEFAULT_TIMEOUT = Number(process.env["NDX_E2E_TIMEOUT_MS"] ?? 45000);

// ---------------------------------------------------------------------------
// Claude config sandbox
// ---------------------------------------------------------------------------

/**
 * Throwaway `CLAUDE_CONFIG_DIR` for every CLI spawn in the E2E suite.
 *
 * `ndx init` registers MCP servers by shelling out to the real `claude` binary
 * (`claude mcp remove` across all scopes, then `claude mcp add`). Without this,
 * an init test writes into the developer's own `~/.claude.json`: it removed
 * their `rex` / `sourcevision` registrations and replaced them with entries
 * pointing at the test's temp directory, which is deleted moments later. The
 * result is two dead MCP servers in whatever project the suite was run from,
 * and it recurred on every run — silently, because the tests passed.
 *
 * PATH stubbing was supposed to prevent this and mostly did, but it is not a
 * sufficient guard: `discoverClaudeCli` treats a PATH binary that fails
 * `--version` as absent and falls through to well-known install locations. A
 * test whose fake `claude` deliberately exits non-zero — as the auth-failure
 * tests do — therefore reaches the real binary. Isolating the config directory
 * makes the leak structurally impossible instead of relying on every future
 * test stubbing correctly.
 *
 * One directory per test process, created lazily.
 */
let claudeConfigSandbox;

/** Path to this process's sandboxed Claude config directory. */
export function claudeConfigDir() {
  claudeConfigSandbox ??= mkdtempSync(join(tmpdir(), "ndx-e2e-claude-cfg-"));
  return claudeConfigSandbox;
}

/**
 * Merge the Claude config sandbox into spawn options.
 *
 * `CLAUDE_CONFIG_DIR` is applied last so it wins over a test-supplied `env`:
 * no E2E test has a legitimate reason to write the developer's real config,
 * and a test that overrides `env` wholesale would otherwise silently opt out.
 *
 * @param {object} opts - execFileSync / spawnSync options
 * @returns {object} opts with a sandboxed CLAUDE_CONFIG_DIR
 */
export function withSandboxedClaudeConfig(opts = {}) {
  return {
    ...opts,
    env: { ...(opts.env ?? process.env), CLAUDE_CONFIG_DIR: claudeConfigDir() },
  };
}

// ---------------------------------------------------------------------------
// CLI execution helpers
// ---------------------------------------------------------------------------

/**
 * Run an ndx CLI command synchronously.
 *
 * @param {string[]} args - CLI arguments
 * @param {object} [opts] - Additional execFileSync options
 * @returns {string} stdout
 */
export function run(args, opts = {}) {
  return execFileSync("node", [CLI_PATH, ...args], {
    encoding: "utf-8",
    timeout: DEFAULT_TIMEOUT,
    stdio: "pipe",
    windowsHide: true,
    ...withSandboxedClaudeConfig(opts),
  });
}

/**
 * Run an ndx CLI command expecting it to fail.
 *
 * @param {string[]} args - CLI arguments
 * @param {object} [opts] - Additional execFileSync options (e.g. cwd)
 * @returns {{ stdout: string, stderr: string, status: number }}
 * @throws If the command succeeds unexpectedly
 */
export function runFail(args, opts = {}) {
  try {
    execFileSync("node", [CLI_PATH, ...args], {
      encoding: "utf-8",
      timeout: DEFAULT_TIMEOUT,
      stdio: "pipe",
      windowsHide: true,
      ...withSandboxedClaudeConfig(opts),
    });
    throw new Error("Expected command to fail");
  } catch (err) {
    if (err.message === "Expected command to fail") throw err;
    return { stdout: err.stdout || "", stderr: err.stderr || "", status: err.status };
  }
}

/**
 * Run an ndx CLI command and capture result without throwing.
 *
 * @param {string[]} args - CLI arguments
 * @param {object} [opts] - Additional execFileSync options
 * @returns {{ stdout: string, stderr: string, code: number }}
 */
export function runResult(args, opts = {}) {
  try {
    const stdout = execFileSync("node", [CLI_PATH, ...args], {
      encoding: "utf-8",
      timeout: DEFAULT_TIMEOUT,
      stdio: "pipe",
      windowsHide: true,
      ...withSandboxedClaudeConfig(opts),
    });
    return { stdout, stderr: "", code: 0 };
  } catch (err) {
    return { stdout: err.stdout || "", stderr: err.stderr || "", code: err.status };
  }
}

// ---------------------------------------------------------------------------
// Temp directory lifecycle
// ---------------------------------------------------------------------------

/**
 * Create a temporary directory with a descriptive prefix.
 *
 * @param {string} [prefix="ndx-e2e-"] - Temp dir prefix
 * @returns {Promise<string>} Absolute path to temp directory
 */
export async function createTmpDir(prefix = "ndx-e2e-") {
  return mkdtemp(join(tmpdir(), prefix));
}

/**
 * Remove a temporary directory recursively.
 *
 * Retries on failure: the CLI children these tests spawn run with `cwd` inside
 * the temp dir, so on Windows the directory can still be handle-locked for a
 * moment after the process has been told to exit and `rmdir` fails with EBUSY.
 * The retry budget (10 × 100 ms) is the same one the child-cleanup suites use.
 *
 * @param {string} dir - Directory to remove
 */
export async function removeTmpDir(dir) {
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

/**
 * Poll until `pid` no longer answers signal 0, or `timeoutMs` elapses.
 *
 * Signalling a process does not wait for it: on Windows `process.kill` is
 * TerminateProcess, which returns before the handle table — including the
 * process's cwd — is released. A teardown that signals and then removes the
 * temp directory in the same tick races that release.
 *
 * @param {number} pid
 * @param {number} [timeoutMs=10000]
 * @returns {Promise<boolean>} True when the pid is gone.
 */
export async function waitForPidExit(pid, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
}

// ---------------------------------------------------------------------------
// Project fixtures
// ---------------------------------------------------------------------------

/**
 * Set up a minimal .rex directory with valid config and PRD.
 *
 * @param {string} dir - Project root directory
 * @param {object} [overrides] - Override default PRD/config values
 * @param {string} [overrides.project] - Project name (default: "test-project")
 * @param {object[]} [overrides.items] - PRD items (default: one epic with 2 tasks)
 */
export async function setupRexDir(dir, overrides = {}) {
  await mkdir(join(dir, ".rex"), { recursive: true });

  await writeFile(
    join(dir, ".rex", "config.json"),
    JSON.stringify(
      {
        schema: "rex/v1",
        project: overrides.project ?? "test-project",
        adapter: "file",
        sourcevision: "auto",
      },
      null,
      2,
    ) + "\n",
  );

  const items = overrides.items ?? [
    {
      id: "epic-1",
      level: "epic",
      title: "Test Epic",
      status: "pending",
      priority: "medium",
      children: [
        {
          id: "task-1",
          level: "task",
          title: "Test Task",
          status: "completed",
          priority: "medium",
        },
        {
          id: "task-2",
          level: "task",
          title: "Another Task",
          status: "pending",
          priority: "low",
        },
      ],
    },
  ];

  await writeFile(
    join(dir, ".rex", "prd.json"),
    JSON.stringify(
      {
        schema: "rex/v1",
        title: overrides.project ?? "Test Project",
        items,
      },
      null,
      2,
    ) + "\n",
  );
}

/**
 * Set up a minimal .hench directory with valid config.
 *
 * @param {string} dir - Project root directory
 */
export async function setupHenchDir(dir) {
  await mkdir(join(dir, ".hench", "runs"), { recursive: true });

  await writeFile(
    join(dir, ".hench", "config.json"),
    JSON.stringify(
      {
        schema: "hench/v1",
        provider: "cli",
        model: "sonnet",
        maxTurns: 50,
        maxTokens: 8192,
        rexDir: ".rex",
        apiKeyEnv: "ANTHROPIC_API_KEY",
        guard: {
          blockedPaths: [".hench/**", ".rex/**", ".git/**", "node_modules/**"],
          allowedCommands: ["npm", "npx", "node", "git", "tsc", "vitest"],
          commandTimeout: 30000,
          maxFileSize: 1048576,
        },
      },
      null,
      2,
    ) + "\n",
  );
}

/**
 * Set up a minimal .sourcevision directory with valid data files.
 *
 * @param {string} dir - Project root directory
 */
export async function setupSourcevisionDir(dir) {
  await mkdir(join(dir, ".sourcevision"), { recursive: true });

  await writeFile(
    join(dir, ".sourcevision", "manifest.json"),
    JSON.stringify({
      schemaVersion: "1.0.0",
      toolVersion: "0.1.0",
      analyzedAt: new Date().toISOString(),
      targetPath: dir,
      modules: {
        inventory: { status: "complete", lastRun: new Date().toISOString() },
        imports: { status: "complete", lastRun: new Date().toISOString() },
        zones: { status: "complete", lastRun: new Date().toISOString() },
        components: { status: "complete", lastRun: new Date().toISOString() },
      },
    }),
  );

  await writeFile(
    join(dir, ".sourcevision", "inventory.json"),
    JSON.stringify({ files: [], summary: { totalFiles: 0, totalBytes: 0, byLanguage: {} } }),
  );
  await writeFile(
    join(dir, ".sourcevision", "imports.json"),
    JSON.stringify({
      edges: [],
      external: [],
      summary: { totalEdges: 0, totalExternal: 0, mostImported: [], circulars: [], circularCount: 0 },
    }),
  );
  await writeFile(
    join(dir, ".sourcevision", "zones.json"),
    JSON.stringify({
      zones: [],
      crossings: [],
      unzoned: [],
      summary: { totalZones: 0, totalFiles: 0 },
    }),
  );
  await writeFile(
    join(dir, ".sourcevision", "components.json"),
    JSON.stringify({
      components: [],
      routeModules: [],
      routeTree: [],
      serverRoutes: [],
      usageEdges: [],
      summary: { totalComponents: 0, totalRouteModules: 0, totalUsageEdges: 0 },
    }),
  );
}

/**
 * Set up a complete project with all three package directories.
 *
 * @param {string} dir - Project root directory
 */
export async function setupFullProject(dir) {
  await Promise.all([
    setupRexDir(dir),
    setupHenchDir(dir),
    setupSourcevisionDir(dir),
  ]);
}

/**
 * Send a JSON-RPC 2.0 request to an MCP Streamable HTTP endpoint.
 *
 * The transport requires `Content-Type: application/json` and
 * `Accept: application/json, text/event-stream`; the response may be plain
 * JSON or an SSE stream, and the body is parsed accordingly. Shared by the
 * direct (`ndx start`) and through-the-hub MCP transport tests so the two
 * exercise the protocol identically.
 *
 * @param {string} url
 * @param {string} method
 * @param {object} [params]
 * @param {string|null} [sessionId]
 * @returns {Promise<{ status: number, sessionId: string|null, body: any }>}
 */
export async function mcpJsonRpc(url, method, params = {}, sessionId = null) {
  const headers = {
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
  };
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

  const contentType = res.headers.get("content-type") || "";
  let body;
  if (contentType.includes("text/event-stream")) {
    const text = await res.text();
    const dataLines = text.split("\n").filter((l) => l.startsWith("data: "));
    const lastData = dataLines[dataLines.length - 1];
    body = lastData ? JSON.parse(lastData.slice(6)) : {};
  } else {
    const text = await res.text();
    body = text ? JSON.parse(text) : {};
  }

  return { status: res.status, sessionId: res.headers.get("mcp-session-id"), body };
}
