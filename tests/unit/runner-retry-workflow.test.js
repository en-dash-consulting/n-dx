/**
 * The runner retry workflow's safety rules: what starts it, what it may do,
 * and that it never runs PR code or puts an event value into a script.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { block, jobScalar, meaningful, parseJobs, parseSteps } from "../helpers/github-workflow.js";
import { COVERED_WORKFLOWS } from "../../scripts/lib/runner-retry.mjs";

const ROOT = join(import.meta.dirname, "../..");
const read = (path) => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n");
const workflow = read(".github/workflows/runner-retry.yml");
const jobs = parseJobs(workflow);
const steps = parseSteps(jobs.retry);
const code = (lines) => lines.filter(meaningful).join("\n");

describe("runner retry workflow", () => {
  it("starts on completed CI and Standalone executables runs, or by hand with a run id and a dry run by default", () => {
    expect(workflow).toMatch(/^on:\n {2}workflow_run:\n {4}workflows: \[CI, Standalone executables\]\n {4}types: \[completed\]\n {2}workflow_dispatch:\n/m);
    expect(code(block(workflow.split("\n"), "dry-run", 6))).toMatch(/type: boolean\n\s+default: true/);
    expect(block(workflow.split("\n"), "run-id", 6)).not.toBeNull();
    expect(workflow).not.toMatch(/pull_request_target|^\s+pull_request:|push:|schedule:|workflow_call:/m);
  });

  it("covers the workflows by their real names and paths", () => {
    for (const [path, { name }] of Object.entries(COVERED_WORKFLOWS)) {
      expect(read(path)).toMatch(new RegExp(`^name: ${name}$`, "m"));
      expect(workflow).toContain(name);
    }
    expect(Object.keys(COVERED_WORKFLOWS).sort()).toEqual([".github/workflows/ci.yml", ".github/workflows/standalone-exe.yml"]);
  });

  it("runs only for a failed or cancelled run, Standalone executables only from a PR, and dispatch only on the default branch", () => {
    const cond = jobScalar(jobs.retry, "if");
    expect(cond).toContain("github.event.workflow_run.conclusion == 'failure' || github.event.workflow_run.conclusion == 'cancelled'");
    expect(cond).toContain("github.event.workflow_run.name == 'CI' || github.event.workflow_run.event == 'pull_request'");
    expect(cond).toContain("github.event_name == 'workflow_dispatch' && github.ref == format('refs/heads/{0}', github.event.repository.default_branch)");
  });

  it("grants nothing at file level and only the four permissions to the job", () => {
    expect(workflow).toMatch(/^permissions: \{\}$/m);
    const perms = Object.fromEntries(code(block(jobs.retry, "permissions", 4)).split("\n").map((l) => l.trim().split(/:\s*/)));
    expect(perms).toEqual({ actions: "write", checks: "read", contents: "read", "pull-requests": "write" });
    expect(workflow.match(/^\s+[\w-]+: (write|read)$/gm)).toHaveLength(4);
  });

  it("serialises per target run without cancelling, on ubuntu-latest within 20 minutes", () => {
    expect(workflow).toMatch(/^concurrency:\n {2}group: runner-retry-\$\{\{ github\.event\.workflow_run\.id \|\| inputs\.run-id \}\}\n {2}cancel-in-progress: false$/m);
    expect(jobScalar(jobs.retry, "runs-on")).toBe("ubuntu-latest");
    expect(jobScalar(jobs.retry, "timeout-minutes")).toBe("20");
  });

  it("checks out the default branch without credentials, installs nothing and runs only the retry script", () => {
    const checkout = steps.filter((s) => s.uses?.startsWith("actions/checkout@"));
    expect(checkout).toHaveLength(1);
    expect(checkout[0]["persist-credentials"]).toBe("false");
    expect(code(jobs.retry)).not.toMatch(/^\s+ref:/m);
    expect(steps.map((s) => s.uses).filter(Boolean)).toHaveLength(1);
    expect(steps.map((s) => s.run.trim()).filter(Boolean)).toEqual(["node scripts/ci-runner-retry.mjs"]);
    expect(workflow).not.toMatch(/\b(pnpm|npm|npx|yarn)\b|setup-node|actions\/cache/);
  });

  it("passes event values only through env, never into run:", () => {
    for (const s of steps) expect(s.run, s.name).not.toContain("${{");
    const retry = steps.find((s) => s.name === "Decide and retry");
    expect(retry.RUN_ID).toBe("${{ github.event.workflow_run.id || inputs.run-id }}");
    expect(retry.DRY_RUN).toBe("${{ github.event_name == 'workflow_dispatch' && inputs.dry-run || 'false' }}");
    expect(retry.GITHUB_TOKEN).toBe("${{ github.token }}");
    expect(workflow).not.toMatch(/secrets\./);
  });

  it("pins actions by the SHAs ci.yml uses, with the version comment", () => {
    const ci = read(".github/workflows/ci.yml");
    const uses = [...workflow.matchAll(/uses: (\S+@[0-9a-f]{40} # v[\d.]+)/g)].map(([, u]) => u);
    expect(uses.length).toBe((workflow.match(/uses:/g) ?? []).length);
    for (const u of uses) expect(ci).toContain(`uses: ${u}`);
  });
});
