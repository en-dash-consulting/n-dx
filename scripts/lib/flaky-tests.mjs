/**
 * The flaky-test section of the nightly Test health report: which tests failed
 * and then passed on the same code in ci.yml over the last 30 days. Nothing is
 * kept between runs but the time of the last report; every run recomputes the
 * window from GitHub's own records.
 *
 * Two categories, never added together:
 *   rerun  a job failed on attempt N and the same-named job succeeded on a
 *          later attempt of the same run.
 *   main   a job failed on a push to main whose commit tree equals its PR
 *          head's tree, where the same-named job succeeded on that PR head,
 *          and it did not pass on a later attempt. Weaker evidence: it was
 *          not seen to pass again. A main failure that later passes is
 *          `rerun` only. A pass on another run of the same PR head is not
 *          counted: the merge commit that run tested may differ.
 *
 * Read from the attempt that failed: `runs/{id}/attempts/{n}/jobs` lists each
 * attempt's jobs, and a job id is its check-run id, so
 * `check-runs/{id}/annotations` are that attempt's failures. When only some
 * jobs are re-run, GitHub lists the others again in the new attempt under a
 * new id, with the same completed_at and no annotations; such a copy is
 * matched to its original by name and completed_at and counted once, as its
 * original. GitHub keeps at most 10 error annotations per step, so a job
 * with more failing tests names only 10 of them.
 *
 * An annotation names a test when its level is `failure` and its title reads
 * `[project] path/file.test.ts > suite > test` (no `[project] ` for root
 * tests; no ` > …` when the whole file failed). A job that names no test is
 * counted as one that lost its runner, ran out of time, or failed without
 * naming a test; one cancelled by a person or a newer run is not counted.
 *
 * Titles come from test names in any pull request, forks included: they reach
 * Markdown only through codeSpan, never the hidden state. Requests stop at a
 * fixed budget; a failed or skipped request makes the section incomplete, and
 * an incomplete section never reads as "no flaky tests".
 */

import { codeSpan } from "./test-health-report.mjs";

export const WINDOW_DAYS = 30;
/** Of the workflow token's 1,000 requests an hour; the issue and the other jobs need a few. */
export const REQUEST_BUDGET = 900;
export const CONCURRENCY = 8;
export const MAX_ROWS = 25;
export const MAX_NEWS = 20;
/** Jobs that only repeat other jobs' results. */
export const IGNORED_JOBS = new Set(["CI Gate", "CLI Smoke Parity"]);

const FAILED = new Set(["failure", "timed_out", "cancelled"]);
const TITLE_RE = /^(?:\[[^\]\n]+\] )?[^\s>]+\.(?:test|spec)\.[cm]?[jt]sx?(?: > .+)?$/s;
const LOST_RE = /not acquired by Runner|lost communication with the server|received a shutdown signal/i;
const TIMEOUT_RE = /exceeded the maximum execution time/i;
const DAY_MS = 86_400_000;

/** Whether an annotation title names a test (or a whole test file). */
export const isTestTitle = (title) => typeof title === "string" && TITLE_RE.test(title);

/** The operating system a job ran on, from its runner labels, then its name. */
export function jobOs(job) {
  const text = `${(job.labels ?? []).join(" ")} ${job.name ?? ""}`.toLowerCase();
  if (/ubuntu|linux/.test(text)) return "Linux";
  if (/windows/.test(text)) return "Windows";
  if (/macos/.test(text)) return "macOS";
  return "other";
}

/**
 * Each real execution once: `attempts[n - 1]` is attempt n's job list. A job
 * whose name and completed_at match one in an earlier attempt is a copy.
 */
export function originalExecutions(attempts) {
  const seen = new Set();
  const out = [];
  attempts.forEach((jobs, i) => {
    for (const job of jobs ?? []) {
      if (job.status !== "completed" || !job.completed_at) continue;
      const key = `${job.name}\n${job.completed_at}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ job, attempt: i + 1 });
    }
  });
  return out;
}

/** What a failed job's annotations say: tests, or why it failed without one. */
export function classifyJob(job, annotations) {
  const failures = annotations.filter((a) => a.annotation_level === "failure");
  const tests = [...new Set(failures.map((a) => a.title).filter(isTestTitle))];
  if (tests.length) return { kind: "tests", tests };
  const messages = annotations.map((a) => a.message ?? "").join("\n");
  if (LOST_RE.test(messages)) return { kind: "lost" };
  if (job.conclusion === "timed_out" || TIMEOUT_RE.test(messages)) return { kind: "timeout" };
  if (job.conclusion === "failure") return { kind: "no-test" };
  return { kind: "ignored" };
}

/**
 * The failed executions to read. `jobsByRun`: run id → attempts' job lists.
 * `mainByRun`: push-to-main run id → `{ sameTree, passedOnHead: Set<name> }`.
 */
export function findEvents(runs, jobsByRun, mainByRun) {
  const events = [];
  for (const run of runs) {
    const attempts = jobsByRun.get(run.id);
    if (!attempts) continue;
    const main = mainByRun.get(run.id);
    for (const { job, attempt } of originalExecutions(attempts)) {
      if (!FAILED.has(job.conclusion) || IGNORED_JOBS.has(job.name)) continue;
      const pass = attempts
        .slice(attempt)
        .flat()
        .filter((j) => j.name === job.name && j.conclusion === "success" && j.completed_at)
        .sort((a, b) => Date.parse(a.completed_at) - Date.parse(b.completed_at))[0];
      const mainSameTree = Boolean(main?.sameTree && main.passedOnHead.has(job.name));
      const base = { runId: run.id, attempt, job, os: jobOs(job), failAt: job.completed_at };
      if (pass) events.push({ ...base, category: "rerun", passAt: pass.completed_at, mainSameTree });
      else if (mainSameTree && job.conclusion !== "cancelled") events.push({ ...base, category: "main", mainSameTree });
    }
  }
  return events;
}

/** Runs `fn` over `items`, `limit` at a time. */
async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const isMainPush = (run) => run.event === "push" && run.head_branch === "main";

/**
 * Reads the last `days` of `workflow` runs through `get(repoRelativePath)`
 * (resolves to parsed JSON, throws with `.status` on failure) and returns
 * `{ events, incomplete: string[], requests, collectedAt }`, each event with
 * its `kind` (and `tests`) from classifyJob.
 */
export async function collectFlakes({ get, now = new Date(), workflow = "ci.yml", days = WINDOW_DAYS, budget = REQUEST_BUDGET, concurrency = CONCURRENCY }) {
  const incomplete = [];
  let requests = 0;
  let failed = 0;
  let firstFailure = null;
  let overBudget = false;
  const fetchJson = async (path) => {
    if (requests >= budget) {
      overBudget = true;
      return null;
    }
    requests++;
    try {
      return await get(path);
    } catch (err) {
      failed++;
      firstFailure ??= `GET ${path.split("?")[0]} (${err?.status ?? "no response"})`;
      return null;
    }
  };

  // 1. The window's completed runs.
  const since = new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 10);
  const runs = [];
  for (let page = 1; ; page++) {
    const body = await fetchJson(`/actions/workflows/${workflow}/runs?created=%3E%3D${since}&status=completed&exclude_pull_requests=true&per_page=100&page=${page}`);
    if (!body) break;
    const batch = body.workflow_runs ?? [];
    runs.push(...batch);
    if (batch.length < 100) break;
    if (runs.length >= 1000) {
      // GitHub lists at most 1,000 runs for a filtered query.
      if ((body.total_count ?? 0) > runs.length) incomplete.push(`only the newest ${runs.length} of ${body.total_count} runs are listed`);
      break;
    }
  }

  // 2. Each attempt's jobs: runs with more than one attempt, and failed pushes to main.
  const wanted = runs.filter((r) => r.run_attempt > 1 || (isMainPush(r) && r.conclusion === "failure"));
  const pairs = wanted.flatMap((run) => Array.from({ length: run.run_attempt }, (_, i) => ({ run, n: i + 1 })));
  const answers = await pool(pairs, concurrency, ({ run, n }) => fetchJson(`/actions/runs/${run.id}/attempts/${n}/jobs?per_page=100`));
  const jobsByRun = new Map();
  for (const run of wanted) {
    const attempts = pairs.flatMap((p, i) => (p.run === run ? [answers[i]] : []));
    // A run with an attempt missing is left out whole: its copies cannot be told apart.
    if (attempts.every(Boolean)) jobsByRun.set(run.id, attempts.map((a) => a.jobs ?? []));
  }

  // 3. For a push to main with a failed job: its PR's head, that head's tree, and which jobs passed there.
  const mainByRun = new Map();
  const headJobs = new Map();
  const mainRuns = wanted.filter(
    (r) => isMainPush(r) && jobsByRun.has(r.id) && originalExecutions(jobsByRun.get(r.id)).some(({ job }) => FAILED.has(job.conclusion)),
  );
  await pool(mainRuns, concurrency, async (run) => {
    const pulls = await fetchJson(`/commits/${run.head_sha}/pulls?per_page=100`);
    if (!pulls) return;
    const pr = pulls.find((p) => p.merge_commit_sha === run.head_sha) ?? pulls.find((p) => p.merged_at);
    const headSha = pr?.head?.sha;
    const headRuns = runs.filter((r) => headSha && r.head_sha === headSha && r.id !== run.id);
    const tree = headRuns.find((r) => r.head_commit?.tree_id)?.head_commit.tree_id;
    const sameTree = Boolean(tree && tree === run.head_commit?.tree_id);
    const passedOnHead = new Set();
    if (sameTree) {
      for (const head of headRuns) {
        if (!headJobs.has(head.id)) headJobs.set(head.id, fetchJson(`/actions/runs/${head.id}/jobs?per_page=100`));
        const body = await headJobs.get(head.id);
        for (const j of body?.jobs ?? []) if (j.conclusion === "success") passedOnHead.add(j.name);
      }
    }
    mainByRun.set(run.id, { sameTree, passedOnHead });
  });

  // 4. The failed attempts' annotations.
  const found = findEvents(runs, jobsByRun, mainByRun);
  const read = await pool(found, concurrency, async (event) => {
    const annotations = await fetchJson(`/check-runs/${event.job.id}/annotations?per_page=100`);
    return annotations ? { ...event, ...classifyJob(event.job, annotations) } : null;
  });

  if (overBudget) incomplete.push(`stopped at the budget of ${budget} requests`);
  if (failed) incomplete.push(`${failed} request${failed === 1 ? "" : "s"} failed, the first ${firstFailure}`);
  if (wanted.length > jobsByRun.size) incomplete.push(`${wanted.length - jobsByRun.size} of ${wanted.length} runs not read`);
  return { events: read.filter(Boolean), incomplete, requests, collectedAt: now.toISOString() };
}

/** One row per test, most frequent first, and the job counts that name no test. */
export function summarize(events) {
  const rows = new Map();
  const counts = { lost: 0, timeout: 0, "no-test": 0 };
  for (const e of events) {
    if (e.kind in counts) counts[e.kind]++;
    if (e.kind !== "tests") continue;
    for (const title of e.tests) {
      const row = rows.get(title) ?? { title, rerun: 0, main: 0, os: new Set(), last: null };
      row[e.category]++;
      row.os.add(e.os);
      if (!row.last || Date.parse(e.failAt) > Date.parse(row.last.failAt)) row.last = e;
      rows.set(title, row);
    }
  }
  const sorted = [...rows.values()].sort(
    (a, b) => b.rerun + b.main - (a.rerun + a.main) || Date.parse(b.last.failAt) - Date.parse(a.last.failAt) || (a.title < b.title ? -1 : 1),
  );
  return { rows: sorted, counts };
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = (iso) => String(iso).slice(0, 10);
const after = (iso, since) => since === null || Date.parse(iso) > Date.parse(since);

/**
 * The section. `result` is collectFlakes's answer; `previous` the section's
 * kept state (`{ since }`, the last complete collection). A test is news when
 * it flaked after `since`: a rerun by when the passing job finished, a main
 * failure by when it failed. A main failure reported before and since passed
 * on rerun is not news. An incomplete collection sends no news and keeps
 * `since`, so the next complete one reports what this one missed. Each line
 * of news is keyed by its failed job's id; the comment shows `maxNews` of
 * them and counts the rest with `moreNews`.
 */
export function flakySection({ result, previous = null, repoUrl, maxRows = MAX_ROWS, maxNews = MAX_NEWS, days = WINDOW_DAYS }) {
  const since = previous?.since ?? null;
  const complete = result.incomplete.length === 0;
  const { rows, counts } = summarize(result.events);
  const jobUrl = (e) => `${repoUrl}/actions/runs/${Number(e.runId)}/job/${Number(e.job.id)}`;

  const parts = [];
  if (!complete) {
    parts.push(
      `**Incomplete:** ${result.incomplete.map((r) => codeSpan(r)).join(", ")}. The counts are a lower bound: a test missing here may still be flaky.`,
    );
  }
  parts.push(
    `Tests that failed and then passed on the same code in ci.yml over the last ${days} days. **Passed on rerun**: failed, then passed on a later attempt of the same run. **Failed on main only**: failed on a push to main whose tree equals its PR head's, where the same job passed, and was not re-run to a pass. GitHub keeps at most 10 failure annotations per step, so a job with more names only 10.`,
  );
  if (rows.length) {
    const table = ["| Test | Passed on rerun | Failed on main only | OS | Last | Job |", "|---|---|---|---|---|---|"];
    for (const r of rows.slice(0, maxRows)) {
      table.push(`| ${codeSpan(r.title)} | ${r.rerun} | ${r.main} | ${[...r.os].sort().join(", ")} | ${day(r.last.failAt)} | [job](${jobUrl(r.last)}) |`);
    }
    parts.push(table.join("\n"));
    if (rows.length > maxRows) parts.push(`${plural(rows.length - maxRows, "more test")} not shown.`);
  } else if (complete) {
    parts.push(`No test failed and then passed on the same code in the last ${days} days.`);
  }
  parts.push(
    [
      `- Lost their runner: ${plural(counts.lost, "job")}`,
      `- Ran out of time: ${plural(counts.timeout, "job")}`,
      `- Failed without naming a test: ${plural(counts["no-test"], "job")}`,
    ].join("\n"),
  );

  const news = [];
  if (complete) {
    for (const e of result.events) {
      if (e.kind !== "tests") continue;
      const fresh = e.category === "main" ? after(e.failAt, since) : after(e.passAt, since) && !(e.mainSameTree && !after(e.failAt, since));
      if (!fresh) continue;
      const what = e.category === "main" ? "failed on main after passing on its PR" : "passed on rerun";
      // The failed job's id, numeric: never text from a test name.
      const key = `flaky:${Number(e.job.id)}`;
      for (const title of e.tests) news.push({ key, text: `${codeSpan(title)} ${what} (${e.os}, ${day(e.failAt)})` });
    }
  }

  const headline = !complete
    ? "**Flaky-test collection incomplete.**"
    : rows.length
      ? `**${plural(rows.length, "test")} failed and then passed on the same code in ${days} days.**`
      : null;
  return {
    id: "flaky",
    title: "Tests that pass only on rerun",
    markdown: parts.join("\n\n"),
    problems: [],
    news,
    maxNews,
    moreNews: (n) => `${plural(n, "more flaky test")} in the report`,
    headline,
    incomplete: !complete,
    state: { since: complete ? result.collectedAt : since },
  };
}
