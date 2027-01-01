#!/usr/bin/env node
/**
 * Re-runs a CI run whose only unsuccessful jobs were cancelled because GitHub
 * found no runner for them. Run by .github/workflows/runner-retry.yml; the
 * decisions are in scripts/lib/runner-retry.mjs, this file reads the GitHub
 * API, waits and writes. Node built-ins only (global fetch).
 *
 * Environment: GITHUB_REPOSITORY, GITHUB_TOKEN, RUN_ID, DRY_RUN ("true" makes
 * no write call and does not wait), GITHUB_STEP_SUMMARY, GITHUB_API_URL.
 * Exit 0 when nothing is to be done or the re-run started; 1 on giving up or
 * on any API error.
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  WAIT_MS,
  classifyJob,
  commentMarker,
  decide,
  decideFromJobs,
  giveUpComment,
  needsEarlierAttempt,
  oneLine,
  summaryMarkdown,
} from "./lib/runner-retry.mjs";

const PAGE = 100;

export class ApiError extends Error {
  constructor(method, path, status, message) {
    super(`${method} ${path} answered ${status}: ${message}`);
    this.status = status;
    this.apiMessage = message;
  }
}

/** A minimal GitHub REST client over an injected fetch. */
export function createApi({ fetch, token, baseUrl = "https://api.github.com" }) {
  async function request(method, path, body) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) throw new ApiError(method, path, response.status, data?.message ?? text);
    return data;
  }
  return {
    get: (path) => request("GET", path),
    post: (path, body) => request("POST", path, body),
    patch: (path, body) => request("PATCH", path, body),
    /** Every item of a paged list; `key` names the array in an object response. */
    async list(path, key) {
      const items = [];
      for (let page = 1; ; page++) {
        const sep = path.includes("?") ? "&" : "?";
        const data = await request("GET", `${path}${sep}per_page=${PAGE}&page=${page}`);
        const batch = key ? data[key] : data;
        items.push(...batch);
        if (batch.length < PAGE) return items;
      }
    },
  };
}

const segments = (branch) => branch.split("/").map(encodeURIComponent).join("/");

async function annotationMessages(api, repo, jobId) {
  const annotations = await api.list(`/repos/${repo}/check-runs/${jobId}/annotations`);
  return annotations.map((a) => String(a.message ?? ""));
}

/**
 * The run's latest-attempt jobs as `{ name, kind }`. A cancelled job with no
 * runner and no annotation was carried over from an earlier attempt: its
 * annotations are read from the newest earlier copy that has any.
 */
export async function classifiedJobs(api, repo, run) {
  const attemptJobs = (n) => api.list(`/repos/${repo}/actions/runs/${run.id}/attempts/${n}/jobs`, "jobs");
  const jobs = await attemptJobs(run.run_attempt);
  const earlier = new Map();
  const result = [];
  for (const job of jobs) {
    let messages = job.conclusion === "cancelled" ? await annotationMessages(api, repo, job.id) : [];
    if (needsEarlierAttempt(job, messages)) {
      for (let n = run.run_attempt - 1; n >= 1 && messages.length === 0; n--) {
        if (!earlier.has(n)) earlier.set(n, await attemptJobs(n));
        const copy = earlier.get(n).find((j) => j.name === job.name);
        if (copy) messages = await annotationMessages(api, repo, copy.id);
      }
    }
    result.push({ name: job.name, kind: classifyJob(job, messages) });
  }
  return result;
}

/** Reads everything the decision needs and decides. */
export async function assess(api, repo, runId) {
  const run = await api.get(`/repos/${repo}/actions/runs/${runId}`);
  const jobs = await classifiedJobs(api, repo, run);
  const early = decideFromJobs(run, jobs);
  if (early.action) return { run, decision: early };

  const state = { run, jobs };
  const headRepo = run.head_repository.full_name;
  if (run.event === "pull_request") {
    const head = new URLSearchParams({ state: "all", head: `${run.head_repository.owner.login}:${run.head_branch}` });
    state.pulls = await api.list(`/repos/${repo}/pulls?${head}`);
  } else {
    try {
      const ref = await api.get(`/repos/${headRepo}/git/ref/heads/${segments(run.head_branch)}`);
      state.branchSha = ref.object.sha;
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
      state.branchSha = null;
    }
  }
  const query = new URLSearchParams({ branch: run.head_branch, event: run.event, per_page: "50" });
  state.runs = (await api.get(`/repos/${repo}/actions/workflows/${run.workflow_id}/runs?${query}`)).workflow_runs;
  return { run, decision: decide(state) };
}

/**
 * Posts the give-up comment, or updates the one an earlier give-up for this run
 * posted. Anyone can write the marker on a public repository, so only a comment
 * by GitHub Actions counts as ours.
 */
async function postGiveUpComment(api, repo, run, decision) {
  const body = giveUpComment(repo, run, decision);
  const comments = await api.list(`/repos/${repo}/issues/${decision.pr.number}/comments`);
  const mine = comments.find(
    (c) =>
      c.user?.login === "github-actions[bot]" &&
      c.user?.type === "Bot" &&
      String(c.body ?? "").startsWith(commentMarker(run.id)),
  );
  if (mine) await api.patch(`/repos/${repo}/issues/comments/${mine.id}`, { body });
  else await api.post(`/repos/${repo}/issues/${decision.pr.number}/comments`, { body });
}

/**
 * The whole retry. `io` is `{ env, fetch, sleep, log, writeSummary }`; tests
 * pass fakes, so nothing touches the network or waits. Returns the exit code.
 */
export async function main({ env, fetch, sleep, log, writeSummary }) {
  const repo = env.GITHUB_REPOSITORY ?? "";
  const runId = env.RUN_ID ?? "";
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`GITHUB_REPOSITORY is not owner/name: ${oneLine(repo)}`);
  if (!/^\d+$/.test(runId)) throw new Error(`RUN_ID is not a run id: ${oneLine(runId)}`);
  const dryRun = env.DRY_RUN === "true";
  const api = createApi({ fetch, token: env.GITHUB_TOKEN, baseUrl: env.GITHUB_API_URL || undefined });

  const report = (run, decision, extra = {}) => {
    log(`runner-retry: run ${run.id} attempt ${run.run_attempt}: ${decision.action} (${decision.reason}) ${oneLine(decision.message)}`);
    writeSummary(summaryMarkdown(run, decision, extra));
  };

  let { run, decision } = await assess(api, repo, runId);
  if (decision.action === "retry" || decision.action === "give-up") {
    if (dryRun) {
      const would = decision.action === "retry" ? `would wait ${WAIT_MS / 60000} minutes, check again and re-run` : "would give up";
      report(run, { ...decision, message: `${decision.message} Dry run: ${would}.` }, { dryRun });
      return 0;
    }
  }

  if (decision.action === "retry") {
    const before = run.run_attempt;
    await sleep(WAIT_MS);
    ({ run, decision } = await assess(api, repo, runId));
    if (run.run_attempt !== before) {
      report(run, { ...decision, action: "none", reason: "rerun-elsewhere", message: `Attempt ${run.run_attempt} was started by someone else while waiting.` });
      return 0;
    }
    if (decision.action === "retry") {
      try {
        await api.post(`/repos/${repo}/actions/runs/${run.id}/rerun-failed-jobs`, {});
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 403 && /already running/i.test(error.apiMessage))) throw error;
        report(run, { ...decision, action: "none", reason: "already-running", message: "The run is already running again." });
        return 0;
      }
    }
  }

  report(run, decision);
  if (decision.action !== "give-up") return 0;
  if (run.event === "pull_request" && decision.pr) await postGiveUpComment(api, repo, run, decision);
  log(`::error::Runner retry gave up on run ${run.id}: ${oneLine(decision.message)}`);
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  main({
    env: process.env,
    fetch: globalThis.fetch,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: (line) => console.log(line),
    writeSummary: (text) => (summaryPath ? appendFileSync(summaryPath, text) : console.log(text)),
  }).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.log(`::error::Runner retry failed: ${oneLine(error.message)}`);
      process.exitCode = 1;
    },
  );
}
