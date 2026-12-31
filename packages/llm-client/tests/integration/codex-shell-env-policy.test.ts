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
 * Verified on Windows (codex-cli 0.169.0). The form is read from the
 * installed codex's `sandbox --help` (see {@link sandboxArgs}), not assumed
 * per OS: a wrong guess would skip on macOS and Linux and check nothing.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CODEX_AGENT_HIDDEN_ENV, codexShellEnvFlags } from "../../src/codex-cli-provider.js";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

/** Older codex's per-OS `codex sandbox` subcommands, by name and alias. */
const LEGACY_SANDBOX_SUBCOMMANDS: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  darwin: ["macos", "seatbelt"],
  linux: ["linux", "landlock"],
  win32: ["windows"],
};

/**
 * `codex sandbox`'s form for this codex on `platform`, from its `sandbox
 * --help`. Current codex runs the host's sandbox from a bare `codex sandbox
 * [COMMAND]...` on every OS (its only subcommand is `uninstall`); older codex
 * took a per-OS subcommand, used here only when the help lists one. A bare
 * form under an old codex, or a subcommand under a new one, runs the wrong
 * command and fails, so the probe would skip.
 */
function sandboxArgs(help: string, platform: NodeJS.Platform): string[] {
  const commands = /^Commands:\n((?:[ \t]+\S.*\n?)*)/m.exec(help.replace(/\r\n/g, "\n"))?.[1] ?? "";
  const listed = new Set(commands.split("\n").map((line) => /^\s+([\w-]+)/.exec(line)?.[1]).filter(Boolean));
  const legacy = (LEGACY_SANDBOX_SUBCOMMANDS[platform] ?? []).find((name) => listed.has(name));
  return legacy ? ["sandbox", legacy] : ["sandbox"];
}

const HAS_CODEX = spawnSync("codex", ["--version"], { stdio: "ignore" }).status === 0;
const SANDBOX_ARGS = HAS_CODEX
  ? sandboxArgs(spawnSync("codex", ["sandbox", "--help"], { encoding: "utf-8" }).stdout ?? "", process.platform)
  : ["sandbox"];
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

describe("codex sandbox's form, from its help", () => {
  // codex-cli 0.169.0's `codex sandbox --help`, trimmed: the host sandbox runs bare.
  const current = [
    "Run commands within a Codex-provided sandbox",
    "",
    "Usage: codex sandbox [OPTIONS] [COMMAND]... [COMMAND]",
    "",
    "Commands:",
    "  uninstall  Remove the legacy Windows sandbox's machine-wide accounts and network rules",
    "  help       Print this message or the help of the given subcommand(s)",
    "",
    "Arguments:",
    "  [COMMAND]...",
    "          Full command args to run under the host sandbox",
    "",
  ].join("\r\n");
  // An older codex with a subcommand per OS.
  const legacy = [
    "Usage: codex sandbox <COMMAND>",
    "",
    "Commands:",
    "  macos    Run a command under Seatbelt (macOS only) [aliases: seatbelt]",
    "  linux    Run a command under Landlock+seccomp (Linux only) [aliases: landlock]",
    "  windows  Run a command under Windows restricted token (Windows only)",
    "  help     Print this message or the help of the given subcommand(s)",
    "",
  ].join("\n");

  it.each(["darwin", "linux", "win32"] as const)("current codex runs bare on %s", (platform) => {
    expect(sandboxArgs(current, platform)).toEqual(["sandbox"]);
  });

  it("older codex takes the host's subcommand", () => {
    expect(sandboxArgs(legacy, "darwin")).toEqual(["sandbox", "macos"]);
    expect(sandboxArgs(legacy, "linux")).toEqual(["sandbox", "linux"]);
    expect(sandboxArgs(legacy, "win32")).toEqual(["sandbox", "windows"]);
  });
});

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
    removeTempDirSync(codexHome);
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
