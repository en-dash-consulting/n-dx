/**
 * Tests for tests/setup/real-interval-guard.ts. Never import that file here:
 * importing it runs the check, so the first test would pass with the guard
 * missing from `setupFiles`.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import {
  checkSetIntervalIsReal,
  intervalHistory,
  type IntervalHistory,
} from "../../helpers/interval-history.js";

const realSetInterval = globalThis.setInterval;

/** Leave a fake `setInterval` behind, as a spy restored twice does. */
function leakFakeSetInterval(): void {
  vi.useFakeTimers();
  const fake = globalThis.setInterval;
  vi.useRealTimers();
  globalThis.setInterval = fake;
}

afterEach(() => {
  globalThis.setInterval = realSetInterval;
});

describe("real setInterval guard", () => {
  it("ran as a setup file for this test file", () => {
    expect(intervalHistory.current).toBe(expect.getState().testPath);
  });

  it("accepts the real setInterval", () => {
    const history: IntervalHistory = { current: "first.test.ts" };
    expect(() => checkSetIntervalIsReal("second.test.ts", history)).not.toThrow();
    expect(history).toEqual({ current: "second.test.ts" });
  });

  it("fails a file that starts with a leaked setInterval, naming the file that ran before", () => {
    leakFakeSetInterval();
    expect(() => checkSetIntervalIsReal("second.test.ts", { current: "first.test.ts" })).toThrow(
      /setInterval is not the real one at the start of second\.test\.ts.*left fake or spied by first\.test\.ts/,
    );
  });

  it("keeps naming the file that leaked when later files fail too", () => {
    const history: IntervalHistory = { current: "first.test.ts" };
    leakFakeSetInterval();
    expect(() => checkSetIntervalIsReal("second.test.ts", history)).toThrow();
    expect(() => checkSetIntervalIsReal("third.test.ts", history)).toThrow(/spied by first\.test\.ts/);
  });
});
