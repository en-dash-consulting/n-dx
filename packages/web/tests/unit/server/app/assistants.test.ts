/**
 * What is said about the AIs, and when it stops being so.
 *
 * @see src/server/app/assistants.ts
 */
import { hostname } from "node:os";
import { describe, it, expect } from "vitest";
import { composeAssistants, momentsOf, troublesOf, workedOf, type AssistantFacts } from "../../../../src/server/app/assistants.js";
import type { JudgedRun } from "../../../../src/server/app/builds.js";
import { momentSaid, planLimitOf, type PlanFigure } from "../../../../src/server/app/plan-limit.js";
import { runFactsOf } from "../../../../src/server/app/run-facts.js";

const NOW = Date.parse("2026-12-31T10:00:00.000Z");
const HOUR = 3_600_000;
const iso = (ms: number): string => new Date(ms).toISOString();
const FIGURE: PlanFigure = { used: 0.02, usedAt: iso(NOW - HOUR), began: iso(NOW - 24 * HOUR), resets: iso(NOW + 144 * HOUR), window: { left: 0.6, resets: iso(NOW + HOUR) } };
const facts = (more: Partial<AssistantFacts> = {}): AssistantFacts => ({
  assistants: { here: { claude: true, codex: true }, builds: "claude" }, missing: null, plans: { codex: { figure: FIGURE, missing: null } }, troubles: {},
  worked: {}, runs: [], ...more,
});
const at = (f: AssistantFacts, now = NOW) => {
  const { nodes, gaps } = composeAssistants(f, now);
  return { claude: nodes[0]!, codex: nodes[1]!, nodes, gaps: gaps! };
};
const run = (more: Record<string, unknown>, judged: Pick<JudgedRun, "liveness"> & { workedAt?: string } = {}): JudgedRun => {
  const { workedAt, ...liveness } = judged;
  const facts = runFactsOf({ id: "r", taskId: "t", vendor: "claude", status: "failed", finishedAt: iso(NOW - HOUR), ...more })!;
  return { ...facts, log: { stages: new Set(), lines: [], ...(workedAt ? { workedAt } : {}) }, ...liveness };
};

describe("composeAssistants", () => {
  it("sends a share with the moment it was recorded and the end of its week, and says who has none", () => {
    const { claude, codex, gaps } = at(facts());
    expect(codex).toEqual({
      id: "codex", kind: "assistant", label: "Codex", state: "connected", role: "Can be used for builds",
      used: 0.02, usedAt: FIGURE.usedAt, began: FIGURE.began, resets: FIGURE.resets, windowLeft: 0.6,
    });
    expect(claude).toEqual({ id: "claude", kind: "assistant", label: "Claude", state: "connected", role: "Used for builds" });
    expect(gaps).toEqual([{ about: "usage", said: "How much of your Claude plan is used is not known." }]);
  });

  it("drops a figure once its week has ended, and says why", () => {
    const { codex, gaps } = at(facts(), Date.parse(FIGURE.resets));
    expect(Object.keys(codex)).toEqual(["id", "kind", "label", "state", "role"]);
    expect(gaps[1]).toEqual({ about: "usage", said: "Codex has not said how much of its plan is used since its week started again." });
  });

  it("changes at no other moment than those it names", () => {
    const f = facts({ troubles: { claude: { of: "limit", at: NOW, ends: NOW + 2 * HOUR, latest: NOW + 5 * HOUR } } });
    const moments = momentsOf(f).sort((a, b) => a - b);
    expect(moments).toEqual([NOW + HOUR, NOW + 2 * HOUR, NOW + 144 * HOUR]);
    const said = (now: number) => JSON.stringify(composeAssistants(f, now));
    let from = NOW;
    for (const moment of moments) {
      expect(said(moment - 1)).toBe(said(from));
      expect(said(moment)).not.toBe(said(from));
      from = moment;
    }
    expect(said(from + 1_000 * HOUR)).toBe(said(from));
  });

  it("is at its limit until its own record says there is room again", () => {
    const f = facts({ plans: { codex: { figure: { ...FIGURE, used: 1, fullUntil: FIGURE.resets }, missing: null } } });
    expect(at(f).codex).toMatchObject({ state: "at its limit", until: momentSaid(Date.parse(FIGURE.resets), NOW - HOUR), used: 1 });
    expect(at(f, Date.parse(FIGURE.resets)).codex.state).toBe("connected");
  });

  it("is over for a run's limit without an end when its own record says so, also after its week ended", () => {
    const met = { of: "limit", at: NOW, latest: NOW + 168 * HOUR } as const;
    const met5h = (more: Partial<PlanFigure>) => facts({ plans: { codex: { figure: { ...FIGURE, ...more }, missing: null } }, troubles: { codex: met } });
    const state = (f: AssistantFacts, now: number) => at(f, now).codex.state;
    // The window that was full starts again long before a week has gone by.
    const full = met5h({ fullUntil: iso(NOW + 2 * HOUR) });
    expect([state(full, NOW + HOUR), state(full, NOW + 2 * HOUR), state(full, NOW + 150 * HOUR)]).toEqual(["at its limit", "connected", "connected"]);
    // Codex was used since, and had room.
    expect(state(met5h({ usedAt: iso(NOW + HOUR) }), NOW + HOUR)).toBe("connected");
    // Which window was full is not known, but none outlasts the week.
    expect([state(met5h({}), NOW + 143 * HOUR), state(met5h({}), NOW + 144 * HOUR)]).toEqual(["at its limit", "connected"]);
  });

  it("goes by the newer of a run and Codex's own record, and by the moment the record names alone", () => {
    const codex = (figure: PlanFigure | null, ranAt: number) =>
      facts({ plans: { codex: { figure, missing: null } }, troubles: { codex: { of: "limit", at: ranAt, latest: ranAt + 168 * HOUR } } });
    const state = (f: AssistantFacts, now: number) => at(f, now).codex.state;
    const full = { ...FIGURE, usedAt: iso(NOW), fullUntil: iso(NOW + HOUR) };
    // The run came before the record, and after it.
    for (const ranAt of [NOW - 60_000, NOW + 60_000]) {
      expect([NOW + HOUR - 1, NOW + HOUR, NOW + HOUR + 1].map((now) => state(codex(full, ranAt), now))).toEqual(["at its limit", "connected", "connected"]);
    }
    // An older record of room says nothing about a run that met the limit since. A newer one does.
    expect(state(codex({ ...FIGURE, usedAt: iso(NOW - 60_000) }, NOW), NOW + 1)).toBe("at its limit");
    expect(state(codex({ ...FIGURE, usedAt: iso(NOW + 60_000) }, NOW), NOW + 60_000)).toBe("connected");
    // A record of a week that was over before the run.
    expect(state(codex({ ...FIGURE, usedAt: iso(NOW - 9 * HOUR), resets: iso(NOW - HOUR), fullUntil: iso(NOW - HOUR) }, NOW), NOW + 1)).toBe("at its limit");
    expect(state(codex(null, NOW), NOW + 1)).toBe("at its limit");
  });

  it("goes by the end a run's own message says, when an older record names an earlier one", () => {
    const f = facts({
      plans: { codex: { figure: { ...FIGURE, fullUntil: iso(NOW + HOUR) }, missing: null } },
      troubles: { codex: { of: "limit", at: NOW, ends: NOW + 50 * HOUR, latest: NOW + 168 * HOUR } },
    });
    expect(at(f, NOW + 2 * HOUR).codex).toMatchObject({ state: "at its limit", until: momentSaid(NOW + 50 * HOUR, NOW) });
    expect(at(f, NOW + 50 * HOUR).codex.state).toBe("connected");
  });

  it("says an AI is not on this computer, and tells not read yet from could not be read", () => {
    const missing = facts({ assistants: { here: { claude: true, codex: false }, builds: "claude" }, plans: { codex: { figure: null, missing: null } } });
    expect(at(missing).codex).toMatchObject({ state: "not here", role: "Not on this computer" });
    expect(at(missing).gaps[1]!.said).toBe("Codex is not on this computer, so how much of its plan is used is not known.");
    const said = (reason: "not yet" | "failed") => composeAssistants(facts({ assistants: null, missing: reason, plans: { codex: { figure: null, missing: reason } } }), NOW);
    expect(said("not yet")).toEqual({ nodes: [], edges: [], gaps: [
      { about: "computer", said: "The AIs on this computer have not been looked for yet." },
      { about: "usage", said: "How much of your Claude plan is used is not known." },
      { about: "usage", said: "How much of your Codex plan is used has not been read yet." },
    ] });
    expect(said("failed").gaps!.map((g) => g.said)).toEqual([
      "The AIs on this computer could not be looked for.", "How much of your Claude plan is used is not known.", "How much of your Codex plan is used could not be read.",
    ]);
  });
});

describe("which AI builds the project, and which built each run", () => {
  const runs = [{ id: "r1", vendor: "claude" }, { id: "r2", vendor: "codex" }];
  const edges = (more: Partial<AssistantFacts>) => composeAssistants(facts({ runs, ...more }), NOW).edges;

  it("names both by the settings and by what each run recorded", () => {
    expect(edges({})).toEqual([
      { kind: "builds-with", from: "project", to: "claude" },
      { kind: "run-by", from: "r1", to: "claude" },
      { kind: "run-by", from: "r2", to: "codex" },
    ]);
    expect(edges({ assistants: { here: { claude: true, codex: true }, builds: "codex" }, runs: [] })).toEqual([
      { kind: "builds-with", from: "project", to: "codex" },
    ]);
  });

  it("names an AI that is not on this computer, since it did build it", () => {
    expect(edges({ assistants: { here: { claude: false, codex: false }, builds: "claude" } })).toHaveLength(3);
  });

  it("leaves out an AI that is not known, and one the answer has no record of", () => {
    expect(edges({ assistants: { here: { claude: true, codex: true }, builds: "google" } }).map((e) => e.kind)).toEqual(["run-by", "run-by"]);
    expect(edges({ runs: [{ id: "r1", vendor: null }, { id: "r2", vendor: "local" }, { id: "r3", vendor: "constructor" }] }).map((e) => e.kind))
      .toEqual(["builds-with"]);
    expect(edges({ assistants: null, missing: "not yet" })).toEqual([]);
  });
});

it("keeps what was read before and says the last look failed", () => {
  const { nodes, gaps } = at(facts({
    missing: "failed", plans: { claude: { figure: FIGURE, missing: null }, codex: { figure: FIGURE, missing: "failed" } },
  }));
  expect(nodes.map((n) => n.used)).toEqual([0.02, 0.02]);
  expect(gaps).toEqual([
    { about: "computer", said: "The AIs on this computer could not be looked for." },
    { about: "usage", said: "The newest record of how much of your Codex plan is used could not be read." },
  ]);
});

describe("troublesOf", () => {
  const LIMIT = "You've hit your 5-hour limit · resets 6:40am (America/New_York)";
  const SIGNED_OUT = { status: "error_transient", diagnosis: { class: "vendor-transient", summary: "s", evidence: [], actions: [{ kind: "re-authenticate", label: "l" }], attempt: { n: 1, of: 3 } } };

  it("is at the limit a run met until the moment its message says", () => {
    const f = facts({ troubles: troublesOf([run({ error: LIMIT })]) });
    const ends = Date.parse("2026-12-31T11:40:00.000Z");
    expect(at(f).claude).toMatchObject({ state: "at its limit", until: momentSaid(ends, NOW - HOUR) });
    expect(at(f, ends).claude).toMatchObject({ state: "connected" });
    expect(at(f, ends).claude).not.toHaveProperty("until");
  });

  it("leaves out the moment when the message says none, and ends with the window at the latest", () => {
    const f = facts({ troubles: troublesOf([run({ error: "You've hit your 5-hour limit" })]) });
    expect(at(f).claude).toMatchObject({ state: "at its limit" });
    expect(at(f).claude).not.toHaveProperty("until");
    expect(at(f, NOW + 4 * HOUR).claude.state).toBe("connected");
  });

  it("is nobody's here when a run on another computer met it, and neither is a sign-in", () => {
    for (const more of [{ error: "You've hit your weekly limit" }, SIGNED_OUT]) {
      expect(Object.keys(troublesOf([run(more)]))).toEqual(["claude"]);
      expect(Object.keys(troublesOf([run({ ...more, host: hostname() })]))).toEqual(["claude"]);
      expect(troublesOf([run({ ...more, host: "somebody-elses" })])).toEqual({});
    }
    // And one that got work done there does not end it here.
    const [here, there] = [run({ error: "You've hit your weekly limit" }), run({ status: "completed", host: "somebody-elses", finishedAt: iso(NOW + HOUR) })];
    expect(Object.keys(troublesOf([here, there]))).toEqual(["claude"]);
  });

  it("lasts no longer than the shortest window when the message names none, for either AI", () => {
    for (const [vendor, error] of [["claude", "You've hit your limit"], ["codex", "You've hit your usage limit. Try again later."]] as const) {
      const f = facts({ plans: { codex: { figure: null, missing: null } }, troubles: troublesOf([run({ vendor, error })]) });
      expect([NOW, NOW + 4 * HOUR - 1, NOW + 4 * HOUR].map((now) => at(f, now)[vendor].state)).toEqual(["at its limit", "at its limit", "connected"]);
    }
    const weekly = facts({ troubles: troublesOf([run({ error: "You've hit your weekly limit" })]) });
    expect([NOW + 166 * HOUR, NOW + 167 * HOUR].map((now) => at(weekly, now).claude.state)).toEqual(["at its limit", "connected"]);
  });

  it("is over once a later run of the same AI got work done, and not when another's did", () => {
    const later = { id: "r2", status: "completed", finishedAt: iso(NOW - 60_000) };
    expect(troublesOf([run({ error: LIMIT }), run({ ...later, vendor: "codex" })])).toHaveProperty("claude");
    expect(troublesOf([run({ error: LIMIT }), run(later)])).toEqual({});
    expect(troublesOf([run(SIGNED_OUT), run({ ...later, status: "failed", commits: [{ sha: "a", subject: "b" }] })])).toEqual({});
  });

  it("is over while a build that was started since is going, and not when that build died", () => {
    const since = { id: "r2", status: "running", finishedAt: undefined, startedAt: iso(NOW - HOUR / 2), host: hostname() };
    for (const trouble of [{ error: LIMIT }, SIGNED_OUT]) {
      expect(troublesOf([run(trouble), run(since, { liveness: "live" })])).toEqual({});
      for (const liveness of ["orphaned", "unknown"] as const) {
        expect(Object.keys(troublesOf([run(trouble), run(since, { liveness })]))).toEqual(["claude"]);
      }
      expect(Object.keys(troublesOf([run(trouble), run({ ...since, vendor: "codex" }, { liveness: "live" })]))).toEqual(["claude"]);
      expect(Object.keys(troublesOf([run(trouble), run({ ...since, host: "somebody-elses" }, { liveness: "foreign" })]))).toEqual(["claude"]);
    }
  });

  it("holds for a build that was already going, until that one gets on with its work", () => {
    const before = { id: "r2", status: "running", finishedAt: undefined, startedAt: iso(NOW - 2 * HOUR) };
    const met = run({ error: LIMIT });
    expect(Object.keys(troublesOf([met, run(before, { liveness: "live", workedAt: iso(NOW - 1.5 * HOUR) })]))).toEqual(["claude"]);
    expect(troublesOf([met, run(before, { liveness: "live", workedAt: iso(NOW - HOUR / 2) })])).toEqual({});
  });

  it("does not call an AI at its limit that has worked since its plan was full, as one with paid use beyond it can", () => {
    const full = { codex: { figure: { ...FIGURE, used: 1, fullUntil: FIGURE.resets }, missing: null } };
    const going = (workedAt?: string) =>
      workedOf([run({ vendor: "codex", status: "running", startedAt: iso(NOW - 2 * HOUR), finishedAt: undefined }, { liveness: "live", workedAt })]);
    expect(at(facts({ plans: full, worked: going() })).codex.state).toBe("at its limit");
    expect(at(facts({ plans: full, worked: going(iso(NOW - HOUR / 2)) })).codex).toMatchObject({ state: "connected", used: 1 });
  });

  it("is signed out only when a run says its sign-in failed", () => {
    expect(at(facts({ troubles: troublesOf([run(SIGNED_OUT)]) })).claude.state).toBe("signed out");
    // What it did before that is not work it did since, whatever the record says of its end.
    const unended = { ...SIGNED_OUT, startedAt: iso(NOW - 2 * HOUR), finishedAt: undefined, lastActivityAt: undefined };
    expect(troublesOf([run(unended, { workedAt: iso(NOW - HOUR) })])).toHaveProperty("claude");
    const confined = { ...SIGNED_OUT, diagnosis: { ...SIGNED_OUT.diagnosis, actions: [{ kind: "sandbox-login", label: "l" }] } };
    expect(troublesOf([run(confined)])).toEqual({});
    expect(troublesOf([])).toEqual({});
  });

  it("is signed out for no longer than a day after the run that said so", () => {
    const f = facts({ troubles: troublesOf([run(SIGNED_OUT)]) });
    const over = NOW + 23 * HOUR;
    expect([over - 1, over].map((now) => at(f, now).claude.state)).toEqual(["signed out", "connected"]);
    expect(momentsOf(f)).toContain(over);
  });
});

describe("planLimitOf", () => {
  const ends = (message: string, now: string) => {
    const moment = planLimitOf(`You've hit your ${message}`, Date.parse(now))?.ends;
    return moment === undefined ? undefined : iso(moment);
  };

  it.each([
    ["5-hour limit · resets 3:40am (America/New_York)", "2026-12-31T06:00:00Z", "2026-12-31T08:40:00.000Z"],
    ["5-hour limit · resets 1am (America/New_York)", "2026-12-31T03:00:00Z", "2026-12-31T06:00:00.000Z"],
    ["weekly limit · resets Jan 5, 3pm (Europe/Paris)", "2026-12-31T03:00:00Z", "2027-01-05T14:00:00.000Z"],
    ["Opus limit · resets Jan 3, 2027, 3pm (America/New_York)", "2026-12-31T12:00:00Z", "2027-01-03T20:00:00.000Z"],
    ["weekly limit · resets Jan 3, 2027 at 3pm (America/New_York)", "2026-12-31T12:00:00Z", "2027-01-03T20:00:00.000Z"],
    ["limit · resets 12:30pm (UTC)", "2026-12-31T03:00:00Z", "2026-12-31T12:30:00.000Z"],
  ])("reads %s", (message, now, end) => {
    expect(ends(message, now)).toBe(end);
  });

  it.each([
    ["no moment", "5-hour limit", "2026-12-31T03:00:00Z"],
    ["no time zone", "5-hour limit · resets 3:40am", "2026-12-31T03:00:00Z"],
    ["a time zone nobody knows", "5-hour limit · resets 3:40am (Mars/Base)", "2026-12-31T03:00:00Z"],
    ["a year that is over", "Opus limit · resets Jan 3, 2026, 3pm (UTC)", "2026-12-31T04:00:00Z"],
    ["the moment the session's window has just started again", "session limit · resets 3am (UTC)", "2026-12-31T03:00:04Z"],
    ["a moment past the window", "5-hour limit · resets 3:40am (UTC)", "2026-12-31T04:00:00Z"],
    ["a time that comes twice that night", "5-hour limit · resets 1:30am (America/New_York)", "2026-11-01T04:00:00Z"],
    ["a time that night does not have", "5-hour limit · resets 2:30am (America/New_York)", "2026-03-08T05:00:00Z"],
  ])("says no moment for a message with %s", (_, message, now) => {
    expect(planLimitOf(`You've hit your ${message}`, Date.parse(now))).toEqual({ latest: Date.parse(now) + 5 * HOUR });
  });

  it("is about nothing else", () => {
    expect(planLimitOf("The rate limit for uploads is 5", NOW)).toBeUndefined();
  });
});

it("says a moment by its day, and by its date once a week could go by", () => {
  const monday = new Date(2027, 0, 4, 9, 0).getTime();
  expect(momentSaid(monday, monday - 24 * HOUR)).toBe("Monday at 9:00 am");
  expect(momentSaid(monday, monday - 160 * HOUR)).toBe("January 4 at 9:00 am");
});
