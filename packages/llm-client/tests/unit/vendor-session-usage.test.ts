/**
 * A turn's token usage, from recorded streams run through a vendor session.
 *
 * Claude's messages carry final input and cache counts and a placeholder
 * output count; the `result` line completes them. The child is scripted
 * through the session's `spawn` seam, so nothing is launched.
 */
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { resumeVendorSession, startVendorSession } from "../../src/vendor-session.js";
import type { VendorSessionOptions } from "../../src/vendor-session.js";
import {
  messageLine,
  NEW_SESSION,
  RESUMED_SESSION,
  resultLine,
  SPLIT_SUBAGENT_SESSION,
  TWO_RESULTS,
} from "../helpers/claude-usage-streams.js";

interface ScriptedTurn {
  lines: Record<string, unknown>[];
  /** Print the lines, then run until killed. */
  hang?: boolean;
}

function options(vendor: "claude" | "codex", ...turns: ScriptedTurn[]): VendorSessionOptions {
  return { vendor, binary: vendor, cwd: "/tmp", env: {}, spawn: () => scriptedChild(turns.shift()!) };
}

function scriptedChild({ lines, hang }: ScriptedTurn): ChildProcess {
  const child = new EventEmitter() as EventEmitter & Record<string, unknown>;
  const stdout = new PassThrough();
  Object.assign(child, {
    // No pid, so an interrupt kills this object and never a real process.
    pid: undefined,
    exitCode: null,
    signalCode: null,
    stdout,
    stderr: new PassThrough(),
    stdin: { on: () => undefined, end: () => undefined },
    kill: (signal: NodeJS.Signals) => {
      child.signalCode = signal;
      setImmediate(() => child.emit("close", null, signal));
      return true;
    },
  });
  setImmediate(() => {
    for (const line of lines) stdout.write(JSON.stringify(line) + "\n");
    if (!hang) setImmediate(() => child.emit("close", 0, null));
  });
  return child as unknown as ChildProcess;
}

describe("a Claude turn's token usage", () => {
  it.each([
    ["a new session", NEW_SESSION],
    ["a process that prints two result lines", TWO_RESULTS],
    ["a session with a subagent", SPLIT_SUBAGENT_SESSION],
  ])("is what the CLI really used for %s", async (_name, stream) => {
    const turn = await startVendorSession(options("claude", stream)).sendTurn("go");
    expect(turn.tokenUsage).toEqual(stream.expected);
  });

  it("is what the resumed process used", async () => {
    const turn = await resumeVendorSession("stored", options("claude", RESUMED_SESSION)).sendTurn("go");
    expect(turn.tokenUsage).toEqual(RESUMED_SESSION.expected);
  });

  it("is the result line's in full when no message reported any", async () => {
    const turn = await startVendorSession(options("claude", { lines: [resultLine([6, 294, 9034, 93778])] })).sendTurn("go");
    expect(turn.tokenUsage).toEqual({ input: 6, output: 294, cacheCreationInput: 9034, cacheReadInput: 93778 });
    expect(turn.events.filter((e) => e.type === "token_usage")).toHaveLength(1);
  });

  describe.each([
    ["no usage", { type: "result" }],
    ["an empty usage object", { type: "result", usage: {} }],
  ])("with a result line that has %s", (_name, unreported) => {
    const first = messageLine("msg_1", [5, 16, 0, 0]);

    it("counts the next result line in full", async () => {
      const stream = { lines: [first, unreported, resultLine([7, 40, 0, 0])] };
      const turn = await startVendorSession(options("claude", stream)).sendTurn("go");
      expect(turn.tokenUsage).toEqual({ input: 12, output: 56 });
    });

    it("reduces the next result line only by the messages after it", async () => {
      const stream = { lines: [first, unreported, messageLine("msg_2", [7, 2, 0, 0]), resultLine([7, 40, 0, 0])] };
      const turn = await startVendorSession(options("claude", stream)).sendTurn("go");
      expect(turn.tokenUsage).toEqual({ input: 12, output: 56 });
    });

    it("emits no token_usage event for it", async () => {
      const turn = await startVendorSession(options("claude", { lines: [first, unreported] })).sendTurn("go");
      const reported = turn.events.filter((e) => e.type === "token_usage").map((e) => e.tokenUsage);
      expect(reported).toEqual([{ input: 5, output: 16 }]);
    });
  });

  it("is complete on the turn after one stopped before its result line", async () => {
    let started!: () => void;
    const running = new Promise<void>((resolve) => { started = resolve; });
    const session = startVendorSession({
      ...options("claude", { lines: [messageLine("stopped_1", [2, 16, 180, 34000])], hang: true }, RESUMED_SESSION),
      onEvent: (event) => { if (event.type === "token_usage") started(); },
    });
    const pending = session.sendTurn("stop me");
    await running;
    await session.interrupt();
    const stopped = await pending;
    expect(stopped.status).toBe("interrupted");
    expect(stopped.tokenUsage).toEqual({ input: 2, output: 16, cacheCreationInput: 180, cacheReadInput: 34000 });

    expect((await session.sendTurn("again")).tokenUsage).toEqual(RESUMED_SESSION.expected);
  });
});

describe("a Codex turn's token usage", () => {
  it("is every turn.completed line, whole", async () => {
    const completed = { type: "turn.completed", usage: { input_tokens: 20, cached_input_tokens: 5, output_tokens: 7 } };
    const session = startVendorSession(options("codex", { lines: [completed] }, { lines: [completed, completed] }));
    expect((await session.sendTurn("one")).tokenUsage).toEqual({ input: 15, output: 7, cacheReadInput: 5 });
    expect((await session.sendTurn("two")).tokenUsage).toEqual({ input: 30, output: 14, cacheReadInput: 10 });
  });
});
