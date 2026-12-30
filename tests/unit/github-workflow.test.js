/**
 * The workflow text parser (tests/helpers/github-workflow.js) must see every
 * job and step, or a check built on it passes a job it never read.
 */

import { describe, it, expect } from "vitest";
import { parseJobs, parseSteps } from "../helpers/github-workflow.js";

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
