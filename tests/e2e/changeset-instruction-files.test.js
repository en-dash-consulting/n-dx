/**
 * A branch that changes only AGENTS.md or CLAUDE.md files inside packages
 * needs no changeset: no package publishes them (PR #1255 added four one-line
 * CLAUDE.md files under packages/web/src and failed "Validate changesets").
 * Two places carry the rule and must agree:
 *
 * - `.changeset/config.json` `changedFilePatterns`, which `changeset status`
 *   ("Validate changesets") applies to each package's changed files;
 * - the `:!packages/*\/<name>` pathspecs of the PKG_CHANGES diff in ci.yml's
 *   "Require changeset" step (a git pathspec `*` also matches `/`, so nested
 *   files count).
 *
 * Behaviour is checked with real tools in a throwaway git repository: the
 * installed changesets CLI's `status --since` with the real patterns, and
 * `git diff` with the step's real pathspecs. Each regression is proved caught
 * by running the same cases on mutated copies.
 *
 * @see .changeset/config.json
 * @see .github/workflows/ci.yml — "Require changeset"
 * @see RELEASING.md — "Adding a changeset"
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { removeTempDirSync } from "../temp-dir.mjs";

const ROOT = join(import.meta.dirname, "../..");
const config = JSON.parse(readFileSync(join(ROOT, ".changeset/config.json"), "utf-8"));
const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf-8").replace(/\r\n/g, "\n");
const CLI = join(dirname(createRequire(join(ROOT, "package.json")).resolve("@changesets/cli/package.json")), "bin.js");

/** The instruction files exempt from the changeset rule. */
const EXEMPT = ["AGENTS.md", "CLAUDE.md"];
/** Release files the step excluded before this rule; `changeset status` judges them. */
const RELEASE_EXCLUSIONS = ["CHANGELOG.md", "package.json"];

/** The pathspecs after `--` in the "Require changeset" step's PKG_CHANGES diff. */
function pkgChangesPathspecs(text) {
  const line = text.split("\n").find((l) => l.trim().startsWith("PKG_CHANGES=$(git diff"));
  if (!line) throw new Error("PKG_CHANGES diff not found in ci.yml");
  const args = line.slice(line.indexOf(" -- ") + 4, line.lastIndexOf("||"));
  return [...args.matchAll(/'([^']*)'/g)].map((m) => m[1]);
}

/** File names the step excludes as `:!packages/*\/<name>`, minus the release files. */
function stepExemptions(text) {
  return pkgChangesPathspecs(text)
    .map((p) => /^:!packages\/\*\/(.+)$/.exec(p)?.[1])
    .filter((n) => n && !RELEASE_EXCLUSIONS.includes(n))
    .sort();
}

/** File names changedFilePatterns negates as `!**\/<name>`; null if any other pattern appears. */
function configExemptions(patterns) {
  if (!Array.isArray(patterns) || patterns[0] !== "**") return null;
  const names = patterns.slice(1).map((p) => /^!\*\*\/([^/*]+)$/.exec(p)?.[1]);
  return names.every(Boolean) ? names.sort() : null;
}

const PKG = "packages/pub";
/** Each case: files written on the branch, and whether a changeset is needed. */
const CASES = [
  { name: "nested AGENTS.md", files: [`${PKG}/src/viewer/AGENTS.md`], needs: false },
  { name: "nested CLAUDE.md", files: [`${PKG}/src/viewer/CLAUDE.md`], needs: false },
  { name: "package-root AGENTS.md", files: [`${PKG}/AGENTS.md`], needs: false },
  { name: "package-root CLAUDE.md", files: [`${PKG}/CLAUDE.md`], needs: false },
  { name: "several instruction files", files: [`${PKG}/AGENTS.md`, `${PKG}/src/CLAUDE.md`, `${PKG}/src/viewer/CLAUDE.md`], needs: false },
  { name: "code", files: [`${PKG}/src/index.js`], needs: true },
  { name: "a test", files: [`${PKG}/tests/a.test.js`], needs: true },
  { name: "README.md", files: [`${PKG}/README.md`], needs: true },
  { name: "package.json", files: [`${PKG}/package.json`], needs: true, stepExcludes: true },
  { name: "MYAGENTS.md", files: [`${PKG}/src/MYAGENTS.md`], needs: true },
  { name: "AGENTS.md plus code", files: [`${PKG}/AGENTS.md`, `${PKG}/src/index.js`], needs: true },
];

let repo;
const git = (...args) => execFileSync("git", args, { cwd: repo, stdio: "pipe", encoding: "utf-8" });

function write(path, content) {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
}

function commitAll(message) {
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", message);
}

/** Put the repository on a fresh branch from main carrying the case's changes. */
function checkoutCase(c) {
  git("checkout", "-q", "-B", "case", "main");
  for (const f of c.files) {
    if (f.endsWith("package.json")) write(f, JSON.stringify({ name: "@ws/pub", version: "1.0.0", description: "x" }) + "\n");
    else write(f, `changed by ${c.name}\n`);
  }
  commitAll(c.name);
}

/** Whether `changeset status --since=main` passes with these changedFilePatterns. */
function statusPasses(patterns) {
  const cfg = { changelog: false, commit: false, fixed: [], linked: [], access: "public", baseBranch: "main" };
  if (patterns !== undefined) cfg.changedFilePatterns = patterns;
  writeFileSync(join(repo, ".changeset/config.json"), JSON.stringify(cfg));
  const r = spawnSync(process.execPath, [CLI, "status", "--since=main"], { cwd: repo, stdio: "pipe", encoding: "utf-8" });
  if (r.status !== 0 && !/no changesets were found/i.test(r.stdout + r.stderr)) {
    throw new Error(`changeset status failed unexpectedly:\n${r.stdout}\n${r.stderr}`);
  }
  return r.status === 0;
}

/** Whether the step's PKG_CHANGES diff is non-empty, so it requires a changeset. */
function stepRequires(pathspecs) {
  return git("diff", "--name-only", "main...HEAD", "--", ...pathspecs).trim() !== "";
}

/** Run every case; returns names of cases whose outcome differs from the expectation. */
function mismatches(check, expected = (c) => c.needs) {
  return CASES.filter((c) => {
    checkoutCase(c);
    return check() !== expected(c);
  }).map((c) => c.name);
}

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "ndx-changeset-instructions-"));
  git("init", "-q", "-b", "main");
  write("package.json", JSON.stringify({ name: "ws", private: true }) + "\n");
  write("pnpm-workspace.yaml", 'packages:\n  - "packages/*"\n');
  write(`${PKG}/package.json`, JSON.stringify({ name: "@ws/pub", version: "1.0.0" }) + "\n");
  for (const f of ["src/index.js", "src/viewer/x.js", "tests/a.test.js", "README.md"]) write(`${PKG}/${f}`, "base\n");
  write(".changeset/config.json", "{}");
  commitAll("base");
  // The status check rewrites config.json per run; keep that out of the diff.
  write(".git/info/exclude", ".changeset/config.json\n");
  git("rm", "-q", "--cached", ".changeset/config.json");
  commitAll("untrack config");
});

afterAll(() => {
  if (repo) removeTempDirSync(repo);
});

describe("instruction files need no changeset", () => {
  it("changedFilePatterns exempts exactly AGENTS.md and CLAUDE.md", () => {
    expect(configExemptions(config.changedFilePatterns)).toEqual(EXEMPT);
  });

  it("the Require changeset step exempts the same names as changedFilePatterns", () => {
    expect(stepExemptions(ci)).toEqual(EXEMPT);
    expect(stepExemptions(ci)).toEqual(configExemptions(config.changedFilePatterns));
    expect(ci).toMatch(/Require changeset[\s\S]*mirrors[\s\S]*changedFilePatterns[\s\S]*PKG_CHANGES=/);
  });

  it("the agreement check catches a dropped, added or unmirrored name", () => {
    const step = ci.split("\n").find((l) => l.includes("PKG_CHANGES=$(git diff"));
    const dropped = ci.replace(step, step.replace(" ':!packages/*/CLAUDE.md'", ""));
    const added = ci.replace(step, step.replace("':!packages/*/CLAUDE.md'", "':!packages/*/CLAUDE.md' ':!packages/*/README.md'"));
    expect(stepExemptions(dropped)).not.toEqual(EXEMPT);
    expect(stepExemptions(added)).not.toEqual(EXEMPT);
    expect(configExemptions(["**", "!**/AGENTS.md"])).not.toEqual(EXEMPT);
    expect(configExemptions(["**", "!**/AGENTS.md", "!**/CLAUDE.md", "!**/README.md"])).not.toEqual(EXEMPT);
    expect(configExemptions(["**", "!**/*.md"])).toBeNull();
  });

  it("changeset status needs a changeset exactly where expected", () => {
    expect(mismatches(() => statusPasses(config.changedFilePatterns) === false)).toEqual([]);
  });

  it("the Require changeset step needs a changeset exactly where expected", () => {
    const pathspecs = pkgChangesPathspecs(ci);
    expect(mismatches(() => stepRequires(pathspecs), (c) => c.needs && !c.stepExcludes)).toEqual([]);
  });

  it("the behaviour checks catch weakened or widened rules", () => {
    const needsChangeset = (patterns) => () => statusPasses(patterns) === false;
    expect(mismatches(needsChangeset(undefined))).not.toEqual([]);
    expect(mismatches(needsChangeset(["**", "!**/AGENTS.md"]))).toContain("nested CLAUDE.md");
    expect(mismatches(needsChangeset(["**", "!**/*.md"]))).toContain("README.md");
    expect(mismatches(needsChangeset(["**", "!**/*AGENTS.md", "!**/CLAUDE.md"]))).toContain("MYAGENTS.md");

    const specs = pkgChangesPathspecs(ci);
    const stepExpect = (c) => c.needs && !c.stepExcludes;
    expect(mismatches(() => stepRequires(specs.filter((p) => !p.endsWith("/CLAUDE.md"))), stepExpect)).toContain("nested CLAUDE.md");
    expect(mismatches(() => stepRequires([...specs, ":!packages/*/README.md"]), stepExpect)).toContain("README.md");
    expect(mismatches(() => stepRequires([...specs, ":!packages/*/tests/*"]), stepExpect)).toContain("a test");
  });
});
