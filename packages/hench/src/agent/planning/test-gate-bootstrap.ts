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

import type { RunRecord } from "../../schema/index.js";
import {
  probeTestCommand,
  TEST_ENTRY_POINTS,
  type TestCommandResolverOptions,
} from "../../tools/test-command-resolver.js";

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
}

/**
 * The reason to bootstrap this run, or undefined to gate it as usual.
 *
 * Only a completed bootstrap run counts as done: a failed one is rolled back,
 * so whatever suite it started was thrown away. A checkout whose test
 * commands repository trust withheld is never bootstrapped — its commands
 * exist, they are only not trusted yet.
 */
export async function planTestGateBootstrap(input: TestGateBootstrapInput): Promise<string | undefined> {
  if (!input.autonomous || input.gateSkipped || input.gateForced) return undefined;
  if (input.resolver.config?.repositoryTestCommandsWithheld) return undefined;
  if (input.runs.some((r) => r.testGateBootstrap && r.status === "completed")) return undefined;
  if (await probeTestCommand(input.resolver)) return undefined;
  return TEST_GATE_BOOTSTRAP_REASON;
}
