/**
 * Vitest setupFile — the hermetic harness (tests/hermetic-harness.mjs).
 *
 * Applies the worker environment before any test module loads (setupFiles run
 * inside each worker; globalSetup runs in another process and could not), and
 * fails a test whose harness-built children tried to reach the network,
 * naming each URL. A test that needs the network opts in on its own spawn:
 * `hermeticEnv(env, { network: true })`, or `harness: { network: true }` on
 * the e2e `run*` helpers.
 *
 * @see TESTING.md#hermetic-harness
 */
import { afterEach } from "vitest";
import { installWorkerEnv, takeFetchedUrls } from "./hermetic-harness.mjs";

installWorkerEnv();

afterEach(() => {
  const urls = takeFetchedUrls();
  if (urls.length > 0) {
    throw new Error(
      "A spawned CLI tried to reach the network, which the hermetic harness refuses:\n" +
        urls.map((url) => `  ${url}`).join("\n") +
        "\nOpt the spawn in with { network: true } if the test needs it (TESTING.md#hermetic-harness).",
    );
  }
});
