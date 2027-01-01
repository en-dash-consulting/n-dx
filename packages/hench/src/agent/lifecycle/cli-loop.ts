/**
 * CLI agent loop — spawns a vendor CLI subprocess and processes its output.
 *
 * This module orchestrates the full lifecycle of a single CLI agent run:
 * brief assembly → vendor CLI spawn → output parsing → result processing →
 * retry management → finalization.
 *
 * ## Adapter-based dispatch
 *
 * Vendor-specific logic (Claude vs Codex) is encapsulated in VendorAdapter
 * modules. The generic `spawnWithAdapter` function drives the spawn–parse–
 * accumulate cycle using three adapter methods:
 *
 * 1. `adapter.buildSpawnConfig()` → SpawnConfig (binary, args, env, stdin)
 * 2. `adapter.parseEvent()` → RuntimeEvent per output line
 * 3. `adapter.classifyError()` → FailureCategory for error classification
 *
 * The `resolveVendorAdapter(vendor)` factory selects the correct adapter.
 *
 * @see packages/hench/src/agent/lifecycle/vendor-adapter.ts — VendorAdapter interface
 * @see packages/hench/src/agent/lifecycle/adapters/ — adapter implementations
 * @see packages/hench/src/agent/lifecycle/event-accumulator.ts — legacy mutation-based parsers
 */

import { codexGuardLimitations } from "./codex-policy.js";
import { CodexManagedUsage } from "./codex-managed-usage.js";
import { createHash } from "node:crypto";
import type { PRDStore } from "../../prd/rex-gateway.js";
import type { PermissionMode, RetryConfig, RunRecord, RunReviewSpend, TokenUsage, ToolCallRecord, TurnTokenUsage } from "../../schema/index.js";
import { validateCompletion, formatValidationResult } from "../../validation/completion.js";
import { isFinalizeReadyParent } from "../../validation/finalize-ready.js";
import { toolRexAppendLog } from "../../tools/rex.js";
import { checkTokenBudget, formatBudgetExceeded } from "./token-budget.js";
import {
  mapCodexUsageToTokenUsage,
  parseTokenUsageWithDiagnostic,
  parseStreamTokenUsage,
  parseStreamTokenUsageWithDiagnostic,
  type TokenParseResult,
} from "./token-usage.js";
import { parseCodexCliTokenUsage } from "./codex-cli-token-parser.js";
import { startHeartbeat } from "./heartbeat.js";
import { saveRun } from "../../store/runs.js";
import { emitRunEvent, recordFileWork } from "../../store/run-events.js";
import { section, subsection, stream, info, detail, warn, withHeartbeat } from "../../types/output.js";
import { createVendorCliSandbox, isSelfConfinedVendorSession, resolveSandboxPosture, assertSandboxReady, formatSandboxPosture } from "../../guard/index.js";
import type { CreateToolSandboxOptions } from "../../guard/index.js";
import { trackVendorProcess, terminateTrackedVendorProcess, describeAbortReason, warnIfTreeKillIncomplete } from "../../process/run-interrupt.js";
import { checkRunGitOrigin } from "../../process/git-origin.js";
import { startHostIdentityLookup, validationSlotFromConfig, withSessionValidationSlotDir, type ValidationSlotRunOptions } from "../../process/validation-run.js";
import type { HostIdentityCache } from "../../process/validation-slot-dir.js";
import { createSpendGate, priceRunUsd } from "./spend-cap.js";
import type { SpendCapExceeded, SpendGate } from "./spend-cap.js";
import { formatProtectedConfigFinding } from "../../guard/config-backstop.js";
import type { ConfigBackstop } from "../../guard/config-backstop.js";
import { isSpinningRun } from "../analysis/spin.js";
import { createLivelockDetector } from "../analysis/livelock.js";
import type { LivelockDetection, LivelockDetector } from "../analysis/livelock.js";
import {
  buildReviewSystemPrompt,
  buildReviewBrief,
  buildPairReviewSystemPrompt,
  buildPairReviewBrief,
  pairTaskBrief,
  readReviewReport,
  reviewReportPath,
  formatReviewSummary,
  classifyUnresolved,
  formatUnresolvedWarning,
  parkDeferredFindings,
  deferredFindings,
  mergeDispositionsIntoRaw,
  reviewModelSource,
  buildExecutorFixPrompt,
  buildExecutorFixSystemPrompt,
  carryForwardFindings,
} from "../analysis/adversarial-review.js";
import type { ReviewFinding } from "../analysis/adversarial-review.js";
import { runPairReviewRounds } from "./pair-review-rounds.js";
import { runQuickReviewStep } from "./quick-review-step.js";
import type { QuickFixSessionResult, StandingQuickFix } from "./quick-review-step.js";
import { createQuickReviewer, quickReviewSupported } from "./quick-reviewer-call.js";
import {
  QUICK_CHECK_PROMPT,
  QUICK_FIX_PRE_RUN_WORK,
  QUICK_FIX_PROMPT,
  QUICK_FIX_TOOLS,
  collectQuickFixDiff,
  collectQuickReviewDiff,
  formatExposedFiles,
  heldQuickFix,
  readQuickReviewBaseline,
  writeQuickReviewReply,
  writeQuickReviewReport,
  writeQuickUndonePatch,
} from "../analysis/quick-review.js";
import type { QuickReviewBaseline } from "../analysis/quick-review.js";
import type { PairReviewStep } from "./pair-review-rounds.js";
import type {
  ReviewPassOutcome,
  ReviewReport,
  DeferredFinding,
} from "../analysis/adversarial-review.js";
import { snapshotDirtyState, diffDirtyState, committedPaths, readGit, readHead } from "../analysis/review-repairs.js";
import { readIgnoredBeforeRun, type IgnoredBeforeRun } from "../analysis/ignored-before-run.js";
import { readIgnored } from "../analysis/ignored-paths.js";
import { changedIndexPaths, copyDirtyFiles, hashFiles, pathsInCommit, readIndex, restoreFiles, restoreIndex, unstageSince } from "../analysis/file-copies.js";
import type { FileCopies, IndexEntries } from "../analysis/file-copies.js";
import { collectPairReviewScope } from "../analysis/review.js";
import type { DirtySnapshot } from "../analysis/review-repairs.js";
import { ensureWarmParent, ORIENTATION_LIFT_NOTICE } from "./orientation.js";
import {
  buildReadOnlyRetryNotice,
  describeReadOnlyRefusal,
  isReadOnlyRefusal,
} from "./read-only-refusal.js";
import {
  resolveSessionStrategy,
  clearSessionCache,
  readBatchChain,
  clearBatchChain,
  settleBatchChain,
  isBatchChainUsable,
  chainRefIdentity,
  policyFingerprint,
  sourcevisionFingerprint,
  evictDeadCacheEntries,
  unusedCacheScopes,
  cacheEntryAgeMs,
  type BatchChainIdentity,
} from "./session-cache.js";
import { codexReuseIdentity, sameCodexSessionIdentity } from "./codex-session-reuse.js";
import { buildTaskBoundaryDivider } from "./batch-divider.js";
import {
  createSpawnLedger,
  recordSpawn,
  spawnBudgetExhausted,
  describeSpawnBudget,
  type SpawnReason,
} from "./spawn-budget.js";
import { DEFAULT_TASKS_PER_SESSION } from "./session-cache.js";
import { mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { StringDecoder } from "node:string_decoder";
import {
  loadLLMConfig,
  type LLMVendor,
  resolveLLMVendor,
  withVendorOverride,
  resolveVendorCliPath,
  resolveSessionCliEnv,
} from "../../store/project-config.js";
import { isAbsolute } from "node:path";
import { UsageMessageFilter } from "../../prd/llm-gateway.js";
import { LLM_VENDOR, resolveCodexCliEffort, resolveVendorModel, resolveTaskModel, resolveReviewModel, VENDOR_CONTEXT_CHAR_LIMITS, spawnCli, terminateProcessTree, diagnoseCliInvocation, diagnoseCliNotFound, classifyLLMError, isAuthError, relativeToRoot, resolveLayout, agentPromptSection } from "../../prd/llm-gateway.js";
import { appendAgentPrompt } from "../planning/prompt.js";
import { prdLayout } from "../../prd/rex-gateway.js";
import { PRD_COMMIT_PATHS, reviewDedupeDir, reviewInboxDir } from "./uncommitted-work-gate.js";
import { resolveAgentCliEffort } from "./agent-effort.js";
import { BOOKKEEPING_PATHS } from "../../store/paths.js";
import { isHenchRuntimeArtifact, matchesProjectPath, repoRelativePrefix } from "../../store/artifacts.js";
import {
  createCodexScratch,
  assertCodexScratchEnvironment,
  codexSessionDriver,
  createPromptEnvelope,
  DEFAULT_EXECUTION_POLICY,
  type ExecutionPolicy,
  type RuntimeEvent,
  type PromptSection,
  type PromptSectionName,
  type TokenDiagnosticStatus,
} from "../../prd/llm-gateway.js";
import {
  prepareBrief,
  briefForRun,
  executeDryRun,
  transitionToInProgress,
  initRunRecord,
  captureStartingHead,
  captureBaselineUntracked,
  captureBaselineDirectories,
  type DirectoryBaseline,
  captureBaselineDirty,
  runReviewGate,
  finalizeRun,
  recordClaimLoss,
  handleRunFailure,
  formatModelLabel,
  commitMsgWatcherOptions,
} from "./shared.js";
import type { SharedLoopOptions } from "./shared.js";
import { executeGateOnlyRetry, planGateOnlyRetry } from "./gate-only-retry.js";
import type { VendorAdapter, SpawnConfig } from "./vendor-adapter.js";
import { parseLineEvents } from "./vendor-adapter.js";
import { resolveVendorAdapter } from "./adapters/index.js";
import { EventAccumulator } from "./event-accumulator.js";
import {
  describePriorAttemptWork,
  findPriorAttemptWork,
  suppressionNote,
  type PriorAttemptWork,
} from "./prior-attempt-work.js";
import { extractPromptSectionDiagnostics, logPromptSections } from "./prompt-diagnostics.js";
import type { PromptSectionDiagnostic, PersistedRuntimeEvent, RunReviewMode } from "../../schema/index.js";
import { DEFAULT_REVIEW_ROUNDS, DEFAULT_SESSION_TIMEOUT_MS, MAX_SUMMARY_LENGTH, MAX_TOOL_OUTPUT_STORED } from "../../schema/index.js";
import { handlePlanModeStall, formatPlanModeAppendix } from "./plan-mode-prompt.js";
import { startCommitMsgWatcher } from "./commit-msg-watcher.js";
import {
  hasUnfinishedWork,
  WORK_SESSION_RESUME_MESSAGE,
  buildReviewResumeMessage,
  formatBackgroundWaitFailure,
} from "./background-wait.js";
import type { BackgroundWaitSignal } from "./vendor-adapter.js";
import type { CommitMsgWatcher } from "./commit-msg-watcher.js";
import {
  prepareAgentMcpConfig,
  LAUNCHER_REJECTION_DETAIL,
} from "../../process/agent-mcp-config.js";

// ── normalizeCodexResponse ────────────────────────────────────────────────

/**
 * Normalize Codex CLI stdout into a structured response object.
 *
 * Codex verbose stdout is a human-readable session log, not a structured
 * event stream. parseMaybeJson() returns it as a plain string, so
 * toolEvents is always empty regardless of what Codex executed internally.
 * This is the IC-4 documented limitation — the IC-2 git-diff fallback in
 * shared.ts compensates at the test-gate level.
 *
 * @internal Exported for testing.
 */
export function normalizeCodexResponse(output: string): {
  toolEvents: unknown[];
  assistantText: string;
  status: string;
} {
  return {
    toolEvents: [],
    assistantText: output,
    status: "completed",
  };
}

// ── Types ─────────────────────────────────────────────────────────────────

export interface CliLoopOptions extends SharedLoopOptions {
  spawnModel?: string;
  /**
   * Permission posture forwarded to the spawned Claude CLI. When undefined
   * the flag is omitted entirely (Claude CLI uses its built-in default).
   * Codex spawns ignore this field.
   */
  permissionMode?: PermissionMode;
  /**
   * Turn cap for the work session, as the run resolved it (flag, saved
   * `run.maxTurns`, `hench.maxTurns`). Falls back to `config.maxTurns`.
   */
  maxTurns?: number;
  /**
   * The quick review step (`hench.quickReview` / `--quick-review`), as the
   * run resolved it: absent when it is off. See `quick-review-step.ts`.
   */
  quickReview?: { reviews: number };
}

export interface CliLoopResult {
  run: RunRecord;
}

// ── Internal types (used by spawnWithAdapter + main loop) ────────────────

/**
 * Intermediate result shape used during the spawn–parse–accumulate cycle.
 * Equivalent to the deprecated CliRunResult. Exported only because
 * {@link spawnWithAdapter} is — it is not part of hench's public surface and
 * carries no stability guarantee.
 */
export interface SpawnResult {
  usageNotes?: string[];
  turns: number;
  toolCalls: ToolCallRecord[];
  tokenUsage: TokenUsage;
  turnTokenUsage: TurnTokenUsage[];
  summary?: string;
  error?: string;
  costUsd?: number;
  /**
   * True when the CLI printed no vendor event at all, only plain output: its
   * turn count is then a placeholder for that output, and its summary is
   * that output (a wrapper's diagnostic, say), not a model reply.
   */
  plainOutputOnly?: boolean;
  /**
   * With {@link SpawnWithAdapterOptions.keepFinalText}: the session's final
   * reply in full (its completion result, else its last assistant message).
   */
  finalText?: string;
  /**
   * With {@link SpawnWithAdapterOptions.keepFinalText}: whether the session
   * sent its terminal completion event. Without one the stream ended early,
   * and {@link finalText} may be no more than a draft.
   */
  completed?: boolean;
  /**
   * Set when the spawn was terminated early because the agent emitted an
   * `ExitPlanMode` tool_use. The outer cliLoop reads this signal, surfaces
   * the plan to the user (or auto-accepts when non-interactive), and either
   * re-spawns with `permissionMode: "acceptEdits"` plus the plan threaded
   * back into the brief, or aborts the run with status "cancelled".
   */
  planModeIntercept?: { planText: string };
  /**
   * Set when the spawn was terminated early because the agent was repeating
   * the same tool call instead of making progress (GH #362). The outer loop
   * fails the run with this message rather than retrying: a livelock is not a
   * transient error, and a retry re-enters the same loop.
   */
  livelock?: LivelockDetection;
  /**
   * Set when the session handed work to the background: a `Bash` call with
   * `run_in_background: true`, or a `ScheduleWakeup` / `Monitor` call. Holds
   * the most recent such call.
   *
   * Unlike the plan-mode intercept this does not kill the spawn — the agent
   * may still finish in the foreground. The caller decides once the process
   * has exited: a work session that left its work uncommitted is resumed once
   * (see {@link cliLoop}), and a reviewer that wrote no report is resumed once
   * (see {@link runAdversarialReviewPass}). In a `claude -p` session nothing
   * ever delivers the notification these calls wait for.
   */
  backgroundWait?: BackgroundWaitSignal;
  /**
   * Vendor session identifier reported by the CLI, when it reports one.
   *
   * Claude's `--output-format stream-json` stamps `session_id` on every line,
   * starting with the `system`/`init` event, so this is populated as soon as
   * the process emits anything. The adversarial review pass uses it to
   * re-enter the same conversation via `--resume`, giving the reviewer the
   * implementation context instead of only the diff.
   *
   * Undefined for vendors whose CLI does not report a session id, and for a
   * spawn that died before producing output — both cases fall back to a fresh
   * review session.
   */
  sessionId?: string;
  /**
   * Set when the spawn was stopped by its abort signal (SIGINT/SIGTERM on the
   * run), with the reason. The process tree was terminated; the run is
   * recorded as cancelled, never retried.
   */
  aborted?: { reason: string };
  /**
   * Set when the session outran `guard.sessionTimeout` and its process tree
   * was terminated. The run ends with status `timeout`.
   */
  timedOut?: { timeoutMs: number };
  /**
   * Set when the session reached the turn cap: the Claude CLI reported
   * `error_max_turns` for its own `--max-turns`, or (for a vendor without a
   * turn flag) the spawn counted more agent steps than the cap and terminated
   * the process tree. The run ends with status `timeout`, as the API loop's
   * "Exceeded max turns" does.
   */
  turnCapExceeded?: { maxTurns: number; turns: number };
  /**
   * Set when a spend cap was already reached before the spawn, so no process
   * was started. The run ends with status `budget_exceeded`.
   */
  budgetExceeded?: SpendCapExceeded;
}

export interface SpawnTokenMetadata {
  vendor: LLMVendor;
  model: string;
}

// ── Formatting ────────────────────────────────────────────────────────────

/** `90000` → `"90s"`, for limit messages. */
function formatSeconds(ms: number): string {
  return `${Math.round(ms / 1000)}s`;
}

// ── Transient error detection & retry helpers ─────────────────────────────

const TRANSIENT_PATTERNS = [
  /\b500\b/,
  /\b502\b/,
  /\b503\b/,
  /\b529\b/,
  /\b429\b/,
  /overloaded/i,
  /ETIMEDOUT/,
  /ECONNRESET/,
  /ECONNREFUSED/,
  /socket hang up/i,
  /network error/i,
  // Generic CLI non-zero exits: stderr is often empty when the subprocess is
  // killed or times out, so the error text is synthesised as
  // "<vendor> exited with code N". Treat these as transient — permanent
  // failures (bad auth, missing binary) surface via different error messages.
  /codex exited with code \d+/i,
  /claude exited with code \d+/i,
];

export function isTransientError(errorText: string): boolean {
  return TRANSIENT_PATTERNS.some((pattern) => pattern.test(errorText));
}

/**
 * Build the error string for a non-zero CLI exit at the close path.
 *
 * On win32 a missing vendor CLI never raises ENOENT — {@link spawnCli} launches
 * `cmd.exe`, which spawns fine and exits non-zero with
 * `'<binary>' is not recognized as an internal or external command` on stderr.
 * This is the highest-traffic spawn site, so the NOT_FOUND detection that
 * cli-provider/codex-cli-provider already do in their close paths is wired here
 * too: when the (anchored) not-found pattern matches, the message is routed
 * through {@link diagnoseCliInvocation} with the vendor's config key. The raw
 * stderr detail is always preserved so no original context is dropped.
 *
 * @internal Exported for testing.
 */
export function formatCloseError(opts: {
  code: number | null;
  stderr: string;
  vendor: string;
  cliBinary: string;
}): string {
  const { code, stderr, vendor, cliBinary } = opts;
  const detail = stderr.trim() || `${vendor} exited with code ${code}`;
  const configKey = vendor === LLM_VENDOR.CODEX ? "llm.codex.cli_path" : "llm.claude.cli_path";
  return diagnoseCliNotFound(detail, cliBinary, configKey) ?? detail;
}

export function computeDelay(
  attempt: number,
  baseMs: number,
  maxMs: number,
): number {
  const delay = baseMs * Math.pow(2, attempt);
  return Math.min(delay, maxMs);
}

export function buildRetryNotice(
  attempt: number,
  maxRetries: number,
  priorTurns: number,
): string {
  return (
    `\n\n---\nRETRY NOTICE (attempt ${attempt + 1}/${maxRetries + 1}): ` +
    `A previous attempt completed ${priorTurns} turn(s) before a transient error. ` +
    `Files written to disk by the prior attempt still exist. ` +
    `Check the current state of files before re-doing any work.\n---`
  );
}

/**
 * Whether a retry should carry the cold-restart notice.
 *
 * The notice tells a *fresh* session that files from a prior attempt already
 * exist on disk. A resumed session **was** that attempt, so sending it would
 * restate what the model just did and grow the prompt on every retry — the
 * exact cost retry-via-resume exists to remove.
 */
export function shouldSendRetryNotice(
  attempt: number,
  retryResumeSessionId: string | undefined,
): boolean {
  return attempt > 0 && !retryResumeSessionId;
}

/**
 * Session a retry should resume, or undefined for a cold retry.
 *
 * Codex additionally requires selected-binary and work-session identity admission.
 */
export function resolveRetryResume(
  vendor: string,
  lastSessionId: string | undefined,
  codexAdmitted = false,
): string | undefined {
  return (vendor === LLM_VENDOR.CLAUDE || (vendor === LLM_VENDOR.CODEX && codexAdmitted))
    ? lastSessionId : undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── RuntimeEvent → SpawnResult bridge ─────────────────────────────────────

/**
 * Apply a single RuntimeEvent to a mutable SpawnResult.
 *
 * This bridge converts the adapter's normalized RuntimeEvent into the
 * mutation-based accumulation that the rest of cli-loop expects. It also
 * emits stream output for the dashboard/CLI UI.
 *
 * `toolCallsById` holds this spawn's calls by vendor call id, so a result that
 * names its call (Claude `tool_use_id`) lands on that call even when several
 * calls precede their results; a result without one goes to the latest call.
 */
function applyRuntimeEvent(
  event: RuntimeEvent,
  result: SpawnResult,
  turnCounter: { value: number },
  assistantLabel: string,
  /** Calls by vendor id, so a result that names its call lands on that call. */
  toolCallsById?: Map<string, ToolCallRecord>,
): void {
  switch (event.type) {
    case "assistant": {
      turnCounter.value++;
      if (event.text) {
        stream(assistantLabel, event.text);
        result.summary = event.text.slice(0, MAX_SUMMARY_LENGTH);
      }
      break;
    }

    case "tool_use": {
      const toolName = event.toolCall?.tool ?? "unknown";
      const toolInput = event.toolCall?.input ?? {};
      stream("Tool", `${toolName}(${JSON.stringify(toolInput).slice(0, 100)})`);
      const record: ToolCallRecord = {
        turn: turnCounter.value || 1,
        tool: toolName,
        input: toolInput,
        output: "",
        durationMs: 0,
      };
      result.toolCalls.push(record);
      if (event.toolCall?.id && toolCallsById) toolCallsById.set(event.toolCall.id, record);
      // If the event also carried assistant text, update summary
      if (event.text) {
        result.summary = event.text.slice(0, MAX_SUMMARY_LENGTH);
      }
      break;
    }

    case "tool_result": {
      const output = event.toolResult?.output ?? "";
      const resultId = event.toolResult?.id;
      const answered = resultId ? toolCallsById?.get(resultId) : undefined;
      if (answered) {
        answered.output = output.slice(0, MAX_TOOL_OUTPUT_STORED);
      } else if (!resultId && result.toolCalls.length > 0) {
        result.toolCalls[result.toolCalls.length - 1].output = output.slice(0, MAX_TOOL_OUTPUT_STORED);
      }
      const preview = output.slice(0, 200);
      stream("Result", `${preview}${output.length > 200 ? "..." : ""}`);
      break;
    }

    case "completion": {
      if (event.completionSummary) {
        result.summary = event.completionSummary;
      }
      break;
    }

    case "failure": {
      result.error = event.failure?.message ?? "Unknown error";
      break;
    }

    default:
      break;
  }
}

// ── Event pipeline helpers ─────────────────────────────────────────────────

/**
 * Emit UI stream output for a RuntimeEvent.
 *
 * Pure side-effect function: writes to the dashboard/CLI output stream.
 * Used by the event pipeline path where `applyRuntimeEvent` is replaced
 * by `EventAccumulator.push()` (which doesn't emit UI output).
 *
 * @internal Exported for testing.
 */
export function emitStreamOutput(event: RuntimeEvent, assistantLabel = "Agent"): void {
  switch (event.type) {
    case "assistant": {
      if (event.text) stream(assistantLabel, event.text);
      break;
    }
    case "tool_use": {
      const toolName = event.toolCall?.tool ?? "unknown";
      const toolInput = event.toolCall?.input ?? {};
      stream("Tool", `${toolName}(${JSON.stringify(toolInput).slice(0, 100)})`);
      break;
    }
    case "tool_result": {
      const output = event.toolResult?.output ?? "";
      const preview = output.slice(0, 200);
      stream("Result", `${preview}${output.length > 200 ? "..." : ""}`);
      break;
    }
    case "failure": {
      // Failures are logged elsewhere; no stream emission needed
      break;
    }
    default:
      break;
  }
}

/**
 * Convert a `RuntimeEvent` (readonly, from `@n-dx/llm-client`) into
 * a `PersistedRuntimeEvent` (plain, JSON-serializable) for storage
 * on the run record.
 *
 * @internal Exported for testing.
 */
export function toPersistedEvent(event: RuntimeEvent): PersistedRuntimeEvent {
  const persisted: PersistedRuntimeEvent = {
    type: event.type,
    vendor: event.vendor,
    turn: event.turn,
    timestamp: event.timestamp,
  };
  if (event.text !== undefined) persisted.text = event.text;
  if (event.toolCall) {
    persisted.toolCall = { tool: event.toolCall.tool, input: { ...event.toolCall.input } };
    if (event.toolCall.id !== undefined) persisted.toolCall.id = event.toolCall.id;
  }
  if (event.toolResult) {
    persisted.toolResult = { tool: event.toolResult.tool, output: event.toolResult.output, durationMs: event.toolResult.durationMs };
    if (event.toolResult.id !== undefined) persisted.toolResult.id = event.toolResult.id;
    if (event.toolResult.isError !== undefined) persisted.toolResult.isError = event.toolResult.isError;
  }
  if (event.tokenUsage) persisted.tokenUsage = { ...event.tokenUsage };
  if (event.failure) {
    persisted.failure = { category: event.failure.category, message: event.failure.message };
    if (event.failure.vendorDetail !== undefined) persisted.failure.vendorDetail = event.failure.vendorDetail;
  }
  if (event.completionSummary !== undefined) persisted.completionSummary = event.completionSummary;
  return persisted;
}

/**
 * Convert raw JSON token usage into a `token_usage` RuntimeEvent.
 *
 * Checks the standard locations where vendors embed usage data
 * (`event.usage`, `event.message.usage`) and returns a RuntimeEvent
 * for accumulation, or `null` if no usage was found.
 *
 * `seen` is what keeps one vendor message from being counted once per content
 * block, and Claude's `result` line from being counted on top of the messages
 * it totals (see {@link takeUncountedUsage}). Omit it only in tests that feed a
 * single payload; every production caller passes the spawn's filter.
 *
 * @internal Exported for testing.
 */
export function rawJsonToTokenUsageEvent(
  rawJson: Record<string, unknown>,
  turn: number,
  metadata: SpawnTokenMetadata,
  seen?: UsageMessageFilter,
): RuntimeEvent | null {
  const uncounted = takeUncountedUsage(rawJson, metadata.vendor, seen);
  if (!uncounted) return null;

  // Carry the parser's verdict on the event. Dropping it here is what forced
  // the event pipeline to re-infer both values from the parsed numbers, and
  // that inference cannot tell an explicit zero from an absent field.
  const { usage: parsed, diagnosticStatus, cacheProvenance } = uncounted;

  return {
    type: "token_usage",
    vendor: metadata.vendor,
    turn: turn || 1,
    timestamp: new Date().toISOString(),
    tokenUsage: parsed,
    tokenDiagnosticStatus: diagnosticStatus,
    tokenCacheProvenance: cacheProvenance,
  };
}

// ── Token usage extraction from raw JSON ──────────────────────────────────

/**
 * The usage payload of a raw vendor event, from the two places Claude and
 * Codex put it: the event's own `usage` (both vendors), else the nested
 * `message.usage` (Claude "assistant" events).
 */
function findUsagePayload(rawJson: Record<string, unknown>): Record<string, unknown> | undefined {
  // Direct usage field (both vendors)
  if (rawJson.usage && typeof rawJson.usage === "object") {
    return rawJson.usage as Record<string, unknown>;
  }
  // Nested message.usage (Claude "assistant" events)
  if (rawJson.message && typeof rawJson.message === "object") {
    const msg = rawJson.message as Record<string, unknown>;
    if (msg.usage && typeof msg.usage === "object") {
      return msg.usage as Record<string, unknown>;
    }
  }
  return undefined;
}

/** The line that closes a turn of a Claude stream and carries its usage total. */
function isClaudeResultLine(rawJson: Record<string, unknown>, vendor: LLMVendor): boolean {
  return vendor === LLM_VENDOR.CLAUDE && rawJson.type === "result";
}

/**
 * The part of a raw event's usage this spawn has not counted yet, or null when
 * there is none. Both the event pipeline and the legacy path count through it.
 *
 * Claude repeats a message once per content block, and every copy's output
 * count is a placeholder from the start of the message. The `result` line
 * completes the messages, so it counts only what it adds to them; the filter
 * sees one without usage too, because it still ends the turn. Codex usage
 * carries no message id and counts whole.
 */
function takeUncountedUsage(
  rawJson: Record<string, unknown>,
  vendor: LLMVendor,
  seen?: UsageMessageFilter,
): TokenParseResult | null {
  const payload = findUsagePayload(rawJson);
  if (!payload) {
    if (vendor === LLM_VENDOR.CLAUDE) seen?.take(rawJson, null);
    return null;
  }

  // The stream parser also reads the `total_*` names some CLI versions use, so
  // a result line needs no second, fallback reading.
  const parsed = isClaudeResultLine(rawJson, vendor)
    ? parseStreamTokenUsageWithDiagnostic(payload)
    : parseTokenUsageWithDiagnostic(payload);
  if (!seen) return parsed;

  if (vendor !== LLM_VENDOR.CLAUDE) return seen.accept(rawJson) ? parsed : null;
  const usage = seen.take(rawJson, parsed.usage);
  return usage && { ...parsed, usage };
}

/**
 * Push the token usage a Codex spawn reported in its whole stdout, for when no
 * structured event carried any: the JSON mapping when stdout is one JSON
 * document, else the text-format summary line (non-JSON stdout, e.g. codex
 * --json JSONL). Pushes nothing when neither yields a reading.
 */
function pushCodexStdoutUsage(
  accumulator: EventAccumulator,
  stdout: string,
  vendor: LLMVendor,
): void {
  let tokenUsage: TokenUsage | undefined;
  try {
    const codexMapping = mapCodexUsageToTokenUsage(JSON.parse(stdout));
    if (codexMapping.diagnosticStatus !== "unavailable") tokenUsage = codexMapping.usage;
  } catch {
    const textTokens = parseCodexCliTokenUsage(stdout);
    if (textTokens) tokenUsage = { input: textTokens.input, output: textTokens.output };
  }
  if (!tokenUsage) return;
  accumulator.push({
    type: "token_usage",
    vendor,
    turn: 1,
    timestamp: new Date().toISOString(),
    tokenUsage,
  });
}

/**
 * Extract token usage from a raw JSON event object.
 *
 * Both Claude and Codex embed token usage in event payloads at predictable
 * locations (see {@link findUsagePayload}). This function accumulates that
 * usage into the SpawnResult.
 */
function extractTokenUsage(
  rawJson: Record<string, unknown>,
  result: SpawnResult,
  turnCounter: { value: number },
  tokenMetadata: SpawnTokenMetadata,
  seen: UsageMessageFilter,
): void {
  const uncounted = takeUncountedUsage(rawJson, tokenMetadata.vendor, seen);
  if (!uncounted) return;
  const { usage: parsed, diagnosticStatus, cacheProvenance } = uncounted;

  result.tokenUsage.input += parsed.input;
  result.tokenUsage.output += parsed.output;

  const turnUsage: TurnTokenUsage = {
    turn: turnCounter.value || 1,
    input: parsed.input,
    output: parsed.output,
    diagnosticStatus,
    // Recorded even when it is "unavailable" — that is the value the whole
    // field exists to carry, and omitting it would put the turn back to being
    // indistinguishable from one that measured zero.
    cacheProvenance,
    vendor: tokenMetadata.vendor,
    model: tokenMetadata.model,
  };

  if (parsed.cacheCreationInput) {
    result.tokenUsage.cacheCreationInput = (result.tokenUsage.cacheCreationInput ?? 0) + parsed.cacheCreationInput;
    turnUsage.cacheCreationInput = parsed.cacheCreationInput;
  }
  if (parsed.cacheCreation1hInput) {
    result.tokenUsage.cacheCreation1hInput = (result.tokenUsage.cacheCreation1hInput ?? 0) + parsed.cacheCreation1hInput;
    turnUsage.cacheCreation1hInput = parsed.cacheCreation1hInput;
  }
  if (parsed.cacheReadInput) {
    result.tokenUsage.cacheReadInput = (result.tokenUsage.cacheReadInput ?? 0) + parsed.cacheReadInput;
    turnUsage.cacheReadInput = parsed.cacheReadInput;
  }

  result.turnTokenUsage.push(turnUsage);
}

/**
 * Handle metadata from "result" / completion events that RuntimeEvent
 * does not carry (num_turns, cost_usd, fallback token usage).
 */
function extractCompletionMetadata(
  rawJson: Record<string, unknown>,
  result: SpawnResult,
  vendor: LLMVendor,
): void {
  if (typeof rawJson.num_turns === "number") {
    result.turns = rawJson.num_turns;
  }
  if (typeof rawJson.cost_usd === "number") {
    result.costUsd = rawJson.cost_usd;
  }
  // Fallback token usage from completion event (if per-turn not available).
  // takeUncountedUsage has already counted a Claude result line.
  if (!isClaudeResultLine(rawJson, vendor) && rawJson.usage && typeof rawJson.usage === "object") {
    if (result.tokenUsage.input === 0 && result.tokenUsage.output === 0) {
      const fallback = parseStreamTokenUsage(rawJson);
      if (fallback) {
        result.tokenUsage.input = fallback.input;
        result.tokenUsage.output = fallback.output;
      }
    }
  }
}

// ── Token usage arithmetic ────────────────────────────────────────────────

function addTokenUsage(
  total: SpawnResult["tokenUsage"],
  increment: SpawnResult["tokenUsage"],
): SpawnResult["tokenUsage"] {
  const next: SpawnResult["tokenUsage"] = {
    input: total.input + increment.input,
    output: total.output + increment.output,
  };

  if (increment.cacheCreationInput) {
    next.cacheCreationInput = (total.cacheCreationInput ?? 0) + increment.cacheCreationInput;
  } else if (total.cacheCreationInput != null) {
    next.cacheCreationInput = total.cacheCreationInput;
  }

  if (increment.cacheCreation1hInput) {
    next.cacheCreation1hInput = (total.cacheCreation1hInput ?? 0) + increment.cacheCreation1hInput;
  } else if (total.cacheCreation1hInput != null) {
    next.cacheCreation1hInput = total.cacheCreation1hInput;
  }

  if (increment.cacheReadInput) {
    next.cacheReadInput = (total.cacheReadInput ?? 0) + increment.cacheReadInput;
  } else if (total.cacheReadInput != null) {
    next.cacheReadInput = total.cacheReadInput;
  }

  return next;
}

// ── Generic adapter-based spawn ───────────────────────────────────────────

export interface SpawnWithAdapterOptions {
  /** A fork must never execute under the shared parent identity. */
  forkParentId?: string;
  adapter: VendorAdapter;
  spawnConfig: SpawnConfig;
  cliBinary: string;
  /** Filtered by the project's guard.env policy; there is deliberately no default. */
  cliEnv: NodeJS.ProcessEnv;
  cwd: string;
  tokenMetadata: SpawnTokenMetadata;
  /** When true, use EventAccumulator instead of inline SpawnResult mutation. */
  useEventPipeline?: boolean;
  /** Caller-provided accumulator — events are pushed here when useEventPipeline is true. */
  accumulator?: EventAccumulator;
  /**
   * Livelock detector fed by this spawn's `tool_use` events. When it fires,
   * the child is terminated and {@link SpawnResult.livelock} is set.
   * Omitted (e.g. by the orientation spawn) means no detection.
   */
  livelock?: LivelockDetector;
  /**
   * Counters updated in place as the spawn produces output, so the heartbeat
   * can persist a truthful record mid-spawn instead of the zeros the record
   * carries until the process closes (GH #362).
   */
  liveProgress?: LiveSpawnProgress;
  /**
   * Receives only the vendor pid, for spawns whose turns and tokens are charged
   * to the run another way (review, orientation) and so must not feed the
   * heartbeat's counters. Ignored when {@link liveProgress} is set.
   */
  pidHolder?: Pick<LiveSpawnProgress, "vendorPid">;
  /**
   * Aborting it terminates the vendor process tree and resolves the spawn with
   * {@link SpawnResult.aborted}. `hench run` aborts it on SIGINT/SIGTERM. An
   * already-aborted signal starts no process.
   */
  abortSignal?: AbortSignal;
  /**
   * Wall-clock limit in ms (`guard.sessionTimeout`). When it elapses the
   * process tree is terminated and {@link SpawnResult.timedOut} is set.
   * Undefined or 0 = no limit.
   */
  timeoutMs?: number;
  /**
   * Turn cap. Passed to the vendor through {@link VendorSpawnOptions.maxTurns}
   * by the caller; here it is enforced only for an adapter whose
   * `enforcesTurnCap` is not true, by counting assistant messages and tool
   * calls and terminating the tree once the count passes the cap. For the
   * Claude CLI it is used to label an `error_max_turns` result. Undefined or 0
   * = no cap.
   */
  maxTurns?: number;
  /**
   * Checked before the process is started; when it reports a reached cap, no
   * process is spawned and the result carries {@link SpawnResult.budgetExceeded}.
   */
  spendGate?: SpendGate;
  /**
   * Keep the session's last message whole, in {@link SpawnResult.finalText}.
   * The summary is cut at {@link MAX_SUMMARY_LENGTH}, which a session whose
   * answer is a document (the quick review fix's results) runs past.
   */
  keepFinalText?: boolean;
  /**
   * The run's snapshot of n-dx's own config files, put back once the CLI
   * exits. Neither `codex exec` nor an allowed shell command can be denied a
   * path, so this is what keeps their writes from reaching the next spawn,
   * completion check or test gate. Writes found are reported at finalization.
   */
  configBackstop?: ConfigBackstop;
  /**
   * Injected for tests: the vendor sandbox's setting, backend and slot seams.
   * `hostIdentity` is also what the session's slot-directory wait reads.
   * Production resolves the operator's setting and probes this host.
   */
  vendorSandbox?: Pick<CreateToolSandboxOptions, "setting" | "backend" | "reclaimSlot"> & {
    hostIdentity?: HostIdentityCache;
  };
}

/** Mid-spawn counters. Mutated in place; read by the heartbeat. */
export interface LiveSpawnProgress {
  turns: number;
  tokenUsage: TokenUsage;
  /**
   * Pid of the vendor CLI while a spawn is live; cleared when it closes. Not
   * touched by {@link resetLiveSpawnProgress} — that runs between spawns, and
   * the pid belongs to the process, not to the counters it produced. On Windows
   * it is the cmd.exe wrapper's pid, not the CLI's own.
   */
  vendorPid?: number;
}

export function createLiveSpawnProgress(): LiveSpawnProgress {
  return { turns: 0, tokenUsage: { input: 0, output: 0 } };
}

/**
 * Zero the counters.
 *
 * Called once a spawn's numbers have been folded into the cross-attempt
 * accumulator, so the two cannot be added together twice — a plan-mode prompt
 * can sit between a spawn and the next one for minutes, and every heartbeat in
 * that gap would otherwise double-count the attempt that just ended.
 */
export function resetLiveSpawnProgress(progress: LiveSpawnProgress): void {
  progress.turns = 0;
  progress.tokenUsage = { input: 0, output: 0 };
}

/**
 * Spawn a vendor CLI process using the adapter pattern.
 *
 * This replaces the old `spawnClaude` and `spawnCodex` functions with a
 * single generic implementation that delegates all vendor-specific logic
 * to the adapter:
 *
 * 1. SpawnConfig determines the process args, env, and stdin behavior
 * 2. adapter.parseEvent() normalizes each output line into a RuntimeEvent
 * 3. applyRuntimeEvent() bridges RuntimeEvents into SpawnResult mutations
 *    (legacy path), OR events are pushed into an EventAccumulator (event
 *    pipeline path, gated by `useEventPipeline`)
 * 4. Token usage is extracted from raw JSON in parallel
 *
 * The function also handles:
 * - Whole-output heuristic fallback (when no structured events are parsed)
 * - Summary fallback from raw stdout
 * - ENOENT error messages with vendor-appropriate help text
 * - Non-zero exit code error reporting
 *
 * ## Event pipeline mode (`useEventPipeline: true`)
 *
 * When enabled, `adapter.parseEvent()` output and raw JSON token usage are
 * converted to RuntimeEvents and pushed into the caller-provided
 * `EventAccumulator`. On process close, `SpawnResult` is derived from
 * `accumulator.toCliRunResult()` instead of inline mutation. This produces
 * equivalent run records while operating entirely on the RuntimeEvent stream.
 *
 * @internal Exported for testing — the livelock and plan-mode intercepts kill a
 *   live child process, which only a real spawn can exercise.
 */
export async function spawnWithAdapter(opts: SpawnWithAdapterOptions): Promise<SpawnResult> {
  // Spend caps are checked before anything is started: a session the run
  // cannot afford is never begun, rather than reported after it finished.
  if (opts.spendGate) {
    const exceeded = await opts.spendGate();
    if (exceeded) {
      info(`\n${exceeded.message}`);
      return { ...emptySpawnResult(), error: exceeded.message, budgetExceeded: exceeded };
    }
  }
  if (opts.abortSignal?.aborted) {
    const reason = describeAbortReason(opts.abortSignal.reason);
    return { ...emptySpawnResult(), error: reason, aborted: { reason } };
  }
  const backstop = opts.configBackstop;
  const scratch = opts.spawnConfig.withScratchDir ? createCodexScratch() : undefined;
  try {
    if (scratch) {
      const spawnConfig = opts.spawnConfig.withScratchDir!(scratch.dir);
      opts = { ...opts, spawnConfig, cliEnv: { ...opts.cliEnv, ...spawnConfig.env } };
      await assertCodexScratchEnvironment({ binary: opts.cliBinary, args: spawnConfig.args,
        cwd: opts.cwd, env: opts.cliEnv, scratchDir: scratch.dir, signal: opts.abortSignal });
    }
    return await spawnVendorProcess(opts);
  } finally {
    try {
      scratch?.dispose();
    } finally {
      if (backstop) {
        const writes = backstop.restore();
        if (writes.length > 0) info(`\n⚠ ${formatProtectedConfigFinding(writes)}`);
      }
    }
  }
}

function emptySpawnResult(): SpawnResult {
  return { turns: 0, toolCalls: [], tokenUsage: { input: 0, output: 0 }, turnTokenUsage: [] };
}

async function spawnVendorProcess(opts: SpawnWithAdapterOptions): Promise<SpawnResult> {
  const {
    adapter, spawnConfig, cliBinary, cliEnv, cwd, tokenMetadata,
    useEventPipeline, accumulator, livelock, liveProgress, abortSignal,
  } = opts;
  const codexUsage = adapter.vendor === LLM_VENDOR.CODEX
    ? await CodexManagedUsage.start(spawnConfig.usageResumeSessionId, cliEnv, !!opts.forkParentId) : undefined;
  // Resumes must never fall back to charging an unbounded session summary.
  // Fresh legacy wrappers, however, still report invocation-local JSON/text.
  let managedUsage = spawnConfig.usageResumeSessionId ? codexUsage : undefined;
  const pidHolder = liveProgress ?? opts.pidHolder;
  const timeoutMs = opts.timeoutMs !== undefined && opts.timeoutMs > 0 ? opts.timeoutMs : 0;
  const maxTurns = opts.maxTurns !== undefined && opts.maxTurns > 0 ? opts.maxTurns : 0;
  // Vendors without a turn flag are capped here, from the event stream.
  const countSteps = maxTurns > 0 && adapter.enforcesTurnCap !== true;

  // OS confinement for the vendor CLI and everything it starts; null for
  // Codex (it confines itself) and when the operator turned the sandbox off
  // or no backend is usable. The argv passes through verbatim.
  const sandbox = createVendorCliSandbox(cwd, adapter.vendor, { ...opts.vendorSandbox, cliBinary });
  // A confined session (ours, or Codex's own under a setting that is not
  // off) and everything it
  // starts (an agent's own `pnpm test`) get the host-resolved slot directory,
  // so none of them runs the host lookup. The session keeps its environment
  // for its whole life, so this one spawn waits for the lookup (bounded,
  // abortable) where per-command spawns only peek.
  const sessionEnv = sandbox || isSelfConfinedVendorSession(cwd, adapter.vendor, opts.vendorSandbox)
    ? await withSessionValidationSlotDir(cliEnv, {
      cache: opts.vendorSandbox?.hostIdentity,
      signal: abortSignal,
      warn: (line) => info(`⚠ ${line}`),
    })
    : cliEnv;
  const spawnEnv = sandbox ? await sandbox.prepareSpawn(sessionEnv) : sessionEnv;
  // An abort that fired during the await above has no listener to reach yet.
  if (abortSignal?.aborted) {
    sandbox?.dispose();
    const reason = describeAbortReason(abortSignal.reason);
    return { ...emptySpawnResult(), error: reason, aborted: { reason } };
  }

  return new Promise((resolve, reject) => {
    const stdinMode = spawnConfig.stdinContent !== null ? "pipe" : "ignore";
    // Windows-safe spawn (GH #37/#68/#69): routes .cmd shims through cmd.exe
    // with a self-quoted verbatim command line instead of shell:true+args.
    const inv = sandbox
      ? sandbox.wrap(cliBinary, [...spawnConfig.args])
      : { file: cliBinary, args: [...spawnConfig.args], env: {} };
    const proc = spawnCli(inv.file, inv.args, {
      cwd,
      stdio: [stdinMode as "pipe" | "ignore", "pipe", "pipe"],
      env: { ...spawnEnv, ...inv.env, NDX_MANAGED_USAGE: "1" },
      // A bare `claude`/`codex` runs from PATH, never from the project (Windows cwd search).
      searchPathOnly: true,
    });
    if (sandbox) proc.once("close", () => sandbox.dispose());

    // Registered so a forced exit (a second Ctrl-C) can still reach this tree.
    const untrack = trackVendorProcess(proc);
    let stopTimer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = (): void => {
      if (stopReason) return;
      stopReason = "aborted";
      result.aborted = { reason: describeAbortReason(abortSignal?.reason) };
      info(`\n${result.aborted.reason}: stopping the ${adapter.vendor} CLI.`);
      void terminateTrackedVendorProcess(proc);
    };
    /** Whichever bound stopped this spawn first; later ones defer to it. */
    let stopReason: "aborted" | "timeout" | "turn-cap" | "fork-identity" | undefined;
    const settle = (): void => {
      untrack();
      if (stopTimer) clearTimeout(stopTimer);
      abortSignal?.removeEventListener("abort", onAbort);
    };
    abortSignal?.addEventListener("abort", onAbort, { once: true });
    if (timeoutMs > 0) {
      stopTimer = setTimeout(() => {
        if (stopReason) return;
        stopReason = "timeout";
        result.timedOut = { timeoutMs };
        info(`\nThe ${adapter.vendor} CLI session exceeded guard.sessionTimeout (${formatSeconds(timeoutMs)}); stopping it.`);
        void terminateTrackedVendorProcess(proc);
      }, timeoutMs);
      stopTimer.unref?.();
    }
    const stopForTurnCap = (turns: number): void => {
      if (stopReason) return;
      stopReason = "turn-cap";
      result.turnCapExceeded = { maxTurns, turns };
      info(`\nThe ${adapter.vendor} CLI session passed the turn cap (${maxTurns}); stopping it.`);
      void terminateTrackedVendorProcess(proc);
    };
    let agentSteps = 0;

    // proc.pid is undefined when the spawn failed outright (ENOENT); the
    // `error` handler below clears it either way.
    if (pidHolder) pidHolder.vendorPid = proc.pid;

    // Write stdin content if the adapter requires it (Claude: pipe-based prompt).
    // A CLI that exits before reading it (a failed auth pre-check) breaks the
    // pipe. Unheard, that stream error is uncaught and takes the run down; it
    // is the spawn's error instead, settled at close.
    let stdinError: string | undefined;
    if (spawnConfig.stdinContent !== null && proc.stdin) {
      proc.stdin.on("error", (err) => {
        stdinError ??= err.message;
      });
      proc.stdin.write(spawnConfig.stdinContent, "utf-8");
      proc.stdin.end();
    }

    const unfinishedTracker = adapter.createUnfinishedSessionTracker?.();
    const result: SpawnResult = {
      turns: 0,
      toolCalls: [],
      tokenUsage: { input: 0, output: 0 },
      turnTokenUsage: [],
    };

    const turnCounter = { value: 0 };
    const toolCallsById = new Map<string, ToolCallRecord>();
    // One per spawn: usage identity is only meaningful within a single
    // vendor conversation, and a filter shared across spawns would suppress a
    // retry's legitimately re-sent opening message.
    const usageFilter = new UsageMessageFilter();
    let lineBuffer = "";
    let stderr = "";
    let fullStdout = "";
    let eventCount = 0;

    // Event pipeline: track completion metadata from raw JSON since
    // RuntimeEvent doesn't carry num_turns or cost_usd.
    let completionTurns: number | undefined;
    let completionCostUsd: number | undefined;
    // The last reply, for `keepFinalText`.
    let finalCompletionText: string | undefined;
    let finalAssistantText: string | undefined;
    let sawCompletion = false;

    const vendorLabel = formatModelLabel(
      tokenMetadata.model,
      adapter.vendor === LLM_VENDOR.CODEX ? "Codex" : "Agent",
    );

    // One decoder per stream: a multi-byte character split across two chunks
    // must not decode as two replacement characters.
    const stdoutDecoder = new StringDecoder("utf8");
    const stderrDecoder = new StringDecoder("utf8");
    proc.stdout!.on("data", (chunk: Buffer) => {
      const text = stdoutDecoder.write(chunk);
      fullStdout += text;
      lineBuffer += text;
      const lines = lineBuffer.split("\n");
      lineBuffer = lines.pop()!; // Keep incomplete last line in buffer

      for (const line of lines) {
        processLine(line);
      }
    });

    proc.stderr!.on("data", (chunk: Buffer) => {
      const text = stderrDecoder.write(chunk);
      stderr += text;
      // Stream stderr lines for visibility
      const lines = text.split("\n");
      for (const line of lines) {
        if (line.trim()) stream(vendorLabel, line.trim());
      }
    });

    proc.on("error", (err) => {
      settle();
      if (pidHolder) pidHolder.vendorPid = undefined;
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        // Keep the vendor-specific prefix (matched by formatCLIError) and
        // append the cross-platform diagnoseCliInvocation detail, which
        // distinguishes "on PATH but not directly invokable" (.cmd shim /
        // path with spaces) from "not on PATH at all".
        const base = adapter.vendor === LLM_VENDOR.CODEX
          ? "Codex CLI not found. Configure with: n-dx config llm.codex.cli_path /path/to/codex"
          : "Claude CLI not found. Install it with: npm install -g @anthropic-ai/claude-code\n" +
            "Or switch to the API provider: n-dx config hench.provider api";
        const configKey = adapter.vendor === LLM_VENDOR.CODEX ? "llm.codex.cli_path" : "llm.claude.cli_path";
        const diagnosis = diagnoseCliInvocation(cliBinary, configKey);
        // Only append the diagnosis when it adds information beyond the vendor
        // install hint already in `base`: the on-PATH-but-failed case or an
        // absolute configured path (exists / does-not-exist specifics).
        // Otherwise the diagnosis just restacks a redundant "not found" hint.
        const addsInfo = diagnosis.onPath || isAbsolute(cliBinary);
        reject(new Error(addsInfo ? `${base}\n${diagnosis.message}` : base));
        return;
      }
      reject(err);
    });

    proc.on("close", async (code) => {
      settle();
      if (pidHolder) pidHolder.vendorPid = undefined;
      // Flush remaining buffered output
      const stdoutTail = stdoutDecoder.end();
      fullStdout += stdoutTail;
      lineBuffer += stdoutTail;
      stderr += stderrDecoder.end();
      if (lineBuffer.trim()) {
        processLine(lineBuffer);
      }

      const terminalUsage = await managedUsage?.finish(cliEnv, turnCounter.value || 1);
      if (terminalUsage?.tokenUsage) {
        if (useEventPipeline && accumulator) accumulator.push(terminalUsage);
        else {
          result.tokenUsage = addTokenUsage(result.tokenUsage, terminalUsage.tokenUsage);
          result.turnTokenUsage.push({ ...terminalUsage.tokenUsage, turn: terminalUsage.turn,
            vendor: tokenMetadata.vendor, model: tokenMetadata.model,
            diagnosticStatus: terminalUsage.tokenDiagnosticStatus, cacheProvenance: terminalUsage.tokenCacheProvenance });
        }
      }

      if (useEventPipeline && accumulator) {
        // ── Event pipeline close path ──────────────────────────────────

        // Whole-output heuristic fallback
        if (eventCount === 0 && fullStdout.trim()) {
          const fallbackEvent = adapter.parseEvent(fullStdout, 1, {});
          if (fallbackEvent) {
            accumulator.push(fallbackEvent);
            emitStreamOutput(fallbackEvent, vendorLabel);
          }

          // Codex-specific: extract token usage from raw stdout
          if (adapter.vendor === LLM_VENDOR.CODEX && !managedUsage) {
            pushCodexStdoutUsage(accumulator, fullStdout, tokenMetadata.vendor);
          }
        }

        // Codex token usage fallback: structured events parsed but no usage
        if (eventCount > 0 && accumulator.tokenUsage.total.input === 0 && accumulator.tokenUsage.total.output === 0) {
          if (adapter.vendor === LLM_VENDOR.CODEX && !managedUsage) {
            pushCodexStdoutUsage(accumulator, fullStdout, tokenMetadata.vendor);
          }
        }

        // Derive SpawnResult from accumulator
        const derived = accumulator.toCliRunResult();
        result.turns = completionTurns ?? derived.turns;
        result.toolCalls = derived.toolCalls;
        result.tokenUsage = derived.tokenUsage;
        result.turnTokenUsage = derived.turnTokenUsage;
        result.summary = derived.summary;
        result.error = derived.error;
        result.costUsd = completionCostUsd;

        // Ensure turns is at least 1 for heuristic fallback
        if (result.turns === 0 && eventCount === 0 && fullStdout.trim()) {
          result.turns = 1;
          result.plainOutputOnly = true;
        }
        // Ensure turns is at least the turn counter
        if (result.turns === 0) {
          result.turns = turnCounter.value || (eventCount > 0 ? 1 : 0);
        }

        // Summary fallback from raw stdout
        if (!result.summary && fullStdout.trim()) {
          result.summary = fullStdout.trim().slice(0, MAX_SUMMARY_LENGTH);
        }

        // Enrich per-turn usage with model (not carried by RuntimeEvent)
        for (const tu of result.turnTokenUsage) {
          if (!tu.model) tu.model = tokenMetadata.model;
        }
      } else {
        // ── Legacy close path (inline mutation) ────────────────────────

        // Whole-output heuristic fallback: if no structured events were parsed
        // line-by-line, try the entire stdout as a single input to the adapter.
        // This handles older Codex versions that output non-JSONL responses.
        if (eventCount === 0 && fullStdout.trim()) {
          const fallbackEvent = adapter.parseEvent(fullStdout, 1, {});
          if (fallbackEvent) {
            applyRuntimeEvent(fallbackEvent, result, turnCounter, vendorLabel);
          }

          // Codex-specific: extract token usage from raw stdout via heuristic mapping
          if (adapter.vendor === LLM_VENDOR.CODEX && !managedUsage) {
            try {
              const raw = JSON.parse(fullStdout);
              const codexMapping = mapCodexUsageToTokenUsage(raw);
              if (codexMapping.diagnosticStatus !== "unavailable") {
                result.tokenUsage = codexMapping.usage;
                result.turnTokenUsage.push({
                  turn: 1,
                  input: codexMapping.usage.input,
                  output: codexMapping.usage.output,
                  vendor: tokenMetadata.vendor,
                  model: tokenMetadata.model,
                });
              }
            } catch {
              // Non-JSON stdout — try text-format token extraction
              const textTokens = parseCodexCliTokenUsage(fullStdout);
              if (textTokens) {
                result.tokenUsage = { input: textTokens.input, output: textTokens.output };
              }
              result.turnTokenUsage.push({
                turn: 1,
                input: result.tokenUsage.input,
                output: result.tokenUsage.output,
                vendor: tokenMetadata.vendor,
                model: tokenMetadata.model,
              });
            }
          }

          // Ensure at least 1 turn for heuristic fallback
          if (result.turns === 0) {
            result.turns = 1;
            // Nothing the adapter recognised either: plain output, no session.
            if (!fallbackEvent) result.plainOutputOnly = true;
          }
        }

        // Ensure turns is at least the turn counter
        if (result.turns === 0) {
          result.turns = turnCounter.value || (eventCount > 0 ? 1 : 0);
        }

        // Summary fallback from raw stdout
        if (!result.summary && fullStdout.trim()) {
          result.summary = fullStdout.trim().slice(0, MAX_SUMMARY_LENGTH);
        }

        // Codex text-format token extraction and guaranteed turn entry.
        // When heuristic fallback events were produced per-line (eventCount > 0),
        // per-line extractTokenUsage never fires (no JSON lines). Scan fullStdout
        // here as a post-run pass.  Also runs when eventCount === 0 but the
        // eventCount === 0 block didn't push an entry (e.g. JSON extraction
        // returned "unavailable").  Always emits one turnTokenUsage entry per
        // attempt — zeros when no usage data is available — so callers can
        // account for every attempt regardless of stdout output.
        if (adapter.vendor === LLM_VENDOR.CODEX && result.turnTokenUsage.length === 0) {
          // The mapper's verdict, when this path got one. Same reason as the
          // event pipeline: a status derived from the payload beats one
          // inferred from the parsed numbers, which cannot see an explicit
          // zero. Stays undefined on the text-format branch, which genuinely
          // has no presence information to offer.
          let mappedDiagnostic: TokenDiagnosticStatus | undefined;
          if (fullStdout.trim() && !managedUsage) {
            try {
              const raw = JSON.parse(fullStdout);
              const codexMapping = mapCodexUsageToTokenUsage(raw);
              mappedDiagnostic = codexMapping.diagnosticStatus;
              if (codexMapping.diagnosticStatus !== "unavailable") {
                result.tokenUsage = codexMapping.usage;
              }
            } catch {
              // Non-JSON stdout — try text-format token extraction
              const textTokens = parseCodexCliTokenUsage(fullStdout);
              if (textTokens) {
                result.tokenUsage = { input: textTokens.input, output: textTokens.output };
              }
            }
          }
          result.turnTokenUsage.push({
            turn: 1,
            input: result.tokenUsage.input,
            output: result.tokenUsage.output,
            vendor: tokenMetadata.vendor,
            model: tokenMetadata.model,
            diagnosticStatus:
              mappedDiagnostic ??
              (result.tokenUsage.input === 0 && result.tokenUsage.output === 0
                ? "unavailable"
                : undefined),
          });
        }
      }

      // A livelock is why this child died, so it owns the error text. Set here
      // rather than at detection time because the event-pipeline close path
      // assigns `result.error` wholesale from the accumulator, and set before
      // the exit-code synthesis below because the non-zero code is our own
      // SIGTERM — "claude exited with code 143" reads as transient and would
      // buy the livelock a retry.
      if (result.livelock) {
        result.error = result.livelock.message;
      }

      // The bounds this spawn enforces own the error text for the same reason:
      // the exit code is our own signal, and "exited with code 143" reads as
      // transient. The Claude CLI's own --max-turns stop arrives as a result
      // line rather than a kill, and is labelled the same way.
      if (stopReason === "fork-identity") {
        result.error = "Codex fork did not report a distinct child session id";
      } else if (result.aborted) {
        result.error = result.aborted.reason;
      } else if (result.timedOut) {
        result.error =
          `The ${adapter.vendor} CLI session exceeded guard.sessionTimeout ` +
          `(${formatSeconds(result.timedOut.timeoutMs)}) and was stopped.`;
      } else if (result.turnCapExceeded) {
        result.error = `Exceeded max turns (${result.turnCapExceeded.maxTurns})`;
      }

      // Don't synthesize an error when we deliberately killed the spawn to
      // intercept plan mode — the outer loop owns that flow and will either
      // re-spawn with permissionMode=acceptEdits or surface a cancelled status.
      if (code !== 0 && !result.error && !result.planModeIntercept) {
        result.error = formatCloseError({ code, stderr, vendor: adapter.vendor, cliBinary });
      }
      if (stdinError && !result.error && !result.planModeIntercept) {
        result.error = `The ${adapter.vendor} CLI closed its input before reading the prompt (${stdinError}).`;
      }

      if (!result.error && !result.planModeIntercept) {
        result.backgroundWait ??= unfinishedTracker?.signal();
      }
      if (managedUsage?.notes.length) {
        result.usageNotes = [...new Set(managedUsage.notes)];
        info(result.usageNotes.join("\n"));
      }
      const finalText = finalCompletionText ?? finalAssistantText;
      if (opts.keepFinalText && finalText !== undefined) result.finalText = finalText;
      if (opts.keepFinalText) result.completed = sawCompletion;
      resolve(result);
    });

    // ── Line processing helper ──────────────────────────────────────────

    /**
     * Record the vendor session id the first time a line carries one.
     *
     * Only the first value is kept: a single spawn is a single session, and
     * ignoring later lines means a malformed or adversarial payload late in
     * the stream cannot redirect a subsequent resume at another session.
     *
     * Which event and key carry the id is the adapter's business — Claude
     * stamps `session_id` on many lines, codex emits one `thread.started`
     * with `thread_id`. An adapter that declares nothing falls back to the
     * Claude shape, which is what this function used to hardcode.
     */
    function captureSessionId(rawJson: unknown): void {
      unfinishedTracker?.observe(rawJson);
      if (adapter.endsTurn?.(rawJson)) sawCompletion = true;
      if (codexUsage && rawJson && typeof rawJson === "object") {
        const type = (rawJson as Record<string, unknown>).type;
        if (type === "thread.started" || type === "turn.started" || type === "turn.completed" || type === "turn.failed") {
          managedUsage = codexUsage;
        }
      }
      if (result.sessionId) return;
      if (adapter.extractSessionId) {
        const id = adapter.extractSessionId(rawJson);
        if (id && id === opts.forkParentId) {
          stopReason = "fork-identity";
          result.error = "Codex fork did not report a distinct child session id";
          void terminateTrackedVendorProcess(proc);
          return;
        }
        if (id) result.sessionId = id;
        return;
      }
      if (!rawJson || typeof rawJson !== "object") return;
      const id = (rawJson as Record<string, unknown>).session_id;
      if (typeof id === "string" && id) result.sessionId = id;
    }

    /** The Claude CLI's own stop at `--max-turns`: a result line, not a kill. */
    function noteVendorTurnCap(rawJson: Record<string, unknown>): void {
      if (rawJson.type !== "result" || rawJson.subtype !== "error_max_turns") return;
      if (result.turnCapExceeded || stopReason) return;
      const turns = typeof rawJson.num_turns === "number" ? rawJson.num_turns : maxTurns;
      result.turnCapExceeded = { maxTurns: maxTurns || turns, turns };
    }

    function processLine(line: string): void {
      if (stopReason === "fork-identity") return;
      // Step 1: Parse the line through the adapter for event classification.
      // One line can carry several events (a Claude `user` line answering two
      // tool calls), so every step below runs per event.
      const events = parseLineEvents(adapter, line, turnCounter.value + 1,
        opts.keepFinalText ? { textLimit: Infinity } : {});
      for (const event of events) {
        onToolEvent(event);
        if (event.type === "completion") sawCompletion = true;
        if (event.type === "completion" && event.completionSummary !== undefined) finalCompletionText = event.completionSummary;
        else if (event.type === "assistant" && event.text) finalAssistantText = event.text;
      }

      if (useEventPipeline && accumulator) {
        // ── Event pipeline: push to accumulator + emit UI ──
        for (const event of events) {
          eventCount++;
          accumulator.push(event);
          emitStreamOutput(event, vendorLabel);
          if (event.type === "assistant") turnCounter.value++;
          if (liveProgress) liveProgress.turns = turnCounter.value;
        }
        processRawLinePipeline(line, events.length > 0);
      } else {
        // ── Legacy: inline mutation ──
        for (const event of events) {
          eventCount++;
          applyRuntimeEvent(event, result, turnCounter, vendorLabel, toolCallsById);
        }
        processRawLineLegacy(line, events.length > 0);
      }
    }

    /** The intercepts and narration a parsed tool call drives. */
    function onToolEvent(event: RuntimeEvent): void {
      // Turn cap for vendors without a flag for it: every assistant message
      // and tool call is one agent step.
      if (countSteps && (event.type === "assistant" || event.type === "tool_use")) {
        agentSteps++;
        if (agentSteps > maxTurns) stopForTurnCap(agentSteps);
      }

      // Narrate file work onto the run's structured event stream. Placed here,
      // above the pipeline branches, so it happens once for both of them —
      // and reuses the tool call the adapter has already parsed rather than
      // adding a second pass over the output.
      if (event.type === "tool_use" && event.toolCall) {
        recordFileWork(event.toolCall.tool, event.toolCall.input, event.turn);
      }

      // Plan-mode intercept: when the agent calls ExitPlanMode, capture the
      // plan text and terminate the spawn so the outer loop can prompt the
      // user (or auto-accept) and re-run with permissionMode "acceptEdits".
      if (
        event.type === "tool_use" &&
        event.toolCall?.tool === "ExitPlanMode" &&
        !result.planModeIntercept
      ) {
        const planInput = event.toolCall.input as { plan?: unknown } | undefined;
        const planText = typeof planInput?.plan === "string" ? planInput.plan : "";
        result.planModeIntercept = { planText };
        // `spawnCli` is necessarily a cmd.exe parent on Windows. Killing that
        // direct child leaves the vendor CLI running, so terminate the tree.
        // This never rejects; its close event still resolves this spawn.
        warnIfTreeKillIncomplete(terminateProcessTree(proc));
      }

      // Background-wait signal: recorded, not acted on. Which calls count is
      // the adapter's business. See SpawnResult.backgroundWait.
      if (event.type === "tool_use" && event.toolCall && adapter.detectBackgroundWait) {
        const signal = adapter.detectBackgroundWait(event.toolCall);
        if (signal) result.backgroundWait = signal;
      }

      // Livelock intercept: the agent is repeating a call that changes nothing.
      // Terminated the same way plan mode is, for the same reason — the outer
      // loop cannot act on something the child will never stop doing.
      //
      // Only invocations feed the detector here: a tool's result arrives on a
      // later line (Claude's `user` message), after the call has to be judged,
      // so on this path it falls back to name+arguments identity.
      if (livelock && event.type === "tool_use" && event.toolCall && !result.livelock) {
        const detection = livelock.record({
          tool: event.toolCall.tool,
          input: event.toolCall.input,
        });
        if (detection) {
          result.livelock = detection;
          info(`\n${detection.message}`);
          // See the plan-mode intercept above: on Windows the direct process is
          // cmd.exe, so a direct signal does not reach the actual vendor CLI.
          warnIfTreeKillIncomplete(terminateProcessTree(proc));
        }
      }
    }

    /** Step 2 on the event pipeline: token usage, session id and completion metadata from the raw line. */
    function processRawLinePipeline(line: string, parsed: boolean): void {
      if (!accumulator || !line.trim()) return;
      try {
        const rawJson = JSON.parse(line);
        captureSessionId(rawJson);
        if (rawJson && typeof rawJson === "object") noteVendorTurnCap(rawJson);
        const tokenEvent = managedUsage
          ? managedUsage.observe(rawJson, turnCounter.value || 1)
          : rawJsonToTokenUsageEvent(rawJson, turnCounter.value || 1, tokenMetadata, usageFilter);
        if (tokenEvent) {
          accumulator.push(tokenEvent);
          // Mirror the accumulator's own arithmetic (a plain sum over token
          // events) rather than reading its derived getter, which rebuilds
          // from the whole event list and would make this O(n²) per spawn.
          if (liveProgress && tokenEvent.tokenUsage) {
            liveProgress.tokenUsage = addTokenUsage(liveProgress.tokenUsage, tokenEvent.tokenUsage);
          }
        }

        // Extract completion metadata (num_turns, cost_usd) from raw JSON
        const type = rawJson.type as string | undefined;
        if (type === "result" || type === "summary" || type === "response.completed" || type === "done" || type === "complete") {
          if (typeof rawJson.num_turns === "number") completionTurns = rawJson.num_turns;
          if (typeof rawJson.cost_usd === "number") completionCostUsd = rawJson.cost_usd;

          // Fallback token usage from completion event.
          // takeUncountedUsage has already counted a Claude result line.
          const counted = managedUsage || isClaudeResultLine(rawJson, tokenMetadata.vendor);
          if (!counted && rawJson.usage && typeof rawJson.usage === "object") {
            if (accumulator.tokenUsage.total.input === 0 && accumulator.tokenUsage.total.output === 0) {
              const fallback = parseStreamTokenUsage(rawJson);
              if (fallback) {
                accumulator.push({
                  type: "token_usage",
                  vendor: tokenMetadata.vendor,
                  turn: turnCounter.value || 1,
                  timestamp: new Date().toISOString(),
                  tokenUsage: fallback,
                });
              }
            }
          }
        }
      } catch {
        if (!parsed) info(line);
      }
    }

    /**
     * Step 2 on the legacy path: token usage lives in the raw JSON payload,
     * not in RuntimeEvent, so it is read beside event parsing.
     */
    function processRawLineLegacy(line: string, parsed: boolean): void {
      if (line.trim()) {
        try {
          const rawJson = JSON.parse(line);
          captureSessionId(rawJson);
          if (rawJson && typeof rawJson === "object") noteVendorTurnCap(rawJson);
          if (managedUsage) {
            const event = managedUsage.observe(rawJson, turnCounter.value || 1);
            if (event?.tokenUsage) {
              result.tokenUsage = addTokenUsage(result.tokenUsage, event.tokenUsage);
              result.turnTokenUsage.push({ ...event.tokenUsage, turn: event.turn,
                vendor: tokenMetadata.vendor, model: tokenMetadata.model,
                diagnosticStatus: event.tokenDiagnosticStatus, cacheProvenance: event.tokenCacheProvenance });
            }
          } else extractTokenUsage(rawJson, result, turnCounter, tokenMetadata, usageFilter);

          // Extract completion metadata (num_turns, cost_usd, fallback usage)
          const type = rawJson.type as string | undefined;
          if (type === "result" || type === "summary" || type === "response.completed" || type === "done" || type === "complete") {
            if (!managedUsage) extractCompletionMetadata(rawJson, result, tokenMetadata.vendor);
          }
        } catch {
          // Not JSON — stream raw output for visibility if adapter didn't handle it
          if (!parsed) info(line);
        }
      }

      // The legacy path mutates `result` line by line, so live counters are a
      // copy of it rather than a parallel tally. Taken after token extraction
      // so a line's usage is included in the same beat as its turn.
      if (liveProgress) {
        liveProgress.turns = result.turns || turnCounter.value;
        liveProgress.tokenUsage = { ...result.tokenUsage };
      }
    }
  });
}

// ── LLM config helpers ────────────────────────────────────────────────────

function resolveCliEventModel(
  vendor: LLMVendor,
  llmConfig: Awaited<ReturnType<typeof loadLLMConfig>>,
  configuredModel: string,
  modelOverride?: string,
): string {
  if (modelOverride) return modelOverride;
  return configuredModel || resolveVendorModel(vendor, llmConfig);
}

// ── Accumulated retry state ───────────────────────────────────────────────

interface AccumulatedState {
  turns: number;
  toolCalls: ToolCallRecord[];
  turnTokenUsage: TurnTokenUsage[];
  tokenUsage: SpawnResult["tokenUsage"];
}

function createAccumulatedState(): AccumulatedState {
  return {
    turns: 0,
    toolCalls: [],
    turnTokenUsage: [],
    tokenUsage: { input: 0, output: 0 },
  };
}

function accumulateResult(state: AccumulatedState, result: SpawnResult): void {
  state.turns += result.turns;
  state.toolCalls = state.toolCalls.concat(result.toolCalls);
  state.turnTokenUsage = state.turnTokenUsage.concat(result.turnTokenUsage);
  state.tokenUsage = addTokenUsage(state.tokenUsage, result.tokenUsage);
}

/** Copy accumulated state into the run record. */
function syncRunFromAccumulated(
  run: RunRecord,
  state: AccumulatedState,
  attempt: number,
): void {
  run.turns = state.turns;
  run.toolCalls = state.toolCalls;
  run.tokenUsage = state.tokenUsage;
  run.turnTokenUsage = state.turnTokenUsage;
  run.retryAttempts = attempt > 0 ? attempt : undefined;
}

// ── Adversarial review pass ───────────────────────────────────────────────

/**
 * Everything the review pass needs in order to spawn a reviewer.
 *
 * Assembled once in {@link cliLoop} and carried on the success context, so
 * `--review` being off is representable as a single missing field rather than
 * half a dozen unused ones.
 */
export interface ReviewPassContext {
  /** Rechecks the actual work session against the reviewer execution identity. */
  canResumeCodex?: (sessionId: string, model: string, policy: ExecutionPolicy, permissionMode: PermissionMode) => boolean;
  adapter: VendorAdapter;
  vendor: LLMVendor;
  cliBinary: string;
  cliEnv: NodeJS.ProcessEnv;
  policy: ExecutionPolicy;
  henchDir: string;
  /** Resolved review model. Empty string means "send no model flag" (local vendor). */
  reviewModel: string;
  effort?: string;
  /** Permission posture for the reviewer. It must be able to apply must-fixes. */
  permissionMode: PermissionMode;
  /** True when no human is attached — the reviewer applies the verdict policy itself. */
  autonomous: boolean;
  /** True when `finalizeRun` will run the test gate right after the review. */
  testGateFollows: boolean;
  taskTitle: string;
  /**
   * `"pair"`: `adapter`, `vendor`, `cliBinary`, `cliEnv` and `reviewModel` are
   * the other vendor's, and the reviewer starts a fresh report-only session.
   * Absent means self review, exactly as before.
   */
  mode?: RunReviewMode;
  /** The task's description and acceptance criteria, for a pair reviewer that holds no context. */
  taskBrief?: string;
  /**
   * Pair mode only: how the executor is resumed to fix the reviewer's must-fix
   * findings. Absent means the reviewer's report is the end of the review.
   */
  fix?: PairFixContext;
  /**
   * Run-scoped MCP config the reviewer must use. The reviewer resumes the work
   * session and can apply must-fixes, so it reaches the PRD through the same
   * servers and must be pinned to the same worktree.
   */
  mcpConfigPath?: string;
  /** Run's heartbeat-visible pid holder, so the record shows the reviewer's pid. */
  pidHolder?: Pick<LiveSpawnProgress, "vendorPid">;
  /**
   * The run's interrupt signal, session time limit and spend gate, applied to
   * every reviewer and fix-round spawn as they are to the work spawn.
   */
  spawnBounds?: Pick<SpawnWithAdapterOptions, "abortSignal" | "timeoutMs" | "spendGate">;
  /** See {@link SpawnWithAdapterOptions.configBackstop}; covers the reviewer and fix spawns. */
  configBackstop?: ConfigBackstop;
}

/**
 * The executor's side of a pair review's fix rounds: the vendor, binary and
 * environment the work spawn ran with, so a fix session is the same assistant
 * as the one that wrote the change.
 */
export interface PairFixContext {
  adapter: VendorAdapter;
  vendor: LLMVendor;
  cliBinary: string;
  cliEnv: NodeJS.ProcessEnv;
  /** Model label for token accounting. */
  model: string;
  /** Model flag the work spawn used, when it sent one. */
  spawnModel?: string;
  /** Run-scoped MCP config, so the fix session writes the same worktree. */
  mcpConfigPath?: string;
  /** `hench.review.rounds`: fix rounds the executor gets. */
  rounds: number;
  effort?: string;
}

/**
 * Charge the reviewer's token spend to the run it reviewed.
 *
 * Both halves are required, and the per-turn half is the one that actually
 * reaches `ndx usage`. Rex's `extractHenchTokenEvents` builds its events from
 * `turnTokenUsage` whenever that array is non-empty and then moves on to the
 * next run — it never falls back to the aggregate. So a run carrying only the
 * executor's turns reports only the executor's spend, no matter how large
 * `tokenUsage` grew. Charging the aggregate alone produced an 89%
 * under-report on run 5c1e9bee, priced entirely at the executor's rate.
 *
 * The reviewer's turn numbers restart at 1, so they are offset past the
 * executor's highest turn: `turn` stays monotonic within a run and stays
 * usable as a label. An aggregate-only reviewer contributes no per-turn
 * entries rather than one synthetic entry — fabricated per-turn data is
 * indistinguishable from measured data once written.
 *
 * @internal Exported for testing.
 */
export function chargeReviewToRun(
  run: RunRecord,
  result: Pick<SpawnResult, "tokenUsage" | "turnTokenUsage" | "usageNotes">,
  reviewModel: string,
): void {
  // The review's own share, kept apart for the Live page's Review tab.
  const spend: RunReviewSpend = run.reviewSpend ?? { turns: 0, input: 0, output: 0, cacheCreationInput: 0, cacheReadInput: 0 };
  const cacheCreation1hInput = (spend.cacheCreation1hInput ?? 0) + (result.tokenUsage.cacheCreation1hInput ?? 0);
  run.reviewSpend = {
    turns: spend.turns + result.turnTokenUsage.length,
    input: spend.input + (result.tokenUsage.input ?? 0),
    output: spend.output + (result.tokenUsage.output ?? 0),
    cacheCreationInput: spend.cacheCreationInput + (result.tokenUsage.cacheCreationInput ?? 0),
    ...(cacheCreation1hInput ? { cacheCreation1hInput } : {}),
    cacheReadInput: spend.cacheReadInput + (result.tokenUsage.cacheReadInput ?? 0),
  };
  chargeSpawnToRun(run, result, reviewModel);
}

/**
 * Charge one quick reviewer call to the run, per turn and in total. A call is
 * one `complete()` with no tools, so its usage is one measured turn, tagged
 * with the review model so `ndx usage` prices it there. The step's own share
 * is kept on `run.quickReview.spend` by the step.
 *
 * @internal Exported for testing.
 */
export function chargeQuickReviewToRun(run: RunRecord, usage: TokenUsage, model: string, vendor: string): void {
  chargeSpawnToRun(run, {
    tokenUsage: usage,
    turnTokenUsage: [{ turn: 1, ...usage, vendor, model }],
  }, model);
}

/**
 * The run's spend so far, as the spend gate sees it: the executor's attempts
 * (`accumulated`), plus what reviewer, fix and quick reviewer calls charged
 * straight to the record, each at its own model's price. Those never pass
 * through `accumulated`.
 *
 * @internal Exported for testing.
 */
export function currentRunSpendUsd(opts: {
  accumulated: Pick<AccumulatedState, "tokenUsage" | "turnTokenUsage">;
  run: Pick<RunRecord, "reviewSpend" | "quickReview">;
  model: string | undefined;
  reviewModel: string | undefined;
}): number {
  const { accumulated, run, model, reviewModel } = opts;
  return priceRunUsd({ tokenUsage: accumulated.tokenUsage, turnTokenUsage: accumulated.turnTokenUsage, model })
    + (run.reviewSpend ? priceRunUsd({ tokenUsage: run.reviewSpend, model: reviewModel ?? model }) : 0)
    + (run.quickReview?.spend
      ? priceRunUsd({ tokenUsage: run.quickReview.spend, model: run.quickReview.model || model })
      : 0)
    + (run.quickReview?.fix?.spend
      ? priceRunUsd({ tokenUsage: run.quickReview.fix.spend, model: run.quickReview.fix.model || model })
      : 0);
}

/**
 * The run's token total as a heartbeat publishes it: the executor's attempts
 * and its live session, plus the quick review's calls and fix session, which
 * were charged straight to the record and never pass through `accumulated`.
 * Without them a heartbeat during a later spawn (the review pass) would erase
 * those charges from `run.tokenUsage`, and the saved totals with them.
 *
 * @internal Exported for testing.
 */
export function heartbeatTokenUsage(
  accumulated: TokenUsage,
  live: TokenUsage,
  run: Pick<RunRecord, "quickReview">,
): TokenUsage {
  const asUsage = (s: RunReviewSpend): TokenUsage => ({
    input: s.input, output: s.output, cacheCreationInput: s.cacheCreationInput, cacheReadInput: s.cacheReadInput,
  });
  let total = addTokenUsage(accumulated, live);
  if (run.quickReview?.spend) total = addTokenUsage(total, asUsage(run.quickReview.spend));
  if (run.quickReview?.fix?.spend) total = addTokenUsage(total, asUsage(run.quickReview.fix.spend));
  return total;
}

function noteUsageDiagnostics(run: RunRecord, result: Pick<SpawnResult, "usageNotes">): void {
  if (!result.usageNotes?.length) return;
  run.diagnostics ??= { tokenDiagnosticStatus: "unavailable", parseMode: "json", notes: [] };
  run.diagnostics.notes.push(...result.usageNotes);
}

/**
 * Add a spawn's tokens to the run's own usage, per turn and in total. The
 * executor's fix sessions use it directly: they are the run's own work, not
 * the review's share. {@link chargeReviewToRun} explains why both halves matter.
 */
function chargeSpawnToRun(
  run: RunRecord,
  result: Pick<SpawnResult, "tokenUsage" | "turnTokenUsage" | "usageNotes">,
  model: string,
): void {
  noteUsageDiagnostics(run, result);
  run.tokenUsage = addTokenUsage(run.tokenUsage ?? { input: 0, output: 0 }, result.tokenUsage);

  if (result.turnTokenUsage.length === 0) return;

  const executorTurns = run.turnTokenUsage ?? [];
  const turnOffset = executorTurns.reduce((max, t) => Math.max(max, t.turn ?? 0), 0);

  run.turnTokenUsage = executorTurns.concat(
    result.turnTokenUsage.map((turn, index) => ({
      ...turn,
      turn: turnOffset + Math.max(1, turn.turn ?? index + 1),
      // The spawn tags these from `tokenMetadata`, but the local vendor sends
      // no model flag and leaves an empty string behind. Normalize it away so
      // the `turn.model ?? run.model` fallback downstream still engages.
      model: turn.model || model || undefined,
    })),
  );
}

/** Per-invocation inputs that only exist once the task has actually run. */
export interface ReviewPassInvocation {
  run: RunRecord;
  taskId: string;
  projectDir: string;
  startingHead: string | undefined;
  /** Work-session id to resume, when the vendor CLI reported one. */
  sessionId: string | undefined;
  /**
   * True when the work session handed something to the background. A resumed
   * reviewer inherits that transcript, and with it the belief that a result
   * is on its way — which is how run 01d15d75's reviewer came to defer its
   * report for a suite that would never report back.
   */
  inheritedBackgroundWait?: boolean;
  /**
   * Re-run the task's validation (its tests) after a fix round. Pair review
   * only; without it a fix is not re-validated before the re-review.
   */
  validate?: () => Promise<{ valid: boolean; reason?: string }>;
}

/** Report file for a review step: the run's own path first, then one per fix round. */
function reviewStepReportPath(henchDir: string, runId: string, round: number): string {
  return reviewReportPath(henchDir, round === 0 ? runId : `${runId}-r${round}`);
}

/**
 * Run the review for a completed task: one pass, or in pair mode that pass
 * followed by the executor's fix rounds and the re-reviews they earn.
 */
async function runReview(ctx: ReviewPassContext, inv: ReviewPassInvocation): Promise<ReviewPassOutcome> {
  const fix = ctx.fix;
  if (ctx.mode !== "pair" || !fix) return runAdversarialReviewPass(ctx, inv);

  // The handle the next fix session resumes; a fix session reports its own.
  let session = inv.sessionId;
  return runPairReviewRounds({
    run: inv.run,
    rounds: fix.rounds,
    review: async (step) => ({
      outcome: await runAdversarialReviewPass(ctx, inv, step),
      reportPath: reviewStepReportPath(ctx.henchDir, inv.run.id, step.round),
    }),
    fix: async (findings, round) => {
      const fixed = await runExecutorFix(ctx, fix, inv, session, findings, round);
      if (fixed.ok && fixed.sessionId) session = fixed.sessionId;
      return fixed;
    },
    validate: inv.validate,
  });
}

/**
 * Resume the executor's session with the reviewer's must-fix findings and let
 * it fix them. A fresh session stands in when there is none to resume (a
 * gate-only retry ran no work session), carrying the task brief instead.
 */
async function runExecutorFix(
  ctx: ReviewPassContext,
  fix: PairFixContext,
  inv: ReviewPassInvocation,
  sessionId: string | undefined,
  findings: readonly ReviewFinding[],
  round: number,
): Promise<{ ok: true; sessionId?: string } | { ok: false; detail: string }> {
  subsection(`Fix round ${round}/${fix.rounds} (${fix.vendor})`);
  const envelope = createPromptEnvelope([
    { name: "system" as PromptSectionName, content: buildExecutorFixSystemPrompt() } as PromptSection,
    {
      name: "brief" as PromptSectionName,
      content: buildExecutorFixPrompt({
        round,
        rounds: fix.rounds,
        findings,
        resumed: sessionId !== undefined,
        taskBrief: ctx.taskBrief,
        taskTitle: ctx.taskTitle,
      }),
    } as PromptSection,
  ]);
  const spawnConfig = fix.adapter.buildSpawnConfig(envelope, ctx.policy, {
    model: fix.spawnModel,
    effort: fix.effort,
    // The executor has to edit; `plan` would leave it able to describe a fix only.
    permissionMode: "acceptEdits",
    resumeSessionId: sessionId,
    mcpConfigPath: fix.mcpConfigPath,
  });
  stream("Fix", `${sessionId ? "Resuming the work session" : "Fresh session"} with ${findings.length} finding(s)...`);
  emitRunEvent("review_started", `Fix round ${round}/${fix.rounds}: ${fix.vendor} fixing ${findings.length} must-fix finding(s)`, {
    detail: sessionId ? "resuming the work session" : "fresh session",
  });

  let spawned: SpawnResult;
  try {
    spawned = await withHeartbeat(
      "waiting on fix round",
      spawnWithAdapter({
        adapter: fix.adapter,
        spawnConfig,
        cliBinary: fix.cliBinary,
        cliEnv: fix.cliEnv,
        cwd: inv.projectDir,
        tokenMetadata: { vendor: fix.vendor, model: fix.model },
        pidHolder: ctx.pidHolder,
        ...ctx.spawnBounds,
        configBackstop: ctx.configBackstop,
      }),
    );
  } catch (err) {
    return { ok: false, detail: (err as Error).message };
  }
  // The executor's own work: the run's usage, not the review's share.
  chargeSpawnToRun(inv.run, spawned, fix.model);
  if (spawned.error) return { ok: false, detail: spawned.error };
  return { ok: true, sessionId: spawned.sessionId ?? sessionId };
}

/** What the quick review's fix session runs with: the executor's vendor, model and bounds. */
export interface QuickFixSessionContext {
  adapter: VendorAdapter;
  vendor: LLMVendor;
  cliBinary: string;
  cliEnv: NodeJS.ProcessEnv;
  policy: ExecutionPolicy;
  /** Model label for token accounting. */
  model: string;
  /** Model flag the work spawn used, when it sent one. */
  spawnModel?: string;
  effort?: string;
  projectDir: string;
  henchDir: string;
  /** The run's turn cap, for each session. */
  maxTurns?: number;
  /** Why the token budget allows no further session, or undefined. Asked before each one. */
  budgetReached?: () => string | undefined;
  /**
   * The tree and its checkout before the run. Every step of the fix is held to
   * that checkout, and no session starts once it moved. Nor does one start
   * when the tree held changes outside the PRD then (`--allow-dirty`): the fix
   * would meet the operator's changes, and nothing could tell the two apart.
   */
  treeBefore: QuickReviewBaseline;
  pidHolder?: Pick<LiveSpawnProgress, "vendorPid">;
  spawnBounds?: Pick<SpawnWithAdapterOptions, "abortSignal" | "timeoutMs" | "spendGate">;
  configBackstop?: ConfigBackstop;
}

/**
 * The quick review's fix session: a fresh session of the executor's vendor
 * and model (never the work session resumed, which would defend its own
 * code), given only the numbered findings. Started as in the trials: on
 * Claude only {@link QUICK_FIX_TOOLS} exist and no MCP server, so it cannot
 * run a command, and so cannot commit, whatever the operator's settings
 * grant. `codex exec` always has a shell, and its policy cannot keep Git's
 * folder read-only, so there a moved HEAD is reported. What it changed is
 * read from working-tree snapshots taken around it, which is why it starts
 * only on a tree that was clean before the run; its answer is its final
 * message.
 *
 * Every file it may change is copied first, so its own diff can be shown to
 * the check ({@link QuickFixSessionResult.diff}) and a fix that still fails
 * after its one repair can be undone ({@link QuickFixSessionResult.undo}).
 * The index is read around each session too, because Codex can stage from its
 * shell. A Claude session cannot, so what is staged during one is somebody
 * else's and an undo leaves it alone. So is a file git ignored before the run or the
 * session, even when it is visible now ({@link QuickFixSessionResult.exposed}), and
 * everything once the checkout moved ({@link checkoutMoved}). A file git tracks
 * that validation then builds from the fix joins it
 * ({@link QuickFixSessionResult.rebuilt}).
 *
 * Never throws: whatever goes wrong is in the result, and any file the
 * session changed is still reported, so it is still handled as a fix.
 */
async function runQuickFixSession(
  ctx: QuickFixSessionContext,
  run: RunRecord,
  message: string,
  findings: number,
): Promise<QuickFixSessionResult> {
  const base: QuickFixSessionResult = { vendor: ctx.vendor, model: ctx.model, changedFiles: [] };
  const abort = ctx.spawnBounds?.abortSignal;
  if (abort?.aborted) return { ...base, notStarted: describeAbortReason(abort.reason) };
  const repoPrefix = await repoRelativePrefix(ctx.projectDir);
  const preRunWork = ctx.treeBefore.baselineDirty.some((path) =>
    !isHenchRuntimeArtifact(path, repoPrefix) && !matchesProjectPath(path, PRD_COMMIT_PATHS, repoPrefix));
  if (preRunWork) return { ...base, notStarted: QUICK_FIX_PRE_RUN_WORK };

  const canStage = ctx.vendor !== LLM_VENDOR.CLAUDE;
  let copies: FileCopies;
  let wasIgnored: QuickFixStart["wasIgnored"];
  let index: IndexEntries = new Map();
  try {
    copies = await copyDirtyFiles(ctx.projectDir, await snapshotDirtyState(ctx.projectDir));
    const ignoredNow = await readIgnored(ctx.projectDir);
    wasIgnored = (path) => ctx.treeBefore.ignored.wasIgnored(path) || ignoredNow.wasIgnored(path);
    index = await readIndex(copies.root);
  } catch (err) {
    return { ...base, notStarted: `could not copy the working tree before the fix: ${(err as Error).message}` };
  }

  // The session's edits to such a file could not be told from the run's, nor left out of what it reads.
  const shownNow = ctx.treeBefore.ignored.name(
    [...copies.files.keys()].filter((path) => !isHenchRuntimeArtifact(path, repoPrefix)));
  if (shownNow.length > 0) {
    return { ...base, notStarted: `git ignored these files before the run and shows them now: ${formatExposedFiles(shownNow)}` };
  }

  const start: QuickFixStart = { head: copies.head, wasIgnored };
  const refuseIfMoved = async (): Promise<void> => {
    const moved = await checkoutMoved(ctx, start);
    if (moved) throw new Error(moved);
  };

  stream("Fix", `Fresh ${ctx.vendor} session with ${findings} finding(s)...`);
  emitRunEvent("review_started", `Quick review fix: ${ctx.vendor} fixing ${findings} finding(s)`, { detail: "fresh session" });
  // Paths whose index entry the fix or its repair changed.
  const staged = new Set<string>();
  // The tree as the last session left it, to tell what validation changes from there.
  let left: TreeState | undefined;
  const spawnAndNoteStaged = async (text: string, before: IndexEntries, resumeId?: string): ReturnType<typeof spawnQuickFix> => {
    const spawned = await spawnQuickFix(ctx, run, start, text, resumeId);
    left = spawned.left ?? left;
    if (!canStage) return spawned;
    try {
      for (const path of changedIndexPaths(before, await readIndex(copies.root))) staged.add(path);
    } catch (err) {
      warn(`Could not read what the quick review fix staged: ${(err as Error).message}`);
    }
    return spawned;
  };
  const first = await spawnAndNoteStaged(message, index);
  if (first.result.notStarted) return first.result;

  // Every file the fix, its repair or a build from them touched, for its diff and the undo.
  const touched = new Set(first.result.changedFiles);
  const rebuilt = async (): Promise<string[]> => {
    const since = left;
    if (!since) throw new Error("the tree was not read after the fix session");
    const read = async (): Promise<string[]> => {
      const { paths } = await changedSince(ctx, start, since);
      if (paths.length === 0) return [];
      const tracked = await readIndex(copies.root);
      return paths.filter((path) => tracked.has(path) && !wasIgnored(path));
    };
    // Once more after a failure, as after the session.
    const paths = await read().catch(read);
    for (const path of paths) touched.add(path);
    return paths;
  };
  const diff = () => collectQuickFixDiff(copies, [...touched]);
  const exposed = async (): Promise<string[]> => {
    const head = await readHead(ctx.projectDir);
    const committed = copies.head && head && head !== copies.head ? await committedPaths(ctx.projectDir, copies.head, head) : [];
    const visible = [...(await snapshotDirtyState(ctx.projectDir)).keys(), ...committed];
    // Asked last: what another checkout shows says nothing about this one.
    await refuseIfMoved();
    return [...new Set(visible)].filter((path) => wasIgnored(path) && !isHenchRuntimeArtifact(path, repoPrefix)).sort();
  };
  const undo = async (): Promise<string[]> => {
    const paths = [...touched];
    await refuseIfMoved();
    // A file git ignored before the run, committed since and changed by the fix, goes back to that commit.
    const head = copies.head;
    const changedPrivate = head ? (await exposed()).filter((path) => !path.endsWith("/") && !copies.files.has(path)) : [];
    const committedPrivate = head && changedPrivate.length > 0 ? await pathsInCommit(copies.root, head, changedPrivate) : [];
    await restoreFiles(copies, [...paths, ...committedPrivate]);
    await restoreIndex(copies, index, [...staged]);
    // A commit of the session's, or a rule outside the repository, still shows them.
    const shown = await exposed();
    if (shown.length > 0) throw new Error(`git still shows files it ignored before the fix: ${formatExposedFiles(shown)}`);
    // The session committed: the files put back differ from HEAD now, and are
    // committed again so the broken fix does not stay in HEAD.
    return (await readHead(ctx.projectDir)) !== copies.head ? paths : [];
  };
  // Once the session committed, the index matches its commit: the entries from
  // before it would stage the reverse. After a move the index is not the fix's.
  const unstage = async (): Promise<void> => {
    if (await checkoutMoved(ctx, start)) return;
    if ((await readHead(ctx.projectDir)) !== copies.head) return;
    // The files too: a review pass may have staged the fix's version of one.
    await unstageSince({ root: copies.root, head: copies.head, entries: index }, [...staged, ...touched]);
  };
  const sessionId = first.sessionId;
  let resumed = false;
  const resume = sessionId
    ? async (repairMessage: string): Promise<QuickFixSessionResult> => {
        if (resumed) throw new Error("the fix session was already resumed once");
        resumed = true;
        stream("Fix", "Resuming the fix session for its one repair...");
        emitRunEvent("review_started", `Quick review fix: ${ctx.vendor} repairing its fix`, { detail: "resumed fix session" });
        const repair = await spawnAndNoteStaged(repairMessage, canStage ? await readIndex(copies.root) : index, sessionId);
        for (const path of repair.result.changedFiles) touched.add(path);
        return repair.result;
      }
    : undefined;
  const contents = () => hashFiles(copies.root, [...touched]);
  const savePatch = async () => {
    await refuseIfMoved();
    return writeQuickUndonePatch(ctx.henchDir, run.id, copies, [...touched]);
  };
  return { ...first.result, rebuilt, diff, contents, exposed, savePatch, undo, unstage, ...(resume ? { resume } : {}) };
}

/** What was there before the fix session, to tell its changes from anything else's. */
interface QuickFixStart {
  /** HEAD then; undefined in a repository with no commit yet. */
  head?: string;
  /** Whether git ignored a repository-relative path then. */
  wasIgnored: (path: string) => boolean;
}

/**
 * Why the tree can no longer be compared with the one the fix started from, or
 * undefined when it can: another worktree or branch than before the run, or a
 * HEAD the session cannot have moved. Only Codex has a shell to commit from,
 * and a commit of its own follows the HEAD it started at.
 */
async function checkoutMoved(ctx: QuickFixSessionContext, start: QuickFixStart): Promise<string | undefined> {
  const drift = checkRunGitOrigin(ctx.projectDir, ctx.treeBefore.origin);
  if (drift) return drift;
  const head = await readHead(ctx.projectDir);
  if (head === start.head) return undefined;
  const moved = `HEAD moved from ${start.head?.slice(0, 8) ?? "no commit"} to ${head?.slice(0, 8) ?? "no commit"}`;
  if (ctx.vendor === LLM_VENDOR.CLAUDE) return `${moved}, and the fix session cannot commit`;
  const follows = start.head && head &&
    (await readGit(ctx.projectDir, ["merge-base", start.head, head]).catch(() => "")).trim() === start.head;
  return follows ? undefined : `${moved}, which does not follow it`;
}

/** The working tree at one moment, to compare a later one with. */
interface TreeState {
  dirty: DirtySnapshot;
  /** HEAD then; undefined in a repository with no commit yet. */
  head?: string;
}

async function readTree(projectDir: string): Promise<TreeState> {
  const head = await readHead(projectDir);
  return { dirty: await snapshotDirtyState(projectDir), ...(head ? { head } : {}) };
}

/**
 * Repository-relative files that changed since `before`, dirty or committed,
 * outside hench's and rex's records, and the tree now. Throws when they
 * cannot be told: the tree cannot be read, or the checkout moved.
 */
async function changedSince(
  ctx: QuickFixSessionContext,
  start: QuickFixStart,
  before: TreeState,
): Promise<{ paths: string[]; now: TreeState }> {
  const now = await readTree(ctx.projectDir);
  // Asked after the snapshot, so it was not taken on another branch.
  const moved = await checkoutMoved(ctx, start);
  if (moved) throw new Error(moved);
  const committed = before.head && now.head && before.head !== now.head
    ? await committedPaths(ctx.projectDir, before.head, now.head)
    : [];
  // Snapshot keys are repository-relative; the bookkeeping paths are the project's.
  const repoPrefix = await repoRelativePrefix(ctx.projectDir);
  const paths = [...new Set([...diffDirtyState(before.dirty, now.dirty), ...committed])]
    .filter((path) => !matchesProjectPath(path, BOOKKEEPING_PATHS, repoPrefix));
  return { paths, now };
}

/**
 * One fix session spawn: fresh, or the fix session resumed with `resumeSessionId`
 * for its repair, with the same tools. What it changed is read from snapshots
 * taken around it, plus what it committed when HEAD moved. When that cannot be
 * told, `unknown` says why; otherwise `left` is the tree it left.
 */
async function spawnQuickFix(
  ctx: QuickFixSessionContext,
  run: RunRecord,
  start: QuickFixStart,
  message: string,
  resumeSessionId?: string,
): Promise<{ result: QuickFixSessionResult; sessionId?: string; left?: TreeState }> {
  const base: QuickFixSessionResult = { vendor: ctx.vendor, model: ctx.model, changedFiles: [] };
  const abort = ctx.spawnBounds?.abortSignal;
  if (abort?.aborted) return { result: { ...base, notStarted: describeAbortReason(abort.reason) } };
  const overBudget = ctx.budgetReached?.();
  if (overBudget) return { result: { ...base, notStarted: overBudget } };
  let before: TreeState;
  try {
    before = await readTree(ctx.projectDir);
    // Last before the spawn: the session edits whatever is checked out.
    const moved = await checkoutMoved(ctx, start);
    if (moved) return { result: { ...base, ...(resumeSessionId ? { unknown: moved } : { notStarted: moved }) } };
  } catch (err) {
    return { result: { ...base, notStarted: `could not take the working-tree snapshot: ${(err as Error).message}` } };
  }

  const envelope = createPromptEnvelope([
    { name: "system" as PromptSectionName, content: QUICK_FIX_PROMPT } as PromptSection,
    { name: "brief" as PromptSectionName, content: message } as PromptSection,
  ]);
  const spawnConfig = ctx.adapter.buildSpawnConfig(envelope, ctx.policy, {
    model: ctx.spawnModel,
    effort: ctx.effort,
    // The session has to edit; `plan` would leave it able to describe a fix only.
    permissionMode: "acceptEdits",
    onlyTools: QUICK_FIX_TOOLS,
    maxTurns: ctx.maxTurns,
    ...(resumeSessionId ? { resumeSessionId } : {}),
  });

  let spawned: SpawnResult | undefined;
  let thrown: string | undefined;
  try {
    spawned = await withHeartbeat(
      "waiting on quick review fix",
      spawnWithAdapter({
        adapter: ctx.adapter,
        spawnConfig,
        cliBinary: ctx.cliBinary,
        cliEnv: ctx.cliEnv,
        cwd: ctx.projectDir,
        tokenMetadata: { vendor: ctx.vendor, model: ctx.model },
        pidHolder: ctx.pidHolder,
        ...ctx.spawnBounds,
        maxTurns: ctx.maxTurns,
        configBackstop: ctx.configBackstop,
        keepFinalText: true,
      }),
    );
  } catch (err) {
    thrown = (err as Error).message;
  }
  if (spawned?.budgetExceeded) return { result: { ...base, notStarted: spawned.budgetExceeded.message } };

  // What changed, whatever became of the session: a fix that died halfway
  // still left its edits, and they need an owner. A file it committed is
  // clean again, so the commits it made are read too.
  let changed: string[] = [];
  let ownCommit: string | undefined;
  let unknown: string | undefined;
  let left: TreeState | undefined;
  const readChanges = () => changedSince(ctx, start, before);
  try {
    // Once more after a failure: not knowing costs the task its completion.
    const { paths, now } = await readChanges().catch(readChanges);
    left = now;
    if (before.head && now.head && before.head !== now.head) {
      ownCommit = `it committed (HEAD moved from ${before.head.slice(0, 8)} to ${now.head.slice(0, 8)}); that commit is left as it is`;
    }
    changed = paths.filter((path) => !start.wasIgnored(path));
  } catch (err) {
    unknown = (err as Error).message;
  }
  if (thrown !== undefined && changed.length === 0 && !unknown) return { result: { ...base, notStarted: thrown } };
  // An error before any sign of a session (no session id, no vendor turn, no
  // tool call, no edit) is a CLI that never got going: a startup failure, not
  // a session that lost its answer. A turn counted only for plain output is a
  // placeholder, and that output is the startup reason.
  if (
    spawned?.error && !spawned.sessionId && (spawned.turns === 0 || spawned.plainOutputOnly) &&
    spawned.toolCalls.length === 0 && changed.length === 0 && !unknown
  ) {
    chargeSpawnToRun(run, spawned, ctx.model);
    const said = spawned.plainOutputOnly ? spawned.summary?.trim() : undefined;
    return { result: { ...base, notStarted: said && !spawned.error.includes(said) ? `${spawned.error}: ${said}` : spawned.error } };
  }

  const errors: string[] = [];
  if (thrown !== undefined) errors.push(thrown);
  if (spawned) {
    chargeSpawnToRun(run, spawned, ctx.model);
    if (spawned.aborted) errors.push(`it was stopped: ${spawned.aborted.reason}`);
    else if (spawned.timedOut) errors.push(`it ran past the session time limit (${spawned.timedOut.timeoutMs} ms)`);
    else if (spawned.error) errors.push(spawned.error);
    else if (spawned.backgroundWait) {
      errors.push(`it ended before its turn finished (${spawned.backgroundWait.tool}: ${spawned.backgroundWait.detail})`);
    } else if (!spawned.completed && !spawned.plainOutputOnly) {
      errors.push("it ended without a final result");
    }
  }
  // Only a shell can commit: on Codex, which always has one.
  if (ownCommit) errors.push(ownCommit);

  // The answer is the session's final reply, kept whole. A session that
  // failed, or whose turn never finished, has none: what it last said may be
  // a draft, so nothing is settled from it and the findings stay deferred
  // while its edits are still handled.
  const endedCleanly = spawned !== undefined && thrown === undefined &&
    !spawned.error && !spawned.aborted && !spawned.timedOut && !spawned.plainOutputOnly && !spawned.backgroundWait && spawned.completed === true;
  const answer = endedCleanly ? spawned?.finalText : undefined;
  return {
    result: {
      ...base,
      changedFiles: changed,
      ...(unknown ? { unknown } : {}),
      ...(endedCleanly ? {} : { unfinished: true }),
      ...(errors.length > 0 ? { error: errors.join("; ") } : {}),
      ...(answer !== undefined ? { answer } : {}),
      ...(spawned ? { tokenUsage: spawned.tokenUsage, turns: Math.max(1, spawned.turns) } : {}),
    },
    sessionId: spawned?.sessionId ?? resumeSessionId,
    ...(left ? { left } : {}),
  };
}

/**
 * Run the adversarial review pass for a completed task.
 *
 * Completion validation has already passed. A failed pass records its outcome;
 * finalizeRun refuses reviewed completion without a usable report, preserving
 * the work. The explicit review-optional setting allows best-effort review.
 *
 * What the pass *can* change is the working tree: a must-fix repair lands
 * before the commit prompt, so it ships in the same commit as the work it
 * repairs.
 */
export async function runAdversarialReviewPass(
  ctx: ReviewPassContext,
  inv: ReviewPassInvocation,
  step?: PairReviewStep,
): Promise<ReviewPassOutcome> {
  const pair = ctx.mode === "pair";
  // A pair review before the last one only reports must-fix findings: the
  // executor is handed them next, so they are not yet captured or queued.
  const interim = step !== undefined && !step.final;
  subsection(
    pair
      ? `Pair review (${ctx.vendor})${step?.recheck ? ` — re-check after fix round ${step.recheck.round}` : ""}`
      : "Adversarial review",
  );

  // A pair reviewer never continues the executor. Codex self-review must match
  // the identity captured before the work spawn, including the model and policy.
  const resumeSessionId = !pair && inv.sessionId
    ? resolveRetryResume(ctx.vendor, inv.sessionId,
        ctx.canResumeCodex?.(inv.sessionId, ctx.reviewModel, ctx.policy, ctx.permissionMode) === true)
    : undefined;

  const reportPath = reviewStepReportPath(ctx.henchDir, inv.run.id, step?.round ?? 0);
  // Remove a stale report from a previous pass at this path before spawning.
  // Without this, a reviewer that dies before writing would leave the old
  // file in place and the run would report the previous pass's findings as
  // if they were this one's.
  await rm(reportPath, { force: true }).catch(() => { /* best effort */ });
  // A report quotes diff hunks; owner-only, like the run record.
  await mkdir(dirname(reportPath), { recursive: true, mode: 0o700 });

  const layout = resolveLayout(inv.projectDir);
  const rexRel = relativeToRoot(layout, layout.rexDir);
  const prdLayoutKind = await prdLayout(layout.rexDir);
  const prdTreeDir = reviewDedupeDir(rexRel, prdLayoutKind);
  const inboxDir = reviewInboxDir(rexRel, prdLayoutKind);
  // The reviewer is an n-dx agent too, so it reads the operator's agent prompt
  // file as the executor did (warnings were already printed for the executor).
  const systemPrompt = appendAgentPrompt(
    pair ? buildPairReviewSystemPrompt() : buildReviewSystemPrompt(),
    agentPromptSection(inv.projectDir).text,
  );

  let brief: string;
  if (pair) {
    // The pair reviewer holds none of the executor's context, so the change is
    // put in front of it rather than described.
    let scope: Awaited<ReturnType<typeof collectPairReviewScope>>;
    try {
      scope = await collectPairReviewScope(inv.projectDir, inv.startingHead, BOOKKEEPING_PATHS);
    } catch (err) {
      const failed: ReviewPassOutcome & { ok: false } = {
        ok: false,
        reason: "spawn-failed",
        detail: `could not collect the diff for the ${ctx.vendor} reviewer: ${(err as Error).message}`,
      };
      reportReviewFailure(inv.run, failed);
      return failed;
    }
    brief = buildPairReviewBrief({
      taskId: inv.taskId,
      taskTitle: ctx.taskTitle,
      taskBrief: ctx.taskBrief ?? "",
      startingHead: inv.startingHead,
      diff: scope.diff,
      changedFiles: scope.changedFiles,
      reportPath,
      prdTreeDir,
      inboxDir,
      autonomous: ctx.autonomous,
      testGateFollows: ctx.testGateFollows,
      recheck: step?.recheck,
      executorFixesMustFix: interim,
    });
  } else {
    brief = buildReviewBrief({
      taskId: inv.taskId,
      taskTitle: ctx.taskTitle,
      startingHead: inv.startingHead,
      reportPath,
      resumed: !!resumeSessionId,
      changedAfterSession: inv.run.quickReview?.fix?.changedFiles ?? [],
      autonomous: ctx.autonomous,
      testGateFollows: ctx.testGateFollows,
      prdTreeDir,
      inboxDir,
    });
  }

  const envelope = createPromptEnvelope([
    { name: "system" as PromptSectionName, content: systemPrompt } as PromptSection,
    { name: "brief" as PromptSectionName, content: brief } as PromptSection,
  ]);

  const spawnConfig = ctx.adapter.buildSpawnConfig(envelope, ctx.policy, {
    model: ctx.reviewModel || undefined,
    effort: ctx.effort,
    permissionMode: ctx.permissionMode,
    resumeSessionId,
    mcpConfigPath: ctx.mcpConfigPath,
  });

  stream(
    "Review",
    `${resumeSessionId ? "Resuming work session" : pair ? `Fresh ${ctx.vendor} session` : "Fresh session"} on ` +
      `${ctx.reviewModel || "the loaded model"}...`,
  );

  emitRunEvent(
    "review_started",
    `${pair ? `Pair review (${ctx.vendor})` : "Adversarial review"} started on ${ctx.reviewModel || "the loaded model"}`,
    { detail: resumeSessionId ? "resuming the work session" : "fresh session" },
  );

  // Bracket the reviewer spawn with working-tree snapshots so its repairs can
  // be identified — and committed — without sweeping pre-existing dirt. A
  // failed snapshot degrades to "repairs unknown", never to a failed review.
  let preReviewState: DirtySnapshot | undefined;
  try {
    preReviewState = await snapshotDirtyState(inv.projectDir);
  } catch {
    preReviewState = undefined;
  }

  type ReviewFailure = ReviewPassOutcome & { ok: false };
  const spawnReviewer = async (
    config: SpawnConfig,
  ): Promise<{ ok: true; spawned: SpawnResult } | ReviewFailure> => {
    let spawned: SpawnResult;
    try {
      spawned = await withHeartbeat(
        "waiting on review pass",
        spawnWithAdapter({
          adapter: ctx.adapter,
          spawnConfig: config,
          cliBinary: ctx.cliBinary,
          cliEnv: ctx.cliEnv,
          cwd: inv.projectDir,
          tokenMetadata: { vendor: ctx.vendor, model: ctx.reviewModel },
          pidHolder: ctx.pidHolder,
          ...ctx.spawnBounds,
          configBackstop: ctx.configBackstop,
        }),
      );
    } catch (err) {
      return { ok: false, reason: "spawn-failed", detail: (err as Error).message };
    }
    // Charge the review to the run it reviewed. It is part of the cost of
    // completing this task, and leaving it out would make `--review` look free
    // in `ndx usage`.
    chargeReviewToRun(inv.run, spawned, ctx.reviewModel);
    if (spawned.error) {
      const diagnosis = classifyLLMError(new Error(spawned.error), ctx.vendor as LLMVendor);
      const detail = diagnosis.code === "NDX_CLI_INVALID_CONFIGURATION"
        ? `${spawned.error}\n${diagnosis.suggestion}`
        : spawned.error;
      return { ok: false, reason: "spawn-failed", detail };
    }
    return { ok: true, spawned };
  };

  let backgroundResumed = false;
  const failReview = (failed: ReviewFailure): ReviewPassOutcome => {
    // Name the reviewer: "spawn-failed" alone does not say it was the other
    // vendor's CLI that is missing or signed out.
    reportReviewFailure(inv.run, pair ? { ...failed, detail: `${ctx.vendor} reviewer: ${failed.detail}` } : failed);
    if (backgroundResumed && inv.run.review) inv.run.review.backgroundResumed = true;
    return failed;
  };

  const reviewerIdentity = () => ctx.vendor === "codex" ? codexReuseIdentity({
    binary: ctx.cliBinary, env: ctx.cliEnv, cwd: inv.projectDir,
    model: ctx.reviewModel, policy: ctx.policy, permissionMode: ctx.permissionMode,
  }) : undefined;
  const firstReviewerIdentity = reviewerIdentity();
  const first = await spawnReviewer(spawnConfig);
  if (!first.ok) return failReview(first);
  if (ctx.vendor === "codex" && resumeSessionId && first.spawned.sessionId !== resumeSessionId) {
    return failReview({ ok: false, reason: "spawn-failed",
      detail: "Codex review did not confirm the work session id; refusing to accept its report" });
  }

  let outcome = await readReviewReport(reportPath);

  // A Codex reviewer with no report, or a Claude reviewer that ended waiting
  // on a background command, is resumed once to write the report now. It had usually
  // done the review — run 01d15d75's reviewer printed its findings and then
  // deferred the file for a suite that would never report back.
  const reviewerSession = ctx.adapter.resumesUnfinishedSessions
    ? first.spawned.sessionId ?? resumeSessionId
    : undefined;
  if (
    !outcome.ok && outcome.reason === "no-report" && reviewerSession &&
    (ctx.vendor === "codex" || first.spawned.backgroundWait !== undefined || inv.inheritedBackgroundWait === true)
  ) {
    if (ctx.vendor === "codex" && !sameCodexSessionIdentity(firstReviewerIdentity, reviewerIdentity())) {
      return failReview({ ok: false, reason: "no-report",
        detail: "Codex reviewer wrote no report and its session cannot be safely resumed. Check CLI resume support and execution identity, then rerun the review." });
    }
    backgroundResumed = true;
    info(
      "⚠ The reviewer ended without writing its required report. " +
        "Resuming it once to write the report now.",
    );
    const resumeEnvelope = createPromptEnvelope([
      { name: "system" as PromptSectionName, content: systemPrompt } as PromptSection,
      { name: "brief" as PromptSectionName, content: buildReviewResumeMessage(reportPath) } as PromptSection,
    ]);
    const resumed = await spawnReviewer(
      ctx.adapter.buildSpawnConfig(resumeEnvelope, ctx.policy, {
        model: ctx.reviewModel || undefined,
        effort: ctx.effort,
        permissionMode: ctx.permissionMode,
        resumeSessionId: reviewerSession,
        // Same pin as the first review spawn: a resumed session does not keep
        // its MCP config, and this one can write review captures to the PRD.
        mcpConfigPath: ctx.mcpConfigPath,
      }),
    );
    if (!resumed.ok) return failReview(resumed);
    if (ctx.vendor === "codex" && resumed.spawned.sessionId !== reviewerSession) {
      return failReview({ ok: false, reason: "spawn-failed",
        detail: "Codex review continuation did not confirm the reviewer session id; rerun the review." });
    }
    outcome = await readReviewReport(reportPath);
  }

  if (!outcome.ok) return failReview(backgroundResumed ? {
    ...outcome, detail: `${outcome.detail} Review continuation failed to produce a valid report; rerun the review.`,
  } : outcome);

  // A re-review does not repeat the lesser findings of the round before it, so
  // they are copied in: the last report is the whole review.
  let parsed = outcome.report;
  const earlier = step?.priorReports.at(-1);
  if (earlier !== undefined) {
    if (await carryForwardFindings(earlier, reportPath)) {
      const merged = await readReviewReport(reportPath);
      if (merged.ok) parsed = merged.report;
    } else {
      info(`⚠ Could not carry the earlier round's findings forward from ${earlier}; they remain in that file.`);
    }
  }

  // Park what nobody ruled on, before anything else reads the report.
  const { report, deferred } = await resolveReviewDispositions(reportPath, parsed);

  for (const line of formatReviewSummary(report)) info(line);

  const unresolved = classifyUnresolved(report);
  if (!interim) for (const line of formatUnresolvedWarning(report)) info(line);
  if (deferred.length > 0 && !interim) {
    info(
      (ctx.autonomous
        ? `${deferred.length} finding(s) deferred — no one was at the capture prompt. `
        : `${deferred.length} finding(s) queued for your decision — the reviewer cannot ask you. `) +
        `List them with: hench review pending ${inv.run.id}`,
    );
  }

  // What the reviewer actually changed, from the snapshot pair. Rex's own
  // records are the completion-metadata commit's territory and hench's state
  // holds the report itself; neither is a repair — see `BOOKKEEPING_PATHS`. A
  // reviewer edit to `.rex/workflow.md`, which is project content rather than
  // bookkeeping, is one. Computed even when the report claims
  // `fixesApplied: false` — the tree, not the report, is the authority.
  let repairedFiles: string[] | undefined;
  if (preReviewState) {
    try {
      const postReviewState = await snapshotDirtyState(inv.projectDir);
      const repoPrefix = await repoRelativePrefix(inv.projectDir);
      repairedFiles = diffDirtyState(preReviewState, postReviewState).filter(
        (path) => !matchesProjectPath(path, BOOKKEEPING_PATHS, repoPrefix),
      );
    } catch {
      repairedFiles = undefined;
    }
  }

  // A pair reviewer is told to edit nothing. If the tree changed anyway those
  // edits are unreviewed, so they are announced and not recorded as repairs:
  // recording them would stage them into the executor's commit.
  if (pair) {
    if (repairedFiles && repairedFiles.length > 0) {
      info(
        `⚠ The ${ctx.vendor} reviewer edited ${repairedFiles.length} file(s) despite being told to report only: ` +
          `${repairedFiles.join(", ")}. Inspect them before committing.`,
      );
    }
    repairedFiles = undefined;
    if (unresolved.unrepairedMustFix.length > 0 && !interim) {
      info("Pair review reports only; the must-fix findings above are captured or queued, not repaired.");
    }
  }

  inv.run.review = {
    ...(pair ? { mode: "pair" as const, vendor: ctx.vendor } : {}),
    model: ctx.reviewModel,
    resumedSession: !!resumeSessionId,
    findingCount: report.findings.length,
    unresolvedCount: unresolved.all.length,
    unrepairedMustFixCount: unresolved.unrepairedMustFix.length,
    failedActionCount: unresolved.failedActions.length,
    deferredCount: deferred.length > 0 ? deferred.length : undefined,
    fixesApplied: report.fixesApplied,
    reportPath,
    repairedFiles,
    backgroundResumed: backgroundResumed || undefined,
  };

  emitRunEvent("review_report", `Review report written — ${report.findings.length} finding(s)`, {
    ok: unresolved.unrepairedMustFix.length === 0,
    detail: reportPath,
    counts: {
      findings: report.findings.length,
      unresolved: unresolved.all.length,
      unrepairedMustFix: unresolved.unrepairedMustFix.length,
      deferred: deferred.length,
    },
  });

  return { ok: true, report };
}

/**
 * Settle each finding's fate, parking the undecided ones for the operator.
 *
 * **Every run gets the report rewritten.** The reviewer is a headless `claude
 * -p` session whether or not a human is attached to the run, so nobody ever
 * stood at its capture prompt. An attended run once skipped this step on the
 * assumption that someone had, and its offered findings reached no queue:
 * `hench review pending` answered "No deferred findings" and they survived
 * only in the run log (runs a32aeeb0, 8dc53406). So a reviewer's `dropped` on
 * anything above `not-worth-fixing` records a decision that never happened,
 * and the run replaces it with the fate it can justify from `action` and
 * `verdict` — see {@link deriveDisposition} — and writes the result back.
 *
 * The write-back is the mechanism, not a nicety: `hench review pending` reads
 * dispositions off this file, so a report left saying `dropped` is a queue
 * with nothing in it. That is why a failed write is announced rather than
 * swallowed — the operator is told the findings printed above are the only
 * copy, which is the state this feature exists to end, instead of being
 * pointed at a command that will come back empty.
 *
 * The in-memory report is returned parked either way, so the run record and
 * the end-of-run lines agree with what was just printed even when the disk
 * copy could not be updated.
 *
 * @internal Exported for testing.
 */
export async function resolveReviewDispositions(
  reportPath: string,
  raw: ReviewReport,
): Promise<{ report: ReviewReport; deferred: DeferredFinding[] }> {
  const report = parkDeferredFindings(raw);
  const deferred = deferredFindings(report);

  try {
    // Patch the reviewer's own JSON rather than re-serializing the parsed
    // projection — see mergeDispositionsIntoRaw. Writing the projection back
    // would erase every key the parser does not model, including findings it
    // skipped as malformed.
    const merged = mergeDispositionsIntoRaw(await readFile(reportPath, "utf-8"), report);
    if (merged === null) {
      throw new Error("the report on disk is no longer a findings array the merge can align to");
    }
    await writeFile(reportPath, merged, "utf-8");
  } catch (err) {
    info(
      `⚠ Could not record finding dispositions to ${reportPath} (${(err as Error).message}).`,
    );
    if (deferred.length > 0) {
      info(
        `  ${deferred.length} deferred finding(s) exist only in the output above — ` +
          "`hench review pending` will not find them.",
      );
    }
  }

  return { report, deferred };
}

/**
 * Surface a failed review without failing the run.
 *
 * The warning goes to the operator *and* onto the run record: a review that
 * silently did not happen is indistinguishable from one that found nothing,
 * and only the run record survives the terminal scrollback.
 */
function reportReviewFailure(run: RunRecord, outcome: ReviewPassOutcome & { ok: false }): void {
  info(`⚠ Adversarial review did not complete (${outcome.reason}): ${outcome.detail}`);
  info("  The task's own validation still passed — continuing without review findings.");
  run.review = { failed: outcome.reason, detail: outcome.detail };
  // A review that silently did not happen is indistinguishable on the Work tab
  // from one that found nothing, so the stream says which.
  emitRunEvent("review_report", `Adversarial review did not complete (${outcome.reason})`, {
    ok: false,
    detail: outcome.detail,
  });
}

// ── Successful result processing ──────────────────────────────────────────

/**
 * Return value from processSuccessfulResult indicating whether the loop should
 * break. `read-only-retry` means the attempt was a read-only refusal and the
 * task should be re-spawned cold without charging the retry budget.
 */
type SuccessAction = "break" | "continue" | "read-only-retry";

interface SuccessContext {
  run: RunRecord;
  result: SpawnResult;
  accumulated: AccumulatedState;
  attempt: number;
  store: PRDStore;
  taskId: string;
  projectDir: string;
  startingHead: string | undefined;
  testCommand?: string;
  /** `hench.testGate.maxWorkers`, passed to the completion check's test run. */
  testMaxWorkers?: number;
  /** `hench.testGate.hostSlot`: the completion check's test run takes the validation slot. */
  validationSlot?: ValidationSlotRunOptions;
  tokenBudget?: number;
  /** Show the diff and prompt for approval before finalizing (`--approve-diff`). */
  approveDiff?: boolean;
  /**
   * Everything the adversarial review pass needs to spawn, or undefined when
   * `--review` was not passed. Bundled rather than spread across the context
   * so the "review is off" case is a single absent field.
   */
  reviewPass?: ReviewPassContext;
  selfHeal?: boolean;
  /** Automatically revert on review rejection. Default: true; false via --no-rollback. */
  rollbackOnFailure?: boolean;
  /** True when --yes was passed — the rollback prompt is unavailable, so no revert. */
  yes?: boolean;
  /** True in autonomous modes (--auto/--loop); rollback never runs unattended. */
  autonomous?: boolean;
  /** Untracked files present before the run, for scoped rollback (#303). */
  baselineUntracked?: string[];
  baselineDirectories?: DirectoryBaseline;
  /** What git ignored before the run: a rollback keeps it. */
  ignoredBefore?: IgnoredBeforeRun;
  /** Per-attempt EventAccumulator (event pipeline path). */
  attemptAccumulator?: EventAccumulator;
  /** Cross-retry EventAccumulator (event pipeline path). */
  runAccumulator?: EventAccumulator;
  /**
   * True when this attempt forked the warm parent and the run has not yet
   * used its one read-only-refusal retry.
   */
  readOnlyRetryAvailable?: boolean;
  /** Task files earlier attempts already committed to the branch (#539). */
  priorAttemptWork?: PriorAttemptWork;
  /**
   * The quick review step, or undefined when it is off. Runs before the
   * review pass; `validate` is the task's validation, run again after its fix.
   * Resolves to the fix when it is still in the tree.
   */
  quickReview?: (
    run: RunRecord,
    validate: () => Promise<{ valid: boolean; reason?: string }>,
  ) => Promise<StandingQuickFix | undefined>;
  /** Called after the review pass with a fix still in the tree; `laterChange` is set when that pass changed its files. */
  onStandingQuickFix?: (fix: StandingQuickFix) => void;
}

/**
 * Process a CLI result that completed without a process-level error.
 * Handles spin detection, completion validation, budget checks, and review gating.
 *
 * When `attemptAccumulator` and `runAccumulator` are provided (event pipeline
 * path), spin detection and budget checking operate directly on the
 * RuntimeEvent stream via the accumulators instead of the legacy SpawnResult.
 */
async function processSuccessfulResult(ctx: SuccessContext): Promise<SuccessAction> {
  const { run, result, accumulated, attempt, store, taskId, projectDir } = ctx;

  // Post-run spin detection: many turns with zero tool calls
  // Event pipeline: use accumulator-derived counts directly
  const spinTurns = ctx.attemptAccumulator
    ? ctx.attemptAccumulator.maxTurn
    : result.turns;
  const spinToolCount = ctx.attemptAccumulator
    ? ctx.attemptAccumulator.toolCalls.count
    : result.toolCalls.length;

  if (isSpinningRun(spinTurns, spinToolCount)) {
    syncRunFromAccumulated(run, accumulated, attempt);
    run.status = "failed";
    run.error = `Agent spin detected: ${spinTurns} turns with 0 tool calls.`;
    info(`\n${run.error}`);
    await handleRunFailure(store, taskId, "deferred", "spin_detected", run.error);
    return "break";
  }

  // Validate completion: require meaningful changes — except on a parent whose
  // children are all completed, where closing it is the whole task.
  const finalizeReadyParent = await isFinalizeReadyParent(store, taskId);
  const validation = await validateCompletion(projectDir, {
    testCommand: ctx.testCommand,
    startingHead: ctx.startingHead,
    selfHeal: ctx.selfHeal,
    testMaxWorkers: ctx.testMaxWorkers,
    validationSlot: ctx.validationSlot,
    baselineUntracked: ctx.baselineUntracked,
    finalizeReadyParent,
  });

  syncRunFromAccumulated(run, accumulated, attempt);

  // Post-run token budget check (CLI provider can only check after run)
  // Event pipeline: use cross-retry accumulator totals directly
  const budgetUsage = ctx.runAccumulator
    ? ctx.runAccumulator.tokenUsage.total
    : run.tokenUsage;
  const budgetCheck = checkTokenBudget(budgetUsage, ctx.tokenBudget);
  if (budgetCheck.exceeded) {
    run.status = "budget_exceeded";
    run.summary = result.summary;
    run.error = formatBudgetExceeded(budgetCheck);
    info(`\n${run.error}`);
    await handleRunFailure(store, taskId, "pending", "budget_exceeded", run.error);
    return "break";
  }

  if (validation.valid) {
    // The same validation again, on the tree a fix or repair changed.
    const revalidate = () =>
      validateCompletion(projectDir, {
        testCommand: ctx.testCommand,
        startingHead: ctx.startingHead,
        selfHeal: ctx.selfHeal,
        testMaxWorkers: ctx.testMaxWorkers,
        validationSlot: ctx.validationSlot,
        baselineUntracked: ctx.baselineUntracked,
        finalizeReadyParent,
      });

    // Quick review first: fresh reviewers read the validated diff. What it
    // found is recorded on the run and fails no task, unless its fix is held.
    const quickFix = await ctx.quickReview?.(run, revalidate);
    const quickFixContents = () => quickFix?.contents().catch(() => undefined);
    const beforeReview = ctx.reviewPass && await quickFixContents();
    // finalizeRun refuses the completion then. A review could not be used, and
    // a rejected diff would be rolled back, which a person needs to recover.
    const fixHeld = heldQuickFix(run) !== undefined;

    // Adversarial review pass — runs BEFORE the diff gate and before the
    // commit prompt, so any must-fix repairs it makes are part of what the
    // human approves and part of the commit the run produces.
    if (ctx.reviewPass && !fixHeld) {
      await runReview(ctx.reviewPass, {
        run,
        taskId,
        projectDir,
        startingHead: ctx.startingHead,
        sessionId: result.sessionId,
        inheritedBackgroundWait:
          run.backgroundResume !== undefined || result.backgroundWait !== undefined,
        validate: revalidate,
      });
    }
    // Undoing a file the review pass changed too would take its repair away.
    // Files that cannot be read count as changed: an undo would be a guess.
    if (quickFix) {
      const afterReview = ctx.reviewPass && await quickFixContents();
      const laterChange = !ctx.reviewPass || (beforeReview !== undefined && beforeReview === afterReview)
        ? undefined
        : beforeReview === undefined || afterReview === undefined
          ? "its files could not be read to tell whether a later review pass changed them"
          : "a later review pass changed the same files";
      ctx.onStandingQuickFix?.(laterChange ? { ...quickFix, laterChange } : quickFix);
    }

    // Diff-approval gate
    if (ctx.approveDiff && !fixHeld) {
      const reviewGate = await runReviewGate(projectDir, store, taskId, run, {
        rollbackOnFailure: ctx.rollbackOnFailure,
        yes: ctx.yes,
        autonomous: ctx.autonomous,
        baselineUntracked: ctx.baselineUntracked,
        baselineDirectories: ctx.baselineDirectories,
        ignoredBefore: ctx.ignoredBefore,
      });
      if (reviewGate.rejected) {
        run.summary = result.summary;
        return "break";
      }
    }

    // Success
    run.status = "completed";
    run.summary = result.summary;
    // Note: PRD status update deferred to performCommitPromptIfNeeded
    // so it's staged alongside code changes in the same commit.
  } else if (
    isReadOnlyRefusal({
      forked: ctx.readOnlyRetryAvailable === true,
      noChanges: !validation.hasChanges,
      toolNames: result.toolCalls.map((c) => c.tool),
      priorAttemptWorkOnBranch: ctx.priorAttemptWork !== undefined,
    })
  ) {
    // A fork that never tried to edit: the inherited orientation turn won.
    // Not a task failure — the caller re-spawns cold once.
    const reason = describeReadOnlyRefusal(result.summary);
    run.readOnlyRefusal = { reason };
    info(`\n⚠ ${reason}. Retrying this task once with a cold spawn.`);
    await toolRexAppendLog(store, taskId, {
      event: "read_only_refusal_retried",
      detail: `${reason}. Re-spawned cold once.`,
    });
    return "read-only-retry";
  } else {
    // Completion rejected — no meaningful changes
    const prior = ctx.priorAttemptWork;
    // The refusal check stood down only because earlier attempts own the work.
    const suppressed =
      prior !== undefined &&
      isReadOnlyRefusal({
        forked: ctx.readOnlyRetryAvailable === true,
        noChanges: !validation.hasChanges,
        toolNames: result.toolCalls.map((c) => c.tool),
      });
    const explanation = suppressed ? describePriorAttemptWork(prior, taskId) : undefined;
    run.status = "failed";
    run.summary = result.summary;
    run.error = explanation ? `${validation.reason} ${explanation}` : validation.reason;
    info(`\nCompletion rejected: ${run.error}`);
    info(formatValidationResult(validation));
    if (suppressed) {
      run.diagnostics ??= { tokenDiagnosticStatus: "unavailable", parseMode: "unknown", notes: [] };
      run.diagnostics.notes.push(suppressionNote(prior));
    }
    await handleRunFailure(
      store,
      taskId,
      "pending",
      "completion_rejected",
      explanation ? `${formatValidationResult(validation)}\n${explanation}` : formatValidationResult(validation),
    );
  }

  return "break";
}

// ── Error result processing ───────────────────────────────────────────────

/** Whether the spawn was stopped by the run's own interrupt, time, turn or spend bound. */
function stoppedByRunBound(result: SpawnResult): boolean {
  return Boolean(result.aborted || result.timedOut || result.turnCapExceeded || result.budgetExceeded);
}

/** Return value from processErrorResult indicating whether the loop should break. */
type ErrorAction = "break" | "retry";

interface ErrorContext {
  run: RunRecord;
  result: SpawnResult;
  accumulated: AccumulatedState;
  attempt: number;
  store: PRDStore;
  taskId: string;
  retryConfig: RetryConfig;
  vendor: string;
  /** A failed Codex continuation cannot resume again or replay the task cold. */
  codexContinuation?: "retry" | "unfinished-work";
}

/**
 * Process a CLI result that completed with a process-level error.
 * Classifies as transient (retry with backoff) or permanent (fail immediately).
 */
async function processErrorResult(ctx: ErrorContext): Promise<ErrorAction> {
  const { run, result, accumulated, attempt, store, taskId, retryConfig, vendor } = ctx;

  // The run's own bounds stopped this spawn. None is transient: the operator
  // interrupted, or a cap was reached, and a retry would only spend past it.
  if (result.aborted) {
    syncRunFromAccumulated(run, accumulated, attempt);
    run.status = "cancelled";
    run.summary = result.summary;
    run.error = result.aborted.reason;
    await handleRunFailure(store, taskId, "pending", "task_cancelled", run.error);
    return "break";
  }
  if (result.budgetExceeded) {
    syncRunFromAccumulated(run, accumulated, attempt);
    run.status = "budget_exceeded";
    run.summary = result.summary;
    run.error = result.budgetExceeded.message;
    await handleRunFailure(store, taskId, "pending", "budget_exceeded", run.error);
    return "break";
  }
  if (result.timedOut || result.turnCapExceeded) {
    syncRunFromAccumulated(run, accumulated, attempt);
    run.status = "timeout";
    run.summary = result.summary;
    run.error = result.error;
    await handleRunFailure(store, taskId, "deferred", "task_timeout", run.error!);
    return "break";
  }

  // A livelock is terminal by construction: the spawn was killed because the
  // agent was repeating itself, and a retry re-enters the same loop with the
  // same brief. Checked before the transient classifier rather than relying on
  // the message not matching one of its patterns.
  if (result.livelock) {
    syncRunFromAccumulated(run, accumulated, attempt);
    run.status = "failed";
    run.summary = result.summary;
    run.error = result.livelock.message;
    await handleRunFailure(store, taskId, "deferred", "livelock_detected", run.error);
    return "break";
  }

  // A rejected model requires an explicit operator choice, not a retry.
  const diagnosis = classifyLLMError(new Error(result.error!), vendor as LLMVendor);
  if (diagnosis.code === "NDX_CLI_INVALID_CONFIGURATION") {
    syncRunFromAccumulated(run, accumulated, attempt);
    run.status = "failed";
    run.summary = result.summary;
    run.error = `${result.error}\n${diagnosis.suggestion}`;
    await handleRunFailure(store, taskId, "deferred", "task_failed", run.error);
    return "break";
  }

  // Authentication / session loss is never transient: retrying just burns
  // turns and cascades the same failure. Detect it first — before the
  // transient check that would otherwise treat a bare "claude exited with
  // code N" as retryable — and fail immediately with re-auth guidance.
  // The task stays pending: it did nothing wrong, and is runnable once the
  // vendor CLI can sign in.
  if (isAuthError(result.error!)) {
    syncRunFromAccumulated(run, accumulated, attempt);
    run.status = "failed";
    run.summary = result.summary;
    run.error = `${diagnosis.message} ${diagnosis.suggestion}`;
    await handleRunFailure(store, taskId, "pending", "auth_error", run.error);
    return "break";
  }

  if (ctx.codexContinuation) {
    syncRunFromAccumulated(run, accumulated, attempt);
    const transient = isTransientError(result.error!);
    run.status = transient ? "error_transient" : "failed";
    run.summary = result.summary;
    run.error =
      `Codex ${ctx.codexContinuation} continuation failed during attempt ${attempt + 1}/${retryConfig.maxRetries + 1}. ` +
      "Stopping recovery without another resume or cold replay. " +
      `Last error: ${result.error}`;
    info(`\n${run.error}`);
    await handleRunFailure(store, taskId, transient ? "pending" : "deferred", "codex_continuation_failed", run.error);
    return "break";
  }

  if (!isTransientError(result.error!)) {
    // Non-transient error: fail immediately
    syncRunFromAccumulated(run, accumulated, attempt);
    run.status = "failed";
    run.summary = result.summary;
    run.error = result.error;
    await handleRunFailure(store, taskId, "deferred", "task_failed", run.error!);
    return "break";
  }

  // Transient error — log with vendor, batch identifier, and attempt number
  // so operators can correlate retries across multi-task self-heal runs.
  await toolRexAppendLog(store, taskId, {
    event: "transient_error",
    detail: `[${vendor}] batch "${taskId}" attempt ${attempt + 1}/${retryConfig.maxRetries + 1}: ${result.error}`,
  });

  if (attempt < retryConfig.maxRetries) {
    const delay = computeDelay(attempt, retryConfig.baseDelayMs, retryConfig.maxDelayMs);
    info(`retry ${attempt + 1}/${retryConfig.maxRetries}: transient error, waiting ${delay}ms`);
    emitRunEvent("retry", `Retrying after a transient error (${attempt + 1}/${retryConfig.maxRetries})`, {
      detail: result.error,
      counts: { attempt: attempt + 1, maxAttempts: retryConfig.maxRetries, delayMs: delay },
    });
    await sleep(delay);
    return "retry";
  }

  // Retries exhausted
  syncRunFromAccumulated(run, accumulated, attempt);
  run.status = "error_transient";
  run.summary = result.summary;
  run.error = result.error;

  await handleRunFailure(
    store, taskId, "pending", "task_transient_exhausted",
    `All ${retryConfig.maxRetries + 1} attempts failed with transient errors. Last: ${result.error}`,
  );
  return "break";
}

// ── Main CLI loop ─────────────────────────────────────────────────────────

export async function cliLoop(opts: CliLoopOptions): Promise<CliLoopResult> {
  const { config, store, projectDir, henchDir, dryRun } = opts;

  // Merge CLI flag with config file, giving precedence to CLI flags
  const autonomous = opts.autonomous === true || config.autonomous === true;

  const model = opts.model ?? config.model;
  // An escalated attempt runs on another vendor; making it the active one in
  // the config means the adapter, the binary and its environment all follow.
  const llmConfig = withVendorOverride(await loadLLMConfig(henchDir), opts.vendorOverride);
  const vendor = resolveLLMVendor(llmConfig);
  const eventModel = resolveCliEventModel(vendor, llmConfig, model, opts.spawnModel);

  // Resolve the vendor adapter — replaces the old dispatchVendorSpawn switch
  const adapter = resolveVendorAdapter(vendor);

  // Shared: assemble brief, format, build system prompt + envelope, display task info
  // The brief sent to the agent is rebuilt once the run record exists (see
  // briefForRun): its commit trailers name the run.
  const { brief, taskId, briefText: selectionBriefText, systemPrompt } = await prepareBrief(
    store, config, opts.taskId,
    { excludeTaskIds: opts.excludeTaskIds, epicId: opts.epicId, tags: opts.tags, assignee: opts.assignee, projectDir, claims: opts.claims, wouldResetIds: opts.wouldResetIds },
    { priorAttempts: opts.priorAttempts, runHistory: opts.runHistory },
    opts.extraContext,
  );

  // Shared: dry run path
  if (dryRun) {
    const run = executeDryRun({
      label: "CLI",
      briefText: selectionBriefText,
      systemPrompt,
      taskId,
      taskTitle: brief.task.title,
      model,
      extraInfo: [{ heading: "Provider", content: `cli (${vendor} binary)` }],
      invocationContext: "cli",
    });
    return { run };
  }

  const policyLimitations = codexGuardLimitations(vendor, "cli",
    opts.reviewPass ? opts.reviewMode : "off", opts.reviewVendor);
  if (policyLimitations) stream("Guard", policyLimitations);

  // Shared: transition task to in_progress
  // Confinement: Codex runs inside its own sandbox; the Claude CLI runs
  // inside ours, and an autonomous run never runs it unconfined by accident.
  // Checked before the task is claimed, so a refusal leaves the PRD untouched.
  let vendorCliSandbox: RunRecord["vendorCliSandbox"];
  if (vendor === LLM_VENDOR.CLAUDE) {
    const sandboxPosture = resolveSandboxPosture(projectDir).posture;
    vendorCliSandbox = sandboxPosture.state;
    assertSandboxReady(sandboxPosture, autonomous, projectDir);
    stream("Guard", formatSandboxPosture(sandboxPosture));
    // Read on the host now, so the confined CLI is handed the slot directory.
    if (sandboxPosture.state === "confined") startHostIdentityLookup();
  } else {
    stream("Guard", `sandbox: managed by the ${vendor} CLI`);
    // A self-confined session gets the slot directory too; see `spawnVendorProcess`.
    if (isSelfConfinedVendorSession(projectDir, vendor)) startHostIdentityLookup();
  }

  await transitionToInProgress(store, taskId, brief.task.status);

  // Build the execution policy from guard config (needed for diagnostics at init)
  const policy: ExecutionPolicy = {
    ...DEFAULT_EXECUTION_POLICY,
    allowedCommands: config.guard.allowedCommands,
    // Scope git to the guard allowlist so CLI-mode spawns get subcommand-level
    // git permissions (Bash(git commit:*), …) instead of a blanket Bash(git:*),
    // matching the API-provider guard and keeping reset/clean/revert/push off
    // the auto-approve list.
    allowedGitSubcommands: config.guard.allowedGitSubcommands,
  };

  // The review the run is launched with, resolved up front so the record
  // carries it from its first save (the Live page shows a Review tab from the
  // start, and says which setting chose the model).
  // Pair review: the other vendor's CLI reviews, so its model, binary and
  // credentials are resolved for *that* vendor. `run.ts` has already refused
  // a pair run whose reviewer is missing or the executor's own vendor.
  const pairVendor = opts.reviewPass && opts.reviewMode === "pair" ? opts.reviewVendor : undefined;
  if (opts.reviewPass && opts.reviewMode === "pair" && pairVendor === undefined) {
    throw new Error('reviewMode "pair" needs a reviewVendor');
  }
  const reviewVendor: LLMVendor = pairVendor ?? vendor;
  const reviewModel = opts.reviewPass ? resolveReviewModel(reviewVendor, llmConfig, opts.reviewModel) : undefined;

  // Shared: initialize run record + capture start memory snapshot
  const { run, memoryCtx } = await initRunRecord({
    reviewPlan: reviewModel === undefined
      ? undefined
      : {
        ...(pairVendor ? { mode: "pair" as const, vendor: pairVendor } : {}),
        model: reviewModel,
        modelSource: reviewModelSource(reviewVendor, llmConfig, opts.reviewModel),
        optional: opts.reviewOptional === true,
      },
    taskId,
    taskTitle: brief.task.title,
    model,
    henchDir,
    projectDir,
    vendor,
    sandbox: policy.sandbox,
    ...(vendorCliSandbox ? { vendorCliSandbox } : {}),
    approvals: policy.approvals,
    parseMode: adapter.parseMode,
    invocationContext: "cli",
    // The tier of the model actually sent, so `ndx usage` prices the run it
    // ran. The routed tier is the fallback for a caller that resolved no
    // settings of its own — it is what this line used to record
    // unconditionally, which filed every `--model opus` run as "standard".
    weight: opts.modelWeight ?? resolveTaskModel("agent.execute", llmConfig, { vendor }).tier,
    ...(opts.modelSource !== undefined ? { modelSource: opts.modelSource } : {}),
    criteriaCount: brief.task.acceptanceCriteria?.length,
    permissionMode: opts.permissionMode,
    ...(opts.loop ? { loop: opts.loop } : {}),
    ...(opts.escalation ? { escalation: opts.escalation } : {}),
  });

  if (policyLimitations) {
    run.diagnostics ??= { tokenDiagnosticStatus: "unavailable", parseMode: adapter.parseMode, notes: [] };
    run.diagnostics.notes.push(policyLimitations);
  }

  // The brief as sent: the run's commit trailers included, so the agent's own
  // commits carry N-DX-Item (the autoCommit path writes no trailers of hench's).
  const { briefText, envelope: baseEnvelope } = briefForRun(brief, run, config, opts.extraContext);

  // Bound the brief text to the vendor's effective context character limit.
  // This prevents the combined prompt (system + brief) from exceeding the
  // vendor's context window.  Use the vendor/model resolver from llm-gateway
  // to select the appropriate limit rather than a Claude-specific constant.
  const contextCharLimit = VENDOR_CONTEXT_CHAR_LIMITS[vendor];
  const boundedBriefText = briefText.length > contextCharLimit
    ? briefText.slice(0, contextCharLimit)
    : briefText;

  // CLI-specific: load config for CLI path and env resolution
  const cliBinary = resolveVendorCliPath(llmConfig, config);
  // The session's shell inherits this, so the agent's own test runs are
  // capped like the gate's.
  const cliEnv = resolveSessionCliEnv(llmConfig, config, "CLI environment", (line) => {
    detail(line, { captureWhenQuiet: true });
  });

  const configuredEffort = vendor === LLM_VENDOR.CODEX
    ? resolveTaskModel("agent.execute", llmConfig).effort
    : resolveAgentCliEffort(opts.spawnModel ?? model, llmConfig);
  const executionEffort = vendor === LLM_VENDOR.CODEX
    ? await resolveCodexCliEffort(opts.spawnModel, configuredEffort, { binary: cliBinary, env: cliEnv, cwd: projectDir }, "agent.execute")
    : configuredEffort;

  // Pin the spawned session's MCP servers to *this* project directory, so the
  // agent's PRD writes land in the worktree the run is executing in. Without
  // this the session inherits Claude Code's registrations for the repository,
  // and a local-scope entry pinning another checkout silently redirects every
  // `update_task_status` there — the per-workspace PRD lock cannot help,
  // because the write never reaches this workspace at all.
  //
  // Claude only: no other adapter honours `--mcp-config`, and the pre-flight
  // warns for those instead.
  //
  // A claude pair reviewer captures findings to the PRD too, so it needs the
  // same pin even when the executor is codex.
  let mcpConfigPath: string | undefined;
  let reviewerMcpConfigPath: string | undefined;
  if (vendor === LLM_VENDOR.CLAUDE || reviewVendor === LLM_VENDOR.CLAUDE) {
    const prepared = await prepareAgentMcpConfig({ henchDir, runId: run.id, projectDir });
    if (prepared.ok) {
      if (vendor === LLM_VENDOR.CLAUDE) mcpConfigPath = prepared.path;
      if (reviewVendor === LLM_VENDOR.CLAUDE) reviewerMcpConfigPath = prepared.path;
    } else {
      detail(
        `MCP servers: inheriting the session's registrations ` +
          `(${LAUNCHER_REJECTION_DETAIL[prepared.reason]}). ` +
          `PRD writes are not pinned to ${projectDir}.`,
      );
    }
  }

  // Assemble the review-pass context once, if `--review` is on. Building it
  // here rather than at the call site keeps the per-attempt success path free
  // of config resolution, and makes "review is off" a single undefined value.
  const liveProgress = createLiveSpawnProgress();

  // Bounds every vendor spawn in this run carries: the operator's interrupt,
  // the per-session wall clock, and the USD spend caps. The work spawn adds
  // the turn cap on top.
  const maxTurns = opts.maxTurns ?? config.maxTurns;
  // Declared here, ahead of the attempts that fill it, because the spend gate
  // reads it and a gate-only retry's review can spawn before the first attempt.
  const accumulated = createAccumulatedState();
  const sessionTimeout = config.guard.sessionTimeout ?? DEFAULT_SESSION_TIMEOUT_MS;
  const spendGate = createSpendGate({
    limits: { maxCostUsdPerRun: config.maxCostUsdPerRun, maxCostUsdPerDay: config.maxCostUsdPerDay },
    henchDir,
    runId: run.id,
    currentRunUsd: () => currentRunSpendUsd({ accumulated, run, model: eventModel, reviewModel }),
  });
  const spawnBounds: Pick<SpawnWithAdapterOptions, "abortSignal" | "timeoutMs" | "spendGate"> = {
    ...(opts.abortSignal ? { abortSignal: opts.abortSignal } : {}),
    timeoutMs: sessionTimeout,
    ...(spendGate ? { spendGate } : {}),
  };

  let codexWorkSession: { id: string; identity: string | undefined } | undefined;
  const reuseIdentity = (spawnModel: string, spawnPolicy: ExecutionPolicy, permissionMode: string) =>
    codexReuseIdentity({ binary: cliBinary, env: cliEnv, cwd: projectDir,
      model: spawnModel, policy: spawnPolicy, permissionMode });

  const reviewPassContext: ReviewPassContext | undefined = reviewModel !== undefined
    ? {
        // A pair reviewer is the other vendor's CLI: its own adapter, binary
        // and environment, so it authenticates as itself and never inherits
        // the executor's credentials.
        adapter: pairVendor ? resolveVendorAdapter(pairVendor) : adapter,
        vendor: reviewVendor,
        cliBinary: pairVendor ? resolveVendorCliPath({ ...llmConfig, vendor: pairVendor }, config) : cliBinary,
        cliEnv: pairVendor
          ? resolveSessionCliEnv({ ...llmConfig, vendor: pairVendor }, config, `${pairVendor} reviewer environment`, (line) => {
            detail(line, { captureWhenQuiet: true });
          })
          : cliEnv,
        ...(pairVendor
          ? {
              mode: "pair" as const,
              taskBrief: pairTaskBrief(brief.task),
              // The fix rounds run on the executor's own vendor, binary and environment.
              fix: {
                adapter,
                vendor,
                cliBinary,
                cliEnv,
                model: eventModel,
                spawnModel: opts.spawnModel,
                effort: executionEffort,
                mcpConfigPath,
                rounds: opts.reviewRounds ?? config.review?.rounds ?? DEFAULT_REVIEW_ROUNDS,
              },
            }
          : {}),
        policy,
        canResumeCodex: (id, reviewModel, reviewPolicy, permissionMode) =>
          id === codexWorkSession?.id && sameCodexSessionIdentity(codexWorkSession?.identity,
            reuseIdentity(reviewModel, reviewPolicy, permissionMode)),
        henchDir,
        reviewModel,
        effort: reviewVendor === LLM_VENDOR.CODEX
          ? await resolveCodexCliEffort(reviewModel, resolveTaskModel("agent.review", llmConfig).effort, {
              binary: pairVendor ? resolveVendorCliPath({ ...llmConfig, vendor: pairVendor }, config) : cliBinary,
              env: pairVendor ? resolveSessionCliEnv({ ...llmConfig, vendor: pairVendor }, config, "review effort", (line) => detail(line, { captureWhenQuiet: true })) : cliEnv,
              cwd: projectDir,
            }, "agent.review")
          : resolveAgentCliEffort(reviewModel, llmConfig, "agent.review"),
        // The reviewer has to be able to apply must-fixes and run the
        // project's checks. `plan` would leave it able to do neither, so the
        // review pass always runs with edit permission regardless of the
        // posture chosen for the work spawn — a reviewer that can only
        // describe a fix is the interactive workflow, not this one.
        permissionMode: "acceptEdits",
        autonomous: autonomous || opts.yes === true || process.stdin.isTTY !== true,
        testGateFollows: config.skipFullTestGate !== true,
        taskTitle: brief.task.title,
        mcpConfigPath: reviewerMcpConfigPath,
        pidHolder: liveProgress,
        spawnBounds,
        configBackstop: opts.configBackstop,
      }
    : undefined;

  // Shared: capture HEAD before agent runs
  const startingHead = captureStartingHead(projectDir);
  // Snapshot untracked files before the agent runs, so a rollback removes only
  // the files the agent creates — never the user's pre-existing work (#303).
  const baselineUntracked = await captureBaselineUntracked(projectDir);
  const baselineDirectories = await captureBaselineDirectories(projectDir);
  // Snapshot everything already dirty, so the run's own work can be told
  // apart from the operator's at commit time (see stageRunWork).
  const baselineDirty = await captureBaselineDirty(projectDir);
  // Read now: once the run takes a rule away, nothing tells these files from new ones.
  const ignoredBefore = await readIgnoredBeforeRun(projectDir);

  // Quick review: fresh reviewers of the executor's own vendor, on the review
  // model, each one model call with no tools. Bounded like every other
  // session of the run: its interrupt and time limit reach each call, and the
  // cost limits are checked before the first.
  const quickReviewOpts = opts.quickReview;
  // Its fix, for finalizeRun to keep, undo or hold.
  const standingQuickFix: { fix?: StandingQuickFix } = {};
  // Its own record of the tree, taken before the agent starts: the baselines
  // above read a failed git as a clean tree, and would show the operator's work.
  const treeBefore = quickReviewOpts ? await readQuickReviewBaseline(projectDir, ignoredBefore) : undefined;
  const quickReview = quickReviewOpts && treeBefore
    ? (() => {
        const model = resolveReviewModel(vendor, llmConfig, undefined);
        const reviewerOptions = {
          vendor, llmConfig, cliBinary, cliEnv, model,
          effort: resolveTaskModel("agent.review", llmConfig, { vendor }).effort,
          timeoutMs: sessionTimeout,
          ...(opts.abortSignal ? { signal: opts.abortSignal } : {}),
        };
        const reviewer = quickReviewSupported(vendor) ? createQuickReviewer(reviewerOptions) : undefined;
        // The check of the fix: the same call on the same model, with its own instructions.
        const checker = reviewer && createQuickReviewer({ ...reviewerOptions, systemPrompt: QUICK_CHECK_PROMPT });
        // The fix session is the executor's vendor, binary, model and
        // environment, started fresh.
        const budgetReached = (): string | undefined => {
          const check = checkTokenBudget(run.tokenUsage, config.tokenBudget);
          return check.exceeded ? formatBudgetExceeded(check) : undefined;
        };
        const fixContext: Omit<QuickFixSessionContext, "treeBefore"> = {
          adapter, vendor, cliBinary, cliEnv, policy,
          model: eventModel,
          spawnModel: opts.spawnModel,
          effort: executionEffort,
          projectDir,
          henchDir,
          maxTurns,
          budgetReached,
          pidHolder: liveProgress,
          spawnBounds,
          configBackstop: opts.configBackstop,
        };
        // From the checked record: `startingHead` is undefined when git failed, and a
        // diff against HEAD would then miss what the run committed.
        const base = "unavailable" in treeBefore ? undefined : treeBefore.baseline.origin.startHead;
        return async (run: RunRecord, validate: () => Promise<{ valid: boolean; reason?: string }>) => {
          const { standing } = await runQuickReviewStep({
            validate,
            run, reviews: quickReviewOpts.reviews, model,
            taskTitle: brief.task.title, taskBrief: pairTaskBrief(brief.task), base,
            preflight: async () => {
              if (!reviewer) return `the ${vendor} vendor has no CLI to run quick reviewers on`;
              if (opts.abortSignal?.aborted) return describeAbortReason(opts.abortSignal.reason);
              if ("unavailable" in treeBefore) return `could not read the working tree before the run: ${treeBefore.unavailable}`;
              const moved = checkRunGitOrigin(projectDir, treeBefore.baseline.origin);
              if (moved) return `the diff would be another checkout's: ${moved}`;
              return budgetReached() ?? (await spendGate?.())?.message;
            },
            stopped: () => opts.abortSignal?.aborted === true,
            collect: async () => {
              // Refused above; never collect without the record.
              if ("unavailable" in treeBefore) throw new Error(treeBefore.unavailable);
              return collectQuickReviewDiff(projectDir, base, { bookkeepingPaths: BOOKKEEPING_PATHS, ...treeBefore.baseline });
            },
            review: (prompt) => reviewer!(prompt),
            ...(checker ? { check: checker } : {}),
            save: () => saveRun(henchDir, run),
            charge: (usage) => chargeQuickReviewToRun(run, usage, model, vendor),
            price: (spend, priceModel) => priceRunUsd({ tokenUsage: spend, model: priceModel }),
            fix: async (message, findings) => {
              // As in collect.
              if ("unavailable" in treeBefore) throw new Error(treeBefore.unavailable);
              return runQuickFixSession({ ...fixContext, treeBefore: treeBefore.baseline }, run, message, findings.length);
            },
            writeReport: (findings) =>
              writeQuickReviewReport(henchDir, { runId: run.id, taskId: run.taskId, model, findings }),
            saveReply: (source, text) => writeQuickReviewReply(henchDir, run.id, source, text),
          });
          return standing;
        };
      })()
    : undefined;

  // The previous run failed only at the test gate with its work committed:
  // re-run the gate instead of an agent session (#539). No heartbeat, warm
  // parent or spawn — there is nothing for an agent to do.
  const gateOnly = await planGateOnlyRetry({ projectDir, taskId, runHistory: opts.runHistory, claims: opts.claims });
  if (gateOnly) {
    await executeGateOnlyRetry({
      plan: gateOnly,
      run,
      memoryCtx,
      review: reviewPassContext
        ? async (base) => {
            await runReview(reviewPassContext, {
              run, taskId, projectDir, startingHead: base, sessionId: undefined,
              validate: () =>
                validateCompletion(projectDir, {
                  testCommand: brief.project.testCommand,
                  startingHead: base,
                  selfHeal: config.selfHeal,
                  testMaxWorkers: config.testGate?.maxWorkers,
                  validationSlot: validationSlotFromConfig(config, projectDir, { signal: opts.abortSignal, print: info }),
                  baselineUntracked,
                }),
            });
          }
        : undefined,
      finalize: {
        claims: opts.claims,
        henchDir,
        projectDir,
        config,
        testCommand: brief.project.testCommand,
        selfHeal: config.selfHeal,
        rollbackOnFailure: opts.rollbackOnFailure,
        yes: opts.yes,
        autonomous,
        store,
        autoCommit: config.autoCommit === true,
        skipFullTestGate: config.skipFullTestGate,
        baselineUntracked,
        baselineDirectories,
        baselineDirty,
        ignoredBefore,
        reviewOptional: opts.reviewOptional,
        // Stops a retried gate still queued for the validation slot.
        abortSignal: opts.abortSignal,
      },
    });
    return { run };
  }

  const retryConfig: RetryConfig = config.retry ?? {
    maxRetries: 3,
    baseDelayMs: 2000,
    maxDelayMs: 30000,
  };

  const tokenMetadata: SpawnTokenMetadata = { vendor, model: eventModel };
  const useEventPipeline = config.useEventPipeline ?? false;

  // Event pipeline: cross-retry accumulator that collects events from all attempts.
  // Spin detection uses the per-attempt accumulator; budget checking uses this
  // cross-retry accumulator so it sees total token usage across all retries.
  const runAccumulator = useEventPipeline ? new EventAccumulator() : undefined;

  // Livelock detection spans the whole task, not one spawn: a retry re-enters
  // the same brief, so a repetition that straddles two attempts is the same
  // repetition. The detector clears itself whenever the agent writes a file.
  const livelock = createLivelockDetector({ threshold: config.livelockThreshold });

  // Counters for the in-flight spawn (`liveProgress`, created above), folded
  // onto the record by the heartbeat.

  // Start heartbeat — writes lastActivityAt to disk periodically so the CLI
  // subprocess doesn't appear stale to the web dashboard during long tool calls,
  // and carries the in-flight spawn's turns and tokens so the dashboard does not
  // read a busy run as an idle one (GH #362).
  recordClaimLoss(opts.claims, run, henchDir);
  const heartbeat = startHeartbeat(henchDir, run, undefined, () => {
    run.turns = accumulated.turns + liveProgress.turns;
    run.tokenUsage = heartbeatTokenUsage(accumulated.tokenUsage, liveProgress.tokenUsage, run);
    // Absent between spawns: a stale vendor pid would read as a live child.
    if (liveProgress.vendorPid !== undefined) run.vendorPid = liveProgress.vendorPid;
    else delete run.vendorPid;
  });

  // Start the commit-message watcher.
  //
  // Off by default (`hench.commitMsgTimeoutMs` 0), and the default is the
  // whole point. Armed, this timer fires mid-run and commits whatever is
  // staged at that instant — before the test gate, before the
  // uncommitted-work gate, before the completion is written. That is a
  // commit made ahead of any verification that the task is done, and it
  // stages nothing itself: not the PRD paths, not the review repairs. Worse,
  // `didAutoCommit()` then short-circuits performCommitPromptIfNeeded, so
  // the completion write never reaches a commit at all and the next run's
  // pre-run gate inherits it.
  //
  // What it was for was a run that dies after the agent staged its work but
  // before finalization. That case is covered without committing early: the
  // uncommitted-work gate refuses to record the task done, and the next
  // run's pre-run commit gate offers the leftovers as a checkpoint. Set a
  // positive timeout to restore the timer, knowing it commits unverified.
  const commitWatcher: CommitMsgWatcher = startCommitMsgWatcher(
    { ...commitMsgWatcherOptions(run, taskId, config, projectDir), ...(ignoredBefore ? { ignoredBefore } : {}) },
  );

  // Its commit would move HEAD under the quick review, which then holds a good
  // fix. A fix left in the tree still waits for the review pass and the full
  // gate, and a stopped run is ending: finalizeRun decides what either may commit.
  const quickReviewUntimed: SuccessContext["quickReview"] = quickReview && (async (run, validate) => {
    await commitWatcher.pause();
    const standing = await quickReview(run, validate);
    if (!standing && !heldQuickFix(run) && !opts.abortSignal?.aborted) commitWatcher.resume();
    return standing;
  });

  // Prompt section diagnostics — captured on first attempt, stored on run record.
  let promptSectionDiagnostics: PromptSectionDiagnostic[] | undefined;

  // Emit the Agent Run banner exactly once per run, before the retry loop.
  // Retries are surfaced as lighter subsection lines inside the loop so a
  // single run renders as one start banner, N attempt markers, one end.
  section(
    opts.loop !== undefined
      ? `Agent Run #${opts.loop.iteration}${opts.spawnModel ? ` (${opts.spawnModel})` : ""} start`
      : `Agent Run${opts.spawnModel ? ` (${opts.spawnModel})` : ""}`,
  );

  // Warm-parent session: when the fork strategy is available, establish (or
  // reuse) one read-only orientation session and fork every task spawn from
  // it, so no task re-pays cold-start context or re-explores the repo.
  // `cliLoop` runs once per task, so the cache — not loop plumbing — is what
  // makes orientation happen once per loop and persist across invocations.
  const forkCapability = vendor === "codex" && config.provider === "cli" &&
    config.sessionStrategy !== "batch" && config.sessionStrategy !== "cold"
    ? codexSessionDriver.probeFork?.(cliBinary, cliEnv, projectDir) : undefined;
  if (forkCapability && (!forkCapability.supported || !forkCapability.reusable)) {
    const reason = forkCapability.supported ? "Codex account identity is opaque" : forkCapability.reason;
    detail(`Warm session: ${reason}; continuing with cold spawns`);
  }
  const sessionStrategy = resolveSessionStrategy({
    codexForkSupported: forkCapability?.supported === true && forkCapability.reusable === true,
    vendor,
    provider: config.provider,
    configured: config.sessionStrategy,
  });

  // Sweep the scopes this strategy will not read. The scope it *does* read is
  // left alone: the strategy's own check is about to reject and clear it with
  // a named reason, and pre-emptively deleting it here would turn that
  // diagnostic into a bare "no chain". Best-effort — eviction is tidiness, and
  // the admission checks are what actually keep a stale entry out of a run.
  await evictDeadCacheEntries(henchDir, {
    scopes: unusedCacheScopes(sessionStrategy),
    parentMaxAgeHours: config.parentMaxAgeHours,
    batchMaxAgeHours: config.batchMaxAgeHours,
    batchMaxIdleHours: config.batchMaxIdleHours,
  }).catch(() => { /* best effort */ });

  let warmParentId: string | undefined;

  // Batch strategy: resume the *previous task's* session so the transcript
  // accumulates, rather than forking a fixed orientation. `cliLoop` runs once
  // per task, so the chain lives in the cache file and is bounded by
  // tasksPerSession — an unbounded shared transcript costs more on every later
  // turn and lets one task's framing bleed into the next.
  let batchResumeId: string | undefined;
  let batchTaskNumber = 1;
  let batchPreviousTaskTitle: string | undefined;
  const tasksPerSession = config.tasksPerSession ?? DEFAULT_TASKS_PER_SESSION;

  // What a resumed session must still be true of. Computed once and used for
  // both the admission check and the advance, so the chain is always stamped
  // with exactly the identity it was admitted under. The git half comes off
  // the run record, which `initRunRecord` captured from this checkout under
  // these exact names. Only the batch strategy resumes anything, so the other
  // two do not pay for the manifest read.
  const batchIdentity: BatchChainIdentity | undefined =
    sessionStrategy === "batch"
      ? {
          worktreeRoot: run.worktreeRoot ?? "",
          ref: chainRefIdentity(run),
          svFingerprint: await sourcevisionFingerprint(projectDir),
          policyHash: policyFingerprint(policy),
          vendor,
          model: opts.spawnModel ?? "",
        }
      : undefined;

  // The decision this run was started under, recorded on the run record so it
  // outlives the terminal the `detail()` lines below were printed to. Seeded
  // with the cold answer; the two strategies that consult a cache overwrite it.
  run.session = {
    strategy: sessionStrategy,
    outcome: "miss",
    reason:
      sessionStrategy !== "cold"
        ? "not-consulted"
        : config.sessionStrategy === "cold"
          ? "configured-cold"
          // Forking needs a supported CLI surface and a reusable identity;
          // resume support alone does not make a warm parent safe to fork.
          : forkCapability?.supported && !forkCapability.reusable
            ? "identity-unavailable"
            : "fork-unsupported",
  };

  if (sessionStrategy === "batch" && batchIdentity) {
    const chain = await readBatchChain(henchDir);
    const verdict = isBatchChainUsable(chain, {
      identity: batchIdentity,
      tasksPerSession,
      maxAgeHours: config.batchMaxAgeHours,
      maxIdleHours: config.batchMaxIdleHours,
    });
    const chainAgeMs = chain ? cacheEntryAgeMs(chain.createdAt) : undefined;
    if (verdict.usable && chain) {
      batchResumeId = chain.sessionId;
      batchTaskNumber = chain.tasksUsed + 1;
      batchPreviousTaskTitle = chain.lastTaskTitle;
      run.session = {
        strategy: "batch",
        outcome: "hit",
        reason: "chain-continued",
        ageMs: chainAgeMs,
        sessionId: chain.sessionId,
      };
      detail(
        `Batch session: continuing ${chain.sessionId.slice(0, 8)} ` +
          `(task ${batchTaskNumber} of up to ${tasksPerSession})`,
      );
    } else {
      // Any rejection means this task opens a new session. Drop the old chain
      // so a later failure cannot resume a session we have stopped counting.
      if (chain) await clearBatchChain(henchDir);
      const reason = verdict.usable ? "no-chain" : verdict.reason;
      run.session = { strategy: "batch", outcome: "miss", reason, ageMs: chainAgeMs };
      detail(`Batch session: starting fresh (${verdict.usable ? "new chain" : verdict.reason})`);
    }
  }

  if (sessionStrategy === "fork") {
    // Codex binds orientation to the full execution identity without persisting
    // credentials. Preserve Claude's historical parent admission checks.
    const identityHash = vendor === "codex" ? createHash("sha256").update(JSON.stringify([
      run.worktreeRoot ?? projectDir, chainRefIdentity(run), policyFingerprint(policy),
      cliBinary, forkCapability?.version, forkCapability?.identity, config.permissionMode,
      Object.entries(cliEnv ?? process.env).sort(([a], [b]) => a.localeCompare(b)),
    ])).digest("hex") : undefined;
    const decision = await ensureWarmParent({
      identityHash,
      codexOrientationFlags: forkCapability?.orientationFlags,
      adapter,
      vendor,
      cliBinary,
      cliEnv,
      policy,
      henchDir,
      projectDir,
      model: opts.spawnModel ?? "",
      maxAgeHours: config.parentMaxAgeHours,
      mcpConfigPath,
      spawn: (spawnConfig) =>
        spawnWithAdapter({
          adapter,
          spawnConfig,
          cliBinary,
          cliEnv,
          cwd: projectDir,
          tokenMetadata,
          pidHolder: liveProgress,
          ...spawnBounds,
          configBackstop: opts.configBackstop,
        }),
    });
    warmParentId = decision.parentId;
    run.session = {
      strategy: "fork",
      outcome: decision.outcome,
      reason: decision.reason,
      ageMs: decision.ageMs,
      // On a hit this is the parent that was forked. On a miss followed by a
      // fresh orientation there is nothing reused to name, so it stays absent.
      sessionId: decision.outcome === "hit" ? decision.parentId : undefined,
    };
    if (warmParentId) run.parentSessionId = warmParentId;
  }

  // A cached parent is validated against its own metadata, not against the
  // vendor's session store — so a parent the CLI has since forgotten would
  // otherwise fail every task in the loop. The first forked spawn that fails
  // drops the cache, disables forking for the rest of the run, and re-spawns
  // cold without consuming retry budget (the same shape as a plan re-spawn).
  let forkFallbackUsed = false;

  // A fork that ends with no diff and no edit calls treated the inherited
  // orientation as still in force (#473). The parent is not broken, so the
  // cache stays; this run stops forking and re-spawns cold once, again
  // without charging retry budget.
  // Task files earlier attempts already committed: an empty diff over them is
  // finished work, not a read-only refusal (#539). Computed once per run.
  const priorAttemptWork = await findPriorAttemptWork({ projectDir, taskId, runHistory: opts.runHistory });
  let readOnlyRetryUsed = false;
  /** True for the one cold spawn that follows a read-only refusal. */
  let readOnlyRetryPending = false;
  /** Whether the most recent spawn forked the warm parent. */
  let lastSpawnForked = false;

  // Plan-mode bookkeeping: when the spawned Claude session emits an
  // ExitPlanMode tool_use we kill the spawn, prompt the user (or auto-accept
  // when no TTY is attached), and re-spawn with permissionMode=acceptEdits
  // plus the plan threaded back into the brief. Capped to a small number of
  // re-spawns per run to avoid runaway loops if the agent keeps asking.
  let currentPermissionMode = opts.permissionMode;
  let planModeAppendix: string | undefined;
  const MAX_PLAN_RESPAWNS = 2;
  /**
   * Plan re-spawns already made, charged against the retry budget.
   *
   * The outer loop's effective attempt allowance is reduced by this, so a
   * task that spends its budget entering plan mode does not additionally get
   * a full set of failure retries.
   */
  let planRespawnsChargedToRetries = 0;
  let planRespawns = 0;
  let cancelledByUser = false;
  /**
   * One budget for every spawn this task makes, whatever the reason.
   *
   * The retry counter alone cannot bound this: some re-spawn paths
   * deliberately avoid charging it (a plan-mode interception, the
   * stale-parent fork fallback) because nothing was learned about the task.
   * The ledger counts those too, so the allowances add up instead of
   * multiplying.
   */
  const spawnLedger = createSpawnLedger(config.maxSpawnsPerTask);
  /** Reason attributed to the next spawn. */
  let nextSpawnReason: SpawnReason = "initial";
  /**
   * Session to resume for a retry, when the failed attempt reported one.
   *
   * Resuming carries what the attempt already did, so the retry notice's
   * "check the current state of files before re-doing any work" is both
   * redundant and a prompt-growth cost on every retry.
   */
  let retryResumeSessionId: string | undefined;
  /**
   * Session the most recent spawn ran in. On a plain resume the vendor reports
   * the session it continued, so this is the transcript the next batched task
   * should join.
   */
  let lastSessionId: string | undefined;
  /**
   * Session to resume because it ended unfinished with its work uncommitted.
   * Set for exactly one spawn, then cleared.
   *
   * Once per task: a session that ends the same way after being told nothing
   * will notify it is not going to be talked out of it by a second message,
   * so the next occurrence fails the run instead of spawning again.
   */
  let backgroundResumeSessionId: string | undefined;
  let backgroundResumes = 0;
  /**
   * True when the run failed because the session ended waiting a second time.
   * Its work is still in the tree, uncommitted — the same situation as an
   * uncommitted-work refusal, so it gets the same protections: no rollback
   * offer, and the claim held.
   */
  let backgroundWaitFailed = false;

  try {
    for (let attempt = 0; attempt <= retryConfig.maxRetries - planRespawnsChargedToRetries; attempt++) {
      let result!: SpawnResult;
      let codexContinuation: ErrorContext["codexContinuation"];
      let attemptAccumulator: EventAccumulator | undefined;

      // Inner re-spawn loop: handles plan-mode interceptions without
      // consuming retry budget. Exits as soon as a spawn completes without
      // triggering ExitPlanMode (or when the plan-respawn cap is hit / the
      // user rejects the plan).
      while (true) {
        const expectedContinuationSession = backgroundResumeSessionId ?? retryResumeSessionId;
        const codexSpawnIdentity = vendor === "codex"
          ? reuseIdentity(opts.spawnModel ?? "", policy, currentPermissionMode ?? "acceptEdits") : undefined;
        if (vendor === "codex" && backgroundResumeSessionId &&
            !sameCodexSessionIdentity(codexWorkSession?.identity, codexSpawnIdentity)) {
          throw new Error("Codex unfinished session identity changed; refusing to replay work. Restore the execution identity and rerun the task.");
        }
        // Recheck immediately before using a retry handle; backoff may outlive
        // a checkout, credential, model or execution-policy change.
        if (vendor === "codex" && attempt > 0) {
          const admitted = sameCodexSessionIdentity(codexWorkSession?.identity,
            codexSpawnIdentity);
          retryResumeSessionId = admitted ? retryResumeSessionId : undefined;
          // A retry must never return to the shared parent or previous task.
          warmParentId = undefined;
          batchResumeId = undefined;
        }
        // Batch turns after the first arrive in a conversation that already
        // finished a task, so the brief needs an explicit boundary or it
        // reads as a continuation of the previous one.
        const boundaryDivider = batchResumeId
          ? buildTaskBoundaryDivider({
              taskNumber: batchTaskNumber,
              tasksPerSession,
              previousTaskTitle: batchPreviousTaskTitle,
            })
          : "";

        // The retry notice exists to tell a *fresh* session that files from a
        // prior attempt are already on disk. A resumed session was that
        // attempt, so the notice would restate what it just did and grow the
        // prompt on every retry.
        const needsRetryNotice = shouldSendRetryNotice(attempt, retryResumeSessionId);
        // A fork inherits the orientation transcript, which declares itself
        // read-only. Lift that before the brief; a resume continues a session
        // that already left orientation, so it never gets the sentence.
        // Recheck after orientation and on retries: auth/config may have changed
        // while the model was running. Never fork a parent admitted under a
        // different account, binary version or configuration snapshot.
        if (warmParentId && vendor === "codex" && !retryResumeSessionId && !backgroundResumeSessionId) {
          const current = codexSessionDriver.probeFork?.(cliBinary, cliEnv, projectDir);
          if (!current?.supported || !current.reusable || current.version !== forkCapability?.version ||
            current.identity !== forkCapability?.identity) {
            await clearSessionCache(henchDir);
            warmParentId = undefined;
            run.parentSessionId = undefined;
            run.session = { strategy: "cold", outcome: "miss", reason: "identity-changed" };
            detail("Warm session: Codex execution identity changed; continuing with a cold spawn");
          }
        }
        const forkingWarmParent =
          !backgroundResumeSessionId && !retryResumeSessionId && !!warmParentId;
        const briefContent =
          (forkingWarmParent ? `${ORIENTATION_LIFT_NOTICE}\n\n` : "") +
          boundaryDivider +
          (needsRetryNotice
            ? boundedBriefText + buildRetryNotice(attempt, retryConfig.maxRetries, accumulated.turns)
            : boundedBriefText) +
          (readOnlyRetryPending ? buildReadOnlyRetryNotice() : "") +
          (planModeAppendix ? `\n\n${planModeAppendix}` : "");

        // Build the per-attempt PromptEnvelope. On the first attempt with
        // no plan-mode appendix we reuse the base envelope from prepareBrief.
        // Otherwise we rebuild it so the augmented brief is delivered.
        // A background-wait resume sends only the fixed message: the resumed
        // session already holds the task, and repeating the brief would restart it.
        const envelope = backgroundResumeSessionId
          ? createPromptEnvelope([
              { name: "system" as PromptSectionName, content: systemPrompt } as PromptSection,
              { name: "brief" as PromptSectionName, content: WORK_SESSION_RESUME_MESSAGE } as PromptSection,
            ])
          : attempt === 0 && !planModeAppendix && !forkingWarmParent && !readOnlyRetryPending
          ? baseEnvelope
          : createPromptEnvelope([
              { name: "system" as PromptSectionName, content: systemPrompt } as PromptSection,
              { name: "brief" as PromptSectionName, content: briefContent } as PromptSection,
            ]);

        // Use the adapter to build the vendor-specific spawn configuration
        const spawnConfig = adapter.buildSpawnConfig(envelope, policy, {
          model: opts.spawnModel,
          // A matching llm.effort rule for agent.execute, validated against
          // this model. Undefined leaves the flag off so the vendor applies
          // its own default.
          effort: executionEffort,
          permissionMode: currentPermissionMode,
          // Fork the orientation session rather than continuing it, so the
          // parent stays reusable by the next task and this spawn gets its
          // own session id. Retries and plan re-spawns fork the same parent.
          //
          // Batch resumes WITHOUT forking on purpose: the point is a single
          // accumulating transcript, so this task's turns must land in the
          // session the next task will resume.
          // Retry-resume wins over the warm parent: continuing the attempt
          // that just failed is more useful than re-forking orientation, and
          // it is a plain resume (no fork) because we want that transcript.
          // A background-wait resume continues the session that stopped, so it
          // wins over everything and never forks.
          resumeSessionId:
            backgroundResumeSessionId ?? retryResumeSessionId ?? warmParentId ?? batchResumeId,
          forkSession: forkingWarmParent ? true : undefined,
          codexForkSupported: forkCapability?.supported,
          mcpConfigPath,
          maxTurns,
        });

        // Capture prompt section diagnostics on the first attempt for run-level storage.
        // Log section names and byte sizes on every attempt for CLI observability.
        const sectionDiags = extractPromptSectionDiagnostics(envelope);
        if (attempt === 0 && !promptSectionDiagnostics) {
          promptSectionDiagnostics = sectionDiags;
        }

        if (backgroundResumeSessionId) {
          subsection("Resuming the unfinished session");
        } else if (readOnlyRetryPending) {
          subsection("Re-spawn cold after a read-only refusal");
        } else if (attempt > 0 && planRespawns === 0) {
          subsection(`Retry ${attempt}/${retryConfig.maxRetries}`);
        } else if (planRespawns > 0) {
          subsection(`Re-spawn after plan-mode approval (${planRespawns}/${MAX_PLAN_RESPAWNS})`);
        }
        stream("CLI", `Spawning ${vendor}${opts.spawnModel ? ` (model: ${opts.spawnModel})` : ""}...`);
        logPromptSections(sectionDiags);

        // Event pipeline: create a per-attempt accumulator. Events from this
        // attempt are pushed here, then merged into runAccumulator after spawn.
        attemptAccumulator = useEventPipeline ? new EventAccumulator() : undefined;

        // Hard cap, checked before spending rather than reported after.
        if (spawnBudgetExhausted(spawnLedger)) {
          run.status = "failed";
          run.error =
            `Spawn budget exhausted for this task: ${describeSpawnBudget(spawnLedger)}. ` +
            "Raise hench.maxSpawnsPerTask if this task legitimately needs more, " +
            "or investigate why it keeps re-spawning.";
          run.spawnCount = spawnLedger.total;
          run.spawnBreakdown = { ...spawnLedger.byReason };
          info(`\n${run.error}`);
          await toolRexAppendLog(store, taskId, {
            event: "task_failed",
            detail: run.error,
          });
          cancelledByUser = true;
          break;
        }
        recordSpawn(spawnLedger, nextSpawnReason);

        codexContinuation = vendor === "codex"
          ? backgroundResumeSessionId ? "unfinished-work" : retryResumeSessionId ? "retry" : undefined
          : undefined;
        // Generic adapter-based spawn — replaces dispatchVendorSpawn
        resetLiveSpawnProgress(liveProgress);
        result = await withHeartbeat(
          `waiting on ${vendor} CLI`,
          spawnWithAdapter({
            forkParentId: forkingWarmParent && vendor === "codex" ? warmParentId : undefined,
            adapter,
            spawnConfig,
            cliBinary,
            cliEnv,
            cwd: projectDir,
            tokenMetadata,
            useEventPipeline,
            accumulator: attemptAccumulator,
            livelock,
            liveProgress,
            ...spawnBounds,
            maxTurns,
            configBackstop: opts.configBackstop,
          }),
        );
        if (forkingWarmParent && vendor === "codex" && !result.error &&
          (!result.sessionId || result.sessionId === warmParentId)) {
          result.error = "Codex fork did not report a distinct child session id";
        }
        // This attempt's numbers are about to be added to `accumulated`; the
        // live counters must stop claiming them or the two would be summed.
        resetLiveSpawnProgress(liveProgress);
        const wasBackgroundResume = backgroundResumeSessionId !== undefined;
        backgroundResumeSessionId = undefined;
        lastSpawnForked = forkingWarmParent;
        readOnlyRetryPending = false;

        // Merge per-attempt events into the cross-retry accumulator. Includes
        // events from spawns terminated by plan-mode interception so token
        // usage and assistant text aren't lost.
        if (useEventPipeline && attemptAccumulator && runAccumulator) {
          runAccumulator.push(...attemptAccumulator.events);
        }

        // Stale-parent fallback: the fork failed, and the likeliest cause is
        // a parent the vendor CLI no longer has. Drop it, stop forking, and
        // re-spawn cold — without charging this to the retry budget, since
        // nothing was learned about the task itself.
        // A livelock is excluded: its error is our own SIGTERM, not a fork that
        // failed, and re-spawning cold would restart the loop we just stopped.
        // A background-wait resume did not fork, so its failure says nothing
        // about the parent.
        if (
          result.error && !result.livelock && !stoppedByRunBound(result) && !wasBackgroundResume &&
          forkingWarmParent && warmParentId && !forkFallbackUsed &&
          (vendor !== "codex" || (!result.sessionId && result.turns === 0 && result.toolCalls.length === 0))
        ) {
          forkFallbackUsed = true;
          nextSpawnReason = "fork-fallback";
          warmParentId = undefined;
          run.parentSessionId = undefined;
          await clearSessionCache(henchDir);
          info(
            `⚠ Forking the warm session failed (${result.error}). ` +
              "Re-orienting on the next run; continuing this task with a cold spawn.",
          );
          continue;
        }

        if (vendor === "codex") {
          codexWorkSession = result.sessionId ? { id: result.sessionId, identity: codexSpawnIdentity } : undefined;
          if (codexContinuation && !result.error && result.sessionId !== expectedContinuationSession) {
            result.error = "Codex did not confirm the resumed work session id; refusing to replay this task";
          }
        }
        if (result.sessionId) lastSessionId = result.sessionId;

        noteUsageDiagnostics(run, result);
        accumulateResult(accumulated, result);

        // An unfinished session may have backgrounded work or emitted a
        // truncated stream. Only uncommitted work needs a continuation.
        if (
          result.backgroundWait && !result.error && !result.planModeIntercept &&
          (await hasUnfinishedWork({ projectDir, autoCommit: config.autoCommit === true }))
        ) {
          const signal = result.backgroundWait;
          const resumeId = adapter.resumesUnfinishedSessions && (vendor !== "codex" ||
            sameCodexSessionIdentity(codexWorkSession?.identity,
              reuseIdentity(opts.spawnModel ?? "", policy, currentPermissionMode ?? "acceptEdits")))
            ? result.sessionId : undefined;
          if (backgroundResumes === 0 && resumeId) {
            backgroundResumes++;
            backgroundResumeSessionId = resumeId;
            nextSpawnReason = "background-resume";
            run.backgroundResume = { ...signal };
            info(
              `\n⚠ The session ended unfinished (${signal.tool}` +
                `${signal.detail ? `: ${signal.detail}` : ""}) with its work uncommitted. ` +
                "Resuming it once to finish in the foreground.",
            );
            await toolRexAppendLog(store, taskId, {
              event: "background_wait_resumed",
              detail: `Session ${resumeId.slice(0, 8)} ended unfinished (last: ${signal.tool}` +
                `${signal.detail ? `: ${signal.detail}` : ""}); resumed once.`,
            });
            continue;
          }
          if (backgroundResumes > 0) {
            syncRunFromAccumulated(run, accumulated, attempt);
            run.status = "failed";
            run.summary = result.summary;
            run.error = formatBackgroundWaitFailure(signal);
            info(`\n${run.error}`);
            await handleRunFailure(store, taskId, "pending", "background_wait", run.error);
            backgroundWaitFailed = true;
            break;
          }
          // Not resumable (a vendor without resume, or no session id): the
          // run proceeds as it always did and the completion gate decides.
        }

        if (!result.planModeIntercept) break;

        const decision = await handlePlanModeStall(result.planModeIntercept.planText, {
          isTty: process.stdin.isTTY === true,
        });
        if (decision.action === "reject") {
          run.status = "cancelled";
          run.error = "Plan mode rejected by user";
          await toolRexAppendLog(store, taskId, {
            event: "task_cancelled",
            detail: "Plan mode rejected by user.",
          });
          cancelledByUser = true;
          break;
        }

        currentPermissionMode = "acceptEdits";
        planModeAppendix = formatPlanModeAppendix(result.planModeIntercept.planText, decision);
        planRespawns++;
        nextSpawnReason = "plan-respawn";
        // Charge the retry budget too. Previously plan re-spawns were a
        // separate per-attempt allowance, so four retries times three plan
        // re-spawns could reach twelve spawns for one task; consuming an
        // attempt makes the allowances additive.
        planRespawnsChargedToRetries++;
        if (planRespawns > MAX_PLAN_RESPAWNS) {
          run.status = "failed";
          run.error =
            "Plan-mode re-spawn limit exceeded — the agent kept entering plan " +
            "mode even after switching to permissionMode=acceptEdits.";
          await toolRexAppendLog(store, taskId, {
            event: "task_failed",
            detail: run.error,
          });
          cancelledByUser = true;
          break;
        }
        // else: re-enter the inner loop with new permissionMode + appendix
      }

      // A background-wait failure has its own flag: it is not a user cancel,
      // and `cancelledByUser` should not have to mean both.
      if (cancelledByUser || backgroundWaitFailed) break;

      if (!result.error) {
        const action = await processSuccessfulResult({
          run, result, accumulated, attempt,
          store, taskId, projectDir, startingHead,
          testCommand: brief.project.testCommand,
          testMaxWorkers: config.testGate?.maxWorkers,
          validationSlot: validationSlotFromConfig(config, projectDir, { signal: opts.abortSignal, print: info }),
          tokenBudget: config.tokenBudget,
          approveDiff: opts.approveDiff,
          reviewPass: reviewPassContext,
          quickReview: quickReviewUntimed,
          onStandingQuickFix: (fix) => { standingQuickFix.fix = fix; },
          selfHeal: config.selfHeal,
          rollbackOnFailure: opts.rollbackOnFailure,
          yes: opts.yes,
          autonomous,
          baselineUntracked,
          baselineDirectories,
          ignoredBefore,
          attemptAccumulator,
          runAccumulator,
          readOnlyRetryAvailable: lastSpawnForked && !readOnlyRetryUsed,
          priorAttemptWork,
        });
        if (action === "read-only-retry") {
          // Stop forking for the rest of the run but keep the cache entry:
          // the parent is fine, and other tasks and runs can still fork it.
          readOnlyRetryUsed = true;
          readOnlyRetryPending = true;
          warmParentId = undefined;
          retryResumeSessionId = undefined;
          nextSpawnReason = "read-only-retry";
          // Undo the loop increment: like a fork fallback, the cold re-spawn
          // does not consume retry budget.
          attempt--;
          continue;
        }
        if (action === "break") break;
      } else {
        const action = await processErrorResult({
          run, result, accumulated, attempt,
          store, taskId, vendor,
          retryConfig, codexContinuation,
        });
        if (action === "break") break;
        // action === "retry" → continue loop.
        //
        nextSpawnReason = "retry";
        retryResumeSessionId = resolveRetryResume(vendor,
          vendor === "codex" ? result.sessionId : lastSessionId,
          vendor === "codex" && sameCodexSessionIdentity(codexWorkSession?.identity,
            reuseIdentity(opts.spawnModel ?? "", policy, currentPermissionMode ?? "acceptEdits")));
        if (vendor === "codex" && !retryResumeSessionId) {
          detail("Codex retry: resume unavailable or execution identity changed; using prior-attempt context");
        }
      }
    }
  } catch (err) {
    run.status = "failed";
    run.error = (err as Error).message;
    run.turns = accumulated.turns;
    run.toolCalls = accumulated.toolCalls;
    console.error(`[Error] ${run.error}`);

    await toolRexAppendLog(store, taskId, {
      event: "task_failed",
      detail: run.error,
    });
  }

  // Stop heartbeat before finalization
  heartbeat.stop();

  // Cancel the commit-message watcher and any pending auto-commit timer.
  // Must happen before finalizeRun so the watcher cannot race with
  // performCommitPromptIfNeeded (which owns the normal commit path).
  commitWatcher.cancel();

  // Attach accumulated events to the run record when the event pipeline is active.
  // This enables post-hoc debugging via `hench show --events <run-id>`.
  if (useEventPipeline && runAccumulator && runAccumulator.eventCount > 0) {
    run.events = runAccumulator.events.map(toPersistedEvent);
  }

  // Attach prompt section diagnostics to the run record.
  // Initialize diagnostics if not already present, then populate promptSections.
  if (promptSectionDiagnostics) {
    if (!run.diagnostics) {
      run.diagnostics = {
        tokenDiagnosticStatus: "unavailable",
        parseMode: adapter.parseMode,
        notes: [],
      };
    }
    run.diagnostics.promptSections = promptSectionDiagnostics;
  }

  // A background-wait failure leaves finished work uncommitted, like an
  // uncommitted-work refusal, and gets the same two protections: hold the
  // claim so another worktree does not redo the work, and never offer to
  // revert it.
  if (backgroundWaitFailed && opts.claims) {
    try {
      await opts.claims.hold(taskId, "uncommitted-work");
    } catch {
      // A claims-store failure must not change the run's outcome.
    }
  }

  // Shared: finalize run (build summary, memory stats, post-task tests, save)
  await finalizeRun({
    claims: opts.claims,
    run,
    henchDir,
    projectDir,
    config,
    testCommand: brief.project.testCommand,
    heartbeat,
    memoryCtx,
    selfHeal: config.selfHeal,
    rollbackOnFailure: backgroundWaitFailed ? false : opts.rollbackOnFailure,
    yes: opts.yes,
    autonomous,
    store,
    autoCommit: config.autoCommit === true,
    skipFullTestGate: config.skipFullTestGate,
    commitWatcher,
    baselineUntracked,
    baselineDirectories,
    baselineDirty,
    ignoredBefore,
    startingHead,
    reviewOptional: opts.reviewOptional,
    configBackstop: opts.configBackstop,
    abortSignal: opts.abortSignal,
    standingQuickFix: standingQuickFix.fix,
  });

  // Retry overhead, recorded whatever the outcome: a task that took four
  // spawns to succeed is a different story from one that took one.
  run.spawnCount = spawnLedger.total;
  run.spawnBreakdown = { ...spawnLedger.byReason };

  // Batch bookkeeping, after the run's outcome is known.
  //
  // A successful task hands its session to the next one. A failed task does
  // not: whatever went wrong is now in that transcript, and resuming it would
  // start the next task inside the failure. The same applies when the vendor
  // reported no session id — there is nothing to hand on.
  if (sessionStrategy === "batch") {
    await settleBatchChain(henchDir, {
      completed: run.status === "completed",
      sessionId: lastSessionId,
      identity: batchIdentity,
      lastTaskTitle: brief.task.title,
    });
  }

  return { run };
}
