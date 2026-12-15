/**
 * Test-gate bootstrap — the first autonomous run on a project with no test
 * command skips the gate and builds a test suite instead of failing.
 *
 * A greenfield project has no test command until someone writes one, so the
 * mandatory gate would fail every autonomous run on it, including runs whose
 * work succeeded. The first such run is told to set up a suite and runs
 * without the gate; every later run is gated as usual and, if there is still
 * no command, its run diagnosis recommends a PRD item for one
 * (agent/analysis/run-verdict.ts).
 *
 * @module hench/agent/planning/test-gate-bootstrap
 */

import { exec } from "../../process/exec.js";
import type { RunRecord } from "../../schema/index.js";
import {
  probeTestCommand,
  TEST_ENTRY_POINTS,
  type TestCommandResolverOptions,
} from "../../tools/test-command-resolver.js";

/**
 * The trailer on every commit a bootstrap run makes (lifecycle/shared.ts,
 * `buildRunTrailers`). Run history is gitignored, so this is the record that
 * reaches a fresh clone, a new worktree or a CI runner.
 */
export const TEST_GATE_BOOTSTRAP_TRAILER = "N-DX-Test-Gate: bootstrap";

/** Written to `run.testGate.skipReason` on a bootstrap run. */
export const TEST_GATE_BOOTSTRAP_REASON =
  "bootstrap: no test command is configured or detectable, so this first run skips the gate and sets up a test suite";

/**
 * Appended to the brief's context section on a bootstrap run. It names only
 * the entry points auto-detection finds: a suite behind any other (`./gradlew
 * test`) would end bootstrapping and leave every later run without a command.
 */
export const TEST_GATE_BOOTSTRAP_BRIEF = [
  "The test gate found no test command in this project, so the full test suite gate is skipped for this run only.",
  "Besides the task, make the project's tests runnable by the gate from now on:",
  "- the gate only finds tests through one of these, checked in this order:",
  ...TEST_ENTRY_POINTS.map((e) => `  - ${e.marker} → \`${e.command}\``),
  "- for any other stack, add a Makefile `validate` target that runs the tests;",
  "- if the project already has tests, wire them to one of the above rather than adding a second suite;",
  "- otherwise add a test runner suited to the project's language and tooling;",
  "- write at least one meaningful test for the code this task touches, and make sure it passes.",
  "Later runs are gated on this suite.",
].join("\n");

export interface TestGateBootstrapInput {
  resolver: TestCommandResolverOptions;
  /** The project's run history; a completed bootstrap run among it ends bootstrapping. */
  runs: readonly RunRecord[];
  autonomous: boolean;
  /** The gate is already off for this run (`--skip-test-gate`, config or the task). */
  gateSkipped: boolean;
  /** The gate was forced on: `--no-skip-test-gate`, an explicit `hench.skipFullTestGate: false`, or the task saved `skipTestGate: false`. */
  gateForced: boolean;
  /** Told why no bootstrap was planned when git history could not be read. */
  warn?: (message: string) => void;
}

const GIT_TIMEOUT_MS = 10_000;

type BootstrapCommit = { found: boolean } | { error: string };

/**
 * Whether HEAD's history holds a bootstrap commit. Not a repository, or one
 * with no commits yet: nothing to find. `--grep` matches any line of the
 * message, so a squash merge that keeps the original messages in its body
 * still counts.
 */
async function findBootstrapCommit(projectDir: string): Promise<BootstrapCommit> {
  const git = (args: string[]) => exec("git", args, { cwd: projectDir, timeout: GIT_TIMEOUT_MS });
  const describe = (r: Awaited<ReturnType<typeof git>>) =>
    r.error?.message ?? (r.stderr.trim() || `exit ${r.exitCode}`);

  const inside = await git(["rev-parse", "--is-inside-work-tree"]);
  if (!inside.launched || inside.exitCode === null) return { error: describe(inside) };
  if (inside.exitCode !== 0 || inside.stdout.trim() !== "true") return { found: false };

  const head = await git(["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (!head.launched || head.exitCode === null) return { error: describe(head) };
  if (head.exitCode !== 0) return { found: false };

  const pattern = `^${TEST_GATE_BOOTSTRAP_TRAILER}$`;
  const log = await git(["log", "-n", "1", "--format=%H", `--grep=${pattern}`, "HEAD"]);
  if (log.exitCode !== 0) return { error: describe(log) };
  return { found: log.stdout.trim() !== "" };
}

/**
 * The reason to bootstrap this run, or undefined to gate it as usual.
 *
 * A project is bootstrapped once: a completed bootstrap run in this
 * checkout's history, or a commit carrying {@link TEST_GATE_BOOTSTRAP_TRAILER}
 * in HEAD's, ends it. A failed run is rolled back, taking its commits and
 * whatever suite it started with it. A checkout whose test commands
 * repository trust withheld is never bootstrapped — its commands exist, they
 * are only not trusted yet. Git history that cannot be read means no
 * bootstrap, with a warning: an unknown answer must not skip the gate.
 */
export async function planTestGateBootstrap(input: TestGateBootstrapInput): Promise<string | undefined> {
  if (!input.autonomous || input.gateSkipped || input.gateForced) return undefined;
  if (input.resolver.config?.repositoryTestCommandsWithheld) return undefined;
  if (input.runs.some((r) => r.testGateBootstrap && r.status === "completed")) return undefined;
  if (await probeTestCommand(input.resolver)) return undefined;
  const commit = await findBootstrapCommit(input.resolver.projectDir);
  if ("error" in commit) {
    input.warn?.(`Test gate: no bootstrap, because git history could not be read to check for an earlier one (${commit.error}).`);
    return undefined;
  }
  if (commit.found) return undefined;
  return TEST_GATE_BOOTSTRAP_REASON;
}
