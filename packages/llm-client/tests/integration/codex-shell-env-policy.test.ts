/**
 * What a command the Codex agent runs actually sees under the overrides
 * {@link codexShellEnvFlags} passes on every `codex exec`.
 *
 * `codex sandbox` runs a command under the same `shell_environment_policy`
 * an agent's command gets, built from the user's config plus `-c` overrides,
 * without reaching a model. So this runs the installed codex against a
 * throwaway `CODEX_HOME` whose config switches the default excludes off and
 * sets entries of its own, and checks the command's environment: each hidden
 * name empty, the user's other `set` entry still there.
 *
 * Skipped when codex is not installed, or when its sandbox cannot run a
 * command on this host (the probe says which); a skip checked nothing.
 * Verified on Windows (codex-cli 0.169.0, a bare `codex sandbox`); the
 * macOS and Linux subcommands (`macos`, `linux`) are assumed and were not
 * run here, so a wrong one shows up as a skip, not a pass.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CODEX_AGENT_HIDDEN_ENV, codexShellEnvFlags } from "../../src/codex-cli-provider.js";

/** `codex sandbox`'s form on this host: a bare command on Windows, a per-OS subcommand elsewhere. */
const SANDBOX_ARGS = process.platform === "win32" ? ["sandbox"] : ["sandbox", process.platform === "darwin" ? "macos" : "linux"];
const PLACEHOLDER = "placeholder-codex-probe-key";
const PROBE_NAMES = [...CODEX_AGENT_HIDDEN_ENV, "NDX_PROBE_USER_SET"];
const PRINT_ENV = `process.stdout.write(JSON.stringify(Object.fromEntries(${JSON.stringify(PROBE_NAMES)}.map((n) => [n, process.env[n] ?? null]))))`;

let codexHome: string;

/** The probe command's environment, as codex's sandbox built it, or the reason it could not run. */
function sandboxEnv(overrides: readonly string[]): Record<string, string | null> | string {
  const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: codexHome };
  for (const name of CODEX_AGENT_HIDDEN_ENV) env[name] = PLACEHOLDER;
  const r = spawnSync("codex", [...SANDBOX_ARGS, ...overrides, "--", process.execPath, "-e", PRINT_ENV], {
    cwd: codexHome,
    env,
    encoding: "utf-8",
    timeout: 60_000,
  });
  const line = (r.stdout ?? "").trim().split("\n").pop() ?? "";
  try {
    return JSON.parse(line) as Record<string, string | null>;
  } catch {
    return `codex ${SANDBOX_ARGS.join(" ")} exited ${r.status}: ${(r.stderr ?? "").trim().slice(0, 300)}`;
  }
}

const HAS_CODEX = spawnSync("codex", ["--version"], { stdio: "ignore" }).status === 0;

describe.skipIf(!HAS_CODEX)("codex shell_environment_policy under n-dx's overrides (installed CLI)", () => {
  let baseline: Record<string, string | null> | string;

  beforeAll(() => {
    codexHome = mkdtempSync(join(tmpdir(), "ndx-codex-env-"));
    // A user config that would let every key through: default excludes off,
    // plus a `set` entry of its own for a hidden name and for another name.
    writeFileSync(
      join(codexHome, "config.toml"),
      [
        "[shell_environment_policy]",
        "ignore_default_excludes = true",
        "",
        "[shell_environment_policy.set]",
        'NDX_PROBE_USER_SET = "kept"',
        'OPENAI_API_KEY = "user-set-value"',
        "",
      ].join("\n"),
    );
    baseline = sandboxEnv([]);
  }, 90_000);
  afterAll(() => {
    rmSync(codexHome, { recursive: true, force: true });
  });

  it("the user config alone passes the keys to the command (so the probe sees the policy)", (ctx) => {
    if (typeof baseline === "string") ctx.skip(baseline);
    const env = baseline as Record<string, string | null>;
    expect(env.OPENAI_API_KEY).toBe("user-set-value");
    expect(env.CODEX_API_KEY).toBe(PLACEHOLDER);
    expect(env.NDX_PROBE_USER_SET).toBe("kept");
  });

  it("each hidden name reaches the command empty, and the user's other set entry survives the dotted overrides", (ctx) => {
    if (typeof baseline === "string") ctx.skip(baseline);
    const env = sandboxEnv(codexShellEnvFlags());
    expect(typeof env, String(env)).toBe("object");
    const seen = env as Record<string, string | null>;
    for (const name of CODEX_AGENT_HIDDEN_ENV) expect(seen[name], name).toBe("");
    expect(seen.NDX_PROBE_USER_SET).toBe("kept");
  }, 90_000);
});
