/**
 * scripts/ci-runner-retry.mjs against a fake GitHub API: an injected fetch
 * and sleep, so nothing touches the network or really waits.
 */
import { describe, expect, it } from "vitest";
import { main } from "../../scripts/ci-runner-retry.mjs";
import { CI_GATE_NAME, LOST_TEXT, WAIT_MS } from "../../scripts/lib/runner-retry.mjs";

const REPO = "owner/repo";
const PERSON = "The run was canceled by @someone.";

const baseRun = {
  id: 100,
  run_number: 50,
  run_attempt: 1,
  workflow_id: 9,
  path: ".github/workflows/ci.yml",
  status: "completed",
  event: "pull_request",
  head_branch: "feature",
  head_sha: "abc",
  head_repository: { full_name: REPO, owner: { login: "owner" } },
  html_url: "https://github.com/owner/repo/actions/runs/100",
};
const ok = (id, name) => ({ id, name, conclusion: "success", runner_name: "r", steps: [{}] });
const lost = (id, name) => ({ id, name, conclusion: "cancelled", runner_name: null, steps: [] });
const ACTIONS_BOT = { login: "github-actions[bot]", type: "Bot" };
const openPr = { number: 7, state: "open", head: { ref: "feature", sha: "abc", repo: { full_name: REPO } } };

/**
 * A fake GitHub. `world` holds the run, jobs per attempt, annotations per job
 * id, pulls, workflow runs and comments; `afterSleep` changes it during the
 * wait. Returns the io for main() plus the recorded calls.
 */
function fakeGitHub(world, { dryRun = false, afterSleep, rerunError } = {}) {
  const calls = [];
  const logs = [];
  const summaries = [];
  const json = (status, data) => ({ ok: status < 400, status, text: async () => JSON.stringify(data) });
  const fetch = async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    const method = init.method;
    calls.push({ method, path: pathname, query: searchParams.toString(), body: init.body && JSON.parse(init.body) });
    let m;
    if (method === "GET" && pathname === `/repos/${REPO}/actions/runs/100`) return json(200, world.run);
    if (method === "GET" && (m = /\/actions\/runs\/100\/attempts\/(\d+)\/jobs$/.exec(pathname))) {
      return json(200, { jobs: world.jobs[m[1]] ?? [] });
    }
    if (method === "GET" && (m = /\/check-runs\/(\d+)\/annotations$/.exec(pathname))) {
      return json(200, (world.annotations[m[1]] ?? []).map((message) => ({ message })));
    }
    if (method === "GET" && pathname === `/repos/${REPO}/pulls`) return json(200, world.pulls ?? []);
    if (method === "GET" && pathname.startsWith(`/repos/${REPO}/git/ref/heads/`)) {
      return world.branchSha ? json(200, { object: { sha: world.branchSha } }) : json(404, { message: "Not Found" });
    }
    if (method === "GET" && pathname === `/repos/${REPO}/actions/workflows/9/runs`) return json(200, { workflow_runs: world.runs ?? [] });
    if (method === "POST" && pathname === `/repos/${REPO}/actions/runs/100/rerun-failed-jobs`) {
      return rerunError ? json(rerunError.status, { message: rerunError.message }) : json(201, {});
    }
    if (method === "GET" && pathname === `/repos/${REPO}/issues/7/comments`) return json(200, world.comments ?? []);
    if (method === "POST" && pathname === `/repos/${REPO}/issues/7/comments`) return json(201, {});
    if (method === "PATCH" && pathname.startsWith(`/repos/${REPO}/issues/comments/`)) return json(200, {});
    return json(500, { message: `unexpected ${method} ${pathname}` });
  };
  const sleeps = [];
  const io = {
    env: { GITHUB_REPOSITORY: REPO, GITHUB_TOKEN: "t", RUN_ID: "100", DRY_RUN: dryRun ? "true" : "false" },
    fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
      afterSleep?.(world);
    },
    log: (line) => logs.push(line),
    writeSummary: (text) => summaries.push(text),
  };
  const writes = () => calls.filter((c) => c.method !== "GET");
  return { io, calls, logs, summaries, sleeps, writes };
}

const lostWorld = (over = {}) => ({
  run: { ...baseRun },
  jobs: { 1: [ok(1, "Build & Validate"), lost(2, "Tests (macOS, web)")] },
  annotations: { 2: [LOST_TEXT] },
  pulls: [openPr],
  runs: [],
  ...over,
});

describe("ci-runner-retry", () => {
  it("waits 10 minutes, checks again and re-runs the failed jobs", async () => {
    const gh = fakeGitHub(lostWorld());
    expect(await main(gh.io)).toBe(0);
    expect(gh.sleeps).toEqual([WAIT_MS]);
    expect(WAIT_MS).toBe(600_000);
    expect(gh.writes().map((c) => `${c.method} ${c.path}`)).toEqual([`POST /repos/${REPO}/actions/runs/100/rerun-failed-jobs`]);
    // Read twice: once before the wait, once after.
    expect(gh.calls.filter((c) => c.path === `/repos/${REPO}/actions/runs/100`)).toHaveLength(2);
    expect(gh.summaries.at(-1)).toContain("`retry`");
  });

  it("re-runs a run whose CI Gate failed only because a test job was lost", async () => {
    const gate = { id: 3, name: CI_GATE_NAME, conclusion: "failure", runner_name: "GitHub Actions 3", steps: [{ name: "Check results" }] };
    const gh = fakeGitHub(lostWorld({ jobs: { 1: [ok(1, "Build & Validate"), lost(2, "Tests (macOS, web)"), gate] } }));
    expect(await main(gh.io)).toBe(0);
    expect(gh.sleeps).toEqual([WAIT_MS]);
    expect(gh.writes().map((c) => `${c.method} ${c.path}`)).toEqual([`POST /repos/${REPO}/actions/runs/100/rerun-failed-jobs`]);
  });

  it("finds the PR by head owner and branch", async () => {
    const gh = fakeGitHub(lostWorld());
    await main(gh.io);
    const pulls = gh.calls.find((c) => c.path === `/repos/${REPO}/pulls`);
    expect(new URLSearchParams(pulls.query).get("head")).toBe("owner:feature");
  });

  it("makes no write call and does not wait on a dry run", async () => {
    const gh = fakeGitHub(lostWorld(), { dryRun: true });
    expect(await main(gh.io)).toBe(0);
    expect(gh.sleeps).toEqual([]);
    expect(gh.writes()).toEqual([]);
    expect(gh.summaries[0]).toContain("Dry run: would wait 10 minutes");
  });

  it("recognises a lost job carried over without its annotation from an earlier attempt", async () => {
    const carried = { ...lost(12, "Tests (macOS, web)"), started_at: "2026-12-20T10:05:00Z", completed_at: "2026-12-20T10:00:00Z" };
    const world = lostWorld({
      run: { ...baseRun, run_attempt: 3 },
      jobs: {
        1: [ok(1, "Build & Validate"), lost(2, "Tests (macOS, web)")],
        2: [ok(5, "Build & Validate"), lost(6, "Tests (macOS, web)")],
        3: [ok(11, "Build & Validate"), carried],
      },
      annotations: { 2: [LOST_TEXT], 6: [] },
    });
    const gh = fakeGitHub(world);
    expect(await main(gh.io)).toBe(0);
    expect(gh.writes()).toHaveLength(1);
    // Newest first: attempt 2's copy had nothing, attempt 1's had the annotation.
    const read = gh.calls.filter((c) => c.path.endsWith("/annotations")).map((c) => c.path.split("/")[5]);
    expect(read.slice(0, 3)).toEqual(["12", "6", "2"]);
  });

  it("does not treat a carried-over job as lost when no earlier copy has an annotation", async () => {
    const world = lostWorld({ run: { ...baseRun, run_attempt: 2 }, jobs: { 1: [lost(2, "T")], 2: [lost(3, "T")] }, annotations: {} });
    const gh = fakeGitHub(world);
    expect(await main(gh.io)).toBe(0);
    expect(gh.writes()).toEqual([]);
    expect(gh.summaries[0]).toContain("`no-lost-jobs`");
  });

  it("never re-runs beside a person's cancel", async () => {
    const world = lostWorld({
      jobs: { 1: [lost(2, "Tests (macOS, web)"), lost(3, "Tests (Windows, web)")] },
      annotations: { 2: [LOST_TEXT], 3: [PERSON] },
    });
    const gh = fakeGitHub(world);
    expect(await main(gh.io)).toBe(0);
    expect(gh.writes()).toEqual([]);
    expect(gh.sleeps).toEqual([]);
    expect(gh.summaries[0]).toContain("Tests \\(Windows, web\\): was cancelled by a person");
  });

  it("stops successfully when someone else re-ran it during the wait", async () => {
    const gh = fakeGitHub(lostWorld(), {
      afterSleep: (w) => {
        w.run = { ...w.run, run_attempt: 2, status: "in_progress" };
      },
    });
    expect(await main(gh.io)).toBe(0);
    expect(gh.writes()).toEqual([]);
    expect(gh.summaries[0]).toContain("`rerun-elsewhere`");
  });

  it("does not re-run when the second check finds the PR closed", async () => {
    const gh = fakeGitHub(lostWorld(), {
      afterSleep: (w) => {
        w.pulls = [{ ...openPr, state: "closed" }];
      },
    });
    expect(await main(gh.io)).toBe(0);
    expect(gh.writes()).toEqual([]);
    expect(gh.summaries[0]).toContain("`pr-closed`");
  });

  it("treats a 403 saying the run is already running as done, and fails on any other API error", async () => {
    const running = fakeGitHub(lostWorld(), { rerunError: { status: 403, message: "This workflow is already running" } });
    expect(await main(running.io)).toBe(0);
    expect(running.summaries[0]).toContain("`already-running`");
    const denied = fakeGitHub(lostWorld(), { rerunError: { status: 403, message: "Resource not accessible by integration" } });
    await expect(main(denied.io)).rejects.toThrow(/403: Resource not accessible/);
  });

  it("gives up at attempt 7: fails, prints ::error:: and posts one PR comment", async () => {
    const gh = fakeGitHub(lostWorld({ run: { ...baseRun, run_attempt: 7 }, jobs: { 7: [lost(2, "Tests (macOS, web)")] } }));
    expect(await main(gh.io)).toBe(1);
    expect(gh.sleeps).toEqual([]);
    expect(gh.logs.at(-1)).toMatch(/^::error::Runner retry gave up on run 100: /);
    const [post] = gh.writes();
    expect(post).toMatchObject({ method: "POST", path: `/repos/${REPO}/issues/7/comments` });
    expect(post.body.body).toContain("<!-- ndx-runner-retry run=100 -->");
    expect(post.body.body).toContain("Tests \\(macOS, web\\)");
  });

  it("updates the earlier give-up comment for the same run instead of posting another", async () => {
    const world = lostWorld({
      run: { ...baseRun, run_attempt: 7 },
      jobs: { 7: [lost(2, "T")] },
      comments: [{ id: 41, body: "other" }, { id: 42, body: "<!-- ndx-runner-retry run=100 -->\nold", user: ACTIONS_BOT }],
    });
    const gh = fakeGitHub(world);
    expect(await main(gh.io)).toBe(1);
    expect(gh.writes().map((c) => `${c.method} ${c.path}`)).toEqual([`PATCH /repos/${REPO}/issues/comments/42`]);
  });

  it("never edits another author's comment that carries the marker, and posts a new one", async () => {
    const marked = "<!-- ndx-runner-retry run=100 -->\nspoof";
    const world = lostWorld({
      run: { ...baseRun, run_attempt: 7 },
      jobs: { 7: [lost(2, "T")] },
      comments: [
        { id: 43, body: marked, user: { login: "mallory", type: "User" } },
        { id: 44, body: marked, user: { login: "github-actions[bot]", type: "User" } },
        { id: 45, body: marked, user: { login: "other-app[bot]", type: "Bot" } },
      ],
    });
    const gh = fakeGitHub(world);
    expect(await main(gh.io)).toBe(1);
    expect(gh.writes().map((c) => `${c.method} ${c.path}`)).toEqual([`POST /repos/${REPO}/issues/7/comments`]);
  });

  it("gives up without a comment for a run not from a pull request", async () => {
    const world = lostWorld({
      run: { ...baseRun, event: "push", head_branch: "main", run_attempt: 7 },
      jobs: { 7: [lost(2, "T")] },
      branchSha: "abc",
    });
    const gh = fakeGitHub(world);
    expect(await main(gh.io)).toBe(1);
    expect(gh.writes()).toEqual([]);
  });

  describe("a macOS full suite run started by hand", () => {
    const fullRun = { ...baseRun, path: ".github/workflows/macos-full.yml", event: "workflow_dispatch", head_branch: "release-prep" };
    const fullWorld = (over = {}) =>
      lostWorld({ run: fullRun, jobs: { 1: [ok(1, "Full macOS (web)"), lost(2, "Full macOS (hench)")] }, pulls: [], branchSha: "abc", ...over });

    it("re-runs the lost jobs once after the wait, checking the branch tip and not looking for a PR", async () => {
      const gh = fakeGitHub(fullWorld());
      expect(await main(gh.io)).toBe(0);
      expect(gh.sleeps).toEqual([WAIT_MS]);
      expect(gh.writes().map((c) => `${c.method} ${c.path}`)).toEqual([`POST /repos/${REPO}/actions/runs/100/rerun-failed-jobs`]);
      expect(gh.calls.filter((c) => c.path === `/repos/${REPO}/git/ref/heads/release-prep`)).toHaveLength(2);
      expect(gh.calls.some((c) => c.path === `/repos/${REPO}/pulls`)).toBe(false);
      const runs = gh.calls.find((c) => c.path === `/repos/${REPO}/actions/workflows/9/runs`);
      expect(Object.fromEntries(new URLSearchParams(runs.query))).toMatchObject({ branch: "release-prep", event: "workflow_dispatch" });
    });

    it("gives up at attempt 7 with exit 1 and no comment", async () => {
      const gh = fakeGitHub(fullWorld({ run: { ...fullRun, run_attempt: 7 }, jobs: { 7: [lost(2, "Full macOS (hench)")] } }));
      expect(await main(gh.io)).toBe(1);
      expect(gh.sleeps).toEqual([]);
      expect(gh.writes()).toEqual([]);
      expect(gh.logs.at(-1)).toMatch(/^::error::Runner retry gave up on run 100: /);
    });
  });

  it("refuses a run id or repository that is not one", async () => {
    const gh = fakeGitHub(lostWorld());
    await expect(main({ ...gh.io, env: { ...gh.io.env, RUN_ID: "1; rm -rf /" } })).rejects.toThrow(/RUN_ID/);
    await expect(main({ ...gh.io, env: { ...gh.io.env, GITHUB_REPOSITORY: "x" } })).rejects.toThrow(/GITHUB_REPOSITORY/);
    expect(gh.calls).toEqual([]);
  });
});
