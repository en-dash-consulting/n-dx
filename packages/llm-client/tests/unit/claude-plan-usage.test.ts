/**
 * What a Claude `rate_limit_event` line says of the plan. No such line was
 * ever recorded here: the shape is from the Agent SDK's documentation.
 */
import { describe, expect, it } from "vitest";
import { claudeSessionDriver, codexSessionDriver } from "../../src/vendor-session-driver.js";

const RESETS = 1_798_800_000;
const RESETS_AT = new Date(RESETS * 1000).toISOString();
const read = (info: unknown, more: object = {}) => claudeSessionDriver.readPlanUsage!({ type: "rate_limit_event", rate_limit_info: info, ...more });
const share = (utilization: unknown, resetsAt: unknown = RESETS) => ({ utilization, resetsAt });

describe("readPlanUsage", () => {
  it("reads the week and the five-hour window by their names, and nothing else on the line", () => {
    expect(read({ status: "allowed_warning", rateLimitType: "seven_day", ...share(0.81), email: "ann@shop.io" }, { session_id: "s", account: "Ann" }))
      .toEqual([{ window: "week", used: 0.81, resetsAt: RESETS_AT }]);
    expect(read({ status: "rejected", rateLimitType: "five_hour", ...share(1) })).toEqual([{ window: "five-hour", used: 1, resetsAt: RESETS_AT }]);
    expect(read({ status: "allowed", unifiedWindows: { five_hour: share(0), seven_day: share(0.4) } }))
      .toEqual([{ window: "week", used: 0.4, resetsAt: RESETS_AT }, { window: "five-hour", used: 0, resetsAt: RESETS_AT }]);
  });

  it("says each window once when the line has it twice, and takes the other place when one is no share", () => {
    const unifiedWindows = { seven_day: share(0.4) };
    expect(read({ rateLimitType: "seven_day", ...share(0.5), unifiedWindows })).toEqual([{ window: "week", used: 0.5, resetsAt: RESETS_AT }]);
    expect(read({ rateLimitType: "seven_day", unifiedWindows })).toEqual([{ window: "week", used: 0.4, resetsAt: RESETS_AT }]);
  });

  it.each(["seven_day_opus", "seven_day_sonnet", "seven_day_overage_included", "overage", "toString", 7, undefined])(
    "never takes a limit of type %s for the plan's own", (rateLimitType) => {
      expect(read({ status: "allowed", rateLimitType, ...share(0.9) })).toEqual([]);
      expect(read({ rateLimitType, ...share(0.9), unifiedWindows: { seven_day: share(0.2), seven_day_opus: share(0.9) } }))
        .toEqual([{ window: "week", used: 0.2, resetsAt: RESETS_AT }]);
    });

  it.each([undefined, null, "0.5", -0.1, 1.01, 41, NaN])("keeps no share of %s", (used) => {
    expect(read({ status: "rejected", rateLimitType: "seven_day", utilization: used, resetsAt: RESETS })).toEqual([]);
  });

  it.each([undefined, null, "soon", 0, -5, RESETS * 1000, NaN])("keeps no share whose week ends at %s", (resetsAt) => {
    expect(read({ rateLimitType: "seven_day", utilization: 0.5, resetsAt: resetsAt ?? null })).toEqual([]);
  });

  it("reads nothing of any other value", () => {
    for (const info of [undefined, null, "x", 3, [], { unifiedWindows: "x" }, { unifiedWindows: { seven_day: 3 } }]) expect(read(info)).toEqual([]);
    for (const line of [null, "x", 3, [], {}, { type: "result", rate_limit_info: { rateLimitType: "seven_day", ...share(0.5) } }]) {
      expect(claudeSessionDriver.readPlanUsage!(line)).toEqual([]);
    }
    expect(codexSessionDriver.readPlanUsage).toBeUndefined();
  });
});
