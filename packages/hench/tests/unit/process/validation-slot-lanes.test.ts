/**
 * Lanes (rule 8 of the protocol in validation-slot.ts): `NDX_VALIDATION_SLOTS`
 * lets the host slot admit several validation runs at once.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  acquireValidationSlot,
  currentBootTimeMs,
  readValidationSlotHolder,
  reclaimIfStale,
  validationSlotCapacity,
  validationSlotLaneRoot,
  ValidationSlotAbortedError,
  VALIDATION_SLOT_DIR_ENV,
  VALIDATION_SLOT_DIRNAME,
  VALIDATION_SLOT_ENV,
  VALIDATION_SLOT_HOLDER_FILE,
  type ValidationSlotHolder,
  type ValidationSlotLease,
  type ValidationSlotWait,
} from "../../../src/process/validation-slot.js";
import { describeValidationSlotWait, runInValidationSlot } from "../../../src/process/validation-run.js";

let root: string;
let slotDir: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "hench-validation-lanes-"));
  slotDir = join(root, VALIDATION_SLOT_DIRNAME);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** A pid no process holds (see validation-slot.test.ts). */
const DEAD_PID = 2 ** 30;

const lane = (k: number): string => (k === 0 ? slotDir : join(slotDir, `lane-${k}`));

async function writeHolderIn(dir: string, record: Partial<ValidationSlotHolder>): Promise<string> {
  const raw = JSON.stringify({
    version: 1,
    token: "other-token",
    pid: DEAD_PID,
    child: null,
    startedAt: "2026-12-14T00:00:00.000Z",
    bootedAt: currentBootTimeMs(),
    projectDir: "/elsewhere",
    pidNamespace: null,
    outerPidNamespaces: [],
    ...record,
  });
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, VALIDATION_SLOT_HOLDER_FILE), raw, "utf-8");
  return raw;
}

async function readRaw(dir: string): Promise<string | null> {
  return readFile(join(dir, VALIDATION_SLOT_HOLDER_FILE), "utf-8").catch(() => null);
}

/** Acquire with `capacity`, collecting wait reports; `onWait` may act on them. */
function acquire(
  capacity: number | undefined,
  options: { onWait?: (w: ValidationSlotWait) => void; signal?: AbortSignal; env?: NodeJS.ProcessEnv; slotDir?: string } = {},
): Promise<ValidationSlotLease> {
  return acquireValidationSlot({
    slotDir: options.slotDir ?? slotDir,
    projectDir: "/proj",
    capacity,
    env: options.env ?? {},
    pollIntervalMs: 10,
    signal: options.signal ?? AbortSignal.timeout(10_000),
    onWait: options.onWait,
  });
}

describe("validationSlotCapacity", () => {
  it.each([[undefined], [""], ["  "]])("reads %j as 1 without a warning", (value) => {
    expect(validationSlotCapacity(value === undefined ? {} : { NDX_VALIDATION_SLOTS: value })).toEqual({ capacity: 1 });
  });

  it.each([["1", 1], ["3", 3], [" 3 ", 3], ["64", 64]])("reads %j as %i", (value, capacity) => {
    expect(validationSlotCapacity({ NDX_VALIDATION_SLOTS: value })).toEqual({ capacity });
  });

  it.each(["0", "-1", "2.5", "abc", "65", "1e1"])("reads %j as 1 with a warning naming the value", (value) => {
    const { capacity, warning } = validationSlotCapacity({ NDX_VALIDATION_SLOTS: value });
    expect(capacity).toBe(1);
    expect(warning).toContain(`NDX_VALIDATION_SLOTS="${value}"`);
    expect(warning).toContain("1 to 64");
  });
});

describe("lanes — one lane by default", () => {
  it.each([undefined, 1])("with capacity %j creates only the slot directory's holder.json", async (capacity) => {
    const lease = await acquire(capacity);
    expect(lease.slotDir).toBe(slotDir);
    const entries = (await readdir(slotDir)).filter((e) => !e.endsWith(".tmp"));
    expect(entries).toEqual([VALIDATION_SLOT_HOLDER_FILE]);
    await lease.release();
  });

  it("with capacity 1 waits for the one holder and reports the single-holder line", async () => {
    const first = await acquire(1);
    const waits: ValidationSlotWait[] = [];
    const second = await acquire(1, { onWait: (w) => { waits.push(w); void first.release(); } });
    expect(waits[0].capacity).toBe(1);
    expect(waits[0].holders).toHaveLength(1);
    expect(describeValidationSlotWait(waits[0])).toMatch(/^Waiting for the validation slot held by pid \d+ in \/proj since /);
    await second.release();
  });

  it("an invalid capacity is one lane", async () => {
    const first = await acquire(0);
    const waits: ValidationSlotWait[] = [];
    const second = await acquire(2.5, { onWait: (w) => { waits.push(w); void first.release(); } });
    expect(waits).toHaveLength(1);
    expect(existsSync(lane(1))).toBe(false);
    await second.release();
  });
});

describe("lanes — several at once", () => {
  it("three hold at once in lanes 0, 1 and 2; a fourth waits naming all three, then takes the lane released", async () => {
    const leases = [await acquire(3), await acquire(3), await acquire(3)];
    expect(leases.map((l) => l.slotDir)).toEqual([lane(0), lane(1), lane(2)]);
    for (const l of leases) expect((await readValidationSlotHolder(l.slotDir))?.token).toBe(l.token);

    const waits: ValidationSlotWait[] = [];
    const fourth = await acquire(3, {
      onWait: (w) => {
        waits.push(w);
        void leases[1].release();
      },
    });
    expect(waits).toHaveLength(1);
    expect(waits[0].capacity).toBe(3);
    expect(waits[0].holders.map((h) => [h.lane, h.holder.token, h.holderPath])).toEqual(
      leases.map((l, k) => [k, l.token, join(lane(k), VALIDATION_SLOT_HOLDER_FILE)]),
    );
    expect(waits[0].holder.token).toBe(leases[0].token);
    expect(fourth.slotDir).toBe(lane(1));

    const line = describeValidationSlotWait(waits[0]);
    expect(line).toMatch(/^Waiting for one of 3 validation slots, held by /);
    for (const k of [0, 1, 2]) expect(line).toContain(join(lane(k), VALIDATION_SLOT_HOLDER_FILE));

    await Promise.all([leases[0].release(), leases[2].release(), fourth.release()]);
    for (const k of [0, 1, 2]) expect(await readRaw(lane(k))).toBeNull();
  });

  it("a lease's childEnv exports its lane's directory, and recordChild writes there", async () => {
    const first = await acquire(2);
    const second = await acquire(2);
    expect(second.childEnv({})).toEqual({ [VALIDATION_SLOT_ENV]: second.token, [VALIDATION_SLOT_DIR_ENV]: lane(1) });
    await second.recordChild(4242, { group: true });
    expect((await readValidationSlotHolder(lane(1)))?.child).toEqual({ pid: 4242, group: true });
    expect((await readValidationSlotHolder(lane(0)))?.child).toBeNull();
    await Promise.all([first.release(), second.release()]);
  });

  it("a waiter reclaims a dead holder in a lane above 0", async () => {
    const first = await acquire(3);
    const second = await acquire(3);
    await writeHolderIn(lane(2), {});
    const waits: ValidationSlotWait[] = [];
    const third = await acquire(3, { onWait: (w) => waits.push(w) });
    expect(waits).toEqual([]);
    expect(third.slotDir).toBe(lane(2));
    expect((await readValidationSlotHolder(lane(2)))?.token).toBe(third.token);
    await Promise.all([first.release(), second.release(), third.release()]);
  });

  it("a pre-lanes holder in the slot directory fills lane 0 and is never shared", async () => {
    // A live holder written by a build without lanes: this process's pid, a
    // token this process holds as a lease, so it reads as live.
    const preLanes = await acquire(1);
    const raw = await readRaw(slotDir);
    const lease = await acquire(2);
    expect(lease.slotDir).toBe(lane(1));
    expect(await readRaw(slotDir)).toBe(raw);

    const controller = new AbortController();
    const error = await acquire(2, { signal: controller.signal, onWait: () => controller.abort() }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationSlotAbortedError);
    expect(await readRaw(slotDir)).toBe(raw);
    expect(JSON.parse(raw!).version).toBe(1);
    await Promise.all([preLanes.release(), lease.release()]);
  });
});

describe("lanes — nesting and lane directories", () => {
  it("a run nested under a lane holder nests without taking a lane", async () => {
    const first = await acquire(2);
    const holder = await acquire(2);
    expect(holder.slotDir).toBe(lane(1));
    const nested = await acquire(2, { env: holder.childEnv({}) });
    expect(nested.nested).toBe(true);
    expect(nested.slotDir).toBe(lane(1));
    expect(nested.token).toBe(holder.token);
    expect((await readdir(slotDir)).filter((e) => e.startsWith("lane-"))).toEqual(["lane-1"]);
    await nested.release();
    expect((await readValidationSlotHolder(lane(1)))?.token).toBe(holder.token);
    await Promise.all([first.release(), holder.release()]);
  });

  it("an acquirer handed a lane directory takes the parent's lanes", async () => {
    expect(validationSlotLaneRoot(lane(3))).toBe(slotDir);
    expect(validationSlotLaneRoot(join(slotDir, "lane-0"))).toBe(join(slotDir, "lane-0"));
    expect(validationSlotLaneRoot(slotDir)).toBe(slotDir);

    const lease = await acquire(2, { slotDir: lane(1) });
    expect(lease.slotDir).toBe(slotDir);
    expect(existsSync(join(lane(1), "lane-1"))).toBe(false);
    await lease.release();
  });

  it("a token whose lane holder died is ignored, and the acquire takes a lane of the parent", async () => {
    await writeHolderIn(lane(1), { token: "dead-token" });
    const lease = await acquire(2, {
      slotDir: lane(1),
      env: { [VALIDATION_SLOT_ENV]: "dead-token", [VALIDATION_SLOT_DIR_ENV]: lane(1) },
    });
    expect(lease.nested).toBe(false);
    expect(lease.slotDir).toBe(slotDir);
    await lease.release();
  });
});

describe("reclaimIfStale — every lane", () => {
  it("clears stale records in lane 0 and every existing lane directory, beyond any capacity", async () => {
    await writeHolderIn(lane(0), {});
    await writeHolderIn(lane(2), {});
    await writeHolderIn(lane(7), {});
    const live = await writeHolderIn(lane(1), { pid: process.ppid, token: "live" });
    await mkdir(join(slotDir, "lane-x"));
    await writeHolderIn(join(slotDir, "lane-0"), {});
    const errors: unknown[] = [];
    expect(await reclaimIfStale(slotDir, { env: {}, onError: (e) => errors.push(e) })).toBe(true);
    expect(errors).toEqual([]);
    for (const k of [0, 2, 7]) expect(await readRaw(lane(k))).toBeNull();
    expect(await readRaw(lane(1))).toBe(live);
    // Not lane directories: left alone.
    expect(await readRaw(join(slotDir, "lane-0"))).not.toBeNull();
  });

  it("handed a lane directory, checks the parent's lanes", async () => {
    await writeHolderIn(lane(0), {});
    await writeHolderIn(lane(3), {});
    expect(await reclaimIfStale(lane(3), { env: {} })).toBe(true);
    expect(await readRaw(lane(0))).toBeNull();
    expect(await readRaw(lane(3))).toBeNull();
  });
});

describe("runInValidationSlot — capacity from the environment", () => {
  it("takes lanes as NDX_VALIDATION_SLOTS says", async () => {
    const first = await acquire(2);
    const outcome = await runInValidationSlot(
      { slotDir, projectDir: "/proj", env: { NDX_VALIDATION_SLOTS: "2" }, signal: AbortSignal.timeout(10_000) },
      async (withSlot) => withSlot({ env: {} }).env[VALIDATION_SLOT_DIR_ENV],
    );
    expect(outcome).toMatchObject({ ok: true, value: lane(1) });
    await first.release();
  });

  it("warns once per process about an invalid value and runs with one lane", async () => {
    const warnings: string[] = [];
    const run = () =>
      runInValidationSlot(
        { slotDir, projectDir: "/proj", env: { NDX_VALIDATION_SLOTS: "lanes-test-invalid" }, onWarning: (w) => warnings.push(w) },
        async (withSlot) => withSlot({ env: {} }).env[VALIDATION_SLOT_DIR_ENV],
      );
    expect(await run()).toMatchObject({ ok: true, value: slotDir });
    expect(await run()).toMatchObject({ ok: true, value: slotDir });
    expect(warnings).toEqual([expect.stringContaining('NDX_VALIDATION_SLOTS="lanes-test-invalid"')]);
  });
});
