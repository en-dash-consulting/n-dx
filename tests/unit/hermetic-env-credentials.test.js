/**
 * hermeticEnv() drops the vendor credentials and CLI-path overrides a worker
 * inherits from the developer's shell or a CI runner, and keeps a value the
 * test set itself (tests/hermetic-harness.mjs, AMBIENT_CREDENTIAL_VARS).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AMBIENT_CREDENTIAL_VARS, hermeticEnv } from "../hermetic-harness.mjs";

const REQUIRED = [
  "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_OAUTH_TOKEN", "OPENAI_API_KEY", "CODEX_API_KEY",
  "GEMINI_API_KEY", "GOOGLE_API_KEY", "GH_TOKEN", "GITHUB_TOKEN", "NPM_TOKEN", "CLAUDE_CLI_PATH",
  "NDX_CLI_PATH", "N_DX_CLI_PATH", "NDX_HUB_URL", "NDX_TOKEN_FILE",
];

describe("hermeticEnv and ambient credentials", () => {
  beforeEach(() => {
    for (const name of AMBIENT_CREDENTIAL_VARS) vi.stubEnv(name, `ambient-${name}`);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("covers every variable the review named", () => {
    expect(AMBIENT_CREDENTIAL_VARS).toEqual(expect.arrayContaining(REQUIRED));
  });

  it("drops each one the worker env carries", () => {
    const env = hermeticEnv();
    const leaked = AMBIENT_CREDENTIAL_VARS.filter((name) => Object.keys(env).some((key) => key.toUpperCase() === name));
    expect(leaked).toEqual([]);
  });

  it("drops them from a copy of the worker env the test extends", () => {
    const env = hermeticEnv({ ...process.env, UNRELATED: "kept" });
    expect(env.UNRELATED).toBe("kept");
    expect(AMBIENT_CREDENTIAL_VARS.filter((name) => env[name] !== undefined)).toEqual([]);
  });

  it("keeps a value the test set itself", () => {
    const own = Object.fromEntries(AMBIENT_CREDENTIAL_VARS.map((name) => [name, `test-${name}`]));
    const env = hermeticEnv({ ...process.env, ...own });
    for (const name of AMBIENT_CREDENTIAL_VARS) expect(env[name]).toBe(`test-${name}`);
  });

  it("keeps a test's empty value, which differs from the worker's", () => {
    expect(hermeticEnv({ ...process.env, GEMINI_API_KEY: "" }).GEMINI_API_KEY).toBe("");
  });
});
