/**
 * n-dx's config writers and a starting run exclude each other across
 * processes, against the built package.
 *
 * A writer checks for a run's hold and writes under the config write lock,
 * and a run writes its hold and snapshots the config under the same lock. So
 * a save that found no hold lands before the run's snapshot, never after it,
 * where the backstop would revert it and fail the run. Under `ndx work --loop`
 * the hold drops at the end of one task and comes back at the next task's
 * snapshot; a waiting `ndx config` wakes exactly in that gap.
 *
 * Runs `dist/`; rebuild llm-client after changing its source.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { holdConfigForRun } from "../../src/protected-config-record.js";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

const PUBLIC_URL = pathToFileURL(join(import.meta.dirname, "../../dist/public.js")).href;

/**
 * A writer in its own process: takes the lock through writeConfigUnlessHeld,
 * says "writing" once it is inside, takes `slowMs` over the write, then
 * writes "saved". Every value arrives as an argument; the script is fixed.
 */
const WRITER = `
const [url, dir, file, slowMs] = process.argv.slice(1);
const { writeConfigUnlessHeld } = await import(url);
const { writeFileSync } = await import("node:fs");
writeConfigUnlessHeld(dir, [file], () => {
  process.stdout.write("writing\\n");
  const end = Date.now() + Number(slowMs);
  while (Date.now() < end) { /* a slow write */ }
  writeFileSync(file, "saved");
});
process.exit(0);
`;

let dir: string;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "config-write-lock-")));
  writeFileSync(join(dir, ".n-dx.json"), "before");
});

afterEach(() => {
  removeTempDirSync(dir);
});

describe("a run starting while an n-dx writer is mid-save in another process", () => {
  it("snapshots the config after the save, so the save is not reverted", async () => {
    const file = join(dir, ".n-dx.json");
    const child = spawn(process.execPath, ["--input-type=module", "-e", WRITER, PUBLIC_URL, dir, file, "800"], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const exited = new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.on("exit", resolve);
    });
    // The writer found no hold and is inside its write.
    await new Promise<void>((resolve) => child.stdout!.once("data", () => resolve()));

    let snapshot: string | undefined;
    const release = holdConfigForRun(dir, () => {
      snapshot = readFileSync(file, "utf-8");
    });
    try {
      // The run waited for the save: its baseline is the saved file.
      expect(snapshot).toBe("saved");
    } finally {
      release();
    }
    expect(await exited).toBe(0);
  }, 30_000);
});
