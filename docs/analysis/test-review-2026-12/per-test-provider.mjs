// Vitest coverage provider that also records coverage per test file.
//
// Wraps the stock v8 provider and writes `per-test.json` beside the normal
// report: { "<test file>": { "<source file>": [covered line, ...] } }.
//
// Two pitfalls, both hit during the review:
// 1. Export the stock module object itself with `getProvider` replaced. A copy
//    (`{ ...mod, getProvider }`) loses the inspector session in shared,
//    non-isolated workers ("V8 provider missing inspector session").
// 2. Keep this file inside the repository root. jsdom workers cannot load a
//    provider module from outside it.
//
// The stock package is not hoisted to the root node_modules, so it is located
// in the pnpm store. Set NDX_AUDIT_COVERAGE_V8 to its directory to override.
import { existsSync, promises as fs, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";

function findCoverageV8() {
  if (process.env.NDX_AUDIT_COVERAGE_V8) return process.env.NDX_AUDIT_COVERAGE_V8;
  let dir = process.cwd();
  while (!existsSync(join(dir, "pnpm-workspace.yaml"))) {
    const up = dirname(dir);
    if (up === dir) throw new Error("per-test-provider: no pnpm-workspace.yaml above " + process.cwd());
    dir = up;
  }
  const store = join(dir, "node_modules", ".pnpm");
  const entry = readdirSync(store).find((name) => name.startsWith("@vitest+coverage-v8@"));
  if (!entry) throw new Error("per-test-provider: @vitest/coverage-v8 is not installed");
  return join(store, entry, "node_modules", "@vitest", "coverage-v8");
}

const pkg = findCoverageV8();
const mod = (await import(pathToFileURL(join(pkg, "dist", "index.js")).href)).default;
const { V8CoverageProvider } = await import(pathToFileURL(join(pkg, "dist", "provider.js")).href);

function lineSet(fc) {
  const lines = new Set();
  for (const [id, loc] of Object.entries(fc.statementMap)) if ((fc.s[id] ?? 0) > 0) lines.add(loc.start.line);
  return [...lines].sort((a, b) => a - b);
}

class PerTest extends V8CoverageProvider {
  async generateCoverage(opts) {
    const root = this.ctx.config.root;
    const out = {};
    for (const [projectName, perEnv] of this.coverageFiles.entries()) {
      const project = this.ctx.getProjectByName(projectName);
      for (const [environment, byTest] of Object.entries(perEnv)) {
        for (const [testFiles, filename] of Object.entries(byTest)) {
          const raw = JSON.parse(await fs.readFile(filename, "utf8"));
          const map = await this.convertCoverage(raw, project, environment);
          const entry = (out[testFiles.split(",").map((t) => relative(root, t)).join(",")] ??= {});
          for (const f of map.files()) {
            if (!this.isIncluded(f)) continue;
            const ls = lineSet(map.fileCoverageFor(f).toJSON());
            if (ls.length) entry[relative(root, f)] = ls;
          }
        }
      }
    }
    await fs.mkdir(this.options.reportsDirectory, { recursive: true });
    await fs.writeFile(this.options.reportsDirectory + "/per-test.json", JSON.stringify(out));
    return super.generateCoverage(opts);
  }
}

mod.getProvider = async () => new PerTest();
export default mod;
