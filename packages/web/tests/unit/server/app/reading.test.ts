/**
 * When something slow is read, how long a poll waits for it, and what is kept.
 *
 * @see src/server/app/reading.ts
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReadFiles } from "../../../../src/server/app/kept.js";
import { Reading } from "../../../../src/server/app/reading.js";

let warned: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  warned.mockRestore();
  vi.useRealTimers();
});

/** A read that ends when it is told to. */
function slow<T>() {
  const ends: Array<{ resolve: (value: T) => void; reject: (err: Error) => void }> = [];
  const read = vi.fn((_files: ReadFiles) => new Promise<T>((resolve, reject) => ends.push({ resolve, reject })));
  return { read, ends };
}

describe("Reading", () => {
  it("answers after its limit, starts no second reading, and has the value once the first ends", async () => {
    const reading = new Reading<string>("it", { limitMs: 500 });
    const { read, ends } = slow<string>();
    const first = reading.get("k", 0, read);
    await vi.advanceTimersByTimeAsync(500);
    expect(await first).toMatchObject({ value: null, missing: "not yet" });
    // While it is going, a poll does not wait again.
    expect(await reading.get("k", 2_000, read)).toMatchObject({ value: null, missing: "not yet" });
    expect(await reading.get("another", 90_000, read)).toMatchObject({ value: null, missing: "not yet" });
    expect(read).toHaveBeenCalledTimes(1);

    ends[0]!.resolve("one");
    await reading.settled();
    expect(await reading.get("k", 4_000, read)).toMatchObject({ value: "one", missing: null });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("says a first reading failed, leaves it alone for a while, then has what the next one read", async () => {
    const reading = new Reading<string>("it", { limitMs: 500 });
    const read = vi.fn((): string => {
      throw new Error("no");
    });
    expect(await reading.get("k", 0, read)).toMatchObject({ value: null, missing: "failed" });
    expect(await reading.get("k", 2_000, read)).toMatchObject({ missing: "failed" });
    expect(read).toHaveBeenCalledTimes(1);
    await reading.get("k", 31_000, read);
    expect(read).toHaveBeenCalledTimes(2);
    expect(warned).toHaveBeenCalledTimes(1);
    expect(await reading.get("k", 62_000, () => "one")).toMatchObject({ value: "one", missing: null });
  });

  it("keeps what it read when a later reading is slow, and says so while the last one failed", async () => {
    const reading = new Reading<string>("it", { limitMs: 500, staleMs: 60_000 });
    const before = await reading.get("k", 0, () => "one");
    const { read, ends } = slow<string>();
    // Being old is no reason to make a poll wait.
    expect(await reading.get("k", 60_000, read)).toEqual(before);
    ends[0]!.reject(new Error("no"));
    await reading.settled();
    const after = await reading.get("k", 62_000, read);
    expect(after).toMatchObject({ value: "one", missing: "failed" });
    expect(after.id).not.toBe(before.id);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await reading.get("k", 92_000, read)).toEqual(after);
    ends[1]!.resolve("two");
    await reading.settled();
    expect(await reading.get("k", 93_000, read)).toMatchObject({ value: "two", missing: null });
  });

  it("reads again only when a file it opened changed, and not sooner than it may", async () => {
    const dir = mkdtempSync(join(tmpdir(), "reading-"));
    const file = join(dir, "a");
    writeFileSync(file, "one");
    const reading = new Reading<string>("it", { limitMs: 500, restMs: 10_000 });
    const read = vi.fn((files: ReadFiles) => files.watch(file));
    const first = await reading.get("k", 0, read);
    expect(await reading.get("k", 900_000, read)).toEqual(first);
    writeFileSync(file, "another");
    expect((await reading.get("k", 9_999, read)).id).toBe(first.id);
    expect((await reading.get("k", 10_000, read)).id).not.toBe(first.id);
    expect(read).toHaveBeenCalledTimes(2);
    rmSync(dir, { recursive: true });
  });

  it("reads once more soon after something changed, and then only when it is old", async () => {
    const reading = new Reading<number>("it", { limitMs: 500, soonMs: 1_000, staleMs: 10_000 });
    const read = vi.fn((_files: ReadFiles) => 1);
    for (const now of [0, 999, 1_000, 2_000, 10_999, 11_000, 12_000, 20_999]) await reading.get("k", now, read);
    expect(read).toHaveBeenCalledTimes(3);
    await reading.get("another", 21_000, read);
    await reading.get("another", 22_000, read);
    expect(read).toHaveBeenCalledTimes(5);
  });
});
