/**
 * Vitest setupFile — fail a test file that leaves a run's events file or run
 * log open.
 *
 * WHY: `initRunRecord` opens `<runId>.events.jsonl` and, given a project
 * directory, `.run-logs/<…>.log`; only `finalizeRun` (or the next
 * `initRunRecord`) closes them. A test that starts a run and never ends it
 * leaves the FileHandle to the garbage collector, and Node 26 turned
 * "A FileHandle object was closed during garbage collection" into an error.
 * That error lands on whichever test is running when the collector gets
 * there, and only on some runs (#1208). This guard names the file that opened
 * the handle, on every run.
 *
 * HOW: `fs.promises.open` is wrapped once per worker, and
 * `syncBuiltinESMExports()` pushes the wrapper into the `node:fs/promises`
 * ESM namespace, so `import { open } from "node:fs/promises"` in hench's
 * sources calls it. Each handle opened on a run file is recorded against the
 * test file running at the time, from the moment this setup file executes
 * (before the test file is collected, so module-scope opens count). In this
 * file's `afterAll`, which runs after
 * the test file's own, the guard gives just-ended streams a moment to close
 * and fails the test file if any of its handles still has `fd !== -1`.
 * Node APIs only — no `lsof` — so it works on macOS, Linux and Windows.
 *
 * A file that `vi.mock`s `node:fs/promises` with its own `open` bypasses the
 * guard; `shared-lifecycle-log-fallback.test.ts` checks its handle itself.
 *
 * @see tests/integration/run-file-guard.test.ts
 */
import fsPromises from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect } from "vitest";

/** A run's events file, or a log under `.run-logs/`. */
const RUN_FILE = /\.events\.jsonl$|[\\/]\.run-logs[\\/][^\\/]+\.log$/;

/** How long a stream ended in the file's last hook gets to close its handle. */
const SETTLE_MS = 500;

interface Opened {
  readonly path: string;
  readonly handle: FileHandle;
}

interface GuardState {
  /**
   * Handles opened since the current test file's setup ran; null between
   * files.
   */
  current: Opened[] | null;
  /**
   * Handles a failed file left open. Held for the life of the worker so the
   * collector never closes them and raises the error in a later file.
   */
  readonly quarantine: Opened[];
}

const STATE = Symbol.for("ndx.henchRunFileGuard");
const globals = globalThis as typeof globalThis & { [STATE]?: GuardState };

function pathOf(path: unknown): string {
  if (path instanceof URL) return fileURLToPath(path);
  return String(path);
}

// setupFiles run once per test file, and a shared worker runs many files:
// wrap `open` once per worker.
if (!globals[STATE]) {
  const state: GuardState = { current: null, quarantine: [] };
  globals[STATE] = state;
  const realOpen = fsPromises.open;
  fsPromises.open = async function open(...args: Parameters<typeof realOpen>) {
    const handle = await realOpen(...args);
    const path = pathOf(args[0]);
    if (state.current && RUN_FILE.test(path)) state.current.push({ path, handle });
    return handle;
  } as typeof realOpen;
  syncBuiltinESMExports();
}

const state = globals[STATE];
let testFile = "(unknown test file)";

// Start recording now: this file executes before the test file is collected,
// so a run file the test file opens at module scope is recorded too.
// `beforeAll` would be too late — collection has already run by then.
state.current = [];

beforeAll(() => {
  testFile = expect.getState().testPath ?? testFile;
});

afterAll(async () => {
  const opened = state.current ?? [];
  state.current = null;
  const deadline = Date.now() + SETTLE_MS;
  let open = opened.filter((o) => o.handle.fd !== -1);
  while (open.length > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    open = open.filter((o) => o.handle.fd !== -1);
  }
  if (open.length === 0) return;
  state.quarantine.push(...open);
  throw new Error(
    `${testFile} left ${open.length} run file(s) open:\n` +
      open.map((o) => `  ${o.path}`).join("\n") +
      "\nEnd every run it starts (finalizeRun, or endStartedRun from tests/helpers/run-lifecycle.ts) " +
      "before the file finishes; Node 26 fails whichever test is running when the garbage collector closes it.",
  );
});
