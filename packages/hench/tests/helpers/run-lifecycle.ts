/**
 * Start a run in a test and end it before the test's directory is removed.
 *
 * `initRunRecord` opens two files — the run's events file and, given a
 * `projectDir`, its run log — and only `finalizeRun` (or the next
 * `initRunRecord`) closes them. A test that starts a run and never ends it
 * leaves both handles for the garbage collector, which closes them later and
 * raises "FileHandle closed during GC" against whichever test is running then.
 *
 * Import this file directly, not through `tests/helpers/index.ts`: that would
 * make every test load the lifecycle module.
 */

import { finalizeRun, initRunRecord } from "../../src/agent/lifecycle/shared.js";
import type { FinalizeRunOptions, InitRunOptions } from "../../src/agent/lifecycle/shared.js";
import { DEFAULT_HENCH_CONFIG } from "../../src/schema/index.js";

/** Only the last run started is open: each `initRunRecord` closes the previous one's files. */
let open: FinalizeRunOptions | null = null;

/** `initRunRecord`, remembering the run so {@link endStartedRun} can end it. */
export async function startRun(opts: InitRunOptions & { projectDir: string }): ReturnType<typeof initRunRecord> {
  const started = await initRunRecord(opts);
  open = {
    run: started.run,
    memoryCtx: started.memoryCtx,
    henchDir: opts.henchDir,
    projectDir: opts.projectDir,
    config: DEFAULT_HENCH_CONFIG(),
    // Unattended and gate-free: ending the run must not prompt, test or revert.
    autonomous: true,
    rollbackOnFailure: false,
    skipFullTestGate: true,
  };
  return started;
}

/** End the run {@link startRun} last started, closing its files. Call before removing its directory. */
export async function endStartedRun(): Promise<void> {
  const opts = open;
  open = null;
  if (opts) await finalizeRun(opts);
}
