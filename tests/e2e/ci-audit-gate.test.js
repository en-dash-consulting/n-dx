/**
 * ci.yml's build job audits the installed dependency tree. Dependency Review
 * checks only what a PR's diff adds, so an advisory published later against a
 * version already in the lockfile needs this step to surface. The threshold
 * matches dependency-review.yml's fail-on-severity: high.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseJobs, parseSteps } from "../helpers/github-workflow.js";

const ROOT = join(import.meta.dirname, "../..");
const read = (path) => readFileSync(join(ROOT, path), "utf-8").replace(/\r\n/g, "\n");
const steps = parseSteps(parseJobs(read(".github/workflows/ci.yml")).build);
const step = (name) => steps.find((s) => s.name === name);
const AUDIT = "Audit dependencies";

describe("ci.yml dependency audit", () => {
  it("runs the security:audit script on the Linux leg, after install, like the other security steps", () => {
    const audit = step(AUDIT);
    expect(audit, `no "${AUDIT}" step in the build job`).toBeDefined();
    expect(audit.run.trim()).toBe("pnpm security:audit");
    expect(audit.if).toBe("runner.os == 'Linux'");
    expect(audit.if).toBe(step("Check obfuscated code policy").if);
    expect(audit.index).toBeGreaterThan(step("Install dependencies").index);
    expect(audit["continue-on-error"]).toBeUndefined();
  });

  it("fails on high and critical, the threshold Dependency Review uses", () => {
    const script = JSON.parse(read("package.json")).scripts["security:audit"];
    expect(script).toBe("pnpm audit --audit-level high");
    expect(read(".github/workflows/dependency-review.yml")).toMatch(/fail-on-severity:\s*high\b/);
  });

  it("runs wherever the build job runs: push to main, labeled PRs, the merge queue and manual runs", () => {
    const ci = read(".github/workflows/ci.yml");
    for (const trigger of ["push", "pull_request", "merge_group", "workflow_dispatch"]) {
      expect(ci).toMatch(new RegExp(`^  ${trigger}:`, "m"));
    }
    // The job-level if: only filters PR events; the step adds no event condition.
    expect(step(AUDIT).if).not.toMatch(/event/);
  });
});
