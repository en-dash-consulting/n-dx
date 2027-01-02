/**
 * Ending a process group by its number, over a stand-in for the signals. Real
 * groups are in `tests/integration/server/run-slot.test.ts`.
 *
 * @see src/server/run-group.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endGroup } from "../../../src/server/run-group.js";

const PID = 4242;
/** The signal that ends the group; undefined when none does. */
let endsOn: string | undefined;
let there: boolean, sent: unknown[];

beforeEach(() => {
  vi.useFakeTimers();
  there = true;
  sent = [];
  vi.spyOn(process, "kill").mockImplementation((_pid, signal) => {
    if (!there) throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
    if (signal !== 0) sent.push(signal);
    if (signal !== 0 && signal === endsOn) there = false;
    return true;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function end(): Promise<boolean> {
  const gone = endGroup(PID);
  await vi.advanceTimersByTimeAsync(20_000);
  return gone;
}

// On Windows it is taskkill that ends the command, which a unit test must not start.
describe.skipIf(process.platform === "win32")("ending a group", () => {
  it("sends nothing to a group that is empty, since its number can be another's by now", async () => {
    there = false;
    expect(await end()).toBe(true);
    expect(sent).toEqual([]);
  });

  it("asks first, and forces nothing that ends", async () => {
    endsOn = "SIGTERM";
    expect(await end()).toBe(true);
    expect(sent).toEqual(["SIGTERM"]);
  });

  it("forces what doesn't listen", async () => {
    endsOn = "SIGKILL";
    expect(await end()).toBe(true);
    expect(sent).toEqual(["SIGTERM", "SIGKILL"]);
  });

  it("says so when something is still there", async () => {
    endsOn = undefined;
    expect(await end()).toBe(false);
  });
});
