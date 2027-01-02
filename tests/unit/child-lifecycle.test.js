import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as childLifecycle from "../../packages/core/child-lifecycle.js";
import {
  createChildProcessTracker,
  installTrackedChildProcessHandlers,
  isLifecycleDebugEnabled,
  terminateTree,
  terminateTreeByPid,
  treeKillSpawnOptions,
} from "../../packages/core/child-lifecycle.js";

/**
 * A debug-enabled environment, passed to the code under test instead of stubbed
 * onto the worker.
 *
 * `vi.stubEnv` mutates the vitest worker's real `process.env`, and sibling e2e files
 * in the same worker spawn CLIs with `{ ...process.env }` — so a child could inherit
 * NDX_DEBUG_LIFECYCLE and print the notice the gate exists to suppress. That window
 * is concurrent, so `vi.unstubAllEnvs()` in afterEach could not close it. A plain
 * object shared with nobody removes the channel.
 */
const DEBUG_ON = { NDX_DEBUG_LIFECYCLE: "1" };

class FakeChildProcess extends EventEmitter {
  constructor(onKill) {
    super();
    this.exitCode = null;
    this.signalCode = null;
    this.killSignals = [];
    this.onKill = onKill;
  }

  kill(signal) {
    this.killSignals.push(signal);
    this.onKill?.(signal, this);
    return true;
  }

  close(code = 0, signal = null) {
    this.exitCode = code;
    this.signalCode = signal;
    this.emit("exit", code, signal);
    this.emit("close", code, signal);
  }
}

class FakeProcess extends EventEmitter {
  constructor() {
    super();
    this.exitCalls = [];
  }

  exit(code) {
    this.exitCalls.push(code);
  }
}

/**
 * A fake taskkill child: an EventEmitter that records how it was invoked and
 * lets the test decide the exit code (0 = killed, 128 = "process not found").
 * `beforeClose` runs just before the exit is reported, in the same callback.
 */
function makeFakeSpawn({ exitCode = 0, emit = true, beforeClose } = {}) {
  const calls = [];
  const spawnImpl = (binary, args, options) => {
    const proc = new EventEmitter();
    calls.push({ binary, args, options });
    if (emit) {
      // Defer so the caller can attach listeners first.
      setTimeout(() => {
        beforeClose?.();
        proc.emit("close", exitCode);
      }, 0);
    }
    return proc;
  };
  spawnImpl.calls = calls;
  return spawnImpl;
}

describe("PLATFORM_SUPPORTS_PROCESS_GROUPS is no longer public", () => {
  it("is not exported — callers must not branch on platform themselves", () => {
    expect("PLATFORM_SUPPORTS_PROCESS_GROUPS" in childLifecycle).toBe(false);
  });
});

describe("treeKillSpawnOptions", () => {
  it("requests a new process group on POSIX so the group can be signalled", () => {
    expect(treeKillSpawnOptions("linux")).toEqual({ detached: true });
    expect(treeKillSpawnOptions("darwin")).toEqual({ detached: true });
  });

  it("requests nothing on Windows, where detached means 'new console'", () => {
    expect(treeKillSpawnOptions("win32")).toEqual({});
  });

  it("defaults to the running platform", () => {
    const expected = process.platform === "win32" ? {} : { detached: true };
    expect(treeKillSpawnOptions()).toEqual(expected);
  });
});

describe("terminateTree — POSIX process-group strategy", () => {
  /**
   * A fake `process.kill` for a group. Records delivered signals (excluding
   * signal-0 existence probes, which are plumbing rather than behaviour) and
   * models whether the group still holds members.
   */
  function makeGroupKiller({ drainOn = null, child = null } = {}) {
    const signals = [];
    let members = true;

    const fn = (pgid, signal) => {
      if (signal === 0) {
        if (!members) throw new Error("ESRCH");
        return;
      }
      signals.push([pgid, signal]);
      if (signal === drainOn) {
        members = false;
        if (child) setTimeout(() => child.close(0, signal), 0);
      }
      return true;
    };

    fn.signals = signals;
    return fn;
  }

  it("signals the process group, escalating to SIGKILL when the group survives", async () => {
    const child = new FakeChildProcess();
    child.pid = 4321;
    // Nothing drains the group, so escalation is required.
    const killGroup = makeGroupKiller();

    await terminateTree(child, { forceKillTimeoutMs: 20, platform: "linux", killGroup });

    expect(killGroup.signals).toEqual([
      [-4321, "SIGTERM"],
      [-4321, "SIGKILL"],
    ]);
  });

  it("stops after SIGTERM when the group exits during the grace period", async () => {
    const child = new FakeChildProcess();
    child.pid = 4321;
    const killGroup = makeGroupKiller({ drainOn: "SIGTERM", child });

    await terminateTree(child, { forceKillTimeoutMs: 500, platform: "linux", killGroup });

    expect(killGroup.signals).toEqual([[-4321, "SIGTERM"]]);
  });

  it("falls back to a direct child kill when the group signal fails", async () => {
    const child = new FakeChildProcess();
    child.pid = 4321;

    await terminateTree(child, {
      forceKillTimeoutMs: 5,
      platform: "linux",
      killGroup: () => {
        throw new Error("ESRCH");
      },
    });

    expect(child.killSignals).toEqual(["SIGTERM", "SIGKILL"]);
  });

  it("SIGKILLs the group when the leader exits but grandchildren ignore SIGTERM", async () => {
    // The leak this guards: a group-kill escalation gated on the DIRECT child's
    // liveness. The leader commonly handles SIGTERM and exits promptly while a
    // grandchild ignores it — so "child exited" says nothing about the group,
    // and returning early strands every surviving group member.
    const child = new FakeChildProcess();
    child.pid = 4321;
    const groupSignals = [];
    let groupMembersRemain = true;

    const killGroup = (pid, signal) => {
      groupSignals.push([pid, signal]);
      if (signal === 0) {
        // Existence probe: the group still holds the stubborn grandchild.
        if (!groupMembersRemain) throw new Error("ESRCH");
        return;
      }
      if (signal === "SIGTERM") {
        // Leader obeys and exits; grandchild does not.
        setTimeout(() => child.close(0, "SIGTERM"), 0);
      }
      if (signal === "SIGKILL") groupMembersRemain = false;
    };

    await terminateTree(child, { forceKillTimeoutMs: 40, platform: "linux", killGroup });

    const escalations = groupSignals.filter(([, s]) => s === "SIGKILL");
    expect(escalations).toEqual([[-4321, "SIGKILL"]]);
  });

  it("does not signal a group that has already drained", async () => {
    const child = new FakeChildProcess();
    child.pid = 4321;
    const groupSignals = [];
    let groupMembersRemain = true;

    const killGroup = (pid, signal) => {
      groupSignals.push([pid, signal]);
      if (signal === 0) {
        if (!groupMembersRemain) throw new Error("ESRCH");
        return;
      }
      if (signal === "SIGTERM") {
        // Whole group exits during the grace period, leader included.
        groupMembersRemain = false;
        setTimeout(() => child.close(0, "SIGTERM"), 0);
      }
    };

    await terminateTree(child, { forceKillTimeoutMs: 200, platform: "linux", killGroup });

    expect(groupSignals.some(([, s]) => s === "SIGKILL")).toBe(false);
  });
});

describe("terminateTree — Windows taskkill strategy", () => {
  it("invokes taskkill with /T for the child's PID and never signals a group", async () => {
    const child = new FakeChildProcess();
    child.pid = 9876;
    const spawnImpl = makeFakeSpawn({ exitCode: 0 });
    let groupCalls = 0;

    // The fake taskkill does not actually stop the child, so close it as the
    // real one would; otherwise the fallback path muddies the assertion.
    setTimeout(() => child.close(1, null), 2);

    await terminateTree(child, {
      forceKillTimeoutMs: 200,
      platform: "win32",
      spawnCliImpl: spawnImpl,
      killGroup: () => { groupCalls += 1; },
    });

    expect(spawnImpl.calls).toHaveLength(1);
    expect(spawnImpl.calls[0].binary).toBe("taskkill");
    expect(spawnImpl.calls[0].args).toEqual(["/PID", "9876", "/T", "/F"]);
    expect(groupCalls).toBe(0);
  });

  it("treats a non-zero taskkill exit (process already gone) as success", async () => {
    const child = new FakeChildProcess();
    child.pid = 9876;
    // 128 is taskkill's "process not found" — a normal shutdown race.
    const spawnImpl = makeFakeSpawn({ exitCode: 128 });
    setTimeout(() => child.close(1, null), 2);

    await expect(
      terminateTree(child, {
        forceKillTimeoutMs: 200,
        platform: "win32",
        spawnCliImpl: spawnImpl,
      }),
    ).resolves.toBeUndefined();
  });

  /** What the warning must say, whether or not the fallback then works. */
  const INCOMPLETE_KILL_WARNING =
    "[child-lifecycle] The process tree kill `taskkill /PID 9876 /T /F` failed (exit 1); " +
    "the fallback targets only the direct child, and the process tree may still be running.\n";

  async function captureStderr(run) {
    const writes = [];
    const originalWrite = process.stderr.write;
    process.stderr.write = (chunk) => { writes.push(String(chunk)); return true; };
    try {
      await run();
    } finally {
      process.stderr.write = originalWrite;
    }
    return writes.join("");
  }

  it.each([
    { fallback: "has no effect", onKill: undefined, signals: ["SIGTERM", "SIGKILL"] },
    { fallback: "is refused", onKill: () => { throw new Error("EPERM"); }, signals: ["SIGTERM"] },
    { fallback: "stops the child", onKill: (signal, child) => child.close(null, signal), signals: ["SIGTERM"] },
  ])("warns that the kill was incomplete when taskkill exits non-zero and the fallback $fallback", async ({ onKill, signals }) => {
    const child = new FakeChildProcess(onKill);
    child.pid = 9876;

    const stderr = await captureStderr(() => terminateTree(child, {
      forceKillTimeoutMs: 5,
      platform: "win32",
      spawnCliImpl: makeFakeSpawn({ exitCode: 1 }),
      env: {},
    }));

    expect(child.killSignals).toEqual(signals);
    expect(stderr).toBe(INCOMPLETE_KILL_WARNING);
  });

  it.each([
    { fallback: "is refused", stops: false },
    { fallback: "stops the process", stops: true },
  ])("gives the same warning for a bare pid when the fallback $fallback", async ({ stops }) => {
    let alive = true;
    const signals = [];
    const killImpl = (pid, signal) => {
      if (!alive) throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
      if (signal === 0) return;
      signals.push(signal);
      if (!stops) throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      alive = false;
    };

    const stderr = await captureStderr(() => terminateTreeByPid(9876, {
      forceKillTimeoutMs: 5,
      pollIntervalMs: 1,
      platform: "win32",
      spawnCliImpl: makeFakeSpawn({ exitCode: 1 }),
      killImpl,
      env: {},
    }));

    expect(signals[0]).toBe("SIGTERM");
    expect(alive).toBe(!stops);
    expect(stderr).toBe(INCOMPLETE_KILL_WARNING);
  });

  it("stays silent when taskkill exits non-zero after the child had already exited", async () => {
    const child = new FakeChildProcess();
    child.pid = 9876;

    const stderr = await captureStderr(() => terminateTree(child, {
      forceKillTimeoutMs: 200,
      platform: "win32",
      spawnCliImpl: makeFakeSpawn({ exitCode: 128, beforeClose: () => child.close(1, null) }),
      env: {},
    }));

    expect(child.killSignals).toEqual([]);
    expect(stderr).toBe("");
  });

  it("does not throw when taskkill itself cannot be spawned", async () => {
    const child = new FakeChildProcess();
    child.pid = 9876;
    const spawnImpl = () => {
      throw new Error("ENOENT: taskkill missing");
    };

    await expect(
      terminateTree(child, {
        forceKillTimeoutMs: 5,
        platform: "win32",
        spawnCliImpl: spawnImpl,
      }),
    ).resolves.toBeUndefined();

    // Falls back to the direct kill so the child is still dealt with.
    expect(child.killSignals).toEqual(["SIGTERM", "SIGKILL"]);
  });

  it("falls back to a direct child kill when taskkill leaves the child alive", async () => {
    const child = new FakeChildProcess();
    child.pid = 9876;
    const spawnImpl = makeFakeSpawn({ exitCode: 0 });

    await terminateTree(child, {
      forceKillTimeoutMs: 5,
      platform: "win32",
      spawnCliImpl: spawnImpl,
    });

    expect(spawnImpl.calls).toHaveLength(1);
    expect(child.killSignals).toEqual(["SIGTERM", "SIGKILL"]);
  });

  it("does not hang when taskkill never exits — the wait is bounded", async () => {
    const child = new FakeChildProcess();
    child.pid = 9876;
    const spawnImpl = makeFakeSpawn({ emit: false });

    await expect(
      terminateTree(child, {
        forceKillTimeoutMs: 5,
        platform: "win32",
        spawnCliImpl: spawnImpl,
      }),
    ).resolves.toBeUndefined();
  });

  it("skips taskkill entirely when the child has no PID", async () => {
    const child = new FakeChildProcess();
    child.pid = undefined;
    const spawnImpl = makeFakeSpawn({ exitCode: 0 });

    await terminateTree(child, {
      forceKillTimeoutMs: 5,
      platform: "win32",
      spawnCliImpl: spawnImpl,
    });

    expect(spawnImpl.calls).toHaveLength(0);
    expect(child.killSignals).toEqual(["SIGTERM", "SIGKILL"]);
  });
});

describe("terminateTree — strategy tracing", () => {
  function captureStderrAsync() {
    const writes = [];
    const originalWrite = process.stderr.write.bind(process.stderr);
    // Captured, NOT forwarded. Teeing to the real stderr meant every full-suite run
    // printed the [child-lifecycle] notices these tests deliberately provoke, which
    // reads as a stray diagnostic escaping the debug gate. The assertions below read
    // `writes`, so forwarding added nothing but noise.
    process.stderr.write = (chunk) => {
      writes.push(String(chunk));
      return true;
    };
    return {
      writes,
      restore: () => {
        process.stderr.write = originalWrite;
      },
    };
  }

  it("names the Windows strategy when NDX_DEBUG_LIFECYCLE is set", async () => {
    const child = new FakeChildProcess();
    child.pid = 9876;
    setTimeout(() => child.close(1, null), 2);

    const cap = captureStderrAsync();
    try {
      await terminateTree(child, {
        forceKillTimeoutMs: 200,
        platform: "win32",
        spawnCliImpl: makeFakeSpawn({ exitCode: 0 }),
        env: DEBUG_ON,
      });
    } finally {
      cap.restore();
    }

    expect(cap.writes.join("")).toContain("taskkill");
  });

  it("names the POSIX strategy when NDX_DEBUG_LIFECYCLE is set", async () => {
    const child = new FakeChildProcess();
    child.pid = 4321;

    const cap = captureStderrAsync();
    try {
      await terminateTree(child, {
        forceKillTimeoutMs: 5,
        platform: "linux",
        killGroup: () => {},
        env: DEBUG_ON,
      });
    } finally {
      cap.restore();
    }

    expect(cap.writes.join("")).toContain("process group");
  });

  it("stays silent without the debug flag", async () => {
    const child = new FakeChildProcess();
    child.pid = 4321;

    const cap = captureStderrAsync();
    try {
      await terminateTree(child, {
        forceKillTimeoutMs: 5,
        platform: "linux",
        killGroup: () => {},
        env: {},
      });
    } finally {
      cap.restore();
    }

    expect(cap.writes.join("")).toBe("");
  });
});

describe("isLifecycleDebugEnabled", () => {
  it("is off when neither variable is set", () => {
    expect(isLifecycleDebugEnabled({})).toBe(false);
  });

  it("accepts 1 / true / yes on either variable", () => {
    for (const value of ["1", "true", "yes"]) {
      expect(isLifecycleDebugEnabled({ NDX_DEBUG_LIFECYCLE: value })).toBe(true);
      expect(isLifecycleDebugEnabled({ NDX_DEBUG: value })).toBe(true);
    }
  });

  it("rejects other values", () => {
    for (const value of ["", "0", "false", "no", "on"]) {
      expect(isLifecycleDebugEnabled({ NDX_DEBUG: value })).toBe(false);
    }
  });

  it("lets the scoped variable override the global one", () => {
    expect(isLifecycleDebugEnabled({ NDX_DEBUG_LIFECYCLE: "0", NDX_DEBUG: "1" })).toBe(false);
  });
});

describe("createChildProcessTracker — treeKill construction", () => {
  /** Collect stderr writes produced while `fn` runs. */
  function captureStderr(fn) {
    const writes = [];
    const originalWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = (chunk, ...rest) => {
      writes.push(String(chunk));
      return originalWrite(chunk, ...rest);
    };

    try {
      fn();
    } finally {
      process.stderr.write = originalWrite;
    }

    return writes;
  }

  it("says nothing at construction time, even with debug enabled", () => {
    // The old construction-time notice claimed Windows was "falling back to
    // direct child kill". That is no longer true — Windows tree-kills via
    // taskkill — and a capability announcement fired on every `ndx` invocation
    // regardless of whether a child was ever spawned. Strategy reporting now
    // happens in terminateTree, at the point a strategy actually runs.
    const writes = captureStderr(() =>
      createChildProcessTracker({ treeKill: true, env: DEBUG_ON }));

    expect(writes.join("")).toBe("");
  });
});

describe("child process lifecycle tracker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for graceful child shutdown before cleanup resolves", async () => {
    const tracker = createChildProcessTracker({ forceKillTimeoutMs: 50 });
    const child = tracker.register(new FakeChildProcess((signal, proc) => {
      if (signal === "SIGTERM") {
        setTimeout(() => proc.close(0, signal), 10);
      }
    }));

    const cleanupPromise = tracker.cleanup();
    await vi.advanceTimersByTimeAsync(10);
    await cleanupPromise;

    expect(child.killSignals).toEqual(["SIGTERM"]);
    expect(tracker.size()).toBe(0);
  });

  it("force kills children that ignore graceful termination", async () => {
    const tracker = createChildProcessTracker({ forceKillTimeoutMs: 50 });
    const child = tracker.register(new FakeChildProcess((signal, proc) => {
      if (signal === "SIGKILL") {
        proc.close(null, signal);
      }
    }));

    const cleanupPromise = tracker.cleanup();
    await vi.advanceTimersByTimeAsync(50);
    await vi.advanceTimersByTimeAsync(0);
    await cleanupPromise;

    expect(child.killSignals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(tracker.size()).toBe(0);
  });

  // WHY THIS CASE EXISTS. Killing the in-flight child is what UNBLOCKS whatever
  // was awaiting it, so the caller's own loop promptly spawns the next one — and
  // it lands after cleanup() has already taken its snapshot. `ndx ci` leaked one
  // orphan per Ctrl-C exactly this way: the cleanup gate SIGKILLed `sourcevision
  // analyze`, runCapture resolved, runCI marched on to `sourcevision validate`,
  // and the parent exited leaving that child reparented to PID 1. A sweep found
  // 31 of them, the oldest 11 hours old.
  it("kills a child registered after cleanup has started rather than adopting it", async () => {
    const tracker = createChildProcessTracker({ forceKillTimeoutMs: 50 });
    let late;

    const inFlight = tracker.register(new FakeChildProcess((signal, proc) => {
      if (signal === "SIGKILL") proc.close(null, signal);
    }));
    // Stand in for the awaiting caller resuming the moment its child dies.
    inFlight.once("close", () => {
      late = tracker.register(new FakeChildProcess());
    });

    const cleanupPromise = tracker.cleanup();
    await vi.advanceTimersByTimeAsync(50);
    await vi.advanceTimersByTimeAsync(0);
    await cleanupPromise;

    expect(inFlight.killSignals).toEqual(["SIGTERM", "SIGKILL"]);
    // Straight to SIGKILL: the graceful phase is over and the parent is on its
    // way to process.exit(), so a SIGTERM grace period is just a window in which
    // the parent dies first and the child is orphaned.
    expect(late.killSignals).toEqual(["SIGKILL"]);
    expect(tracker.size()).toBe(0);
  });

  it("group-kills a late child on POSIX so its grandchildren go too", async () => {
    const killGroup = vi.fn();
    const tracker = createChildProcessTracker({
      forceKillTimeoutMs: 50,
      treeKill: true,
      platform: "linux",
      killGroup,
    });

    await tracker.cleanup();

    const late = new FakeChildProcess();
    late.pid = 4242;
    tracker.register(late);

    expect(killGroup).toHaveBeenCalledWith(-4242, "SIGKILL");
    expect(late.killSignals).toEqual([]);
  });

  it("falls back to a direct kill when the late child leads no group", async () => {
    const killGroup = vi.fn(() => {
      throw new Error("ESRCH");
    });
    const tracker = createChildProcessTracker({
      forceKillTimeoutMs: 50,
      treeKill: true,
      platform: "linux",
      killGroup,
    });

    await tracker.cleanup();

    const late = new FakeChildProcess();
    late.pid = 4242;
    tracker.register(late);

    expect(late.killSignals).toEqual(["SIGKILL"]);
  });

  it("uses bounded Windows tree cleanup for a late child", async () => {
    let late;
    const spawnCliImpl = vi.fn(() => {
      const taskkill = new EventEmitter();
      queueMicrotask(() => {
        late.close(null, "SIGKILL");
        taskkill.emit("close", 0);
      });
      return taskkill;
    });
    const tracker = createChildProcessTracker({
      forceKillTimeoutMs: 50,
      treeKill: true,
      platform: "win32",
      spawnCliImpl,
    });

    await tracker.cleanup();

    late = new FakeChildProcess();
    late.pid = 4242;
    tracker.register(late);
    await Promise.resolve();

    expect(spawnCliImpl).toHaveBeenCalledWith(
      "taskkill",
      ["/PID", "4242", "/T", "/F"],
      { stdio: "ignore", windowsHide: true },
    );
    expect(late.killSignals).toEqual([]);
  });

  it("does not finish cleanup while a late Windows tree kill is still running", async () => {
    let inFlight;
    let late;
    let taskkillCount = 0;
    const spawnCliImpl = vi.fn(() => {
      const taskkill = new EventEmitter();
      taskkillCount += 1;

      if (taskkillCount === 1) {
        queueMicrotask(() => {
          inFlight.close(null, "SIGKILL");
          taskkill.emit("close", 0);
        });
      } else {
        setTimeout(() => {
          late.close(null, "SIGKILL");
          taskkill.emit("close", 0);
        }, 10);
      }
      return taskkill;
    });
    const tracker = createChildProcessTracker({
      forceKillTimeoutMs: 50,
      treeKill: true,
      platform: "win32",
      spawnCliImpl,
    });
    inFlight = tracker.register(new FakeChildProcess());
    inFlight.pid = 4242;
    inFlight.once("close", () => {
      late = new FakeChildProcess();
      late.pid = 4243;
      tracker.register(late);
    });

    let cleanupFinished = false;
    const cleanupPromise = tracker.cleanup().then(() => {
      cleanupFinished = true;
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(spawnCliImpl).toHaveBeenCalledTimes(2);
    expect(cleanupFinished).toBe(false);

    await vi.advanceTimersByTimeAsync(10);
    await cleanupPromise;
    expect(cleanupFinished).toBe(true);
  });

  it("runs tracked cleanup before exiting on SIGTERM", async () => {
    const tracker = createChildProcessTracker({ forceKillTimeoutMs: 50 });
    const processRef = new FakeProcess();
    const child = tracker.register(new FakeChildProcess((signal, proc) => {
      if (signal === "SIGTERM") {
        proc.close(0, signal);
      }
    }));

    installTrackedChildProcessHandlers({ processRef, tracker });
    processRef.emit("SIGTERM");
    await vi.advanceTimersByTimeAsync(0);

    expect(child.killSignals).toEqual(["SIGTERM"]);
    expect(processRef.exitCalls).toEqual([143]);
  });
});

describe("watchParentProcess", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const { watchParentProcess, PARENT_CHANNEL_ENV, PARENT_PID_ENV } = childLifecycle;

  /** The watch with outputs of its own, so no case adds listeners to the worker's real streams. */
  const watch = (opts) => watchParentProcess({ outputs: [new EventEmitter(), new EventEmitter()], ...opts });

  it("runs onParentGone once its parent stops answering, and hides the variable from its own children", async () => {
    let alive = true;
    const onParentGone = vi.fn();
    const env = { [PARENT_PID_ENV]: "42" };
    watch({ env, onParentGone, ppid: () => 42, isAlive: () => alive, intervalMs: 100, channel: null });
    expect(env[PARENT_PID_ENV]).toBeUndefined();
    await vi.advanceTimersByTimeAsync(500);
    expect(onParentGone).not.toHaveBeenCalled();
    alive = false;
    await vi.advanceTimersByTimeAsync(500);
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it("takes its IPC channel closing as the parent gone, while a reused pid still answers (Windows)", async () => {
    const channel = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const onParentGone = vi.fn();
    watch({ env: { [PARENT_PID_ENV]: "42" }, onParentGone, ppid: () => 42, isAlive: () => true, intervalMs: 100, channel });
    expect(channel.unref).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(onParentGone).not.toHaveBeenCalled();
    channel.emit("disconnect");
    await vi.advanceTimersByTimeAsync(0);
    expect(onParentGone).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it("ignores a pid that is not its parent's when it has no IPC channel", async () => {
    const onParentGone = vi.fn();
    watch({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 42, isAlive: () => false, intervalMs: 100, channel: null, channelClosed: () => false });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onParentGone).not.toHaveBeenCalled();
  });

  it("takes a parent that died before the watch started as gone, given the channel it closed", async () => {
    // POSIX: already reparented, so the pid no longer names this process's parent.
    const onParentGone = vi.fn();
    watch({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 1, isAlive: () => false, intervalMs: 100, channel: null, channelClosed: () => true });
    await vi.advanceTimersByTimeAsync(0);
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it("keeps running on a dead pid that is not its parent's while its channel is open, until that closes", async () => {
    // Open: a launcher that is alive passed on a stale value. Closing: that
    // launcher is gone, or it died before the watch and the close was unread.
    const channel = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const onParentGone = vi.fn();
    watch({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 42, isAlive: () => false, intervalMs: 100, channel, channelClosed: () => false });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(onParentGone).not.toHaveBeenCalled();
    expect(channel.unref).toHaveBeenCalledTimes(1);
    channel.emit("disconnect");
    await vi.advanceTimersByTimeAsync(0);
    expect(onParentGone).toHaveBeenCalledTimes(1);
  });

  it("leaves a live pid that is not its parent's alone, even with a channel", async () => {
    const onParentGone = vi.fn();
    const channel = Object.assign(new EventEmitter(), { unref: vi.fn() });
    watch({ env: { [PARENT_PID_ENV]: "41" }, onParentGone, ppid: () => 42, isAlive: () => true, intervalMs: 100, channel });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onParentGone).not.toHaveBeenCalled();
  });

  describe("a channel its spawner marked as its own", () => {
    const openChannel = () => Object.assign(new EventEmitter(), { unref: vi.fn() });
    const marked = (mark = "41") => ({ [PARENT_PID_ENV]: "41", [PARENT_CHANNEL_ENV]: mark });
    // The pid answers and is not the parent's: an unreaped zombie, or a reused pid.
    const answering = { ppid: () => 42, isAlive: () => true, channel: null, channelClosed: () => false };

    it.each([
      { when: "is not its parent's", ppid: () => 42 },
      { when: "is its parent's (Windows, reused)", ppid: () => 41 },
    ])("takes the channel already closed as the parent gone, while the pid still answers and $when", async ({ ppid }) => {
      const onParentGone = vi.fn();
      watch({ ...answering, ppid, env: marked(), onParentGone, channelClosed: () => true });
      await vi.advanceTimersByTimeAsync(0);
      expect(onParentGone).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(onParentGone).toHaveBeenCalledTimes(1);
    });

    it("watches the open channel while the pid answers and is not its parent's", async () => {
      const channel = openChannel();
      const onParentGone = vi.fn();
      watch({ ...answering, env: marked(), onParentGone, channel });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(onParentGone).not.toHaveBeenCalled();
      expect(channel.unref).toHaveBeenCalledTimes(1);
      channel.emit("disconnect");
      await vi.advanceTimersByTimeAsync(0);
      expect(onParentGone).toHaveBeenCalledTimes(1);
    });

    it("keeps the poll as a backup when the pid is its parent's", async () => {
      let alive = true;
      const onParentGone = vi.fn();
      watch({ ...answering, ppid: () => 41, isAlive: () => alive, env: marked(), onParentGone, channel: openChannel() });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(onParentGone).not.toHaveBeenCalled();
      alive = false;
      await vi.advanceTimersByTimeAsync(1_000);
      expect(onParentGone).toHaveBeenCalledTimes(1);
    });

    it("ignores a mark that does not equal the pid", async () => {
      const channel = openChannel();
      const onParentGone = vi.fn();
      watch({ ...answering, env: marked("40"), onParentGone, channelClosed: () => true });
      watch({ ...answering, env: marked("40"), onParentGone, channel });
      channel.emit("disconnect");
      await vi.advanceTimersByTimeAsync(5_000);
      expect(onParentGone).not.toHaveBeenCalled();
    });

    it("ignores a mark without a channel", async () => {
      const onParentGone = vi.fn();
      watch({ ...answering, env: marked(), onParentGone });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(onParentGone).not.toHaveBeenCalled();
    });

    it.each([
      { when: "watching", env: marked() },
      { when: "the mark does not match", env: marked("40") },
      { when: "the pid is missing", env: { [PARENT_CHANNEL_ENV]: "41" } },
    ])("removes both variables when $when", ({ env }) => {
      watch({ ...answering, env, onParentGone: vi.fn(), channel: openChannel() });
      expect(env).toEqual({});
    });
  });

  describe("broken output pipes", () => {
    const brokenPipe = () => Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
    const diskFull = () => Object.assign(new Error("write ENOSPC"), { code: "ENOSPC" });
    const openChannel = () => Object.assign(new EventEmitter(), { unref: vi.fn() });
    const base = { onParentGone: () => {}, channel: null, channelClosed: () => false };

    it.each([
      { when: "its parent is alive", pid: "42", opts: { ppid: () => 42, isAlive: () => true } },
      { when: "its parent died before the watch started", pid: "41", opts: { ppid: () => 1, isAlive: () => false, channelClosed: () => true } },
      { when: "only the channel behind a stale pid is watched", pid: "41", opts: { ppid: () => 42, isAlive: () => false, channel: openChannel() } },
    ])("ignores EPIPE and rethrows any other error on stdout and stderr when $when", ({ pid, opts }) => {
      const outputs = [new EventEmitter(), new EventEmitter()];
      const stop = watch({ ...base, ...opts, env: { [PARENT_PID_ENV]: pid }, outputs });
      for (const stream of outputs) {
        // Every write to a dead reader fails, not only the first.
        stream.emit("error", brokenPipe());
        stream.emit("error", brokenPipe());
        expect(() => stream.emit("error", diskFull())).toThrow("write ENOSPC");
      }
      stop();
      expect(outputs.map((stream) => stream.listenerCount("error"))).toEqual([0, 0]);
    });

    it("keeps ignoring EPIPE once the parent is gone, while the shutdown logs", async () => {
      const outputs = [new EventEmitter(), new EventEmitter()];
      const onParentGone = vi.fn(() => { for (const stream of outputs) stream.emit("error", brokenPipe()); });
      const channel = openChannel();
      watch({ ...base, env: { [PARENT_PID_ENV]: "42" }, ppid: () => 42, isAlive: () => true, channel, onParentGone, outputs });
      channel.emit("disconnect");
      await vi.advanceTimersByTimeAsync(0);
      expect(onParentGone).toHaveReturnedTimes(1);
    });

    it.each([
      { when: "the variable is missing", env: {}, opts: {} },
      { when: "the variable is not a pid", env: { [PARENT_PID_ENV]: "abc" }, opts: {} },
      { when: "the pid is alive but not its parent's", env: { [PARENT_PID_ENV]: "41" }, opts: { isAlive: () => true, channel: openChannel() } },
      { when: "the pid is dead, not its parent's, and there is no channel", env: { [PARENT_PID_ENV]: "41" }, opts: {} },
    ])("adds no listener when $when", ({ env, opts }) => {
      const outputs = [new EventEmitter(), new EventEmitter()];
      watch({ ...base, ppid: () => 42, isAlive: () => false, ...opts, env, outputs });
      expect(outputs.map((stream) => stream.listenerCount("error"))).toEqual([0, 0]);
    });
  });
});
