/**
 * A test that passes on its own assertions while the CLI it spawns tries to
 * reach the network. The harness setupFile must fail it, naming the URL.
 * Run only by tests/e2e/hermetic-harness.test.js.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { it, expect } from "vitest";
import { hermeticEnv } from "../../hermetic-harness.mjs";

export const LEAKED_URL = "https://registry.npmjs.org/@n-dx/hermetic-probe";

it("spawns a CLI that fetches without opting in", () => {
  const out = execFileSync(process.execPath, [join(import.meta.dirname, "report-env.mjs")], {
    encoding: "utf-8",
    env: hermeticEnv({ ...process.env, PROBE_FETCH: LEAKED_URL }),
  });
  expect(JSON.parse(out).fetch.error).toContain("fetch recorder");
});
