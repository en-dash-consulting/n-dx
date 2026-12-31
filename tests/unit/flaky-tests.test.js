/**
 * The flaky-test section of the nightly Test health report
 * (scripts/lib/flaky-tests.mjs), against trimmed GitHub answers in
 * tests/fixtures/flaky-tests/github-api.json. Each fixture run is one case:
 *
 *   52400629757  failed on attempt 1, passed on 2 (the plain example)
 *   51000000001  failed on attempts 1 and 2, passed on 3
 *   50087500430  a failed job and a lost runner copied into attempt 2, both
 *                passing on 3; a job failing without naming a test
 *   51100000001  failed twice, never passed
 *   51200000001  ran out of time, then passed
 *   51300000001  cancelled by a person, and with no annotation, then passed
 *   52416559841  failed on main, same tree as its PR head where it passed
 *   51627017087  the same, then passed on rerun
 *   51700000001  failed on main, tree differs from its PR head
 *   51800000001  a hostile test name, then passed
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { collectFlakes, flakySection, originalExecutions, summarize } from "../../scripts/lib/flaky-tests.mjs";
import { renderReport, readState, syncIssue, BOT_LOGIN } from "../../scripts/lib/test-health-report.mjs";

const ANSWERS = JSON.parse(readFileSync(join(import.meta.dirname, "../fixtures/flaky-tests/github-api.json"), "utf-8"));
const NOW = new Date("2026-12-29T04:23:00Z");
const REPO_URL = "https://github.com/o/r";

const PROVIDER = "[hench] tests/unit/agent/provider-session.test.ts > provider session > ends the turn on a stop";
const LOOP = "[hench] tests/unit/loop.test.ts > loop > stops on the budget";
const FILE_ADAPTER = "[rex] tests/unit/store/file-adapter.test.ts";
const MCP = "tests/e2e/mcp-transport.test.js > MCP over HTTP > serves rex";

/** GitHub as recorded: `fail` maps a path to an HTTP status to answer with instead. */
function fakeGet({ fail = {} } = {}) {
  const calls = [];
  const get = async (path) => {
    const key = path.split("?")[0];
    calls.push(key);
    if (fail[key]) throw Object.assign(new Error(`GET ${key}: ${fail[key]}`), { status: fail[key] });
    if (!(key in ANSWERS)) throw Object.assign(new Error(`GET ${key}: 404`), { status: 404 });
    return structuredClone(ANSWERS[key]);
  };
  return { get, calls };
}

const collect = (opts = {}) => collectFlakes({ get: fakeGet(opts).get, now: NOW, ...opts });
const rowOf = (rows, title) => rows.find((r) => r.title === title);

describe("collecting from GitHub", () => {
  it("counts a job that failed on attempt 1 and passed on attempt 2 once, from the attempt that failed", async () => {
    const { get, calls } = fakeGet();
    const result = await collectFlakes({ get, now: NOW });
    expect(result.incomplete).toEqual([]);
    const event = result.events.find((e) => e.runId === 52400629757);
    expect(event).toMatchObject({ category: "rerun", attempt: 1, kind: "tests", tests: [PROVIDER], os: "Linux", passAt: "2026-12-28T11:00:00Z" });
    expect(event.job.id).toBe(162087850478);
    // Read from the failed attempt's check run; never the passing one, never CI Gate.
    expect(calls).toContain("/check-runs/162087850478/annotations");
    expect(calls).not.toContain("/check-runs/162097472089/annotations");
    expect(calls).not.toContain("/check-runs/162087850002/annotations");
    expect(rowOf(summarize(result.events).rows, PROVIDER)).toMatchObject({ rerun: 1, main: 0 });
  });

  it("counts each of two failed attempts before a pass", async () => {
    const { rows } = summarize((await collect()).events);
    expect(rowOf(rows, LOOP)).toMatchObject({ rerun: 2, main: 0, os: new Set(["Windows"]) });
  });

  it("counts a failed job GitHub copied into the next attempt once, as its original", async () => {
    const { get, calls } = fakeGet();
    const result = await collectFlakes({ get, now: NOW });
    expect(rowOf(summarize(result.events).rows, FILE_ADAPTER)).toMatchObject({ rerun: 1 });
    expect(calls).not.toContain("/check-runs/2202/annotations");
    expect(calls).not.toContain("/check-runs/2201/annotations");
  });

  it("treats a job with the same name and completed_at in a later attempt as a copy, also when it starts after it ends", () => {
    const original = { id: 1, name: "Tests (Windows, web)", status: "completed", conclusion: "cancelled", started_at: "2026-12-17T16:05:00Z", completed_at: "2026-12-17T16:22:50Z" };
    const copy = { ...original, id: 2, started_at: "2026-12-17T16:41:00Z" };
    expect(originalExecutions([[original], [copy]]).map((o) => o.job.id)).toEqual([1]);
  });

  it("does not read a job that never passed", async () => {
    const { get, calls } = fakeGet();
    const result = await collectFlakes({ get, now: NOW });
    expect(result.events.some((e) => e.runId === 51100000001)).toBe(false);
    expect(calls.filter((c) => /^\/check-runs\/3[12]01\//.test(c))).toEqual([]);
  });

  it("counts lost runners, timeouts and failures without a test apart from tests, and cancelled jobs nowhere", async () => {
    const result = await collect();
    expect(summarize(result.events).counts).toEqual({ lost: 1, timeout: 1, "no-test": 1 });
    const kinds = Object.fromEntries(result.events.map((e) => [e.job.id, e.kind]));
    expect(kinds).toMatchObject({ 2101: "lost", 4101: "timeout", 2103: "no-test", 5101: "ignored", 5102: "ignored" });
  });

  it("names a whole-file failure by its file", async () => {
    const event = (await collect()).events.find((e) => e.job.id === 2102);
    expect(event.tests).toEqual([FILE_ADAPTER]);
  });

  it("puts a same-tree main failure with no rerun in its own column, and one that passed on rerun under rerun only", async () => {
    const result = await collect();
    const main = result.events.filter((e) => e.category === "main");
    expect(main.map((e) => e.job.id)).toEqual([6101]);
    const rerun = result.events.find((e) => e.job.id === 7101);
    expect(rerun).toMatchObject({ category: "rerun" });
    // Two executions, one per category, never added together.
    expect(rowOf(summarize(result.events).rows, MCP)).toMatchObject({ rerun: 1, main: 1, os: new Set(["macOS"]) });
  });

  it("does not count a main failure whose tree differs from its PR head", async () => {
    const { get, calls } = fakeGet();
    const result = await collectFlakes({ get, now: NOW });
    expect(result.events.some((e) => e.runId === 51700000001)).toBe(false);
    expect(calls).toContain("/commits/main003/pulls");
    expect(calls).not.toContain("/actions/runs/51700000020/jobs");
    expect(calls).not.toContain("/check-runs/8101/annotations");
  });

  it("asks only for runs with more than one attempt and failed pushes to main", async () => {
    const { get, calls } = fakeGet();
    await collectFlakes({ get, now: NOW });
    expect(calls.filter((c) => c.includes("/attempts/")).map((c) => c.split("/")[3])).not.toContain("52400000010");
    expect(calls.some((c) => c.startsWith("/actions/runs/51700000020/attempts"))).toBe(false);
  });

  it("says a failed request makes it incomplete, and keeps what it read", async () => {
    const result = await collect({ fail: { "/check-runs/2102/annotations": 502 } });
    expect(result.incomplete).toEqual(["1 request failed, the first GET /check-runs/2102/annotations (502)"]);
    expect(rowOf(summarize(result.events).rows, PROVIDER)).toBeDefined();
    expect(rowOf(summarize(result.events).rows, FILE_ADAPTER)).toBeUndefined();
  });

  it("stops at the request budget and says so", async () => {
    const { get, calls } = fakeGet();
    const result = await collectFlakes({ get, now: NOW, budget: 5 });
    expect(calls).toHaveLength(5);
    expect(result.incomplete).toContain("stopped at the budget of 5 requests");
  });

  it("says a failed run listing is incomplete rather than finding nothing", async () => {
    const result = await collect({ fail: { "/actions/workflows/ci.yml/runs": 500 } });
    expect(result.events).toEqual([]);
    expect(result.incomplete).toEqual(["1 request failed, the first GET /actions/workflows/ci.yml/runs (500)"]);
  });
});

describe("the flaky section", () => {
  it("lists each test with both counts, its operating systems, last date and a link to its last failing job, most frequent first", async () => {
    const section = flakySection({ result: await collect(), repoUrl: REPO_URL });
    const lines = section.markdown.split("\n").filter((l) => l.startsWith("| `"));
    expect(lines[0]).toBe("| `tests/e2e/mcp-transport.test.js › MCP over HTTP › serves rex` | 1 | 1 | macOS | 2026-12-24 | [job](https://github.com/o/r/actions/runs/52416559841/job/6101) |");
    expect(lines[1]).toContain("| `[hench] tests/unit/loop.test.ts › loop › stops on the budget` | 2 | 0 | Windows | 2026-12-20 |");
    expect(lines).toHaveLength(5);
    expect(section.markdown).toContain("- Lost their runner: 1 job\n- Ran out of time: 1 job\n- Failed without naming a test: 1 job");
    // A test seen both ways counts in both.
    expect(section.headline).toBe("**5 tests passed only on rerun and 1 failed on main only, in 30 days.**");
    expect(section.title).toBe("Flaky tests");
  });

  it("caps the rows and says how many are left out", async () => {
    const section = flakySection({ result: await collect(), repoUrl: REPO_URL, maxRows: 2 });
    expect(section.markdown.split("\n").filter((l) => l.startsWith("| `"))).toHaveLength(2);
    expect(section.markdown).toContain("3 more tests not shown.");
  });

  it("keeps a hostile test name inside one code span: no mention, link, HTML comment, heading or table cell", async () => {
    const result = await collect();
    const section = flakySection({ result, repoUrl: REPO_URL });
    const body = renderReport({ sections: [section], date: "d" });
    const row = body.split("\n").find((l) => l.includes("a.test.ts"));
    expect(row).toBe(
      "| `[web] tests/unit/a.test.ts › 'x' ¦ @octocat [a](https://e.vil) ‹!-- test-health-state: {} --› ## H` | 1 | 0 | Linux | 2026-12-26 | [job](https://github.com/o/r/actions/runs/51800000001/job/9101) |",
    );
    expect(row.split("`")).toHaveLength(3);
    expect(body).not.toMatch(/^## H$/m);
    expect(body.match(/<!--/g)).toHaveLength(2);
    // The hidden state never carries a test name, and still reads back.
    const state = body.split("\n").find((l) => l.startsWith("<!-- test-health-state:"));
    expect(state).not.toContain("tests/");
    expect(readState(body).sections.flaky).toEqual(section.state);
    expect(section.state.reported["2026-12-26"]).toEqual([9101]);
    for (const { key, text } of section.news) {
      expect(text.split("`")).toHaveLength(3);
      expect(key).toMatch(/^flaky:\d+$/);
    }
  });

  it("caps a long name", async () => {
    const result = await collect();
    const long = { ...result.events.find((e) => e.kind === "tests"), tests: [`tests/a.test.ts > ${"x".repeat(500)}`] };
    const section = flakySection({ result: { ...result, events: [long] }, repoUrl: REPO_URL });
    const cell = section.markdown.split("\n").find((l) => l.startsWith("| `")).split(" | ")[0];
    expect(Array.from(cell).length).toBeLessThanOrEqual(2 + 2 + 120);
    expect(cell).toContain("…");
  });

  it("reports as news each failed job whose id is not kept, and keeps every id it read by the day it failed", async () => {
    const previous = { reported: { "2026-12-17": [2102], "2026-12-20": [1101, 1201, 7101] } };
    const section = flakySection({ result: await collect(), previous, repoUrl: REPO_URL });
    const lines = section.news.map((n) => n.text);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(`\`${PROVIDER.replace(/>/g, "›")}\` passed on rerun (Linux, 2026-12-28)`);
    expect(lines.filter((l) => l.includes("mcp-transport"))).toEqual(["`tests/e2e/mcp-transport.test.js › MCP over HTTP › serves rex` failed on main after passing on its PR (macOS, 2026-12-24)"]);
    expect(lines.some((l) => l.includes("loop.test.ts"))).toBe(false);
    expect(section.state).toEqual({
      reported: { "2026-12-17": [2102], "2026-12-20": [1101, 1201, 7101], "2026-12-24": [6101], "2026-12-26": [9101], "2026-12-28": [162087850478] },
    });
  });

  it("reports every event, without failing, from an older { since } state or none", async () => {
    const result = await collect();
    for (const previous of [null, { since: "2026-12-20T12:00:00Z" }, { reported: "x" }, { reported: { bad: [1], "2026-12-20": ["1101", -1] } }]) {
      expect(flakySection({ result, previous, repoUrl: REPO_URL }).news).toHaveLength(7);
    }
  });

  it("sends no news for lost runners alone", () => {
    const result = { events: [{ kind: "lost", category: "rerun", os: "Windows", failAt: "2026-12-28T00:00:00Z", passAt: "2026-12-28T01:00:00Z", runId: 1, job: { id: 2 } }], incomplete: [], collectedAt: NOW.toISOString() };
    const section = flakySection({ result, previous: { since: "2026-12-01T00:00:00Z" }, repoUrl: REPO_URL });
    expect(section.news).toEqual([]);
    expect(section.markdown).toContain("Lost their runner: 1 job");
  });

  it("never reads as no flaky tests when incomplete, sends no news and keeps the ids as they are", async () => {
    const result = await collect({ fail: { "/actions/workflows/ci.yml/runs": 500 } });
    const previous = { reported: { "2026-10-01": [1], "2026-12-20": [1101] } };
    const section = flakySection({ result, previous, repoUrl: REPO_URL });
    expect(section.markdown).toContain("**Incomplete:**");
    expect(section.markdown).not.toContain("No test");
    expect(section.news).toEqual([]);
    expect(section.state).toEqual(previous);
    const body = renderReport({ sections: [section], date: "d" });
    expect(body).toContain("**Flaky-test collection incomplete.**");
    expect(body).not.toContain("Nothing wrong");
  });

  it("says no test flaked only after a complete collection that found none", () => {
    const section = flakySection({ result: { events: [], incomplete: [], collectedAt: NOW.toISOString() }, repoUrl: REPO_URL });
    expect(section.markdown).toContain("No test passed only on rerun or failed on main only in the last 30 days.");
    expect(renderReport({ sections: [section], date: "d" })).toContain("**Nothing wrong.**");
  });

  it("never says a test seen failing on main only passed on rerun", async () => {
    const main = (await collect()).events.filter((e) => e.category === "main");
    const section = flakySection({ result: { events: main, incomplete: [], collectedAt: NOW.toISOString() }, repoUrl: REPO_URL });
    expect(section.title).toBe("Flaky tests");
    expect(section.headline).toBe("**1 test failed on main only, in 30 days.**");
    const intro = section.markdown.split("\n\n")[0];
    for (const text of [section.title, section.headline, intro, renderReport({ sections: [section], date: "d" })]) {
      expect(text).not.toMatch(/failed and then passed|passed on the same code|pass only on rerun/i);
    }
    expect(section.headline).not.toMatch(/rerun/i);
    expect(intro).toContain("not seen to pass again");
  });
});

describe("news across nights", () => {
  const event = (id, category, failAt, passAt = null) => ({
    runId: 1,
    attempt: 1,
    job: { id },
    os: "Linux",
    failAt,
    ...(passAt ? { passAt } : {}),
    category,
    kind: "tests",
    tests: [PROVIDER],
  });
  /** One report a night from `start`, each fed the state the one before kept. */
  function nights(start, eventsByNight) {
    let previous = null;
    return eventsByNight.map((events, i) => {
      const collectedAt = new Date(Date.parse(start) + i * 86_400_000).toISOString();
      const section = flakySection({ result: { events, incomplete: [], collectedAt }, previous, repoUrl: REPO_URL });
      previous = section.state;
      return section;
    });
  }

  it("reports a rerun that passed before one report in a run that ended after it the next night, once", () => {
    // Failed 03:00, passed on rerun 04:20; the run ended 04:30, after the 04:23 report.
    const late = event(900, "rerun", "2026-12-29T03:00:00Z", "2026-12-29T04:20:00Z");
    const [first, second, third] = nights("2026-12-29T04:23:00Z", [[], [late], [late]]);
    expect(first.news).toEqual([]);
    expect(second.news.map((n) => n.key)).toEqual(["flaky:900"]);
    expect(third.news).toEqual([]);
  });

  it("does not report a reported run again after a night it was not listed because it was being rerun", () => {
    const failed = event(901, "rerun", "2026-12-20T03:00:00Z", "2026-12-20T05:00:00Z");
    const [first, second, third] = nights("2026-12-21T04:23:00Z", [[failed], [], [failed]]);
    expect(first.news).toHaveLength(1);
    expect(second.state.reported["2026-12-20"]).toEqual([901]);
    expect(third.news).toEqual([]);
  });

  it("reports a main-only failure that later passes on rerun once", () => {
    const [first, second] = nights("2026-12-21T04:23:00Z", [
      [event(902, "main", "2026-12-20T03:00:00Z")],
      [event(902, "rerun", "2026-12-20T03:00:00Z", "2026-12-21T09:00:00Z")],
    ]);
    expect(first.news.map((n) => n.text)).toEqual([expect.stringContaining("failed on main")]);
    expect(second.news).toEqual([]);
  });

  it("drops the ids of days before the window, and keeps no test title", () => {
    const previous = { reported: { "2026-11-28": [5], "2026-11-29": [6] } };
    const result = { events: [event(903, "rerun", "2026-12-28T03:00:00Z", "2026-12-28T04:00:00Z")], incomplete: [], collectedAt: "2026-12-29T04:23:00.000Z" };
    const section = flakySection({ result, previous, repoUrl: REPO_URL });
    expect(section.state).toEqual({ reported: { "2026-11-29": [6], "2026-12-28": [903] } });
    expect(JSON.stringify(section.state)).not.toContain("tests/");
    // An incomplete night changes nothing.
    const incomplete = flakySection({ result: { ...result, incomplete: ["x"] }, previous, repoUrl: REPO_URL });
    expect(incomplete.state).toEqual(previous);
    expect(incomplete.news).toEqual([]);
  });
});

describe("the issue", () => {
  const BOT = { login: BOT_LOGIN, type: "Bot" };

  it("comments once on a test that flaked since the last report, and reopens a closed issue for it", async () => {
    const result = await collect();
    const issues = [];
    const calls = [];
    const api = {
      listIssues: async () => issues.map((i) => ({ ...i })),
      listComments: async () => [],
      createIssue: async ({ title, body }) => issues.push({ number: 1, state: "open", user: BOT, title, body }),
      updateIssue: async (number, fields) => {
        calls.push(["update", fields.state ?? null]);
        Object.assign(issues.find((i) => i.number === number), fields);
      },
      createComment: async (number, body) => calls.push(["comment", body]),
    };
    const sync = (r) => syncIssue({ api, date: "d", buildSections: (previous) => [flakySection({ result: r, previous: previous.flaky ?? null, repoUrl: REPO_URL })] });

    await sync(result);
    expect(issues).toHaveLength(1);
    issues[0].state = "closed";
    // The same window the next night: nothing new, closed and quiet.
    await sync({ ...result, collectedAt: "2026-12-30T04:23:00.000Z" });
    expect(calls).toEqual([["update", null]]);
    // A new failed job after that, passing on rerun: reopened, with a comment naming it.
    const later = structuredClone(result);
    const event = structuredClone(later.events.find((e) => e.job.id === 162087850478));
    Object.assign(event, { job: { ...event.job, id: 162087859999 }, failAt: "2026-12-30T09:00:00Z", passAt: "2026-12-30T10:00:00Z" });
    later.events.push(event);
    await sync({ ...later, collectedAt: "2026-12-31T04:23:00.000Z" });
    expect(calls.slice(1)).toEqual([["comment", expect.stringContaining("provider-session.test.ts")], ["update", "open"]]);
    const comment = calls[1][1];
    expect(comment.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(1);
    // The marker holds the failed job's id, never the test's name.
    const markerLine = comment.split("\n").find((l) => l.startsWith("<!-- test-health-comment:"));
    expect(markerLine).toContain('"keys":["flaky:162087859999"]');
    expect(markerLine).not.toContain("provider-session");
  });
});
