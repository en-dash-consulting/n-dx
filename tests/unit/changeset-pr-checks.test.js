/**
 * The pure classifiers behind ci.yml's "Forbid edits to existing changesets",
 * "Forbid deleting changesets outside the version PR" and "Validate
 * changesets" steps. The steps run `git diff` themselves and
 * pass the path lists in; these tests feed the same shapes directly. The
 * 0.10.5 release fixture is the real version commit 9e75e3f03 (chore: version
 * packages #1054) against its first parent.
 *
 * @see scripts/changeset-pr-checks.mjs
 * @see tests/e2e/ci-changeset-checks.test.js — the ci.yml side
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  isChangesetFile,
  classifyVersionPr,
  findEditedChangesets,
  findDeletedChangesets,
  versionBumps,
  runCommand,
} from "../../scripts/changeset-pr-checks.mjs";

const FIXTURE = join(import.meta.dirname, "../fixtures/changeset-version-pr-0.10.5");
const fixture = (name) => readFileSync(join(FIXTURE, name), "utf-8").replace(/\r\n/g, "\n");
const lines = (text) => text.split("\n").filter(Boolean);

/** The 0.10.5 release: 147 changesets consumed, 16 packages bumped with their CHANGELOGs. */
const RELEASE_0_10_5 = {
  added: [],
  deleted: lines(fixture("deleted.txt")),
  remaining: [".changeset/config.json"],
  bumped: versionBumps(fixture("package-json.diff")),
  changelogs: lines(fixture("changelogs.txt")),
};

/** One package's version bump, as `git diff -U0` prints it. */
function bumpDiff(pkg, from = "1.0.0", to = "1.0.1") {
  return [
    `diff --git a/packages/${pkg}/package.json b/packages/${pkg}/package.json`,
    "index 1111111..2222222 100644",
    `--- a/packages/${pkg}/package.json`,
    `+++ b/packages/${pkg}/package.json`,
    "@@ -3 +3 @@",
    `-  "version": "${from}",`,
    `+  "version": "${to}",`,
  ].join("\n");
}

/** Release evidence for one bumped package; `changelog: false` leaves its CHANGELOG unchanged. */
function evidence(pkg, { changelog = true } = {}) {
  return {
    bumped: [`packages/${pkg}/package.json`],
    changelogs: changelog ? [`packages/${pkg}/CHANGELOG.md`] : [],
  };
}

const NO_EVIDENCE = { bumped: [], changelogs: [] };
const EMPTY_ENV = { CHANGESET_ADDED: "", CHANGESET_DELETED: "", RELEASE_PACKAGE_DIFF: "", RELEASE_CHANGELOGS: "" };

describe("runCommand", () => {
  it("no-changeset-edits exits 2 naming CHANGESET_EDITED when it is unset", () => {
    const { code, line } = runCommand("no-changeset-edits", {});
    expect(code).toBe(2);
    expect(line).toContain("CHANGESET_EDITED is not set");
  });

  it("no-changeset-edits exits 0 on an empty CHANGESET_EDITED", () => {
    expect(runCommand("no-changeset-edits", { CHANGESET_EDITED: "" })).toEqual({
      code: 0,
      line: "Branch edits no changeset already on main.",
    });
  });

  it("no-changeset-edits exits 1 on an edit", () => {
    expect(runCommand("no-changeset-edits", { CHANGESET_EDITED: "M\t.changeset/a.md" }).code).toBe(1);
  });

  const unsetCases = Object.keys(EMPTY_ENV).flatMap((name) =>
    ["is-version-pr", "no-changeset-deletions"].map((command) => {
      const env = { ...EMPTY_ENV };
      delete env[name];
      return [command, name, env];
    }),
  );

  it.each(unsetCases)("%s exits 2 naming %s when it is unset", (command, name, env) => {
    const { code, line } = runCommand(command, env);
    expect(code).toBe(2);
    expect(line).toContain(`${name} is not set`);
  });

  it("is-version-pr exits 1 when every variable is empty", () => {
    expect(runCommand("is-version-pr", EMPTY_ENV)).toEqual({
      code: 1,
      line: "Branch deletes no changeset.",
    });
  });

  it("no-changeset-deletions exits 0 when the branch deletes nothing", () => {
    expect(runCommand("no-changeset-deletions", EMPTY_ENV)).toEqual({
      code: 0,
      line: "Branch deletes no changeset already on main.",
    });
  });

  it("exits 2 with usage on an unknown command", () => {
    const { code, line } = runCommand("nope", {});
    expect(code).toBe(2);
    expect(line).toMatch(/^usage: /);
  });
});

describe("isChangesetFile", () => {
  it.each([
    [".changeset/brave-otters-sing.md", true],
    [".changeset/README.md", false],
    [".changeset/config.json", false],
    [".changeset/nested/x.md", false],
    ["docs/x.md", false],
  ])("%s → %s", (path, expected) => {
    expect(isChangesetFile(path)).toBe(expected);
  });
});

describe("versionBumps", () => {
  it("finds all 16 package bumps in the 0.10.5 release diff", () => {
    const bumped = versionBumps(fixture("package-json.diff"));
    expect(bumped).toHaveLength(16);
    expect(bumped).toContain("packages/core/package.json");
    expect(bumped).toContain("packages/web/package.json");
  });

  it("reads several files and keeps only those whose version value changed", () => {
    const diff = [bumpDiff("rex"), bumpDiff("hench", "2.0.0", "2.0.0")].join("\n");
    expect(versionBumps(diff)).toEqual(["packages/rex/package.json"]);
  });

  it("ignores a package.json change that leaves the version alone", () => {
    const diff = [
      "diff --git a/packages/rex/package.json b/packages/rex/package.json",
      "--- a/packages/rex/package.json",
      "+++ b/packages/rex/package.json",
      "@@ -20 +20 @@",
      '-    "vitest": "^4.0.0"',
      '+    "vitest": "^5.0.0"',
    ].join("\n");
    expect(versionBumps(diff)).toEqual([]);
  });

  it("ignores a nested version key and an added package.json", () => {
    const nested = bumpDiff("rex").replace(/"version"/g, '  "version"');
    const added = [
      "diff --git a/packages/new/package.json b/packages/new/package.json",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/packages/new/package.json",
      "@@ -0,0 +3 @@",
      '+  "version": "0.1.0",',
    ].join("\n");
    expect(versionBumps([nested, added].join("\n"))).toEqual([]);
  });

  it("ignores package.json files outside packages/<pkg>/", () => {
    expect(versionBumps(bumpDiff("rex").replace(/packages\/rex\//g, "packages/rex/fixtures/"))).toEqual([]);
    expect(versionBumps("")).toEqual([]);
  });
});

describe("classifyVersionPr", () => {
  const consumed = [".changeset/a.md", ".changeset/b.md"];
  const scaffold = [".changeset/README.md", ".changeset/config.json"];

  it("detects the version PR: deletes changesets, adds none, leaves none, bumps with CHANGELOGs", () => {
    const result = classifyVersionPr({ added: [], deleted: consumed, remaining: scaffold, ...evidence("rex") });
    expect(result.versionPr).toBe(true);
    expect(result.reason).toContain("consumes 2 changeset(s)");
  });

  it("detects the 0.10.5 release: 147 consumed, none added or left, 16 bumps with CHANGELOGs", () => {
    expect(RELEASE_0_10_5.deleted).toHaveLength(147);
    expect(classifyVersionPr(RELEASE_0_10_5)).toEqual({
      versionPr: true,
      reason:
        "consumes 147 changeset(s), adds none, leaves none and bumps 16 package version(s) with their CHANGELOGs: the Changesets version PR",
    });
  });

  it("is not the version PR when the branch deletes the last changeset but bumps no version (PR #1108 review)", () => {
    expect(classifyVersionPr({ added: [], deleted: [".changeset/x.md"], remaining: [], ...NO_EVIDENCE })).toEqual({
      versionPr: false,
      reason: "bumps no package version, so carries no release evidence",
    });
  });

  it("is not the version PR when a bump lacks its CHANGELOG change", () => {
    const result = classifyVersionPr({ added: [], deleted: consumed, remaining: scaffold, ...evidence("rex", { changelog: false }) });
    expect(result).toEqual({
      versionPr: false,
      reason: "bumps packages/rex/package.json without changing the CHANGELOG.md beside it, so carries no release evidence",
    });
  });

  it("is not the version PR when one of several bumps lacks its CHANGELOG change", () => {
    const { bumped, changelogs } = RELEASE_0_10_5;
    const result = classifyVersionPr({ ...RELEASE_0_10_5, changelogs: changelogs.filter((p) => p !== "packages/web/CHANGELOG.md") });
    expect(bumped).toContain("packages/web/package.json");
    expect(result.versionPr).toBe(false);
    expect(result.reason).toContain("bumps packages/web/package.json without changing the CHANGELOG.md");
  });

  it("does not count another package's CHANGELOG as a bump's evidence", () => {
    const result = classifyVersionPr({
      added: [],
      deleted: consumed,
      remaining: scaffold,
      bumped: ["packages/rex/package.json"],
      changelogs: ["packages/hench/CHANGELOG.md"],
    });
    expect(result.versionPr).toBe(false);
  });

  it("is not the version PR when the branch adds a changeset", () => {
    const result = classifyVersionPr({ added: [".changeset/new.md"], deleted: consumed, remaining: [...scaffold, ".changeset/new.md"], ...evidence("rex") });
    expect(result).toEqual({ versionPr: false, reason: "adds 1 changeset(s)" });
  });

  it("is not the version PR when changesets remain in the tree", () => {
    const result = classifyVersionPr({ added: [], deleted: consumed, remaining: [...scaffold, ".changeset/c.md"], ...evidence("rex") });
    expect(result).toEqual({ versionPr: false, reason: "1 changeset(s) remain in the tree" });
  });

  it("is not the version PR when the branch deletes no changeset (a normal PR)", () => {
    const result = classifyVersionPr({ added: [".changeset/new.md"], deleted: [], remaining: [...scaffold, ".changeset/new.md"], ...NO_EVIDENCE });
    expect(result).toEqual({ versionPr: false, reason: "deletes no changeset" });
  });

  it("ignores README.md and config.json in every list", () => {
    expect(classifyVersionPr({ added: scaffold, deleted: consumed, remaining: scaffold, ...evidence("rex") }).versionPr).toBe(true);
    expect(classifyVersionPr({ added: [], deleted: scaffold, remaining: scaffold, ...evidence("rex") })).toEqual({
      versionPr: false,
      reason: "deletes no changeset",
    });
  });
});

describe("findEditedChangesets", () => {
  it("reports a modified changeset", () => {
    const { edited, message } = findEditedChangesets(["M\t.changeset/hench-php-guards.md"]);
    expect(edited).toEqual([".changeset/hench-php-guards.md"]);
    expect(message).toContain("edits 1 changeset(s) already on main");
    expect(message).toContain("  .changeset/hench-php-guards.md");
  });

  it("reports a renamed changeset by its old path, naming the new one", () => {
    const { edited } = findEditedChangesets(["R087\t.changeset/old.md\t.changeset/new.md"]);
    expect(edited).toEqual([".changeset/old.md (renamed to .changeset/new.md)"]);
  });

  it("ignores README.md and non-changeset paths", () => {
    const result = findEditedChangesets([
      "M\t.changeset/README.md",
      "M\t.changeset/config.json",
      "M\tpackages/rex/src/index.ts",
      "R100\tdocs/a.md\tdocs/b.md",
    ]);
    expect(result).toEqual({ edited: [], message: "" });
  });

  it("returns an empty message when nothing is edited", () => {
    expect(findEditedChangesets([])).toEqual({ edited: [], message: "" });
  });
});

describe("findDeletedChangesets", () => {
  const scaffold = [".changeset/README.md", ".changeset/config.json"];

  it("passes a branch that deletes no changeset", () => {
    const result = findDeletedChangesets({ added: [".changeset/new.md"], deleted: [], remaining: [...scaffold, ".changeset/new.md"], ...NO_EVIDENCE });
    expect(result).toEqual({ deleted: [], message: "" });
  });

  it("passes the version PR: deletes changesets, adds none, leaves none, bumps with CHANGELOGs", () => {
    const result = findDeletedChangesets({ added: [], deleted: [".changeset/a.md", ".changeset/b.md"], remaining: scaffold, ...evidence("rex") });
    expect(result).toEqual({ deleted: [], message: "" });
  });

  it("passes the 0.10.5 release", () => {
    expect(findDeletedChangesets(RELEASE_0_10_5)).toEqual({ deleted: [], message: "" });
  });

  it("fails an ordinary PR that deletes the last changeset and bumps no version, naming the missing evidence", () => {
    const { deleted, message } = findDeletedChangesets({ added: [], deleted: [".changeset/x.md"], remaining: scaffold, ...NO_EVIDENCE });
    expect(deleted).toEqual([".changeset/x.md"]);
    expect(message).toContain("bumps no package version, so carries no release evidence");
  });

  it("fails a normal PR that deletes another PR's changeset, naming each file", () => {
    const { deleted, message } = findDeletedChangesets({
      added: [".changeset/mine.md"],
      deleted: [".changeset/theirs.md", ".changeset/other.md"],
      remaining: [...scaffold, ".changeset/mine.md"],
      ...NO_EVIDENCE,
    });
    expect(deleted).toEqual([".changeset/theirs.md", ".changeset/other.md"]);
    expect(message).toContain("deletes 2 changeset(s) already on main");
    expect(message).toContain("  .changeset/theirs.md");
    expect(message).toContain("  .changeset/other.md");
    expect(message).toContain("adds 1 changeset(s)");
  });

  it("fails a deletion that leaves other changesets in the tree", () => {
    const { deleted, message } = findDeletedChangesets({
      added: [],
      deleted: [".changeset/a.md"],
      remaining: [...scaffold, ".changeset/b.md"],
      ...evidence("rex"),
    });
    expect(deleted).toEqual([".changeset/a.md"]);
    expect(message).toContain("1 changeset(s) remain in the tree");
  });

  it("ignores README.md and config.json deletions", () => {
    expect(findDeletedChangesets({ added: [".changeset/x.md"], deleted: scaffold, remaining: [".changeset/x.md"], ...NO_EVIDENCE })).toEqual({
      deleted: [],
      message: "",
    });
  });
});
