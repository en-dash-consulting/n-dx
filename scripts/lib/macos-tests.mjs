/**
 * What CI's one macOS job (`Tests (macOS)`) runs: `node scripts/run-all-tests.mjs macos`.
 *
 * A 2026-12-23 audit of the CI logs found that all 2,260 test files run on
 * Linux, macOS and Windows, and only twelve individual tests run on a Mac
 * alone. So the Mac job runs only the files a Mac can break: platform
 * conditions on darwin, the seatbelt sandbox, process trees, signals, file
 * locks and permissions, the hub, spawned CLIs.
 *
 * Keyed by suite label (as run-all-tests.mjs accepts it). A value is `true`
 * for the whole suite, or a list of paths relative to the suite's directory
 * (the repository root for `root`, `packages/<label>` otherwise):
 *   - ending in `/`: every test file under that directory, so a new test there
 *     is included without an edit;
 *   - ending in `*`: every test file in that directory whose name starts with
 *     the text before the `*`;
 *   - anything else: one exact file.
 *
 * tests/integration/macos-tests.test.js fails when a listed path matches no test
 * file, and when a test file with a Mac condition is neither listed nor
 * exempted there.
 */

import { readdirSync, statSync } from "node:fs";
import { join, posix } from "node:path";

/** The run-all-tests.mjs label that runs this list. Never part of `all`, `packages` or `affected`. */
export const MACOS_LABEL = "macos";

/** A test file as vitest collects it in this repository. */
export const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

const ts = (dir, names) => names.map((n) => `${dir}/${n}.test.ts`);
const js = (dir, names) => names.map((n) => `${dir}/${n}.test.js`);

/** @type {Record<string, true | string[]>} */
export const MACOS_TESTS = {
  root: [
    ...js("tests/e2e", [
      "assistant-integration", "cli-child-cleanup", "cli-ci-child-cleanup", "cli-dev", "cli-hub-update-stop",
      "cli-orphan-cleanup", "cli-start", "cli-start-auth-token", "cli-start-hub", "cli-start-hub-auth-mode",
      "cli-start-stale-hub", "cli-start-two-projects", "cli-web", "hermetic-harness", "mcp-json-tracked",
      "mcp-registration", "mcp-transport", "mcp-transport-hub", "pair-programming-timeout-tree-kill", "run-liveness-parity",
      "stop-orphan-children", "validation-slot-parity", "work-interrupt",
    ]),
    ...js("tests/integration", [
      "claude-config-validation", "exec-interrupt-forwarding", "hermetic-worker-dirs", "late-arrival-child-cleanup",
      "run-all-tests-selection", "scheduler-startup", "terminate-tree-liveness",
    ]),
    ...js("tests/unit", [
      "build-exe", "child-lifecycle", "claude-discovery", "claude-discovery-hench-migration",
      "claude-discovery-tracked-local", "claude-mcp-pinned-registration", "claude-mcp-scope-flag", "cli-log",
      "cli-smoke-parity", "codex-hub-read-boundary", "desktop-release-workflow", "extension-discovery",
      "file-permissions", "source-build", "tree-kill-parity", "validation-bench", "web-hub-mode",
      "web-port-occupant",
    ]),
  ],
  "llm-client": true,
  rex: [
    ...ts("tests/e2e", ["add-stdin-hang", "cli-migrate-plan"]),
    ...ts("tests/unit/store", ["atomic-write", "file-lock", "file-lock-publication", "file-lock-stale-contention"]),
  ],
  sourcevision: [
    "tests/e2e/cli-serve.test.ts",
    ...ts("tests/unit/analyzers", ["rex-cli", "workspace", "workspace-aggregate", "workspace-crossings", "workspace-crossing-sources"]),
    ...ts("tests/unit/cli", ["git-credential-helper", "workspace", "workspace-discover"]),
    "tests/unit/schema/validate.test.ts",
  ],
  desktop: true,
  hench: [
    "tests/unit/guard/",
    "tests/unit/process/",
    ...ts("tests/e2e", ["validation-slot-crash", "validation-slot-sandbox"]),
    ...ts("tests/unit/tools", [
      "git", "dispatch-memory", "test-gate-failure-digest", "test-gate-first-failure", "test-gate-template",
      "test-gate-tree-kill-warning",
    ]),
    ...ts("tests/integration", [
      "claude-api-completion-slot-abort", "commit-look-hooks", "keep-unsaved-clean-up", "keep-unsaved-stop", "livelock-cli-spawn",
      "local-tool-loop", "plan-queue-worktrees", "protected-config-backstop", "session-bounds-spawn", "test-gate", "test-gate-flaky-rerun",
      "test-gate-inconclusive", "test-gate-kill-tree", "test-gate-message-diagnostics", "test-gate-template",
      "test-gate-timeout-config", "validation-gate-outcomes", "validation-slot-lookup-timeout",
    ]),
    ...ts("tests/unit/agent", ["claude-cli-adapter", "codex-cli-adapter", "shared-lifecycle"]),
    ...ts("tests/unit/agent/lifecycle", ["commit-msg-watcher", "commit-msg-watcher-options", "commit-msg-watcher-watch-failure"]),
    "tests/unit/cli/run-resolve-shell-word.test.ts",
    "tests/unit/cli/commands/check-runs.test.ts",
  ],
  web: [
    "tests/unit/hub/",
    "tests/integration/hub-*",
    ...ts("tests/integration", [
      "app-build-processes", "app-read-call", "codex-hub-candidate", "live-analyze-route", "live-route",
      "run-liveness-worktrees", "run-reconcile-worktrees", "seam-register-scheduler", "server-teardown-children",
    ]),
    "tests/integration/helpers/stand-in-liveness.test.ts",
    ...ts("tests/integration/server", ["routes-hench-memory", "run-slot", "workspaces-failed-look"]),
    ...ts("tests/unit/helpers", ["manual-dashboard-cleanup", "stop-dashboard-and-wait"]),
    ...ts("tests/unit/server", ["memory-leak-fixes", "run-liveness", "run-staleness", "sandbox-gate"]),
  ],
};

/** A suite's directory, relative to the repository root ("" for root). */
export function suiteDir(label) {
  return label === "root" ? "" : `packages/${label}`;
}

/** Whether `rel` (relative to its suite's directory, forward slashes) is matched by `entry`. */
export function entryMatches(entry, rel) {
  if (entry.endsWith("/")) return rel.startsWith(entry);
  if (entry.endsWith("*")) {
    const prefix = entry.slice(0, -1);
    return rel.startsWith(prefix) && !rel.slice(prefix.length).includes("/");
  }
  return rel === entry;
}

/** Whether a repository-relative test file (forward slashes) is on the list. Pure. */
export function isMacosTest(repoPath, list = MACOS_TESTS) {
  const pkg = /^packages\/([^/]+)\/(.+)$/.exec(repoPath);
  const [label, rel] = pkg ? [pkg[1], pkg[2]] : ["root", repoPath];
  const entries = list[label];
  if (entries === undefined || !TEST_FILE.test(repoPath)) return false;
  return entries === true || entries.some((e) => entryMatches(e, rel));
}

/** Every test file under `dir` (absolute), as paths relative to `base` with forward slashes. */
export function testFilesUnder(base, dir) {
  const abs = join(base, dir);
  let names;
  try {
    if (!statSync(abs).isDirectory()) return [];
    names = readdirSync(abs, { recursive: true });
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  return names
    .map((n) => posix.join(dir, String(n).split("\\").join("/")))
    .filter((p) => TEST_FILE.test(p) && !p.split("/").includes("node_modules"))
    .sort();
}

/**
 * The test files the list selects in one suite, relative to the suite's
 * directory; null for a whole suite. Root reads only tests/, the directory its
 * vitest config collects.
 */
export function macosSuiteFiles(repoRoot, label, list = MACOS_TESTS) {
  const entries = list[label];
  if (entries === true) return null;
  const base = join(repoRoot, suiteDir(label));
  const files = new Set();
  for (const entry of entries) {
    const dir = entry.endsWith("/") ? entry : posix.dirname(entry);
    for (const rel of testFilesUnder(base, dir)) if (entryMatches(entry, rel)) files.add(rel);
  }
  return [...files].sort();
}
