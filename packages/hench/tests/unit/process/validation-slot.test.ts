import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readlinkSync } from "node:fs";
import { chmod, mkdtemp, mkdir, readFile, symlink, unlink, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  acquireValidationSlot,
  currentBootTimeMs,
  OUTER_PID_NAMESPACES_ENV,
  parseValidationSlotHolder,
  readValidationSlotHolder,
  reclaimIfStale,
  ValidationSlotAbortedError,
  VALIDATION_SLOT_DIR_ENV,
  VALIDATION_SLOT_ENV,
  VALIDATION_SLOT_HOLDER_FILE,
  VALIDATION_SLOT_DIRNAME,
  VALIDATION_SLOT_RECLAIM_FILE,
  type ValidationSlotHolder,
  type ValidationSlotWait,
} from "../../../src/process/validation-slot.js";
import { removeTempDir } from "../../../../../tests/temp-dir.mjs";

const MODULE_URL = pathToFileURL(
  fileURLToPath(new URL("../../../src/process/validation-slot.ts", import.meta.url)),
).href;

let root: string;
let slotDir: string;
const spawned: ChildProcess[] = [];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "hench-validation-slot-"));
  slotDir = join(root, VALIDATION_SLOT_DIRNAME);
});

afterEach(async () => {
  for (const child of spawned.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  await removeTempDir(root);
});

/**
 * A pid no process holds: above Linux's pid_max, macOS's 99999 and any
 * Windows pid. A just-exited child's pid is not safe, because Windows hands
 * freed pids out again quickly under load.
 */
function deadPid(): number {
  return 2 ** 30;
}

/** Bounds an acquire that must not wait, so a regression fails instead of hanging the suite. */
function bounded(): AbortSignal {
  return AbortSignal.timeout(10_000);
}

/** A child that runs until killed; its own process group on POSIX. */
function liveChild(): ChildProcess {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    stdio: "ignore",
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  spawned.push(child);
  return child;
}

async function writeHolder(record: Partial<ValidationSlotHolder>): Promise<string> {
  const full: ValidationSlotHolder = {
    version: 1,
    token: "stale-token",
    pid: deadPid(),
    child: null,
    startedAt: "2026-11-12T00:00:00.000Z",
    bootedAt: currentBootTimeMs(),
    projectDir: "/elsewhere",
    pidNamespace: null,
    outerPidNamespaces: [],
    ...record,
  };
  const raw = JSON.stringify(full);
  await mkdir(slotDir, { recursive: true });
  await writeFile(join(slotDir, VALIDATION_SLOT_HOLDER_FILE), raw, "utf-8");
  return raw;
}

async function holderRaw(): Promise<string | null> {
  try {
    return await readFile(join(slotDir, VALIDATION_SLOT_HOLDER_FILE), "utf-8");
  } catch {
    return null;
  }
}

/** Wait until the slot is reported busy, then abort; resolves to what was reported. */
async function waitThenAbort(): Promise<{ waits: ValidationSlotWait[]; error: unknown }> {
  const controller = new AbortController();
  const waits: ValidationSlotWait[] = [];
  const error = await acquireValidationSlot({
    slotDir,
    projectDir: "/here",
    env: {},
    signal: controller.signal,
    pollIntervalMs: 10,
    onWait: (wait) => {
      waits.push(wait);
      controller.abort();
    },
  }).then(
    () => undefined,
    (err: unknown) => err,
  );
  return { waits, error };
}

describe("acquireValidationSlot — holding and releasing", () => {
  it("writes a holder record naming pid, project, start time and token, and release removes it", async () => {
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {}, now: () => 5 });
    expect(lease.nested).toBe(false);
    expect(lease.queueWaitMs).toBe(0);

    const holder = await readValidationSlotHolder(slotDir);
    expect(holder).toMatchObject({ version: 1, pid: process.pid, projectDir: "/proj", token: lease.token, child: null });
    expect(Number.isNaN(Date.parse(holder!.startedAt))).toBe(false);

    await lease.release();
    expect(await holderRaw()).toBeNull();
    await lease.release(); // idempotent
  });

  it("records the launched child, as a pid or a process group", async () => {
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {} });
    await lease.recordChild(4242, { group: true });
    expect((await readValidationSlotHolder(slotDir))?.child).toEqual({ pid: 4242, group: true });
    await lease.recordChild(4343);
    expect((await readValidationSlotHolder(slotDir))?.child).toEqual({ pid: 4343, group: false });
    await lease.release();
  });

  it("release removes only the holder's own record", async () => {
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {} });
    const other = await writeHolder({ token: "someone-else", pid: process.pid });
    await lease.release();
    expect(await holderRaw()).toBe(other);
  });

  it("childEnv exports the token as NDX_VALIDATION_SLOT and the slot directory as NDX_VALIDATION_SLOT_DIR", async () => {
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {} });
    expect(lease.childEnv({ PATH: "/bin" })).toEqual({
      PATH: "/bin",
      [VALIDATION_SLOT_ENV]: lease.token,
      [VALIDATION_SLOT_DIR_ENV]: slotDir,
    });
    await lease.release();
  });
});

describe("acquireValidationSlot — contention in one process", () => {
  it("waits while held, reports the holder, then acquires after release with the queue wait", async () => {
    const first = await acquireValidationSlot({ slotDir, projectDir: "/first", env: {} });
    let clock = 1_000;
    const waits: ValidationSlotWait[] = [];
    const second = await acquireValidationSlot({
      slotDir,
      projectDir: "/second",
      env: {},
      pollIntervalMs: 10,
      now: () => clock,
      onWait: (wait) => {
        waits.push(wait);
        // Still the first holder's record while the second waits.
        clock = 1_750;
        void first.release();
      },
    });

    expect(waits).toHaveLength(1);
    expect(waits[0].holder).toMatchObject({ pid: process.pid, projectDir: "/first", token: first.token });
    expect(waits[0].holderAlive).toBe(true);
    expect(waits[0].holderPath).toBe(join(slotDir, VALIDATION_SLOT_HOLDER_FILE));
    expect(second.token).not.toBe(first.token);
    expect(second.queueWaitMs).toBe(750);
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(second.token);
    await second.release();
  });

  it("reports once at first and again only after the report interval", async () => {
    const first = await acquireValidationSlot({ slotDir, projectDir: "/first", env: {} });
    let clock = 0;
    const reported: number[] = [];
    let clockReads = 0;
    const second = await acquireValidationSlot({
      slotDir,
      projectDir: "/second",
      env: {},
      pollIntervalMs: 10,
      reportIntervalMs: 500,
      // Each clock read advances 100 ms, so reports must skip polls.
      now: () => {
        clockReads++;
        return (clock += 100);
      },
      onWait: (wait) => {
        reported.push(wait.waitedMs);
        if (reported.length === 3) void first.release();
      },
    });

    expect(reported).toHaveLength(3);
    for (let i = 1; i < reported.length; i++) {
      expect(reported[i] - reported[i - 1]).toBeGreaterThanOrEqual(500);
    }
    // More polls happened than reports: the interval, not the poll, paces them.
    expect(clockReads).toBeGreaterThan(reported.length * 2);
    await second.release();
  });
});

describe("acquireValidationSlot — stale recovery", () => {
  it("reclaims a record whose holder is dead and has no child", async () => {
    await writeHolder({});
    const waits: ValidationSlotWait[] = [];
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {}, signal: bounded(), onWait: (w) => waits.push(w) });
    expect(waits).toEqual([]);
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);
    await lease.release();
  });

  it("reclaims a record whose holder and recorded child are both dead", async () => {
    await writeHolder({ child: { pid: deadPid(), group: false } });
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {}, signal: bounded(), onWait: () => {
      throw new Error("should not wait");
    } });
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);
    await lease.release();
  });

  it("reclaims a record written before a reboot, even when its pids are now in use", async () => {
    // After a crash and reboot the old pid can belong to an unrelated live
    // process; the record must not hold the slot forever.
    const live = liveChild();
    await writeHolder({
      pid: process.pid,
      child: { pid: live.pid!, group: false },
      bootedAt: currentBootTimeMs() - 24 * 60 * 60_000,
    });
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {}, signal: bounded(), onWait: () => {
      throw new Error("a record from a previous boot must not be waited on");
    } });
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);
    await lease.release();
  });

  it("records this boot's time in the holder record", async () => {
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {} });
    const holder = await readValidationSlotHolder(slotDir);
    // Two readings of one boot agree to well within the five-minute tolerance.
    expect(Math.abs(holder!.bootedAt - currentBootTimeMs())).toBeLessThan(60_000);
    await lease.release();
  });

  it("reclaims a record that does not parse", async () => {
    await mkdir(slotDir, { recursive: true });
    await writeFile(join(slotDir, VALIDATION_SLOT_HOLDER_FILE), "{not json", "utf-8");
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {}, signal: bounded() });
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);
    await lease.release();
  });

  // A newer build's record: this build cannot parse it, but must not take the
  // slot from its live holder (rule 5).
  it.each([
    ["another protocol version", { version: 2 }],
    ["a field shape this build does not know", { child: "running" }],
  ])("waits on a record of %s whose holder is alive", async (_name, fields) => {
    const holder = liveChild();
    const raw = await writeHolder({ pid: holder.pid!, ...(fields as Partial<ValidationSlotHolder>) });
    expect(parseValidationSlotHolder(raw)).toBeNull();
    const { waits, error } = await waitThenAbort();
    expect(error).toBeInstanceOf(ValidationSlotAbortedError);
    expect(waits[0]).toMatchObject({ holderAlive: true, holder: { pid: holder.pid, projectDir: "/elsewhere" } });
    expect(await holderRaw()).toBe(raw);
  });

  it("reclaims a record of another protocol version whose holder is dead", async () => {
    await writeHolder({ version: 2 });
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {}, signal: bounded(), onWait: () => {
      throw new Error("a dead holder's record must not be waited on");
    } });
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);
    await lease.release();
  });

  it("reclaims a record of another protocol version written before a reboot, even when its pid is in use", async () => {
    await writeHolder({ version: 2, pid: liveChild().pid!, bootedAt: currentBootTimeMs() - 24 * 60 * 60_000 });
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {}, signal: bounded(), onWait: () => {
      throw new Error("a record from a previous boot must not be waited on");
    } });
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);
    await lease.release();
  });

  it("reclaims a record that names no holder pid", async () => {
    await mkdir(slotDir, { recursive: true });
    await writeFile(join(slotDir, VALIDATION_SLOT_HOLDER_FILE), JSON.stringify({ version: 2, token: "t" }), "utf-8");
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {}, signal: bounded() });
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);
    await lease.release();
  });

  it("nests on the token of a live holder of another protocol version", async () => {
    const raw = await writeHolder({ version: 2, pid: liveChild().pid!, token: "newer-build" });
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: { [VALIDATION_SLOT_ENV]: "newer-build" } });
    expect(lease.nested).toBe(true);
    expect(await holderRaw()).toBe(raw);
  });

  it("does not reclaim a record whose holder is dead but whose test child is alive", async () => {
    const child = liveChild();
    const raw = await writeHolder({ child: { pid: child.pid!, group: false } });
    const { waits, error } = await waitThenAbort();
    expect(error).toBeInstanceOf(ValidationSlotAbortedError);
    expect(waits).toHaveLength(1);
    expect(waits[0].holderAlive).toBe(false);
    expect(await holderRaw()).toBe(raw);
  });

  it.skipIf(process.platform === "win32")("does not reclaim while a recorded process group is alive", async () => {
    const child = liveChild();
    const raw = await writeHolder({ child: { pid: child.pid!, group: true } });
    const { error } = await waitThenAbort();
    expect(error).toBeInstanceOf(ValidationSlotAbortedError);
    expect(await holderRaw()).toBe(raw);
  });
});

describe("acquireValidationSlot — this process's own pid (rule 5a)", () => {
  // A pid the OS reused for this process: the leftover names a live pid (ours)
  // with a token this process never held.

  it("reclaims at once a record naming this pid with a token this process does not hold", async () => {
    await writeHolder({ pid: process.pid, token: "previous-owner", child: { pid: deadPid(), group: false } });
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {}, signal: bounded(), onWait: () => {
      throw new Error("a leftover under this process's pid must not be waited on");
    } });
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);
    await lease.release();
  });

  it("still waits on such a record while its recorded test child runs, reporting its holder as exited", async () => {
    const live = liveChild();
    const raw = await writeHolder({ pid: process.pid, token: "previous-owner", child: { pid: live.pid!, group: false } });
    const { waits, error } = await waitThenAbort();
    expect(error).toBeInstanceOf(ValidationSlotAbortedError);
    expect(waits[0].holderAlive).toBe(false);
    expect(await holderRaw()).toBe(raw);
  });

  it("still waits on a record naming this pid with one of its live lease tokens, and nests with that token", async () => {
    const outer = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {} });
    const before = await holderRaw();

    const { waits, error } = await waitThenAbort();
    expect(error).toBeInstanceOf(ValidationSlotAbortedError);
    expect(waits[0].holder).toMatchObject({ pid: process.pid, token: outer.token });

    const inner = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: outer.childEnv({}) });
    expect(inner.nested).toBe(true);
    expect(await holderRaw()).toBe(before);
    await outer.release();
  });

  it("does not nest on a token whose record names this pid but is no longer live here", async () => {
    await writeHolder({ pid: process.pid, token: "previous-owner" });
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: { [VALIDATION_SLOT_ENV]: "previous-owner" }, signal: bounded() });
    expect(lease.nested).toBe(false);
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);
    await lease.release();
  });

  it("clears a reclaim.lock naming this pid with a token this process does not hold", async () => {
    await writeHolder({});
    const lockPath = join(slotDir, VALIDATION_SLOT_RECLAIM_FILE);
    await writeFile(
      lockPath,
      JSON.stringify({ pid: process.pid, token: "previous-reclaimer", startedAt: "2026-11-12T00:00:00.000Z" }),
      "utf-8",
    );
    const lease = await acquireValidationSlot({
      slotDir,
      projectDir: "/proj",
      env: {},
      pollIntervalMs: 10,
      signal: bounded(),
    });
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);
    await expect(access(lockPath)).rejects.toThrow();
    await lease.release();
  });
});

describe("acquireValidationSlot — nesting", () => {
  it("a token for the live holder of this slot returns nested without taking or releasing", async () => {
    const outer = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {} });
    const before = await holderRaw();
    const inner = await acquireValidationSlot({
      slotDir,
      projectDir: "/proj",
      env: outer.childEnv({}),
      onWait: () => {
        throw new Error("a nested acquire must not wait");
      },
    });
    expect(inner).toMatchObject({ nested: true, token: outer.token, queueWaitMs: 0 });
    await inner.recordChild(4242);
    await inner.release();
    expect(await holderRaw()).toBe(before);
    await outer.release();
    expect(await holderRaw()).toBeNull();
  });

  it("ignores a token whose holder is dead", async () => {
    await writeHolder({ token: "dead-holder" });
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: { [VALIDATION_SLOT_ENV]: "dead-holder" }, signal: bounded() });
    expect(lease.nested).toBe(false);
    expect(lease.token).not.toBe("dead-holder");
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);
    await lease.release();
  });

  it("ignores a token for a different slot directory when no directory is inherited", async () => {
    const otherDir = join(root, "other-slot");
    const outer = await acquireValidationSlot({ slotDir: otherDir, projectDir: "/proj", env: {} });
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: { [VALIDATION_SLOT_ENV]: outer.token }, signal: bounded() });
    expect(lease.nested).toBe(false);
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);
    await lease.release();
    await outer.release();
  });

  it("nests in the inherited NDX_VALIDATION_SLOT_DIR even when its own directory resolves differently", async () => {
    // The parent resolved one host directory; this child resolves another
    // (its hostname changed, say). It must nest, not wait on its parent.
    const parentDir = join(root, "parent-host");
    const outer = await acquireValidationSlot({ slotDir: parentDir, projectDir: "/proj", env: {} });
    const before = await readFile(join(parentDir, VALIDATION_SLOT_HOLDER_FILE), "utf-8");
    const inner = await acquireValidationSlot({
      slotDir,
      projectDir: "/proj",
      env: outer.childEnv({}),
      signal: bounded(),
      onWait: () => {
        throw new Error("a nested acquire must not wait");
      },
    });
    expect(inner).toMatchObject({ nested: true, token: outer.token, slotDir: parentDir, queueWaitMs: 0 });
    expect(inner.childEnv({})).toEqual(outer.childEnv({}));
    expect(await holderRaw()).toBeNull();
    await inner.release();
    expect(await readFile(join(parentDir, VALIDATION_SLOT_HOLDER_FILE), "utf-8")).toBe(before);
    await outer.release();
  });

  it("takes its own directory's slot when the inherited directory's holder is dead", async () => {
    const parentDir = join(root, "parent-host");
    await mkdir(parentDir, { recursive: true });
    await writeFile(
      join(parentDir, VALIDATION_SLOT_HOLDER_FILE),
      JSON.stringify({ version: 1, token: "dead-parent", pid: deadPid(), child: null, startedAt: "2026-11-12T00:00:00.000Z", bootedAt: currentBootTimeMs(), projectDir: "/proj" }),
      "utf-8",
    );
    const lease = await acquireValidationSlot({
      slotDir,
      projectDir: "/proj",
      env: { [VALIDATION_SLOT_ENV]: "dead-parent", [VALIDATION_SLOT_DIR_ENV]: parentDir },
      signal: bounded(),
    });
    expect(lease).toMatchObject({ nested: false, slotDir });
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);
    await lease.release();
  });

  it("ignores an inherited directory that is not absolute", async () => {
    const outer = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {} });
    const inner = await acquireValidationSlot({
      slotDir,
      projectDir: "/proj",
      env: { [VALIDATION_SLOT_ENV]: outer.token, [VALIDATION_SLOT_DIR_ENV]: "relative/slot" },
      signal: bounded(),
    });
    expect(inner).toMatchObject({ nested: true, slotDir });
    await outer.release();
  });
});

/**
 * Rule 4a against a fake `/proc`: `self/ns/pid` and `<n>/ns/pid` are symlinks
 * naming a namespace, `<n>/status` carries `NSpid`/`NSpgid`. The namespaces:
 * OUTER encloses INNER (a bubblewrap sandbox) and SIBLING (another one).
 * Symlinks need administrator rights on Windows, which has no namespaces anyway.
 */
describe.skipIf(process.platform === "win32")("acquireValidationSlot — PID namespaces (rule 4a)", () => {
  const OUTER = "pid:[4026531836]";
  const INNER = "pid:[4026532001]";
  const SIBLING = "pid:[4026532002]";
  let proc: string;

  beforeEach(async () => {
    proc = join(root, "proc");
    await mkdir(join(proc, "self", "ns"), { recursive: true });
  });

  async function setOwnNamespace(ns: string): Promise<void> {
    await symlink(ns, join(proc, "self", "ns", "pid"));
  }

  /** A process `entry` visible in the fake /proc, nested in `ns`, with `pid`/`pgid` there. */
  async function addProcess(entry: number, ns: string, pid: number, pgid = pid): Promise<void> {
    await mkdir(join(proc, String(entry), "ns"), { recursive: true });
    await symlink(ns, join(proc, String(entry), "ns", "pid"));
    await writeFile(join(proc, String(entry), "status"), `Name:\tnode\nNSpid:\t${entry}\t${pid}\nNSpgid:\t${entry}\t${pgid}\n`);
  }

  /** A process `entry` in the reader's own namespace `ns`: a single `NSpid` entry. */
  async function addOwnNamespaceProcess(entry: number, ns: string): Promise<void> {
    await mkdir(join(proc, String(entry), "ns"), { recursive: true });
    await symlink(ns, join(proc, String(entry), "ns", "pid"));
    await writeFile(join(proc, String(entry), "status"), `Name:\tnode\nNSpid:\t${entry}\nNSpgid:\t${entry}\n`);
  }

  function waitThenAbortIn(env: NodeJS.ProcessEnv): Promise<{ waits: ValidationSlotWait[]; error: unknown }> {
    const controller = new AbortController();
    const waits: ValidationSlotWait[] = [];
    return acquireValidationSlot({
      slotDir,
      projectDir: "/here",
      env,
      procRoot: proc,
      signal: controller.signal,
      pollIntervalMs: 10,
      onWait: (wait) => {
        waits.push(wait);
        controller.abort();
      },
    }).then(
      () => ({ waits, error: undefined }),
      (error: unknown) => ({ waits, error }),
    );
  }

  const inside = { [OUTER_PID_NAMESPACES_ENV]: OUTER };

  it("records the writer's namespace and the enclosing ones", async () => {
    await setOwnNamespace(INNER);
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: inside, procRoot: proc });
    expect(await readValidationSlotHolder(slotDir)).toMatchObject({ pidNamespace: INNER, outerPidNamespaces: [OUTER] });
    await lease.release();
  });

  it("reads a record without namespace fields as written in no known namespace", async () => {
    const record = {
      version: 1, token: "t", pid: 4242, child: null, startedAt: "x", bootedAt: currentBootTimeMs(), projectDir: "/p",
    };
    expect(parseValidationSlotHolder(JSON.stringify(record))).toMatchObject({ pidNamespace: null, outerPidNamespaces: [] });
    expect(parseValidationSlotHolder(JSON.stringify({ ...record, pidNamespace: 7 }))).toBeNull();
  });

  it("inside a sandbox, nests on the token of a holder outside it, whose pid it cannot see", async () => {
    await setOwnNamespace(INNER);
    const raw = await writeHolder({ token: "gate", pidNamespace: OUTER });
    const lease = await acquireValidationSlot({
      slotDir,
      projectDir: "/proj",
      env: { ...inside, [VALIDATION_SLOT_ENV]: "gate" },
      procRoot: proc,
      onWait: () => {
        throw new Error("a nested acquire must not wait");
      },
    });
    expect(lease).toMatchObject({ nested: true, token: "gate" });
    await lease.release();
    expect(await holderRaw()).toBe(raw);
  });

  it("inside a sandbox, waits for a holder outside it and never reclaims its record", async () => {
    await setOwnNamespace(INNER);
    const raw = await writeHolder({ pidNamespace: OUTER });
    const { waits, error } = await waitThenAbortIn(inside);
    expect(error).toBeInstanceOf(ValidationSlotAbortedError);
    expect(waits[0].holderAlive).toBe(true);
    expect(await holderRaw()).toBe(raw);
  });

  it("waits for a holder in a sibling sandbox", async () => {
    await setOwnNamespace(INNER);
    const raw = await writeHolder({ pidNamespace: SIBLING, outerPidNamespaces: [OUTER] });
    const { error } = await waitThenAbortIn(inside);
    expect(error).toBeInstanceOf(ValidationSlotAbortedError);
    expect(await holderRaw()).toBe(raw);
  });

  it("outside a sandbox, waits for a holder inside it that is still running", async () => {
    await setOwnNamespace(OUTER);
    await addProcess(9001, INNER, 3);
    const raw = await writeHolder({ pid: 3, pidNamespace: INNER, outerPidNamespaces: [OUTER] });
    const { waits, error } = await waitThenAbortIn({});
    expect(error).toBeInstanceOf(ValidationSlotAbortedError);
    expect(waits[0].holderAlive).toBe(true);
    expect(await holderRaw()).toBe(raw);
  });

  it("outside a sandbox, reclaims the record of a holder inside it that has gone", async () => {
    await setOwnNamespace(OUTER);
    // The sandbox still runs something, but not the holder.
    await addProcess(9001, INNER, 2);
    await writeHolder({ pid: 3, pidNamespace: INNER, outerPidNamespaces: [OUTER] });
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {}, procRoot: proc });
    expect(lease.nested).toBe(false);
    await lease.release();
  });

  it("outside a sandbox, keeps a record whose holder is gone but whose child group still runs inside it", async () => {
    await setOwnNamespace(OUTER);
    await addProcess(9002, INNER, 7, 5);
    const raw = await writeHolder({
      pid: 3, child: { pid: 5, group: true }, pidNamespace: INNER, outerPidNamespaces: [OUTER],
    });
    const { waits, error } = await waitThenAbortIn({});
    expect(error).toBeInstanceOf(ValidationSlotAbortedError);
    expect(waits[0].holderAlive).toBe(false);
    expect(await holderRaw()).toBe(raw);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "outside a sandbox, counts a nested process it cannot inspect as the holder",
    async () => {
      await setOwnNamespace(OUTER);
      await addProcess(9003, INNER, 2);
      // status stays readable (two NSpid entries); ns/pid refuses, as ptrace access does.
      await chmod(join(proc, "9003", "ns"), 0o000);
      try {
        const raw = await writeHolder({ pid: 3, pidNamespace: INNER, outerPidNamespaces: [OUTER] });
        const { error } = await waitThenAbortIn({});
        expect(error).toBeInstanceOf(ValidationSlotAbortedError);
        expect(await holderRaw()).toBe(raw);
      } finally {
        await chmod(join(proc, "9003", "ns"), 0o755);
      }
    },
  );

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "outside a sandbox, reclaims a gone holder's record despite an uninspectable process in its own namespace",
    async () => {
      await setOwnNamespace(OUTER);
      await addOwnNamespaceProcess(9005, OUTER);
      await chmod(join(proc, "9005", "ns"), 0o000);
      try {
        await writeHolder({ pid: 3, pidNamespace: INNER, outerPidNamespaces: [OUTER] });
        const lease = await acquireValidationSlot({
          slotDir, projectDir: "/proj", env: {}, procRoot: proc, signal: AbortSignal.timeout(10_000),
        });
        expect(lease.nested).toBe(false);
        await lease.release();
      } finally {
        await chmod(join(proc, "9005", "ns"), 0o755);
      }
    },
  );

  // The real /proc: root's daemons and kernel threads refuse a non-root
  // reader their ns/pid. They cannot be this user's sandbox, so they must not
  // keep a gone sandbox's record alive forever.
  it.runIf(process.platform === "linux" && process.getuid?.() !== 0 && existsSync("/proc/self/ns/pid"))(
    "on a real /proc, reclaims a gone sandbox's record despite other users' unreadable processes",
    async () => {
      const own = readlinkSync("/proc/self/ns/pid");
      await writeHolder({ pid: 3, pidNamespace: "pid:[1]", outerPidNamespaces: [own] });
      const lease = await acquireValidationSlot({
        slotDir, projectDir: "/proj", env: {}, pollIntervalMs: 10, signal: AbortSignal.timeout(10_000),
      });
      expect(lease.nested).toBe(false);
      await lease.release();
    },
  );

  it("judges a reclaim lock left from inside a sandbox by the same rule", async () => {
    await setOwnNamespace(OUTER);
    await addProcess(9004, INNER, 4);
    await writeHolder({});
    const lock = JSON.stringify({ pid: 4, token: "l", startedAt: "x", pidNamespace: INNER, outerPidNamespaces: [OUTER] });
    await writeFile(join(slotDir, "reclaim.lock"), lock);
    // A stale holder behind a lock is waited out without a report, so the wait ends on a timer.
    const error = await acquireValidationSlot({
      slotDir, projectDir: "/here", env: {}, procRoot: proc, pollIntervalMs: 10, signal: AbortSignal.timeout(300),
    }).then(() => undefined, (err: unknown) => err);
    // The live reclaimer is waited out, never cleared.
    expect(error).toBeInstanceOf(ValidationSlotAbortedError);
    expect(await readFile(join(slotDir, "reclaim.lock"), "utf-8")).toBe(lock);
  });

  describe("reclaimIfStale from the host", () => {
    it("clears a dead sibling sandbox's record that a contender in another sandbox would wait on", async () => {
      // The holder's sandbox (SIBLING) was killed; nothing runs in it now.
      const raw = await writeHolder({ pid: 3, pidNamespace: SIBLING, outerPidNamespaces: [OUTER] });
      await setOwnNamespace(INNER);
      const { error } = await waitThenAbortIn(inside);
      expect(error).toBeInstanceOf(ValidationSlotAbortedError);
      expect(await holderRaw()).toBe(raw);

      await unlink(join(proc, "self", "ns", "pid"));
      await setOwnNamespace(OUTER);
      const errors: unknown[] = [];
      expect(await reclaimIfStale(slotDir, { env: {}, procRoot: proc, onError: (e) => errors.push(e) })).toBe(true);
      expect(existsSync(join(slotDir, VALIDATION_SLOT_HOLDER_FILE))).toBe(false);
      expect(existsSync(join(slotDir, VALIDATION_SLOT_RECLAIM_FILE))).toBe(false);
      expect(errors).toEqual([]);
    });

    it("leaves a live sandboxed holder's record alone", async () => {
      await setOwnNamespace(OUTER);
      await addProcess(9001, SIBLING, 3);
      const raw = await writeHolder({ pid: 3, pidNamespace: SIBLING, outerPidNamespaces: [OUTER] });
      expect(await reclaimIfStale(slotDir, { env: {}, procRoot: proc })).toBe(false);
      expect(await holderRaw()).toBe(raw);
    });

    it("does not wait for another live reclaimer, and leaves its lock and the record", async () => {
      await setOwnNamespace(OUTER);
      await addProcess(9004, INNER, 4);
      const raw = await writeHolder({});
      const lock = JSON.stringify({ pid: 4, token: "l", startedAt: "x", pidNamespace: INNER, outerPidNamespaces: [OUTER] });
      await writeFile(join(slotDir, VALIDATION_SLOT_RECLAIM_FILE), lock);
      expect(await reclaimIfStale(slotDir, { env: {}, procRoot: proc })).toBe(false);
      expect(await holderRaw()).toBe(raw);
      expect(await readFile(join(slotDir, VALIDATION_SLOT_RECLAIM_FILE), "utf-8")).toBe(lock);
    });

    it("does nothing, and creates nothing, when the slot directory does not exist", async () => {
      await setOwnNamespace(OUTER);
      expect(await reclaimIfStale(slotDir, { env: {}, procRoot: proc })).toBe(false);
      expect(existsSync(slotDir)).toBe(false);
    });

    it("reports a failure to onError instead of throwing", async () => {
      await setOwnNamespace(OUTER);
      await mkdir(join(slotDir, VALIDATION_SLOT_HOLDER_FILE), { recursive: true });
      const errors: unknown[] = [];
      expect(await reclaimIfStale(slotDir, { env: {}, procRoot: proc, onError: (e) => errors.push(e) })).toBe(false);
      expect(errors).toHaveLength(1);
    });
  });
});

describe("acquireValidationSlot — abort", () => {
  it("stops a wait at once on abort, without waiting out the poll interval, and reports the queue wait", async () => {
    const holder = await acquireValidationSlot({ slotDir, projectDir: "/first", env: {} });
    const controller = new AbortController();
    let clock = 0;
    // Timers never fire: only the abort can end the poll's sleep.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let error: unknown;
    try {
      error = await acquireValidationSlot({
        slotDir,
        projectDir: "/second",
        env: {},
        signal: controller.signal,
        pollIntervalMs: 10_000,
        now: () => clock,
        onWait: () => {
          clock = 320;
          controller.abort(new Error("Ctrl-C"));
        },
      }).then(() => undefined, (err: unknown) => err);
    } finally {
      vi.useRealTimers();
    }
    expect(error).toBeInstanceOf(ValidationSlotAbortedError);
    expect((error as ValidationSlotAbortedError).queueWaitMs).toBe(320);
    expect((error as Error).cause).toEqual(new Error("Ctrl-C"));
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(holder.token);
    await holder.release();
  });

  it("an already-aborted signal never takes a held slot", async () => {
    const holder = await acquireValidationSlot({ slotDir, projectDir: "/first", env: {} });
    const error = await acquireValidationSlot({
      slotDir,
      projectDir: "/second",
      env: {},
      signal: AbortSignal.abort(),
    }).then(() => undefined, (err: unknown) => err);
    expect(error).toBeInstanceOf(ValidationSlotAbortedError);
    await holder.release();
  });
});

// ---------------------------------------------------------------------------
// Two real processes
// ---------------------------------------------------------------------------

/**
 * A child that takes the slot, prints `waiting` / `acquired`, and releases
 * when a line arrives on stdin. It loads the module with Node's type
 * stripping, which is why validation-slot.ts imports only node: builtins.
 */
const CONTENDER = `
const { acquireValidationSlot } = await import(process.env.SLOT_MODULE_URL);
const lease = await acquireValidationSlot({
  slotDir: process.env.SLOT_DIR,
  projectDir: process.env.SLOT_PROJECT,
  env: {},
  pollIntervalMs: 20,
  onWait: (w) => console.log("waiting " + w.holder.pid),
});
console.log("acquired " + process.pid);
process.stdin.once("data", async () => {
  await lease.release();
  console.log("released");
  process.exit(0);
});
`;

interface Contender {
  child: ChildProcess;
  lines: string[];
  next(prefix: string): Promise<string>;
}

function startContender(project: string): Contender {
  const child = spawn(
    process.execPath,
    ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", CONTENDER],
    {
      env: { ...process.env, SLOT_MODULE_URL: MODULE_URL, SLOT_DIR: slotDir, SLOT_PROJECT: project },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  spawned.push(child);
  const lines: string[] = [];
  const waiters: Array<{ prefix: string; resolve: (line: string) => void }> = [];
  let buffer = "";
  let stderr = "";
  child.stderr!.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  child.stdout!.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      lines.push(line);
      for (const waiter of waiters.splice(0)) {
        if (line.startsWith(waiter.prefix)) waiter.resolve(line);
        else waiters.push(waiter);
      }
    }
  });
  return {
    child,
    lines,
    next: (prefix) =>
      new Promise((resolve, reject) => {
        const seen = lines.find((l) => l.startsWith(prefix));
        if (seen) return resolve(seen);
        waiters.push({ prefix, resolve });
        child.once("exit", (code) => reject(new Error(`contender exited (${code}) before "${prefix}": ${stderr}`)));
      }),
  };
}

const stripTypes = Number(process.versions.node.split(".")[0]) > 22 ||
  Number(process.versions.node.split(".")[1]) >= 6;

describe("acquireValidationSlot — two processes", () => {
  it.skipIf(!stripTypes)("never holds the slot in both; the second waits, then acquires after release", async () => {
    const first = startContender("/first");
    await first.next("acquired");
    expect((await readValidationSlotHolder(slotDir))?.pid).toBe(first.child.pid);

    const second = startContender("/second");
    expect(await second.next("waiting")).toBe(`waiting ${first.child.pid}`);
    // The second is queued, and the slot is still the first's.
    expect(second.lines.some((l) => l.startsWith("acquired"))).toBe(false);
    expect((await readValidationSlotHolder(slotDir))?.pid).toBe(first.child.pid);

    first.child.stdin!.write("release\n");
    await first.next("released");
    expect(await second.next("acquired")).toBe(`acquired ${second.child.pid}`);
    expect((await readValidationSlotHolder(slotDir))).toMatchObject({ pid: second.child.pid, projectDir: "/second" });

    second.child.stdin!.write("release\n");
    await second.next("released");
    await expect(access(join(slotDir, VALIDATION_SLOT_HOLDER_FILE))).rejects.toThrow();
  });
});
