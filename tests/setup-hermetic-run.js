/**
 * Vitest globalSetup — one id per test run, and removal of that run's
 * per-worker temp directories (tests/hermetic-harness.mjs) when it ends.
 *
 * Workers name their `ndx-h-*`, `ndx-test-codex-*` and `ndx-test-home-*`
 * directories with the id this puts in NDX_TEST_RUN_ID before any worker
 * starts. A worker's own `exit` handler never runs under vitest, which stops
 * a fork worker with SIGTERM, so the teardown here removes them. It removes
 * only its own run's: a run started at the same time on the same TMPDIR has
 * another id.
 *
 * Every suite loads it (`tests/e2e/hermetic-harness.test.js` fails a config
 * that does not). A config whose projects inherit it runs it once per
 * project in the same process; they share one id, and the last teardown
 * removes the directories. A vitest run a test starts is another process and
 * gets an id of its own.
 *
 * @see TESTING.md#hermetic-harness
 */
import { randomBytes } from "node:crypto";
import { RUN_ID_ENV, removeRunDirs } from "./hermetic-harness.mjs";

const RUN = Symbol.for("n-dx.test-hermetic-run");

export default function setup() {
  globalThis[RUN] ??= { id: randomBytes(6).toString("hex"), users: 0, previous: process.env[RUN_ID_ENV] };
  const run = globalThis[RUN];
  run.users += 1;
  process.env[RUN_ID_ENV] = run.id;

  return function teardown() {
    run.users -= 1;
    if (run.users > 0) return;
    removeRunDirs(run.id);
    if (run.previous === undefined) delete process.env[RUN_ID_ENV];
    else process.env[RUN_ID_ENV] = run.previous;
    delete globalThis[RUN];
  };
}
