import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTempDirSync } from "../temp-dir.mjs";

/**
 * The per-test coverage recorder (tests/per-test-coverage-provider.mjs) in the
 * two configurations that broke the review's first versions of it: jsdom
 * workers, and files sharing one non-isolated worker. The fixture lives inside
 * the repository on purpose — a recorder outside the root fails to load in
 * jsdom workers — and its third file spawns a CLI, for subprocess coverage.
 * A fourth, in an isolated project, fakes node:module, node:fs, node:path and
 * node:url; vitest re-imports the provider after that file's mocks, so the
 * recorder fails to load there if it imports a built-in the ordinary way.
 */

const ROOT = join(import.meta.dirname, "..", "..");
const FIXTURE = join(ROOT, "tests", "fixtures", "per-test-coverage");
const VITEST = join(ROOT, "node_modules", "vitest", "vitest.mjs");
const PROVIDER = join(ROOT, "tests", "per-test-coverage-provider.mjs");
/** Hang guardrail for the nested vitest run; it finishes in about a second. */
const FIXTURE_SPAWN_TIMEOUT_MS = 60_000;

const reports = mkdtempSync(join(tmpdir(), "ndx-per-test-coverage-"));
afterAll(() => removeTempDirSync(reports));

describe("per-test coverage recorder", () => {
  it("records each test file's covered lines in shared jsdom workers and spawned CLIs", () => {
    const result = spawnSync(
      process.execPath,
      [
        VITEST,
        "run",
        "--config",
        "vitest.config.mjs",
        "--coverage",
        "--coverage.provider=custom",
        `--coverage.customProviderModule=${PROVIDER}`,
        `--coverage.reportsDirectory=${reports}`,
      ],
      { cwd: FIXTURE, encoding: "utf-8", timeout: FIXTURE_SPAWN_TIMEOUT_MS, windowsHide: true },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);

    const perTest = JSON.parse(readFileSync(join(reports, "per-test.json"), "utf-8"));
    expect(perTest).toEqual({
      "add.fixture.js": { "src/math.js": [2] },
      "mul.fixture.js": { "src/math.js": [6] },
      // Line 5 is the branch the CLI's arguments do not take.
      "cli.fixture.js": { "src/cli.mjs": [1, 2, 3] },
      // Loads at all only because the provider modules take their built-ins
      // around the module runner, past this file's vi.mock fakes.
      "fake-builtins.fixture.js": { "src/math.js": [10] },
    });
    // The stock report is still written beside it.
    expect(Object.keys(JSON.parse(readFileSync(join(reports, "coverage-final.json"), "utf-8")))).toHaveLength(2);
  });
});
