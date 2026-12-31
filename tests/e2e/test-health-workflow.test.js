/**
 * The nightly Test health workflow (.github/workflows/test-health.yml) checks
 * every coverage floor, off pull requests, with only the permissions it needs.
 * Read as text through tests/helpers/github-workflow.js.
 */

import { afterEach, describe, it, expect } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { removeTempDirSync } from "../temp-dir.mjs";
import { resolveLabels } from "../../scripts/lib/select-suites.mjs";
import { readWorkspaceManifests } from "../../scripts/lib/workspace-manifests.mjs";
import { block, jobScalar, matrixCombinations, meaningful, parseJobs, parseSteps, substitute } from "../helpers/github-workflow.js";

const ROOT = join(import.meta.dirname, "../..");
const DIR = join(ROOT, ".github/workflows");
const read = (file) => readFileSync(join(DIR, file), "utf-8").replace(/\r\n/g, "\n");
const TEXT = read("test-health.yml");
const JOBS = parseJobs(TEXT);

/** The keys directly under a top-level `key:`. */
function topLevelKeys(text, key) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l === `${key}:`);
  if (start < 0) return null;
  const keys = [];
  for (const l of lines.slice(start + 1)) {
    if (meaningful(l) && /^\S/.test(l)) break;
    const m = /^ {2}([\w-]+):/.exec(l);
    if (m) keys.push(m[1]);
  }
  return keys;
}

/** A job's `permissions:` as `{ scope: access }`. */
function jobPermissions(lines) {
  const perms = block(lines, "permissions", 4);
  if (!perms) return null;
  return Object.fromEntries(perms.filter(meaningful).map((l) => /^ {6}([\w-]+):\s*(\S+)/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
}

describe("test-health.yml", () => {
  it("covers exactly the suites `run-all-tests.mjs all` selects, each once", () => {
    const { labels } = resolveLabels(["all"], readWorkspaceManifests(ROOT));
    const covered = matrixCombinations(JOBS.coverage).flatMap((c) => c.suites.split(","));
    expect([...covered].sort()).toEqual([...labels].sort());
    expect(new Set(covered).size).toBe(covered.length);
  });

  it("runs the floors with --coverage for each leg's suites, then writes the results also after a failure", () => {
    const steps = parseSteps(JOBS.coverage);
    const run = steps.find((s) => /run-all-tests\.mjs "\$SUITES" --coverage/.test(s.run));
    const write = steps.find((s) => s.run.includes("scripts/coverage-floors.mjs"));
    const upload = steps.find((s) => (s.uses ?? "").startsWith("actions/upload-artifact@"));
    expect(run?.SUITES).toBe("${{ matrix.suites }}");
    expect(write.index).toBeGreaterThan(run.index);
    expect(write.if).toBe("${{ !cancelled() }}");
    expect(upload.if).toBe("${{ !cancelled() }}");
    expect(upload.index).toBeGreaterThan(write.index);
    expect(jobScalar(JOBS.coverage, "runs-on")).toBe("ubuntu-latest");
    expect(steps.find((s) => s["node-version"])["node-version"]).toBe("22");
    expect(block(block(JOBS.coverage, "strategy", 4), "matrix", 6)).not.toBeNull();
    expect(JOBS.coverage.some((l) => /^ {6}fail-fast: false/.test(l))).toBe(true);
  });

  it("starts only on a schedule off the hour and by hand", () => {
    expect(topLevelKeys(TEXT, "on")).toEqual(["schedule", "workflow_dispatch"]);
    const cron = /cron:\s*"(\S+) /.exec(TEXT);
    expect(cron).not.toBeNull();
    expect(cron[1]).not.toBe("0");
  });

  it("holds no permission by default and only what each job needs", () => {
    expect(TEXT).toMatch(/^permissions: \{\}$/m);
    expect(Object.keys(JOBS).sort()).toEqual(["changed", "coverage", "report"]);
    expect(jobPermissions(JOBS.changed)).toEqual({ actions: "read" });
    expect(jobPermissions(JOBS.coverage)).toEqual({ contents: "read" });
    expect(jobPermissions(JOBS.report)).toEqual({ actions: "read", checks: "read", contents: "read", issues: "write", "pull-requests": "read" });
  });

  it("pins every action by SHA, keeps checkout credentials out, and passes values to run: only through env:", () => {
    for (const [name, lines] of Object.entries(JOBS)) {
      for (const step of parseSteps(lines)) {
        // A local action is this checkout's own file; tests/e2e/ci-cache-saves.test.js pins its actions.
        if (step.uses) expect(step.uses, `${name}: ${step.name}`).toMatch(/^(?:[\w.-]+\/[\w./-]+@[0-9a-f]{40}|\.\/\.github\/actions\/[\w-]+)$/);
        if ((step.uses ?? "").startsWith("actions/checkout@")) expect(step["persist-credentials"], name).toBe("false");
        expect(step.run, `${name}: ${step.name}`).not.toContain("${{");
      }
    }
    for (const line of TEXT.split("\n").filter((l) => /^\s+(- )?uses:/.test(l) && !/uses: \.\//.test(l))) expect(line).toMatch(/@[0-9a-f]{40} # v\d/);
  });

  it("updates the issue only from main and changes nothing when cancelled", () => {
    const steps = parseSteps(JOBS.report);
    expect(jobScalar(JOBS.report, "if")).toBe("${{ !cancelled() }}");
    const report = steps.find((s) => s.run.includes("scripts/test-health-report.mjs"));
    expect(report.run).toContain('if [ "$REF" = refs/heads/main ]; then args+=(--issue');
    expect(report.REF).toBe("${{ github.ref }}");
  });

  it("collects flaky tests on every run, also when coverage was skipped", () => {
    const report = parseSteps(JOBS.report).find((s) => s.run.includes("scripts/test-health-report.mjs"));
    expect(report.if).toBe("${{ !cancelled() }}");
    const args = report.run.split("\n").find((l) => l.trim().startsWith("args=("));
    expect(args).toContain('--repo "$REPO" --flaky');
    // The Actions cache size, read with the job's actions: read.
    expect(args).toMatch(/--flaky --cache\b/);
    expect(report.REPO).toBe("${{ github.repository }}");
    expect(report.GH_TOKEN).toBe("${{ github.token }}");
  });

  it("uses no check name ci.yml uses", () => {
    const names = (jobs) =>
      Object.entries(jobs).flatMap(([name, lines]) =>
        matrixCombinations(lines).map((combo) => substitute(jobScalar(lines, "name") ?? name, combo, `job ${name}`)),
      );
    const ci = new Set(names(parseJobs(read("ci.yml"))));
    expect(names(JOBS).filter((n) => ci.has(n))).toEqual([]);
  });

  it("is the only workflow that runs coverage, so pull request CI runs none", () => {
    const others = readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f) && f !== "test-health.yml");
    expect(others).toContain("ci.yml");
    const withCoverage = others.filter((f) => /--coverage\b|test:coverage|test-health\.yml/.test(read(f)));
    expect(withCoverage).toEqual([]);
  });
});

/**
 * The `decide` step's own script, run the way GitHub runs a step with no
 * `shell:` on Linux (`bash -e`), with a fake `gh` first on PATH. The fake
 * serves a recorded run list, unfiltered as if the query's filters were
 * ignored, through the step's own --jq filter: the real jq when present,
 * otherwise the same conditions in node, whose text the last case asserts.
 * The workflow runs on Linux, so Windows (whose `bash` may be WSL's) skips.
 */
describe.skipIf(process.platform === "win32")("the `decide` step under bash", () => {
  const DECIDE = parseSteps(JOBS.changed).find((s) => s.id === "decide");
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  const RUN_ID = 900;
  const JQ = spawnSync("jq", ["--version"]).status === 0;
  const FALLBACK = [
    'import { readFileSync } from "node:fs";',
    "const [filter, file] = process.argv.slice(2);",
    "const id = Number(/\\.id != (\\d+)/.exec(filter)[1]);",
    'const runs = JSON.parse(readFileSync(file, "utf8")).workflow_runs;',
    'console.log(runs.filter((r) => r.id !== id && r.conclusion === "success" && r.head_branch === "main").length);',
  ].join("\n");
  const GH = [
    "#!/usr/bin/env bash",
    `printf '%s\\n' "$@" >> "$GH_LOG"`,
    'if [ -n "$GH_FAIL" ]; then echo "HTTP 502: Bad Gateway" >&2; exit 1; fi',
    '[ "$1" = api ] && [ "$3" = --jq ] || exit 2',
    JQ ? 'jq -r "$4" "$GH_RUNS"' : '"$GH_NODE" "$GH_FALLBACK" "$4" "$GH_RUNS"',
    "",
  ].join("\n");
  const run = (id, conclusion, head_branch = "main") => ({ id, head_sha: SHA, status: "completed", conclusion, head_branch });

  const temps = [];
  afterEach(() => {
    for (const dir of temps.splice(0)) removeTempDirSync(dir);
  });

  /** Runs the step with `runs` served (or the lookup failing) under `event`; returns its output, its log and gh's arguments. */
  function decide({ runs = [], fail = false, event = "schedule" } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "test-health-decide-"));
    temps.push(dir);
    const bin = join(dir, "bin");
    mkdirSync(bin);
    const file = (name, content) => {
      const path = join(dir, name);
      writeFileSync(path, content);
      return path;
    };
    const output = file("github-output", "");
    const args = file("gh-args", "");
    writeFileSync(join(bin, "gh"), GH);
    chmodSync(join(bin, "gh"), 0o755);
    const result = spawnSync("bash", ["--noprofile", "--norc", "-e", file("step.sh", DECIDE.run)], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH}`,
        GITHUB_OUTPUT: output,
        GH_LOG: args,
        GH_RUNS: file("runs.json", JSON.stringify({ total_count: runs.length, workflow_runs: runs })),
        GH_FALLBACK: file("fallback.mjs", FALLBACK),
        GH_NODE: process.execPath,
        GH_FAIL: fail ? "1" : "",
        EVENT: event,
        REPO: "owner/repo",
        SHA,
        RUN_ID: String(RUN_ID),
      },
    });
    expect(result.error).toBeUndefined();
    expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
    return { output: readFileSync(output, "utf8"), log: result.stdout, args: readFileSync(args, "utf8").split("\n").filter(Boolean) };
  }

  it("asks only for successful runs of this commit on main", () => {
    const { args } = decide();
    expect(args[0]).toBe("api");
    const url = new URL(args[1], "https://api.github.com/");
    expect(url.pathname).toBe("/repos/owner/repo/actions/workflows/test-health.yml/runs");
    expect(Object.fromEntries(url.searchParams)).toEqual({ head_sha: SHA, branch: "main", status: "success", per_page: "100" });
  });

  it("measures when there is no earlier run", () => {
    expect(decide().output).toBe("run=true\n");
  });

  it("measures after a failed run on main, such as one whose publication failed", () => {
    const { output, log } = decide({ runs: [run(1, "failure"), run(2, "cancelled")] });
    expect(output).toBe("run=true\n");
    expect(log).toContain("No earlier successful run");
  });

  it("measures after a successful run on another branch", () => {
    expect(decide({ runs: [run(1, "success", "fix/coverage")] }).output).toBe("run=true\n");
  });

  it("skips after a successful run on main", () => {
    const { output, log } = decide({ runs: [run(1, "failure"), run(2, "success")] });
    expect(output).toBe("run=false\n");
    expect(log).toContain("coverage skipped");
  });

  it("measures when the only run is this one", () => {
    expect(decide({ runs: [run(RUN_ID, "success")] }).output).toBe("run=true\n");
  });

  it("measures when the lookup fails", () => {
    const { output, log } = decide({ runs: [run(1, "success")], fail: true });
    expect(output).toBe("run=true\n");
    expect(log).toContain("The lookup failed");
  });

  it("measures when started by hand, without a lookup", () => {
    const { output, args } = decide({ runs: [run(1, "success")], event: "workflow_dispatch" });
    expect(output).toBe("run=true\n");
    expect(args).toEqual([]);
  });

  it("filters in the jq too, by the conditions the fallback applies", () => {
    const [, , flag, filter] = decide().args;
    expect(flag).toBe("--jq");
    expect(filter).toBe(`[.workflow_runs[] | select(.id != ${RUN_ID} and .conclusion == "success" and .head_branch == "main")] | length`);
  });
});
