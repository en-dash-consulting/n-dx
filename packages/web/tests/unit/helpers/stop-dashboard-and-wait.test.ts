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
  execFile: vi.fn(),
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

  describe("when taskkill exits non-zero", () => {
    // terminateProcessTree waits its default 5 s for the dashboard before the
    // fallback signal; fake setTimeout lets the test reach it without that wait.
    beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
    afterEach(() => vi.useRealTimers());

    it("rejects naming taskkill's exit when the dashboard exits only on the fallback signal", async () => {
      const dashboard = fakeDashboard((proc) => proc.exit(1));
      mocks.spawn.mockImplementation(() => {
        const killer = new EventEmitter();
        setImmediate(() => killer.emit("close", 1));
        return killer;
      });

      const stop = stopDashboardAndWait(dashboard);
      const settled = expect(stop).rejects.toThrow(/`taskkill \/PID 4242 \/T \/F` failed \(exit 1\)/);
      await vi.advanceTimersByTimeAsync(5_000);
      await settled;
      expect(dashboard.kill).toHaveBeenCalledWith("SIGTERM");
    });

    it("resolves when the dashboard had already exited (taskkill's not-found race)", async () => {
      const dashboard = fakeDashboard();
      mocks.spawn.mockImplementation(() => {
        const killer = new EventEmitter();
        setImmediate(() => {
          dashboard.exit(1);
          killer.emit("close", 128);
        });
        return killer;
      });

      await stopDashboardAndWait(dashboard, 1_000);

      expect(dashboard.kill).not.toHaveBeenCalled();
    });
  });
});

type ExecFileCallback = (err: NodeJS.ErrnoException | null, stdout: string, stderr: string) => void;

/** A `ps` that answers `table` after `delayMs`, unless aborted first. */
function answeringPs(table: string, delayMs = 0): void {
  mocks.execFile.mockImplementation(
    (_command: string, _args: string[], options: { signal?: AbortSignal }, callback: ExecFileCallback) => {
      const timer = setTimeout(() => callback(null, table, ""), delayMs);
      options.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        callback(Object.assign(new Error("The operation was aborted"), { code: "ABORT_ERR" }), "", "");
      });
      return new EventEmitter();
    },
  );
}

/** A `ps` that fails with `error` on the next turn. */
function failingPs(error: Error): void {
  mocks.execFile.mockImplementation(
    (_command: string, _args: string[], _options: unknown, callback: ExecFileCallback) => {
      setImmediate(() => callback(error, "", ""));
      return new EventEmitter();
    },
  );
}

describe("stopDashboardAndWait on POSIX", () => {
  beforeEach(() => {
    setPlatform("linux");
    answeringPs("");
  });

  it("sends SIGTERM and returns once the dashboard exits, without a synchronous process call", async () => {
    const dashboard = fakeDashboard((proc) => setImmediate(() => proc.exit(0)));

    await stopDashboardAndWait(dashboard, 1_000);

    expect(dashboard.kill).toHaveBeenCalledWith("SIGTERM");
    expect(dashboard.exitCode).toBe(0);
    expect(mocks.execFile.mock.calls[0].slice(0, 2)).toEqual(["ps", ["-A", "-o", "pid=,ppid="]]);
    expect(mocks.execFileSync).not.toHaveBeenCalled();
    expect(mocks.execSync).not.toHaveBeenCalled();
    expect(mocks.spawnSync).not.toHaveBeenCalled();
  });

  it("counts the process query against the bound, and still signals the dashboard when it runs late", async () => {
    answeringPs("", 90);
    const dashboard = fakeDashboard((proc) => setImmediate(() => proc.exit(0)));

    await expect(stopDashboardAndWait(dashboard, 20)).rejects.toThrow(/process query did not finish within/);
    expect(dashboard.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("signals the dashboard and rejects naming the query when the query fails", async () => {
    // execFile's error for a non-zero exit carries the exit status as a numeric code.
    failingPs(Object.assign(new Error("Command failed: ps -A -o pid=,ppid="), { code: 1 }));
    const dashboard = fakeDashboard((proc) => setImmediate(() => proc.exit(0)));

    await expect(stopDashboardAndWait(dashboard, 1_000)).rejects.toThrow(/process query `ps -A -o pid=,ppid=` failed/);
    expect(dashboard.kill).toHaveBeenCalledWith("SIGTERM");
    expect(dashboard.exitCode).toBe(0);
  });

  it("waits for the dashboard's exit, then rejects naming the refusal, when a sandbox refuses ps", async () => {
    failingPs(Object.assign(new Error("spawn ps EPERM"), { code: "EPERM" }));
    const events: string[] = [];
    const dashboard = fakeDashboard((proc) => {
      events.push("SIGTERM");
      setTimeout(() => { events.push("exit"); proc.exit(0); }, 30);
    });

    const stop = stopDashboardAndWait(dashboard, 1_000).then(
      () => { throw new Error("stop resolved as a success"); },
      (err: Error) => { events.push("rejected"); return err; },
    );

    const err = await stop;
    expect(err.message).toMatch(/process query `ps -A -o pid=,ppid=` failed \(EPERM\): spawn ps EPERM/);
    expect(events).toEqual(["SIGTERM", "exit", "rejected"]);
  });

  it("names the refusal the same way when execFile throws EPERM synchronously, as Node does for a refused exec", async () => {
    mocks.execFile.mockImplementation(() => {
      throw Object.assign(new Error("spawn EPERM"), { code: "EPERM" });
    });
    const events: string[] = [];
    const dashboard = fakeDashboard((proc) => {
      events.push("SIGTERM");
      setTimeout(() => { events.push("exit"); proc.exit(0); }, 30);
    });

    const err: Error = await stopDashboardAndWait(dashboard, 1_000).then(
      () => { throw new Error("stop resolved as a success"); },
      (e: Error) => { events.push("rejected"); return e; },
    );

    expect(err.message).toMatch(/process query `ps -A -o pid=,ppid=` failed \(EPERM\): spawn EPERM/);
    expect(events).toEqual(["SIGTERM", "exit", "rejected"]);
  });

  it("waits for the dashboard's exit with the budget left after the query, not a fresh bound", async () => {
    useFakeClock();
    answeringPs("", 60);
    const dashboard = fakeDashboard();
    const settled = vi.fn();
    const stop = stopDashboardAndWait(dashboard, 100);
    stop.then(settled, settled);

    await vi.advanceTimersByTimeAsync(99);
    expect(dashboard.kill).toHaveBeenCalledWith("SIGTERM");
    expect(settled).not.toHaveBeenCalled();

    // The query took 60 of the 100 ms, so the exit wait gets exactly the other 40.
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledOnce();
    await expect(stop).rejects.toThrow(/dashboard exit did not finish within 100ms \(this step had the last 40ms\)/);
  });

  it("succeeds when the dashboard exits inside the budget left after the query", async () => {
    useFakeClock();
    answeringPs("", 60);
    // Signalled at 60 ms, once the query answers, so it exits at 90 of the 100 ms.
    const dashboard = fakeDashboard((proc) => setTimeout(() => proc.exit(0), 30));
    const settled = vi.fn();
    const stop = stopDashboardAndWait(dashboard, 100);
    stop.then(settled, settled);

    await vi.advanceTimersByTimeAsync(89);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledOnce();
    await stop;
    expect(dashboard.exitCode).toBe(0);
  });

  it("rejects naming a descendant that outlives the wait, after the dashboard itself exits", async () => {
    // The process table lists one child of the dashboard, which never exits.
    answeringPs("4243 4242\n4242 1\n");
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
