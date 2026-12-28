/**
 * ci.yml's two changeset steps must keep their fixes: "Forbid edits to
 * existing changesets" fails a PR that edits a changeset already on main,
 * "Forbid deleting changesets outside the version PR" fails one that deletes
 * one (both under pull_request only: merge_group carries no labels, and its
 * HEAD carries the version PR's deletions to every PR queued behind it; both
 * read the changeset:edit-ok label as a boolean env expression, never as text
 * interpolated into run:), and "Validate changesets" skips
 * `changeset status` on the version PR, detected by content because
 * merge_group runs have no head_ref; it must stay ungated by pull_request so
 * the merge queue runs it. Every step that asks whether the branch is the
 * version PR exports the release evidence (package.json version diff and
 * CHANGELOG paths) beside the changeset lists: the script exits 2 without it.
 * All pass -c core.quotePath=false to every git diff: otherwise git quotes a
 * path with non-ASCII bytes and the classifiers skip it. Read as text: no YAML
 * dependency. The checks are pure functions over the text, so they are also
 * run on mutated copies to prove each regression is caught.
 *
 * @see scripts/changeset-pr-checks.mjs
 * @see tests/unit/changeset-pr-checks.test.js — the classifiers themselves
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "../..");
const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf-8").replace(/\r\n/g, "\n");

const GUARD = "Forbid edits to existing changesets";
const DELETIONS = "Forbid deleting changesets outside the version PR";
const VALIDATE = "Validate changesets";
const STEP_START = /^ {6}- name: /;
const PULL_REQUEST_ONLY = "github.event_name == 'pull_request'";
/** The commands that classify the branch as the version PR, and what they read. */
const VERSION_PR_COMMANDS = ["is-version-pr", "no-changeset-deletions"];
/** The guards, which the changeset:edit-ok label lets through. */
const GUARD_COMMANDS = ["no-changeset-edits", "no-changeset-deletions"];
const EDIT_OK_ENV = "CHANGESET_EDIT_OK: ${{ contains(github.event.pull_request.labels.*.name, 'changeset:edit-ok') }}";
const VERSION_PR_VARS = ["CHANGESET_ADDED", "CHANGESET_DELETED", "RELEASE_PACKAGE_DIFF", "RELEASE_CHANGELOGS"];
const EVIDENCE_DIFFS = [
  ["RELEASE_PACKAGE_DIFF", "diff -U0 origin/main...HEAD -- 'packages/*/package.json'"],
  ["RELEASE_CHANGELOGS", "diff --name-only origin/main...HEAD -- 'packages/*/CHANGELOG.md'"],
];

/** Every step name in a ci.yml text. */
function stepNames(text) {
  return text.split("\n").filter((l) => STEP_START.test(l)).map((l) => l.slice(l.indexOf(":") + 1).trim());
}

/** A step's lines, from its `- name:` line up to the next step or job; null when absent. */
function stepLines(text, name) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => STEP_START.test(l) && l.slice(l.indexOf(":") + 1).trim() === name);
  if (start < 0) return null;
  const body = [lines[start]];
  for (const l of lines.slice(start + 1)) {
    if (STEP_START.test(l) || /^ {0,5}\S/.test(l)) break;
    body.push(l);
  }
  return body;
}

/** The step's `if:` expression, joined across continuation lines; "" when it has none. */
function ifCondition(lines) {
  const start = lines.findIndex((l) => /^ {8}if:/.test(l));
  if (start < 0) return "";
  const parts = [lines[start].replace(/^ {8}if:/, "")];
  for (const l of lines.slice(start + 1)) {
    if (!/^ {9,}\S/.test(l)) break;
    parts.push(l);
  }
  return parts.join(" ").trim();
}

/** The step's `run: |` block lines, comments included (an expression there still expands). */
function runBlock(lines) {
  const start = lines.findIndex((l) => /^ {8}run:/.test(l));
  if (start < 0) return [];
  const body = [lines[start]];
  for (const l of lines.slice(start + 1)) {
    if (/^ {0,9}\S/.test(l)) break;
    body.push(l);
  }
  return body;
}

/** The step without comment lines, so prose cannot satisfy a check. */
function code(lines) {
  return lines.filter((l) => !l.trim().startsWith("#")).join("\n");
}

/**
 * The variables in `names` that no `export` line of the step's code exports.
 * changeset-pr-checks.mjs exits 2 on an unset variable, so a dropped export
 * fails the step at run time; this catches it before merge.
 */
function missingExports(step, run, names) {
  const exported = new Set(
    run.split("\n").flatMap((l) => (/^\s*export\s/.test(l) ? l.trim().split(/\s+/).slice(1) : [])),
  );
  return names.filter((n) => !exported.has(n)).map((n) => `"${step}" does not export ${n}`);
}

const GIT_DIFF = /\bgit\b(?:\s+-c\s+\S+)*\s+diff\b/;

/**
 * The step's git diff lines that lack -c core.quotePath=false, or a problem
 * naming the step when it runs no git diff at all.
 */
function quotePathProblems(step, run) {
  const diffs = run.split("\n").filter((l) => GIT_DIFF.test(l));
  if (diffs.length === 0) return [`"${step}" runs no git diff`];
  return diffs
    .filter((l) => !/\bgit -c core\.quotePath=false diff\b/.test(l))
    .map((l) => `"${step}" runs git diff without -c core.quotePath=false: ${l.trim()}`);
}

/** Problems with the two changeset steps in a ci.yml text; empty when it holds. */
function changesetStepProblems(text) {
  const problems = [];
  const guard = stepLines(text, GUARD);
  if (!guard) {
    problems.push(`no "${GUARD}" step`);
  } else {
    const run = code(guard);
    problems.push(...quotePathProblems(GUARD, run));
    for (const needle of ["--diff-filter=MR", "origin/main...HEAD", "no-changeset-edits"]) {
      if (!run.includes(needle)) problems.push(`"${GUARD}" does not contain ${needle}`);
    }
    problems.push(...missingExports(GUARD, run, ["CHANGESET_EDITED"]));
  }
  const deletions = stepLines(text, DELETIONS);
  if (!deletions) {
    problems.push(`no "${DELETIONS}" step`);
  } else {
    const run = code(deletions);
    problems.push(...quotePathProblems(DELETIONS, run));
    for (const needle of ["--diff-filter=A", "--diff-filter=D", "origin/main...HEAD", "no-changeset-deletions"]) {
      if (!run.includes(needle)) problems.push(`"${DELETIONS}" does not contain ${needle}`);
    }
  }
  // Every step that classifies the version PR hands the script all four
  // variables, the release evidence computed by git in the step itself.
  for (const name of stepNames(text)) {
    const run = code(stepLines(text, name));
    if (!VERSION_PR_COMMANDS.some((command) => run.includes(`changeset-pr-checks.mjs ${command}`))) continue;
    problems.push(...missingExports(name, run, VERSION_PR_VARS));
    // quotePathProblems judges the -c flag; this judges what is diffed.
    for (const [variable, diff] of EVIDENCE_DIFFS) {
      if (!run.split("\n").some((l) => l.trim().startsWith(`${variable}=$(git `) && l.includes(` ${diff})`))) {
        problems.push(`"${name}" does not compute ${variable} with git ${diff}`);
      }
    }
  }
  // Both guards run under pull_request only: merge_group carries no labels
  // (and its HEAD holds earlier queue entries, the version PR's deletions
  // among them); push has an empty diff. Each reads the changeset:edit-ok
  // label as the boolean env expression, and no label or PR text is
  // interpolated into its run: block.
  for (const name of stepNames(text)) {
    const lines = stepLines(text, name);
    const commands = GUARD_COMMANDS.filter((command) => code(lines).includes(`changeset-pr-checks.mjs ${command}`));
    if (commands.length === 0) continue;
    const condition = ifCondition(lines);
    if (!condition.includes(PULL_REQUEST_ONLY) || condition.includes("||")) {
      problems.push(`"${name}" runs ${commands.join(" and ")} outside pull_request`);
    }
    if (!lines.some((l) => l === `          ${EDIT_OK_ENV}`)) {
      problems.push(`"${name}" does not set ${EDIT_OK_ENV} in env:`);
    }
    for (const l of runBlock(lines)) {
      if (l.includes("${{")) problems.push(`"${name}" interpolates an expression into run: ${l.trim()}`);
    }
  }
  const validate = stepLines(text, VALIDATE);
  if (!validate) {
    problems.push(`no "${VALIDATE}" step`);
  } else {
    const run = code(validate);
    const check = run.indexOf("is-version-pr");
    const status = run.indexOf("changeset status --since=origin/main");
    if (check < 0) problems.push(`"${VALIDATE}" does not call is-version-pr`);
    if (status < 0) problems.push(`"${VALIDATE}" does not run changeset status --since=origin/main`);
    if (check >= 0 && status >= 0 && check > status) problems.push(`"${VALIDATE}" calls is-version-pr after changeset status`);
    if (!/"\$verdict" -ne 1 \]; then exit/.test(run)) {
      problems.push(`"${VALIDATE}" does not fail when is-version-pr exits with a usage error`);
    }
    // The verdict must decide: exit 0 is the version PR and skips the status
    // call, anything else reaches it. An ordinary PR must never be skipped.
    if (!/^ *verdict=0\n *node scripts\/changeset-pr-checks\.mjs is-version-pr \|\| verdict=\$\?\n *if \[ "\$verdict" -eq 0 \]; then\n *echo [^\n]*\n *exit 0\n *fi$/m.test(run)) {
      problems.push(`"${VALIDATE}" does not skip changeset status exactly when is-version-pr exits 0`);
    }
    if ((run.match(/\bexit 0\b/g) ?? []).length > 1) problems.push(`"${VALIDATE}" exits 0 outside the version-PR branch`);
    problems.push(...quotePathProblems(VALIDATE, run));
    // The merge queue must run it: a pull_request gate would skip merge_group.
    if (ifCondition(validate).includes("'pull_request'")) {
      problems.push(`"${VALIDATE}" is gated on pull_request, so the merge queue (merge_group) skips it`);
    }
  }
  for (const [name, lines] of [[GUARD, guard], [VALIDATE, validate]]) {
    const condition = lines ? ifCondition(lines) : "";
    if (condition.includes("github.head_ref") && !condition.includes("github.event_name == 'pull_request'")) {
      problems.push(`"${name}" tests github.head_ref without github.event_name == 'pull_request' (empty in merge_group)`);
    }
  }
  return problems;
}

/** ci.yml text with one step's lines passed through `edit`. */
function editStep(text, name, edit) {
  const lines = stepLines(text, name);
  expect(lines, `ci.yml has no "${name}" step`).not.toBeNull();
  return text.replace(lines.join("\n"), edit(lines).join("\n"));
}

describe("ci.yml changeset steps", () => {
  it("keeps the edit guard and the version-PR exemption", () => {
    expect(changesetStepProblems(ci)).toEqual([]);
  });

  it("rejects a copy with the guard step removed", () => {
    const mutated = editStep(ci, GUARD, () => []);
    expect(changesetStepProblems(mutated)).toEqual([`no "${GUARD}" step`]);
  });

  it("rejects a copy with the is-version-pr call removed", () => {
    const mutated = editStep(ci, VALIDATE, (lines) =>
      lines.map((l) => l.replace("node scripts/changeset-pr-checks.mjs is-version-pr", "false")),
    );
    expect(changesetStepProblems(mutated)).toEqual([
      `"${VALIDATE}" does not call is-version-pr`,
      `"${VALIDATE}" does not skip changeset status exactly when is-version-pr exits 0`,
    ]);
  });

  it.each([
    ["skips an ordinary PR too", (l) => l.replace('"$verdict" -eq 0', '"$verdict" -ge 0')],
    ["discards the verdict, so every PR is skipped", (l) => l.replace("|| verdict=$?", "|| true")],
    ["runs changeset status on the version PR", (l) => l.replace(/^( *)exit 0$/, "$1true")],
  ])("rejects a copy of Validate changesets that %s", (_, edit) => {
    const mutated = editStep(ci, VALIDATE, (lines) => lines.map(edit));
    expect(mutated).not.toBe(ci);
    expect(changesetStepProblems(mutated)).toEqual([
      `"${VALIDATE}" does not skip changeset status exactly when is-version-pr exits 0`,
    ]);
  });

  it("rejects a copy of Validate changesets that exits 0 before asking is-version-pr", () => {
    const mutated = editStep(ci, VALIDATE, (lines) =>
      lines.flatMap((l) => (/^ {8}run:/.test(l) ? [l, "          exit 0"] : [l])),
    );
    expect(changesetStepProblems(mutated)).toEqual([`"${VALIDATE}" exits 0 outside the version-PR branch`]);
  });

  const VERSION_PR_EXPORT = `export ${VERSION_PR_VARS.join(" ")}`;

  it.each([
    [GUARD, "export CHANGESET_EDITED", ["CHANGESET_EDITED"]],
    [DELETIONS, VERSION_PR_EXPORT, VERSION_PR_VARS],
    [VALIDATE, VERSION_PR_EXPORT, VERSION_PR_VARS],
  ])("rejects a copy of %s without its export line", (name, exportLine, names) => {
    const mutated = editStep(ci, name, (lines) => {
      expect(lines.map((l) => l.trim())).toContain(exportLine);
      return lines.filter((l) => l.trim() !== exportLine);
    });
    expect(changesetStepProblems(mutated)).toEqual(names.map((n) => `"${name}" does not export ${n}`));
  });

  it.each([DELETIONS, VALIDATE].flatMap((name) => ["RELEASE_PACKAGE_DIFF", "RELEASE_CHANGELOGS"].map((v) => [name, v])))(
    "rejects a copy of %s that stops exporting %s",
    (name, variable) => {
      const mutated = editStep(ci, name, (lines) =>
        lines.map((l) => (l.trim() === VERSION_PR_EXPORT ? l.replace(` ${variable}`, "") : l)),
      );
      expect(mutated).not.toBe(ci);
      expect(changesetStepProblems(mutated)).toEqual([`"${name}" does not export ${variable}`]);
    },
  );

  it.each([DELETIONS, VALIDATE].flatMap((name) => EVIDENCE_DIFFS.map(([v, diff]) => [name, v, diff])))(
    "rejects a copy of %s that no longer computes %s",
    (name, variable, diff) => {
      const mutated = editStep(ci, name, (lines) => lines.filter((l) => !l.trim().startsWith(`${variable}=`)));
      expect(mutated).not.toBe(ci);
      expect(changesetStepProblems(mutated)).toEqual([`"${name}" does not compute ${variable} with git ${diff}`]);
    },
  );

  it("rejects a new step that calls is-version-pr without the evidence exports", () => {
    const step = [
      "      - name: Another version-PR check",
      "        if: runner.os == 'Linux'",
      "        run: |",
      "          CHANGESET_ADDED=$(git -c core.quotePath=false diff --no-renames --diff-filter=A --name-only origin/main...HEAD -- '.changeset/*.md')",
      "          CHANGESET_DELETED=$(git -c core.quotePath=false diff --no-renames --diff-filter=D --name-only origin/main...HEAD -- '.changeset/*.md')",
      "          export CHANGESET_ADDED CHANGESET_DELETED",
      "          node scripts/changeset-pr-checks.mjs is-version-pr",
    ];
    const mutated = editStep(ci, GUARD, (lines) => [...lines, "", ...step]);
    expect(changesetStepProblems(mutated)).toEqual([
      '"Another version-PR check" does not export RELEASE_PACKAGE_DIFF',
      '"Another version-PR check" does not export RELEASE_CHANGELOGS',
      ...EVIDENCE_DIFFS.map(([v, diff]) => `"Another version-PR check" does not compute ${v} with git ${diff}`),
    ]);
  });

  it("keeps Validate changesets running in the merge queue: no pull_request gate", () => {
    expect(ifCondition(stepLines(ci, VALIDATE))).not.toContain("pull_request");
    const mutated = editStep(ci, VALIDATE, (lines) =>
      lines.map((l) => (/^ {8}if:/.test(l) ? `${l} && ${PULL_REQUEST_ONLY}` : l)),
    );
    expect(changesetStepProblems(mutated)).toEqual([
      `"${VALIDATE}" is gated on pull_request, so the merge queue (merge_group) skips it`,
    ]);
  });

  it.each([GUARD, DELETIONS, VALIDATE])("rejects a copy of %s whose git diffs quote non-ASCII paths", (name) => {
    const flagged = "git -c core.quotePath=false diff";
    let dropped = 0;
    const mutated = editStep(ci, name, (lines) =>
      lines.map((l) => {
        if (l.trim().startsWith("#") || !l.includes(flagged)) return l;
        dropped += 1;
        return l.replace(flagged, "git diff");
      }),
    );
    expect(dropped).toBeGreaterThan(0);
    const problems = changesetStepProblems(mutated);
    expect(problems).toHaveLength(dropped);
    for (const p of problems) expect(p.startsWith(`"${name}" runs git diff without -c core.quotePath=false: `)).toBe(true);
  });

  it("rejects a copy with the deletion step removed", () => {
    const mutated = editStep(ci, DELETIONS, () => []);
    expect(changesetStepProblems(mutated)).toEqual([`no "${DELETIONS}" step`]);
  });

  const GUARD_STEPS = [[GUARD, "no-changeset-edits"], [DELETIONS, "no-changeset-deletions"]];

  it.each(
    GUARD_STEPS.flatMap(([name, command]) => [
      [name, command, "no event gate", (l) => l.replace(` && ${PULL_REQUEST_ONLY}`, "")],
      [name, command, "merge_group added", (l) => l.replace(PULL_REQUEST_ONLY, `(${PULL_REQUEST_ONLY} || github.event_name == 'merge_group')`)],
    ]),
  )("rejects a copy of %s that runs %s outside pull_request (%s)", (name, command, _, edit) => {
    const mutated = editStep(ci, name, (lines) => lines.map((l) => (/^ {8}if:/.test(l) ? edit(l) : l)));
    expect(mutated).not.toBe(ci);
    expect(changesetStepProblems(mutated)).toEqual([`"${name}" runs ${command} outside pull_request`]);
  });

  it.each(GUARD_STEPS)("rejects a copy of %s without the changeset:edit-ok env", (name) => {
    const mutated = editStep(ci, name, (lines) => lines.filter((l) => !l.includes("CHANGESET_EDIT_OK:")));
    expect(mutated).not.toBe(ci);
    expect(changesetStepProblems(mutated)).toEqual([`"${name}" does not set ${EDIT_OK_ENV} in env:`]);
  });

  it.each(GUARD_STEPS)("rejects a copy of %s that interpolates label text into run:", (name) => {
    const injected = "          LABELS='${{ join(github.event.pull_request.labels.*.name, ' ') }}'";
    const mutated = editStep(ci, name, (lines) => {
      const run = lines.findIndex((l) => /^ {8}run:/.test(l));
      return [...lines.slice(0, run + 1), injected, ...lines.slice(run + 1)];
    });
    expect(changesetStepProblems(mutated)).toEqual([`"${name}" interpolates an expression into run: ${injected.trim()}`]);
  });

  it("rejects a copy that runs the deletion rule in a step without the pull_request gate", () => {
    const mutated = editStep(ci, VALIDATE, (lines) => [
      ...lines,
      "          node scripts/changeset-pr-checks.mjs no-changeset-deletions",
    ]);
    expect(changesetStepProblems(mutated)).toContain(`"${VALIDATE}" runs no-changeset-deletions outside pull_request`);
  });

  it("rejects a copy of the guard that runs no git diff", () => {
    const mutated = editStep(ci, GUARD, (lines) => lines.filter((l) => l.trim().startsWith("#") || !GIT_DIFF.test(l)));
    expect(changesetStepProblems(mutated)).toContain(`"${GUARD}" runs no git diff`);
  });

  it("rejects a copy that treats an is-version-pr usage error as not the version PR", () => {
    const mutated = editStep(ci, VALIDATE, (lines) => lines.filter((l) => !l.includes('"$verdict" -ne 1')));
    expect(changesetStepProblems(mutated)).toEqual([
      `"${VALIDATE}" does not fail when is-version-pr exits with a usage error`,
    ]);
  });

  it.each([VALIDATE])("rejects a bare github.head_ref condition on %s", (name) => {
    const mutated = editStep(ci, name, (lines) =>
      lines.map((l) => (/^ {8}if:/.test(l) ? `${l} && github.head_ref != 'changeset-release/main'` : l)),
    );
    expect(changesetStepProblems(mutated)).toEqual([
      `"${name}" tests github.head_ref without github.event_name == 'pull_request' (empty in merge_group)`,
    ]);
  });

  it("accepts a head_ref condition gated on pull_request on the guard", () => {
    const mutated = editStep(ci, GUARD, (lines) =>
      lines.map((l) => (/^ {8}if:/.test(l) ? `${l} && github.event_name == 'pull_request' && github.head_ref != 'x'` : l)),
    );
    expect(changesetStepProblems(mutated)).toEqual([]);
  });
});
