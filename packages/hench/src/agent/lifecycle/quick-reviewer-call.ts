/**
 * One quick reviewer's model call: a first reviewer's, or the check of the fix.
 *
 * A quick review is a single `provider.complete()` call, not an agent
 * session. The vendor CLI leaves its tools, the project's settings and its
 * MCP servers on unless told otherwise, so the Claude call turns each off and
 * the Codex call runs in its read-only sandbox. Either runs in an empty
 * temporary folder, so nothing of the project is in reach, with the run's
 * trust-checked environment (`resolveSessionCliEnv`), interrupt and session
 * time limit.
 *
 * As in the trials, Claude gets the reviewer prompt as its whole system prompt
 * and only the task and the diff as the message. With Claude Code's own system
 * prompt left on, the model believes it has tools: one reviewer invented
 * terminal commands and looped until it had written 64,934 tokens and no
 * report. Codex has no system prompt flag here, so it gets the two together.
 *
 * @module hench/agent/lifecycle/quick-reviewer-call
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_EXECUTION_POLICY, LLM_VENDOR, defaultRegistry } from "../../prd/llm-gateway.js";
import type { ExecutionPolicy, LLMConfig, LLMVendor } from "../../prd/llm-gateway.js";
import { QUICK_REVIEW_PROMPT } from "../analysis/quick-review.js";
import { warn } from "../../types/output.js";
import type { QuickReviewReply } from "./quick-review-step.js";

/**
 * Claude CLI flags for a reviewer that may only read its prompt: no tools, no
 * MCP servers (none configured, and `--strict-mcp-config` ignores the rest),
 * no user, project or local settings, no slash commands, and no saved session
 * holding the diff. The system prompt is added per call, see
 * {@link quickReviewClaudeFlags}.
 */
export const QUICK_REVIEW_CLAUDE_FLAGS: readonly string[] = [
  "--tools",
  "",
  "--strict-mcp-config",
  "--setting-sources=",
  "--disable-slash-commands",
  "--no-session-persistence",
];

/** One call never reads back the prompt cache it writes, so a reviewer writes none. */
export const QUICK_REVIEW_CLAUDE_ENV: Readonly<Record<string, string>> = { DISABLE_PROMPT_CACHING: "1" };

/** A fix session reads its cache within minutes, so it skips the dearer one-hour cache. */
export const QUICK_FIX_CLAUDE_ENV: Readonly<Record<string, string>> = { FORCE_PROMPT_CACHING_5M: "1" };

/**
 * Every Claude flag of one reviewer call. The trial prompt travels as
 * `--system-prompt`; on Windows, where cmd.exe cannot carry a multi-line
 * argument through a `.cmd` shim, as `--system-prompt-file`.
 */
export function quickReviewClaudeFlags(systemPrompt: { text: string } | { file: string }): string[] {
  const system = "file" in systemPrompt
    ? ["--system-prompt-file", systemPrompt.file]
    : ["--system-prompt", systemPrompt.text];
  return [...system, ...QUICK_REVIEW_CLAUDE_FLAGS];
}

/** Codex's policy for a reviewer: read-only, no network, nothing writable. */
export const QUICK_REVIEW_CODEX_POLICY: ExecutionPolicy = {
  ...DEFAULT_EXECUTION_POLICY,
  sandbox: "read-only",
  networkAccess: false,
  writableRoots: [],
  allowedCommands: [],
};

/** The vendors a quick reviewer can run on: those with a CLI. */
export function quickReviewSupported(vendor: LLMVendor): boolean {
  return vendor === LLM_VENDOR.CLAUDE || vendor === LLM_VENDOR.CODEX;
}

export interface QuickReviewerOptions {
  vendor: LLMVendor;
  /** The run's LLM config; the call is pinned to the CLI login and `cliBinary`. */
  llmConfig: LLMConfig;
  /** The vendor binary the run resolved. */
  cliBinary: string;
  /** The run's trust-checked vendor environment. */
  cliEnv: NodeJS.ProcessEnv;
  /** The review model. */
  model: string;
  effort?: string;
  /** The reviewer's instructions; the trial prompt unless given. */
  systemPrompt?: string;
  /** `guard.sessionTimeout`: each call is a session of the run. */
  timeoutMs?: number;
  /** The run's interrupt. */
  signal?: AbortSignal;
  /** For tests: decides how Claude's system prompt is passed. */
  platform?: NodeJS.Platform;
}

/**
 * Build the call one reviewer makes. It takes the message (from
 * `buildQuickReviewMessage` or `buildQuickCheckMessage`). Each call runs in a fresh empty
 * folder, removed when it ends. A failed call rejects with the provider's own
 * error, whose `tokenUsage` the step charges.
 */
export function createQuickReviewer(opts: QuickReviewerOptions): (message: string) => Promise<QuickReviewReply> {
  const claude = opts.vendor === LLM_VENDOR.CLAUDE;
  const windows = (opts.platform ?? process.platform) === "win32";
  const config: LLMConfig = claude
    ? { ...opts.llmConfig, vendor: opts.vendor, claude: { ...opts.llmConfig.claude, auth: "cli", cli_path: opts.cliBinary } }
    : { ...opts.llmConfig, vendor: opts.vendor, codex: { ...opts.llmConfig.codex, auth: "cli", cli_path: opts.cliBinary } };
  const systemPrompt = opts.systemPrompt ?? QUICK_REVIEW_PROMPT;
  const provider = defaultRegistry.create(opts.vendor, config);

  return async (message) => {
    // The call runs in `cwd`, which stays empty; a Windows system prompt file
    // sits beside it, outside the reviewer's folder.
    const folder = await mkdtemp(join(tmpdir(), "ndx-quick-review-"));
    try {
      const cwd = join(folder, "cwd");
      await mkdir(cwd);
      let vendorOptions: { cliFlags: string[] } | { policy: ExecutionPolicy };
      if (!claude) {
        vendorOptions = { policy: QUICK_REVIEW_CODEX_POLICY };
      } else if (windows) {
        const file = join(folder, "system-prompt.md");
        await writeFile(file, systemPrompt, "utf-8");
        vendorOptions = { cliFlags: quickReviewClaudeFlags({ file }) };
      } else {
        vendorOptions = { cliFlags: quickReviewClaudeFlags({ text: systemPrompt }) };
      }
      const result = await provider.complete({
        prompt: claude ? message : `${systemPrompt}\n\n${message}`,
        model: opts.model,
        ...(opts.effort ? { effort: opts.effort } : {}),
        taskClass: "agent.review",
        cwd,
        env: claude ? { ...opts.cliEnv, ...QUICK_REVIEW_CLAUDE_ENV } : opts.cliEnv,
        ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
        ...(opts.signal ? { signal: opts.signal } : {}),
        ...vendorOptions,
      });
      return { text: result.text, ...(result.tokenUsage ? { tokenUsage: result.tokenUsage } : {}) };
    } finally {
      // A throw here would replace the call's outcome: its reply, or the error
      // and the tokens it carries.
      await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch((err: Error) =>
        warn(`Could not remove a quick reviewer's temporary folder: ${err.message}`));
    }
  };
}
