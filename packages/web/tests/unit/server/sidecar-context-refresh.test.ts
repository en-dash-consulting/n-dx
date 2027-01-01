/**
 * Sidecar context ceiling: a turn that ends above the ceiling checkpoints,
 * and the next turn starts a cold vendor session from the rebuilt packet, the
 * ledger and the last two exchanges, never the old transcript.
 *
 * The vendor CLI is a scripted child through the session's `spawn` seam. It
 * reads the prompt from stdin like Claude's `-p` mode and records it.
 */

import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordRepoTrust } from "@n-dx/llm-client";
import type { VendorSessionOptions } from "@n-dx/llm-client";
import {
  CHECKPOINT_PROMPT,
  composeColdPrompt,
  DEFAULT_CONTEXT_CEILINGS,
  resolveContextCeiling,
} from "../../../src/server/sidecar/context-refresh.js";
import {
  appendLedgerEntry,
  LEDGER_RENDER_MAX_CHARS,
  readLedger,
  renderLedger,
  type LedgerEntry,
} from "../../../src/server/sidecar/ledger.js";
import { loadPrdModel } from "../../../src/server/rex-gateway.js";
import type { diagnoseTaskRun, previewTaskRun, resolveTaskRun } from "../../../src/server/routes-hench-prep.js";
import type { readQueuePlan } from "../../../src/server/routes-hench.js";
import { prepareReads } from "../../../src/server/routes-sidecar.js";
import type { ServerContext } from "../../../src/server/types.js";
import { buildLensPacket } from "../../../src/server/sidecar/lens-packets.js";
import { EXPLAIN_CAP } from "../../../src/server/sidecar/packet-builders.js";
import type { PacketSources } from "../../../src/server/sidecar/packet-sources.js";
import {
  SidecarSessionRegistry,
  type SidecarFrame,
} from "../../../src/server/sidecar/session-registry.js";
import { latestContextTokens } from "../../../src/viewer/hooks/use-sidecar.js";
import { removeTempDirSync } from "../../../../../tests/temp-dir.mjs";

interface Spawn {
  args: string[];
  stdin: string;
}

/** A run of calls closed by one result line: the input each reports, null for a call without usage. */
interface Interval {
  calls: (number | null)[];
  result: number;
}

let root: string;
let dir: string;
let spawns: Spawn[];
/** Context tokens the next vendor call reports. */
let contextSize: number;
/** What the next operator turn prints instead of one call of `contextSize`. */
let intervals: Interval[] | undefined;
let sessionId: string;
/** The checkpoint turn calls a tool on an MCP server other than the broker. */
let checkpointStray: boolean;
/** The checkpoint turn's CLI exits only once this settles. */
let checkpointHeld: Promise<void> | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sidecar-context-"));
  dir = join(root, ".hench", "sidecar");
  spawns = [];
  contextSize = 10;
  intervals = undefined;
  checkpointStray = false;
  checkpointHeld = undefined;
});

afterEach(() => {
  removeTempDirSync(root);
});

/**
 * A Claude stand-in. Its reply to a prompt is `reply to <first line>`; the
 * checkpoint prompt gets a reply of its own and writes two ledger entries.
 */
const fakeSpawn: NonNullable<VendorSessionOptions["spawn"]> = (_binary, args) => {
  const spawn: Spawn = { args, stdin: "" };
  spawns.push(spawn);
  const r = args.indexOf("--resume");
  const id = r >= 0 ? args[r + 1]! : `vendor-${spawns.length}`;
  const child = new EventEmitter() as EventEmitter & Record<string, unknown>;
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  Object.assign(child, { stdin, stdout, stderr: new PassThrough(), pid: undefined });
  stdin.on("data", (chunk: Buffer) => { spawn.stdin += chunk.toString(); });
  stdin.on("end", () => {
    const checkpoint = spawn.stdin === CHECKPOINT_PROMPT;
    if (checkpoint) {
      const at = new Date().toISOString();
      appendLedgerEntry(dir, sessionId, { at, type: "decision", text: "keep the cursor in the index" });
      appendLedgerEntry(dir, sessionId, { at, type: "unfinished", text: "the drawer divider is M2" });
    }
    const reply = checkpoint ? "ckpt-reply-marker" : `reply to ${spawn.stdin.split("\n")[0]}`;
    stdout.write(JSON.stringify({ type: "system", subtype: "init", session_id: id }) + "\n");
    if (spawn.stdin.includes("FAILTURN")) {
      // A vendor error after the session started: the session id is reported, the turn fails.
      stdout.write(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, session_id: id, result: "boom" }) + "\n");
      stdout.end();
      setImmediate(() => child.emit("close", 1));
      return;
    }
    if (checkpoint && checkpointStray) {
      stdout.write(JSON.stringify({
        type: "assistant",
        session_id: id,
        message: { id: "m-stray", content: [{ type: "tool_use", id: "t-stray", name: "mcp__other__lookup", input: {} }] },
      }) + "\n");
    }
    // Like the CLI: a message's output count is a placeholder, and the result
    // line totals the turn's calls with the real one.
    const script = (!checkpoint && intervals) || [{ calls: [contextSize], result: contextSize }];
    script.forEach(({ calls, result }, interval) => {
      calls.forEach((input, call) => {
        const last = interval === script.length - 1 && call === calls.length - 1;
        stdout.write(JSON.stringify({
          type: "assistant",
          session_id: id,
          message: {
            id: `m-${spawns.length}-${interval}-${call}`,
            content: last ? [{ type: "text", text: reply }] : [],
            ...(input !== null && { usage: { input_tokens: input, output_tokens: 1 } }),
          },
        }) + "\n");
      });
      stdout.write(JSON.stringify({ type: "result", session_id: id, result: reply, usage: { input_tokens: result, output_tokens: 400 } }) + "\n");
    });
    stdout.end();
    const held = checkpoint ? checkpointHeld : undefined;
    void (held ?? Promise.resolve()).then(() => setImmediate(() => child.emit("close", 0)));
  });
  return child as unknown as ChildProcess;
};

function registry(ceiling = 1000, packet?: string): SidecarSessionRegistry {
  return new SidecarSessionRegistry({
    dir,
    connect: () => ({ spawn: fakeSpawn }),
    context: {
      ceiling: () => ceiling,
      ledger: (record) => readLedger(dir, record.id),
      packet: async () => packet,
    },
  });
}

function open(reg: SidecarSessionRegistry): string {
  recordRepoTrust(root);
  const session = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
  sessionId = session.id;
  return session.id;
}

async function turn(reg: SidecarSessionRegistry, id: string, prompt: string, context: number): Promise<void> {
  contextSize = context;
  await reg.sendTurn(id, prompt);
}

/** The usage of the operator's turns' `token_usage` events, as stored. */
function storedUsage(reg: SidecarSessionRegistry, id: string) {
  return reg.readFrames(id).flatMap((f) =>
    f.type === "event" && !f.checkpoint && f.event.type === "token_usage" && f.event.tokenUsage ? [f.event.tokenUsage] : []);
}

describe("checkpoint at the ceiling", () => {
  it("does not checkpoint a turn that ends at or below the ceiling", async () => {
    const reg = registry(1000);
    const id = open(reg);
    await turn(reg, id, "small", 1000);
    expect(spawns).toHaveLength(1);
    expect(reg.get(id)?.refresh).toBeUndefined();
  });

  it("measures the last call, not the result line that adds only output", async () => {
    const reg = registry(1000);
    const id = open(reg);
    intervals = [{ calls: [600, 900], result: 1500 }];
    await reg.sendTurn(id, "both calls are below the ceiling");
    expect(reg.get(id)?.refresh).toBeUndefined();

    intervals = [{ calls: [600, 1200], result: 1800 }];
    await reg.sendTurn(id, "the last call is above it");
    expect(storedUsage(reg, id).at(-1)).toEqual({ input: 0, output: 398 });
    expect(reg.get(id)?.refresh).toEqual({ contextTokens: 1200, ceiling: 1000 });
  });

  it.each<[string, Interval[], { context: number; billed: number }]>([
    ["the last call, when the result line completes an earlier call without usage",
      [{ calls: [null, 1200], result: 1800 }], { context: 1200, billed: 1800 }],
    ["the result line, when it is the only one with usage",
      [{ calls: [null], result: 5000 }], { context: 5000, billed: 5000 }],
    ["what the result line adds, when the last call has no usage",
      [{ calls: [900, null], result: 2100 }], { context: 1200, billed: 2100 }],
    ["the second result line, when no call since the first has usage",
      [{ calls: [900], result: 900 }, { calls: [null], result: 1200 }], { context: 1200, billed: 2100 }],
  ])("measures %s", async (_name, script, { context, billed }) => {
    const reg = registry(1000);
    const id = open(reg);
    intervals = script;
    await reg.sendTurn(id, "go");

    expect(storedUsage(reg, id).reduce((sum, usage) => sum + usage.input, 0)).toBe(billed);
    // The drawer reads the context from the stored frames, the registry from the live events.
    expect.soft(latestContextTokens(reg.readFrames(id))).toBe(context);
    expect(reg.get(id)?.refresh).toEqual({ contextTokens: context, ceiling: 1000 });
    expect(spawns.map((s) => s.stdin)).toEqual(["go", CHECKPOINT_PROMPT]);
    expect(reg.get(id)?.tokens.input).toBe(billed + contextSize); // plus the checkpoint's own call
  });

  it("runs a ledger turn in the same vendor session and marks the session for a cold start", async () => {
    const reg = registry(1000);
    const id = open(reg);
    await turn(reg, id, "big", 5000);

    expect(spawns).toHaveLength(2);
    expect(spawns[1]!.stdin).toBe(CHECKPOINT_PROMPT);
    expect(spawns[1]!.args).toContain("--resume");
    expect(reg.get(id)?.refresh).toEqual({ contextTokens: 5000, ceiling: 1000 });
    expect(readLedger(dir, id).map((e) => e.type)).toEqual(["decision", "unfinished"]);
    // The ledger turn's events are in the transcript, flagged, so a client can tell them apart.
    const flagged = reg.readFrames(id).filter((f) => f.type === "event" && f.checkpoint);
    expect(flagged.length).toBeGreaterThan(0);
  });

  it("starts the next turn cold from the packet, the ledger and the last two exchanges only", async () => {
    const reg = registry(1000, "## PACKET-MARKER");
    const id = open(reg);
    await turn(reg, id, "oldest-marker", 10);
    await turn(reg, id, "middle question", 10);
    await turn(reg, id, "recent question", 5000); // checkpoints
    const before = spawns.length;
    await turn(reg, id, "after the refresh", 10);

    expect(spawns).toHaveLength(before + 1);
    const cold = spawns[before]!;
    expect(cold.args).not.toContain("--resume");
    expect(cold.stdin).toContain("## PACKET-MARKER");
    expect(cold.stdin).toContain("- [decision] keep the cursor in the index");
    expect(cold.stdin).toContain("- [unfinished] the drawer divider is M2");
    expect(cold.stdin).toContain("middle question");
    expect(cold.stdin).toContain("reply to middle question");
    expect(cold.stdin).toContain("recent question");
    expect(cold.stdin).toContain("reply to recent question");
    expect(cold.stdin).toContain("after the refresh");
    // The old transcript is never re-sent: not the exchange before the last two,
    // and not the ledger turn's own prompt or reply.
    expect(cold.stdin).not.toContain("oldest-marker");
    expect(cold.stdin).not.toContain("reply to oldest-marker");
    expect(cold.stdin).not.toContain("ckpt-reply-marker");
    expect(cold.stdin).not.toContain("Your context is full");
    expect(reg.get(id)?.refresh).toBeUndefined();
  });

  it("starts the cold turn with the notes of a checkpoint that followed a crash mid-append", async () => {
    const reg = registry(1000);
    const id = open(reg);
    // A server killed mid ledger_append left a fragment with no newline.
    mkdirSync(dir, { recursive: true });
    const ledgerFile = join(dir, `${id}.ledger.jsonl`);
    const fragment = '{"at":"2026-10-28T00:00:00.000Z","type":"deci';
    writeFileSync(ledgerFile, fragment);
    await turn(reg, id, "big", 5000); // the checkpoint appends two entries
    await turn(reg, id, "after the crash", 10);

    expect(readLedger(dir, id).map((e) => e.type)).toEqual(["decision", "unfinished"]);
    expect(readFileSync(`${ledgerFile}.corrupt`, "utf-8")).toBe(`${fragment}\n`);
    const cold = spawns.at(-1)!;
    expect(cold.args).not.toContain("--resume");
    expect(cold.stdin).toContain("- [decision] keep the cursor in the index");
    expect(cold.stdin).toContain("- [unfinished] the drawer divider is M2");
  });

  it("records the refresh as a transcript frame with the notes carried", async () => {
    const reg = registry(1000);
    const id = open(reg);
    await turn(reg, id, "big", 5000);
    const frames: SidecarFrame[] = [];
    contextSize = 10;
    await reg.sendTurn(id, "next", (f) => frames.push(f));

    const refreshed = frames.filter((f) => f.type === "context-refreshed");
    expect(refreshed).toEqual([expect.objectContaining({ type: "context-refreshed", notes: 2, contextTokens: 5000 })]);
    // The user frame stays first, so a client fetching from the prompt on sees the divider.
    expect(frames[0]!.type).toBe("user");
    expect(frames[1]!.type).toBe("context-refreshed");
  });

  it("resumes the new vendor session on the turn after the cold one", async () => {
    const reg = registry(1000);
    const id = open(reg);
    await turn(reg, id, "big", 5000);
    await turn(reg, id, "cold", 10);
    await turn(reg, id, "warm", 10);
    expect(spawns.at(-1)!.args).toContain("--resume");
    expect(spawns.at(-1)!.stdin).toBe("warm");
  });

  it("keeps the cold start across a server restart", async () => {
    const first = registry(1000);
    const id = open(first);
    await turn(first, id, "big", 5000);
    const second = registry(1000);
    await turn(second, id, "after restart", 10);
    expect(spawns.at(-1)!.args).not.toContain("--resume");
    expect(spawns.at(-1)!.stdin).toContain("after restart");
  });

  it("honours an interrupt that arrives while the cold turn builds its packet", async () => {
    let release: ((text: string) => void) | undefined;
    let held = false;
    const reg = new SidecarSessionRegistry({
      dir,
      connect: () => ({ spawn: fakeSpawn }),
      context: {
        ceiling: () => 1000,
        ledger: (record) => readLedger(dir, record.id),
        // The first cold build waits for the test; every other build answers at once.
        packet: (record) => (record.refresh && !held && (held = true)
          ? new Promise<string>((resolve) => { release = resolve; })
          : Promise.resolve("## PACKET")),
      },
    });
    const id = open(reg);
    await turn(reg, id, "big", 5000); // checkpoints
    const before = spawns.length;

    const cold = reg.sendTurn(id, "stopped before it began");
    await new Promise((r) => setImmediate(r));
    expect(await reg.interrupt(id)).toBe(true);
    release!("## PACKET");
    const result = await cold;

    expect(result.status).toBe("interrupted");
    expect(spawns).toHaveLength(before);
    expect(reg.isRunning(id)).toBe(false);
    // Still marked, so the next turn starts cold rather than resuming the oversized session.
    expect(reg.get(id)?.refresh).toBeDefined();
    contextSize = 10;
    await reg.sendTurn(id, "again");
    expect(spawns.at(-1)!.args).not.toContain("--resume");
  });

  /** The failure events in the transcript, by message. */
  function failures(reg: SidecarSessionRegistry, id: string): string[] {
    return reg.readFrames(id).flatMap((f) => (f.type === "event" && f.event.type === "failure" ? [f.event.failure?.message ?? ""] : []));
  }

  it("reports the MCP guard's reason once, and no failed checkpoint, when the guard stops the checkpoint", async () => {
    const reg = registry(1000);
    const id = open(reg);
    checkpointStray = true;
    contextSize = 5000;
    const result = await reg.sendTurn(id, "big");

    expect(spawns).toHaveLength(2);
    expect(result.status).toBe("failed");
    expect(result.error).toContain('MCP server "other"');
    const reported = failures(reg, id);
    expect(reported).toHaveLength(1);
    expect(reported[0]).toBe(result.error);
    expect(reported.some((m) => m.includes("Checkpoint failed"))).toBe(false);
    expect(result.delivered).toBe(true);
    // The answer was delivered; the next turn still starts cold.
    expect(reg.get(id)?.refresh).toBeDefined();
  });

  it("reports a Stop during the checkpoint as a stop, not a failure", async () => {
    const reg = registry(1000);
    const id = open(reg);
    let release!: () => void;
    checkpointHeld = new Promise((r) => { release = r; });
    contextSize = 5000;
    const running = reg.sendTurn(id, "big");
    while (spawns.length < 2) await new Promise((r) => setImmediate(r));
    expect(await reg.interrupt(id)).toBe(true);
    release();
    const result = await running;

    expect(result.status).toBe("interrupted");
    // The answer itself completed before the Stop: what its prompt carried was read.
    expect(result.delivered).toBe(true);
    expect(failures(reg, id)).toEqual([]);
    expect(reg.get(id)?.refresh).toBeDefined();
  });

  it("never checkpoints without context options", async () => {
    const reg = new SidecarSessionRegistry({ dir, connect: () => ({ spawn: fakeSpawn }) });
    const id = open(reg);
    await turn(reg, id, "huge", 9_000_000);
    expect(spawns).toHaveLength(1);
  });

  it("refuses a second turn while the first is still preparing or running", async () => {
    const reg = registry(1000);
    const id = open(reg);
    const first = reg.sendTurn(id, "one");
    expect(reg.isRunning(id)).toBe(true);
    await expect(reg.sendTurn(id, "two")).rejects.toThrow(/already running/);
    await first;
    expect(reg.isRunning(id)).toBe(false);
  });
});

describe("ceiling configuration", () => {
  function config(body: unknown, file = ".n-dx.json"): void {
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, file), JSON.stringify(body));
  }

  it("defaults to 100k for worktree sessions and 40k for hub sessions", () => {
    expect(resolveContextCeiling(root, "worktree")).toBe(100_000);
    expect(resolveContextCeiling(root, "hub")).toBe(40_000);
    expect(DEFAULT_CONTEXT_CEILINGS).toEqual({ worktree: 100_000, hub: 40_000 });
  });

  it("is set per scope in project config", () => {
    config({ web: { sidecarContextCeiling: { worktree: 150_000 } } });
    expect(resolveContextCeiling(root, "worktree")).toBe(150_000);
    expect(resolveContextCeiling(root, "hub")).toBe(40_000);
  });

  it("ignores a value that is not a positive integer", () => {
    config({ web: { sidecarContextCeiling: { worktree: "lots", hub: -5 } } });
    expect(resolveContextCeiling(root, "worktree")).toBe(100_000);
    expect(resolveContextCeiling(root, "hub")).toBe(40_000);
  });
});

describe("ledger rendering", () => {
  const entry = (text: string): LedgerEntry => ({ at: "2026-10-28T00:00:00.000Z", type: "gotcha", text });

  it("renders every entry that fits", () => {
    const out = renderLedger([entry("a"), entry("b")]);
    expect(out).toEqual({ text: "- [gotcha] a\n- [gotcha] b", carried: 2 });
  });

  it("stays within 3k characters, keeps the newest and says what it left out", () => {
    const entries = Array.from({ length: 40 }, (_, i) => entry(`note ${String(i).padStart(2, "0")} ${"x".repeat(200)}`));
    const out = renderLedger(entries);
    expect(out.text.length).toBeLessThanOrEqual(LEDGER_RENDER_MAX_CHARS);
    expect(out.carried).toBeLessThan(40);
    expect(out.text).toContain("note 39");
    expect(out.text).not.toContain("note 00");
    expect(out.text.startsWith(`(${40 - out.carried} older notes left out to fit)`)).toBe(true);
  });

  it("carries nothing from an empty ledger", () => {
    expect(renderLedger([])).toEqual({ text: "", carried: 0 });
  });
});

describe("cold prompt", () => {
  it("says so when no notes were left", () => {
    const text = composeColdPrompt({ ledger: "", exchanges: [], prompt: "go" });
    expect(text).toContain("(no notes were left)");
    expect(text).toContain("## Operator's message\ngo");
    expect(text).not.toContain("exchange");
  });
});

describe("the packet opens the first turn", () => {
  it("sends the packet with turn one only, in front of the operator's message", async () => {
    const reg = registry(1000, "## PACKET-MARKER");
    const id = open(reg);
    await turn(reg, id, "first question", 10);
    await turn(reg, id, "second question", 10);

    expect(spawns[0]!.stdin).toContain("## PACKET-MARKER");
    expect(spawns[0]!.stdin.indexOf("## PACKET-MARKER")).toBeLessThan(spawns[0]!.stdin.indexOf("first question"));
    expect(spawns[1]!.stdin).toBe("second question");
  });

  it("sends nothing extra when the lens has no packet", async () => {
    const reg = registry(1000);
    const id = open(reg);
    await turn(reg, id, "first question", 10);
    expect(spawns[0]!.stdin).toBe("first question");
  });

  it("carries the new packet on the next turn after a re-lens or a new target, once", async () => {
    const reg = new SidecarSessionRegistry({
      dir,
      connect: () => ({ spawn: fakeSpawn }),
      context: {
        ceiling: () => 1000,
        ledger: () => [],
        packet: async (record) => `## PACKET ${record.lens} ${record.target?.ref ?? "-"}`,
      },
    });
    recordRepoTrust(root);
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude", lens: "explain" });
    await reg.sendTurn(id, "one");
    await reg.sendTurn(id, "two");
    reg.update(id, { name: "Renamed" });
    await reg.sendTurn(id, "three");
    reg.update(id, { lens: "describe", target: { ref: "T-1" } });
    await reg.sendTurn(id, "four");
    await reg.sendTurn(id, "five");

    expect(spawns.map((s) => s.stdin.split("\n")[0])).toEqual([
      "## PACKET explain -", "two", "three", "## PACKET describe T-1", "five",
    ]);
    expect(reg.get(id)).toMatchObject({ name: "Renamed", lens: "describe", target: { ref: "T-1" } });
    expect(reg.get(id)?.packetDue).toBeUndefined();
  });

  /** A registry whose packet names the lens and target, and whose first build waits for `hold` when set. */
  function lensRegistry(opts: { hold?: () => Promise<void>; now?: () => number; ttlMs?: number } = {}): SidecarSessionRegistry {
    let held = false;
    return new SidecarSessionRegistry({
      dir,
      connect: () => ({ spawn: fakeSpawn }),
      ...(opts.now && { now: opts.now }),
      ...(opts.ttlMs !== undefined && { ttlMs: opts.ttlMs }),
      context: {
        ceiling: () => 1000,
        ledger: () => [],
        packet: async (record) => {
          // Read before waiting, as a real build reads its sources first.
          const text = `## PACKET ${record.lens} ${record.target?.ref ?? "-"}`;
          if (opts.hold && !held) {
            held = true;
            await opts.hold();
          }
          return text;
        },
      },
    });
  }

  it("carries the packet again after an opening turn that was stopped before it reached the model", async () => {
    let release: (() => void) | undefined;
    const reg = lensRegistry({ hold: () => new Promise<void>((r) => { release = r; }) });
    recordRepoTrust(root);
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude", lens: "explain" });
    const stopped = reg.sendTurn(id, "one");
    await new Promise((r) => setImmediate(r));
    expect(await reg.interrupt(id)).toBe(true);
    release!();
    expect((await stopped).status).toBe("interrupted");

    await reg.sendTurn(id, "two");
    expect(spawns.map((s) => s.stdin.split("\n")[0])).toEqual(["## PACKET explain -"]);
  });

  it("carries the packet again after an opening turn the vendor failed", async () => {
    const reg = lensRegistry();
    recordRepoTrust(root);
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude", lens: "explain" });
    expect((await reg.sendTurn(id, "FAILTURN")).status).toBe("failed");
    await reg.sendTurn(id, "after sign-in");
    await reg.sendTurn(id, "later");

    expect(spawns.map((s) => s.stdin.split("\n")[0])).toEqual(["## PACKET explain -", "## PACKET explain -", "later"]);
  });

  it("keeps a re-lens made while a turn runs due for the next turn", async () => {
    let release: (() => void) | undefined;
    const reg = lensRegistry({ hold: () => new Promise<void>((r) => { release = r; }) });
    recordRepoTrust(root);
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude", lens: "explain" });
    const first = reg.sendTurn(id, "one");
    await new Promise((r) => setImmediate(r));
    reg.update(id, { lens: "plan" });
    release!();
    await first;
    await reg.sendTurn(id, "two");

    expect(spawns.map((s) => s.stdin.split("\n")[0])).toEqual(["## PACKET explain -", "## PACKET plan -"]);
  });

  it("carries the packet when a forgotten resume id makes the turn open a new vendor session", async () => {
    let clock = Date.parse("2026-10-28T12:00:00.000Z");
    const reg = lensRegistry({ now: () => clock, ttlMs: 60_000 });
    recordRepoTrust(root);
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude", lens: "explain" });
    await reg.sendTurn(id, "one");
    await reg.sendTurn(id, "two");
    clock += 120_000;
    await reg.sendTurn(id, "three");

    expect(spawns.map((s) => s.stdin.split("\n")[0])).toEqual(["## PACKET explain -", "two", "## PACKET explain -"]);
    expect(spawns[2]!.args).not.toContain("--resume");
  });

  it("sends the task packet on turn one of a Describe session on that task", async () => {
    const rexDir = join(root, ".rex");
    mkdirSync(rexDir, { recursive: true });
    cpSync(resolve(__dirname, "../../../../rex/tests/fixtures/v2-tree"), rexDir, { recursive: true });
    const model = await loadPrdModel(rexDir);
    const sources: PacketSources = {
      sourcePaths: { zones: ".sourcevision/zones.json", runs: ".hench/runs/" },
      prd: async () => ({ layout: model.layout, tree: model.tree }),
      evidence: async () => null,
      zones: async () => null,
      zone: async () => null,
      resolve: async () => ({ savedTier: "deep", settings: [{ key: "model", value: "opus", source: "task.run.tier" }], refusals: [], warnings: [] }),
      preview: async () => "# Task brief\n## Acceptance\n",
      runs: async () => ({ runs: [], truncated: [], perDirLimit: 200 }),
      taskRun: async () => null,
      diagnose: async () => null,
      queuePlan: async () => null,
      featureEnabled: () => true,
      branchHealth: async () => "this test reads no branch",
    };
    const task = "c0000000-0000-4000-8000-000000000002";
    const reg = new SidecarSessionRegistry({
      dir,
      connect: () => ({ spawn: fakeSpawn }),
      context: {
        ceiling: () => 1000,
        ledger: () => [],
        packet: async (record) => {
          const built = await buildLensPacket(record.lens ?? "general", record.target ?? {}, sources, "2026-10-28T12:00:00.000Z");
          return built.status === "ready" ? built.packet.text : undefined;
        },
      },
    });
    recordRepoTrust(root);
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude", lens: "describe", target: { ref: task } });
    await reg.sendTurn(id, "what is this?");

    expect(spawns[0]!.stdin).toContain(`# Sidecar context packet: describe · ${task}`);
    // The header names any ref; the title proves the task itself was resolved and described.
    expect(spawns[0]!.stdin).toContain("Wire the button");
    expect(spawns[0]!.stdin).toContain("what is this?");
    // The instructions and the Prepare reads reach the first turn, ahead of the operator's message.
    const first = spawns[0]!.stdin;
    expect(first).toContain("## How to describe");
    expect(first).toContain("propose_prd_change");
    expect(first).toContain("model = \"opus\" (from task.run.tier)");
    expect(first).toContain("## Brief preview digest");
    expect(first.indexOf("## How to describe")).toBeLessThan(first.indexOf("## Operator's message"));
  });

  it("a stop while the Describe packet builds aborts the resolve and dry-run spawns", async () => {
    const rexDir = join(root, ".rex");
    mkdirSync(rexDir, { recursive: true });
    cpSync(resolve(__dirname, "../../../../rex/tests/fixtures/v2-tree"), rexDir, { recursive: true });
    const model = await loadPrdModel(rexDir);
    const signals: Record<string, AbortSignal | undefined> = {};
    const hang = (name: string) => (_ctx: unknown, _id: string, _options: unknown, signal?: AbortSignal) =>
      new Promise<{ ok: false; failure: string }>((done) => {
        signals[name] = signal;
        signal?.addEventListener("abort", () => done({ ok: false, failure: "Cancelled" }));
      });
    const spawned = prepareReads({} as ServerContext, {
      resolve: hang("resolve") as typeof resolveTaskRun,
      preview: hang("preview") as typeof previewTaskRun,
      diagnose: (async () => ({ ok: false, failure: "not read by a describe packet" })) as typeof diagnoseTaskRun,
      queuePlan: (async () => ({ ok: false, failure: "not read by a describe packet" })) as typeof readQueuePlan,
      runTargets: async () => [],
    });
    const sources: PacketSources = {
      sourcePaths: { zones: ".sourcevision/zones.json", runs: ".hench/runs/" },
      prd: async () => ({ layout: model.layout, tree: model.tree }),
      evidence: async () => null,
      zones: async () => null,
      zone: async () => null,
      resolve: (id, signal) => spawned.resolve(id, signal),
      preview: (id, signal) => spawned.preview(id, signal),
      runs: async () => ({ runs: [], truncated: [], perDirLimit: 200 }),
      taskRun: async () => null,
      diagnose: (id, signal) => spawned.diagnose(id, signal),
      queuePlan: (signal) => spawned.queuePlan(signal),
      featureEnabled: () => true,
      branchHealth: async () => "this test reads no branch",
    };
    const task = "c0000000-0000-4000-8000-000000000002";
    const reg = new SidecarSessionRegistry({
      dir,
      connect: () => ({ spawn: fakeSpawn }),
      context: {
        ceiling: () => 1000,
        ledger: () => [],
        packet: async (record, signal) => {
          const built = await buildLensPacket(record.lens ?? "general", record.target ?? {}, sources, "2026-10-28T12:00:00.000Z", signal);
          return built.status === "ready" ? built.packet.text : undefined;
        },
      },
    });
    recordRepoTrust(root);
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude", lens: "describe", target: { ref: task } });
    const turn = reg.sendTurn(id, "what is this?");
    for (let i = 0; i < 50 && !(signals.resolve && signals.preview); i++) await new Promise((r) => setImmediate(r));
    expect(signals.resolve).toBeDefined();
    expect(signals.resolve).toBe(signals.preview);
    expect(signals.resolve!.aborted).toBe(false);

    expect(await reg.interrupt(id)).toBe(true);
    expect(signals.resolve!.aborted).toBe(true);
    expect((await turn).status).toBe("interrupted");
    expect(spawns).toHaveLength(0);
  });

  it("sends the Explain packet and its instructions on turn one, within the lens's bound", async () => {
    const rexDir = join(root, ".rex");
    mkdirSync(rexDir, { recursive: true });
    cpSync(resolve(__dirname, "../../../../rex/tests/fixtures/v2-tree"), rexDir, { recursive: true });
    const model = await loadPrdModel(rexDir);
    const sources: PacketSources = {
      sourcePaths: { zones: ".sourcevision/zones.json", runs: ".hench/runs/" },
      prd: async () => ({ layout: model.layout, tree: model.tree }),
      evidence: async () => null,
      zones: async () => null,
      zone: async () => null,
      resolve: async () => null,
      preview: async () => null,
      runs: async () => ({ runs: [], truncated: [], perDirLimit: 200 }),
      taskRun: async () => null,
      diagnose: async () => null,
      queuePlan: async () => null,
      featureEnabled: () => true,
      branchHealth: async () => "this test reads no branch",
    };
    const capability ="a0000000-0000-4000-8000-000000000002";
    const reg = new SidecarSessionRegistry({
      dir,
      connect: () => ({ spawn: fakeSpawn }),
      context: {
        ceiling: () => 1000,
        ledger: () => [],
        packet: async (record) => {
          const built = await buildLensPacket(record.lens ?? "general", record.target ?? {}, sources, "2026-10-28T12:00:00.000Z");
          return built.status === "ready" ? built.packet.text : undefined;
        },
      },
    });
    recordRepoTrust(root);
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude", lens: "explain", target: { ref: capability } });
    await reg.sendTurn(id, "explain this");
    await reg.sendTurn(id, "and the second criterion?");

    const first = spawns[0]!.stdin;
    expect(first).toContain("## How to explain");
    expect(first).toContain("- c1 [not verified] A valid card is charged once");
    expect(first).toContain("## Operator's message\nexplain this");
    expect(first.indexOf("## How to explain")).toBeLessThan(first.indexOf("## Operator's message"));
    // Everything before the operator's message is the packet, and it fits Explain's cap.
    expect(first.split("\n\n## Operator's message")[0]!.length).toBeLessThanOrEqual(EXPLAIN_CAP);
    expect(spawns[1]!.stdin).toBe("and the second criterion?");
  });
});
