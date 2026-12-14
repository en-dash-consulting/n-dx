/**
 * The pure classifiers behind ci.yml's "Forbid edits to existing changesets",
 * "Forbid deleting changesets outside the version PR" and "Validate
 * changesets" steps. The steps run `git diff` themselves and
 * pass the path lists in; these tests feed the same shapes directly.
 *
 * @see scripts/changeset-pr-checks.mjs
 * @see tests/e2e/ci-changeset-checks.test.js — the ci.yml side
 */

import { describe, it, expect } from "vitest";
import {
  isChangesetFile,
  classifyVersionPr,
  findEditedChangesets,
  findDeletedChangesets,
  runCommand,
} from "../../scripts/changeset-pr-checks.mjs";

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

  it.each([
    ["CHANGESET_ADDED", { CHANGESET_DELETED: "" }],
    ["CHANGESET_DELETED", { CHANGESET_ADDED: "" }],
  ])("is-version-pr exits 2 naming %s when it is unset", (name, env) => {
    const { code, line } = runCommand("is-version-pr", env);
    expect(code).toBe(2);
    expect(line).toContain(`${name} is not set`);
  });

  it("is-version-pr exits 1 when both variables are empty", () => {
    expect(runCommand("is-version-pr", { CHANGESET_ADDED: "", CHANGESET_DELETED: "" })).toEqual({
      code: 1,
      line: "Branch deletes no changeset.",
    });
  });

  it.each([
    ["CHANGESET_ADDED", { CHANGESET_DELETED: "" }],
    ["CHANGESET_DELETED", { CHANGESET_ADDED: "" }],
  ])("no-changeset-deletions exits 2 naming %s when it is unset", (name, env) => {
    const { code, line } = runCommand("no-changeset-deletions", env);
    expect(code).toBe(2);
    expect(line).toContain(`${name} is not set`);
  });

  it("no-changeset-deletions exits 0 when the branch deletes nothing", () => {
    expect(runCommand("no-changeset-deletions", { CHANGESET_ADDED: "", CHANGESET_DELETED: "" })).toEqual({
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

describe("classifyVersionPr", () => {
  const consumed = [".changeset/a.md", ".changeset/b.md"];
  const scaffold = [".changeset/README.md", ".changeset/config.json"];

  it("detects the version PR: deletes changesets, adds none, leaves none", () => {
    const result = classifyVersionPr({ added: [], deleted: consumed, remaining: scaffold });
    expect(result.versionPr).toBe(true);
    expect(result.reason).toContain("consumes 2 changeset(s)");
  });

  it("is not the version PR when the branch adds a changeset", () => {
    const result = classifyVersionPr({ added: [".changeset/new.md"], deleted: consumed, remaining: [...scaffold, ".changeset/new.md"] });
    expect(result).toEqual({ versionPr: false, reason: "adds 1 changeset(s)" });
  });

  it("is not the version PR when changesets remain in the tree", () => {
    const result = classifyVersionPr({ added: [], deleted: consumed, remaining: [...scaffold, ".changeset/c.md"] });
    expect(result).toEqual({ versionPr: false, reason: "1 changeset(s) remain in the tree" });
  });

  it("is not the version PR when the branch deletes no changeset (a normal PR)", () => {
    const result = classifyVersionPr({ added: [".changeset/new.md"], deleted: [], remaining: [...scaffold, ".changeset/new.md"] });
    expect(result).toEqual({ versionPr: false, reason: "deletes no changeset" });
  });

  it("ignores README.md and config.json in every list", () => {
    expect(classifyVersionPr({ added: scaffold, deleted: consumed, remaining: scaffold }).versionPr).toBe(true);
    expect(classifyVersionPr({ added: [], deleted: scaffold, remaining: scaffold })).toEqual({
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
    const result = findDeletedChangesets({ added: [".changeset/new.md"], deleted: [], remaining: [...scaffold, ".changeset/new.md"] });
    expect(result).toEqual({ deleted: [], message: "" });
  });

  it("passes the version PR: deletes changesets, adds none, leaves none", () => {
    const result = findDeletedChangesets({ added: [], deleted: [".changeset/a.md", ".changeset/b.md"], remaining: scaffold });
    expect(result).toEqual({ deleted: [], message: "" });
  });

  it("fails a normal PR that deletes another PR's changeset, naming each file", () => {
    const { deleted, message } = findDeletedChangesets({
      added: [".changeset/mine.md"],
      deleted: [".changeset/theirs.md", ".changeset/other.md"],
      remaining: [...scaffold, ".changeset/mine.md"],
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
    });
    expect(deleted).toEqual([".changeset/a.md"]);
    expect(message).toContain("1 changeset(s) remain in the tree");
  });

  it("ignores README.md and config.json deletions", () => {
    expect(findDeletedChangesets({ added: [".changeset/x.md"], deleted: scaffold, remaining: [".changeset/x.md"] })).toEqual({
      deleted: [],
      message: "",
    });
  });
});
