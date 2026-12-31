import { expect } from "vitest";
import { checkSetIntervalIsReal, intervalHistory } from "../helpers/interval-history.js";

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
 *
 * No test may import this file: that would run the check and hide its removal
 * from `setupFiles`. Import `../helpers/interval-history.ts` instead.
 */
checkSetIntervalIsReal(expect.getState().testPath, intervalHistory);
