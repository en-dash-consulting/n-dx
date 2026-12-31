/**
 * Actions caches are saved only from main. A cache saved on a pull request's
 * ref can be read only by that PR, and the repository shares one 10 GB
 * budget: on 2026-12-29 7.1 of its 10.69 GB were such caches. Every ref can
 * read main's, so main saves and everything else restores.
 *
 * In every workflow and local action except the four in EXEMPT, a step may
 * save a cache only through actions/cache/save under an `if:` that requires
 * `github.ref == 'refs/heads/main'`. That rules out actions/cache (it saves at
 * the job's end from any ref), any action's `cache:` input (setup-node's
 * saves the same way), and setup-node without `package-manager-cache: false`
 * (recent versions cache by themselves).
 */

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { block, parseJobs, parseSteps } from "../helpers/github-workflow.js";

const ROOT = join(import.meta.dirname, "../..");
const WORKFLOWS = join(ROOT, ".github/workflows");
const ACTIONS = join(ROOT, ".github/actions");
const read = (path) => readFileSync(path, "utf-8").replace(/\r\n/g, "\n");

// Release, desktop and CodeQL keep their own cache rules.
const EXEMPT = ["release.yml", "desktop-release.yml", "desktop-preview.yml", "codeql.yml"];
const MAIN_ONLY = "github.ref == 'refs/heads/main'";

/** True when `condition` holds only on main: one of its `&&` terms is MAIN_ONLY and it has no `||`. */
function mainOnly(condition) {
  if (!condition) return false;
  const text = condition.trim().replace(/^\$\{\{([\s\S]*)\}\}$/, "$1").replace(/\s+/g, " ").trim();
  if (text.includes("||")) return false;
  return text.split("&&").some((term) => term.trim() === MAIN_ONLY);
}

/** Problems with the steps of one workflow or composite action, one string each. */
function cacheSaveProblems(steps, where) {
  const problems = [];
  for (const step of steps) {
    const uses = step.uses ?? "";
    const at = `${where}: step ${step.name ?? step.index}`;
    if (/^actions\/cache@/.test(uses)) problems.push(`${at} uses actions/cache, which saves from any ref; use actions/cache/restore and a main-only actions/cache/save`);
    if (/^actions\/cache\/save@/.test(uses) && !mainOnly(step.if)) problems.push(`${at} saves a cache without \`if: ${MAIN_ONLY} && …\``);
    if (step.cache !== undefined && step.cache !== "false") problems.push(`${at} sets \`cache: ${step.cache}\`, which saves from any ref`);
    if (/^actions\/setup-node@/.test(uses) && step["package-manager-cache"] !== "false") problems.push(`${at} runs setup-node without \`package-manager-cache: false\``);
    const local = /^\.\/\.github\/actions\/([\w-]+)$/.exec(uses);
    if (local && !existsSync(join(ACTIONS, local[1], "action.yml"))) problems.push(`${at} uses ${uses}, which has no action.yml`);
  }
  return problems;
}

const workflowSteps = (text) => Object.entries(parseJobs(text)).flatMap(([job, lines]) => parseSteps(lines).map((s) => ({ ...s, name: `${job}/${s.name ?? s.index}` })));
const actionSteps = (text) => parseSteps(block(text.split("\n"), "runs", 0) ?? [], 2);

describe("Actions caches are saved only from main", () => {
  const workflows = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f));
  const actions = existsSync(ACTIONS) ? readdirSync(ACTIONS).filter((d) => existsSync(join(ACTIONS, d, "action.yml"))) : [];

  it("exempts exactly the release, desktop and CodeQL workflows", () => {
    for (const file of EXEMPT) expect(workflows, file).toContain(file);
  });

  it.each(workflows.filter((f) => !EXEMPT.includes(f)))("%s saves no cache except from main", (file) => {
    const steps = workflowSteps(read(join(WORKFLOWS, file)));
    expect(steps.length).toBeGreaterThan(0);
    expect(cacheSaveProblems(steps, file)).toEqual([]);
  });

  it("checks the local actions too", () => {
    expect(actions).toContain("pnpm-install");
    for (const dir of actions) {
      const steps = actionSteps(read(join(ACTIONS, dir, "action.yml")));
      expect(steps.length, dir).toBeGreaterThan(0);
      expect(cacheSaveProblems(steps, `.github/actions/${dir}`)).toEqual([]);
    }
  });
});

describe("grammar download caches", () => {
  const GRAMMAR_CACHE = "packages/lang-runtime/build/cache";
  const BUILDS = {
    "ci.yml": /\brun build:grammars\b/,
    "macos-full.yml": /\brun build:grammars\b/,
    "test-health.yml": /\brun build:grammars\b/,
    "standalone-exe.yml": /scripts\/build-exe\.mjs/,
  };

  it.each(Object.keys(BUILDS))("%s restores before the grammar build and saves after it", (file) => {
    const jobs = Object.values(parseJobs(read(join(WORKFLOWS, file)))).map((lines) => parseSteps(lines));
    const withCache = jobs.filter((steps) => steps.some((s) => s.path === GRAMMAR_CACHE));
    expect(withCache.length).toBeGreaterThan(0);
    for (const steps of withCache) {
      const restore = steps.find((s) => /^actions\/cache\/restore@/.test(s.uses ?? "") && s.path === GRAMMAR_CACHE);
      const save = steps.find((s) => /^actions\/cache\/save@/.test(s.uses ?? "") && s.path === GRAMMAR_CACHE);
      const build = steps.find((s) => BUILDS[file].test(s.run));
      expect(restore.index).toBeLessThan(build.index);
      expect(save.index).toBeGreaterThan(build.index);
      expect(save.key).toBe(`\${{ steps.${restore.id}.outputs.cache-primary-key }}`);
    }
  });

  it("lets standalone-exe.yml fall back to the key ci.yml saves for the same OS", () => {
    const ciKey = parseSteps(parseJobs(read(join(WORKFLOWS, "ci.yml"))).test).find((s) => s.path === GRAMMAR_CACHE).key;
    expect(read(join(WORKFLOWS, "standalone-exe.yml"))).toContain(`restore-keys: |\n            ${ciKey}\n`);
  });
});

describe("the pnpm-install action", () => {
  const path = join(ACTIONS, "pnpm-install/action.yml");
  // Missing, it fails below rather than at collection.
  const text = existsSync(path) ? read(path) : "";
  const steps = actionSteps(text);
  const find = (re) => steps.find((s) => re.test(s.uses ?? ""));

  it("restores the exact key first, then the same system's latest", () => {
    const restore = find(/^actions\/cache\/restore@/);
    expect(restore.key).toBe("pnpm-store-${{ runner.os }}-${{ runner.arch }}-${{ hashFiles('pnpm-lock.yaml') }}");
    expect(text).toMatch(/restore-keys: \|\n\s+pnpm-store-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-\n/);
  });

  it("saves right after the install, on main, only when the exact key missed", () => {
    const install = steps.find((s) => /pnpm install --frozen-lockfile/.test(s.run));
    const save = find(/^actions\/cache\/save@/);
    expect(save.index).toBe(install.index + 1);
    expect(save.if).toBe(`${MAIN_ONLY} && steps.${find(/^actions\/cache\/restore@/).id}.outputs.cache-hit != 'true'`);
    expect(save.key).toBe("${{ steps.restore.outputs.cache-primary-key }}");
  });

  it("pins every action by SHA", () => {
    for (const line of text.split("\n").filter((l) => /^\s+(- )?uses:/.test(l))) expect(line).toMatch(/@[0-9a-f]{40} # v\d/);
  });
});

describe("the check itself", () => {
  // The cache steps of ci.yml's `test` job as they stood on 2026-12-29, before
  // this check: setup-node's `cache: pnpm` and actions/cache both save from a PR.
  const BEFORE = [
    "jobs:",
    "  test:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - name: Setup Node",
    "        uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0",
    "        with:",
    "          node-version: ${{ matrix.node }}",
    "          cache: pnpm",
    "",
    "      - name: Install dependencies",
    "        run: pnpm install --frozen-lockfile",
    "",
    "      - name: Cache grammar build downloads",
    "        if: steps.grammars.outputs.build == 'true'",
    "        uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0",
    "        with:",
    "          path: packages/lang-runtime/build/cache",
    "          key: grammars-${{ runner.os }}-${{ hashFiles('packages/lang-runtime/scripts/build-grammars.mjs') }}",
  ].join("\n");

  it("fails ci.yml as it was before", () => {
    const problems = cacheSaveProblems(workflowSteps(BEFORE), "ci.yml");
    expect(problems).toHaveLength(3);
    expect(problems.join("\n")).toMatch(/sets `cache: pnpm`/);
    expect(problems.join("\n")).toMatch(/without `package-manager-cache: false`/);
    expect(problems.join("\n")).toMatch(/uses actions\/cache, which saves from any ref/);
  });

  it("fails a save that is not main-only, and passes one that is", () => {
    const save = (cond) => [{ index: 0, name: "save", uses: "actions/cache/save@0000000000000000000000000000000000000000", if: cond }];
    expect(cacheSaveProblems(save(undefined), "x")).toHaveLength(1);
    expect(cacheSaveProblems(save("always()"), "x")).toHaveLength(1);
    expect(cacheSaveProblems(save(`${MAIN_ONLY} || github.event_name == 'pull_request'`), "x")).toHaveLength(1);
    expect(cacheSaveProblems(save("github.ref != 'refs/heads/main'"), "x")).toHaveLength(1);
    expect(cacheSaveProblems(save(`steps.r.outputs.cache-hit != 'true' && ${MAIN_ONLY}`), "x")).toEqual([]);
    expect(cacheSaveProblems(save(`\${{ ${MAIN_ONLY} }}`), "x")).toEqual([]);
  });

  it("passes setup-node with its cache off", () => {
    const step = { index: 0, name: "node", uses: "actions/setup-node@x", "package-manager-cache": "false" };
    expect(cacheSaveProblems([step], "x")).toEqual([]);
  });
});
