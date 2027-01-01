import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  askAgain, CarefulStop, carefulStop, hearClosedTerminal, startStep, toItsEnd, type CarefulStopOptions,
} from "../../../src/process/careful-stop.js";
import { installRunInterrupt, RunInterruptedError, runStopsFor } from "../../../src/process/run-interrupt.js";

/** Nothing here starts a process: the signals, the exit and the clean-up are stand-ins. */

let target: EventEmitter;
let exit: ReturnType<typeof vi.fn>;
let cleanUp: ReturnType<typeof vi.fn>;
let stop: CarefulStop;
let isLeft: boolean;
let said: number;

/** Never settles, as work does that hangs. */
const never = <T>(): Promise<T> => new Promise<T>(() => {});

function install(opts: Partial<CarefulStopOptions> = {}): void {
  stop = new CarefulStop({
    cleanUp: async () => { await cleanUp(); isLeft = false; },
    isLeft: () => isLeft,
    sayLeft: () => { said++; },
    target: target as unknown as NodeJS.Process,
    exit,
    ...opts,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  [target, exit, cleanUp, isLeft, said] = [new EventEmitter(), vi.fn(), vi.fn(async () => {}), true, 0];
});

afterEach(() => {
  stop.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the signals of a run that keeps the person's unsaved files", () => {
  it("the first asks the run to stop and ends nothing", async () => {
    install();
    const onStop = vi.fn();
    const run = installRunInterrupt({ onStop });

    target.emit("SIGINT");
    await vi.advanceTimersByTimeAsync(60_000);

    expect([run.signal.aborted, run.stopping]).toEqual([true, true]);
    expect(onStop).toHaveBeenCalledExactlyOnceWith("SIGINT");
    expect([cleanUp.mock.calls.length, exit.mock.calls.length]).toEqual([0, 0]);
  });

  it("the second cleans up and then ends n-dx", async () => {
    install();
    installRunInterrupt();

    target.emit("SIGINT");
    target.emit("SIGINT");
    await vi.advanceTimersByTimeAsync(0);

    expect(cleanUp).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("the clean-up gets five seconds", async () => {
    cleanUp.mockImplementation(() => never());
    install();

    target.emit("SIGINT");
    target.emit("SIGINT");
    await vi.advanceTimersByTimeAsync(4_900);
    expect(exit).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(200);
    expect(exit).toHaveBeenCalledOnce();
  });

  it("the third ends n-dx while the clean-up still runs, which is said", async () => {
    cleanUp.mockImplementation(() => never());
    install();

    for (let i = 0; i < 3; i++) target.emit("SIGINT");

    expect(exit).toHaveBeenCalledOnce();
    target.emit("exit");
    expect(said).toBe(1);
  });

  it("nothing is said at the end once everything is cleaned up", async () => {
    install();

    target.emit("SIGTERM");
    target.emit("SIGTERM");
    await vi.advanceTimersByTimeAsync(0);
    target.emit("exit");

    expect(said).toBe(0);
  });

  it("a closed terminal's own signals, and the SIGTERM ndx then sends, are one stop", async () => {
    install();
    installRunInterrupt();

    for (const signal of ["SIGHUP", "SIGHUP", "SIGTERM", "SIGHUP"]) target.emit(signal);
    await vi.advanceTimersByTimeAsync(10_000);

    expect([cleanUp.mock.calls.length, exit.mock.calls.length]).toEqual([0, 0]);
  });

  it.each(["SIGHUP", "SIGTERM"])("after %s the clean-up follows by itself, as nobody can press a key again", async (signal) => {
    install();
    installRunInterrupt();

    target.emit(signal);
    await vi.advanceTimersByTimeAsync(31_000);

    expect(cleanUp).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledOnce();
  });

  it("so it does when the terminal closes after a Ctrl-C", async () => {
    install();
    installRunInterrupt();

    target.emit("SIGINT");
    await vi.advanceTimersByTimeAsync(20_000);
    target.emit("SIGHUP");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(cleanUp).not.toHaveBeenCalled();
    target.emit("SIGHUP");
    await vi.advanceTimersByTimeAsync(11_000);

    expect(cleanUp).toHaveBeenCalledOnce();
  });

  it("a question that fails because its terminal closed is a closed terminal", async () => {
    install();
    const run = installRunInterrupt();
    const question = new EventEmitter();
    hearClosedTerminal(question);

    question.emit("error", new Error("setRawMode EBADF"));
    await vi.advanceTimersByTimeAsync(30_000);

    expect(run.stopping).toBe(true);
    expect([cleanUp.mock.calls.length, exit.mock.calls.length]).toEqual([1, 1]);
  });

  it("a process that runs out of work with the clean-up undone does it first", async () => {
    install();

    target.emit("beforeExit");
    await vi.advanceTimersByTimeAsync(0);

    expect(cleanUp).toHaveBeenCalledOnce();
  });
});

describe("git after a signal", () => {
  it("a commit that runs hooks is stopped, and no other one starts", async () => {
    install();
    let signal: AbortSignal | undefined;
    const commit = stop.git("hooks", (call) => new Promise((_resolve, reject) => {
      signal = call.signal;
      call.signal!.addEventListener("abort", () => reject(new Error("killed")));
    }));
    const ended = expect(commit).rejects.toBeInstanceOf(RunInterruptedError);

    target.emit("SIGTERM");
    await ended;

    expect(signal!.aborted).toBe(true);
    const next = vi.fn(async () => {});
    await expect(stop.git("hooks", next)).rejects.toBeInstanceOf(RunInterruptedError);
    expect(next).not.toHaveBeenCalled();
  });

  it.each([
    ["is ended for good once git is gone", { isGitAlive: false, isLocked: false }, 1],
    ["goes on while git itself still runs", { isGitAlive: true, isLocked: false }, 0],
    ["goes on while a git writes the index", { isGitAlive: false, isLocked: true }, 0],
  ])("what a stopped commit's hook left running %s", async (_what, { isGitAlive, isLocked }, times) => {
    install({ isIndexLocked: () => isLocked });
    const kill = vi.spyOn(process, "kill").mockImplementation((pid) => {
      if (pid > 0 && !isGitAlive) throw Object.assign(new Error("gone"), { code: "ESRCH" });
      return true;
    });
    void stop.git("hooks", ({ onSpawn }) => { onSpawn({ pid: 4242, group: true }); return never(); });

    target.emit("SIGINT");
    target.emit("SIGINT");
    await vi.advanceTimersByTimeAsync(1_500);

    expect(kill.mock.calls.filter(([pid, signal]) => pid === -4242 && signal === "SIGKILL")).toHaveLength(times);
  });

  it("other git goes on after the first, and only in the clean-up after the second", async () => {
    cleanUp.mockImplementation(() => never());
    install();
    installRunInterrupt();
    target.emit("SIGINT");
    await expect(stop.git("repeatable", async () => "went on")).resolves.toBe("went on");

    target.emit("SIGINT");
    const held = vi.fn(async () => {});
    void stop.git("repeatable", held);
    await expect(toItsEnd(() => stop.git("repeatable", async () => "checked"))).resolves.toBe("checked");

    expect(held).not.toHaveBeenCalled();
  });
});

describe("a signal that git got as well, as from a terminal", () => {
  const killed = Object.assign(new Error("Command was killed with SIGINT: git"), { signal: "SIGINT" });
  const diesOfFirst = () => vi.fn<() => Promise<string>>().mockImplementationOnce(async () => {
    target.emit("SIGINT");
    throw killed;
  }).mockResolvedValue("done");

  it("has the command run again", async () => {
    install();
    installRunInterrupt();

    await expect(stop.git("repeatable", diesOfFirst())).resolves.toBe("done");
  });

  it("but not a commit, which may have been made", async () => {
    install();
    installRunInterrupt();

    await expect(stop.git("once", diesOfFirst())).rejects.toBe(killed);
  });

  it("nor a command that failed for another reason, or was killed by something else", async () => {
    install();

    await expect(stop.git("repeatable", async () => { target.emit("SIGINT"); throw new Error("no"); })).rejects.toThrow("no");
    await expect(stop.git("repeatable", vi.fn().mockRejectedValueOnce(killed))).rejects.toBe(killed);
  });

  it("has a question asked again whose answer does not say how git ended", async () => {
    install();
    const ask = vi.fn<() => Promise<string>>().mockImplementationOnce(async () => { target.emit("SIGINT"); return ""; })
      .mockResolvedValue("a merge");

    await expect(askAgain(ask)).resolves.toBe("a merge");
    await expect(askAgain(ask)).resolves.toBe("a merge");
    expect(ask).toHaveBeenCalledTimes(3);
  });
});

describe("a signal before the first run", () => {
  it("ends the invocation at once while it only looks around", async () => {
    install();
    const ended = expect(stop.until(never())).rejects.toBeInstanceOf(RunInterruptedError);

    target.emit("SIGINT");

    await ended;
  });

  it("lets a step that writes end, and then ends the start", async () => {
    install();
    let finish = (): void => {};
    const step = startStep(() => new Promise<void>((resolve) => { finish = resolve; }));
    let isOver = false;
    const ended = stop.until(step).catch((err: unknown) => { isOver = true; return err; });

    target.emit("SIGINT");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(isOver).toBe(false);

    finish();
    expect(await ended).toBeInstanceOf(RunInterruptedError);
  });

  it("a step that fails says its own reason", async () => {
    install();
    const step = startStep(async () => { target.emit("SIGINT"); throw new Error("not as it was"); });

    await expect(stop.until(step)).rejects.toThrow("not as it was");
  });
});

it("without the option nothing of this is there", async () => {
  install();
  stop.dispose();

  expect(carefulStop()).toBeUndefined();
  expect(runStopsFor("SIGHUP")).toBe(false);
  await expect(startStep(async () => 1)).resolves.toBe(1);
  await expect(toItsEnd(async () => 2)).resolves.toBe(2);
});
