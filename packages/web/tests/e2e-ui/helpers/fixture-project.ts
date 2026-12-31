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

import { execFile, execFileSync, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { describeIncompleteTreeKill, terminateProcessTree } from "@n-dx/llm-client";
import { removeTempDir } from "../../../../../tests/temp-dir.mjs";
import { spawnDashboardServer } from "./dashboard-spawn.mjs";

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

  const taskOut = execFileSync(
    "node",
    [REX_BIN, "add", "task", "--title=E2E Fixture Task", `--parent=${epicId}`, dir],
    { encoding: "utf-8" },
  );
  const taskId = extractId(taskOut);

  return { dir, epicId, taskId };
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
  // Watches this worker: killed before its teardown, it takes the server down.
  const proc = spawnDashboardServer(WEB_CLI, dir, port);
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

const PS_ARGS = ["-A", "-o", "pid=,ppid="];

/** How often the stop rechecks the dashboard's descendants, capped by its deadline. */
const DESCENDANT_POLL_MS = 100;

/**
 * Every live descendant of `root`, read from the POSIX process table — so the
 * stop below can wait for the processes a server started, whose pids it never
 * printed. Asynchronous, and `ps` is killed through `signal`, so a slow query
 * cannot hold the worker past the stop's deadline. Rejects when `ps` fails,
 * including when a sandbox refuses to exec it (setuid `/bin/ps` on macOS) —
 * which Node reports by throwing from `execFile` rather than through its
 * callback, so both paths reject with the same named error.
 * Never called on Windows (see {@link stopDashboardAndWait}).
 */
function descendantPids(root: number, signal: AbortSignal): Promise<number[]> {
  return new Promise((resolveQuery, rejectQuery) => {
    const fail = (err: Error): void => {
      const code = (err as NodeJS.ErrnoException).code;
      const reason = code ? ` (${code})` : "";
      rejectQuery(new Error(`Dashboard stop: process query \`ps ${PS_ARGS.join(" ")}\` failed${reason}: ${err.message}`));
    };
    try {
      execFile("ps", PS_ARGS, { encoding: "utf-8", signal }, (err, table) => {
        if (err) fail(err);
        else resolveQuery(descendantsIn(String(table), root));
      });
    } catch (err) {
      fail(err as Error);
    }
  });
}

function descendantsIn(table: string, root: number): number[] {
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

/**
 * `work`, or a rejection naming `step` once `deadline` passes first. Each step
 * gets only what the earlier steps left of the stop's `bound`, never a fresh one.
 */
async function within<T>(work: Promise<T>, deadline: number, bound: number, step: string): Promise<T> {
  const left = Math.max(0, deadline - Date.now());
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Dashboard stop: ${step} did not finish within ${bound}ms (this step had the last ${left}ms)`)),
      left,
    );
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
 * POSIX: list its descendants with an asynchronous `ps`, then SIGTERM, the way
 * a test runner or an operator kills it, then wait. The `ndx work` and
 * `sv analyze` children watch the server and stop on their own once it is gone.
 * The dashboard is signalled and awaited even when `ps` fails, is refused (a
 * sandbox denying setuid `/bin/ps` on macOS) or runs late, and the stop then
 * rejects naming the query: its descendants went unchecked.
 *
 * Windows: `taskkill /T /F` through {@link terminateProcessTree}, which is
 * asynchronous and bounded. SIGTERM there is TerminateProcess anyway, so no
 * graceful shutdown is lost. The stop rejects when taskkill could not run, or
 * exited non-zero while the dashboard kept running so only the direct-child
 * fallback stopped it. A non-zero exit after the dashboard had exited is
 * taskkill's "process not found" race and passes. Only the dashboard's own exit
 * is awaited, so a descendant taskkill missed while exiting 0 goes unnoticed:
 * listing them would need a PowerShell process query, which can block the test
 * worker for tens of seconds.
 */
export async function stopDashboardAndWait(proc: ChildProcess, timeoutMs = 20_000): Promise<void> {
  if (hasExited(proc)) return;
  const deadline = Date.now() + timeoutMs;
  const exited = new Promise<void>((resolveExit) => proc.once("exit", () => resolveExit()));

  if (process.platform === "win32") {
    const result = await within(terminateProcessTree(proc), deadline, timeoutMs, "tree kill");
    const incomplete = describeIncompleteTreeKill(result);
    if (incomplete) throw new Error(`Dashboard stop: ${incomplete}`);
    if (!hasExited(proc)) await within(exited, deadline, timeoutMs, "dashboard exit");
    return;
  }

  // Read the table before the signal: once the dashboard dies its children are
  // reparented and no longer traceable to it. The dashboard is signalled and
  // awaited whatever the query does; a query that fails or runs late still
  // fails the stop, because the descendants it should have listed went unchecked.
  const abortQuery = new AbortController();
  let descendants: number[] = [];
  let queryError: Error | undefined;
  try {
    if (proc.pid) {
      descendants = await within(descendantPids(proc.pid, abortQuery.signal), deadline, timeoutMs, "process query");
    }
  } catch (err) {
    abortQuery.abort();
    queryError = err as Error;
  }
  stopDashboard(proc);
  try {
    await within(exited, deadline, timeoutMs, "dashboard exit");
  } catch (err) {
    if (!queryError) throw err;
    throw new Error(`${queryError.message}; ${(err as Error).message}`);
  }
  if (queryError) throw queryError;
  while (descendants.some(pidAlive)) {
    if (Date.now() >= deadline) {
      throw new Error(
        `Dashboard stop: processes the dashboard started did not exit within ${timeoutMs}ms: ` +
          descendants.filter(pidAlive).join(", "),
      );
    }
    // Never sleep past the deadline: a flat interval would let the rejection
    // land up to one interval after the bound it names.
    await new Promise((r) => setTimeout(r, Math.min(DESCENDANT_POLL_MS, deadline - Date.now())));
  }
}
