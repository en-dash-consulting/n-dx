/**
 * One quick reviewer's model call.
 *
 * A quick review is a single `provider.complete()` call, not an agent
 * session. The vendor CLI leaves its tools, the project's settings and its
 * MCP servers on unless told otherwise, so the Claude call turns each off and
 * the Codex call runs in its read-only sandbox. Either runs in an empty
 * temporary folder, so nothing of the project is in reach, with the run's
 * trust-checked environment (`resolveSessionCliEnv`), interrupt and session
 * time limit.
 *
 * @module hench/agent/lifecycle/quick-reviewer-call
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_EXECUTION_POLICY, LLM_VENDOR, defaultRegistry } from "../../prd/llm-gateway.js";
import type { ExecutionPolicy, LLMConfig, LLMVendor } from "../../prd/llm-gateway.js";
import type { QuickReviewReply } from "./quick-review-step.js";

/**
 * Claude CLI flags for a reviewer that may only read its prompt: no tools, no
 * MCP servers (none configured, and `--strict-mcp-config` ignores the rest),
 * no user, project or local settings, no slash commands.
 */
export const QUICK_REVIEW_CLAUDE_FLAGS: readonly string[] = [
  "--tools",
  "",
  "--strict-mcp-config",
  "--setting-sources=",
  "--disable-slash-commands",
];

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
  /** `guard.sessionTimeout`: each call is a session of the run. */
  timeoutMs?: number;
  /** The run's interrupt. */
  signal?: AbortSignal;
}

/**
 * Build the call one reviewer makes. Each call gets a fresh empty folder,
 * removed when it ends.
 */
export function createQuickReviewer(opts: QuickReviewerOptions): (prompt: string) => Promise<QuickReviewReply> {
  const claude = opts.vendor === LLM_VENDOR.CLAUDE;
  const config: LLMConfig = claude
    ? { ...opts.llmConfig, vendor: opts.vendor, claude: { ...opts.llmConfig.claude, auth: "cli", cli_path: opts.cliBinary } }
    : { ...opts.llmConfig, vendor: opts.vendor, codex: { ...opts.llmConfig.codex, auth: "cli", cli_path: opts.cliBinary } };
  const provider = defaultRegistry.create(opts.vendor, config);

  return async (prompt) => {
    const folder = await mkdtemp(join(tmpdir(), "ndx-quick-review-"));
    try {
      const result = await provider.complete({
        prompt,
        model: opts.model,
        ...(opts.effort ? { effort: opts.effort } : {}),
        taskClass: "agent.review",
        cwd: folder,
        env: opts.cliEnv,
        ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
        ...(opts.signal ? { signal: opts.signal } : {}),
        ...(claude ? { cliFlags: [...QUICK_REVIEW_CLAUDE_FLAGS] } : { policy: QUICK_REVIEW_CODEX_POLICY }),
      });
      return { text: result.text, ...(result.tokenUsage ? { tokenUsage: result.tokenUsage } : {}) };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  };
}
