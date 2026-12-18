import { describe, it, expect, vi } from "vitest";
import {
  AdmissionGate,
  AdmissionQueue,
  decideAdmission,
  sameQueueEntry,
  type AdmissionLimits,
  type QueueEntry,
  type StartOutcome,
  type AdmissionGateOptions,
  MAX_DROPPED_ENTRIES,
  boundHoldTtl,
  DEFAULT_HOLD_TTL_MS,
  MAX_HOLD_TTL_MS,
  MIN_HOLD_TTL_MS,
} from "../../../src/hub/admission.js";

const STARTED: StartOutcome = { started: true };

/**
 * The admission policy and the queue that holds what it turns away.
 *
 * Everything the gate measures is injected — how many runs are in flight, how
 * much memory is free, whether a start succeeded — so the decisions are
 * exercised without a machine in any particular state. The end-to-end version,
 * with real project servers behind the proxy, is in
 * tests/integration/hub-admission.test.ts.
 */

const LIMITS: AdmissionLimits = { maxSessions: 2, memoryFloorBytes: 1_000 };
const GIB = 1024 * 1024 * 1024;

function entry(overrides: Partial<QueueEntry> = {}): QueueEntry {
  return {
    projectId: "alpha",
    workspace: null,
    taskId: "t1",
    enqueuedAt: "2026-09-16T10:00:00.000Z",
    ...overrides,
  };
}

describe("decideAdmission", () => {
  it("admits below the session cap with memory to spare", () => {
    expect(decideAdmission({ running: 0, freeMemoryBytes: 8 * GIB }, LIMITS)).toEqual({ admit: true });
    expect(decideAdmission({ running: 1, freeMemoryBytes: 8 * GIB }, LIMITS)).toEqual({ admit: true });
  });

  it("refuses at the cap, and names capacity rather than memory", () => {
    expect(decideAdmission({ running: 2, freeMemoryBytes: 8 * GIB }, LIMITS))
      .toEqual({ admit: false, reason: "at-capacity" });
    // Over the cap (a run the hub did not start) is still at capacity.
    expect(decideAdmission({ running: 9, freeMemoryBytes: 8 * GIB }, LIMITS))
      .toEqual({ admit: false, reason: "at-capacity" });
  });

  it("refuses below the memory floor even with sessions free", () => {
    expect(decideAdmission({ running: 0, freeMemoryBytes: 500 }, LIMITS))
      .toEqual({ admit: false, reason: "low-memory" });
    // The floor itself is not enough room — it is the line, not the target.
    expect(decideAdmission({ running: 0, freeMemoryBytes: 1_000 }, LIMITS))
      .toEqual({ admit: false, reason: "low-memory" });
    expect(decideAdmission({ running: 0, freeMemoryBytes: 1_001 }, LIMITS)).toEqual({ admit: true });
  });

  it("reports capacity first when both are exhausted — it is the actionable one", () => {
    expect(decideAdmission({ running: 5, freeMemoryBytes: 1 }, LIMITS))
      .toEqual({ admit: false, reason: "at-capacity" });
  });

  it("admits an unreadable machine — a missing signal holds nothing back", () => {
    expect(decideAdmission({ running: 0, freeMemoryBytes: null }, LIMITS)).toEqual({ admit: true });
    // The session cap still applies: only the memory rule is suspended.
    expect(decideAdmission({ running: 2, freeMemoryBytes: null }, LIMITS))
      .toEqual({ admit: false, reason: "at-capacity" });
  });
});

describe("AdmissionQueue", () => {
  it("is FIFO across projects and reports 1-based positions", () => {
    const queue = new AdmissionQueue();
    expect(queue.enqueue(entry({ taskId: "a" }))).toEqual({ position: 1, added: true });
    expect(queue.enqueue(entry({ projectId: "beta", taskId: "b" }))).toEqual({ position: 2, added: true });
    expect(queue.enqueue(entry({ taskId: "c" }))).toEqual({ position: 3, added: true });

    expect(queue.list().map((e) => e.taskId)).toEqual(["a", "b", "c"]);
    expect(queue.shift()?.taskId).toBe("a");
    expect(queue.list().map((e) => e.taskId)).toEqual(["b", "c"]);
    expect(queue.length).toBe(2);
  });

  it("does not queue the same task twice, and does not move it", () => {
    const queue = new AdmissionQueue();
    queue.enqueue(entry({ taskId: "a" }));
    queue.enqueue(entry({ taskId: "b" }));

    // A double-clicked button: same position, nothing added.
    expect(queue.enqueue(entry({ taskId: "a" }))).toEqual({ position: 1, added: false });
    expect(queue.length).toBe(2);
  });

  it("takes the re-ask's run mode, not the one already queued", () => {
    // The replacement is built field by field, so anything not listed there is
    // dropped on the second ask. That turned a re-ask carrying `mode: "loop"`
    // into a single-task entry whose 202 had just said "until done".
    const queue = new AdmissionQueue();
    queue.enqueue(entry({ taskId: "a" }));
    queue.enqueue(entry({ taskId: "a", mode: "loop" }));

    expect(queue.length).toBe(1);
    expect(queue.list()[0]).toMatchObject({ taskId: "a", mode: "loop" });
  });

  it("takes the re-ask's new iterations count", () => {
    const queue = new AdmissionQueue();
    queue.enqueue(entry({ taskId: "a", mode: "iterations", iterations: 3 }));
    queue.enqueue(entry({ taskId: "a", mode: "iterations", iterations: 9 }));

    expect(queue.list()[0]).toMatchObject({ mode: "iterations", iterations: 9 });
  });

  it("drops a mode the re-ask no longer carries, as it does an option", () => {
    // The re-ask replaces rather than merges: the operator went back to one
    // task, and a loop surviving that would run work they stopped asking for.
    const queue = new AdmissionQueue();
    queue.enqueue(entry({ taskId: "a", mode: "iterations", iterations: 5, options: { fresh: true } }));
    queue.enqueue(entry({ taskId: "a" }));

    const replaced = queue.list()[0];
    expect(replaced.mode).toBeUndefined();
    expect(replaced.iterations).toBeUndefined();
    expect(replaced.options).toBeUndefined();
  });

  it("keeps its place and its enqueue time when the mode changes", () => {
    const queue = new AdmissionQueue();
    queue.enqueue(entry({ taskId: "a", enqueuedAt: "2026-09-16T10:00:00.000Z" }));
    queue.enqueue(entry({ taskId: "b" }));

    expect(queue.enqueue(entry({ taskId: "a", mode: "loop" }))).toEqual({ position: 1, added: false });
    expect(queue.list()[0]).toMatchObject({
      taskId: "a",
      mode: "loop",
      enqueuedAt: "2026-09-16T10:00:00.000Z",
    });
  });

  it("tells apart the same task in different workspaces and projects", () => {
    const queue = new AdmissionQueue();
    queue.enqueue(entry({ taskId: "t1", workspace: null }));
    queue.enqueue(entry({ taskId: "t1", workspace: "feature" }));
    queue.enqueue(entry({ taskId: "t1", projectId: "beta" }));
    expect(queue.length).toBe(3);

    expect(sameQueueEntry(entry({ workspace: "feature" }), { projectId: "alpha", workspace: "feature", taskId: "t1" })).toBe(true);
    expect(sameQueueEntry(entry({ workspace: "feature" }), { projectId: "alpha", workspace: null, taskId: "t1" })).toBe(false);
  });

  it("drops everything for a project that is gone, keeping the rest in order", () => {
    const queue = new AdmissionQueue();
    queue.enqueue(entry({ taskId: "a1" }));
    queue.enqueue(entry({ projectId: "beta", taskId: "b1" }));
    queue.enqueue(entry({ taskId: "a2" }));
    queue.enqueue(entry({ projectId: "beta", taskId: "b2" }));

    expect(queue.dropProject("alpha")).toBe(2);
    expect(queue.list().map((e) => e.taskId)).toEqual(["b1", "b2"]);
    expect(queue.dropProject("gamma")).toBe(0);
  });

  it("puts a failed start back at the head, not the tail", () => {
    const queue = new AdmissionQueue();
    queue.enqueue(entry({ taskId: "a" }));
    queue.enqueue(entry({ taskId: "b" }));
    const head = queue.shift()!;
    queue.unshift(head);
    expect(queue.list().map((e) => e.taskId)).toEqual(["a", "b"]);
  });

  it("reports 0 for a task it is not holding", () => {
    const queue = new AdmissionQueue();
    queue.enqueue(entry({ taskId: "a" }));
    expect(queue.positionOf({ projectId: "alpha", workspace: null, taskId: "a" })).toBe(1);
    expect(queue.positionOf({ projectId: "alpha", workspace: null, taskId: "z" })).toBe(0);
  });
});

describe("AdmissionGate", () => {
  function makeGate(opts: {
    running?: number;
    freeMemory?: number | null;
    totalMemory?: number;
    limits?: AdmissionLimits;
    start?: (entry: QueueEntry) => Promise<StartOutcome>;
    validate?: AdmissionGateOptions["validate"];
  } = {}) {
    const state = {
      running: opts.running ?? 0,
      freeMemory: opts.freeMemory === undefined ? 8 * GIB : opts.freeMemory,
    };
    const started: QueueEntry[] = [];
    const gate = new AdmissionGate({
      limits: opts.limits ?? LIMITS,
      countRunning: async () => state.running,
      freeMemory: () => state.freeMemory,
      totalMemory: () => opts.totalMemory ?? 16 * GIB,
      start: opts.start ?? (async (e) => { started.push(e); state.running++; return STARTED; }),
      validate: opts.validate,
      drainIntervalMs: 10_000, // tests drain explicitly
    });
    return { gate, state, started };
  }

  it("admits while there is room and nothing is waiting", async () => {
    const { gate } = makeGate();
    expect(await gate.admit({ projectId: "alpha", workspace: null, taskId: "t1" }))
      .toMatchObject({ admitted: true, position: 0 });
    expect(gate.queue.length).toBe(0);
  });

  it("queues at the cap and reports the position", async () => {
    const { gate } = makeGate({ running: 2 });
    expect(await gate.admit({ projectId: "alpha", workspace: null, taskId: "t1" }))
      .toEqual({ admitted: false, position: 1, reason: "at-capacity" });
    expect(await gate.admit({ projectId: "beta", workspace: null, taskId: "t2" }))
      .toEqual({ admitted: false, position: 2, reason: "at-capacity" });
  });

  it("queues below the memory floor and says why", async () => {
    const { gate } = makeGate({ freeMemory: 10 });
    const result = await gate.admit({ projectId: "alpha", workspace: null, taskId: "t1" });
    expect(result).toEqual({ admitted: false, position: 1, reason: "low-memory" });
    expect(gate.snapshot().memoryPaused).toBe(true);
  });

  it("admits when the machine cannot be read, and reports no memory pause", async () => {
    const { gate } = makeGate({ freeMemory: null });
    expect(await gate.admit({ projectId: "alpha", workspace: null, taskId: "t1" }))
      .toMatchObject({ admitted: true, position: 0 });

    const snapshot = gate.snapshot();
    expect(snapshot.memoryPaused).toBe(false);
    expect(snapshot.freeMemoryBytes).toBeNull();
    expect(snapshot.availableBytes).toBeNull();
    expect(snapshot.pressure).toBe("unknown");
  });

  it("derives pressure from the injected total, not the host's", async () => {
    // 8 GB available is 50% used of 16 GB ("normal") and 87.5% of 64 GB
    // ("warn": at or above 75, below 90); a gate given only free memory took
    // the total from whatever machine ran the test.
    const small = makeGate({ totalMemory: 16 * GIB }).gate;
    await small.admit({ projectId: "alpha", workspace: null, taskId: "t1" });
    expect(small.snapshot().pressure).toBe("normal");

    const large = makeGate({ totalMemory: 64 * GIB }).gate;
    await large.admit({ projectId: "alpha", workspace: null, taskId: "t1" });
    expect(large.snapshot().pressure).toBe("warn");
  });

  it("admits on macOS with 115 MB free but 3.9 GB available", async () => {
    // The whole point of the shared reading: `os.freemem()` would have queued
    // this run on a machine with 3.9 GB it could hand over immediately.
    const { gate } = makeGate({
      freeMemory: Math.round(3.9 * GIB),
      limits: { maxSessions: 2, memoryFloorBytes: 2 * GIB },
    });
    expect(await gate.admit({ projectId: "alpha", workspace: null, taskId: "t1" }))
      .toMatchObject({ admitted: true, position: 0 });
    expect(gate.snapshot().memoryPaused).toBe(false);
  });

  it("makes a late arrival wait behind the queue even once a slot frees", async () => {
    const { gate, state } = makeGate({ running: 2 });
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "first" });

    // A run finishes, but someone else is already waiting.
    state.running = 1;
    const late = await gate.admit({ projectId: "beta", workspace: null, taskId: "late" });
    expect(late.admitted).toBe(false);
    expect(late.position).toBe(2);
    expect(gate.queue.list().map((e) => e.taskId)).toEqual(["first", "late"]);
  });

  it("drains in order as capacity frees, one slot at a time", async () => {
    const { gate, state, started } = makeGate({ running: 2 });
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" });
    await gate.admit({ projectId: "beta", workspace: "feature", taskId: "b" });
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "c" });

    // One slot frees: exactly one run starts, and it is the first queued.
    state.running = 1;
    expect(await gate.drain()).toBe(1);
    expect(started.map((e) => e.taskId)).toEqual(["a"]);
    expect(gate.queue.list().map((e) => e.taskId)).toEqual(["b", "c"]);

    // Two more free: the rest go, still in order, workspace carried along.
    state.running = 0;
    expect(await gate.drain()).toBe(2);
    expect(started.map((e) => e.taskId)).toEqual(["a", "b", "c"]);
    expect(started[1].workspace).toBe("feature");
    expect(gate.queue.length).toBe(0);
  });

  it("does not drain while memory is below the floor", async () => {
    const { gate, state, started } = makeGate({ running: 2 });
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" });

    state.running = 0;
    state.freeMemory = 10;
    expect(await gate.drain()).toBe(0);
    expect(started).toEqual([]);
    expect(gate.queue.length).toBe(1);

    // Memory recovers and the same drain releases it.
    state.freeMemory = 8 * GIB;
    expect(await gate.drain()).toBe(1);
    expect(started.map((e) => e.taskId)).toEqual(["a"]);
  });

  it("drops a queued run its server will not accept, rather than retrying forever", async () => {
    const { gate, state } = makeGate({
      running: 2,
      start: async () => ({ started: false, status: 409, error: "Task is blocked by X." }),
    });
    await gate.admit({ projectId: "gone", workspace: null, taskId: "a" });
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "b" });

    // Capacity frees, so both are attempted; neither is accepted.
    state.running = 0;
    expect(await gate.drain()).toBe(0);
    expect(gate.queue.length).toBe(0);
  });

  it("keeps what it dropped, with the server's status and reason, in the snapshot", async () => {
    const onChange = vi.fn();
    const state = { running: 2 };
    const gate = new AdmissionGate({
      limits: LIMITS,
      countRunning: async () => state.running,
      freeMemory: () => 8 * GIB,
      start: async () => ({ started: false, status: 400, error: 'Run option "model": not in the catalog.' }),
      drainIntervalMs: 10_000,
      onChange,
    });
    await gate.admit({ projectId: "alpha", workspace: "feat", taskId: "a", options: { model: "m" } });

    state.running = 0;
    await gate.drain();
    const { dropped, entries } = gate.snapshot();
    expect(entries).toEqual([]);
    expect(dropped).toHaveLength(1);
    expect(dropped[0]).toMatchObject({
      projectId: "alpha",
      workspace: "feat",
      taskId: "a",
      options: { model: "m" },
      status: 400,
      error: 'Run option "model": not in the catalog.',
    });
    expect(Date.parse(dropped[0].droppedAt)).not.toBeNaN();
    // The reporter hears about the drop, not only the snapshot reader.
    expect(onChange.mock.calls.at(-1)![0].dropped).toHaveLength(1);
    gate.stop();
  });

  it("drops a run whose start throws, recording no status", async () => {
    const { gate, state } = makeGate({
      running: 2,
      start: async () => { throw new Error("connect ECONNREFUSED"); },
    });
    await gate.admit({ projectId: "gone", workspace: null, taskId: "a" });

    state.running = 0;
    expect(await gate.drain()).toBe(0);
    expect(gate.queue.length).toBe(0);
    expect(gate.snapshot().dropped[0]).toMatchObject({ taskId: "a", status: null, error: "connect ECONNREFUSED" });
  });

  it("forgets a dropped record when the same task is asked for again", async () => {
    let refuse = true;
    const { gate, state } = makeGate({
      running: 2,
      start: async () => refuse ? { started: false, status: 409, error: "busy" } : STARTED,
    });
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" });
    state.running = 0;
    await gate.drain();
    expect(gate.snapshot().dropped).toHaveLength(1);

    // Re-queued: the old refusal no longer describes it.
    state.running = 2;
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" });
    expect(gate.snapshot().dropped).toEqual([]);

    // Admitted straight through clears it too.
    refuse = false;
    state.running = 0;
    await gate.drain();
    refuse = true;
    state.running = 2;
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "b" });
    state.running = 0;
    await gate.drain();
    expect(gate.snapshot().dropped.map((d) => d.taskId)).toEqual(["b"]);
    expect(await gate.admit({ projectId: "alpha", workspace: null, taskId: "b" }))
      .toMatchObject({ admitted: true, position: 0 });
    expect(gate.snapshot().dropped).toEqual([]);
    gate.stop();
  });

  it("remembers only the newest dropped entries", async () => {
    const { gate, state } = makeGate({
      running: 2,
      start: async () => ({ started: false, status: 404, error: "gone" }),
    });
    for (let i = 0; i < MAX_DROPPED_ENTRIES + 3; i++) {
      await gate.admit({ projectId: "alpha", workspace: null, taskId: `t${i}` });
    }
    state.running = 0;
    await gate.drain();
    const dropped = gate.snapshot().dropped;
    expect(dropped).toHaveLength(MAX_DROPPED_ENTRIES);
    expect(dropped.at(-1)!.taskId).toBe(`t${MAX_DROPPED_ENTRIES + 2}`);
    expect(dropped[0].taskId).toBe("t3");
    gate.stop();
  });

  it("answers the server's refusal instead of queuing a request it would refuse", async () => {
    const validate = vi.fn(async () => ({ status: 409, body: { error: "Task is blocked by X.", taskId: "a" } }));
    const { gate } = makeGate({ running: 2, validate });
    const result = await gate.admit({ projectId: "alpha", workspace: null, taskId: "a", options: { fresh: true } });
    expect(result).toEqual({
      admitted: false,
      position: 0,
      refused: { status: 409, body: { error: "Task is blocked by X.", taskId: "a" } },
    });
    expect(validate).toHaveBeenCalledWith({ projectId: "alpha", workspace: null, taskId: "a", options: { fresh: true } });
    expect(gate.queue.length).toBe(0);
    gate.stop();
  });

  it("queues as before when there is no verdict, and never asks for a run it admits", async () => {
    const validate = vi.fn(async () => null);
    const { gate, state } = makeGate({ running: 2, validate });
    expect(await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" }))
      .toEqual({ admitted: false, position: 1, reason: "at-capacity" });

    state.running = 0;
    await gate.drain();
    validate.mockClear();
    // Admitted runs go to the server directly, which judges them itself.
    expect(await gate.admit({ projectId: "alpha", workspace: null, taskId: "b" }))
      .toMatchObject({ admitted: true, position: 0 });
    expect(validate).not.toHaveBeenCalled();
    gate.stop();
  });

  it("forgets what was queued for an unregistered project", async () => {
    const { gate } = makeGate({ running: 2 });
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" });
    await gate.admit({ projectId: "beta", workspace: null, taskId: "b" });

    gate.forgetProject("alpha");
    expect(gate.queue.list().map((e) => e.projectId)).toEqual(["beta"]);
  });

  it("reports what it measured, with the limits it measured against", async () => {
    const { gate } = makeGate({ running: 2, freeMemory: 3 * GIB });
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" });

    const snapshot = gate.snapshot();
    expect(snapshot).toMatchObject({
      running: 2,
      freeMemoryBytes: 3 * GIB,
      limits: LIMITS,
      memoryPaused: false,
    });
    expect(snapshot.entries).toHaveLength(1);
    expect(snapshot.entries[0]).toMatchObject({ projectId: "alpha", taskId: "a" });
    expect(Date.parse(snapshot.entries[0].enqueuedAt)).not.toBeNaN();
  });

  it("notifies on every change, so a reporter never has to poll to notice", async () => {
    const onChange = vi.fn();
    const gate = new AdmissionGate({
      limits: LIMITS,
      countRunning: async () => 2,
      freeMemory: () => 8 * GIB,
      start: async () => STARTED,
      onChange,
    });
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].entries).toHaveLength(1);
    gate.stop();
  });

  it("counts a failed measurement as nothing running rather than blocking everything", async () => {
    const gate = new AdmissionGate({
      limits: LIMITS,
      countRunning: async () => { throw new Error("children unreachable"); },
      freeMemory: () => 8 * GIB,
      start: async () => STARTED,
    });
    expect(await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" }))
      .toMatchObject({ admitted: true, position: 0 });
    gate.stop();
  });
});

describe("decideAdmission with a hold", () => {
  it("admits nothing while held, and says so before capacity or memory", () => {
    expect(decideAdmission({ running: 0, freeMemoryBytes: 8 * GIB, held: true }, LIMITS))
      .toEqual({ admit: false, reason: "held" });
    expect(decideAdmission({ running: 9, freeMemoryBytes: 10, held: true }, LIMITS))
      .toEqual({ admit: false, reason: "held" });
    expect(decideAdmission({ running: 0, freeMemoryBytes: 8 * GIB, held: false }, LIMITS)).toEqual({ admit: true });
  });
});

describe("boundHoldTtl", () => {
  it("defaults to a minute and keeps a hold between a second and five minutes", () => {
    expect(boundHoldTtl(undefined)).toBe(DEFAULT_HOLD_TTL_MS);
    expect(DEFAULT_HOLD_TTL_MS).toBe(60_000);
    expect(boundHoldTtl(10 * 60_000)).toBe(MAX_HOLD_TTL_MS);
    expect(MAX_HOLD_TTL_MS).toBe(5 * 60_000);
    expect(boundHoldTtl(5)).toBe(MIN_HOLD_TTL_MS);
    expect(boundHoldTtl(30_000)).toBe(30_000);
  });
});

describe("AdmissionGate hold", () => {
  function makeGate(running = 0) {
    const state = { running };
    const started: string[] = [];
    const gate = new AdmissionGate({
      limits: LIMITS,
      countRunning: async () => state.running,
      freeMemory: () => 8 * GIB,
      start: async (e) => { started.push(e.taskId); state.running++; return STARTED; },
      drainIntervalMs: 10_000,
    });
    return { gate, state, started };
  }

  it("queues every new request with the reason held, and says so in the snapshot", async () => {
    const { gate } = makeGate();
    gate.takeHold("desktop", "update");
    expect(await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" }))
      .toEqual({ admitted: false, position: 1, reason: "held" });
    const snapshot = gate.snapshot();
    expect(snapshot.held).toBe(true);
    expect(snapshot.memoryPaused).toBe(false);
    gate.stop();
  });

  it("drains nothing while held, and drains at once when released", async () => {
    const { gate, started } = makeGate();
    gate.takeHold("desktop", "update");
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" });
    expect(await gate.drain()).toBe(0);
    expect(started).toEqual([]);

    expect(gate.releaseHold("desktop")).toEqual({ ok: true, released: true });
    await vi.waitFor(() => expect(started).toEqual(["a"]));
    expect(gate.snapshot().held).toBe(false);
    gate.stop();
  });

  it("lets only its holder renew or release it, and names it to anyone else", () => {
    const { gate } = makeGate();
    const now = Date.now();
    const first = gate.takeHold("desktop", "update", 30_000, now);
    expect(first).toMatchObject({ ok: true, renewed: false, hold: { holder: "desktop", reason: "update" } });

    const other = gate.takeHold("someone-else", "x");
    expect(other).toMatchObject({ ok: false, heldBy: { holder: "desktop" } });
    expect(gate.releaseHold("someone-else")).toMatchObject({ ok: false, heldBy: { holder: "desktop" } });

    const renewed = gate.takeHold("desktop", "update", 60_000, now + 10_000);
    expect(renewed).toMatchObject({ ok: true, renewed: true });
    if (!first.ok || !renewed.ok) throw new Error("unreachable");
    expect(renewed.hold.since).toBe(first.hold.since);
    expect(renewed.hold.expiresAt).toBe(new Date(now + 70_000).toISOString());
    gate.stop();
  });

  it("releasing when nothing is held is not an error", () => {
    const { gate } = makeGate();
    expect(gate.releaseHold("desktop")).toEqual({ ok: true, released: false });
  });

  it("expires by itself, so a crashed holder cannot leave the machine paused", async () => {
    vi.useFakeTimers();
    try {
      const { gate, started } = makeGate();
      gate.takeHold("desktop", "update", 1_000);
      await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" });
      expect(started).toEqual([]);

      await vi.advanceTimersByTimeAsync(1_001);
      expect(gate.currentHold()).toBeNull();
      await vi.waitFor(() => expect(started).toEqual(["a"]));
      gate.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("watches a hold on a fixed beat, whatever length it asks for, and stops with it", () => {
    vi.useFakeTimers();
    try {
      const { gate } = makeGate();
      gate.takeHold("desktop", "update", 5 * 60_000);
      gate.takeHold("desktop", "update", 5 * 60_000);
      expect(vi.getTimerCount()).toBe(1);
      gate.releaseHold("desktop");
      expect(vi.getTimerCount()).toBe(0);

      gate.takeHold("desktop", "update", 2_500);
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(3_000);
      expect(vi.getTimerCount()).toBe(0);
      expect(gate.snapshot().held).toBe(false);
      gate.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts an admitted start until its server has answered", async () => {
    const { gate } = makeGate();
    const result = await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" });
    expect(result.admitted).toBe(true);
    // A hold taken now does not hide the run the gate has just let through.
    gate.takeHold("desktop", "update");
    expect(gate.startsInFlight()).toBe(1);
    result.settle!();
    result.settle!();
    expect(gate.startsInFlight()).toBe(0);
    gate.stop();
  });

  it("counts a queued entry being replayed until its start returns", async () => {
    let finish!: () => void;
    const gate = new AdmissionGate({
      limits: LIMITS,
      countRunning: async () => 0,
      freeMemory: () => 8 * GIB,
      start: () => new Promise<StartOutcome>((resolve) => { finish = () => resolve(STARTED); }),
      drainIntervalMs: 10_000,
    });
    gate.takeHold("desktop", "update");
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "a" });
    gate.releaseHold("desktop");
    await vi.waitFor(() => expect(gate.startsInFlight()).toBe(1));
    finish();
    await vi.waitFor(() => expect(gate.startsInFlight()).toBe(0));
    gate.stop();
  });

  it("tells its listener of every take, renewal and release", () => {
    const seen: Array<string | null> = [];
    const gate = new AdmissionGate({
      limits: LIMITS,
      countRunning: async () => 0,
      freeMemory: () => 8 * GIB,
      start: async () => STARTED,
      drainIntervalMs: 10_000,
      onHoldChange: (hold) => seen.push(hold ? hold.expiresAt : null),
    });
    const now = Date.now();
    gate.takeHold("desktop", "update", 30_000, now);
    gate.takeHold("desktop", "update", 60_000, now + 1_000);
    gate.takeHold("someone-else", "x");
    gate.releaseHold("desktop");
    expect(seen).toEqual([
      new Date(now + 30_000).toISOString(),
      new Date(now + 61_000).toISOString(),
      null,
    ]);
    gate.stop();
  });

  it("puts a held run back at the head of the queue, once, marked as a resume", async () => {
    const { gate, started } = makeGate();
    gate.takeHold("desktop", "update");
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "later" });
    const held = { projectId: "alpha", workspace: null, taskId: "loop", mode: "loop" as const };
    expect(gate.requeueHeld(held)).toBe(true);
    // Delivered again (a lost acknowledgment): still queued, and only once.
    expect(gate.requeueHeld(held)).toBe(true);
    const entries = gate.snapshot().entries;
    expect(entries.map((e) => e.taskId)).toEqual(["loop", "later"]);
    expect(entries[0]).toMatchObject({ resume: true, mode: "loop" });

    gate.releaseHold("desktop");
    await vi.waitFor(() => expect(started).toEqual(["loop", "later"]));
    gate.stop();
  });

  it("keeps a queued resume when the same task is asked for again", async () => {
    const { gate } = makeGate();
    gate.takeHold("desktop", "update");
    expect(gate.requeueHeld({ projectId: "alpha", workspace: null, taskId: "loop", mode: "loop" })).toBe(true);
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "loop" });
    expect(gate.snapshot().entries).toEqual([expect.objectContaining({ taskId: "loop", resume: true, mode: "loop" })]);
    gate.stop();
  });

  it("does not count a held run as queued while a fresh ask for its task is", async () => {
    const { gate } = makeGate();
    gate.takeHold("desktop", "update");
    await gate.admit({ projectId: "alpha", workspace: null, taskId: "loop" });
    expect(gate.requeueHeld({ projectId: "alpha", workspace: null, taskId: "loop", mode: "loop" })).toBe(false);
    expect(gate.snapshot().entries).toEqual([expect.not.objectContaining({ resume: true })]);
    gate.stop();
  });

  it("seals only for the holder of the hold in force, and the seal ends with that hold", () => {
    const { gate } = makeGate();
    expect(gate.seal("desktop")).toBe(false);
    gate.takeHold("other", "x");
    expect(gate.seal("desktop")).toBe(false);
    gate.releaseHold("other");
    gate.takeHold("desktop", "update");
    expect(gate.seal("desktop")).toBe(true);
    expect(gate.sealed).toBe(true);
    gate.unseal();
    expect(gate.sealed).toBe(false);
    gate.seal("desktop");
    gate.releaseHold("desktop");
    expect(gate.sealed).toBe(false);
    gate.stop();
  });

  it("puts handed-over entries first in their order, starts nothing until the restore ends, and keeps dropped ones", async () => {
    const { gate, started } = makeGate();
    const at = "2026-12-15T00:00:00.000Z";
    gate.beginRestore(
      [
        { projectId: "alpha", workspace: null, taskId: "loop", resume: true, mode: "loop", enqueuedAt: at },
        { projectId: "gone", workspace: null, taskId: "orphan", enqueuedAt: at },
        { projectId: "alpha", workspace: null, taskId: "queued", enqueuedAt: at },
      ],
      [{ projectId: "alpha", workspace: null, taskId: "old", enqueuedAt: at, droppedAt: at, status: 409, error: "refused" }],
    );
    // A request made meanwhile waits behind them.
    expect(await gate.admit({ projectId: "alpha", workspace: null, taskId: "late" })).toMatchObject({ admitted: false, reason: "held" });
    expect(await gate.drain()).toBe(0);
    expect(gate.snapshot().held).toBe(true);

    expect(gate.dropQueued((e) => e.projectId === "gone", "Its project did not come back.")).toBe(1);
    gate.endRestore();
    // Two sessions at most, filled in queue order.
    await vi.waitFor(() => expect(started).toEqual(["loop", "queued"]));
    const snapshot = gate.snapshot();
    expect(snapshot.entries.map((e) => e.taskId)).toEqual(["late"]);
    expect(snapshot.dropped.map((d) => [d.taskId, d.error])).toEqual([["old", "refused"], ["orphan", "Its project did not come back."]]);
    gate.stop();
  });

  it("forgets a resume its server discards, without recording it as dropped", async () => {
    const gate = new AdmissionGate({
      limits: LIMITS,
      countRunning: async () => 0,
      freeMemory: () => 8 * GIB,
      start: async () => ({ started: false, status: 410, error: "stopped", discard: true }),
      drainIntervalMs: 10_000,
    });
    gate.requeueHeld({ projectId: "alpha", workspace: null, taskId: "loop" });
    await gate.drain();
    const snapshot = gate.snapshot();
    expect(snapshot.entries).toEqual([]);
    expect(snapshot.dropped).toEqual([]);
    gate.stop();
  });
});
