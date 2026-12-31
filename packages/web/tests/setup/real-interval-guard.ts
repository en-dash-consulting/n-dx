import { expect } from "vitest";

/**
 * Fails a test file at its start if an earlier file in the same worker left a
 * `setInterval` behind that is not the real one.
 *
 * `web:shared` runs with `isolate: false`, so a leaked global reaches every
 * later file in the worker. The leak this was written for:
 * `vi.spyOn(globalThis, "setInterval")` under fake timers. The test restores
 * the spy and the real timers, then Vitest's own `restoreAllMocks()` at the
 * end of the file restores the spy a second time and puts the fake back. Its
 * clock is dead, so an interval set later never fires and the test waiting on
 * it hangs.
 *
 * The check runs at the start because an `afterAll` runs before that last
 * `restoreAllMocks()` and sees nothing wrong.
 *
 * Fix a failure in the file the message names, not the one that failed: count
 * timers with `vi.getTimerCount()` instead of spying on them.
 */

/** Which files this worker has started, and which one leaked. */
export interface IntervalHistory {
  /** The file that started last. */
  current?: string;
  /** The file that ran just before the leak was first seen. */
  leakedBy?: string;
}

/** The state key of tests/unit-tier-guard.mjs, which has no type declarations to import. */
const GUARD = Symbol.for("n-dx.unit-tier-guard");
const HISTORY = Symbol.for("n-dx.web-interval-history");
const worker = globalThis as unknown as {
  [HISTORY]?: IntervalHistory;
  [GUARD]?: { setInterval?: typeof globalThis.setInterval };
};

/** This worker's history. Setup files are re-evaluated per test file, so it lives on `globalThis`. */
export const intervalHistory: IntervalHistory = (worker[HISTORY] ??= {});

/** Record that `testPath` is starting, and throw if `setInterval` is not the real one. */
export function checkSetIntervalIsReal(testPath: string | undefined, history: IntervalHistory): void {
  const previous = history.current;
  history.current = testPath;
  // The unit-tier guard wraps the real function once per worker and keeps what
  // it installed. Setup files load in parallel, so in a worker's first file it
  // may not have run yet; no earlier file exists to leak then.
  const real = worker[GUARD]?.setInterval;
  if (real === undefined || globalThis.setInterval === real) return;
  history.leakedBy ??= previous;
  throw new Error(
    `The global setInterval is not the real one at the start of ${testPath}. ` +
      `It was left fake or spied by ${history.leakedBy ?? "an earlier file"}, which ran before it in this worker, ` +
      `so intervals set from here on may never fire. Fix that file: do not call ` +
      `vi.spyOn(globalThis, "setInterval") under fake timers, count timers with vi.getTimerCount() ` +
      `(packages/web/tests/setup/real-interval-guard.ts).`,
  );
}

checkSetIntervalIsReal(expect.getState().testPath, intervalHistory);
