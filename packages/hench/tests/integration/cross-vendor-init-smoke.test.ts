/**
 * Cross-vendor init-to-run smoke test.
 *
 * Validates that a fresh project can be initialized and that Codex is a
 * first-class execution surface by verifying:
 *
 *   1. `hench init` creates a valid config for both Claude and Codex
 *   2. Both vendor configs share the same schema, guard, and retry defaults
 *   3. The system prompt produced for each vendor contains the same identity,
 *      rules, and project info sections
 *   4. Codex policy flags compile correctly from the default config
 *   5. Token parsing handles both vendor response formats
 *   6. Error classification produces consistent results for both vendors
 *
 * This is a "cold start" test — it creates a fresh temp directory, runs
 * init, and verifies the contract without mocking. It does NOT spawn a
 * real Claude or Codex process (that would require credentials).
 *
 * @see packages/hench/tests/e2e/cli-init.test.ts — basic init coverage
 * @see docs/analysis/claude-codex-runtime-identity-discovery.md — contract spec
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execSync } from "node:child_process";

import { HenchConfigSchema } from "../../src/schema/validate.js";
import { DEFAULT_HENCH_CONFIG } from "../../src/schema/v1.js";
import type { HenchConfig } from "../../src/schema/v1.js";
import { buildSystemPrompt } from "../../src/agent/planning/prompt.js";
import type { TaskBriefProject } from "../../src/schema/v1.js";
import {
  DEFAULT_EXECUTION_POLICY,
  CANONICAL_PROMPT_SECTIONS,
  classifyVendorError,
  createPromptEnvelope,
  assemblePrompt,
} from "../../src/prd/llm-gateway.js";
import {
  compileCodexPolicyFlags,
} from "../../src/prd/llm-gateway.js";
import {
  parseApiTokenUsageWithDiagnostic,
  parseStreamTokenUsageWithDiagnostic,
  mapCodexUsageToTokenUsage,
} from "../../src/prd/llm-gateway.js";
import { removeTempDir } from "../../../../tests/temp-dir.mjs";

const CLI_PATH = join(import.meta.dirname, "../../dist/cli/index.js");

// ── Fresh project setup ───────────────────────────────────────────────────

describe("cross-vendor init-to-run smoke", () => {
  let projectDir: string;
  let henchConfig: HenchConfig;

  const project: TaskBriefProject = {
    name: "smoke-test-project",
    validateCommand: "npm run build",
    testCommand: "npm test",
  };

  beforeAll(async () => {
    projectDir = await mkdtemp(join(tmpdir(), "ndx-cross-vendor-smoke-"));
    execSync(`node ${CLI_PATH} init ${projectDir}`, { encoding: "utf-8" });

    const raw = await readFile(join(projectDir, ".hench", "config.json"), "utf-8");
    henchConfig = JSON.parse(raw);
  });

  afterAll(async () => {
    if (projectDir) {
      await removeTempDir(projectDir);
    }
  });

  // ── 1. Config validation ──────────────────────────────────────────────

  describe("fresh project config", () => {
    it("creates a valid hench config", () => {
      const result = HenchConfigSchema.safeParse(henchConfig);
      expect(result.success).toBe(true);
    });

    it("config matches DEFAULT_HENCH_CONFIG defaults", () => {
      expect(henchConfig).toEqual(DEFAULT_HENCH_CONFIG());
    });

    it("config is vendor-neutral (provider: cli works for both Claude and Codex)", () => {
      // The default config uses provider: "cli" which means either
      // `claude` or `codex` binary depending on llm.vendor setting.
      expect(henchConfig.provider).toBe("cli");
    });

    it("guard config applies identically to both vendors", () => {
      expect(henchConfig.guard).toBeDefined();
      expect(henchConfig.guard.blockedPaths).toContain(".hench/**");
      expect(henchConfig.guard.blockedPaths).toContain(".rex/**");
      expect(henchConfig.guard.blockedPaths).toContain(".git/**");
      expect(henchConfig.guard.allowedCommands.length).toBeGreaterThan(0);
      expect(henchConfig.guard.commandTimeout).toBeGreaterThan(0);
    });

    it("retry config applies identically to both vendors", () => {
      expect(henchConfig.retry).toBeDefined();
      expect(henchConfig.retry.maxRetries).toBeGreaterThanOrEqual(0);
      expect(henchConfig.retry.baseDelayMs).toBeGreaterThan(0);
      expect(henchConfig.retry.maxDelayMs).toBeGreaterThan(0);
    });
  });

  // ── 2. System prompt parity ───────────────────────────────────────────

  describe("system prompt parity", () => {
    it("CLI prompt includes vendor-neutral identity", () => {
      const cliConfig = { ...DEFAULT_HENCH_CONFIG(), provider: "cli" as const };
      const prompt = buildSystemPrompt(project, cliConfig);

      expect(prompt).toContain("Hench");
      expect(prompt).toContain("autonomous AI agent");
      expect(prompt).toContain("smoke-test-project");
    });

    it("API prompt includes vendor-neutral identity", () => {
      const apiConfig = { ...DEFAULT_HENCH_CONFIG(), provider: "api" as const };
      const prompt = buildSystemPrompt(project, apiConfig);

      expect(prompt).toContain("Hench");
      expect(prompt).toContain("autonomous AI agent");
      expect(prompt).toContain("smoke-test-project");
    });

    it("both providers include the same Rules section", () => {
      const cliPrompt = buildSystemPrompt(project, {
        ...DEFAULT_HENCH_CONFIG(),
        provider: "cli" as const,
      });
      const apiPrompt = buildSystemPrompt(project, {
        ...DEFAULT_HENCH_CONFIG(),
        provider: "api" as const,
      });

      // Core guidance present in both. Read-first and run-tests live in
      // `## Workflow` rather than `## Rules`: they are steps, and stating them
      // in both sections meant every run carried each instruction twice.
      expect(cliPrompt).toContain("read the code you are about to change");
      expect(apiPrompt).toContain("read the code you are about to change");
      expect(cliPrompt).toContain("minimal, focused changes");
      expect(apiPrompt).toContain("minimal, focused changes");
      expect(cliPrompt).toContain("Follow existing code patterns");
      expect(apiPrompt).toContain("Follow existing code patterns");
      expect(cliPrompt).toContain("Run validation/tests if configured");
      expect(apiPrompt).toContain("Run validation/tests if configured");
      expect(cliPrompt).toContain("commit message");
      expect(apiPrompt).toContain("commit message");
    });

    it("both providers include project commands", () => {
      const cliPrompt = buildSystemPrompt(project, {
        ...DEFAULT_HENCH_CONFIG(),
        provider: "cli" as const,
      });
      const apiPrompt = buildSystemPrompt(project, {
        ...DEFAULT_HENCH_CONFIG(),
        provider: "api" as const,
      });

      expect(cliPrompt).toContain("npm run build");
      expect(apiPrompt).toContain("npm run build");
      expect(cliPrompt).toContain("npm test");
      expect(apiPrompt).toContain("npm test");
    });

    it("both providers include Error Handling section", () => {
      const cliPrompt = buildSystemPrompt(project, {
        ...DEFAULT_HENCH_CONFIG(),
        provider: "cli" as const,
      });
      const apiPrompt = buildSystemPrompt(project, {
        ...DEFAULT_HENCH_CONFIG(),
        provider: "api" as const,
      });

      expect(cliPrompt).toContain("Error Handling");
      expect(apiPrompt).toContain("Error Handling");
      expect(cliPrompt).toContain("If tests fail");
      expect(apiPrompt).toContain("If tests fail");
    });
  });

  // ── 3. Prompt envelope round-trip ─────────────────────────────────────

  describe("prompt envelope round-trip", () => {
    it("canonical sections survive create → assemble round-trip", () => {
      const sections = CANONICAL_PROMPT_SECTIONS.map((name) => ({
        name,
        content: `Content for ${name}`,
      }));
      const envelope = createPromptEnvelope(sections);
      const { systemPrompt, taskPrompt } = assemblePrompt(envelope);

      // System sections go to systemPrompt
      expect(systemPrompt).toContain("Content for system");
      expect(systemPrompt).toContain("Content for workflow");

      // Task sections go to taskPrompt
      expect(taskPrompt).toContain("Content for brief");
      expect(taskPrompt).toContain("Content for files");
      expect(taskPrompt).toContain("Content for validation");
      expect(taskPrompt).toContain("Content for completion");
    });
  });

  // ── 4. Codex policy compilation from default config ───────────────────

  describe("Codex policy compilation", () => {
    it("default execution policy compiles to valid Codex flags", () => {
      const flags = compileCodexPolicyFlags(DEFAULT_EXECUTION_POLICY);

      // Neither of these is on the `codex exec` surface: --approval-policy
      // never was, and --full-auto was removed in codex-cli 0.147.0.
      expect(flags).not.toContain("--approval-policy");
      expect(flags).not.toContain("--full-auto");
      expect(flags).toEqual([
        "--sandbox", "workspace-write", "-c", "approval_policy=never",
        "--strict-config", "-c", 'sandbox_workspace_write={network_access=false,writable_roots=[],exclude_tmpdir_env_var=true,exclude_slash_tmp=true}',
        "-c", "shell_environment_policy.set.OPENAI_API_KEY=''",
        "-c", "shell_environment_policy.set.CODEX_API_KEY=''",
        "-c", "shell_environment_policy.set.CODEX_ACCESS_TOKEN=''",
      ]);
    });

    it("a resumed spawn re-applies the same policy as -c overrides, with no --sandbox", () => {
      const flags = compileCodexPolicyFlags(DEFAULT_EXECUTION_POLICY, { resume: true });
      expect(flags).toEqual([
        "-c", 'sandbox_mode="workspace-write"', "-c", 'approval_policy="never"',
        ...compileCodexPolicyFlags(DEFAULT_EXECUTION_POLICY).slice(4),
      ]);
      expect(flags).not.toContain("--sandbox");
    });

    it("leads with --sandbox so the sandbox is stated before anything else", () => {
      const flags = compileCodexPolicyFlags(DEFAULT_EXECUTION_POLICY);
      expect(flags.indexOf("--sandbox")).toBe(0);
    });
  });

  // ── 5. Token parsing cross-vendor ─────────────────────────────────────

  describe("token parsing cross-vendor", () => {
    const usage = { input_tokens: 1000, output_tokens: 250 };

    it("Claude API and Codex produce the same normalized usage", () => {
      const claudeResult = parseApiTokenUsageWithDiagnostic(usage);
      const codexResult = mapCodexUsageToTokenUsage({ usage });

      expect(claudeResult.usage.input).toBe(codexResult.usage.input);
      expect(claudeResult.usage.output).toBe(codexResult.usage.output);
    });

    it("Claude stream and Codex produce the same normalized usage", () => {
      const streamResult = parseStreamTokenUsageWithDiagnostic(usage);
      const codexResult = mapCodexUsageToTokenUsage({ usage });

      expect(streamResult.usage.input).toBe(codexResult.usage.input);
      expect(streamResult.usage.output).toBe(codexResult.usage.output);
    });

    it("missing usage produces unavailable diagnostic for both vendors", () => {
      const claudeResult = parseApiTokenUsageWithDiagnostic({});
      const codexResult = mapCodexUsageToTokenUsage({ status: "ok" });

      expect(claudeResult.diagnosticStatus).toBe("unavailable");
      expect(codexResult.diagnosticStatus).toBe("unavailable");
    });
  });

  // ── 6. Error classification cross-vendor ──────────────────────────────

  describe("error classification cross-vendor", () => {
    const vendorErrorPairs = [
      {
        name: "auth errors",
        claude: "Missing ANTHROPIC_API_KEY",
        codex: "Missing OPENAI_API_KEY",
        expected: "auth",
      },
      {
        name: "rate limit errors",
        claude: "rate limit exceeded",
        codex: "too many requests",
        expected: "rate_limit",
      },
      {
        name: "not found errors",
        claude: "claude: not found",
        codex: "codex: not found",
        expected: "not_found",
      },
      {
        name: "timeout errors",
        claude: "request timed out",
        codex: "codex exec timed out after 30000ms",
        expected: "timeout",
      },
    ] as const;

    for (const { name, claude, codex, expected } of vendorErrorPairs) {
      it(`${name} classify to the same category for both vendors`, () => {
        expect(classifyVendorError(new Error(claude))).toBe(expected);
        expect(classifyVendorError(new Error(codex))).toBe(expected);
      });
    }
  });
});
