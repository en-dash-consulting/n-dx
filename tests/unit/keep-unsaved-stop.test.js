import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepsUnsaved, waitForKeepUnsaved } from "../../packages/core/keep-unsaved-stop.js";

/** hench and this process are stand-ins; `tests/e2e/work-interrupt.test.js` has real ones. */

let processRef;
let child;
let kill;
let said;
let wait;

function start(options = {}) {
  processRef = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
  child = Object.assign(new EventEmitter(), { kill: vi.fn() });
  kill = vi.fn(() => child.emit("close", null, "SIGKILL"));
  said = [];
  wait = waitForKeepUnsaved(child, { kill, processRef, platform: "linux", write: (text) => said.push(text), ...options });
}

const passedOn = () => child.kill.mock.calls.map(([name]) => name);
const NOT_CLEANED_UP = /what the build staged may still be staged[^]*ndx hench unsaved list/;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("ndx while hench runs with --keep-unsaved", () => {
  it("passes the first Ctrl-C on and waits as long as hench takes", async () => {
    start();
    processRef.emit("SIGINT");
    await vi.advanceTimersByTimeAsync(600_000);

    expect(passedOn()).toEqual(["SIGINT"]);
    expect(kill).not.toHaveBeenCalled();
    expect(said.join("")).toContain("Nothing was reverted.");

    child.emit("close", 1, null);
    await wait.ended;
    expect(wait.exitCode()).toBe(130);
    expect(said.join("")).not.toMatch(NOT_CLEANED_UP);
  });

  it("passes the second on, and kills hench only well after hench's own five seconds", async () => {
    start();
    processRef.emit("SIGINT");
    processRef.emit("SIGINT");
    await vi.advanceTimersByTimeAsync(7_000);
    expect(passedOn()).toEqual(["SIGINT", "SIGINT"]);
    expect(kill).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2_000);
    expect(kill).toHaveBeenCalledOnce();
    expect(said.join("")).toMatch(NOT_CLEANED_UP);
  });

  it("ends within a second of the third", async () => {
    start();
    for (let i = 0; i < 3; i++) processRef.emit("SIGINT");
    await vi.advanceTimersByTimeAsync(1_100);

    expect(passedOn()).toHaveLength(3);
    expect(kill).toHaveBeenCalledOnce();
  });

  it("takes the signals of a closed terminal as one, and a SIGTERM after them", async () => {
    start();
    for (const name of ["SIGHUP", "SIGHUP", "SIGTERM"]) processRef.emit(name);
    await vi.advanceTimersByTimeAsync(40_000);

    expect(passedOn()).toEqual(["SIGHUP"]);
    expect(kill).not.toHaveBeenCalled();
    expect(wait.exitCode()).toBe(129);

    await vi.advanceTimersByTimeAsync(6_000);
    expect(kill).toHaveBeenCalledOnce();
  });

  it("passes it on that the terminal closed after a Ctrl-C, once, and has a limit from then on", async () => {
    start();
    for (const name of ["SIGINT", "SIGHUP", "SIGHUP"]) processRef.emit(name);
    await vi.advanceTimersByTimeAsync(40_000);

    expect(passedOn()).toEqual(["SIGINT", "SIGHUP"]);
    expect(kill).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(6_000);
    expect(kill).toHaveBeenCalledOnce();
    expect(wait.exitCode()).toBe(130);
  });

  it("goes on when it writes to a terminal that is closed", () => {
    start();
    processRef.emit("SIGHUP");

    expect(() => processRef.stderr.emit("error", Object.assign(new Error("write EIO"), { code: "EIO" }))).not.toThrow();
  });

  it("says so when something else killed hench", async () => {
    start();
    child.emit("close", null, "SIGKILL");
    await wait.ended;

    expect(said.join("")).toMatch(NOT_CLEANED_UP);
    expect(wait.exitCode()).toBeUndefined();
  });

  it("gives the signals back when hench has ended", async () => {
    start();
    child.emit("close", 0, null);
    await wait.ended;

    expect(["SIGINT", "SIGTERM", "SIGHUP"].map((name) => processRef.listenerCount(name))).toEqual([0, 0, 0]);
    expect(said).toEqual([]);
  });

  it("asks once and waits when this process ends for a reason of its own", async () => {
    start();
    const stopped = wait.stop();
    void wait.stop();
    expect(passedOn()).toEqual(["SIGTERM"]);

    child.emit("close", null, "SIGTERM");
    await stopped;
    expect(said.join("")).not.toMatch(NOT_CLEANED_UP);
  });

  it("sends nothing for Ctrl-C on Windows, where the console gives it to hench too", async () => {
    start({ platform: "win32" });
    processRef.emit("SIGINT");
    processRef.emit("SIGINT");

    expect(child.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(kill).toHaveBeenCalledOnce();
  });
});

describe("the runs this is for", () => {
  it.each([
    [["run", "--keep-unsaved", "."], true],
    [["run", "--auto", "--keep-unsaved=true", "."], true],
    [["run", "--keep-unsaved=false", "."], false],
    [["run", "--keep-unsaved", "--dry-run", "."], false],
    [["run", "--auto", "."], false],
    [["unsaved", "list", "--keep-unsaved"], false],
  ])("hench %j: %s", (args, expected) => {
    expect(keepsUnsaved(args)).toBe(expected);
  });
});
