/**
 * stopDashboardAndWait with the process calls injected. On Windows it must not
 * query the process table: a PowerShell query blocks the worker until it
 * answers, which on CI took long enough to push a 30 s test to 48 s.
 */
import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  execFileSync: vi.fn(),
  execSync: vi.fn(),
  spawnSync: vi.fn(),
}));

vi.mock("node:child_process", async (importOriginal) => ({
  ...await importOriginal<typeof import("node:child_process")>(),
  ...mocks,
}));

import { stopDashboardAndWait } from "../../e2e-ui/helpers/fixture-project.js";

const realPlatform = process.platform;

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, "platform", { value: platform, configurable: true });
}

/** A dashboard stand-in: exits only when `exit()` is called. */
function fakeDashboard(onSignal?: (proc: FakeProc) => void): FakeProc {
  const proc = new EventEmitter() as FakeProc;
  Object.assign(proc, { pid: 4242, exitCode: null, signalCode: null });
  proc.exit = (code: number) => {
    Object.assign(proc, { exitCode: code });
    proc.emit("exit", code, null);
    proc.emit("close", code, null);
  };
  proc.kill = vi.fn(() => { onSignal?.(proc); return true; });
  return proc;
}

type FakeProc = ChildProcess & { exit(code: number): void };

/**
 * Fake clock for the tests that run into a time limit. The helper's deadline
 * reads Date.now() and the stand-ins exit through setImmediate, so both are faked.
 */
function useFakeClock(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setImmediate", "clearImmediate", "Date"] });
}

/** Attach the expectation before the clock moves, so the rejection is never unhandled. */
async function expectRejectionAfter(work: Promise<void>, pattern: RegExp, advanceMs: number): Promise<void> {
  const settled = expect(work).rejects.toThrow(pattern);
  await vi.advanceTimersByTimeAsync(advanceMs);
  await settled;
}

/** A taskkill that kills the dashboard (exit code 1, as on Windows) and closes. */
function answeringTaskkill(dashboard: FakeProc): void {
  mocks.spawn.mockImplementation(() => {
    const killer = new EventEmitter();
    setImmediate(() => {
      dashboard.exit(1);
      killer.emit("close", 0);
    });
    return killer;
  });
}

beforeEach(() => {
  // Stands for a query that never answers: the call itself would block forever.
  mocks.execFileSync.mockImplementation((command: string) => {
    throw new Error(`synchronous ${command} never answered`);
  });
  mocks.execSync.mockImplementation(() => { throw new Error("synchronous exec never answered"); });
  mocks.spawnSync.mockImplementation(() => { throw new Error("synchronous spawn never answered"); });
});

afterEach(() => {
  vi.useRealTimers();
  setPlatform(realPlatform);
  vi.resetAllMocks();
});

describe("stopDashboardAndWait on Windows", () => {
  beforeEach(() => setPlatform("win32"));

  it("kills the tree with taskkill and never waits on a process query", async () => {
    const dashboard = fakeDashboard();
    answeringTaskkill(dashboard);

    await stopDashboardAndWait(dashboard, 1_000);

    expect(dashboard.exitCode).toBe(1);
    expect(mocks.spawn).toHaveBeenCalledOnce();
    expect(mocks.spawn.mock.calls[0].slice(0, 2)).toEqual(["taskkill", ["/PID", "4242", "/T", "/F"]]);
    expect(mocks.execFileSync).not.toHaveBeenCalled();
    expect(mocks.execSync).not.toHaveBeenCalled();
    expect(mocks.spawnSync).not.toHaveBeenCalled();
  });

  it("rejects naming the tree kill when it does not finish within the bound", async () => {
    useFakeClock();
    const dashboard = fakeDashboard();
    mocks.spawn.mockImplementation(() => new EventEmitter());

    await expectRejectionAfter(stopDashboardAndWait(dashboard, 50), /tree kill did not finish within 50ms/, 51);
  });

  it("rejects with the tree kill's own report when taskkill could not run", async () => {
    const dashboard = fakeDashboard();
    mocks.spawn.mockImplementation(() => {
      const killer = new EventEmitter();
      setImmediate(() => {
        killer.emit("error", Object.assign(new Error("spawn taskkill ENOENT"), { code: "ENOENT" }));
        dashboard.exit(1);
      });
      return killer;
    });

    await expect(stopDashboardAndWait(dashboard, 1_000)).rejects.toThrow(/could not run `taskkill \/PID 4242 \/T \/F` \(ENOENT\)/);
  });
});

describe("stopDashboardAndWait on POSIX", () => {
  beforeEach(() => {
    setPlatform("linux");
    mocks.execFileSync.mockImplementation(() => "");
  });

  it("sends SIGTERM and returns once the dashboard exits", async () => {
    const dashboard = fakeDashboard((proc) => setImmediate(() => proc.exit(0)));

    await stopDashboardAndWait(dashboard, 1_000);

    expect(dashboard.kill).toHaveBeenCalledWith("SIGTERM");
    expect(dashboard.exitCode).toBe(0);
  });

  it("rejects naming a descendant that outlives the wait, after the dashboard itself exits", async () => {
    // The process table lists one child of the dashboard, which never exits.
    mocks.execFileSync.mockImplementation(() => "4243 4242\n4242 1\n");
    const realKill = process.kill.bind(process);
    vi.spyOn(process, "kill").mockImplementation((pid: number, signal?: string | number) =>
      pid === 4243 && signal === 0 ? true : realKill(pid, signal),
    );
    useFakeClock();
    const dashboard = fakeDashboard((proc) => setImmediate(() => proc.exit(0)));

    await expectRejectionAfter(stopDashboardAndWait(dashboard, 50), /did not exit within 50ms: 4243$/, 100);
    expect(dashboard.exitCode).toBe(0);
  });

  it("rejects naming the dashboard exit when the dashboard ignores SIGTERM", async () => {
    useFakeClock();
    const dashboard = fakeDashboard();

    await expectRejectionAfter(stopDashboardAndWait(dashboard, 50), /dashboard exit did not finish within 50ms/, 51);
  });
});
