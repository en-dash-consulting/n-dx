/**
 * Runs network-leak.fixture.js under the real harness setupFile, so
 * tests/e2e/hermetic-harness.test.js can show that a spawned CLI's fetch fails
 * the test that spawned it.
 */
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ["network-leak.fixture.js"],
    setupFiles: ["../../setup-hermetic-env.js"],
  },
});
