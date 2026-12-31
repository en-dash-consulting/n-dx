/**
 * `ndx start stop` must not orphan the server's children.
 *
 * The background server is spawned `detached: true`, which on Windows puts it
 * OUTSIDE libuv's job object — so nothing reaps its children automatically — and
 * the stop path used to signal only the PID recorded in `.n-dx-web.pid`. On Windows
 * SIGTERM is TerminateProcess, so the server never ran cleanup handlers either.
 * Result: `rex analyze` / `hench run` children survived a stop, holding the port or
 * the workspace.
 *
 * Tested against REAL processes rather than injected seams. The unit tests in
 * tests/unit/child-lifecycle.test.js drive both platform branches with injected
 * signals, which proves the branching but not that taskkill or a group signal
 * actually reaches a grandchild — the same gap that let an earlier POSIX
 * termination defect ship green.
 *
 * The tree here stands in for the server: a detached parent that spawns a child
 * which keeps writing. Driving the full `ndx start stop` command instead would
 * require a bound port AND a dashboard that happens to have spawned work, so the
 * command path is covered separately in cli-start.test.js; the orphan property
 * belongs to the primitive that command now calls.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, readdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { terminateTreeByPid } from "../../packages/core/child-lifecycle.js";
import {
  itNeedsPosixShell,
  describeShellStartupFailure,
} from "../helpers/posix-shell.js";
import { exitOnStopFile, stopHelpers } from "../helpers/stop-file.js";

/** How often the grandchild writes a tick file and checks for its stop file. */
const TICK_MS = 100;

/**
 * An absolute path a POSIX shell can execute on either platform.
 *
 * Git for Windows' `sh` runs a native `C:/...` path, and forward slashes remove
 * the one ambiguity a Windows path carries into a shell word: a backslash before
 * `$`, a quote or another backslash is an escape inside double quotes, so the
 * same literal that works today silently breaks under a different install root.
 */
function toShellPath(absolutePath) {
  return absolutePath.replace(/\\/g, "/");
}

describe("stopping a detached server takes its children with it", () => {
  let dir;
  /** @type {import("node:child_process").ChildProcess | null} */
  let server = null;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ndx-stop-orphan-"));

    // The grandchild records its pid, then writes a file per tick. Tick files make
    // "is it still working?" a directory listing rather than a parse.
    await writeFile(
      join(dir, "child.js"),
      [
        "const fs = require('fs');",
        "const path = require('path');",
        "fs.writeFileSync(path.join(__dirname, 'child.pid'), String(process.pid));",
        "fs.writeFileSync(path.join(__dirname, 'child.ready'), JSON.stringify({ pid: process.pid }));",
        "let n = 0;",
        "setInterval(() => {",
        `  ${exitOnStopFile()}`,
        "  n++;",
        "  fs.writeFileSync(path.join(__dirname, `tick-${n}.txt`), 'x');",
        `}, ${TICK_MS});`,
      ].join("\n"),
      "utf-8",
    );

    // Stands in for the server: spawns work through a SHELL, then stays up.
    //
    // The shell is essential, not incidental. libuv assigns every non-detached
    // child it spawns on Windows to a global job object, so a node process
    // spawning node directly is already reaped when its parent dies — a stand-in
    // built that way passes even with the old pid-only kill, which is exactly how
    // the first version of this test managed to be vacuous. The real server reaches
    // its CLIs through cmd.exe (spawnCli) or `sh -c`, and neither is libuv-managed,
    // so their children escape the job and survive. That is the tree worth testing.
    //
    // Both paths are absolute, and their separators are normalised to `/`. On
    // Windows `sh` comes from Git for Windows, whose PATH need not contain Node,
    // so a bare `node child.js` exits in the shell without ever reaching the
    // fixture; and a backslash path is one refactor away from being read as an
    // escape sequence by that shell. Keep the job backgrounded so sh remains a
    // real intermediary rather than exec-replacing itself with Node on POSIX.
    //
    // `wait` is given the job's pid. With no operand it waits for every child but
    // exits 0 unconditionally, so a grandchild that died on launch left sh exiting
    // 0 with its diagnosis only on a stderr stream nothing persisted — which is
    // exactly the "resolved on PATH and recorded no launch error" dead end Windows
    // CI reported. Now sh carries the grandchild's status, stderr is written as it
    // arrives, and every shell exit is recorded: while the grandchild lives, sh
    // does not exit at all, so any close before the assertion is evidence.
    const nodeForShell = toShellPath(process.execPath);
    const childForShell = toShellPath(join(dir, "child.js"));
    const shellCommand =
      `${JSON.stringify(nodeForShell)} ${JSON.stringify(childForShell)} &` +
      ' node_pid=$!; wait "$node_pid"; exit $?';
    await writeFile(
      join(dir, "server.js"),
      [
        "const fs = require('fs');",
        "const path = require('path');",
        "const { spawn } = require('child_process');",
        "fs.writeFileSync(path.join(__dirname, 'server.ready'), JSON.stringify({ pid: process.pid }));",
        `const shellCommand = ${JSON.stringify(shellCommand)};`,
        "const child = spawn('sh', ['-c', shellCommand], { cwd: __dirname, stdio: ['ignore', 'ignore', 'pipe'] });",
        "const launchErrorPath = path.join(__dirname, 'launch-error.txt');",
        "const stderrPath = path.join(__dirname, 'shell-stderr.txt');",
        "child.stderr.setEncoding('utf8');",
        "child.stderr.on('data', (chunk) => { fs.appendFileSync(stderrPath, chunk); });",
        "child.on('error', (err) => {",
        "  fs.appendFileSync(launchErrorPath, `Could not launch sh: ${String(err && err.message || err)}\\n`);",
        "});",
        "child.on('close', (code, signal) => {",
        "  fs.appendFileSync(launchErrorPath, `sh exited with code ${code} and signal ${signal}\\n`);",
        "});",
        "setTimeout(() => {}, 60000);",
      ].join("\n"),
      "utf-8",
    );
  });

  afterEach(async () => {
    // Stop whatever the test left running before removing the directory, which
    // on Windows a process with its cwd or an open file there would block. No
    // recorded pid is signalled after the test expects it dead: Windows can hand
    // a freed pid to a parallel test's process. The server is signalled only
    // while its exit is unseen, when its ChildProcess handle still holds the
    // pid; that tree kill also takes the shell and grandchild beneath it. The
    // grandchild stops through its stop file, and the shell exits with it.
    const live = server !== null && server.exitCode === null && server.signalCode === null ? server : null;
    server = null;
    try {
      if (live !== null) {
        let exited = false;
        live.once("exit", () => { exited = true; });
        await terminateTreeByPid(live.pid, { forceKillTimeoutMs: 500 });
        expect(await waitFor(() => exited || live.exitCode !== null || live.signalCode !== null), "the stand-in server survived teardown").toBe(true);
      }
      await stopHelpers(dir, tickCount, { quietMs: 3 * TICK_MS });
    } finally {
      // Unconditional: a survivor that fails the check above must not also leak a
      // temp directory into every later run. Removal is still attempted after the
      // waits, so on Windows the common case has no holder left.
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  /**
   * Shell spawn, shell exit, and grandchild-executable failures recorded by the
   * stand-in server — which is a separate process, so the temp directory is the
   * only channel back to the assertion. stderr is included even when the shell
   * is still running: `command not found` reaches the stream well before the
   * exit that carries its status.
   */
  function readLaunchError() {
    const recorded = ["launch-error.txt", "shell-stderr.txt"]
      .map((name) => {
        try {
          return readFileSync(join(dir, name), "utf-8").trim();
        } catch {
          return "";
        }
      })
      .filter(Boolean);
    return recorded.length > 0 ? recorded.join(" ") : null;
  }

  /**
   * A terminal shell failure: spawn's error event, or an exit. Distinct from
   * `readLaunchError` because stderr alone does not mean the launch failed, while
   * a shell that has exited will never produce the grandchild — so the wait can
   * end on the diagnosis rather than on the clock.
   */
  function readShellFailure() {
    try {
      return readFileSync(join(dir, "launch-error.txt"), "utf-8").trim() || null;
    } catch {
      return null;
    }
  }

  function readRecordedPid(name) {
    try {
      const pid = Number.parseInt(readFileSync(join(dir, name), "utf-8").trim(), 10);
      return Number.isInteger(pid) ? pid : null;
    } catch {
      return null;
    }
  }

  function readChildPid() {
    return readRecordedPid("child.pid");
  }

  /** The detached server owns this record; it separates its startup from its child's. */
  function readReadyServerPid() {
    try {
      const ready = JSON.parse(readFileSync(join(dir, "server.ready"), "utf-8"));
      return Number.isInteger(ready?.pid) ? ready.pid : null;
    } catch {
      return null;
    }
  }

  /** The child owns this record; it is the startup handshake, not a timer guess. */
  function readReadyChildPid() {
    try {
      const ready = JSON.parse(readFileSync(join(dir, "child.ready"), "utf-8"));
      return Number.isInteger(ready?.pid) ? ready.pid : null;
    } catch {
      return null;
    }
  }

  /** Signal 0 delivers nothing; it just runs the kernel's existence check. */
  function isAlive(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  async function tickCount() {
    return (await readdir(dir)).filter((f) => f.startsWith("tick-")).length;
  }

  /**
   * A shell-launched Node process on a Windows runner can need well over 5 s
   * (antivirus scan, cold cache); elsewhere it starts in well under one.
   */
  const CHILD_READY_TIMEOUT_MS = process.platform === "win32" ? 20_000 : 5000;
  const SERVER_READY_TIMEOUT_MS = 5000;
  const FORCE_KILL_TIMEOUT_MS = 2000;
  /**
   * terminateTreeByPid waits up to four grace periods: taskkill, its exit wait,
   * then SIGTERM and SIGKILL on Windows; group then pid escalation on POSIX.
   */
  const TERMINATE_WORST_CASE_MS = 4 * FORCE_KILL_TIMEOUT_MS;
  const DEATH_TIMEOUT_MS = 5000;
  const QUIET_WINDOW_MS = 1000;
  /** Server wait + child wait + terminate + both death waits + quiet window + slack. */
  const TEST_TIMEOUT_MS =
    SERVER_READY_TIMEOUT_MS +
    CHILD_READY_TIMEOUT_MS +
    TERMINATE_WORST_CASE_MS +
    2 * DEATH_TIMEOUT_MS +
    QUIET_WINDOW_MS +
    10_000;

  async function waitFor(predicate, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await predicate()) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  }

  itNeedsPosixShell("kills the child, not just the recorded server pid", async () => {
    // `detached: true` mirrors how web.js starts the background server — which is
    // precisely what makes the children unreachable by default on Windows.
    server = spawn(process.execPath, [join(dir, "server.js")], {
      cwd: dir,
      stdio: "ignore",
      detached: true,
    });
    let serverLaunchError = null;
    server.once("error", (error) => {
      serverLaunchError = `Could not launch the detached stand-in server: ${error.message}`;
    });

    // The server's record must arrive before we attribute any delay to the shell
    // or its Node grandchild. Windows CI can defer a detached process long enough
    // to make an otherwise healthy child readiness timeout misleading.
    if (!(await waitFor(() => serverLaunchError !== null || readReadyServerPid() !== null, SERVER_READY_TIMEOUT_MS))) {
      throw new Error(
        serverLaunchError ?? "The detached stand-in server never announced startup.",
      );
    }
    if (serverLaunchError) throw new Error(serverLaunchError);
    expect(readReadyServerPid()).toBe(server.pid);

    // The ready record establishes that the grandchild started; a tick then proves
    // it is doing the work whose absence we assert below. On expiry, include the
    // shell's exact diagnostic so a missing executable is not mistaken for an
    // orphan-cleanup regression.
    const childReady = async () =>
      readShellFailure() !== null ||
      (readReadyChildPid() !== null && (await tickCount()) > 0);
    const waitStartedAt = Date.now();
    const reachedReady = await waitFor(childReady, CHILD_READY_TIMEOUT_MS);
    if (!reachedReady || readReadyChildPid() === null || (await tickCount()) === 0) {
      // Separates a slow start from a missing one: a recorded, live pid with
      // ticks means the clock was the problem; no pid means it never started.
      const recordedPid = readChildPid();
      const observed =
        `waited ${Date.now() - waitStartedAt} ms of ${CHILD_READY_TIMEOUT_MS} ms; ` +
        `child pid recorded: ${recordedPid ?? "no"}; ` +
        `alive: ${recordedPid === null ? "n/a" : isAlive(recordedPid)}; ` +
        `ready record: ${readReadyChildPid() ?? "no"}; ticks: ${await tickCount()}`;
      throw new Error(
        `${describeShellStartupFailure({
          what: "The stand-in server's grandchild",
          recordedError: readLaunchError(),
        })} [${observed}]`,
      );
    }
    const childPid = readReadyChildPid();
    expect(childPid).not.toBe(null);
    expect(isAlive(childPid)).toBe(true);

    // The stop path has only a pid, read from a file written by another process.
    await terminateTreeByPid(server.pid, { forceKillTimeoutMs: FORCE_KILL_TIMEOUT_MS });

    expect(await waitFor(async () => !isAlive(server.pid), DEATH_TIMEOUT_MS)).toBe(true);
    expect(await waitFor(async () => !isAlive(childPid), DEATH_TIMEOUT_MS)).toBe(true);

    // And it stopped working, not merely became unsignallable: a survivor writing
    // every 100ms would add ~10 files over this window.
    const atStop = await tickCount();
    await new Promise((r) => setTimeout(r, QUIET_WINDOW_MS));
    expect(await tickCount()).toBe(atStop);
  }, TEST_TIMEOUT_MS);

  it("reports success for a pid that is already gone", async () => {
    // Stale pid files are the common case — the server crashed and nobody cleaned
    // up. The primitive must not treat that as a failure to stop. Not the pid of
    // a child that has exited: Windows can reuse it at once, and this would then
    // run `taskkill /T` on a parallel test's process. No process holds 2^30: it
    // is above Linux's pid_max ceiling (2^22), macOS's 99999 and any pid Windows
    // hands out.
    expect(await terminateTreeByPid(2 ** 30, { forceKillTimeoutMs: 500 })).toBe(true);
  });
});
