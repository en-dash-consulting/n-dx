/**
 * Node versions across CI. Node 22 is the floor (engines, .nvmrc, the release
 * and docs builds); CI also runs every test group on Node 26, the current
 * release, on Linux only so the macOS and Windows legs are not doubled.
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

/**
 * Resolves `runs-on` for one matrix combination. `${{ matrix.a || matrix.b }}`
 * takes the first key the combination sets, as GitHub's `||` does; any other
 * expression throws rather than guess.
 */
function resolveRunsOn(text, combo) {
  const expr = /^\$\{\{\s*(.*?)\s*\}\}$/.exec(text);
  if (!expr) return text;
  const keys = expr[1].split(/\s*\|\|\s*/).map((operand) => {
    const key = /^matrix\.([\w-]+)$/.exec(operand);
    if (!key) throw new Error(`runs-on: unsupported operand '${operand}' in ${text}`);
    return key[1];
  });
  const hit = keys.find((key) => combo[key]);
  if (!hit) throw new Error(`runs-on: ${text} is empty for ${JSON.stringify(combo)}`);
  return combo[hit];
}

describe("ci.yml test job", () => {
  const job = workflow("ci.yml").test;
  const runs = nodeVersions("test", job);
  const groups = [...new Set(matrixCombinations(job).map((c) => c.group))];

  it("runs every group on Node 22 on every OS", () => {
    for (const os of ["ubuntu-latest", "macos-latest", "windows-latest"]) {
      const floor = runs.filter((r) => r.combo.os === os && r.version === FLOOR).map((r) => r.combo.group);
      expect(floor.sort(), os).toEqual([...groups].sort());
    }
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

  // macOS runs on two machines: web on Apple silicon, the other four groups on
  // Intel (see ci.yml). Resolved through the job's own runs-on.
  it("runs each macOS group on its machine", () => {
    const runsOn = jobScalar(job, "runs-on");
    const macos = matrixCombinations(job).filter((c) => c.runner === "macOS");
    const machines = Object.fromEntries(macos.map((c) => [c.group, resolveRunsOn(runsOn, c)]));
    expect(machines).toEqual({
      "root+llm-client": "macos-15-intel",
      "root+lang": "macos-15-intel",
      "rex+sourcevision": "macos-15-intel",
      hench: "macos-15-intel",
      web: "macos-latest",
    });
  });

  // Check names as GitHub renders them, from the job's own `name:` template.
  const template = jobScalar(job, "name");
  const checks = matrixCombinations(job).map((combo) => ({ combo, name: substitute(template, combo, "job test name") }));

  it("keeps a distinct check name for each leg", () => {
    expect(template).toMatch(/\$\{\{\s*matrix\./);
    const names = checks.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
  });

  // The exact check names CI must report. main's ruleset requires check names
  // by string, so adding, removing or renaming a group here means editing that
  // ruleset too.
  const GROUPS = ["root+llm-client", "root+lang", "rex+sourcevision", "hench", "web"];
  const namesOn = (node) => checks.filter((c) => String(c.combo.node) === node).map((c) => c.name).sort();

  it("reports exactly these Node 22 check names; changing them means changing main's ruleset", () => {
    const expected = ["Linux", "macOS", "Windows"].flatMap((os) => GROUPS.map((group) => `Tests (${os}, ${group})`));
    expect(expected).toHaveLength(15);
    expect(namesOn(FLOOR)).toEqual(expected.sort());
  });

  it("reports exactly these Node 26 check names; changing them means changing main's ruleset", () => {
    const expected = GROUPS.map((group) => `Tests (Linux, Node 26, ${group})`);
    expect(namesOn(CURRENT)).toEqual(expected.sort());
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
