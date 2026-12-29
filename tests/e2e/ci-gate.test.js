/**
 * CI Gate: the one check main's ruleset needs to require. It needs every CI
 * job except a short list excluded with a reason, so a job added to ci.yml
 * fails here until someone decides which side it is on. Its name comes from a
 * one-entry matrix, so a run in which every job is skipped (a label other
 * than ci:run) never reports a check named CI Gate, and its script fails on
 * any result but success. Read as text: no YAML dependency.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { block, jobScalar, matrixCombinations, meaningful, parseJobs, parseSteps, substitute } from "../helpers/github-workflow.js";

const ROOT = join(import.meta.dirname, "../..");
const text = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf-8").replace(/\r\n/g, "\n");
const jobs = parseJobs(text);
const GATE = "ci-gate";
const gate = jobs[GATE];

// Jobs CI Gate does not need, each with the reason. ci.yml repeats these
// reasons beside the gate job.
const EXCLUDED = {
  "consume-label": "housekeeping, not CI: it only removes the ci:run label",
  macos: "not required yet (#1257): one lost Mac runner would block a merge",
  "smoke-parity": "needs macos, so it fails or skips whenever macos does",
};

const needs = (block(gate ?? [], "needs", 4) ?? [])
  .filter(meaningful)
  .map((l) => /^\s+- ([\w-]+)\s*$/.exec(l)?.[1]);

describe("ci.yml CI Gate", () => {
  it("exists", () => {
    expect(gate, `no job ${GATE}`).toBeDefined();
  });

  it("needs build and test", () => {
    expect(needs).toEqual(expect.arrayContaining(["build", "test"]));
  });

  it.each(Object.keys(jobs).filter((j) => j !== GATE))(
    "job %s is in CI Gate's needs or excluded with a reason",
    (job) => {
      const excluded = job in EXCLUDED;
      expect(needs.includes(job) || excluded, `${job}: add it to ${GATE}'s needs, or to EXCLUDED with a reason`).toBe(true);
      expect(needs.includes(job) && excluded, `${job} is both needed and excluded`).toBe(false);
    },
  );

  it.each(Object.keys(EXCLUDED))("excluded job %s still exists and has its reason beside the gate", (job) => {
    expect(jobs[job], `stale exclusion: no job ${job}`).toBeDefined();
    const comment = text.split(`\n  ${GATE}:`)[0].split("\n").slice(-40).join("\n");
    expect(comment).toMatch(new RegExp(`^ {2}# {2}- ${job}: \\S`, "m"));
  });

  // Job-level continue-on-error reports a failed job's result as success, so
  // the gate would pass it. Step-level uses are fine: the job still fails if
  // any other step does.
  it("no job it needs sets continue-on-error at job level", () => {
    for (const job of needs) {
      expect(jobScalar(jobs[job], "continue-on-error"), `${job}: job-level continue-on-error hides its failure from ${GATE}`).toBeNull();
    }
  });

  // A skipped matrix job reports under its unexpanded name, so a run that
  // skips every job never reports CI Gate. A plain name would report it as
  // skipped, which GitHub counts as passed.
  it("takes its name from a one-entry matrix", () => {
    const template = jobScalar(gate, "name");
    expect(template).toMatch(/^\$\{\{\s*matrix\.\w+\s*\}\}$/);
    const combos = matrixCombinations(gate);
    expect(combos).toHaveLength(1);
    expect(substitute(template, combos[0], "job ci-gate name")).toBe("CI Gate");
    expect(text).not.toMatch(/^\s*name:\s*['"]?CI Gate['"]?\s*$/m);
  });

  it("runs after a failed, skipped or cancelled job, on the same events as the jobs it needs", () => {
    const condition = jobScalar(gate, "if");
    const eventGate = jobScalar(jobs.build, "if");
    expect(eventGate).toBeTruthy();
    for (const job of needs) expect(jobScalar(jobs[job], "if"), job).toBe(eventGate);
    expect(condition).toBe(`always() && (${eventGate})`);
  });

  it("checks out nothing, keeps the read-only token and reads results through env", () => {
    const body = gate.join("\n");
    expect(body).not.toMatch(/^ {4}permissions:/m);
    expect(body).not.toMatch(/uses:/);
    const [step] = parseSteps(gate);
    expect(step.NEEDS).toBe("${{ toJSON(needs) }}");
    expect(step.run).not.toContain("${{");
  });
});

describe("CI Gate's script", () => {
  const [step] = parseSteps(gate ?? []);

  /** Runs the step's script against `needs`; returns { code, out }. */
  function run(needsContext) {
    expect(step?.shell).toBe("node {0}");
    const out = [];
    const exit = Symbol("exit");
    let code = 0;
    const fakeProcess = {
      env: { NEEDS: JSON.stringify(needsContext) },
      exit: (c) => {
        code = c;
        throw exit;
      },
    };
    const fakeConsole = { log: (...args) => out.push(args.join(" ")) };
    try {
      new Function("process", "console", step.run)(fakeProcess, fakeConsole);
    } catch (error) {
      if (error !== exit) throw error;
    }
    return { code, out: out.join("\n") };
  }

  const needsWith = (testResult) => ({
    build: { result: "success", outputs: {} },
    test: { result: testResult, outputs: {} },
  });

  it("passes when every needed job succeeded", () => {
    const { code, out } = run(needsWith("success"));
    expect(code).toBe(0);
    expect(out).toContain("build: success");
    expect(out).toContain("test: success");
  });

  it.each(["failure", "cancelled", "skipped"])("fails and names the job when a test group's result is %s", (result) => {
    const { code, out } = run(needsWith(result));
    expect(code).toBe(1);
    expect(out).toContain(`test: ${result}`);
    expect(out).toMatch(/::error::.*\btest\b/);
    expect(out).not.toMatch(/::error::.*\bbuild\b/);
  });

  it("fails when it needs nothing", () => {
    expect(run({}).code).toBe(1);
  });
});
