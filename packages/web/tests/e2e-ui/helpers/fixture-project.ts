/**
 * Fixture-project helpers for browser-driven UI tests.
 *
 * Each spec file gets its own scratch project directory and its own
 * dashboard server process on a dynamically-allocated port — tests never
 * share a running server, so PRD mutations in one spec can't interfere
 * with another spec's fixtures, and specs can run in parallel.
 *
 * These tests drive the REAL dashboard server (packages/web/dist/cli) via
 * a real headless browser. Rebuild the web package (`pnpm run build` in
 * packages/web) before running this suite if server/viewer source changed
 * since the last build — the tests exercise dist/, not src/.
 */

import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { describeIncompleteTreeKill, terminateProcessTree } from "@n-dx/llm-client";
import { removeTempDir } from "../../../../../tests/temp-dir.mjs";

// packages/web/tests/e2e-ui/helpers -> repo root is 5 levels up.
const REPO_ROOT = resolve(import.meta.dirname, "../../../../..");
const CORE_CLI = join(REPO_ROOT, "packages/core/cli.js");
export const REX_BIN = join(REPO_ROOT, "packages/core/bin/rex.js");
const WEB_CLI = join(REPO_ROOT, "packages/web/dist/cli/index.js");

export interface FixtureProject {
  dir: string;
  epicId: string;
  taskId: string;
}

export interface RunningDashboard {
  proc: ChildProcess;
  port: number;
  baseUrl: string;
  stdout: string[];
  stderr: string[];
}

function extractId(output: string): string {
  const m = output.match(/ID:\s*([a-f0-9-]{36})/i);
  if (!m) throw new Error(`Could not parse item ID from rex output:\n${output}`);
  return m[1];
}

/** Create a bare git repo with no n-dx integration — for setup-wizard tests. */
export async function createUninitializedFixtureProject(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ndx-e2e-ui-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  await writeFile(join(dir, "README.md"), "e2e-ui fixture project\n");
  execFileSync("git", ["add", "README.md"], { cwd: dir });
  execFileSync(
    "git",
    ["-c", "user.email=e2e@test.local", "-c", "user.name=e2e-ui", "commit", "-q", "-m", "init"],
    { cwd: dir },
  );
  return dir;
}

/**
 * Create a fully-initialized project (v1 folder-tree PRD, local LLM
 * vendor) with one pending epic and one pending task under it, ready for
 * PRD and Hench Runs workflow tests.
 *
 * Vendor is deliberately "local" pointing at a free port nothing listens on,
 * with no connection retries — PRD/navigation tests never invoke the LLM, and the one Hench Runs test
 * that does start a task exercises the UI's live-feedback path for a
 * process that fails fast, without risking a real autonomous agent run
 * against test fixture files.
 */
export interface FixtureOptions {
  /**
   * Seed a few source files with imports before `ndx init`, so the analysis
   * has an inventory, an import graph and a zone. The happy-click specs need
   * this for Files, Zones and the map; the workflow specs do not.
   */
  sources?: boolean;
  /**
   * Leave the project on the v2 layout `ndx init` gives a new one: an empty
   * product map and no epic or task, so `epicId` and `taskId` are empty.
   */
  v2?: boolean;
}

async function seedSources(dir: string): Promise<void> {
  await mkdir(join(dir, "src", "lib"), { recursive: true });
  const files: Record<string, string> = {
    "src/index.js": 'import { greet } from "./lib/greet.js";\nimport { format } from "./lib/format.js";\n\nexport function main(name) {\n  return format(greet(name));\n}\n',
    "src/lib/greet.js": 'import { format } from "./format.js";\n\nexport function greet(name) {\n  return format(`Hello, ${name}!`);\n}\n',
    "src/lib/format.js": "export function format(text) {\n  return String(text).trim();\n}\n",
    "src/cli.js": 'import { main } from "./index.js";\n\nconsole.log(main(process.argv[2] ?? "world"));\n',
    "package.json": JSON.stringify({ name: "e2e-ui-fixture", version: "0.0.0", private: true, type: "module" }, null, 2) + "\n",
  };
  for (const [rel, content] of Object.entries(files)) await writeFile(join(dir, rel), content);
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync(
    "git",
    ["-c", "user.email=e2e@test.local", "-c", "user.name=e2e-ui", "commit", "-q", "-m", "seed sources"],
    { cwd: dir },
  );
}

export async function createFixtureProject(options: FixtureOptions = {}): Promise<FixtureProject> {
  const dir = await createUninitializedFixtureProject();
  if (options.sources) await seedSources(dir);

  execFileSync(
    "node",
    [CORE_CLI, "init", "--provider=local", "--no-claude", "--no-codex", dir],
    // The fixture is a v1 epic and task; init alone gives a new project v2.
    { stdio: "pipe", env: options.v2 ? process.env : { ...process.env, NDX_INIT_LAYOUT: "v1" } },
  );
  // The local vendor must be a port nothing listens on, not the default 1234
  // (LM Studio's, so a developer machine running it would answer), and must
  // fail on the first refused connection: by default a refused local
  // connection is retried for about two minutes, longer than any spec waits
  // for Generate's error alert.
  const deadPort = await getFreePort();
  execFileSync("node", [CORE_CLI, "config", "llm.local.port", String(deadPort), dir], { stdio: "pipe" });
  execFileSync("node", [CORE_CLI, "config", "llm.local.maxRetries", "0", dir], { stdio: "pipe" });

  if (options.v2) return { dir, epicId: "", taskId: "" };

  const epicOut = execFileSync(
    "node",
    [REX_BIN, "add", "epic", "--title=E2E Fixture Epic", dir],
    { encoding: "utf-8" },
  );
  const epicId = extractId(epicOut);

  return { dir, epicId, taskId: addFixtureTask(dir, epicId, "E2E Fixture Task") };
}

/** Add a task to a v1 fixture's epic and return its id. */
export function addFixtureTask(dir: string, epicId: string, title: string): string {
  return extractId(execFileSync(
    "node",
    [REX_BIN, "add", "task", `--title=${title}`, `--parent=${epicId}`, dir],
    { encoding: "utf-8" },
  ));
}

/**
 * Remove the fixture. No EBUSY retries: {@link stopDashboardAndWait} returns
 * only once the server is gone and, on POSIX, every process it started; on
 * Windows `taskkill /T /F` has ended the tree, so nothing holds a handle in
 * the directory any more.
 */
export async function cleanupFixtureProject(dir: string): Promise<void> {
  await removeTempDir(dir);
}

export async function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

async function waitForReady(port: number, timeoutMs = 20_000): Promise<void> {
  const start = Date.now();
  let lastErr: unknown;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/status`);
      if (res.ok) return;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Dashboard on port ${port} did not become ready within ${timeoutMs}ms: ${String(lastErr)}`);
}

/** Start the dashboard server (dist build) against `dir` on a free port. */
export async function startDashboard(dir: string): Promise<RunningDashboard> {
  const port = await getFreePort();
  const stdout: string[] = [];
  const stderr: string[] = [];
  const proc = spawn("node", [WEB_CLI, "serve", `--port=${port}`, dir], { stdio: "pipe" });
  proc.stdout?.on("data", (d) => stdout.push(String(d)));
  proc.stderr?.on("data", (d) => stderr.push(String(d)));

  try {
    await waitForReady(port);
  } catch (err) {
    stopDashboard(proc);
    throw new Error(`${String(err)}\nstdout:\n${stdout.join("")}\nstderr:\n${stderr.join("")}`);
  }

  return { proc, port, baseUrl: `http://127.0.0.1:${port}`, stdout, stderr };
}

export function stopDashboard(proc: ChildProcess): void {
  try {
    proc.kill("SIGTERM");
  } catch {
    // already dead
  }
}

/**
 * Every live descendant of `root`, read from the POSIX process table — so the
 * stop below can wait for the processes a server started, whose pids it never
 * printed. Never called on Windows (see {@link stopDashboardAndWait}).
 */
function descendantPids(root: number): number[] {
  const table = execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf-8" });
  const childrenOf = new Map<number, number[]>();
  for (const line of table.split(/\r?\n/)) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (!Number.isInteger(pid) || !Number.isInteger(ppid) || pid === ppid) continue;
    childrenOf.set(ppid, [...(childrenOf.get(ppid) ?? []), pid]);
  }
  const found: number[] = [];
  const queue = [root];
  while (queue.length > 0) {
    for (const kid of childrenOf.get(queue.shift()!) ?? []) {
      if (found.includes(kid)) continue;
      found.push(kid);
      queue.push(kid);
    }
  }
  return found;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function hasExited(proc: ChildProcess): boolean {
  return proc.exitCode !== null || proc.signalCode !== null;
}

/** `work`, or a rejection naming `step` once `ms` pass first. */
async function within<T>(work: Promise<T>, ms: number, step: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`Dashboard stop: ${step} did not finish within ${ms}ms`)), Math.max(0, ms));
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Stop the dashboard and wait for it, and on POSIX every process it started, so a
 * cleanup that follows does not hit EBUSY. Rejects, naming the step, when the
 * stop does not finish within `timeoutMs`.
 *
 * POSIX: SIGTERM, the way a test runner or an operator kills it, then wait.
 * The `ndx work` and `sv analyze` children watch the server and stop on their
 * own once it is gone.
 *
 * Windows: `taskkill /T /F` through {@link terminateProcessTree}, which is
 * asynchronous and bounded. SIGTERM there is TerminateProcess anyway, so no
 * graceful shutdown is lost. Only the dashboard's own exit is awaited: the
 * descendants are left to taskkill, whose report is taken as it comes, so one
 * it failed to end while still exiting 0 goes unnoticed here. Listing them
 * would need a PowerShell process query, which can block the test worker for
 * tens of seconds.
 */
export async function stopDashboardAndWait(proc: ChildProcess, timeoutMs = 20_000): Promise<void> {
  if (hasExited(proc)) return;
  const deadline = Date.now() + timeoutMs;
  const exited = new Promise<void>((resolveExit) => proc.once("exit", () => resolveExit()));

  if (process.platform === "win32") {
    const result = await within(terminateProcessTree(proc), timeoutMs, "tree kill");
    const incomplete = describeIncompleteTreeKill(result);
    if (incomplete) throw new Error(`Dashboard stop: ${incomplete}`);
    if (!hasExited(proc)) await within(exited, deadline - Date.now(), "dashboard exit");
    return;
  }

  const descendants = proc.pid ? descendantPids(proc.pid) : [];
  stopDashboard(proc);
  await within(exited, timeoutMs, "dashboard exit");
  while (descendants.some(pidAlive)) {
    if (Date.now() >= deadline) {
      throw new Error(
        `Dashboard stop: processes the dashboard started did not exit within ${timeoutMs}ms: ` +
          descendants.filter(pidAlive).join(", "),
      );
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}
