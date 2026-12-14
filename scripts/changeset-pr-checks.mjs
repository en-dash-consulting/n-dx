/**
 * Pure changeset checks for ci.yml. The workflow step runs `git diff` against
 * origin/main itself and hands the path lists in through environment variables
 * (newline-separated), so this script spawns nothing.
 *
 * Each command prints one reason line and exits 0 when its answer is yes, 1
 * when it is no, 2 on a usage error. Every variable a command reads must be
 * set: empty means no paths, unset is a usage error naming the variable.
 *
 * `is-version-pr` (CHANGESET_ADDED, CHANGESET_DELETED, RELEASE_PACKAGE_DIFF,
 * RELEASE_CHANGELOGS): whether the branch is the Changesets version PR. That
 * PR consumes every changeset and bumps each package.json, so `changeset
 * status` sees changed packages and no changesets and exits 1. It is
 * recognised by content, not branch name, because the merge queue's
 * merge_group run has no head_ref: the branch deletes at least one changeset,
 * adds none, leaves none in the tree, and carries release evidence: at least
 * one packages/<pkg>/package.json whose "version" changed, each with a changed
 * packages/<pkg>/CHANGELOG.md. Without the evidence, an ordinary PR that
 * removes the last pending changeset would pass as the version PR.
 * RELEASE_PACKAGE_DIFF is the `git diff -U0` text of the packages' package.json
 * files; RELEASE_CHANGELOGS the `--name-only` list of their CHANGELOG.md files.
 *
 * `no-changeset-edits` (CHANGESET_EDITED, the output of
 * `git diff --name-status --diff-filter=MR`): whether the branch leaves every
 * changeset already on main untouched. A release consumes and deletes those
 * files, so an edit to one is lost or conflicts; a PR adds its own instead.
 * Answers no (exit 1) when it modifies or renames one, so a crash fails too.
 *
 * `no-changeset-deletions` (the four `is-version-pr` variables): whether the
 * branch deletes no changeset already on main, or is the version PR. Answers
 * no naming each deleted file. ci.yml runs it under pull_request only: in a
 * merge_group, HEAD holds every earlier queue entry, so a PR queued behind the
 * version PR would see its deletions.
 *
 * Both guards also read CHANGESET_EDIT_OK, `true` or `false`: whether the PR
 * carries the `changeset:edit-ok` label, the deliberate way to edit, rename or
 * delete a changeset on main (rewording notes before a release, reverting a
 * feature whose changeset is pending). With it, a guard that finds files
 * answers yes with a `::notice::` naming them and the label. ci.yml computes
 * it from the event payload as a boolean, so no label text reaches the shell,
 * and runs both guards under pull_request only, where the labels are known.
 *
 * Usage: CHANGESET_ADDED=… CHANGESET_DELETED=… RELEASE_PACKAGE_DIFF=… RELEASE_CHANGELOGS=… \
 *          node scripts/changeset-pr-checks.mjs is-version-pr
 *        CHANGESET_EDITED=… CHANGESET_EDIT_OK=false node scripts/changeset-pr-checks.mjs no-changeset-edits
 *        (the is-version-pr variables) CHANGESET_EDIT_OK=false \
 *          node scripts/changeset-pr-checks.mjs no-changeset-deletions
 */

import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CHANGESET_DIR = ".changeset";
/** The pull-request label that lets a branch edit, rename or delete a changeset on main. */
export const EDIT_OK_LABEL = "changeset:edit-ok";
/** The guards' way out. The ci:run run reads the labels the PR has when ci:run is added. */
const EDIT_OK_HINT =
  "If this is deliberate (rewording notes before a release, reverting a feature whose changeset is pending), " +
  `add the ${EDIT_OK_LABEL} label to the PR, then add ci:run again: a run sees only the labels the PR carried when ci:run was added.`;

/** A changeset file: `.changeset/<name>.md`, not the directory's README.md. */
export function isChangesetFile(path) {
  const parts = path.split("/");
  return parts.length === 2 && parts[0] === CHANGESET_DIR && parts[1].endsWith(".md") && parts[1] !== "README.md";
}

const PACKAGE_JSON = /^packages\/[^/]+\/package\.json$/;
/** A top-level `"version"` line of a two-space-indented package.json, in a diff. */
const VERSION_LINE = /^([-+]) {2}"version"\s*:\s*"([^"]*)"/;

/**
 * The packages/<pkg>/package.json paths whose top-level "version" value
 * changed, from `git diff -U0` text over those files. A file counts only when
 * its diff removes one version and adds a different one, so an added or
 * deleted package.json, or a reformatted version line, is not a bump.
 */
export function versionBumps(diffText) {
  const versions = new Map();
  let file = null;
  for (const line of diffText.split("\n")) {
    if (line.startsWith("diff --git ")) {
      file = null;
    } else if (line.startsWith("+++ ")) {
      const path = line.slice(4).replace(/^b\//, "");
      file = PACKAGE_JSON.test(path) ? path : null;
      if (file) versions.set(file, { old: null, new: null });
    } else if (file) {
      const match = VERSION_LINE.exec(line);
      if (match) versions.get(file)[match[1] === "-" ? "old" : "new"] = match[2];
    }
  }
  return [...versions].filter(([, v]) => v.old !== null && v.new !== null && v.old !== v.new).map(([path]) => path);
}

/**
 * Whether a branch is the Changesets version PR, from the changeset paths it
 * added and deleted against its base, the ones left in its tree, and its
 * release evidence: the package.json paths whose version changed (`bumped`,
 * from `versionBumps`) and the CHANGELOG.md paths it changed. Paths that are
 * not changeset files (README.md, config.json) are ignored. Each bumped
 * package needs its CHANGELOG.md change: a bump alone is no release.
 * Returns `{ versionPr, reason }`; `reason` is the log line for either verdict.
 */
export function classifyVersionPr({ added, deleted, remaining, bumped, changelogs }) {
  const del = deleted.filter(isChangesetFile);
  const add = added.filter(isChangesetFile);
  const left = remaining.filter(isChangesetFile);
  if (del.length === 0) return { versionPr: false, reason: "deletes no changeset" };
  if (add.length > 0) return { versionPr: false, reason: `adds ${add.length} changeset(s)` };
  if (left.length > 0) return { versionPr: false, reason: `${left.length} changeset(s) remain in the tree` };
  if (bumped.length === 0) {
    return { versionPr: false, reason: "bumps no package version, so carries no release evidence" };
  }
  const changed = new Set(changelogs);
  const unlogged = bumped.filter((path) => !changed.has(path.replace(/package\.json$/, "CHANGELOG.md")));
  if (unlogged.length > 0) {
    return {
      versionPr: false,
      reason: `bumps ${unlogged.join(", ")} without changing the CHANGELOG.md beside it, so carries no release evidence`,
    };
  }
  return {
    versionPr: true,
    reason: `consumes ${del.length} changeset(s), adds none, leaves none and bumps ${bumped.length} package version(s) with their CHANGELOGs: the Changesets version PR`,
  };
}

/**
 * The changesets on main a branch edits, from `git diff --name-status
 * --diff-filter=MR` lines (`M\t<path>` or `R<score>\t<old>\t<new>`). A rename
 * is reported by its old path, the file on main. Non-changeset paths
 * (README.md) are ignored. Returns `{ edited, message }`; `message` is the
 * failure text, empty when nothing is edited.
 */
export function findEditedChangesets(statusLines) {
  const edited = [];
  for (const line of statusLines) {
    const [status, path, renamedTo] = line.split("\t");
    if (!path || !isChangesetFile(path)) continue;
    if (status === "M") edited.push(path);
    else if (status.startsWith("R")) edited.push(`${path} (renamed to ${renamedTo})`);
  }
  if (edited.length === 0) return { edited, message: "" };
  const message = [
    `This branch edits ${edited.length} changeset(s) already on main:`,
    ...edited.map((file) => `  ${file}`),
    "Restore them and add a new changeset instead (pnpm changeset): a changeset already on main may be consumed by the next release, which deletes it and loses the edit.",
    EDIT_OK_HINT,
  ].join("\n");
  return { edited, message };
}

/**
 * The changesets on main a branch deletes when it is not the version PR, from
 * the same path lists `classifyVersionPr` reads. No ordinary PR deletes one:
 * edits are forbidden and a malformed changeset never reaches main, so a
 * deletion is a bad merge resolution that loses another PR's release note.
 * The version PR (see `classifyVersionPr`) passes. Returns `{ deleted,
 * message }`; `message` is the failure text, empty when nothing is deleted.
 */
export function findDeletedChangesets(branch) {
  const del = branch.deleted.filter(isChangesetFile);
  if (del.length === 0) return { deleted: [], message: "" };
  const { versionPr, reason } = classifyVersionPr(branch);
  if (versionPr) return { deleted: [], message: "" };
  const message = [
    `This branch deletes ${del.length} changeset(s) already on main and is not the version PR (it ${reason}):`,
    ...del.map((file) => `  ${file}`),
    "Restore them: only the Changesets version PR consumes changesets, and a deleted one loses its release note.",
    EDIT_OK_HINT,
  ].join("\n");
  return { deleted: del, message };
}

/**
 * The `::notice::` line a guard prints instead of failing when the PR carries
 * the label, for the files it found (`action`: "edits" or "deletes").
 * Workflow-command data escapes `%`, CR and LF, so no path ends the line early.
 */
export function editOkNotice(action, files) {
  const text = `The ${EDIT_OK_LABEL} label is on this PR, so it ${action} ${files.length} changeset(s) already on main deliberately: ${files.join(", ")}`;
  return `::notice title=${EDIT_OK_LABEL}::${text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`;
}

class UsageError extends Error {}

/**
 * CHANGESET_EDIT_OK as a boolean: exactly `true` or `false`. Unset or anything
 * else is a usage error, so a step that stops setting it fails every PR.
 */
function envEditOk(env) {
  const value = env.CHANGESET_EDIT_OK;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new UsageError(
    value === undefined
      ? `CHANGESET_EDIT_OK is not set; the workflow step must set it to whether the PR carries the ${EDIT_OK_LABEL} label`
      : `CHANGESET_EDIT_OK must be true or false, got ${JSON.stringify(value)}`,
  );
}

/**
 * Newline-separated lines from `env[name]`. Empty is no paths; unset is a
 * usage error, because a workflow step that stopped exporting the variable
 * would otherwise read as "no paths" and pass every PR.
 */
function envPaths(env, name) {
  const value = env[name];
  if (value === undefined) {
    throw new UsageError(`${name} is not set; the workflow step must export it (empty means no paths)`);
  }
  return value.split("\n").map((line) => line.trim()).filter(Boolean);
}

/** `env[name]` verbatim, so a diff keeps its indentation; unset is a usage error. */
function envText(env, name) {
  const value = env[name];
  if (value === undefined) {
    throw new UsageError(`${name} is not set; the workflow step must export it (empty means no changes)`);
  }
  return value;
}

function remainingPaths() {
  return readdirSync(join(ROOT, CHANGESET_DIR)).map((name) => `${CHANGESET_DIR}/${name}`);
}

/** The `classifyVersionPr` input, from the four variables the version-PR checks read. */
function branchFromEnv(env) {
  return {
    added: envPaths(env, "CHANGESET_ADDED"),
    deleted: envPaths(env, "CHANGESET_DELETED"),
    bumped: versionBumps(envText(env, "RELEASE_PACKAGE_DIFF")),
    changelogs: envPaths(env, "RELEASE_CHANGELOGS"),
    remaining: remainingPaths(),
  };
}

/** CLI commands: each reads `env` and returns `{ yes, line }`. */
const COMMANDS = {
  "is-version-pr": (env) => {
    const { versionPr, reason } = classifyVersionPr(branchFromEnv(env));
    return { yes: versionPr, line: `Branch ${reason}.` };
  },
  "no-changeset-edits": (env) => {
    const editOk = envEditOk(env);
    const { edited, message } = findEditedChangesets(envPaths(env, "CHANGESET_EDITED"));
    if (edited.length > 0 && editOk) return { yes: true, line: editOkNotice("edits", edited) };
    return { yes: edited.length === 0, line: message || "Branch edits no changeset already on main." };
  },
  "no-changeset-deletions": (env) => {
    const editOk = envEditOk(env);
    const { deleted, message } = findDeletedChangesets(branchFromEnv(env));
    if (deleted.length > 0 && editOk) return { yes: true, line: editOkNotice("deletes", deleted) };
    return { yes: deleted.length === 0, line: message || "Branch deletes no changeset already on main." };
  },
};

/**
 * Runs `command` against `env`. Returns `{ code, line }`: code 0 for yes, 1
 * for no, 2 for a usage error (unknown command or an unset variable, whose
 * line names it and goes to stderr).
 */
export function runCommand(command, env) {
  const run = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (!run) {
    return { code: 2, line: `usage: node scripts/changeset-pr-checks.mjs <${Object.keys(COMMANDS).join("|")}>` };
  }
  try {
    const { yes, line } = run(env);
    return { code: yes ? 0 : 1, line };
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    return { code: 2, line: `${command}: ${error.message}` };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { code, line } = runCommand(process.argv[2], process.env);
  if (code === 2) console.error(line);
  else console.log(line);
  process.exit(code);
}
