/**
 * Claude's share of its week, from what the run records kept.
 *
 * @see src/server/app/claude-week.ts
 */
import { hostname } from "node:os";
import { describe, it, expect } from "vitest";
import { claudeWeekOf } from "../../../../src/server/app/claude-week.js";
import { runFactsOf } from "../../../../src/server/app/run-facts.js";

const RESETS = "2027-01-04T10:00:00.000Z";
const row = (more: object = {}) => ({ window: "week", used: 0.4, resetsAt: RESETS, recordedAt: "2026-12-31T09:00:00.000Z", ...more });
const run = (planUsage: unknown, vendor = "claude") => runFactsOf({ id: "r", taskId: "t", status: "completed", vendor, planUsage })!;

describe("claudeWeekOf", () => {
  it("is the newest figure over all runs, whatever their order", () => {
    const newer = row({ used: 0.6, recordedAt: "2026-12-31T10:00:00.000Z" });
    const figure = { used: 0.6, usedAt: "2026-12-31T10:00:00.000Z", began: "2026-12-28T10:00:00.000Z", resets: RESETS };
    expect(claudeWeekOf([run([row()]), run([newer]), run(undefined)])).toEqual(figure);
    expect(claudeWeekOf([run([newer]), run([row()])])).toEqual(figure);
  });

  it("adds the newest five-hour window, and when there is room again once one is full", () => {
    const short = row({ window: "five-hour", used: 0.7, resetsAt: "2026-12-31T12:00:00.000Z" });
    expect(claudeWeekOf([run([row()]), run([short])])).toMatchObject({ window: { left: 0.3, resets: "2026-12-31T12:00:00.000Z" } });
    expect(claudeWeekOf([run([row(), short])])).not.toHaveProperty("fullUntil");
    expect(claudeWeekOf([run([row(), { ...short, used: 1 }])])).toMatchObject({ used: 0.4, fullUntil: "2026-12-31T12:00:00.000Z" });
    expect(claudeWeekOf([run([row({ used: 1 }), short])])).toMatchObject({ fullUntil: RESETS });
    expect(claudeWeekOf([run([short])])).toBeNull();
  });

  it("is not what another computer's run said of somebody else's plan", () => {
    const from = (host: string | undefined) => runFactsOf({ id: "r", taskId: "t", status: "completed", vendor: "claude", host, planUsage: [row()] })!;
    expect([hostname(), undefined, "somebody-elses"].map((host) => claudeWeekOf([from(host)])?.used)).toEqual([0.4, 0.4, undefined]);
  });

  it("passes over a row that is not as it should be, and another AI's run", () => {
    for (const odd of [
      "soon", { week: 1 }, [null, 3, "x"], [row({ window: "seven_day_opus" })], [row({ used: 41 })], [row({ used: -1 })], [row({ used: "0.4" })],
      [row({ resetsAt: undefined })], [row({ resetsAt: 1_798_800_000 })], [row({ recordedAt: "then" })],
    ]) {
      expect(run(odd)).not.toHaveProperty("planUsage");
      expect(claudeWeekOf([run(odd)])).toBeNull();
    }
    expect(claudeWeekOf([run([row()], "codex")])).toBeNull();
  });
});
