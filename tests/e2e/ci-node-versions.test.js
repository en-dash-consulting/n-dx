/**
 * Node versions across CI. Node 22 is the floor (engines, .nvmrc, the release
 * and docs builds); CI also runs every test group on Node 26, the current
 * release, on Linux only so the Windows legs are not doubled. macOS has one
 * job of its own, `macos`.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { jobScalar, matrixCombinations, parseJobs, parseSteps, substitute } from "../helpers/github-workflow.js";

const ROOT = join(import.meta.dirname, "../..");
const FLOOR = "22";
const CURRENT = "26";
const read = (path) => readFileSync(join(ROOT, path), "utf-8").replace(/\r\n/g, "\n");
const workflow = (file) => parseJobs(read(`.github/workflows/${file}`));

/** The node-version each setup-node step of `jobLines` resolves to, per matrix combination. */
function nodeVersions(jobName, jobLines) {
  const setups = parseSteps(jobLines).filter((s) => /^actions\/setup-node@/.test(s.uses ?? ""));
  return matrixCombinations(jobLines).flatMap((combo) =>
    setups.map((s) => ({ combo, version: substitute(String(s["node-version"]), combo, `job ${jobName}`) })),
  );
}

describe("ci.yml test job", () => {
  const job = workflow("ci.yml").test;
  const runs = nodeVersions("test", job);
  const groups = [...new Set(matrixCombinations(job).map((c) => c.group))];

  it("runs every group on Node 22 on Linux and Windows", () => {
    for (const os of ["ubuntu-latest", "windows-latest"]) {
      const floor = runs.filter((r) => r.combo.os === os && r.version === FLOOR).map((r) => r.combo.group);
      expect(floor.sort(), os).toEqual([...groups].sort());
    }
  });

  it("has no macOS leg (the macos job covers macOS)", () => {
    expect(matrixCombinations(job).filter((c) => /macos/i.test(String(c.os)))).toEqual([]);
  });

  it("runs every group on Node 26 on Linux, with its suites, runner and timeout", () => {
    const current = runs.filter((r) => r.version === CURRENT);
    expect(current.map((r) => r.combo.os)).toEqual(current.map(() => "ubuntu-latest"));
    expect(current.map((r) => r.combo.group).sort()).toEqual([...groups].sort());
    const suitesByGroup = Object.fromEntries(runs.filter((r) => r.version === FLOOR).map((r) => [r.combo.group, r.combo.suites]));
    for (const { combo } of current) {
      expect(combo.suites, combo.group).toBe(suitesByGroup[combo.group]);
      expect(combo.runner, combo.group).toMatch(/Node 26/);
      expect(combo.timeout, combo.group).toBeTruthy();
    }
  });

  // Check names as GitHub renders them, from the job's own `name:` template.
  const template = jobScalar(job, "name");
  const checks = matrixCombinations(job).map((combo) => ({ combo, name: substitute(template, combo, "job test name") }));

  it("keeps a distinct check name for each leg", () => {
    expect(template).toMatch(/\$\{\{\s*matrix\./);
    const names = checks.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
  });

  // The exact check names CI must report. Until main's ruleset requires CI
  // Gate in their place (TESTING.md, "Required CI check"), it requires check
  // names by string, so adding, removing or renaming a group here means
  // editing that ruleset too. Afterwards CI Gate covers every group.
  const GROUPS = ["root+llm-client", "root+lang", "rex+sourcevision", "hench", "web"];
  const namesOn = (node) => checks.filter((c) => String(c.combo.node) === node).map((c) => c.name).sort();

  it("reports exactly these Node 22 check names; changing them may mean changing main's ruleset", () => {
    const expected = ["Linux", "Windows"].flatMap((os) => GROUPS.map((group) => `Tests (${os}, ${group})`));
    expect(expected).toHaveLength(10);
    expect(namesOn(FLOOR)).toEqual(expected.sort());
  });

  it("reports exactly these Node 26 check names; changing them may mean changing main's ruleset", () => {
    const expected = GROUPS.map((group) => `Tests (Linux, Node 26, ${group})`);
    expect(namesOn(CURRENT)).toEqual(expected.sort());
  });
});

describe("ci.yml macos job", () => {
  const jobs = workflow("ci.yml");
  // Every leg's runner, matrix legs included.
  const macosLegs = Object.entries(jobs).flatMap(([name, lines]) =>
    matrixCombinations(lines)
      .map((combo) => substitute(jobScalar(lines, "runs-on") ?? "", combo, `job ${name} runs-on`))
      .filter((runner) => /macos/i.test(runner))
      .map(() => name),
  );

  it("is the only job on a macOS runner, named Tests (macOS), on macos-15-intel, on Node 22", () => {
    expect(macosLegs).toEqual(["macos"]);
    const job = jobs.macos;
    expect(jobScalar(job, "name")).toBe("Tests (macOS)");
    expect(jobScalar(job, "runs-on")).toBe("macos-15-intel");
    expect(nodeVersions("macos", job).map((r) => r.version)).toEqual([FLOOR]);
  });

  it("uploads the macOS smoke artifact before it runs the macOS list, and smoke-parity waits for it", () => {
    const steps = parseSteps(jobs.macos);
    const collect = steps.findIndex((s) => s.run.includes("cli-smoke-parity.mjs collect --output ndx-cli-smoke-macos.json"));
    const upload = steps.findIndex((s) => /^actions\/upload-artifact@/.test(s.uses ?? "") && s.path === "ndx-cli-smoke-macos.json");
    const run = steps.findIndex((s) => /run-all-tests\.mjs macos\s*$/.test(s.run));
    expect(collect).toBeGreaterThanOrEqual(0);
    expect(upload).toBeGreaterThan(collect);
    expect(steps[upload].if).toBe("always()");
    expect(run).toBeGreaterThan(upload);
    expect(jobs["smoke-parity"].join("\n")).toMatch(/needs:\n\s+- build\n\s+- macos\n/);
  });
});

describe("the Node 22 floor", () => {
  it("is what .nvmrc and the root engines field name", () => {
    expect(read(".nvmrc").trim()).toBe(FLOOR);
    expect(JSON.parse(read("package.json")).engines.node).toBe(`>=${FLOOR}.0.0`);
  });

  it.each(["release.yml", "docs.yml"])("is the only Node %s builds on", (file) => {
    const versions = Object.entries(workflow(file)).flatMap(([name, lines]) => nodeVersions(name, lines));
    expect(versions.length).toBeGreaterThan(0);
    expect(new Set(versions.map((v) => v.version))).toEqual(new Set([FLOOR]));
  });
});
