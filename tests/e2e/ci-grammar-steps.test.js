/**
 * Every CI or release leg running skipUnlessGrammar tests must build the
 * grammars and set SV_REQUIRE_GRAMMARS=1 first, in the same job (a GITHUB_ENV
 * export reaches only later steps of its own job). Without them those tests
 * skip and CI stays green — the #762 defect, and the PR 12a one where the
 * packs' suites moved to a group the steps did not cover.
 *
 * Workflows are read as text by tests/helpers/github-workflow.js (no YAML
 * dependency at the root); this test fails loudly on any `if:` it cannot evaluate.
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { grammarSuites, needsGrammars } from "../../scripts/grammar-suites.mjs";
import { jobScalar, matrixCombinations, parseJobs, parseSteps, substitute } from "../helpers/github-workflow.js";

const ROOT = join(import.meta.dirname, "../..");
// A Windows checkout (core.autocrlf=true) gives ci.yml CRLF line endings.
const WORKFLOWS = ["ci.yml", "release.yml", "macos-full.yml", "test-health.yml"].map((file) => ({
  file,
  text: readFileSync(join(ROOT, ".github/workflows", file), "utf-8").replace(/\r\n/g, "\n"),
}));
// The workflows whose test legs are ci.yml's suite groups.
const GROUPED = ["ci.yml", "release.yml", "macos-full.yml"];
const RUNNER = "scripts/run-all-tests.mjs";
const DECIDER = "scripts/grammar-suites.mjs";

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A step's `run:` for `combo`, with `$VAR`, `"$VAR"` and `${VAR}` replaced by
 * the step's own `env:` value (parseSteps flattens `env:` into the step), so
 * a value passed through `env:` reads the same as one written inline.
 */
function runFor(step, combo, where) {
  const expanded = step.run.replace(/"?\$(?:\{([A-Z_][A-Z0-9_]*)\}|([A-Z_][A-Z0-9_]*))"?/g, (whole, braced, bare) => {
    const name = braced ?? bare;
    return typeof step[name] === "string" ? step[name] : whole;
  });
  return substitute(expanded, combo, where);
}

/** Comma-separated suite labels a run-all-tests step runs for `combo`. */
function suitesRun(step, combo, where) {
  const match = new RegExp(`${escapeRegExp(RUNNER)}[ \\t]+(\\S+)`).exec(runFor(step, combo, where));
  return match ? match[1] : "all";
}

/**
 * Evaluates a step's `if:` for one combination. Supports: no `if:`;
 * `contains(matrix.<key>, '<text>')` terms joined by `||` (a case-insensitive
 * substring test, as GitHub evaluates it on a string); and
 * `steps.<id>.outputs.<name> == 'true'` where step <id> writes `<name>=` from
 * scripts/grammar-suites.mjs.
 */
function stepRuns(step, steps, combo, where) {
  if (step.if === undefined) return true;
  const terms = step.if.split("||").map((t) => /^contains\(matrix\.([\w-]+),\s*'([^']*)'\)$/.exec(t.trim()));
  if (terms.every(Boolean)) {
    return terms.some(([, key, text]) => String(combo[key] ?? "").toLowerCase().includes(text.toLowerCase()));
  }
  const output = /^steps\.([\w-]+)\.outputs\.([\w-]+)\s*==\s*'true'$/.exec(step.if.trim());
  if (!output) {
    throw new Error(`${where}: cannot evaluate \`if: ${step.if}\` on "${step.name}"; teach tests/e2e/ci-grammar-steps.test.js the form or use the ${DECIDER} output`);
  }
  const [, id, name] = output;
  const decider = steps.find((s) => s.id === id);
  if (!decider) throw new Error(`${where}: "${step.name}" reads steps.${id}, but no step has id ${id}`);
  if (decider.index > step.index) throw new Error(`${where}: step ${id} runs after "${step.name}", which reads its output`);
  const call = new RegExp(`${name}=\\$\\(node ${escapeRegExp(DECIDER)} ([^\\s)]+)\\)`).exec(runFor(decider, combo, where));
  if (!call || !decider.run.includes("GITHUB_OUTPUT")) {
    throw new Error(`${where}: step ${id} must write ${name}=$(node ${DECIDER} <suites>) to $GITHUB_OUTPUT`);
  }
  // An empty or stray answer would skip the grammar steps and leave CI green.
  if (!/true\|false\)/.test(decider.run) || !/exit 1/.test(decider.run)) {
    throw new Error(`${where}: step ${id} must fail unless ${DECIDER} prints true or false`);
  }
  return needsGrammars(call[1]);
}

const BUILD = (s) => /\brun build:grammars\b/.test(s.run);
const REQUIRE = (s) => /SV_REQUIRE_GRAMMARS=1/.test(s.run) && /GITHUB_ENV/.test(s.run);

/** Problems with one job, one string per combination that lacks a step. */
function grammarStepProblems(jobName, jobLines) {
  const steps = parseSteps(jobLines);
  const problems = [];
  for (const run of steps.filter((s) => s.run.includes(RUNNER))) {
    for (const combo of matrixCombinations(jobLines)) {
      const where = `job ${jobName} ${JSON.stringify(combo)}`;
      const suites = suitesRun(run, combo, where);
      const wanted = suites === "all" || suites.split(",").some((l) => grammarSuites().includes(l.trim()));
      if (!wanted || !stepRuns(run, steps, combo, where)) continue;
      for (const [label, matches] of [["grammar build (`run build:grammars`)", BUILD], ["SV_REQUIRE_GRAMMARS=1 export", REQUIRE]]) {
        const ok = steps.some((s) => matches(s) && s.index < run.index && stepRuns(s, steps, combo, where));
        if (!ok) problems.push(`${where}: "${substitute(run.name, combo, where)}" runs ${suites} with no ${label} before it in the same job`);
      }
    }
  }
  return problems;
}

/** Package directories whose tests call the grammar gate. */
function packagesUsingGrammarGate() {
  const found = [];
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).some((e) => {
      const path = join(dir, e.name);
      if (e.isDirectory()) return e.name !== "node_modules" && walk(path);
      return /\.[cm]?[jt]s$/.test(e.name) && /skipUnlessGrammar|SV_REQUIRE_GRAMMARS/.test(readFileSync(path, "utf-8"));
    });
  for (const dir of readdirSync(join(ROOT, "packages"))) {
    const tests = join(ROOT, "packages", dir, "tests");
    if (existsSync(tests) && walk(tests)) found.push(dir);
  }
  return found.sort();
}

describe.each(WORKFLOWS)("$file grammar steps", ({ file, text }) => {
  it("derives the grammar suites from every package whose tests use the grammar gate", () => {
    const gated = packagesUsingGrammarGate();
    expect(gated.length).toBeGreaterThan(0);
    expect(grammarSuites()).toEqual(expect.arrayContaining(gated));
  });

  it("builds grammars and requires them before every run that includes a grammar suite", () => {
    const jobs = parseJobs(text);
    const runningJobs = Object.entries(jobs).filter(([, lines]) => parseSteps(lines).some((s) => s.run.includes(RUNNER)));
    expect(runningJobs.length, `no ${file} job runs ${RUNNER}`).toBeGreaterThan(0);
    const problems = runningJobs.flatMap(([name, lines]) => grammarStepProblems(name, lines));
    expect(problems).toEqual([]);
  });
});

describe.each(WORKFLOWS.filter((w) => GROUPED.includes(w.file)))("$file suite groups", ({ text }) => {
  // Root is split across two groups; the half beside the packs builds grammars
  // and the half beside llm-client, which runs no grammar suite, does not.
  it("builds grammars for the group with the runtime and every pack, and not for root+llm-client", () => {
    const combos = Object.values(parseJobs(text)).flatMap((lines) => matrixCombinations(lines)).filter((c) => c.suites);
    const runtimeAndPacks = grammarSuites().filter((s) => s.startsWith("lang-"));
    expect(runtimeAndPacks).toContain("lang-runtime");
    const withPacks = combos.filter((c) => runtimeAndPacks.every((s) => c.suites.split(",").includes(s)));
    expect(withPacks.map((c) => c.group)).toContain("root+lang");
    for (const c of withPacks) expect(needsGrammars(c.suites), c.group).toBe(true);
    const rootAndLlm = combos.filter((c) => c.group === "root+llm-client");
    expect(rootAndLlm.length).toBeGreaterThan(0);
    for (const c of rootAndLlm) expect(needsGrammars(c.suites), c.suites).toBe(false);
  });
});

describe("macos-full.yml", () => {
  const textOf = (file) => WORKFLOWS.find((w) => w.file === file).text;
  const ci = parseJobs(textOf("ci.yml"));
  const full = parseJobs(textOf("macos-full.yml"));
  /** `{ group: suites }` of a job's legs; fails on a group with two suite lists. */
  const groups = (lines) => {
    const out = {};
    for (const { group, suites } of matrixCombinations(lines)) {
      expect(out[group] ?? suites, `group ${group}`).toBe(suites);
      out[group] = suites;
    }
    return out;
  };
  const checkNames = (jobs) =>
    Object.entries(jobs).flatMap(([name, lines]) =>
      matrixCombinations(lines).map((combo) => substitute(jobScalar(lines, "name") ?? name, combo, `job ${name} name`)),
    );

  it("runs the same groups and suites as ci.yml's test job, on macOS", () => {
    expect(Object.keys(full)).toEqual(["test"]);
    expect(groups(full.test)).toEqual(groups(ci.test));
    expect(jobScalar(full.test, "runs-on")).toMatch(/^macos-/);
  });

  it("starts only by hand", () => {
    const lines = textOf("macos-full.yml").split("\n");
    const start = lines.findIndex((l) => /^on:\s*$/.test(l));
    const triggers = [];
    for (const l of lines.slice(start + 1)) {
      if (/^\S/.test(l) && !l.startsWith("#")) break;
      const key = /^ {2}([\w-]+):/.exec(l);
      if (key) triggers.push(key[1]);
    }
    expect(start).toBeGreaterThanOrEqual(0);
    expect(triggers).toEqual(["workflow_dispatch"]);
  });

  it("uses no check name ci.yml uses", () => {
    const ciNames = new Set(checkNames(ci));
    expect(checkNames(full).filter((n) => ciNames.has(n))).toEqual([]);
  });
});

describe("the guard itself", () => {
  const job = (steps, matrix = "") =>
    `jobs:\n  test:\n    runs-on: x\n${matrix}    steps:\n${steps}`;
  const MATRIX = [
    "    strategy:",
    "      matrix:",
    "        os: [a, b]",
    "        group: [one, two]",
    "        include:",
    "          - group: one",
    "            suites: root,lang-java",
    "          - group: two",
    "            suites: hench",
    "",
  ].join("\n");
  const DECIDE = [
    "      - name: Decide",
    "        id: grammars",
    "        shell: bash",
    "        run: |",
    "          build=$(node scripts/grammar-suites.mjs ${{ matrix.suites }})",
    `          case "$build" in true|false) ;; *) exit 1 ;; esac`,
    '          echo "build=$build" >> "$GITHUB_OUTPUT"',
  ];
  const GUARDED = [
    "      - name: Build tree-sitter grammars",
    "        if: steps.grammars.outputs.build == 'true'",
    "        run: pnpm -r --workspace-concurrency=1 run build:grammars",
    "      - name: Require built grammars in tests",
    "        if: steps.grammars.outputs.build == 'true'",
    "        shell: bash",
    '        run: echo "SV_REQUIRE_GRAMMARS=1" >> "$GITHUB_ENV"',
  ];
  const RUN = ["      - name: Run", "        run: node scripts/run-all-tests.mjs ${{ matrix.suites }}"];
  const problemsOf = (text) =>
    Object.entries(parseJobs(text)).flatMap(([name, lines]) => grammarStepProblems(name, lines));

  it("expands include entries into the matrix", () => {
    const combos = matrixCombinations(parseJobs(job("", MATRIX)).test);
    expect(combos).toHaveLength(4);
    expect(combos.filter((c) => c.suites === "root,lang-java")).toHaveLength(2);
  });

  it("adds an include entry that would overwrite an axis value as its own combination, untouched by later entries", () => {
    const extra = MATRIX.replace(
      "        include:\n",
      "        include:\n          - os: c\n            group: one\n          - os: c\n            group: two\n",
    );
    const combos = matrixCombinations(parseJobs(job("", extra)).test);
    expect(combos).toHaveLength(6);
    expect(combos.slice(4)).toEqual([{ os: "c", group: "one" }, { os: "c", group: "two" }]);
  });

  it("makes each include entry its own combination when the matrix has no list keys", () => {
    const includeOnly = MATRIX.replace("        os: [a, b]\n        group: [one, two]\n", "");
    const combos = matrixCombinations(parseJobs(job("", includeOnly)).test);
    expect(combos).toEqual([{ group: "one", suites: "root,lang-java" }, { group: "two", suites: "hench" }]);
  });

  it("passes when the steps precede the run for the grammar groups", () => {
    expect(problemsOf(job([...DECIDE, ...GUARDED, ...RUN].join("\n") + "\n", MATRIX))).toEqual([]);
  });

  it("names each combination when the steps come after the run", () => {
    const problems = problemsOf(job([...DECIDE, ...RUN, ...GUARDED].join("\n") + "\n", MATRIX));
    expect(problems).toHaveLength(4);
    expect(problems.join("\n")).toContain('"os":"b","group":"one"');
    expect(problems.join("\n")).not.toContain('"group":"two"');
  });

  it("fails when the steps are in another job", () => {
    const text = [
      "jobs:",
      "  build:",
      "    steps:",
      ...DECIDE,
      ...GUARDED,
      "  test:",
      MATRIX.trimEnd(),
      "    steps:",
      ...RUN,
      "",
    ].join("\n");
    expect(problemsOf(text)).toHaveLength(4);
  });

  it("fails when a grammar suite sits in a group the steps skip", () => {
    const bySuite = GUARDED.map((l) => l.replace(/if: .*/, "if: contains(matrix.suites, 'sourcevision')"));
    const problems = problemsOf(job([...bySuite, ...RUN].join("\n") + "\n", MATRIX));
    expect(problems).toHaveLength(4);
    expect(problems.join("\n")).toContain('"group":"one"');
  });

  it("reads suites passed through a step's env: as if written inline", () => {
    const viaEnv = (lines) =>
      lines.map((l) => l.replace("${{ matrix.suites }}", '"$SUITES"')).flatMap((l) =>
        /^ {6}- name: (Run|Decide)$/.test(l) ? [l, "        env:", "          SUITES: ${{ matrix.suites }}"] : [l],
      );
    expect(problemsOf(job([...viaEnv(DECIDE), ...GUARDED, ...viaEnv(RUN)].join("\n") + "\n", MATRIX))).toEqual([]);
    expect(problemsOf(job([...viaEnv(DECIDE), ...viaEnv(RUN), ...GUARDED].join("\n") + "\n", MATRIX))).toHaveLength(4);
  });

  it("reads a CRLF workflow the same as an LF one", () => {
    const text = job([...DECIDE, ...RUN, ...GUARDED].join("\n") + "\n", MATRIX);
    expect(problemsOf(text.replace(/\n/g, "\r\n"))).toEqual(problemsOf(text));
    expect(problemsOf(text)).toHaveLength(4);
  });

  it("refuses a decider that does not fail on an empty answer", () => {
    const unchecked = [
      ...DECIDE.slice(0, 3),
      '        run: echo "build=$(node scripts/grammar-suites.mjs ${{ matrix.suites }})" >> "$GITHUB_OUTPUT"',
    ];
    expect(() => problemsOf(job([...unchecked, ...GUARDED, ...RUN].join("\n") + "\n", MATRIX))).toThrow(/must fail unless/);
  });

  it("refuses an if: it cannot evaluate", () => {
    const text = job([...DECIDE, ...GUARDED.map((l) => l.replace(/if: .*/, "if: runner.os == 'Linux'")), ...RUN].join("\n") + "\n", MATRIX);
    expect(() => problemsOf(text)).toThrow(/cannot evaluate/);
  });
});

describe(`node ${DECIDER}`, () => {
  const run = (...args) =>
    spawnSync(process.execPath, [join(ROOT, DECIDER), ...args], { cwd: ROOT, encoding: "utf-8" });

  it.each([[[]], [["--list"]]])("lists every grammar suite, one per line, with args %j", (args) => {
    const result = run(...args);
    expect(result.status).toBe(0);
    expect(result.stdout.trimEnd().split(/\r?\n/)).toEqual(grammarSuites());
    expect(grammarSuites()).toContain("lang-runtime");
  });

  it("prints a boolean for suite labels, as CI reads it", () => {
    expect(run("hench,sourcevision")).toMatchObject({ status: 0, stdout: "true\n" });
    expect(run("hench")).toMatchObject({ status: 0, stdout: "false\n" });
  });

  it("refuses an empty label list rather than answering", () => {
    expect(run("")).toMatchObject({ status: 2, stdout: "" });
  });
});
