/**
 * What is kept between two polls, and when it is read again.
 *
 * @see src/server/app/kept.ts
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Kept, stampOf, type ReadFiles } from "../../../../src/server/app/kept.js";

let dir: string;
let file: string;
let reads: number;
const read = (files: ReadFiles): string => {
  reads++;
  files.watch(file);
  return readFileSync(file, "utf-8");
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kept-"));
  file = join(dir, "a.txt");
  writeFileSync(file, "one");
  reads = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("Kept", () => {
  it("reads once while the key and the file are the same", async () => {
    const kept = new Kept<string>();
    const first = await kept.get("k", read);
    expect(await kept.get("k", read)).toBe(first);
    expect(reads).toBe(1);
  });

  it("reads again when the key or the file changes, with a new id", async () => {
    const kept = new Kept<string>();
    const first = await kept.get("k", read);
    const other = await kept.get("j", read);
    writeFileSync(file, "three");
    const changed = await kept.get("j", read);
    expect(changed.value).toBe("three");
    expect(new Set([first.id, other.id, changed.id]).size).toBe(3);
  });

  it("does not keep a value whose file changed while it was read", async () => {
    const kept = new Kept<string>();
    await kept.get("k", async (files) => {
      const text = read(files);
      await Promise.resolve();
      writeFileSync(file, "changed");
      return text;
    });
    expect((await kept.get("k", read)).value).toBe("changed");
  });

  it("reads again when a file that was missing appears", async () => {
    const kept = new Kept<string>();
    rmSync(file);
    await kept.get("k", (files) => (files.watch(file), "none"));
    writeFileSync(file, "here");
    expect((await kept.get("k", read)).value).toBe("here");
  });

  it("uses a value once when it was read from files it cannot stamp", async () => {
    const kept = new Kept<string>();
    const untracked = (files: ReadFiles): string => (files.doNotKeep(), read(files));
    await kept.get("k", untracked);
    await kept.get("k", untracked);
    expect(reads).toBe(2);
  });
});

it.skipIf(process.platform === "win32")("sees a file whose permissions were repaired as changed, though its text is the same", () => {
  chmodSync(file, 0o200);
  const closed = stampOf(file);
  const { ctimeMs } = statSync(file);
  // Changes within one step of the disk's clock look like one, so repair it until that has moved on.
  do chmodSync(file, 0o644); while (statSync(file).ctimeMs === ctimeMs);
  expect(stampOf(file)).not.toBe(closed);
});
