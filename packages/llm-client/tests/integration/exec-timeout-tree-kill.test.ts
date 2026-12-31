import { it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, readdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { exec } from "../../src/exec.js";
import { describeEachNeedsPosixShell } from "../helpers/posix-shell.js";
import { boundedLifetime, untilStarted } from "../helpers/until-started.js";
import { exitOnStopFile, stopHelpers } from "../helpers/stop-file.js";

/**
 * A timeout must actually stop the command.
 *
 * `exec` used to delegate to Node's execFile timeout, which signals only the
 * direct child. Anything that child had itself started survived — kept running,
 * kept writing to the workspace — while the caller had already been told the
 * command stopped. For an autonomous agent that report is the cue to read files
 * and move on, so a process still writing underneath it can corrupt the state
 * the agent then reads.
 *
 * These cases use a real process tree rather than injected seams: the whole point
 * is what the OS does with descendants, which a mock cannot tell us. The
 * platform-branch selection is covered separately in
 * tests/unit/process-tree.test.ts, which runs both branches on any host.
 *
 * THE INTERMEDIATE MUST NOT BE NODE. libuv assigns every non-detached child it
 * spawns on Windows to a global job object with KILL_ON_JOB_CLOSE, so a tree of
 * node processes reaps itself when the middle one dies — measured: a node
 * intermediate left 4 tick files and a dead grandchild, while `sh` in the same
 * position left a live grandchild that went on to write 15. Using node here would
 * make this suite pass on Windows for a reason that has nothing to do with the
 * fix. `sh -c` is also the real production path (hench's execShell), and the same
 * exposure applies to any non-libuv intermediate: cmd, make, pnpm shims.
 */
/**
 * Both termination policies, run against the same real process tree.
 *
 * `freeze: undefined` takes the default — the flag is off unless
 * NDX_POSIX_FREEZE_KILL is set, so this is the sweep. `freeze: true` opts into the
 * BETA freeze-verify-kill path explicitly, which is the only way it gets
 * real-process coverage: its unit tests inject every seam, and shipping it behind a
 * default-off flag means an ordinary CI run would never enter it. That combination
 * — a path exercised only through injected seams — is exactly what let the
 * execFile `detached` defect reach main.
 *
 * `freeze` is passed per call rather than via the environment so the two runs stay
 * independent inside one file, with no process-level state to leak between them.
 *
 * On Windows the freeze parameter is inert (no SIGSTOP exists there), so the second
 * pass asserts that asking for it does not break the Windows path rather than
 * exercising the freeze itself.
 */
const POLICIES = [
  { name: "default sweep", freeze: undefined },
  { name: "freeze-verify-kill (BETA)", freeze: true },
] as const;

// Guarded on `sh`: without it the grandchild never starts, and two of these
// cases assert that nothing was written after the timeout — which a tree that
// never ran satisfies trivially. Silent false passes, not just false failures.
describeEachNeedsPosixShell(POLICIES)("exec timeout terminates the whole process tree — $name", ({ freeze }) => {
  /** The conclusive attempt's directory; every attempt's is in `dirs`, for cleanup. */
  let dir: string;
  let dirs: string[] = [];

  /** How often the grandchild writes a tick file and checks for its stop file. */
  const TICK_MS = 150;

  /** Wall-clock room for the grandchild to prove it is still writing. */
  const OBSERVE_MS = 2000;

  /**
   * How long the command may run before exec times it out. The grandchild must
   * reach its first 150ms tick inside this window, or the vacuous-pass guard below
   * fails for a reason unrelated to tree killing. On Windows the direct child is
   * MSYS `sh`, and starting it plus a cold `node` has been measured well past 700ms
   * on a CI runner with other vitest workers competing for the disk — zero ticks
   * before the kill. The wider window costs a few seconds per pass on that platform
   * only; POSIX shells start fast enough that 700ms leaves several ticks.
   */
  const TIMEOUT_MS = process.platform === "win32" ? 3000 : 700;

  /** How long "leaves no descendant" polls for the grandchild to be reaped. */
  const REAP_DEADLINE_MS = 3000;

  /**
   * Per-test vitest budget. Each case spends TIMEOUT_MS waiting for exec to time
   * the command out, then either observes for OBSERVE_MS or polls for up to
   * REAP_DEADLINE_MS — on Windows that is already 5000–6000ms, which is vitest's
   * entire default budget before exec's kill-and-reap and the directory reads are
   * counted. Derive the budget from the same constants, with slack for a loaded
   * runner, so widening one of them cannot silently push a case past the limit.
   */
  const SLACK_MS = 3000;
  const TEST_BUDGET_MS = TIMEOUT_MS + Math.max(OBSERVE_MS, REAP_DEADLINE_MS) + SLACK_MS;

  /**
   * A slow host can start `sh` and a cold `node` too late for the grandchild to
   * tick inside TIMEOUT_MS (measured on an Intel macOS runner). That attempt is
   * inconclusive, so POSIX gets one more, in a fresh directory, with a window
   * that still fits TEST_BUDGET_MS: both windows plus the longer of OBSERVE_MS
   * and REAP_DEADLINE_MS leave 1s of slack. Windows keeps its single window.
   */
  const WINDOWS_MS = process.platform === "win32" ? [TIMEOUT_MS] : [TIMEOUT_MS, 2000];

  async function freshDir(): Promise<string> {
    const created = await mkdtemp(join(tmpdir(), "exec-treekill-"));
    dirs.push(created);
    // The grandchild announces its pid, then keeps writing a file per tick. Tick
    // files (rather than one appended file) make "did anything happen after the
    // timeout?" a directory listing rather than a parse.
    await writeFile(
      join(created, "grandchild.js"),
      [
        "const fs = require('fs');",
        "const path = require('path');",
        boundedLifetime(),
        "fs.writeFileSync(path.join(__dirname, 'pid.txt'), String(process.pid));",
        "let n = 0;",
        "setInterval(() => {",
        `  ${exitOnStopFile()}`,
        "  n++;",
        "  fs.writeFileSync(path.join(__dirname, `tick-${n}.txt`), 'x');",
        `}, ${TICK_MS});`,
      ].join("\n"),
      "utf-8",
    );
    return created;
  }

  beforeEach(async () => {
    dirs = [];
    dir = await freshDir();
  });

  /**
   * Run the tree: `sh` is the direct child, node the grandchild. The command is
   * relative because cwd is the temp dir — an absolute Windows path inside a
   * `sh -c` string would have its backslashes eaten as escapes.
   *
   * Repeated once, in a fresh directory, only when the grandchild had not
   * recorded its pid and first tick. A grandchild that recorded its pid must
   * die before any retry, so a survivor fails on the first attempt.
   */
  async function runTimingOut() {
    let attempts = 0;
    const { outcome } = await untilStarted({
      windowsMs: WINDOWS_MS,
      attempt: async (timeout) => {
        if (attempts++ > 0) dir = await freshDir();
        return exec("sh", ["-c", "node grandchild.js"], { cwd: dir, timeout, freeze });
      },
      started: async () => readPid() !== null && (await tickCount()) > 0,
      onInconclusive: async () => {
        const pid = readPid();
        if (pid !== null) expect(await reaped(pid)).toBe(true);
      },
    });
    return outcome;
  }

  afterEach(async () => {
    // Stop anything the test itself leaked, so a failure here cannot wedge later
    // runs (and, on Windows, cannot hold the temp dir). Through the stop file,
    // never by the recorded pid: once the grandchild is gone, Windows can hand
    // that pid to a parallel test's process, and a SIGKILL here killed a
    // credential-store writer that way. A leaked grandchild has already failed
    // its test; a stop file it ignores fails here too.
    const failures: unknown[] = [];
    for (const each of dirs) {
      try {
        await stopHelpers(each, () => tickCount(each), { quietMs: 3 * TICK_MS });
      } catch (error) {
        failures.push(error);
      } finally {
        await rm(each, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    }
    if (failures.length > 0) throw failures[0];
  });

  /** Polls until `pid` is gone or REAP_DEADLINE_MS passes; true when gone. */
  async function reaped(pid: number): Promise<boolean> {
    const deadline = Date.now() + REAP_DEADLINE_MS;
    while (isAlive(pid) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    return !isAlive(pid);
  }

  function readPid(from = dir): number | null {
    try {
      const raw = readFileSync(join(from, "pid.txt"), "utf-8").trim();
      const pid = Number.parseInt(raw, 10);
      return Number.isInteger(pid) ? pid : null;
    } catch {
      return null;
    }
  }

  /** Signal 0 delivers nothing; it just runs the kernel's existence check. */
  function isAlive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  async function tickCount(from = dir): Promise<number> {
    const entries = await readdir(from);
    return entries.filter((e) => e.startsWith("tick-")).length;
  }

  it("reports the timeout, and the command really was still running", async () => {
    const result = await runTimingOut();

    // exitCode null is this module's timeout signal — unchanged contract.
    expect(result.exitCode).toBe(null);

    // Guards against the whole suite passing vacuously: if the grandchild never
    // started, "nothing was written after the timeout" would prove nothing. At
    // 150ms per tick under TIMEOUT_MS it should manage several.
    expect(await tickCount()).toBeGreaterThan(0);
    expect(readPid()).not.toBe(null);
  }, TEST_BUDGET_MS);

  it("leaves no descendant process running", async () => {
    await runTimingOut();

    const pid = readPid();
    expect(pid).not.toBe(null);

    // Give the kill a moment to be reaped, then require it to be gone. Polling
    // rather than a fixed sleep so a fast machine does not wait needlessly and a
    // slow one does not fail spuriously.
    const deadline = Date.now() + REAP_DEADLINE_MS;
    while (isAlive(pid!) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(isAlive(pid!)).toBe(false);
  }, TEST_BUDGET_MS);

  it("stops writing to the workspace once the timeout is reported", async () => {
    await runTimingOut();

    const atTimeout = await tickCount();
    await new Promise((r) => setTimeout(r, OBSERVE_MS));
    const afterObserving = await tickCount();

    // The grandchild writes every 150ms, so a survivor would add ~13 files here.
    expect(afterObserving).toBe(atTimeout);
  }, TEST_BUDGET_MS);
});
