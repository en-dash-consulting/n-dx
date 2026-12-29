import { describe, it, expect } from "vitest";
import {
  BOT_LOGIN,
  ISSUE_TITLE,
  MARKER,
  cacheSection,
  coverageSection,
  findTrackingIssue,
  readState,
  renderReport,
  syncIssue,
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

/** An in-memory repository: issues plus a log of every write. */
function fakeApi(issues = []) {
  const calls = [];
  return {
    calls,
    issues,
    async listIssues() {
      return issues.map((i) => ({ ...i }));
    },
    async createIssue({ title, body }) {
      calls.push(["create", title]);
      issues.push({ number: 100 + issues.length, state: "open", user: BOT, title, body });
    },
    async updateIssue(number, fields) {
      calls.push(["update", number, fields.state ?? null]);
      Object.assign(issues.find((i) => i.number === number), fields);
    },
    async createComment(number, body) {
      calls.push(["comment", number, body]);
    },
  };
}

const sync = (api, records, opts = {}) =>
  syncIssue({
    api,
    date: "2026-12-29 04:30 UTC",
    buildSections: (previous) => [coverageSection({ records, expected: records.map((r) => r.suite), sha: "abc123", previous: previous.coverage ?? null, ...opts })],
  });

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
    expect(readState(`${MARKER}\n<!-- test-health-state: {not json -->`)).toEqual({ reported: [], sections: {} });
    expect(readState(undefined)).toEqual({ reported: [], sections: {} });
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
    expect(api.calls.slice(1)).toEqual([["update", 100, "open"], ["comment", 100, expect.stringContaining("web: coverage not measured")]]);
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
      ["update", 100, "open"],
      ["comment", 100, expect.stringContaining("rex: lines 71.50 below its floor 80")],
    ]);
  });

  it("treats a body with unreadable state as nothing reported", async () => {
    const api = fakeApi([{ number: 3, state: "open", user: BOT, body: `${MARKER}\n<!-- test-health-state: {oops -->` }]);
    await sync(api, [record("rex", { below: BELOW })]);
    expect(api.calls).toEqual([["update", 3, null], ["comment", 3, expect.stringContaining("rex: lines")]]);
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
    expect(api.issues[0].body).toContain("this commit was already checked");
    expect(api.issues[0].body).toContain("71.50 / 80");
  });
});
