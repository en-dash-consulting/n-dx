/**
 * `web serve` started as a watching child stops itself when its starter dies.
 *
 * A stand-in parent starts the real server the way `startDashboard` does
 * (`tests/e2e-ui/helpers/dashboard-spawn.mjs`), the server starts a full
 * `sv analyze`, and the stand-in is SIGKILLed — a test worker killed before
 * its teardown. The server must release the port, and the analysis tree it
 * started must go with it. On macOS and Linux the watch ends with SIGTERM, so
 * the graceful shutdown runs, the port file goes and the server exits 0, though
 * the stand-in held the read ends of its stdout and stderr. On Windows it ends with
 * `taskkill /T /F` on the server's own pid (`terminateOwnTree`), a force-stop
 * that leaves the port file behind.
 *
 * A stale `NDX_PARENT_PID`, naming a process that has already exited, does not
 * stop a server whose real starter is alive: its open IPC channel proves it is.
 *
 * A starter that exits while the server is still loading, and is not reaped yet,
 * still answers at its pid as a zombie. The server must stop all the same: its
 * starter marked the IPC channel as its own (`NDX_PARENT_CHANNEL`), and the
 * channel is closed. POSIX only, since Windows has no zombies.
 *
 * Without a watch — no `NDX_PARENT_PID`, or one naming a process that is not
 * the server's parent — the server outlives its starter, as `ndx start`, the
 * hub's per-project servers and a server started by hand always have. On
 * Windows those servers are spawned detached, outside the stand-in's job
 * object: inside it they would die with the stand-in, watch or no watch.
 *
 * Liveness is judged by the port and by the stand-in liveness probe
 * (`helpers/stand-in-liveness.ts`), never by a PID. A server left running is
 * stopped by ending its probe connection (`web-serve`, registered by
 * `tests/fixtures/orphan-tree/preload.mjs`).
 *
 * @see packages/llm-client/src/parent-watch.ts
 * @see packages/web/src/cli/index.ts — the `serve` command's watch
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveLayout } from "@n-dx/llm-client";
import { assertFreshServerBuild } from "../helpers/built-server-guard.js";
import { startLivenessProbe, type LivenessProbe } from "../helpers/stand-in-liveness.js";
import { removeTempDir } from "../helpers/temp-dir.js";

const WEB_PKG = resolve(fileURLToPath(import.meta.url), "../../..");
const REPO_ROOT = resolve(WEB_PKG, "../..");
const WEB_CLI = join(WEB_PKG, "dist/cli/index.js");
const CORE_CLI = join(REPO_ROOT, "packages/core/cli.js");
const PRELOAD = pathToFileURL(join(WEB_PKG, "tests/fixtures/orphan-tree/preload.mjs")).href;
const DASHBOARD_SPAWN = pathToFileURL(join(WEB_PKG, "tests/e2e-ui/helpers/dashboard-spawn.mjs")).href;

/** The watch polls every 500 ms, and terminateOwnTree gives children a grace period. */
const GONE_WITHIN_MS = 20_000;
/** How long an unwatched server is given to (wrongly) stop after its starter dies. */
const OUTLIVES_FOR_MS = 3_000;
/** How long cleanup gives a stand-in to exit once its probe connection is ended. */
const STOP_WITHIN_MS = 10_000;

type Mode = "watched" | "watched-exits-at-once" | "unwatched" | "foreign-pid" | "dead-foreign-pid";

/**
 * The stand-in parent. `watched` is startDashboard's spawn;
 * `watched-exits-at-once` is the same spawn by a starter that then exits, long
 * before the server has loaded; `unwatched` has no
 * NDX_PARENT_PID; `foreign-pid` names a live process that is not its parent
 * (the test worker), with the IPC channel a watch would use;
 * `dead-foreign-pid` is the same spawn naming a process that has exited.
 */
const STAND_IN = `
  const { spawn } = await import("node:child_process");
  const { mode, webCli, dir, port, cwd, foreignPid, spawnModule } = JSON.parse(process.env.STAND_IN_CONFIG);
  delete process.env.STAND_IN_CONFIG;
  const args = [webCli, "serve", "--port=" + port, dir];
  // Windows: outside this process's job object, which would end the server with
  // this process whether or not it watches. POSIX spawns get nothing extra.
  const ownJob = process.platform === "win32" ? { detached: true, windowsHide: true } : {};
  let server;
  if (mode === "watched" || mode === "watched-exits-at-once") {
    const { spawnDashboardServer } = await import(spawnModule);
    server = spawnDashboardServer(webCli, dir, port, { cwd });
    if (mode === "watched-exits-at-once") process.exit(0);
  } else if (mode === "foreign-pid" || mode === "dead-foreign-pid") {
    server = spawn(process.execPath, args, { cwd, stdio: ["pipe", "pipe", "pipe", "ipc"], env: { ...process.env, NDX_PARENT_PID: String(foreignPid) }, ...ownJob });
    server.channel.unref();
  } else {
    server = spawn(process.execPath, args, { cwd, stdio: "pipe", ...ownJob });
  }
  server.stdout.on("data", (d) => process.stderr.write(d));
  server.stderr.on("data", (d) => process.stderr.write(d));
  setInterval(() => {}, 60_000);
`;

/**
 * Runs its arguments as a child, prints the child's pid, then `exited` when the
 * child does, and reaps it only once stdin closes, so the exited child stays a
 * zombie for as long as the test needs. Its exit code is the child's, which only
 * the one process that reaps it can learn. Perl because node reaps its children
 * as soon as they exit.
 */
const LATE_REAPER = String.raw`
  $| = 1;
  $SIG{CHLD} = sub { print "exited\n" };
  my $pid = fork;
  die "fork: $!" unless defined $pid;
  if (!$pid) { exec @ARGV or die "exec: $!" }
  print "$pid\n";
  1 while <STDIN>;
  waitpid($pid, 0) == $pid or die "waitpid: $!";
  exit($? >> 8);
`;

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

/** The pid of a process that has already exited. */
async function exitedPid(): Promise<number> {
  const proc = spawn(process.execPath, ["-e", ""], { stdio: "ignore", windowsHide: true });
  await once(proc, "exit");
  return proc.pid!;
}

/** Whether something accepts a connection on the port. */
function listening(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => { socket.destroy(); done(true); });
    socket.once("error", () => done(false));
  });
}

let dir: string;
let standIn: ChildProcess | null = null;
let probe: LivenessProbe | null = null;

interface Booted {
  port: number;
  base: string;
  /** Where the server appends its exit code (`orphan-tree/preload.mjs`). */
  exitFile: string;
  /** Everything the stand-in relayed from the server, for failure messages. */
  output(): string;
}

/** The stand-in parent's environment, which the server inherits. */
function standInEnv(mode: Mode, port: number, liveness: LivenessProbe, exitFile: string, foreignPid: number): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_OPTIONS: [process.env["NODE_OPTIONS"], `--import=${PRELOAD}`].filter(Boolean).join(" "),
    NDX_TEST_ORPHAN_DIR: dir,
    NDX_TEST_SERVE_EXIT_FILE: exitFile,
    ...liveness.env,
    NDX_PREFLIGHT_PAUSE_MS: "0",
    STAND_IN_CONFIG: JSON.stringify({
      mode, webCli: WEB_CLI, dir, port, cwd: WEB_PKG, foreignPid, spawnModule: DASHBOARD_SPAWN,
    }),
  };
  // Values inherited from whatever started this worker must not reach the server.
  delete env["NDX_PARENT_PID"];
  delete env["NDX_PARENT_CHANNEL"];
  return env;
}

async function boot(mode: Mode): Promise<Booted> {
  probe = await startLivenessProbe();
  const port = await freePort();
  const exitFile = join(dir, `serve-exit-code-${port}`);
  const foreignPid = mode === "dead-foreign-pid" ? await exitedPid() : process.pid;
  const env = standInEnv(mode, port, probe, exitFile, foreignPid);
  const proc = spawn(process.execPath, ["--input-type=module", "-e", STAND_IN], {
    // Never the project as cwd: Windows locks a process's cwd outright.
    cwd: WEB_PKG,
    stdio: ["ignore", "ignore", "pipe"],
    env,
    windowsHide: true,
  });
  standIn = proc;
  let out = "";
  proc.stderr!.on("data", (d: Buffer) => { out += d.toString(); });
  const base = `http://127.0.0.1:${port}`;
  await vi.waitFor(async () => {
    if (proc.exitCode !== null) throw new Error(`stand-in parent exited early:\n${out}`);
    expect((await fetch(`${base}/api/status`)).ok).toBe(true);
  }, { timeout: 30_000, interval: 200 });
  await probe.waitForRegistered(["web-serve"], 10_000);
  return { port, base, exitFile, output: () => out };
}

async function killStandIn(): Promise<void> {
  const proc = standIn!;
  const exited = new Promise((done) => proc.once("exit", done));
  proc.kill("SIGKILL");
  await exited;
}

describe("web serve and the process that started it", () => {
  beforeAll(async () => {
    assertFreshServerBuild();
    dir = await mkdtemp(join(tmpdir(), "ndx-serve-parent-watch-"));
    const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
    git("init", "-q");
    await writeFile(join(dir, "README.md"), "parent watch fixture\n");
    git("add", "README.md");
    git("-c", "user.email=t@test.local", "-c", "user.name=t", "commit", "-q", "-m", "init");
    execFileSync("node", [CORE_CLI, "init", "--provider=local", "--no-claude", "--no-codex", dir], {
      stdio: "pipe",
      env: { ...process.env, NDX_INIT_LAYOUT: "v1" },
    });
    execFileSync("node", [CORE_CLI, "config", "llm.local.port", String(await freePort()), dir], { stdio: "pipe" });
    execFileSync("node", [CORE_CLI, "config", "llm.local.maxRetries", "0", dir], { stdio: "pipe" });
  }, 180_000);

  afterEach(async () => {
    if (standIn && standIn.exitCode === null && standIn.signalCode === null) await killStandIn();
    standIn = null;
    // A server, tool or leaf that outlived its case is stopped over its connection.
    const current = probe;
    probe = null;
    if (current) {
      try { await current.stopSurvivors(STOP_WITHIN_MS); }
      finally { await current.close(); }
    }
  });

  afterAll(async () => {
    if (dir) await removeTempDir(dir);
  });

  it("a watched server stops, with its sv analyze tree, when its starter is SIGKILLed", async () => {
    const { port, base, exitFile, output } = await boot("watched");
    const portFile = resolveLayout(dir).webPortFile;
    expect(existsSync(portFile), "server wrote its port file").toBe(true);
    const res = await fetch(`${base}/api/commands/sv-analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full: true }),
    });
    expect(res.status, await res.text()).toBe(202);
    const tree = ["sourcevision", "sourcevision-leaf"];
    await probe!.waitForRegistered(tree, 60_000);

    await killStandIn();

    await vi.waitFor(async () => {
      expect(await listening(port), `server still listening on ${port}:\n${output()}`).toBe(false);
      expect(probe!.alive().filter((n) => [...tree, "web-serve"].includes(n)), "still connected").toEqual([]);
    }, { timeout: GONE_WITHIN_MS, interval: 200 });
    // The exit code is what tells a finished graceful shutdown from a crash in
    // it: the server's exit hook removes the port file after a crash too.
    // Not on Windows: terminateOwnTree runs `taskkill /T /F` on the server's own
    // pid, which force-stops it before gracefulShutdown can run.
    if (process.platform !== "win32") {
      expect(readFileSync(exitFile, "utf-8"), `server exit code:\n${output()}`).toBe("0\n");
      expect(existsSync(portFile), "the server removed its port file").toBe(false);
    }
  }, 180_000);

  it.skipIf(process.platform === "win32")("a watched server stops when its starter exited while it was loading and is still unreaped", async () => {
    probe = await startLivenessProbe();
    const port = await freePort();
    const env = standInEnv("watched-exits-at-once", port, probe, join(dir, `serve-exit-code-${port}`), process.pid);
    const reaper = spawn("perl", ["-e", LATE_REAPER, process.execPath, "--input-type=module", "-e", STAND_IN], {
      cwd: WEB_PKG, stdio: ["pipe", "pipe", "pipe"], env,
    });
    standIn = reaper;
    let reported = "";
    let errors = "";
    reaper.stdout.on("data", (d: Buffer) => { reported += d.toString(); });
    reaper.stderr.on("data", (d: Buffer) => { errors += d.toString(); });

    await vi.waitFor(() => expect(reported, errors).toMatch(/^\d+\nexited\n$/), { timeout: 30_000, interval: 50 });
    // Exited and still answering signal 0: a zombie. Judged here rather than by
    // `ps`, which is setuid on macOS and so refused inside hench's sandbox. The
    // pid cannot have been reused: the reaper collects it at the end.
    const starterPid = parseInt(reported, 10);
    const answers = () => process.kill(starterPid, 0);
    expect(answers(), "the exited starter is a zombie").toBe(true);
    // The server did start; without this, one that never ran would pass.
    await probe.waitForRegistered(["web-serve"], 30_000);

    await vi.waitFor(async () => {
      expect(probe!.isAlive("web-serve"), "server still connected").toBe(false);
      expect(await listening(port), `server still listening on ${port}`).toBe(false);
    }, { timeout: GONE_WITHIN_MS, interval: 200 });

    expect(answers(), "the starter was a zombie throughout").toBe(true);
    const exited = once(reaper, "exit");
    reaper.stdin.end();
    expect(await exited, errors).toEqual([0, null]);
  }, 120_000);

  it("a server whose NDX_PARENT_PID names an exited process keeps running while its starter is alive", async () => {
    const { port, base, output } = await boot("dead-foreign-pid");

    await new Promise((r) => setTimeout(r, OUTLIVES_FOR_MS));

    expect(standIn!.exitCode, "the starter is alive").toBe(null);
    expect(await listening(port), `server stopped:\n${output()}`).toBe(true);
    expect((await fetch(`${base}/api/status`)).ok).toBe(true);
    expect(probe!.isAlive("web-serve")).toBe(true);
  }, 120_000);

  for (const mode of ["unwatched", "foreign-pid"] as const) {
    it(`a ${mode === "unwatched" ? "server started without NDX_PARENT_PID" : "server whose NDX_PARENT_PID is not its parent"} keeps running when its starter dies`, async () => {
      const { port, base } = await boot(mode);

      await killStandIn();
      await new Promise((r) => setTimeout(r, OUTLIVES_FOR_MS));

      expect(await listening(port)).toBe(true);
      expect((await fetch(`${base}/api/status`)).ok).toBe(true);
      expect(probe!.isAlive("web-serve")).toBe(true);
    }, 120_000);
  }
});
