/**
 * CI's one macOS job runs the list in scripts/lib/macos-tests.mjs. This keeps
 * the list honest: every entry still matches a test file, no listed file
 * needs a grammar (the job builds none), and a test file with a Mac condition
 * is either on the list or exempted here with a reason.
 */

import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import {
  MACOS_LABEL,
  MACOS_TESTS,
  entryMatches,
  isMacosTest,
  macosSuiteFiles,
  suiteDir,
  testFilesUnder,
} from "../../scripts/lib/macos-tests.mjs";
import { resolveLabels, selectAffected, validLabels } from "../../scripts/lib/select-suites.mjs";
import { readWorkspaceManifests } from "../../scripts/lib/workspace-manifests.mjs";

const ROOT = join(import.meta.dirname, "../..");
const RUNNER = join(ROOT, "scripts/run-all-tests.mjs");
const manifests = readWorkspaceManifests(ROOT);

/**
 * Test files with a Mac condition that the Mac job deliberately does not run,
 * each with the reason. Keep it small: a file that can break on a Mac belongs
 * on the list.
 */
const EXEMPT = {
  "tests/integration/macos-tests.test.js": "the guard's own fixtures spell out the conditions it looks for",
  "tests/unit/unit-tier-register-script.test.js": "passes tool and system names to pure functions; nothing runs or depends on the host",
};

/** Source with comments removed; `//` after `:` or inside a word (URLs) is kept. */
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\w"'`])\/\/.*$/gm, "$1");

/** Why a test file's source has a Mac condition, or null. */
function macCondition(source) {
  const code = stripComments(source);
  if (/process\.platform/.test(code) && /darwin/.test(code)) return "a process.platform condition on darwin";
  if (/detectSandboxBackend\(/.test(code)) return "a detectSandboxBackend( call";
  if (/seatbelt|sandbox-exec/i.test(code)) return "a seatbelt / sandbox-exec mention";
  return null;
}

/** Every test file in the repository, repository-relative. */
function allTestFiles() {
  const packages = readdirSync(join(ROOT, "packages")).flatMap((dir) => testFilesUnder(ROOT, `packages/${dir}/tests`));
  return [...testFilesUnder(ROOT, "tests"), ...packages];
}

/** One message per test file with a Mac condition that is neither listed nor exempted. */
function unlistedMacFiles(files, read, list = MACOS_TESTS, exempt = EXEMPT) {
  return files.flatMap((file) => {
    if (isMacosTest(file, list) || exempt[file]) return [];
    const why = macCondition(read(file));
    return why
      ? [`${file} has ${why}: add it to scripts/lib/macos-tests.mjs, or exempt it in tests/integration/macos-tests.test.js with a reason`]
      : [];
  });
}

/** Listed files of every suite, repository-relative (whole suites expanded). */
function listedFiles() {
  return Object.keys(MACOS_TESTS).flatMap((label) => {
    const files = macosSuiteFiles(ROOT, label) ?? testFilesUnder(join(ROOT, suiteDir(label)), "tests");
    return files.map((f) => (label === "root" ? f : `${suiteDir(label)}/${f}`));
  });
}

const read = (file) => readFileSync(join(ROOT, file), "utf-8");

describe("scripts/lib/macos-tests.mjs", () => {
  it("names only suites run-all-tests.mjs accepts", () => {
    expect(resolveLabels(Object.keys(MACOS_TESTS), manifests).unknown).toBeUndefined();
  });

  it.each(Object.entries(MACOS_TESTS).filter(([, v]) => v !== true))("matches a test file with every %s entry", (label, entries) => {
    const files = macosSuiteFiles(ROOT, label);
    const dead = entries.filter((entry) => !files.some((f) => entryMatches(entry, f)));
    expect(dead, `${label} entries that match no test file (renamed or deleted?)`).toEqual([]);
  });

  it("names whole suites that have tests", () => {
    for (const [label, value] of Object.entries(MACOS_TESTS)) {
      if (value === true) expect(testFilesUnder(join(ROOT, suiteDir(label)), "tests").length, label).toBeGreaterThan(0);
    }
  });

  it("lists no file that needs a grammar (the macOS job builds none)", () => {
    const gated = listedFiles().filter((f) => /skipUnlessGrammar|SV_REQUIRE_GRAMMARS/.test(read(f)));
    expect(gated).toEqual([]);
  });

  it("lists or exempts every test file with a Mac condition", () => {
    expect(unlistedMacFiles(allTestFiles(), read)).toEqual([]);
  });

  it.each(Object.entries(EXEMPT))("exempts %s for a reason that still applies", (file, reason) => {
    expect(reason.trim()).not.toBe("");
    expect(existsSync(join(ROOT, file)), `${file} no longer exists`).toBe(true);
    expect(isMacosTest(file), `${file} is on the list; drop the exemption`).toBe(false);
    expect(macCondition(read(file)), `${file} has no Mac condition left; drop the exemption`).not.toBeNull();
  });
});

describe("the Mac-condition guard", () => {
  const list = { root: ["tests/unit/listed.test.js", "tests/dir/", "tests/pre/hub-*"], rex: true };
  const platform = "process." + "platform";
  const sources = {
    "tests/unit/a.test.js": `if (${platform} === "dar` + `win") {}`,
    "tests/unit/b.test.js": `// ${platform} === "dar` + "win\"\nexport {};",
    "tests/unit/c.test.js": "detectSandbox" + "Backend();",
    "tests/unit/d.test.js": "const tool = 'sandbox" + "-exec';",
    "tests/unit/listed.test.js": "const tool = 'sandbox" + "-exec';",
    "tests/unit/exempt.test.js": "const tool = 'seat" + "belt';",
    "packages/rex/tests/x.test.ts": "const tool = 'seat" + "belt';",
  };
  const problems = () => unlistedMacFiles(Object.keys(sources), (f) => sources[f], list, { "tests/unit/exempt.test.js": "reason" });

  it("names each unlisted, unexempted file and what to do, ignoring comments", () => {
    const found = problems();
    expect(found).toHaveLength(3);
    expect(found.join("\n")).toMatch(/tests\/unit\/a\.test\.js has a process\.platform condition on darwin: add it to scripts\/lib\/macos-tests\.mjs, or exempt it/);
    expect(found.join("\n")).toContain("tests/unit/c.test.js");
    expect(found.join("\n")).toContain("tests/unit/d.test.js");
  });

  it("says whether a repository-relative file is on the list", () => {
    expect(isMacosTest("tests/unit/listed.test.js", list)).toBe(true);
    expect(isMacosTest("tests/unit/listed-more.test.js", list)).toBe(false);
    expect(isMacosTest("tests/dir/deep/new.test.js", list)).toBe(true);
    expect(isMacosTest("tests/pre/hub-x.test.js", list)).toBe(true);
    expect(isMacosTest("tests/pre/hub-x/y.test.js", list)).toBe(false);
    expect(isMacosTest("tests/pre/other.test.js", list)).toBe(false);
    expect(isMacosTest("packages/rex/tests/anything.test.ts", list)).toBe(true);
    expect(isMacosTest("packages/rex/tests/helper.ts", list)).toBe(false);
    expect(isMacosTest("packages/web/tests/unit/hub/a.test.ts", list)).toBe(false);
  });
});

describe(`run-all-tests.mjs ${MACOS_LABEL}`, () => {
  const run = (...args) => spawnSync(process.execPath, [RUNNER, ...args], { encoding: "utf-8" });

  it("lists exactly the listed files, one suite per label in run order", () => {
    const result = run(MACOS_LABEL, "--list");
    expect(result.status).toBe(0);
    const lines = result.stdout.trim().split("\n");
    const labels = resolveLabels(Object.keys(MACOS_TESTS), manifests).labels;
    expect(lines[0]).toBe(`test-gate: selected-suites=${labels.join(",")}`);
    const expected = labels.flatMap((label) => {
      const files = macosSuiteFiles(ROOT, label);
      if (!files) return [`${label}: whole suite`];
      const prefix = label === "root" ? "" : `${suiteDir(label)}/`;
      return [`${label}: ${files.length} files`, ...files.map((f) => `  ${prefix}${f}`)];
    });
    expect(lines.slice(1)).toEqual(expected);
  });

  it.each([["macos,rex"], ["root", "macos"]])("refuses to combine it with other labels (%s)", (...args) => {
    const result = run(...args, "--list");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("cannot be combined");
  });

  it("is not part of all, packages or an affected selection", () => {
    expect(validLabels(manifests)).not.toContain(MACOS_LABEL);
    expect(resolveLabels(["all"], manifests).labels).not.toContain(MACOS_LABEL);
    expect(resolveLabels(["packages"], manifests).labels).not.toContain(MACOS_LABEL);
    expect(selectAffected(["scripts/lib/macos-tests.mjs", "package.json"], manifests).suites).not.toContain(MACOS_LABEL);
  });
});
