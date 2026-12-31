import { describe, it, expect } from "vitest";
import {
  BOT_LOGIN,
  ISSUE_TITLE,
  IssueNotUpdatedError,
  MARKER,
  cacheSection,
  coverageSection,
  findTrackingIssue,
  keptKeys,
  markerKeys,
  publishReport,
  readState,
  renderReport,
  syncIssue,
  underPrefix,
} from "../../scripts/lib/test-health-report.mjs";

const FLOORS = { statements: 80, branches: 70, functions: 75, lines: 80 };
const OK = { statements: 90, branches: 80, functions: 85, lines: 90 };
const record = (suite, { below = [], tests = "passed", measured = true, reason = null } = {}) => ({
  suite,
  sha: "abc123",
  measured,
  reason,
  tests,
  scopes: measured ? [{ scope: "all", floors: FLOORS, measured: true, actual: { ...OK, ...Object.fromEntries(below.map((b) => [b.metric, b.actual])) }, below }] : [],
});
const BELOW = [{ metric: "lines", actual: 71.5, floor: 80 }];
const BOT = { login: BOT_LOGIN, type: "Bot" };

/**
 * An in-memory repository: issues and their comments, kept between calls, a
 * clock that moves one minute per call, and a log of every write. `failNext`
 * makes the next call of that kind ("comment", "update", "listComments") throw
 * a 503 before it changes anything.
 */
function fakeApi(issues = []) {
  const calls = [];
  const comments = [];
  const failing = new Set();
  let minute = 0;
  const tick = () => new Date(Date.UTC(2026, 11, 29, 4, 30) + minute++ * 60_000).toISOString();
  const maybeFail = (kind) => {
    if (!failing.delete(kind)) return;
    calls.push(["failed", kind]);
    throw Object.assign(new Error(`${kind}: 503 Service Unavailable`), { status: 503 });
  };
  return {
    calls,
    issues,
    comments,
    now: tick,
    failNext: (kind) => failing.add(kind),
    async listIssues() {
      return issues.map((i) => ({ ...i }));
    },
    async listComments(number, since) {
      maybeFail("listComments");
      return comments.filter((c) => c.issue === number && (since === null || c.created_at >= since)).map((c) => ({ ...c }));
    },
    async createIssue({ title, body }) {
      calls.push(["create", title]);
      issues.push({ number: 100 + issues.length, state: "open", user: BOT, title, body });
    },
    async updateIssue(number, fields) {
      maybeFail("update");
      calls.push(["update", number, fields.state ?? null]);
      Object.assign(issues.find((i) => i.number === number), fields);
    },
    async createComment(number, body, user = BOT) {
      maybeFail("comment");
      calls.push(["comment", number, body]);
      comments.push({ issue: number, user, body, created_at: tick() });
    },
  };
}

const sync = (api, records, opts = {}) =>
  syncIssue({
    api,
    date: "2026-12-29 04:30 UTC",
    now: api.now?.(),
    buildSections: (previous) => [coverageSection({ records, expected: records.map((r) => r.suite), sha: "abc123", previous: previous.coverage ?? null, ...opts })],
  });

/** The `- ` lines of every comment posted, in order. */
const postedLines = (api) => api.calls.filter((c) => c[0] === "comment").flatMap((c) => c[2].split("\n").filter((l) => l.startsWith("- ")));

describe("coverage section", () => {
  it("names a suite below its floor with its number and floor", () => {
    const section = coverageSection({ records: [record("rex", { below: BELOW }), record("web")], expected: ["rex", "web"], sha: "abc123" });
    expect(section.problems.map((p) => p.text)).toEqual(["rex: lines 71.50 below its floor 80"]);
    expect(section.markdown).toContain("**71.50 / 80**");
  });

  it("reports an expected suite with no result as not measured", () => {
    const section = coverageSection({ records: [record("rex")], expected: ["root", "rex"], sha: "abc123" });
    expect(section.problems).toEqual([{ key: "coverage:unmeasured:root", text: "root: coverage not measured (no coverage result was uploaded)" }]);
    expect(section.markdown).toContain("**not measured**");
  });

  it("reports a test failure apart from a drop below a floor", () => {
    const section = coverageSection({ records: [record("hench", { tests: "failed", below: BELOW })], expected: ["hench"], sha: "abc123" });
    expect(section.problems.map((p) => p.key)).toEqual(["coverage:tests:hench", "coverage:below:hench:all:lines"]);
  });

  it("keeps showing the last numbers with their commit when coverage was skipped", () => {
    const previous = { sha: "old999", records: [record("rex", { below: BELOW })] };
    const section = coverageSection({ records: [], expected: ["rex"], skipped: true, previous, sha: "abc123" });
    expect(section.markdown).toContain("from old999");
    expect(section.markdown).toContain("71.50 / 80");
    expect(section.state).toBe(previous);
    expect(section.problems.map((p) => p.key)).toEqual(["coverage:below:rex:all:lines"]);
  });
});

describe("Actions cache section", () => {
  const GB = 1024 ** 3;
  const usage = (gb, count = 67) => ({ full_name: "o/r", active_caches_size_in_bytes: Math.round(gb * GB), active_caches_count: count });

  it("shows the total and the count under the limit, with no problem", () => {
    const s = cacheSection({ usage: usage(3.6, 20) });
    expect(s.markdown).toBe("3.60 GB in 20 caches, of GitHub's 10 GB limit.");
    expect(s.problems).toEqual([]);
    expect(s.incomplete).toBeFalsy();
  });

  it("marks a total over 10 GB as a problem, so the first report over it comments", async () => {
    const s = cacheSection({ usage: usage(10.69) });
    expect(s.markdown).toBe("**10.69 GB in 67 caches, over GitHub's 10 GB limit**: it evicts the least recently used.");
    expect(s.problems).toEqual([{ key: "cache:over-limit", text: "Actions caches: 10.69 GB, over GitHub's 10 GB limit" }]);
    const api = fakeApi([{ number: 7, state: "open", user: BOT, body: `${MARKER}` }]);
    const over = (gb) => syncIssue({ api, buildSections: () => [cacheSection({ usage: usage(gb) })], runUrl: null, date: "d" });
    await over(10.69);
    expect(api.calls.filter((c) => c[0] === "comment")).toEqual([["comment", 7, expect.stringContaining("10.69 GB, over GitHub's 10 GB limit")]]);
    await over(10.8);
    expect(api.calls.filter((c) => c[0] === "comment")).toHaveLength(1);
  });

  it("says so when the lookup failed, and never reads as nothing wrong", () => {
    const s = cacheSection({ error: new Error("GET /actions/cache/usage: 403 `nope`") });
    expect(s.markdown).toBe("Cache size not read: `GET /actions/cache/usage: 403 'nope'`");
    expect(s.problems).toEqual([]);
    expect(s.incomplete).toBe(true);
    expect(renderReport({ sections: [s], runUrl: null, date: "d" })).not.toContain("Nothing wrong");
  });

  describe("an alert whose lookup failed", () => {
    const failed = { error: new Error("503") };
    const night = (api, input) => syncIssue({ api, now: api.now(), buildSections: () => [cacheSection(input)], runUrl: null, date: "d" });
    const notified = (api) => api.calls.filter((c) => c[0] === "create" || c[0] === "comment").length;

    it("is kept through a failed lookup, so going over again notifies nobody", async () => {
      const api = fakeApi();
      await night(api, { usage: usage(10.69) });
      await night(api, failed);
      expect(readState(api.issues[0].body).reported).toEqual(["cache:over-limit"]);
      await night(api, { usage: usage(10.7) });
      expect(notified(api)).toBe(1);
      expect(api.calls.map((c) => c[0])).toEqual(["create", "update", "update"]);
    });

    it("is not new again when a person closed the issue in between", async () => {
      const api = fakeApi();
      await night(api, { usage: usage(10.69) });
      api.issues[0].state = "closed";
      await night(api, failed);
      await night(api, { usage: usage(10.7) });
      expect(notified(api)).toBe(1);
      expect(api.issues[0].state).toBe("closed");
    });

    it("clears only on a size read at or under the limit, so going over after that is new", async () => {
      const api = fakeApi();
      await night(api, { usage: usage(10.69) });
      await night(api, failed);
      await night(api, { usage: usage(10) });
      expect(readState(api.issues[0].body).reported).toEqual([]);
      await night(api, { usage: usage(10.7) });
      expect(notified(api)).toBe(2);
    });

    it("is named in the report, which never reads as nothing wrong", () => {
      const body = renderReport({ sections: [cacheSection(failed)], runUrl: null, date: "d", reported: ["cache:over-limit"] });
      expect(body).not.toContain("Nothing wrong");
      expect(body).toContain("**1 earlier alert not checked.**");
      expect(body).toContain("Reported before and not checked this time: `cache:over-limit`.");
      expect(body).not.toContain("problem");
    });
  });
});

describe("a suite that was not measured", () => {
  const night = (api, records) =>
    syncIssue({
      api,
      now: api.now(),
      date: "d",
      buildSections: (previous) => [coverageSection({ records, expected: ["rex", "web"], sha: "abc123", previous: previous.coverage ?? null })],
    });

  it("keeps its earlier alerts, so it is not newly below the next night", async () => {
    const api = fakeApi();
    await night(api, [record("rex", { below: BELOW, tests: "failed" }), record("web")]);
    await night(api, [record("web")]);
    expect(readState(api.issues[0].body).reported).toEqual(["coverage:unmeasured:rex", "coverage:tests:rex", "coverage:below:rex:all:lines"]);
    expect(api.issues[0].body).toContain("Reported before and not checked this time: `coverage:tests:rex`, `coverage:below:rex:all:lines`.");
    await night(api, [record("rex", { below: BELOW, tests: "failed" }), record("web")]);
    expect(postedLines(api)).toEqual(["- rex: coverage not measured (no coverage result was uploaded)"]);
  });

  it("keeps the tests alert only when its tests did not run", () => {
    const sections = [coverageSection({ records: [record("rex", { measured: false, tests: "passed" })], expected: ["rex"], sha: "abc123" })];
    expect(keptKeys(sections, ["coverage:below:rex:all:lines", "coverage:tests:rex"])).toEqual([["coverage:below:rex:all:lines"]]);
  });

  it("never covers another suite whose name starts the same", () => {
    const sections = [coverageSection({ records: [record("web", { measured: false }), record("web-x")], expected: ["web", "web-x"], sha: "abc123" })];
    expect(keptKeys(sections, ["coverage:below:web-x:all:lines", "coverage:tests:web-x", "coverage:below:web:all:lines"])).toEqual([["coverage:below:web:all:lines"]]);
    expect(underPrefix("coverage:below:rexx:all:lines", "coverage:below:rex")).toBe(false);
    expect(underPrefix("coverage:below:rex", "coverage:below:rex")).toBe(true);
  });

  it("keeps every coverage alert when coverage was skipped with no earlier numbers", () => {
    const section = coverageSection({ records: [], expected: ["rex"], skipped: true, previous: null, sha: "abc123" });
    expect(keptKeys([section], ["coverage:below:rex:all:lines", "coverage:unmeasured:web", "cache:over-limit"])).toEqual([["coverage:below:rex:all:lines", "coverage:unmeasured:web"]]);
  });
});

describe("report state", () => {
  it("round-trips through the body, with no way to close the comment early", () => {
    const sections = [coverageSection({ records: [record("rex", { measured: false, reason: "a --> b" })], expected: ["rex"], sha: "abc123" })];
    const body = renderReport({ sections, date: "d" });
    expect(body).toContain(MARKER);
    const stateLine = body.split("\n").find((l) => l.startsWith("<!-- test-health-state:"));
    expect(stateLine.indexOf("-->")).toBe(stateLine.length - 3);
    expect(readState(body).reported).toEqual(["coverage:unmeasured:rex"]);
    expect(readState(body).sections.coverage.records[0].reason).toBe("a --> b");
  });

  it("treats unreadable state as nothing reported", () => {
    expect(readState(`${MARKER}\n<!-- test-health-state: {not json -->`)).toEqual({ reported: [], sections: {}, savedAt: null });
    expect(readState(undefined)).toEqual({ reported: [], sections: {}, savedAt: null });
  });
});

describe("tracking issue", () => {
  const ours = { number: 7, state: "open", user: BOT, body: `report\n${MARKER}` };

  it("never takes an issue someone else opened, even with the marker", () => {
    const impostor = { number: 9, state: "open", user: { login: "someone", type: "User" }, body: MARKER };
    const fakeBot = { number: 10, state: "open", user: { login: BOT_LOGIN, type: "User" }, body: MARKER };
    expect(findTrackingIssue([impostor, fakeBot])).toBeNull();
    expect(findTrackingIssue([impostor, ours, fakeBot]).number).toBe(7);
  });

  it("ignores the bot's issues without the marker, and pull requests", () => {
    expect(findTrackingIssue([{ ...ours, body: "other" }, { ...ours, pull_request: {} }])).toBeNull();
  });

  it("prefers an open issue over a newer closed one", () => {
    expect(findTrackingIssue([{ ...ours, number: 20, state: "closed" }, ours]).number).toBe(7);
  });
});

describe("syncing the issue", () => {
  it("opens no issue when nothing is wrong", async () => {
    const api = fakeApi();
    const result = await sync(api, [record("rex")]);
    expect(result.action).toBe("none");
    expect(api.calls).toEqual([]);
  });

  it("opens one issue naming the suite below its floor", async () => {
    const api = fakeApi();
    await sync(api, [record("rex", { below: BELOW })]);
    expect(api.calls).toEqual([["create", ISSUE_TITLE]]);
    expect(api.issues[0].body).toContain("rex: lines 71.50 below its floor 80");
  });

  it("does not comment again on a problem already reported", async () => {
    const api = fakeApi();
    await sync(api, [record("rex", { below: BELOW })]);
    await sync(api, [record("rex", { below: [{ metric: "lines", actual: 70, floor: 80 }] })]);
    expect(api.calls).toEqual([["create", ISSUE_TITLE], ["update", 100, null]]);
    expect(api.issues[0].body).toContain("lines 70 below its floor 80");
  });

  it("comments on what is new, and only that", async () => {
    const api = fakeApi();
    await sync(api, [record("rex", { below: BELOW }), record("web")]);
    await sync(api, [record("rex", { below: BELOW }), record("web", { tests: "failed" })]);
    const comments = api.calls.filter((c) => c[0] === "comment");
    expect(comments).toHaveLength(1);
    expect(comments[0][2]).toContain("web: tests failed");
    expect(comments[0][2]).not.toContain("rex");
  });

  it("comments again when a problem returns after it was fixed", async () => {
    const api = fakeApi();
    await sync(api, [record("rex", { below: BELOW })]);
    await sync(api, [record("rex")]);
    await sync(api, [record("rex", { below: BELOW })]);
    expect(api.calls.filter((c) => c[0] === "comment")).toHaveLength(1);
  });

  it("reopens a closed issue with a comment for something new", async () => {
    const api = fakeApi();
    await sync(api, [record("rex", { below: BELOW })]);
    api.issues[0].state = "closed";
    await sync(api, [record("rex", { below: BELOW }), record("web", { measured: false, reason: "no coverage summary" })]);
    expect(api.calls.slice(1)).toEqual([["comment", 100, expect.stringContaining("web: coverage not measured")], ["update", 100, "open"]]);
  });

  it("rewrites a closed issue's body when nothing is new, without reopening or commenting", async () => {
    const api = fakeApi();
    await sync(api, [record("rex", { below: BELOW })]);
    api.issues[0].state = "closed";
    await sync(api, [record("rex", { below: [{ metric: "lines", actual: 70, floor: 80 }] })]);
    expect(api.calls.slice(1)).toEqual([["update", 100, null]]);
    expect(api.issues[0].state).toBe("closed");
    expect(api.issues[0].body).toContain("lines 70 below its floor 80");
  });

  it("reopens a closed issue with a comment when a fixed problem comes back", async () => {
    const api = fakeApi();
    await sync(api, [record("rex", { below: BELOW })]);
    api.issues[0].state = "closed";
    await sync(api, [record("rex")]);
    expect(api.issues[0].state).toBe("closed");
    await sync(api, [record("rex", { below: BELOW })]);
    expect(api.calls.slice(1)).toEqual([
      ["update", 100, null],
      ["comment", 100, expect.stringContaining("rex: lines 71.50 below its floor 80")],
      ["update", 100, "open"],
    ]);
  });

  it("treats a body with unreadable state as nothing reported", async () => {
    const api = fakeApi([{ number: 3, state: "open", user: BOT, body: `${MARKER}\n<!-- test-health-state: {oops -->` }]);
    await sync(api, [record("rex", { below: BELOW })]);
    expect(api.calls).toEqual([["comment", 3, expect.stringContaining("rex: lines")], ["update", 3, null]]);
  });

  it("opens its own issue beside one someone else opened with the marker", async () => {
    const api = fakeApi([{ number: 1, state: "open", user: { login: "someone", type: "User" }, body: MARKER }]);
    await sync(api, [record("rex", { below: BELOW })]);
    expect(api.calls).toEqual([["create", ISSUE_TITLE]]);
    expect(api.issues[0].body).toBe(MARKER);
  });

  it("keeps the last numbers in the body when coverage was skipped, without a comment", async () => {
    const api = fakeApi();
    await sync(api, [record("rex", { below: BELOW })]);
    await sync(api, [], { skipped: true });
    expect(api.calls).toEqual([["create", ISSUE_TITLE], ["update", 100, null]]);
    expect(api.issues[0].body).toContain("an earlier run of abc123 on main succeeded");
    expect(api.issues[0].body).toContain("71.50 / 80");
  });

  it("says coverage was not measured when skipped with no numbers, and opens no issue for that alone", async () => {
    const api = fakeApi();
    const result = await sync(api, [], { skipped: true });
    expect(result.action).toBe("none");
    expect(api.calls).toEqual([]);
    const firstLine = result.body.split("\n\n")[1];
    expect(firstLine).toMatch(/^\*\*Coverage not measured\.\*\* Updated /);
    expect(result.body).not.toContain("Nothing wrong");
    expect(result.body).toContain("an earlier run of abc123 on main succeeded. No numbers from it are recorded here.");
  });

  it("rewrites an existing issue without a comment when skipped with no numbers", async () => {
    const api = fakeApi([{ number: 7, state: "open", user: BOT, body: `old\n${MARKER}` }]);
    await sync(api, [], { skipped: true });
    expect(api.calls).toEqual([["update", 7, null]]);
    expect(api.issues[0].body).toContain("**Coverage not measured.**");
    expect(api.issues[0].body).not.toContain("Nothing wrong");
  });

  it("measures and notifies on the night after a failed publication of the same commit", async () => {
    const api = fakeApi([{ number: 7, state: "open", user: BOT, body: MARKER }]);
    api.failNext("comment");
    await expect(sync(api, [record("rex", { below: BELOW })])).rejects.toThrow(IssueNotUpdatedError);
    // That run failed, so `changed` does not skip the next one: coverage runs again and the alert is still new.
    await sync(api, [record("rex", { below: BELOW })]);
    expect(api.calls).toEqual([["failed", "comment"], ["comment", 7, expect.stringContaining("rex: lines 71.50 below its floor 80")], ["update", 7, null]]);
    expect(api.issues[0].body).not.toContain("Coverage did not run");
  });
});

describe("notify, then save", () => {
  const REX = [record("rex", { below: BELOW })];
  const REX_WEB = [record("rex", { below: BELOW }), record("web", { tests: "failed" })];
  const WEB_LINE = "- web: tests failed in the coverage run";
  const marker = (savedAt, keys) => `<!-- test-health-comment: ${JSON.stringify({ savedAt, keys })} -->`;

  /** An issue holding REX's report, open or closed. */
  async function reported(state = "open") {
    const api = fakeApi();
    await sync(api, REX);
    api.issues[0].state = state;
    api.calls.length = 0;
    return api;
  }

  for (const state of ["open", "closed"]) {
    it(`keeps the body when the post fails, then notifies once (${state} issue)`, async () => {
      const api = await reported(state);
      const before = api.issues[0].body;
      api.failNext("comment");
      await expect(sync(api, REX_WEB)).rejects.toThrow(IssueNotUpdatedError);
      expect(api.issues[0]).toMatchObject({ body: before, state });
      await sync(api, REX_WEB);
      expect(postedLines(api)).toEqual([WEB_LINE]);
      expect(api.issues[0].state).toBe("open");
      expect(api.issues[0].body).toContain("web: tests failed");
      await sync(api, REX_WEB);
      expect(postedLines(api)).toEqual([WEB_LINE]);
    });

    it(`posts nothing twice when the save fails after the post, and still reopens (${state} issue)`, async () => {
      const api = await reported(state);
      api.failNext("update");
      await expect(sync(api, REX_WEB)).rejects.toThrow(IssueNotUpdatedError);
      expect(postedLines(api)).toEqual([WEB_LINE]);
      expect(api.issues[0].state).toBe(state);
      await sync(api, REX_WEB);
      expect(postedLines(api)).toEqual([WEB_LINE]);
      expect(api.calls.at(-1)).toEqual(["update", 100, state === "closed" ? "open" : null]);
      expect(api.issues[0].body).toContain("web: tests failed");
      await sync(api, REX_WEB);
      expect(postedLines(api)).toEqual([WEB_LINE]);
    });
  }

  it("after a failed save, posts only the problem that is new since that post", async () => {
    const api = await reported();
    api.failNext("update");
    await expect(sync(api, REX_WEB)).rejects.toThrow();
    await sync(api, [...REX_WEB, record("hench", { tests: "failed" })]);
    expect(postedLines(api)).toEqual([WEB_LINE, "- hench: tests failed in the coverage run"]);
  });

  it("notifies again when a problem that was fixed comes back, although an old comment names its key", async () => {
    const api = await reported();
    await sync(api, REX_WEB);
    expect(api.comments[0].body).toContain('"coverage:tests:web"');
    await sync(api, REX);
    await sync(api, REX_WEB);
    expect(postedLines(api)).toEqual([WEB_LINE, WEB_LINE]);
  });

  it("ignores a marker in a comment someone else wrote", async () => {
    const api = await reported();
    const { savedAt } = readState(api.issues[0].body);
    const forged = marker(savedAt, ["coverage:tests:web"]);
    await api.createComment(100, forged, { login: "someone", type: "User" });
    await api.createComment(100, forged, { login: BOT_LOGIN, type: "User" });
    api.calls.length = 0;
    await sync(api, REX_WEB);
    expect(postedLines(api)).toEqual([WEB_LINE]);
  });

  it("saves nothing and posts nothing when the comments cannot be listed", async () => {
    const api = await reported("closed");
    const before = api.issues[0].body;
    api.failNext("listComments");
    await expect(sync(api, REX_WEB)).rejects.toThrow("listComments: 503");
    expect(api.issues[0]).toMatchObject({ body: before, state: "closed" });
    expect(postedLines(api)).toEqual([]);
  });

  it("accounts in the marker for the news counted only in N more", async () => {
    const api = await reported();
    const news = Array.from({ length: 5 }, (_, i) => ({ key: `flaky:${i + 1}`, text: `line ${i + 1}` }));
    const section = { id: "x", title: "X", markdown: "x", problems: [], news, maxNews: 2, moreNews: (n) => `${n} more in the report`, state: null };
    const run = () => syncIssue({ api, date: "d", now: api.now(), buildSections: () => [section] });
    api.failNext("update");
    await expect(run()).rejects.toThrow();
    expect(postedLines(api)).toEqual(["- line 1", "- line 2", "- 3 more in the report"]);
    expect(api.comments[0].body).toContain(`"keys":["flaky:1","flaky:2","flaky:3","flaky:4","flaky:5"]`);
    await run();
    expect(postedLines(api)).toHaveLength(3);
  });

  it("reads a marker only for the saved state it names, and an unreadable one as nothing", () => {
    expect(markerKeys(`x\n${marker("2026-12-29T04:30:00.000Z", ["a", 3])}`, "2026-12-29T04:30:00.000Z")).toEqual(["a"]);
    expect(markerKeys(marker("2026-12-28T04:30:00.000Z", ["a"]), "2026-12-29T04:30:00.000Z")).toEqual([]);
    expect(markerKeys("<!-- test-health-comment: {oops -->", null)).toEqual([]);
    expect(markerKeys(`<!-- test-health-comment: {"keys":["a"]} -->`, null)).toEqual([]);
  });
});

describe("publishing the report", () => {
  const REX = [record("rex", { below: BELOW })];
  const publish = (api, write, issue = true) =>
    publishReport({
      api,
      issue,
      date: "d",
      write,
      buildSections: (previous) => [coverageSection({ records: REX, expected: ["rex"], sha: "abc123", previous: previous.coverage ?? null })],
    });

  it("writes the report and fails when the issue cannot be updated", async () => {
    const api = fakeApi([{ number: 7, state: "open", user: BOT, body: MARKER }]);
    api.failNext("comment");
    const written = [];
    await expect(publish(api, (b) => written.push(b))).rejects.toThrow(IssueNotUpdatedError);
    expect(written).toHaveLength(1);
    expect(written[0]).toContain("rex: lines 71.50 below its floor 80");
    expect(written[0]).toContain("**The tracking issue was not updated:** `comment: 503 Service Unavailable`");
  });

  it("writes the report and fails when the issues cannot even be listed", async () => {
    const api = { listIssues: async () => { throw new Error("GET /issues: 502"); } };
    const written = [];
    await expect(publish(api, (b) => written.push(b))).rejects.toThrow("GET /issues: 502");
    expect(written[0]).toContain("rex: lines 71.50 below its floor 80");
    expect(written[0]).toContain("`GET /issues: 502`");
  });

  it("writes the report and leaves the issue alone without --issue", async () => {
    const api = fakeApi();
    const written = [];
    expect(await publish(api, (b) => written.push(b), false)).toMatchObject({ action: "none", issue: false });
    expect(written[0]).toContain("rex: lines");
    expect(api.calls).toEqual([]);
  });
});
