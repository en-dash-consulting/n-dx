/**
 * Runs the fixtures here under the real harness setupFile and globalSetup:
 * network-leak.fixture.js, so tests/e2e/hermetic-harness.test.js can show that
 * a spawned CLI's fetch fails the test that spawned it, and
 * worker-dirs.fixture.js, so tests/integration/hermetic-worker-dirs.test.js
 * can show a run removes its workers' temp directories. Pass a file filter to
 * run one.
 */
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ["*.fixture.js"],
    globalSetup: ["../../setup-hermetic-run.js"],
    setupFiles: ["../../setup-hermetic-env.js"],
  },
});
