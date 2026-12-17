/**
 * Killing a real `web serve` takes down the process trees it started for
 * `ndx work` and for a full `sv analyze`, including a process those started
 * through a shell.
 *
 * The shell is what makes this worth testing on Windows. There an external
 * kill is TerminateProcess, so the server's SIGTERM handler never runs, and
 * libuv's job object reaps node children of the killed server by itself — so a
 * check on the direct child's pid passes whether or not anything here works.
 * A process a shell started is outside every job object, the way a vendor CLI
 * behind an npm `.cmd` shim or a test runner is, and only the watchdog in the
 * `ndx` and `sourcevision` CLIs (`watchParentProcess`) reaches it. On POSIX,
 * SIGTERM runs the server's graceful shutdown, which tree-kills each child,
 * and SIGKILL leaves the same work to the watchdog.
 *
 * The leaf comes from `tests/fixtures/orphan-tree/preload.mjs`, loaded into
 * every node process under the server: it replaces the hench run `ndx work`
 * spawns, and holds the real `sourcevision analyze` open, each with a
 * shell-started leaf that writes its pid. The tree includes the tool process
 * itself (the hench stand-in or `sv analyze`), which writes its own pid too:
 * both must be gone, so a tool that kills its leaf but outlives its own stop
 * signal is caught.
 *
 * @see packages/llm-client/src/parent-watch.ts
 * @see packages/web/src/server/start.ts — gracefulShutdown
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertFreshServerBuild } from "../helpers/built-server-guard.js";
import { removeTempDir } from "../helpers/temp-dir.js";

const WEB_PKG = resolve(fileURLToPath(import.meta.url), "../../..");
const REPO_ROOT = resolve(WEB_PKG, "../..");
const WEB_CLI = join(WEB_PKG, "dist/cli/index.js");
const CORE_CLI = join(REPO_ROOT, "packages/core/cli.js");
const REX_BIN = join(REPO_ROOT, "packages/core/bin/rex.js");
const PRELOAD = pathToFileURL(join(WEB_PKG, "tests/fixtures/orphan-tree/preload.mjs")).href;

/** The watchdog polls every 500 ms; taskkill and a loaded host take the rest. */
const GONE_WITHIN_MS = 20_000;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function freePort(): Promise<number> {
  return new Promise((done, reject) => {
    const srv = createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => done(typeof addr === "object" && addr ? addr.port : 0));
    });
  });
}

function addTask(dir: string, title: string, parent: string): string {
  const out = execFileSync("node", [REX_BIN, "add", "task", `--title=${title}`, `--parent=${parent}`, dir], { encoding: "utf-8" });
  return /ID:\s*([a-f0-9-]{36})/i.exec(out)![1];
}

let dir: string;
let tasks: string[];
let server: ChildProcess | null = null;
/** Every leaf and tool pid a case recorded, killed in afterEach if still alive. */
const recorded: number[] = [];

async function boot(): Promise<{ proc: ChildProcess; base: string }> {
  const port = await freePort();
  const nodeOptions = [process.env["NODE_OPTIONS"], `--import=${PRELOAD}`].filter(Boolean).join(" ");
  const proc = spawn("node", [WEB_CLI, "serve", `--port=${port}`, dir], {
    // Never the project as cwd: Windows locks a process's cwd outright.
    cwd: WEB_PKG,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NODE_OPTIONS: nodeOptions, NDX_TEST_ORPHAN_DIR: dir, NDX_PREFLIGHT_PAUSE_MS: "0" },
  });
  server = proc;
  let out = "";
  proc.stdout!.on("data", (d: Buffer) => { out += d.toString(); });
  proc.stderr!.on("data", (d: Buffer) => { out += d.toString(); });
  const base = `http://127.0.0.1:${port}`;
  await vi.waitFor(async () => {
    if (proc.exitCode !== null) throw new Error(`server exited early:\n${out}`);
    expect((await fetch(`${base}/api/status`)).ok).toBe(true);
  }, { timeout: 30_000, interval: 200 });
  return { proc, base };
}

async function recordPid(name: string): Promise<number> {
  const file = join(dir, name);
  await vi.waitFor(() => expect(existsSync(file)).toBe(true), { timeout: 60_000, interval: 200 });
  const pid = Number(readFileSync(file, "utf-8"));
  recorded.push(pid);
  await rm(file);
  return pid;
}

/** The tool process and its shell-started leaf, as preload.mjs records them. */
async function treePids(tool: string): Promise<{ toolPid: number; leaf: number }> {
  return { toolPid: await recordPid(`${tool}.pid`), leaf: await recordPid(`${tool}.leaf.pid`) };
}

async function expectTreeGone({ toolPid, leaf }: { toolPid: number; leaf: number }): Promise<void> {
  // One assertion over both, so a failure names every survivor.
  await vi.waitFor(() => {
    expect({ [`leaf ${leaf} alive`]: isAlive(leaf), [`tool process ${toolPid} alive`]: isAlive(toolPid) }).toEqual({
      [`leaf ${leaf} alive`]: false,
      [`tool process ${toolPid} alive`]: false,
    });
  }, { timeout: GONE_WITHIN_MS, interval: 200 });
}

async function kill(proc: ChildProcess, signal: NodeJS.Signals): Promise<void> {
  const exited = new Promise((done) => proc.once("exit", done));
  proc.kill(signal);
  await exited;
}

describe("killing web serve stops the process trees it spawned", () => {
  beforeAll(async () => {
    assertFreshServerBuild();
    dir = await mkdtemp(join(tmpdir(), "ndx-teardown-children-"));
    const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
    git("init", "-q");
    await writeFile(join(dir, "README.md"), "teardown fixture\n");
    git("add", "README.md");
    git("-c", "user.email=t@test.local", "-c", "user.name=t", "commit", "-q", "-m", "init");
    execFileSync("node", [CORE_CLI, "init", "--provider=local", "--no-claude", "--no-codex", dir], {
      stdio: "pipe",
      env: { ...process.env, NDX_INIT_LAYOUT: "v1" },
    });
    execFileSync("node", [CORE_CLI, "config", "llm.local.port", String(await freePort()), dir], { stdio: "pipe" });
    execFileSync("node", [CORE_CLI, "config", "llm.local.maxRetries", "0", dir], { stdio: "pipe" });
    const epic = /ID:\s*([a-f0-9-]{36})/i.exec(
      execFileSync("node", [REX_BIN, "add", "epic", "--title=Teardown", dir], { encoding: "utf-8" }),
    )![1];
    tasks = [addTask(dir, "First", epic), addTask(dir, "Second", epic)];
  }, 180_000);

  afterEach(async () => {
    if (server && server.exitCode === null && server.signalCode === null) await kill(server, "SIGKILL");
    server = null;
    // A failed case must not leave its leaf or tool process behind.
    for (const pid of recorded.splice(0)) if (isAlive(pid)) process.kill(pid, "SIGKILL");
  });

  afterAll(async () => {
    if (dir) await removeTempDir(dir);
  });

  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    it(`an ndx work run, on ${signal}`, async () => {
      const { proc, base } = await boot();
      const taskId = tasks[signal === "SIGTERM" ? 0 : 1];
      const res = await fetch(`${base}/api/hench/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId }),
      });
      expect(res.status, await res.text()).toBeLessThan(300);
      const tree = await treePids("hench");

      await kill(proc, signal);
      await expectTreeGone(tree);
    }, 180_000);

    it(`a full sv analyze started through POST /api/commands/sv-analyze, on ${signal}`, async () => {
      const { proc, base } = await boot();
      const res = await fetch(`${base}/api/commands/sv-analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ full: true }),
      });
      expect(res.status, await res.text()).toBe(202);
      const tree = await treePids("sourcevision");

      await kill(proc, signal);
      await expectTreeGone(tree);
    }, 180_000);
  }
});
