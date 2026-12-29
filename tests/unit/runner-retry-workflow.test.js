/**
 * The runner retry workflow's safety rules: what starts it, what it may do,
 * and that it never runs PR code or puts an event value into a script.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { block, jobScalar, matrixCombinations, meaningful, parseJobs, parseSteps, substitute } from "../helpers/github-workflow.js";
import { CI_GATE_NAME, COVERED_WORKFLOWS } from "../../scripts/lib/runner-retry.mjs";

const ROOT = join(import.meta.dirname, "../..");
const read = (path) => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n");
const workflow = read(".github/workflows/runner-retry.yml");
const jobs = parseJobs(workflow);
const steps = parseSteps(jobs.retry);
const code = (lines) => lines.filter(meaningful).join("\n");

describe("runner retry workflow", () => {
  it("starts on completed CI, Standalone executables and macOS full suite runs, or by hand with a run id and a dry run by default", () => {
    expect(workflow).toMatch(/^on:\n {2}workflow_run:\n {4}workflows: \[CI, Standalone executables, macOS full suite\]\n {4}types: \[completed\]\n {2}workflow_dispatch:\n/m);
    expect(code(block(workflow.split("\n"), "dry-run", 6))).toMatch(/type: boolean\n\s+default: true/);
    expect(block(workflow.split("\n"), "run-id", 6)).not.toBeNull();
    expect(workflow).not.toMatch(/pull_request_target|^\s+pull_request:|push:|schedule:|workflow_call:/m);
  });

  it("covers the workflows by their real names and paths", () => {
    for (const [path, { name }] of Object.entries(COVERED_WORKFLOWS)) {
      expect(read(path)).toMatch(new RegExp(`^name: ${name}$`, "m"));
      expect(workflow).toContain(name);
    }
    expect(Object.keys(COVERED_WORKFLOWS).sort()).toEqual([
      ".github/workflows/ci.yml",
      ".github/workflows/macos-full.yml",
      ".github/workflows/standalone-exe.yml",
    ]);
  });

  it("covers every run of a workflow only when it can publish nothing", () => {
    // A re-run repeats whatever the run does, so a workflow retried from any
    // event must only read: the reason the desktop workflows and manual
    // Standalone executables runs are left out.
    const anyEvent = Object.entries(COVERED_WORKFLOWS).filter(([, { events }]) => events === null);
    expect(anyEvent.map(([path]) => path).sort()).toEqual([".github/workflows/ci.yml", ".github/workflows/macos-full.yml"]);
    const full = read(".github/workflows/macos-full.yml");
    expect(full).toMatch(/^on:\n {2}workflow_dispatch:\n\n/m);
    expect(code(block(full.split("\n"), "permissions", 0))).toBe("  contents: read");
    expect(full.match(/^\s+[\w-]+: (write|read)$/gm)).toEqual(["  contents: read"]);
    expect(code(full.split("\n"))).not.toMatch(/secrets\.|release|publish|upload-artifact/i);
    for (const path of [".github/workflows/desktop-preview.yml", ".github/workflows/desktop-release.yml"]) {
      expect(COVERED_WORKFLOWS[path]).toBeUndefined();
    }
  });

  it("runs only for a failed or cancelled run, Standalone executables only from a PR, and dispatch only on the default branch", () => {
    const cond = jobScalar(jobs.retry, "if");
    expect(cond).toContain("github.event.workflow_run.conclusion == 'failure' || github.event.workflow_run.conclusion == 'cancelled'");
    expect(cond).toContain(
      "(github.event.workflow_run.name == 'CI' || github.event.workflow_run.name == 'macOS full suite' || github.event.workflow_run.event == 'pull_request')",
    );
    expect(cond).not.toContain("'Standalone executables'");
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

  describe("the CI Gate check name", () => {
    /** The resolved check names of a workflow's `ci-gate` job (null when it has none) and of every other job. */
    const checkNames = (text) => {
      const all = parseJobs(text);
      const names = (id) => {
        const name = jobScalar(all[id], "name") ?? id;
        return matrixCombinations(all[id]).map((combo) => substitute(name, combo, id));
      };
      const others = Object.keys(all).filter((id) => id !== "ci-gate");
      return { gate: all["ci-gate"] ? names("ci-gate") : null, others: others.flatMap(names) };
    };
    const sample = (gateName) =>
      [
        "jobs:",
        "  build:",
        "    name: Build & Validate",
        "  ci-gate:",
        "    name: ${{ matrix.name }}",
        "    if: always()",
        "    needs: [build]",
        "    strategy:",
        "      matrix:",
        `        name: [${gateName}]`,
        "    runs-on: ubuntu-latest",
        "",
      ].join("\n");

    it("is read from a workflow's ci-gate job, and a renamed gate does not match", () => {
      expect(checkNames(sample(CI_GATE_NAME))).toEqual({ gate: [CI_GATE_NAME], others: ["Build & Validate"] });
      expect(checkNames(sample("Gate")).gate).toEqual(["Gate"]);
      expect(checkNames("jobs:\n  build:\n    name: Build\n").gate).toBeNull();
    });

    const ci = checkNames(read(".github/workflows/ci.yml"));
    // ci.yml gains the ci-gate job with #1264; until then only the second half applies.
    it(ci.gate ? "matches ci.yml's ci-gate job, and no other job uses it" : "is used by no job in ci.yml, which has no ci-gate job yet", () => {
      if (ci.gate) expect(ci.gate).toEqual([CI_GATE_NAME]);
      expect(ci.others).not.toContain(CI_GATE_NAME);
    });
  });

  it("pins actions by the SHAs ci.yml uses, with the version comment", () => {
    const ci = read(".github/workflows/ci.yml");
    const uses = [...workflow.matchAll(/uses: (\S+@[0-9a-f]{40} # v[\d.]+)/g)].map(([, u]) => u);
    expect(uses.length).toBe((workflow.match(/uses:/g) ?? []).length);
    for (const u of uses) expect(ci).toContain(`uses: ${u}`);
  });
});
