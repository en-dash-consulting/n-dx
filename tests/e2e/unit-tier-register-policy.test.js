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
 * @see TESTING.md#unit-tier-guard
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isUnitTierFile, parseRegister, REASONS, REGISTER_PATH, SPAWNS_GIT_NOTE, SYSTEMS } from "../unit-tier-guard.mjs";

const ROOT = join(import.meta.dirname, "../..");
const text = readFileSync(REGISTER_PATH, "utf-8");
const rows = parseRegister(text);
const where = (r) => `tests/unit-tier-register.md:${r.line} ${r.file} ${r.reason}`;

describe("unit-tier register", () => {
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

describe("unit-tier guard wiring", () => {
  it("is installed by the setup file every suite loads", () => {
    expect(readFileSync(join(ROOT, "tests", "setup-hermetic-env.js"), "utf-8")).toMatch(/^installUnitTierGuard\(/m);
  });

  it("checks every spawn in the child_process alias", () => {
    const alias = readFileSync(join(ROOT, "tests", "hidden-child-process.js"), "utf-8");
    expect(alias).toContain('Symbol.for("n-dx.unit-tier-guard")');
    expect(alias.match(/guarded\(fn\.name, args,/g)).toHaveLength(2);
  });
});
