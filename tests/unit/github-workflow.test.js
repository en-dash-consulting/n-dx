/**
 * The workflow text parser (tests/helpers/github-workflow.js) must see every
 * job and step, or a check built on it passes a job it never read.
 */

import { describe, it, expect } from "vitest";
import { block, jobKeys, jobScalar, matrixCombinations, parseJobs, parseSteps } from "../helpers/github-workflow.js";

const workflow = (...jobLines) => ["on: push", "jobs: # every job", ...jobLines, "permissions: {}"].join("\n");

describe("parseJobs", () => {
  it("reads a header with a trailing comment, and quoted ids, as their own jobs", () => {
    const jobs = parseJobs(
      workflow(
        "  build:",
        "    runs-on: ubuntu-latest",
        "",
        "  # a comment between jobs",
        "  extra-tests: # new suite",
        "    runs-on: ubuntu-latest",
        '  "quoted":',
        "    runs-on: ubuntu-latest",
        "  'single': # also",
        "    runs-on: ubuntu-latest",
      ),
    );
    expect(Object.keys(jobs)).toEqual(["build", "extra-tests", "quoted", "single"]);
    expect(jobs.build.join("\n")).not.toContain("extra-tests");
  });

  it.each([
    ["a flow-style job", "  lint: { runs-on: ubuntu-latest }"],
    ["a job id with a space", "  my job:"],
    ["a three-space line", "   runs-on: ubuntu-latest"],
  ])("throws on %s, naming the line", (_, line) => {
    expect(() => parseJobs(workflow("  build:", "    runs-on: ubuntu-latest", line))).toThrow(JSON.stringify(line));
  });

  it("throws on a job declared twice", () => {
    expect(() => parseJobs(workflow("  a:", "    runs-on: x", "  a:", "    runs-on: y"))).toThrow("declared twice");
  });
});

describe("parseSteps", () => {
  const job = (...lines) => parseJobs(workflow("  build:", ...lines)).build;

  it("reads a step whose first key is not name, and its later keys", () => {
    const steps = parseSteps(job("    steps:", "      - uses: actions/cache@v4", "        continue-on-error: true", "      - run: echo"));
    expect(steps).toHaveLength(2);
    expect(steps[0]["continue-on-error"]).toBe("true");
  });

  it("throws on steps not indented under steps:", () => {
    expect(() => parseSteps(job("    steps:", "    - name: flush", "      run: echo"))).toThrow("indented under");
  });

  it("throws on a step line it cannot read", () => {
    expect(() => parseSteps(job("    steps: # list", "      - name: a", "      run: echo"))).toThrow("unrecognised line under steps");
  });
});

// Every way YAML can write the key continue-on-error, and forms this parser
// cannot read, which must throw rather than drop the setting.
const READABLE = ['"continue-on-error": true', "'continue-on-error': true", "continue-on-error : true", '"continue-on-error" : true'];
const UNREADABLE = ["{ run: x, continue-on-error: true }", "? continue-on-error", "<<: *defaults", "*step", "&a continue-on-error: true"];

describe("key reading", () => {
  const steps = (...lines) => parseSteps(parseJobs(workflow("  build:", "    runs-on: x", "    steps:", ...lines)).build);

  it.each(READABLE)("reads %s as a job key", (key) => {
    const jobs = parseJobs(workflow("  build:", `    ${key}`, "    'runs-on' : ubuntu-latest"));
    expect(jobKeys(jobs.build)).toHaveProperty("continue-on-error");
    expect(jobScalar(jobs.build, "continue-on-error")).toBe("true");
    expect(jobScalar(jobs.build, "runs-on")).toBe("ubuntu-latest");
  });

  it.each(READABLE)("reads %s as a step key, first or later", (key) => {
    const [first, later] = steps(`      - ${key}`, "        run: a", "      - run: b", `        ${key}`);
    expect(first["continue-on-error"]).toBe("true");
    expect(first.run).toBe("a");
    expect(later["continue-on-error"]).toBe("true");
  });

  it("finds quoted and spaced block keys", () => {
    const jobs = parseJobs(
      workflow("  build:", "    'strategy' :", '      "matrix":', "        os: [a, b]", '    "steps" :', "      - run: echo"),
    );
    expect(matrixCombinations(jobs.build)).toEqual([{ os: "a" }, { os: "b" }]);
    expect(parseSteps(jobs.build)).toHaveLength(1);
    expect(block(jobs.build, "strategy", 4)).not.toBeNull();
  });

  it.each(UNREADABLE)("throws on %s at job level, naming the line", (key) => {
    const line = `    ${key}`;
    expect(() => parseJobs(workflow("  build:", "    runs-on: x", line))).toThrow(JSON.stringify(line));
    expect(() => jobKeys(["    runs-on: x", line])).toThrow(JSON.stringify(line));
  });

  it.each(UNREADABLE)("throws on %s at step level, first or later, naming the line", (key) => {
    expect(() => steps(`      - ${key}`)).toThrow(JSON.stringify(key));
    const later = `        ${key}`;
    expect(() => steps("      - run: echo", later)).toThrow(JSON.stringify(later));
  });

  it("does not read text inside a block scalar or a nested map as a key", () => {
    const body = ["- { run: x, continue-on-error: true }", "? k", "<<: *d", '"continue-on-error": true'];
    const jobs = parseJobs(
      workflow(
        "  build:",
        "    if: >-",
        ...body.map((l) => `      ${l}`),
        "    env:",
        "      <<: *shared",
        "    steps:",
        "      - run: |",
        ...body.map((l) => `          ${l}`),
        "        with:",
        "          ? key",
        "      - name: later",
        "        run: >",
        ...body.map((l) => `          ${l}`),
      ),
    );
    expect(jobKeys(jobs.build)).not.toHaveProperty("continue-on-error");
    const [first, later] = parseSteps(jobs.build);
    expect(first).not.toHaveProperty("continue-on-error");
    expect(later).not.toHaveProperty("continue-on-error");
    expect(first.run).toBe(`${body.join("\n")}\n`);
  });
});
