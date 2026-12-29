/**
 * The nightly Test health workflow (.github/workflows/test-health.yml) checks
 * every coverage floor, off pull requests, with only the permissions it needs.
 * Read as text through tests/helpers/github-workflow.js.
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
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
