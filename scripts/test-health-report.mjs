/**
 * The `report` job of .github/workflows/test-health.yml: reads the coverage
 * files scripts/coverage-floors.mjs wrote, with --flaky reads ci.yml's last
 * 30 days of runs for tests that passed only on rerun or failed on main only
 * (scripts/lib/flaky-tests.mjs), with --cache reads the repository's Actions
 * cache size, writes the report to the job summary and, with --issue, keeps
 * the one tracking issue up to date (scripts/lib/test-health-report.mjs holds
 * the rules).
 *
 * Usage:
 *   node scripts/test-health-report.mjs --coverage-dir <dir> --coverage-result <success|failure|skipped|cancelled>
 *     --sha <commit> [--run-url <url>] [--repo <owner/name> [--flaky] [--cache] [--issue]]
 *
 * --flaky, --cache and --issue need --repo and GH_TOKEN. GITHUB_STEP_SUMMARY, when
 * set, gets the report, also when the issue could not be updated; the job then
 * exits non-zero.
 */

import { appendFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveLabels } from "./lib/select-suites.mjs";
import { collectFlakes, flakySection } from "./lib/flaky-tests.mjs";
import { cacheSection, coverageSection, publishReport } from "./lib/test-health-report.mjs";
import { readWorkspaceManifests } from "./lib/workspace-manifests.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function parseArgs(argv) {
  const opts = { issue: false, flaky: false, cache: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--issue") opts.issue = true;
    else if (arg === "--flaky") opts.flaky = true;
    else if (arg === "--cache") opts.cache = true;
    else if (arg.startsWith("--")) opts[arg.slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = argv[++i];
    else throw new Error(`unexpected argument ${arg}`);
  }
  if (!opts.coverageResult || !opts.sha) throw new Error("--coverage-result and --sha are required");
  if ((opts.issue || opts.flaky || opts.cache) && !opts.repo) throw new Error("--issue, --flaky and --cache need --repo");
  return opts;
}

function readRecords(dir) {
  if (!dir || !existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf-8")));
}

/** GitHub's REST API with the workflow token. */
function githubApi(repo, token) {
  const call = async (method, path, body) => {
    const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw Object.assign(new Error(`${method} ${path}: ${res.status} ${await res.text()}`), { status: res.status });
    return res.json();
  };
  return {
    get: (path) => call("GET", path),
    // Listed, not searched: search lags behind writes.
    async listIssues() {
      const all = [];
      for (let page = 1; ; page++) {
        const batch = await call("GET", `/issues?state=all&creator=${encodeURIComponent("github-actions[bot]")}&per_page=100&page=${page}`);
        all.push(...batch);
        if (batch.length < 100) return all;
      }
    },
    createIssue: ({ title, body }) => call("POST", "/issues", { title, body }),
    updateIssue: (number, fields) => call("PATCH", `/issues/${number}`, fields),
    createComment: (number, body) => call("POST", `/issues/${number}/comments`, { body }),
    // `since` filters by last update, so a comment posted after it is never left out.
    async listComments(number, since) {
      const all = [];
      const after = since ? `&since=${encodeURIComponent(since)}` : "";
      for (let page = 1; ; page++) {
        const batch = await call("GET", `/issues/${number}/comments?per_page=100&page=${page}${after}`);
        all.push(...batch);
        if (batch.length < 100) return all;
      }
    },
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.coverageResult === "cancelled") {
    console.log("The coverage run was cancelled; nothing is reported.");
    return;
  }
  const resolved = resolveLabels(["all"], readWorkspaceManifests(ROOT));
  const records = readRecords(opts.coverageDir);
  let api = null;
  if (opts.repo) {
    const token = process.env.GH_TOKEN;
    if (!token) throw new Error("--issue, --flaky and --cache need GH_TOKEN");
    api = githubApi(opts.repo, token);
  }

  let flakes = null;
  if (opts.flaky) {
    // A collector bug must not cost the coverage section: it is reported as incomplete.
    flakes = await collectFlakes({ get: api.get }).catch((err) => ({
      events: [],
      incomplete: [`collection stopped: ${err?.message ?? err}`],
      requests: 0,
      collectedAt: new Date().toISOString(),
    }));
    console.log(`Flaky tests: ${flakes.events.length} failed executions read in ${flakes.requests} requests${flakes.incomplete.length ? `; incomplete: ${flakes.incomplete.join("; ")}` : ""}.`);
  }
  let cache = null;
  if (opts.cache) {
    cache = await api.get("/actions/cache/usage").then((usage) => ({ usage }), (error) => ({ error }));
    console.log(cache.error ? `Actions cache size not read: ${cache.error.message ?? cache.error}` : `Actions cache: ${cache.usage.active_caches_size_in_bytes} bytes in ${cache.usage.active_caches_count} caches.`);
  }
  const repoUrl = `${process.env.GITHUB_SERVER_URL ?? "https://github.com"}/${opts.repo}`;
  const buildSections = (previous) => [
    coverageSection({
      records,
      expected: resolved.labels,
      skipped: opts.coverageResult === "skipped",
      previous: previous.coverage ?? null,
      sha: opts.sha,
    }),
    ...(flakes ? [flakySection({ result: flakes, previous: previous.flaky ?? null, repoUrl })] : []),
    ...(cache ? [cacheSection(cache)] : []),
  ];
  const date = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";

  // The summary is written even when the issue cannot be updated; the job then fails.
  const write = (body) => {
    console.log(body);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, body);
  };
  const result = await publishReport({ api, issue: opts.issue, buildSections, runUrl: opts.runUrl, date, write });
  console.log(
    result.issue
      ? `Tracking issue: ${result.action}${result.number ? ` #${result.number}` : ""}${result.comment ? ", with a comment" : ""}`
      : "Not on main: the tracking issue is left alone.",
  );
}

main().catch((err) => {
  console.error(err.stack ?? String(err));
  process.exit(1);
});
