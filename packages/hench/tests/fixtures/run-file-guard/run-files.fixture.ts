/**
 * Opens a run's events file and run log the way hench does (a named `open`
 * import, a write stream on the handle), then leaves them as
 * RUN_FILE_GUARD_MODE says:
 *
 *   close      — ends both streams and waits for them to close;
 *   late-close — ends them in afterAll without waiting, as a test that ends
 *                its run in its last hook does;
 *   leak       — never ends them;
 *   module-leak — also opens `module.events.jsonl` while the module loads,
 *                before any hook, and never ends it; the test's own files
 *                are closed as in `close`.
 *
 * Files go under RUN_FILE_GUARD_DIR, which the parent test removes once this
 * process has exited (Windows cannot remove a file that is still open).
 */
import { mkdir, open } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import type { WriteStream } from "node:fs";
import { once } from "node:events";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";

const mode = process.env["RUN_FILE_GUARD_MODE"];
const dir = process.env["RUN_FILE_GUARD_DIR"] ?? "";

const kept: { handle: FileHandle; stream: WriteStream }[] = [];

async function openRunFile(path: string): Promise<void> {
  const handle = await open(path, "w", 0o600);
  const stream = handle.createWriteStream({ encoding: "utf-8" });
  stream.write("{}\n");
  kept.push({ handle, stream });
}

// Collection runs this before the setup file's beforeAll.
const moduleScoped: { handle: FileHandle; stream: WriteStream }[] = [];
if (mode === "module-leak") {
  const handle = await open(join(dir, "module.events.jsonl"), "w", 0o600);
  const stream = handle.createWriteStream({ encoding: "utf-8" });
  stream.write("{}\n");
  moduleScoped.push({ handle, stream });
}

afterAll(() => {
  if (mode === "late-close") for (const { stream } of kept) stream.end();
});

it("opens a run's events file and run log", async () => {
  expect(dir).not.toBe("");
  await mkdir(join(dir, ".run-logs"), { recursive: true });
  await openRunFile(join(dir, "run-1.events.jsonl"));
  await openRunFile(join(dir, ".run-logs", "run-1.log"));
  if (mode === "close" || mode === "module-leak") {
    for (const { stream } of kept) {
      stream.end();
      await once(stream, "close");
    }
  }
});
