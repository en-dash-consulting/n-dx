/**
 * The check behind tests/setup/real-interval-guard.ts, which explains the leak
 * it catches. Importing this module only reads or creates the worker's history;
 * the setup file is what runs the check, so a test that finds its own path in
 * the history proves the setup file ran.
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

/** This worker's history. Modules may be re-evaluated per test file, so it lives on `globalThis`. */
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
