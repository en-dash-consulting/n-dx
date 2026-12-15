/**
 * The unit-tier offender register (tests/unit-tier-register.md) holds only
 * rows the guard can act on, and the guard stays wired.
 *
 * The register's two runtime promises are kept by the guard itself
 * (tests/unit-tier-guard.mjs) while the unit tiers run: an unregistered
 * offender fails at the call, and a row that a complete, passing run in a
 * worker of its own never needed fails as stale. tests/e2e/unit-tier-guard.test.js
 * shows both. This static check covers what no test run sees: a row naming
 * a file that no longer exists (a stale row no run will ever reach), a reason
 * outside the fixed set, a `spawns-git` row without its deferral note, and the
 * setup file or the child_process alias losing the hook.
 *
 * It also runs the code check (tests/unit-tier-wait-scan.mjs) over every unit
 * test file's own code: a promise-settling wait above 0 ms that the run-time
 * rule cannot see — a wrapped resolve, or one that only runs on a slow
 * machine — needs a `sleeps` row like one the guard saw.
 *
 * @see TESTING.md#unit-tier-guard
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { isUnitTierFile, parseRegister, readRegister, REASONS, REGISTER_PATH, SPAWNS_GIT_NOTE, SYSTEMS } from "../unit-tier-guard.mjs";
import { isolationProjects, registeredFiles } from "../vitest-isolation.mjs";
import { findPromiseWaits } from "../unit-tier-wait-scan.mjs";

const ROOT = join(import.meta.dirname, "../..");
const text = readFileSync(REGISTER_PATH, "utf-8");
const rows = parseRegister(text);
const where = (r) => `tests/unit-tier-register.md:${r.line} ${r.file} ${r.reason}`;

describe("unit-tier register", () => {
  it("reads strictly, as the guard and the worker split read it", () => {
    expect(readRegister().length).toBe(rows.length);
  });

  it("parses every table row", () => {
    const register = text.slice(text.indexOf("\n## Register"));
    const tableRows = register.split(/\r?\n/).filter((line) => line.startsWith("| `"));
    expect(rows.length, "a row the parser skips is one the guard never allows").toBe(tableRows.length);
    expect(rows.length).toBeGreaterThan(0);
  });

  it("gives each row a reason from the fixed set", () => {
    expect(rows.filter((r) => !REASONS.includes(r.reason)).map(where)).toEqual([]);
  });

  it("names systems as `all` or values of process.platform, without repeats", () => {
    const bad = rows.filter((r) => r.systems.length === 0 || r.systems.some((s) => !SYSTEMS.includes(s)) || new Set(r.systems).size !== r.systems.length);
    expect(bad.map(where)).toEqual([]);
  });

  it(`marks every spawns-git row "${SPAWNS_GIT_NOTE}" and leaves other notes empty`, () => {
    const bad = rows.filter((r) => r.note !== (r.reason === "spawns-git" ? SPAWNS_GIT_NOTE : ""));
    expect(bad.map(where)).toEqual([]);
  });

  it("has one row per file and reason, sorted by file", () => {
    const keys = rows.map((r) => `${r.file}\0${r.reason}`);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    const files = rows.map((r) => r.file);
    expect(files).toEqual([...files].sort((a, b) => a.localeCompare(b)));
  });

  it("names only unit test files that exist", () => {
    const stale = rows.filter((r) => !existsSync(join(ROOT, r.file)) || !isUnitTierFile(r.file) || !/\.test\.[cm]?[jt]sx?$/.test(r.file));
    expect(stale.map(where), "Remove the row: the register only shrinks").toEqual([]);
  });
});

/**
 * Files the code check does not read, each with its reason. Nothing else may
 * be added here: a unit test with a real wait belongs on the register.
 */
const CODE_CHECK_EXEMPT = new Map([
  // The guard's own tests set uncancelled waits on purpose, to show the guard
  // judging them, and drain what it queues before its afterEach runs.
  ["tests/unit/unit-tier-guard.test.js", "the guard's own tests"],
]);

/** Every unit test file in the repository, repository-relative. Fixture trees are skipped. */
function unitTestFiles() {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && entry.name !== "fixtures") walk(full);
      } else if (/\.test\.[cm]?[jt]sx?$/.test(entry.name)) {
        out.push(relative(ROOT, full).split(sep).join("/"));
      }
    }
  };
  const tiers = [join(ROOT, "tests", "unit"), ...readdirSync(join(ROOT, "packages")).map((p) => join(ROOT, "packages", p, "tests", "unit"))];
  for (const tier of tiers) if (existsSync(tier)) walk(tier);
  return out.sort();
}

describe("unit-tier code check", () => {
  const files = unitTestFiles();
  const sleepsRows = new Set(rows.filter((r) => r.reason === "sleeps").map((r) => r.file));

  it("reads every unit test file", () => {
    expect(files.length).toBeGreaterThan(1000);
    expect([...CODE_CHECK_EXEMPT.keys()].filter((f) => !files.includes(f)), "an exemption for a file that is gone").toEqual([]);
  });

  it("fails a unit test whose own code waits above 0 ms on a settle it never cancels, with no sleeps row", () => {
    const unregistered = [];
    for (const file of files) {
      if (CODE_CHECK_EXEMPT.has(file) || sleepsRows.has(file)) continue;
      for (const wait of findPromiseWaits(readFileSync(join(ROOT, file), "utf-8"))) {
        unregistered.push(`${file}:${wait.line} setTimeout(…, ${wait.delay})`);
      }
    }
    expect(
      unregistered,
      "A timer that settles a promise must be cancelled: keep its handle and cancel it, use fake timers, " +
        "or move the test to tests/integration/ if the wait is real (TESTING.md#unit-tier-guard)",
    ).toEqual([]);
  });
});

describe("unit-tier guard wiring", () => {
  it("is installed by the setup file every suite loads", () => {
    expect(readFileSync(join(ROOT, "tests", "setup-hermetic-env.js"), "utf-8")).toMatch(/^installUnitTierGuard\(/m);
  });

  it("gives every registered file a worker of its own, from the register itself", () => {
    expect(registeredFiles()).toEqual(new Set(rows.map((r) => r.file)));
    const leaks = [];
    for (const pkg of new Set(rows.map((r) => /^packages\/([^/]+)\//.exec(r.file)?.[1]).filter(Boolean))) {
      const root = join(ROOT, "packages", pkg);
      const config = readdirSync(root).find((f) => /^vitest\.config\.[cm]?[jt]s$/.test(f));
      if (!config || !readFileSync(join(root, config), "utf-8").includes("isolationProjects(")) continue;
      const isolateAll = process.env.NDX_TEST_ISOLATE_ALL;
      delete process.env.NDX_TEST_ISOLATE_ALL;
      let shared;
      try {
        [shared] = isolationProjects({ root, name: pkg });
      } finally {
        if (isolateAll !== undefined) process.env.NDX_TEST_ISOLATE_ALL = isolateAll;
      }
      expect(shared.test.isolate).toBe(false);
      const sharedExclude = new Set(shared.test.exclude);
      for (const r of rows) {
        if (r.file.startsWith(`packages/${pkg}/`) && !sharedExclude.has(r.file.slice(`packages/${pkg}/`.length))) leaks.push(r.file);
      }
    }
    expect([...new Set(leaks)], "a registered file left in a shared worker").toEqual([]);
  });

  it("checks every spawn in the child_process alias", () => {
    const alias = readFileSync(join(ROOT, "tests", "hidden-child-process.js"), "utf-8");
    expect(alias).toContain('Symbol.for("n-dx.unit-tier-guard")');
    expect(alias.match(/guarded\(fn\.name, args,/g)).toHaveLength(2);
  });
});
