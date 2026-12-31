/**
 * CI Gate: the one check main's ruleset needs to require. It needs every CI
 * job except a short list excluded with a reason, so a job added to ci.yml
 * fails here until someone decides which side it is on. Its name comes from a
 * one-entry matrix, so a run in which every job is skipped (a label other
 * than ci:run) never reports a check named CI Gate, and its script fails on
 * any result but success. Read as text: no YAML dependency.
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { block, indentOf, jobKeys, jobScalar, matrixCombinations, meaningful, parseJobs, parseSteps, substitute } from "../helpers/github-workflow.js";

const ROOT = join(import.meta.dirname, "../..");
const WORKFLOWS = join(ROOT, ".github/workflows");
const readWorkflow = (file) => readFileSync(join(WORKFLOWS, file), "utf-8").replace(/\r\n/g, "\n");
const text = readWorkflow("ci.yml");
const jobs = parseJobs(text);
const GATE = "ci-gate";
const GATE_NAME = "CI Gate";
const gate = jobs[GATE];

// Jobs CI Gate does not need, each with the reason. ci.yml repeats these
// reasons beside the gate job.
const EXCLUDED = {
  "consume-label": "housekeeping, not CI: it only removes the ci:run label",
  macos: "not required yet (#1257): one lost Mac runner would block a merge",
  "smoke-parity": "needs macos, so it fails or skips whenever macos does",
};

// Steps of a needed job allowed to set continue-on-error, by job and step
// name, each with the reason. Any value counts, `false` included, so an
// expression cannot slip one through.
const TOLERATED_STEPS = {
  build: {
    "Committed analysis age": "advisory: the script exits 0, and continue-on-error covers a crash",
  },
};

const needsOf = (gateLines) =>
  (block(gateLines ?? [], "needs", 4) ?? []).filter(meaningful).map((l) => /^\s+- ([\w-]+)\s*$/.exec(l)?.[1]);
const needs = needsOf(gate);

/**
 * Problems with step-level continue-on-error in `workflowText`: a step of a
 * job CI Gate needs that sets it without an entry in `tolerated`, and an entry
 * that no longer matches such a step. A tolerated step that fails reads as
 * success, so its job, and CI Gate, pass.
 */
function toleratedStepProblems(workflowText, tolerated) {
  const all = parseJobs(workflowText);
  const needed = needsOf(all[GATE]);
  const problems = [];
  for (const job of needed) {
    for (const step of parseSteps(all[job] ?? [])) {
      if (!("continue-on-error" in step) || (step.name && tolerated[job]?.[step.name])) continue;
      problems.push(`${job} / ${step.name ?? `step ${step.index + 1}`}: continue-on-error hides its failure from ${GATE_NAME}`);
    }
  }
  for (const [job, steps] of Object.entries(tolerated)) {
    for (const name of Object.keys(steps)) {
      const step = needed.includes(job) && parseSteps(all[job] ?? []).find((s) => s.name === name);
      if (!step || !("continue-on-error" in step)) problems.push(`stale TOLERATED_STEPS entry: ${job} / ${name}`);
    }
  }
  return problems;
}

/**
 * Jobs CI Gate needs that set continue-on-error at job level, any value. It
 * reports a failed job's result as success, so the gate would pass it.
 * jobKeys throws on a job-level line it cannot read, so none goes unchecked.
 */
function jobLevelProblems(workflowText) {
  const all = parseJobs(workflowText);
  return needsOf(all[GATE])
    .filter((job) => "continue-on-error" in jobKeys(all[job] ?? []))
    .map((job) => `${job}: job-level continue-on-error hides its failure from ${GATE_NAME}`);
}

/**
 * Lines outside comments that use the name CI Gate (any case), in
 * `files` ({ file, text }), except inside ci.yml's ci-gate job. The ruleset
 * matches a check by name and app, not by file, so any other job reporting
 * that name could satisfy it.
 */
function gateNameUses(files) {
  const uses = [];
  for (const { file, text: body } of files) {
    let inGate = false;
    body.replace(/\r\n/g, "\n").split("\n").forEach((line, i) => {
      if (!meaningful(line)) return;
      if (indentOf(line) <= 2) inGate = file === "ci.yml" && new RegExp(`^ {2}["']?${GATE}["']?:`).test(line);
      const code = line.replace(/\s+#.*$/, "");
      if (!inGate && /ci gate/i.test(code)) uses.push(`${file}:${i + 1}: ${line.trim()}`);
    });
  }
  return uses;
}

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
  // the gate would pass it. Step-level hides that step's failure, which on the
  // step that runs the tests passes every leg: only TOLERATED_STEPS may.
  it("no job it needs sets continue-on-error at job level", () => {
    expect(jobLevelProblems(text)).toEqual([]);
  });

  it("the job-level check catches a quoted continue-on-error on the test job", () => {
    const header = "\n  test:\n";
    expect(text).toContain(header);
    for (const key of ['"continue-on-error": false', "'continue-on-error' : ${{ true }}"]) {
      const planted = text.replace(header, `${header}    ${key}\n`);
      expect(jobLevelProblems(planted)).toEqual([`test: job-level continue-on-error hides its failure from ${GATE_NAME}`]);
    }
  });

  it("no step of a job it needs sets continue-on-error unless TOLERATED_STEPS lists it", () => {
    expect(toleratedStepProblems(text, TOLERATED_STEPS)).toEqual([]);
  });

  it("the tolerated-step check catches a tolerated test step, an unnamed step and a stale entry", () => {
    const testStep = "      - name: Run ${{ matrix.suites }}\n";
    expect(text).toContain(testStep);
    const tolerantTests = text.replace(testStep, `${testStep}        continue-on-error: false\n`);
    expect(toleratedStepProblems(tolerantTests, TOLERATED_STEPS)).toEqual([
      `test / Run \${{ matrix.suites }}: continue-on-error hides its failure from ${GATE_NAME}`,
    ]);
    for (const key of ['"continue-on-error": true', "'continue-on-error' : true"]) {
      const quoted = text.replace(testStep, `${testStep}        ${key}\n`);
      expect(toleratedStepProblems(quoted, TOLERATED_STEPS)).toEqual([
        `test / Run \${{ matrix.suites }}: continue-on-error hides its failure from ${GATE_NAME}`,
      ]);
    }

    const unnamed = text.replace(testStep, `      - uses: actions/cache@v4\n        continue-on-error: \${{ true }}\n${testStep}`);
    expect(toleratedStepProblems(unnamed, TOLERATED_STEPS)).toEqual([
      expect.stringMatching(/^test \/ step \d+: continue-on-error/),
    ]);

    const stale = { ...TOLERATED_STEPS, test: { Checkout: "planted" } };
    expect(toleratedStepProblems(text, stale)).toEqual(["stale TOLERATED_STEPS entry: test / Checkout"]);
  });

  it("no workflow uses the name CI Gate outside ci.yml's ci-gate job", () => {
    const files = readdirSync(WORKFLOWS)
      .filter((f) => /\.ya?ml$/.test(f))
      .map((file) => ({ file, text: readWorkflow(file) }));
    expect(files.map((f) => f.file)).toContain("ci.yml");
    for (const { text: body } of files) expect(() => parseJobs(body)).not.toThrow();
    expect(gateNameUses(files)).toEqual([]);
  });

  it("the name check catches CI Gate as another job's name or matrix value, and ignores comments", () => {
    const other = [
      "jobs:",
      "  lint: # CI Gate is not this",
      "    name: ${{ matrix.name }}",
      "    strategy:",
      "      matrix:",
      "        name: [ci gate]",
      "    steps:",
      "      - run: echo ok",
    ].join("\n");
    expect(gateNameUses([{ file: "lint.yml", text: other }])).toEqual(["lint.yml:6: name: [ci gate]"]);

    const renamed = text.replace("\n  build:\n", "\n  build:\n    name: CI Gate\n");
    expect(gateNameUses([{ file: "ci.yml", text: renamed }])).toEqual([expect.stringMatching(/^ci\.yml:\d+: name: CI Gate$/)]);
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
