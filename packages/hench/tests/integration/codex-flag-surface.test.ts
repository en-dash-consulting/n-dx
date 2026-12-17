/**
 * Every flag we hand `codex` must exist on the subcommand we hand it to.
 *
 * The codex arg surface has now drifted underneath this repo twice. Most
 * recently, codex-cli 0.147.0 removed `--full-auto` from `codex exec` while
 * `compileCodexPolicyFlags` kept emitting it for the autonomous default
 * (`workspace-write` + `never`), so every unattended codex spawn died on
 * argument parsing before reaching the model — silently, as far as the test
 * suite was concerned, because every test asserted our flags against our own
 * expectations rather than against the CLI.
 *
 * This test closes that loop: it scrapes `--help` from the *installed* codex
 * and asserts that each flag we emit is one that binary accepts. It fails when
 * codex changes, which is the whole point — a unit test on the compiler can
 * only catch us changing our minds.
 *
 * Skipped when codex is not installed (CI, most contributor machines). A
 * skipped drift check is honest; a passing one that checked nothing is not.
 *
 * @see packages/llm-client/src/codex-cli-provider.ts — compileCodexPolicyFlags
 * @see packages/hench/src/agent/lifecycle/adapters/codex-cli-adapter.ts
 */

import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RM_RETRY } from "../helpers/index.js";
import { codexCliAdapter } from "../../src/agent/lifecycle/adapters/codex-cli-adapter.js";
import {
  assertCodexScratchEnvironment,
  compileCodexPolicyFlags,
  createPromptEnvelope,
  DEFAULT_EXECUTION_POLICY,
} from "../../src/prd/llm-gateway.js";
import type {
  ApprovalPolicy,
  ExecutionPolicy,
  PromptSection,
  PromptSectionName,
  SandboxMode,
} from "../../src/prd/llm-gateway.js";

/** Is codex on PATH? */
function codexAvailable(): boolean {
  const probe = spawnSync("codex", ["--version"], { stdio: "ignore" });
  return probe.status === 0;
}

const HAS_CODEX = codexAvailable();

/** `codex <subcommand> --help`, or "" when it cannot be read. */
function helpText(subcommand: string[]): string {
  try {
    return execFileSync("codex", [...subcommand, "--help"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return "";
  }
}

/**
 * Flag tokens from an argv array — the things `--help` can be checked for.
 * Values are skipped: `-c approval_policy=never` is the `-c` flag plus a
 * config expression, and only `-c` appears in help.
 */
function flagsIn(args: readonly string[]): string[] {
  return args.filter((a) => a.startsWith("-") && a !== "-");
}

/**
 * Does this help text document `flag`? Matched at a word boundary so `-s`
 * does not match inside `--sandbox` or `--skip-git-repo-check`.
 */
function documents(help: string, flag: string): boolean {
  const escaped = flag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[\\s,])${escaped}([\\s,=<\\[]|$)`, "m").test(help);
}

const envelope = createPromptEnvelope([
  { name: "system" as PromptSectionName, content: "sys" } as PromptSection,
  { name: "brief" as PromptSectionName, content: "task" } as PromptSection,
]);

/**
 * Every policy the types permit, not a hand-picked sample.
 *
 * `ndx work` only ever uses the default (`workspace-write` + `never`) —
 * `cli-loop.ts` overrides `allowedCommands` and leaves sandbox and approvals
 * alone — so the default alone would cover today's normal flow. Enumerating
 * the full cross product costs four extra probes and means a future config
 * surface, flag, or default change cannot reach a combination this test has
 * never sent to codex.
 *
 * Adding a `SandboxMode` or `ApprovalPolicy` variant widens this automatically.
 */
const SANDBOXES: SandboxMode[] = ["read-only", "workspace-write", "danger-full-access"];
const APPROVALS: ApprovalPolicy[] = ["on-request", "never"];

const POLICIES: Array<[string, ExecutionPolicy]> = SANDBOXES.flatMap((sandbox) =>
  APPROVALS.map((approvals): [string, ExecutionPolicy] => [
    sandbox === DEFAULT_EXECUTION_POLICY.sandbox && approvals === DEFAULT_EXECUTION_POLICY.approvals
      ? `${sandbox} + ${approvals} (the ndx work default)`
      : `${sandbox} + ${approvals}`,
    { ...DEFAULT_EXECUTION_POLICY, sandbox, approvals,
      networkAccess: sandbox === "danger-full-access",
      writableRoots: sandbox === "danger-full-access" ? [] : ["."] },
  ]),
);

describe.skipIf(!HAS_CODEX)("codex flag surface (installed CLI)", () => {
  it("checks native temp filters and reports exec-only selector incompatibility before model work", async () => {
    const root = await mkdtemp(join(tmpdir(), "codex-config-test-"));
    try {
      const home = join(root, "home"), scratchDir = join(root, "scratch");
      await mkdir(home);
      await mkdir(scratchDir);
      const env = { ...process.env, HOME: home, CODEX_HOME: home, USERPROFILE: home,
        OPENAI_API_KEY: undefined, CODEX_API_KEY: undefined, CODEX_ACCESS_TOKEN: undefined,
        TMPDIR: scratchDir, TMP: scratchDir, TEMP: scratchDir };
      const check = (extra: string[] = []) => assertCodexScratchEnvironment({
        binary: "codex", cwd: root, env, scratchDir,
        args: ["exec", ...extra, ...compileCodexPolicyFlags(DEFAULT_EXECUTION_POLICY, { scratchDir }), "-"],
      });
      await check();
      await writeFile(join(home, "config.toml"), '[shell_environment_policy]\ninclude_only = ["PATH"]\n');
      await expect(check()).rejects.toThrow(/include_only.*TMPDIR.*TMP.*TEMP/);
      if (documents(helpText(["app-server"]), "--ignore-user-config")) {
        await check(["--ignore-user-config"]);
      } else {
        await expect(check(["--ignore-user-config"])).rejects.toThrow(/app-server rejects --ignore-user-config/);
      }
    } finally {
      // The check kills codex's tree before it returns, but Windows closes a
      // killed process's handles a moment later (measured: up to ~400 ms), so
      // an immediate rmdir of its CODEX_HOME fails with EBUSY.
      await rm(root, { recursive: true, force: true, ...RM_RETRY });
    }
  });

  it("reports which codex it checked", () => {
    const version = execFileSync("codex", ["--version"], { encoding: "utf-8" }).trim();
    // Not an assertion about the version — a record of what the run verified.
    expect(version.length).toBeGreaterThan(0);
  });

  describe("codex exec accepts every flag a fresh spawn emits", () => {
    for (const [label, policy] of POLICIES) {
      it(label, () => {
        const help = helpText(["exec"]);
        expect(help.length).toBeGreaterThan(0);

        const config = codexCliAdapter.buildSpawnConfig(envelope, policy, {});
        expect(config.args[0]).toBe("exec");

        const unsupported = flagsIn(config.args).filter((f) => !documents(help, f));
        expect(
          unsupported,
          `codex exec does not accept: ${unsupported.join(", ")}. ` +
            `The installed CLI's arg surface has changed — update ` +
            `compileCodexPolicyFlags / codexCliAdapter to match it.`,
        ).toEqual([]);
      });
    }
  });

  it("codex exec resume accepts every flag a resumed spawn emits", () => {
    const help = helpText(["exec", "resume"]);
    expect(help.length).toBeGreaterThan(0);

    const config = codexCliAdapter.buildSpawnConfig(envelope, DEFAULT_EXECUTION_POLICY, {
      resumeSessionId: "01a05958-2931-73f1-9aba-38fa915bb8df",
      model: "gpt-5-codex",
    });

    const unsupported = flagsIn(config.args).filter((f) => !documents(help, f));
    expect(
      unsupported,
      `codex exec resume does not accept: ${unsupported.join(", ")}. ` +
        `Note resume has a narrower surface than exec — it takes neither ` +
        `-s/--sandbox nor --approve-for-me.`,
    ).toEqual([]);
  });

  it("the policy compiler alone emits nothing codex exec rejects", () => {
    const help = helpText(["exec"]);
    expect(help.length).toBeGreaterThan(0);

    for (const [label, policy] of POLICIES) {
      const unsupported = flagsIn(compileCodexPolicyFlags(policy)).filter(
        (f) => !documents(help, f),
      );
      expect(unsupported, `${label} emitted unsupported: ${unsupported.join(", ")}`).toEqual([]);
    }
  });

  // `--help` documents flags, not the values a `-c key=value` expression may
  // carry, so the checks above cannot see a wrong config *value*. That blind
  // spot is not hypothetical: `mapApprovalToCodexFlag` returned "default" and
  // "full-auto" — flag names, not `approval_policy` variants — and codex
  // rejects both. `--strict-config` makes the CLI adjudicate: it validates
  // every `-c` override and exits before reading a prompt, so this costs one
  // process and never reaches the model.
  it("codex accepts every -c override the compiler emits, value included", () => {
    for (const [label, policy] of POLICIES) {
      // The resume form states the sandbox as a `-c sandbox_mode=` value too.
      const args = [...compileCodexPolicyFlags(policy), ...compileCodexPolicyFlags(policy, { resume: true })];
      const overrides = args.filter((a, i) => args[i - 1] === "-c");

      for (const override of overrides) {
        const probe = spawnSync("codex", ["exec", "--strict-config", "-c", override], {
          encoding: "utf-8",
          stdio: ["ignore", "pipe", "pipe"],
        });
        const output = `${probe.stdout ?? ""}${probe.stderr ?? ""}`;

        expect(
          output,
          `${label}: codex rejected "-c ${override}". Its own message names the ` +
            `accepted variants — map n-dx's policy onto one of those.`,
        ).not.toMatch(/unknown (variant|configuration field)/);
      }
    }
  });

  it("--full-auto is gone from codex exec — the flag this test was written for", () => {
    // Pins the specific regression. If a future codex restores --full-auto
    // this fails, and the mapping can be reconsidered deliberately rather
    // than by accident.
    expect(documents(helpText(["exec"]), "--full-auto")).toBe(false);
  });
});

describe("codex flag surface (availability)", () => {
  it("states whether the drift check actually ran", () => {
    // Always-running marker so a fully skipped file is visible in output
    // rather than looking like the checks passed.
    expect(typeof HAS_CODEX).toBe("boolean");
  });
});
