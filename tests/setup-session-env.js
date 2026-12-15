/**
 * Vitest setupFile — hide the ambient Claude Code session from the test suite.
 *
 * WHY: `hench record` reads token usage from the current Claude Code session's
 * transcript, discovered through `CLAUDE_CODE_SESSION_ID`. Claude Code exports
 * that variable to every tool it runs — including `pnpm test`. So a suite run
 * from inside a Claude Code session picked up a real, ever-growing transcript,
 * and any test touching the record path asserted against live numbers:
 *
 *   expected 'claude-opus-5' to be 'claude-sonnet-4-6'
 *
 * The model came from the ambient session rather than from the config the test
 * had just written. Token counts would have been worse — they change between
 * runs, so the failure would have looked like a flake rather than an environment
 * leak. CI never sets the variable, so CI stayed green and only humans running
 * the suite inside Claude Code (or an agent doing the same) saw it.
 *
 * This is the same shape as tests/setup-color-env.js, for the same reason: an
 * ambient variable the production code is right to consult, and which a test must
 * therefore control rather than inherit. Tests that want the transcript path
 * exercise it explicitly with `--transcript=<fixture>`, which is deterministic;
 * tests that want the no-session path now get it reliably.
 *
 * WHY A setupFile RATHER THAN globalSetup: setupFiles run inside each worker
 * before that worker loads any test module, so the variable is gone before any
 * code can read it. globalSetup runs in a different process and would not affect
 * the workers' environment.
 *
 * `CLAUDE_CONFIG_DIR` is cleared alongside it: it relocates the transcript tree,
 * so leaving it set would point a fixture-driven lookup at a real one.
 */

// Codex-assisted tests must never discover the ambient production rollout.
delete process.env.CODEX_THREAD_ID;
delete process.env.CODEX_HOME;
delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.CLAUDE_CONFIG_DIR;

// `ndx work` marks its hench run with NDX_AGENT_RUN=1, and hench's test gate
// inherits it. `ndx migrate` refuses under it, so every e2e test that spawns
// `ndx migrate` would fail inside a gate while passing in CI. Tests that want
// the refusal set the variable on the spawn (tests/e2e/cli-agent-run-env.test.js).
delete process.env.NDX_AGENT_RUN;
// Managed child ownership must not suppress standalone assisted test fixtures.
delete process.env.NDX_MANAGED_USAGE;

// `packages/core/cli.js` exports NDX_CLI_PATH and hench's test gate inherits it.
// graview's planProductFace then asks that real CLI for the graview-face
// sidecar, is refused, and `serve` exits 2, so graview-app-trust.test.ts fails
// inside a gate while passing in CI. Tests that need the variable set it on
// their own spawn.
delete process.env.NDX_CLI_PATH;

// A machine may set NDX_VALIDATION_SLOTS in its shell profile to run several
// validations at once. Tests that hold the slot and expect the next run to wait
// would then find a free lane. Tests of lanes pass the value themselves.
delete process.env.NDX_VALIDATION_SLOTS;

// `rex init` (and so `ndx init`) gives a new project an empty v2 tree. Most
// fixtures init a project and then build a v1 PRD on it with `rex add epic`,
// so the suites keep v1 as their init default. Tests of the v2 default delete
// it from their spawn env (packages/rex/tests/e2e/cli-init.test.ts,
// tests/e2e/cli-init.test.js). See INIT_LAYOUT_ENV in
// packages/rex/src/cli/commands/init.ts.
process.env.NDX_INIT_LAYOUT = "v1";

// Creating or retitling an item whose title runs past ten words asks the
// project's light-tier model for a short title. Fixtures do that constantly,
// and on a developer's machine the vendor CLI is installed and logged in, so
// each would start a real model call. Tests of generation inject a completer
// (setShortTitleCompleterFactory), which this does not gate. See
// packages/rex/src/analyze/short-title-generate.ts.
process.env.NDX_TEST_NO_SHORT_TITLE_CALLS = "1";

// ---------------------------------------------------------------------------
// One git config for every fixture repository
// ---------------------------------------------------------------------------
//
// WHY: fixtures build real git repositories in temp dirs, and each one needs
// an identity so commits succeed, LF line endings so byte-exact assertions
// hold on Windows, and signing off so a developer's `commit.gpgsign=true`
// cannot fail every fixture commit. Before this file, each fixture set those
// per repository: `git init` followed by two to five `git config` spawns, in
// 38 test files plus the hench helper, inside beforeEach hooks that run per
// test. A git spawn is cheap on Linux and about ten times dearer on the
// Windows CI runner, which is where those thousands of spawns showed up as
// minutes (run 38193308009).
//
// Git reads `GIT_CONFIG_GLOBAL` in place of `~/.gitconfig` (git 2.32+), and
// the setting is inherited by every process this worker spawns — the test's
// own `git`, and the CLIs the e2e tests run, which spawn `git` in turn. So
// one file written here covers every fixture at once, and a fixture that sets
// a different identity at local level still wins, as local config always
// does. The system config is left in place: Git for Windows ships settings
// there (fscache, credential helper) that are not this file's business, and
// the one that matters, `core.autocrlf=true`, is overridden below.
//
// `core.hooksPath` points at an empty directory so a global hooks path on the
// developer's machine (husky-style installs, `core.hooksPath` in their own
// gitconfig) cannot run inside a fixture. No test installs a real hook; the
// ones that test hook failures mock the git boundary.
//
// `core.excludesFile` points at an empty file. Unset, git falls back to
// `$XDG_CONFIG_HOME/git/ignore` (`~/.config/git/ignore`) even with
// GIT_CONFIG_GLOBAL replaced, so a developer who ignores `.env` there hid the
// `.env` fixtures in tests/unit/git-preflight.test.js and hench's
// rollback.test.ts from `git status` while CI passed. `core.attributesFile`
// points at one too, for the same reason: unset, git reads
// `$XDG_CONFIG_HOME/git/attributes`, which can change line endings and diffs.
//
// Written only when the content differs, through a rename, so the thousands
// of worker processes a run forks do not each leave a file behind and do not
// race each other writing the same one. The file is named by a hash of its
// content: workers of one revision share it, and a worktree on another
// revision running with the same tmpdir writes its own file rather than
// replacing this one. Under one fixed name, main's config (no excludesFile)
// replaced this one mid-run and git-preflight.test.js lost its `?? .env`.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";

/** `gitconfig-<first 12 hex of sha256(content)>`: equal content, equal name. */
export function gitConfigFileName(content) {
  return `gitconfig-${createHash("sha256").update(content).digest("hex").slice(0, 12)}`;
}

/**
 * Write `content` to its content-named file in `dir` unless it is there
 * already, and return that file's path.
 */
export function writeSharedGitConfig(dir, content) {
  const path = join(dir, gitConfigFileName(content));
  let current = null;
  try {
    current = readFileSync(path, "utf-8");
  } catch {
    // Missing on the first worker of a fresh machine; written below.
  }
  if (current === content) return path;
  const staging = `${path}.${process.pid}.tmp`;
  writeFileSync(staging, content, "utf-8");
  try {
    renameSync(staging, path);
  } catch (err) {
    // Another worker renamed its identical copy in between; theirs is fine.
    // The staging file is this worker's own, and a failed rename leaves it
    // behind — one per worker per run, in a directory nothing else cleans.
    try {
      unlinkSync(staging);
    } catch {
      // Gone already, or never written; nothing to clean up.
    }
    if (!existsSync(path)) throw err;
  }
  return path;
}

/**
 * A per-user segment for the directory below.
 *
 * `tmpdir()` is one shared directory on Linux (`/tmp`). Without this the first
 * user to run a suite owns `ndx-test-git/`, and the next user's staging write
 * into it fails with EACCES before the rename is even reached — taking down
 * every worker's setup, not one test. macOS and Windows give each user their
 * own tmpdir, where the segment is simply redundant.
 *
 * `uid` is -1 on Windows, so the username is used there; `userInfo()` itself
 * throws when the user has no passwd entry (some containers), and the pid
 * keeps those runs working at the cost of a directory per run.
 */
function userSegment() {
  try {
    const { uid, username } = userInfo();
    if (uid >= 0) return String(uid);
    return username.replace(/[^A-Za-z0-9_-]/g, "_") || `pid-${process.pid}`;
  } catch {
    return `pid-${process.pid}`;
  }
}

const gitTestDir = join(tmpdir(), `ndx-test-git-${userSegment()}`);
const gitHooksDir = join(gitTestDir, "no-hooks");
const gitExcludesPath = join(gitTestDir, "no-excludes");
const gitAttributesPath = join(gitTestDir, "no-attributes");

// Forward slashes: git parses backslashes in config values as escapes.
const hooksPathValue = gitHooksDir.split("\\").join("/");
const excludesFileValue = gitExcludesPath.split("\\").join("/");
const attributesFileValue = gitAttributesPath.split("\\").join("/");
const gitConfigContent = [
  "# Written by tests/setup-session-env.js for every vitest worker. Safe to delete.",
  "[user]",
  "\tname = Test",
  "\temail = test@test.com",
  "[core]",
  "\tautocrlf = false",
  "\teol = lf",
  `\thooksPath = ${hooksPathValue}`,
  `\texcludesFile = ${excludesFileValue}`,
  `\tattributesFile = ${attributesFileValue}`,
  "[commit]",
  "\tgpgsign = false",
  "",
].join("\n");

mkdirSync(gitHooksDir, { recursive: true });
// Append mode creates each file without truncating a concurrent worker's copy.
writeFileSync(gitExcludesPath, "", { flag: "a" });
writeFileSync(gitAttributesPath, "", { flag: "a" });
process.env.GIT_CONFIG_GLOBAL = writeSharedGitConfig(gitTestDir, gitConfigContent);

// Git's command-line config scope and repository location, as listed by
// `git rev-parse --local-env-vars` (git 2.43), kept static so the setup spawns
// nothing. They outrank the global file above, so a host value leaks into
// every fixture and every CLI an e2e test spawns, and a location variable
// makes fixture commands act on another repository.
//
// Found: the Claude desktop Terminal panel exports
// GIT_CONFIG_PARAMETERS='safe.bareRepository=explicit' 'core.fsmonitor='.
// `ndx work` runs launched there inherit it, git refuses to discover a bare
// repository, and listWorktrees returns [] for one.
const GIT_LOCAL_ENV_VARS = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_CONFIG",
  "GIT_CONFIG_PARAMETERS",
  "GIT_CONFIG_COUNT",
  "GIT_OBJECT_DIRECTORY",
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_GRAFT_FILE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_REPLACE_REF_BASE",
  "GIT_PREFIX",
  "GIT_SHALLOW_FILE",
  "GIT_COMMON_DIR",
];
for (const name of GIT_LOCAL_ENV_VARS) delete process.env[name];
for (const name of Object.keys(process.env)) {
  if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(name)) delete process.env[name];
}
