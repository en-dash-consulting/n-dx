// @vitest-environment jsdom
import "./browser.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fixture } from "../src/source/fixture.js";
import { follow, SOON } from "../src/source/live.js";
import { openRecords } from "../src/source/store.js";
import { ago, comesAt, dayOf, momentOf, periodOf, planLine, weekdayOf } from "../src/ui/words.js";
import { changed, draw } from "./draw.js";
import { actOn, fakeServer } from "./fake/server.js";

/* Every day is the person's own: once west of Greenwich, where it is already tomorrow by the evening, and once east of it. */

const before = process.env["TZ"];
afterEach(() => {
  if (before === undefined) delete process.env["TZ"];
  else process.env["TZ"] = before;
  vi.useRealTimers();
});

describe.each([["America/Los_Angeles", "-07:00"], ["Asia/Tokyo", "+09:00"]])("in %s", (zone, offset) => {
  /** A moment as the server writes it, from what a clock on the wall says there. 17 June 2026 is a Wednesday. */
  const at = (day: string, time: string) => {
    process.env["TZ"] = zone;
    return new Date(`${day}T${time}:00${offset}`).toISOString();
  };

  it("something of the same day is today, from its first minute to its last", () => {
    const first = at("2026-06-17", "00:01"), noon = at("2026-06-17", "12:00"), last = at("2026-06-17", "23:59");
    for (const now of [first, noon, last]) {
      expect(ago(first, now)).toBe("today");
      expect(ago("2026-06-17", now)).toBe("today");
      expect(ago("2026-06-16", now)).toBe("yesterday");
      expect(ago("2026-06-14", now)).toBe("on Sunday");
    }
    expect(momentOf(noon, last)).toBe("today at 12:00 PM");
    expect(planLine({ used: 0.3, usedAt: noon, resets: last }, last)).toBe("30% of this week's plan used");
  });

  it("two minutes ago over midnight is yesterday, and two minutes from now tomorrow", () => {
    const last = at("2026-06-17", "23:59"), next = at("2026-06-18", "00:01");
    expect(ago(last, next)).toBe("yesterday");
    expect(ago("2026-06-17", next)).toBe("yesterday");
    expect(momentOf(last, next)).toBe("yesterday at 11:59 PM");
    expect(comesAt(next, last)).toBe("tomorrow at 12:01 AM");
    expect(comesAt(next, next)).toBe("today at 12:01 AM");
    expect(planLine({ used: 0.3, usedAt: last, resets: next }, next)).toBe("30% of this week's plan used, recorded yesterday");
  });

  it("a day, its week, its month and its year are the ones there", () => {
    const sunday = at("2026-06-14", "23:59"), monday = at("2026-06-15", "00:01");
    expect([weekdayOf(sunday, monday), weekdayOf(monday, sunday)]).toEqual(["Sunday, June 14", "Monday, June 15"]);
    expect([periodOf("2026-06-14", sunday), periodOf("2026-06-14", monday)]).toEqual(["This week", "Last week"]);
    const old = new Date(2026, 11, 31, 23, 59).toISOString(), young = new Date(2027, 0, 1, 0, 1).toISOString();
    expect([dayOf("2026-03-02", old), dayOf("2026-03-02", young)]).toEqual(["March 2", "March 2, 2026"]);
    expect([dayOf(old, old), dayOf(young, young)]).toEqual(["December 31", "January 1"]);
  });

  /** The page's clock after a second answer that says nothing changed, and only its `Date` says when it was given. */
  const nowAfter = async (first: string, then: string) => {
    vi.useFakeTimers();
    const server = fakeServer({ ...fixture, now: first }), said = { Date: new Date(then).toUTCString() };
    const live = follow(await openRecords(), {
      fetch: async (...asked) => {
        const res = await server.fetch(...asked);
        return res.status === 304 ? new Response(null, { status: 304, headers: said }) : res;
      },
      project: "", signedOut: () => false, reloadFor: () => false,
    });
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(SOON);
    live.stop();
    expect(server.asked.length).toBeGreaterThan(1);
    return live.get().said!.now;
  };

  it("the page's clock moves on at midnight there when nothing else changed, and not during the day", async () => {
    const early = at("2026-06-17", "00:01"), noon = at("2026-06-17", "12:00");
    const last = at("2026-06-17", "23:59"), next = at("2026-06-18", "00:01");
    expect(await nowAfter(last, next)).toBe(next);
    expect(await nowAfter(noon, last)).toBe(noon);
    expect(await nowAfter(early, last)).toBe(early);
  });

  it("a page says today and yesterday by that day", async () => {
    for (const [time, said] of [[at("2026-06-17", "23:59"), "today"], [at("2026-06-18", "00:01"), "yesterday"]] as const) {
      const drawn = await draw({ ...changed("weather", { keptOn: "2026-06-17" }), now: time });
      expect(drawn.page.querySelector('section[aria-label="Done"] .nx-chip')!.textContent).toBe(said);
      await drawn.close();
    }
  });

  it("the practice server keeps a result on that day", async () => {
    for (const time of ["00:01", "23:59"]) {
      const after = await actOn({ ...fixture, now: at("2026-06-17", time) }, "keep", { id: "distance" });
      expect(typeof after === "string" ? after : after.nodes.find((n) => n.id === "distance")!["keptOn"]).toBe("2026-06-17");
    }
  });
});
