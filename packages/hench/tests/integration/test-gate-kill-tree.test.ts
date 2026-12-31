/**
 * A timed-out test gate takes the whole test process tree with it (0.7.1 PR C2).
 *
 * Run 8dc53406 reported "`npm run test` did not finish within 15m 0s and was
 * killed (ran for 21m 45s)", which read as a kill that reached `npm` but not
 * its children for seven minutes. The tree kill was not the gap: llm-client's
 * `exec` (treeKill, on by default) already spawns the gate shell as a
 * process-group leader and kills group and descendants on timeout, on main
 * before this change. The overrun is attributed to a stalled hench process by
 * inference — no system sleep was logged, the host was heavily loaded — not by
 * evidence recorded in that run; the gate now records its own deadline so the
 * next occurrence says which it was.
 *
 * These tests hold the kill against real processes: a gate command shaped like
 * `npm run test` → run-all-tests → vitest → workers, including a worker that
 * ignores SIGTERM and a grandchild that leads its own process group. Every one
 * of them must be gone within a few seconds of the deadline, and the reported
 * duration must stay within the timeout plus the kill's grace period — a bound
 * that holds only on a host that is not stalled. A stalled hench cannot act on
 * its deadline at all; that case is reported, not bounded (describeTermination).
 *
 * POSIX only, by construction: node-spawns-node trees on Windows sit in a
 * libuv job object that reaps them regardless of what the gate does, so a
 * liveness assertion there would prove nothing (see
 * tests/helpers/real-process-tree.js). Windows' `taskkill /T /F` is a
 * best-effort tree walk, documented on runTestGate.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runTestGate, describeTermination } from "../../src/tools/test-runner.js";
import { exec } from "../../src/prd/llm-gateway.js";
import { RM_RETRY } from "../helpers/index.js";
import { boundedLifetime, untilStarted } from "../helpers/until-started.js";

const TIMEOUT_MS = 1_500;

/** terminateProcessTree's per-phase grace before SIGKILL (llm-client DEFAULT_FORCE_KILL_TIMEOUT_MS). */
const KILL_GRACE_MS = 5_000;

/*
 * Both duration bounds are DISCRIMINATING, in grace units, and deliberately not
 * scaled through NDX_TEST_TIME_MULTIPLIER — scaling would let both outcomes pass
 * (see tests/wall-clock-assertion-inventory.md). Measured on macOS, 2026-09-25:
 *
 * - Plain tree: clean 1,573-1,594ms (timeout + <0.1s). Injected regression, one
 *   SIGTERM-ignoring member that forces a grace: 6,558-6,598ms. Bound: half a grace.
 * - Stubborn tree: clean 6,558-6,598ms (timeout + one grace). Injected regression,
 *   a second SIGTERM-ignoring member outside the group, so the sweep waits a
 *   second grace: 11,559ms. Bound: one and a half graces.
 */
const plainTreeBoundMs = (windowMs: number) => windowMs + KILL_GRACE_MS / 2;
const stubbornTreeBoundMs = (windowMs: number) => windowMs + KILL_GRACE_MS * 1.5;

/**
 * Three node starts in a row must all finish inside the window; on a slow
 * host (an Intel macOS runner) they did not. That attempt is inconclusive, so
 * it gets one more, with a fresh pid file. The stubborn case's 20s limit holds
 * both windows, one grace each and the 1s liveness wait.
 */
const WINDOWS_MS = [TIMEOUT_MS, 4_500];

/** The gate's own rendering of a limit: whole seconds below a minute. */
const formatWindow = (windowMs: number) => `${Math.round(windowMs / 1000)}s`;

/**
 * The tree. `mid` stands in for pnpm/vitest: it spawns workers into its own
 * group. One worker ignores SIGTERM (only the escalation to SIGKILL ends it);
 * one grandchild is spawned detached, so a group signal cannot reach it and
 * only the descendant sweep can. Every process appends its pid to `pids`.
 */
function treeScript(pidFile: string, { ignoreTerm }: { ignoreTerm: boolean }): string {
  const record = `require("fs").appendFileSync(${JSON.stringify(pidFile)}, process.pid + "\\n");`;
  const idle = `setInterval(() => {}, 1000); ${boundedLifetime()}`;
  const stubborn = `process.on("SIGTERM", () => {}); ${record} ${idle}`;
  const plain = `${record} ${idle}`;
  const mid = [
    'const { spawn } = require("child_process");',
    record,
    `spawn(process.execPath, ["-e", ${JSON.stringify(plain)}], { stdio: "inherit" });`,
    ignoreTerm ? `spawn(process.execPath, ["-e", ${JSON.stringify(stubborn)}], { stdio: "inherit" });` : "",
    `spawn(process.execPath, ["-e", ${JSON.stringify(plain)}], { stdio: "ignore", detached: true });`,
    'console.log("RUN  v4 workers started");',
    idle,
  ].join(" ");
  return [
    'const { spawn } = require("child_process");',
    record,
    `spawn(process.execPath, ["-e", ${JSON.stringify(mid)}], { stdio: "inherit" });`,
    idle,
  ].join("\n");
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitAllDead(pids: number[], withinMs: number): Promise<number[]> {
  const deadline = Date.now() + withinMs;
  let alive = pids.filter(isAlive);
  while (alive.length > 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 25));
    alive = alive.filter(isAlive);
  }
  return alive;
}

describe.skipIf(process.platform === "win32")("test gate timeout kills the whole tree", () => {
  let dir: string;
  /** The conclusive attempt's pids; `pidFiles` holds every attempt's file, for cleanup. */
  let pids: number[] = [];
  let pidFiles: string[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "hench-gate-kill-"));
    pids = [];
    pidFiles = [];
  });

  afterEach(async () => {
    // Every attempt's file, re-read: a helper that started after its attempt
    // ended recorded itself late.
    for (const file of pidFiles) {
      for (const pid of await readPids(file)) {
        try { process.kill(pid, "SIGKILL"); } catch { /* gone, as asserted */ }
      }
    }
    await rm(dir, { recursive: true, force: true, ...RM_RETRY });
  });

  async function readPids(file: string): Promise<number[]> {
    return (await readFile(file, "utf-8")).trim().split("\n").filter(Boolean).map(Number);
  }

  /**
   * Runs the gate, once more with a fresh pid file only when fewer than
   * `treeSize` processes had recorded themselves. Any that had must be dead
   * before the retry, so a survivor fails on the first attempt.
   */
  async function runTree(ignoreTerm: boolean, treeSize: number) {
    const { outcome: gate, windowMs } = await untilStarted({
      windowsMs: WINDOWS_MS,
      attempt: async (timeout) => {
        const pidFile = join(dir, `pids-${pidFiles.length + 1}`);
        pidFiles.push(pidFile);
        await writeFile(pidFile, "");
        await writeFile(join(dir, "suite.cjs"), treeScript(pidFile, { ignoreTerm }));
        const result = await runTestGate({
          projectDir: dir,
          filesChanged: ["src/a.ts"],
          testCommand: `node suite.cjs`,
          timeout,
        });
        pids = await readPids(pidFile);
        return result;
      },
      started: () => pids.length >= treeSize,
      onInconclusive: async () => {
        expect(await waitAllDead(pids, 1_000)).toEqual([]);
      },
    });
    return { gate, windowMs };
  }

  it("terminates every process, detached grandchild included, within a few seconds of the timeout", async () => {
    // shell-launched node, mid, a worker, the detached grandchild
    const { gate, windowMs } = await runTree(false, 4);

    expect(gate.passed).toBe(false);
    expect(pids.length).toBeGreaterThanOrEqual(4);
    expect(await waitAllDead(pids, 1_000)).toEqual([]);
    expect(gate.totalDurationMs!).toBeLessThanOrEqual(plainTreeBoundMs(windowMs));
    expect(gate.error).toMatch(
      new RegExp(`did not finish within ${formatWindow(windowMs)} and was killed; the whole process tree was gone \\d+\\.\\ds after`),
    );
  });

  it("escalates past a worker that ignores SIGTERM, within the kill's grace period", async () => {
    const { gate, windowMs } = await runTree(true, 5);

    expect(pids.length).toBeGreaterThanOrEqual(5);
    expect(await waitAllDead(pids, 1_000)).toEqual([]);
    // One grace on the group before SIGKILL — never a second.
    expect(gate.totalDurationMs!).toBeLessThanOrEqual(stubbornTreeBoundMs(windowMs));
  }, 20_000);
});

describe("describeTermination", () => {
  const base = { command: "npm run test", timeout: 900_000, startMs: 0 };

  it("charges a late deadline to a stalled process, not to the kill (8dc53406)", () => {
    const message = describeTermination({
      ...base,
      error: Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }),
      deadlineSeenAt: 1_304_800,
      endMs: 1_305_181,
    });
    expect(message).toContain("did not finish within 15m 0s");
    expect(message).toContain("gone 0.4s after the kill began");
    expect(message).toMatch(/stalled for 6m 45s/);
  });

  it("says nothing about a stall when the deadline fired on time", () => {
    const message = describeTermination({
      ...base,
      error: Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }),
      deadlineSeenAt: 900_010,
      endMs: 900_400,
    });
    expect(message).toContain("gone 0.4s after the kill began (ran for 15m 0s in all)");
    expect(message).not.toContain("stalled");
  });

  it("does not call an outside signal a timeout", () => {
    const message = describeTermination({
      ...base,
      error: Object.assign(new Error("killed"), { killed: true, signal: "SIGKILL" }),
      deadlineSeenAt: undefined,
      endMs: 120_000,
    });
    expect(message).toContain("was killed by SIGKILL from outside hench after 2m 0s, before its 15m 0s limit");
    expect(message).not.toContain("did not finish within");
  });

  it("names runaway output as the cause when the buffer ceiling stopped the suite", () => {
    const message = describeTermination({
      ...base,
      error: Object.assign(new Error("stdout maxBuffer length exceeded"), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" }),
      deadlineSeenAt: undefined,
      endMs: 300_000,
    });
    expect(message).toMatch(/wrote more than 32 MB of output and was stopped after 5m 0s/);
  });

  it("names runaway output when an abort lands during the overflow kill", async () => {
    // Through the real exec: the abort is sent from onData, right after the
    // chunk that passes maxBuffer, while that kill is still running.
    const controller = new AbortController();
    const script = `process.stdout.write("x".repeat(64)); setInterval(() => {}, 1000); ${boundedLifetime()}`;
    const result = await exec(process.execPath, ["-e", script], {
      cwd: tmpdir(),
      timeout: 30_000,
      maxBuffer: 4,
      signal: controller.signal,
      onData: () => controller.abort(),
    });

    const message = describeTermination({ ...base, error: result.error, deadlineSeenAt: undefined, endMs: 1_000 });
    expect(message).toContain("so the end of the run (and its failure summary) is missing");
    expect(message).not.toContain("from outside hench");
  }, 20_000);
});
