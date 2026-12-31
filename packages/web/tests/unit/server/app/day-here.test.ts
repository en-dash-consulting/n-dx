/**
 * The day a result was kept is the person's day, not Greenwich's.
 *
 * @see src/server/app/day-here.ts
 */
import { afterEach, describe, expect, it } from "vitest";
import type { V2Tree } from "../../../../src/server/rex-gateway.js";
import { dayHere } from "../../../../src/server/app/day-here.js";
import { planOf } from "../../../../src/server/app/plan.js";
import { stageOf } from "../../../../src/server/app/request-stage.js";
import { composeRequests, readRequests } from "../../../../src/server/app/requests.js";

const before = process.env.TZ;
afterEach(() => {
  if (before === undefined) delete process.env.TZ;
  else process.env.TZ = before;
});

/** The moments 11:59 PM on December 30 and 12:01 AM on December 31, there. */
const MIDNIGHTS = [
  ["America/Los_Angeles", "2026-12-31T07:59:00.000Z", "2026-12-31T08:01:00.000Z"],
  ["Asia/Tokyo", "2026-12-30T14:59:00.000Z", "2026-12-30T15:01:00.000Z"],
] as const;

describe.each(MIDNIGHTS)("in %s", (zone, late, early) => {
  const kept = (completedAt: string) => {
    const change = { type: "change", id: "c", title: "c", slug: "c", status: "completed", completedAt };
    return composeRequests(readRequests(planOf({ product: [], changes: [change] } as unknown as V2Tree), null), {
      runs: [], today: "2026-12-31", stuckAfter: 3, whereIs: () => "unknown",
    });
  };

  it("says the day a result was kept there", () => {
    process.env.TZ = zone;
    expect([late, early].map((at) => kept(at).nodes[0]!.keptOn)).toEqual(["2026-12-30", "2026-12-31"]);
    expect([late, early].map((at) => kept(at).firstKept)).toEqual(["2026-12-30", "2026-12-31"]);
    expect(kept("2026-12-30").nodes[0]!.keptOn).toBe("2026-12-30");
  });

  it("counts the days a build waits to be tried there", () => {
    process.env.TZ = zone;
    const built = (finishedAt: string) => stageOf({
      applied: false, completed: true, calledOff: false, agreed: true, workLeft: false, live: false,
      last: { completed: true, committed: true, finishedAt },
    }, "2027-01-14");
    expect([late, early].map(built)).toEqual(["kept", "trying"]);
  });

  it("knows today there", () => {
    process.env.TZ = zone;
    expect([late, early].map((at) => dayHere(new Date(at)))).toEqual(["2026-12-30", "2026-12-31"]);
  });
});

it("gives no day for what is no moment", () => {
  expect([dayHere(""), dayHere("soon")]).toEqual(["", ""]);
});
