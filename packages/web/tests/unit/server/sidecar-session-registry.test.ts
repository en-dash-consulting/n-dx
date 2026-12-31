/**
 * Sidecar session registry: persistence across a restart, the idle TTL,
 * transcripts, and the environment a session's vendor CLI is given.
 *
 * The vendor CLI is a scripted child through the session's `spawn` seam: it
 * reports `session_id` like Claude's stream-json and records each argv and env.
 */

import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordRepoTrust } from "@n-dx/llm-client";
import type { VendorSessionOptions } from "@n-dx/llm-client";
import {
  DEFAULT_SIDECAR_TTL_MS,
  SidecarSessionRegistry,
  sidecarTurnsInFlight,
  type SidecarSessionConnect,
} from "../../../src/server/sidecar/session-registry.js";
import { liveWorkReport } from "../../../src/server/routes-live-work.js";
import { resolveSidecarSessionEnv } from "../../../src/server/sidecar/session-env.js";
import { removeTempDirSync } from "../../../../../tests/temp-dir.mjs";

interface Spawned {
  args: string[];
  env: NodeJS.ProcessEnv | undefined;
}

let root: string;
let dir: string;
let clock: number;
let spawned: Spawned[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sidecar-registry-"));
  dir = join(root, ".hench", "sidecar");
  clock = Date.parse("2026-10-26T12:00:00.000Z");
  spawned = [];
});

afterEach(() => {
  removeTempDirSync(root);
});

/** A Claude stand-in: resumes `--resume <id>`, else mints `vendor-<n>`. */
const fakeSpawn: NonNullable<VendorSessionOptions["spawn"]> = (_binary, args, opts) => {
  spawned.push({ args, env: opts.env });
  const r = args.indexOf("--resume");
  const id = r >= 0 ? args[r + 1] : `vendor-${spawned.length}`;
  const child = new EventEmitter() as EventEmitter & Record<string, unknown>;
  const stdout = new PassThrough();
  Object.assign(child, { stdin: new PassThrough(), stdout, stderr: new PassThrough(), pid: undefined });
  setImmediate(() => {
    stdout.write(JSON.stringify({ type: "system", subtype: "init", session_id: id }) + "\n");
    stdout.write(JSON.stringify({
      type: "assistant",
      session_id: id,
      message: { id: `m-${spawned.length}`, content: [{ type: "text", text: "hello" }], usage: { input_tokens: 10, output_tokens: 4 } },
    }) + "\n");
    stdout.write(JSON.stringify({ type: "result", session_id: id, result: "done" }) + "\n");
    stdout.end();
    setImmediate(() => child.emit("close", 0));
  });
  return child as unknown as ChildProcess;
};

function registry(connect: SidecarSessionConnect = () => ({ spawn: fakeSpawn })): SidecarSessionRegistry {
  return new SidecarSessionRegistry({ dir, connect, now: () => clock });
}

function resumed(call: Spawned): string | undefined {
  const r = call.args.indexOf("--resume");
  return r >= 0 ? call.args[r + 1] : undefined;
}

describe("restart", () => {
  it("resumes the stored vendor id from index.json in a new registry", async () => {
    const first = registry();
    const { id } = first.create({ scope: "worktree", worktree: root, vendor: "claude", name: "Plan" });
    await first.sendTurn(id, "one");
    expect(first.get(id)?.resumeId).toBe("vendor-1");

    const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf-8"));
    expect(index.sessions[0]).toMatchObject({ id, scope: "worktree", worktree: root, name: "Plan", resumeId: "vendor-1", turns: 1 });

    const second = registry();
    const turn = await second.sendTurn(id, "two");
    expect(resumed(spawned[1])).toBe("vendor-1");
    expect(turn.sessionId).toBe("vendor-1");
    expect(second.get(id)).toMatchObject({ turns: 2, tokens: { input: 20, output: 8 } });
  });

  it("reports a turn's spend under the lens it ran with, not one set mid-turn", async () => {
    const spends: Array<{ lens?: string; input: number }> = [];
    const reg = new SidecarSessionRegistry({
      dir, connect: () => ({ spawn: fakeSpawn }), now: () => clock,
      onTurnSpend: ({ record, tokens }) => spends.push({ lens: record.lens, input: tokens.input }),
    });
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude", lens: "plan" });
    const running = reg.sendTurn(id, "one");
    reg.update(id, { lens: "describe" });
    await running;
    await reg.sendTurn(id, "two");
    expect(spends).toEqual([{ lens: "plan", input: 10 }, { lens: "describe", input: 10 }]);
  });

  it("counts its turns in flight by scope, which GET /api/live-work reports so a hub replacement waits", async () => {
    const before = sidecarTurnsInFlight();
    const reg = registry();
    const project = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    const hub = reg.create({ scope: "hub", worktree: root, vendor: "claude" });

    const projectTurn = reg.sendTurn(project.id, "one");
    expect(sidecarTurnsInFlight()).toEqual({ worktree: before.worktree + 1, hub: before.hub });
    const hubTurn = reg.sendTurn(hub.id, "one");
    expect(sidecarTurnsInFlight()).toEqual({ worktree: before.worktree + 1, hub: before.hub + 1 });
    expect(liveWorkReport().sidecarTurns).toEqual({ worktree: before.worktree + 1, hub: before.hub + 1 });

    await Promise.all([projectTurn, hubTurn]);
    expect(sidecarTurnsInFlight()).toEqual(before);
  });

  it("refuses a second turn while one runs", async () => {
    const reg = registry();
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    const running = reg.sendTurn(id, "one");
    await expect(reg.sendTurn(id, "two")).rejects.toThrow(/already running/);
    await running;
  });

  it("refuses a turn on an ended session and drops its resume id", async () => {
    const reg = registry();
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    await reg.sendTurn(id, "one");
    await reg.end(id);
    expect(reg.get(id)?.resumeId).toBeUndefined();
    await expect(reg.sendTurn(id, "two")).rejects.toThrow(/has ended/);
  });
});

describe("idle TTL", () => {
  it("defaults to two hours", () => {
    expect(DEFAULT_SIDECAR_TTL_MS).toBe(2 * 60 * 60 * 1000);
  });

  it("keeps the resume id inside the TTL", async () => {
    const reg = registry();
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    await reg.sendTurn(id, "one");
    clock += DEFAULT_SIDECAR_TTL_MS - 1;
    await reg.sendTurn(id, "two");
    expect(resumed(spawned[1])).toBe("vendor-1");
  });

  it("reads report no resume id after the TTL and leave index.json untouched", async () => {
    const reg = registry();
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    await reg.sendTurn(id, "one");
    clock += DEFAULT_SIDECAR_TTL_MS + 1;
    const before = readFileSync(join(dir, "index.json"));

    expect(reg.list({ worktree: root })[0].resumeId).toBeUndefined();
    expect(reg.get(id)?.resumeId).toBeUndefined();
    expect(readFileSync(join(dir, "index.json")).equals(before)).toBe(true);
  });

  it("starts the next turn fresh after the TTL and persists the forgotten id", async () => {
    const reg = registry();
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    await reg.sendTurn(id, "one");
    clock += DEFAULT_SIDECAR_TTL_MS + 1;
    reg.get(id);

    await reg.sendTurn(id, "two");
    expect(resumed(spawned[1])).toBeUndefined();
    expect(reg.get(id)?.resumeId).toBe("vendor-2");
    const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf-8"));
    expect(index.sessions[0].resumeId).toBe("vendor-2");
  });

  it("applies a TTL given as a function at once, so a saved change takes effect on the next read", async () => {
    let ttl = DEFAULT_SIDECAR_TTL_MS;
    const reg = new SidecarSessionRegistry({ dir, connect: () => ({ spawn: fakeSpawn }), now: () => clock, ttlMs: () => ttl });
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    await reg.sendTurn(id, "one");
    clock += 10 * 60_000;
    expect(reg.get(id)?.resumeId).toBe("vendor-1");
    ttl = 5 * 60_000;
    expect(reg.get(id)?.resumeId).toBeUndefined();
  });

  it("forgets after a restart too", async () => {
    const { id } = registry().create({ scope: "worktree", worktree: root, vendor: "claude" });
    await registry().sendTurn(id, "one");
    clock += DEFAULT_SIDECAR_TTL_MS + 1;
    await registry().sendTurn(id, "two");
    expect(resumed(spawned[1])).toBeUndefined();
  });
});

describe("transcripts", () => {
  it("are JSONL frames in a self-ignoring directory, read back after a cursor", async () => {
    const reg = registry();
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    await reg.sendTurn(id, "one");

    expect(readFileSync(join(dir, ".gitignore"), "utf-8")).toBe("*\n");
    expect(existsSync(join(dir, `${id}.jsonl`))).toBe(true);

    const frames = reg.readFrames(id);
    expect(frames[0]).toMatchObject({ seq: 1, type: "user", text: "one" });
    expect(frames.slice(1).every((f) => f.type === "event")).toBe(true);
    expect(frames.map((f) => f.seq)).toEqual(frames.map((_, i) => i + 1));
    expect(reg.get(id)?.cursor).toBe(frames.length);

    await registry().sendTurn(id, "two");
    const after = registry().readFrames(id, frames.length);
    expect(after[0]).toMatchObject({ seq: frames.length + 1, type: "user", text: "two" });
  });

  it("continues numbering after frames the index never recorded (server stopped mid-turn)", async () => {
    const reg = registry();
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    await reg.sendTurn(id, "one");
    // A turn's event frames reach the transcript before the index: a server
    // that stops mid-turn leaves the index cursor at the user frame.
    const indexPath = join(dir, "index.json");
    const index = JSON.parse(readFileSync(indexPath, "utf-8"));
    index.sessions[0].cursor = 1;
    writeFileSync(indexPath, JSON.stringify(index));

    const restarted = registry();
    await restarted.sendTurn(id, "two");
    const seqs = restarted.readFrames(id).map((f) => f.seq);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    expect(restarted.get(id)?.cursor).toBe(seqs.length);
  });

  it("reads every complete frame when the transcript ends in a partial line", async () => {
    const reg = registry();
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    await reg.sendTurn(id, "one");
    const complete = reg.readFrames(id);
    appendFileSync(join(dir, `${id}.jsonl`), '{"seq":99,"at":"2026');

    expect(registry().readFrames(id)).toEqual(complete);
  });

  it("appends the next turn on its own lines with consecutive seq after a fragment", async () => {
    const reg = registry();
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    await reg.sendTurn(id, "one");
    const count = reg.readFrames(id).length;
    const path = join(dir, `${id}.jsonl`);
    appendFileSync(path, '{"seq":99,"at":"2026');

    const restarted = registry();
    await restarted.sendTurn(id, "two");
    const frames = restarted.readFrames(id);
    expect(frames.map((f) => f.seq)).toEqual(frames.map((_, i) => i + 1));
    expect(frames[count]).toMatchObject({ type: "user", text: "two" });
    expect(readFileSync(`${path}.corrupt`, "utf-8")).toBe('{"seq":99,"at":"2026\n');
  });

  it("raises an error naming the file for a malformed complete middle line", async () => {
    const reg = registry();
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    await reg.sendTurn(id, "one");
    const path = join(dir, `${id}.jsonl`);
    const lines = readFileSync(path, "utf-8").split("\n");
    lines.splice(1, 0, "{not json");
    writeFileSync(path, lines.join("\n"));

    expect(() => reg.readFrames(id)).toThrow(path);
  });

  it("filters sessions by scope and worktree", () => {
    const reg = registry();
    reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    reg.create({ scope: "worktree", worktree: "/elsewhere", vendor: "codex" });
    reg.create({ scope: "hub", worktree: root, vendor: "claude" });
    expect(reg.list({ scope: "worktree", worktree: root })).toHaveLength(1);
    expect(reg.list({ scope: "worktree" })).toHaveLength(2);
  });
});

describe("vendor environment", () => {
  const SECRET = "SIDECAR_TEST_TOKEN";

  beforeEach(() => {
    process.env[SECRET] = "secret";
  });
  afterEach(() => {
    delete process.env[SECRET];
  });

  function writeHenchConfig(guardEnv: Record<string, unknown>): void {
    mkdirSync(join(root, ".hench"), { recursive: true });
    writeFileSync(join(root, ".hench", "config.json"), JSON.stringify({ guard: { env: guardEnv } }));
  }

  async function envOfTurn(): Promise<NodeJS.ProcessEnv> {
    const reg = registry(async (record) => ({ ...await resolveSidecarSessionEnv(record.worktree), spawn: fakeSpawn }));
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    await reg.sendTurn(id, "one");
    const env = spawned[0].env;
    if (!env) throw new Error("the vendor CLI got the full process.env (no env passed)");
    return env;
  }

  it("is the guard-filtered environment, never the full process.env", async () => {
    const env = await envOfTurn();
    expect(env[SECRET]).toBeUndefined();
    expect(env.PATH).toBe(process.env.PATH);
  });

  it("drops a repository guard.env.allow while the checkout is untrusted", async () => {
    writeHenchConfig({ allow: [SECRET] });
    expect((await resolveSidecarSessionEnv(root)).envPolicy?.allow).toBeUndefined();
    expect((await envOfTurn())[SECRET]).toBeUndefined();
  });

  it("applies guard.env.allow once the checkout is trusted", async () => {
    writeHenchConfig({ allow: [SECRET] });
    recordRepoTrust(root);
    expect((await envOfTurn())[SECRET]).toBe("secret");
  });

  it("merges the .n-dx.json hench override over .hench/config.json", async () => {
    writeHenchConfig({ deny: ["FROM_HENCH_*"] });
    writeFileSync(join(root, ".n-dx.json"), JSON.stringify({ hench: { guard: { env: { deny: ["FROM_NDX_*"] } } } }));
    expect((await resolveSidecarSessionEnv(root)).envPolicy?.deny).toEqual(["FROM_NDX_*"]);
  });
});

describe("MCP backstop", () => {
  /**
   * A Codex stand-in that starts an MCP call on `server`, then waits until it
   * is stopped (recording the signal), or exits by itself when `server` is the broker.
   */
  function codexCalling(server: string, killed: string[]): NonNullable<VendorSessionOptions["spawn"]> {
    return (_binary, args, opts) => {
      spawned.push({ args, env: opts.env });
      const child = new EventEmitter() as EventEmitter & Record<string, unknown>;
      const stdout = new PassThrough();
      const exit = (signal: NodeJS.Signals | null) => {
        Object.assign(child, signal ? { signalCode: signal } : { exitCode: 0 });
        stdout.end();
        setImmediate(() => {
          child.emit("exit", signal ? null : 0, signal);
          child.emit("close", signal ? null : 0, signal);
        });
      };
      Object.assign(child, {
        stdin: new PassThrough(), stdout, stderr: new PassThrough(), pid: undefined, exitCode: null, signalCode: null,
        kill: (signal: NodeJS.Signals = "SIGTERM") => {
          killed.push(signal);
          exit(signal);
          return true;
        },
      });
      setImmediate(() => {
        stdout.write(JSON.stringify({ type: "thread.started", thread_id: "t-1" }) + "\n");
        stdout.write(JSON.stringify({
          type: "item.started",
          item: { id: "i-1", type: "mcp_tool_call", server, tool: "update_task_status", arguments: { id: "x" }, status: "in_progress" },
        }) + "\n");
        if (server === "ndx-sidecar") setImmediate(() => exit(null));
      });
      return child as unknown as ChildProcess;
    };
  }

  it("stops a turn that uses an MCP server other than ndx-sidecar and records why in the transcript and the result", async () => {
    const killed: string[] = [];
    const reg = registry(() => ({ spawn: codexCalling("rex", killed) }));
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "codex" });

    const result = await reg.sendTurn(id, "go");

    expect(killed).toEqual(["SIGTERM"]);
    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/MCP server "rex".*only ndx-sidecar/);
    expect(reg.isRunning(id)).toBe(false);
    const failure = reg.readFrames(id).find((f) => f.type === "event" && f.event.type === "failure");
    expect(failure?.type === "event" && failure.event.failure?.message).toBe(result.error);
  });

  it("lets a turn that uses only ndx-sidecar run to its end", async () => {
    const killed: string[] = [];
    const reg = registry(() => ({ spawn: codexCalling("ndx-sidecar", killed) }));
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "codex" });

    const result = await reg.sendTurn(id, "go");

    expect(killed).toEqual([]);
    expect(result.status).not.toBe("failed");
    expect(reg.readFrames(id).some((f) => f.type === "event" && f.event.type === "failure")).toBe(false);
  });
});


describe("asynchronous connection setup", () => {
  function heldConnection() {
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    return { release: () => release(), connect: async () => { await ready; return { spawn: fakeSpawn }; } };
  }

  it("honors Stop before connection setup finishes, then allows another turn", async () => {
    const held = heldConnection();
    const reg = registry(held.connect);
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    const pending = reg.sendTurn(id, "stop during config load");
    expect(reg.isRunning(id)).toBe(true);
    expect(await reg.interrupt(id)).toBe(true);
    held.release();
    expect((await pending).status).toBe("interrupted");
    expect(spawned).toHaveLength(0);
    expect((await reg.sendTurn(id, "try again")).status).toBe("completed");
  });

  it("does not reopen a session ended during setup", async () => {
    const held = heldConnection();
    const reg = registry(held.connect);
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    const pending = reg.sendTurn(id, "end during config load");
    await reg.end(id);
    held.release();
    expect((await pending).status).toBe("interrupted");
    expect(spawned).toHaveLength(0);
    await expect(reg.sendTurn(id, "again")).rejects.toThrow("has ended");
  });

  it("keeps the original lens spend and carries a re-lens made during setup next turn", async () => {
    const held = heldConnection();
    const spends: Array<string | undefined> = [];
    const packets: Array<string | undefined> = [];
    const reg = new SidecarSessionRegistry({
      dir, connect: held.connect,
      onTurnSpend: ({ record }) => spends.push(record.lens),
      context: { ceiling: () => Infinity, ledger: () => [], packet: async (record) => { packets.push(record.lens); return record.lens; } },
    });
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude", lens: "plan" });
    const pending = reg.sendTurn(id, "one");
    await new Promise((resolve) => setImmediate(resolve));
    reg.update(id, { lens: "describe" });
    held.release();
    await pending;
    await reg.sendTurn(id, "two");
    expect(spends).toEqual(["plan", "describe"]);
    expect(packets).toEqual(["plan", "describe"]);
  });

  it("clears a failed connection setup so the next turn can retry", async () => {
    let calls = 0;
    const reg = registry(async () => {
      if (++calls === 1) throw new Error("config unavailable");
      return { spawn: fakeSpawn };
    });
    const { id } = reg.create({ scope: "worktree", worktree: root, vendor: "claude" });
    await expect(reg.sendTurn(id, "one")).rejects.toThrow("config unavailable");
    expect(reg.isRunning(id)).toBe(false);
    expect((await reg.sendTurn(id, "two")).status).toBe("completed");
  });
});
