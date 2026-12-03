/**
 * Release under a Windows sharing violation (validation-slot.ts rule 3). Kept
 * apart from validation-slot.test.ts because it wraps `node:fs/promises` to
 * fail the unlink of `holder.json` the way a scanner or indexer holding the
 * file open does.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  acquireValidationSlot,
  readValidationSlotHolder,
  VALIDATION_SLOT_HOLDER_FILE,
} from "../../../src/process/validation-slot.js";

/**
 * How many more unlinks of holder.json fail, and with which code. `during`
 * runs inside the first failing unlink, before it throws: whatever else this
 * process does while the release is in its backoff.
 */
let failing: { remaining: number; code: string; during?: () => Promise<void> } | null = null;
let failures = 0;

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    unlink: async (path: Parameters<typeof actual.unlink>[0]) => {
      if (failing && failing.remaining > 0 && String(path).endsWith(VALIDATION_SLOT_HOLDER_FILE)) {
        failing.remaining--;
        failures++;
        const during = failing.during;
        if (during) {
          failing.during = undefined;
          await during();
        }
        throw Object.assign(new Error(`${failing.code}: resource busy or locked, unlink '${String(path)}'`), {
          code: failing.code,
        });
      }
      return actual.unlink(path);
    },
  };
});

let slotDir: string;

beforeEach(async () => {
  slotDir = await fsp.mkdtemp(join(tmpdir(), "hench-validation-slot-release-"));
  failures = 0;
});

afterEach(async () => {
  failing = null;
  await fsp.rm(slotDir, { recursive: true, force: true });
});

async function holderExists(): Promise<boolean> {
  return fsp.access(join(slotDir, VALIDATION_SLOT_HOLDER_FILE)).then(
    () => true,
    () => false,
  );
}

describe("ValidationSlotLease.release — sharing violations (rule 3)", () => {
  it.each(["EPERM", "EBUSY", "EACCES"])("retries a transient %s and removes holder.json", async (code) => {
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {} });
    failing = { remaining: 1, code };

    await expect(lease.release()).resolves.toBeUndefined();
    expect(failures).toBe(1);
    expect(await holderExists()).toBe(false);
  });

  it("gives up after bounded retries, leaving the record for this process to reclaim (rule 5a)", async () => {
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {} });
    failing = { remaining: Number.POSITIVE_INFINITY, code: "EPERM" };

    await expect(lease.release()).rejects.toMatchObject({ code: "EPERM" });
    expect(failures).toBe(5);
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(lease.token);

    // The token is orphaned: this process reclaims its own leftover at once.
    failing = null;
    const next = await acquireValidationSlot({
      slotDir,
      projectDir: "/proj",
      env: {},
      signal: AbortSignal.timeout(10_000),
      onWait: () => {
        throw new Error("an orphaned record under this process's pid must not be waited on");
      },
    });
    expect(next.token).not.toBe(lease.token);
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(next.token);
    await next.release();
  });

  it("leaves a record a same-process acquire wrote during the backoff", async () => {
    // The bench's concurrent workers: lease A's release hits EBUSY, and while
    // it backs off, acquire B in the same process reclaims A's record (its
    // token is no longer live, rule 5a) and writes its own.
    const a = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {} });
    let b: Awaited<ReturnType<typeof acquireValidationSlot>> | undefined;
    failing = {
      remaining: 1,
      code: "EBUSY",
      during: async () => {
        failing!.remaining = 0;
        b = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {}, signal: AbortSignal.timeout(10_000) });
      },
    };

    await expect(a.release()).resolves.toBeUndefined();
    expect(b).toBeDefined();
    expect((await readValidationSlotHolder(slotDir))?.token).toBe(b!.token);
    await b!.release();
    expect(await holderExists()).toBe(false);
  });

  it("does not retry a failure that is not a sharing violation", async () => {
    const lease = await acquireValidationSlot({ slotDir, projectDir: "/proj", env: {} });
    failing = { remaining: Number.POSITIVE_INFINITY, code: "EIO" };

    await expect(lease.release()).rejects.toMatchObject({ code: "EIO" });
    expect(failures).toBe(1);
  });
});
