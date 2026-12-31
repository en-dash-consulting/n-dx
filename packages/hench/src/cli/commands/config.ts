/**
 * hench config — interactive workflow configuration command.
 *
 * Supports three modes:
 *   hench config [dir]              — display current config
 *   hench config <key> [dir]        — get a single value
 *   hench config <key> <value> [dir] — set a single value
 *   hench config --interactive [dir] — interactive menu
 *   hench config accept [dir]        — take n-dx's config as reviewed (as
 *                                      `hench run --accept-config-changes`)
 *
 * All changes are validated before writing and persist to .hench/config.json,
 * except `apiKeyEnv` and `claudePath`, which go to .n-dx.local.json (see
 * persistConfigChange).
 */

import { readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { CLI_ERROR_CODES, HENCH_LOCAL_ONLY_SETTINGS, writeHenchLocalSetting } from "../../prd/llm-gateway.js";
import { refuseConfigChangedSinceRun } from "../../guard/config-backstop.js";
import { loadConfig, saveConfig } from "../../store/config.js";
import { loadProjectOverrideSources } from "../../store/project-config.js";
import { resolveHenchPaths } from "../../store/paths.js";
import { validateConfig, formatValidationErrors } from "../../schema/index.js";
import { DEFAULT_HENCH_CONFIG, PROJECT_LANGUAGES } from "../../schema/v1.js";
import type { HenchConfig } from "../../schema/v1.js";
import { CLIError } from "../errors.js";
import { info, result } from "../output.js";

// ── Config field metadata ─────────────────────────────────────────────

export interface ConfigFieldMeta {
  path: string;
  label: string;
  description: string;
  type: "string" | "number" | "boolean" | "enum" | "array";
  enumValues?: string[];
  category: ConfigFieldCategory;
  /** Human-readable impact description shown when value changes. */
  impact: (value: unknown) => string;
}

/** Groupings the display and the interactive menu present fields under. */
export type ConfigFieldCategory =
  | "execution"
  | "session"
  | "task-selection"
  | "retry"
  | "prune"
  | "test-gate"
  | "review"
  | "git"
  | "guard"
  | "general";

export const CONFIG_FIELDS: ConfigFieldMeta[] = [
  // ── Execution strategy ──
  {
    path: "provider",
    label: "Provider",
    description: "Claude provider: 'cli' (Claude Code) or 'api' (direct API)",
    type: "enum",
    enumValues: ["cli", "api"],
    category: "execution",
    impact: (v) =>
      v === "cli"
        ? "Agent will use Claude Code CLI (tool-use mode, filesystem access)"
        : "Agent will call Anthropic API directly (requires API key)",
  },
  {
    path: "model",
    label: "Model (deprecated)",
    description:
      "Deprecated and ignored. Set hench.models.<vendor> in .n-dx.json instead",
    type: "string",
    category: "execution",
    // Deliberately states the opposite of what it used to: the field is never
    // read by the agent loop, and claiming otherwise is how it stayed dead
    // and unnoticed. See the deprecation note on HenchConfig.model.
    impact: () =>
      "Ignored — ndx work resolves its model from --model, then hench.models.<vendor>, then llm.*",
  },
  {
    path: "maxTurns",
    label: "Max Turns",
    description: "Maximum conversation turns per run",
    type: "number",
    category: "execution",
    impact: (v) =>
      `Agent will stop after ${v} turns (${Number(v) <= 10 ? "short" : Number(v) <= 30 ? "medium" : "long"} runs)`,
  },
  {
    path: "maxTokens",
    label: "Max Tokens per Request",
    description: "Maximum tokens per API request",
    type: "number",
    category: "execution",
    impact: (v) => `Each API response limited to ${Number(v).toLocaleString()} tokens`,
  },
  {
    path: "tokenBudget",
    label: "Token Budget",
    description: "Total token budget per run (input+cached+output). 0 = unlimited",
    type: "number",
    category: "execution",
    impact: (v) =>
      Number(v) === 0
        ? "No token limit per run (unlimited)"
        : `Run will stop after ${Number(v).toLocaleString()} total tokens`,
  },
  {
    path: "maxCostUsdPerRun",
    label: "Max Cost per Run (USD)",
    description: "USD spend cap for one run, checked before every vendor spawn or API request. 0 = unlimited",
    type: "number",
    category: "execution",
    impact: (v) =>
      Number(v) === 0
        ? "No USD cap per run (unlimited)"
        : `A run stops with budget_exceeded once it has spent $${Number(v).toFixed(2)}`,
  },
  {
    path: "maxCostUsdPerDay",
    label: "Max Cost per Day (USD)",
    description: "USD spend cap across runs started today, read from .hench/runs before every vendor spawn or API request. 0 = unlimited",
    type: "number",
    category: "execution",
    impact: (v) =>
      Number(v) === 0
        ? "No USD cap per day (unlimited)"
        : `Runs stop with budget_exceeded once today's runs have spent $${Number(v).toFixed(2)}`,
  },
  {
    path: "loopPauseMs",
    label: "Loop Pause (ms)",
    description: "Pause between loop/iteration runs in milliseconds",
    type: "number",
    category: "execution",
    impact: (v) => `${Number(v) / 1000}s pause between consecutive task runs`,
  },
  {
    path: "permissionMode",
    label: "Permission Mode",
    description: "Permission mode the vendor CLI session starts in",
    type: "enum",
    enumValues: ["default", "acceptEdits", "bypassPermissions", "plan"],
    category: "execution",
    impact: (v) =>
      v === "plan"
        ? "Sessions start in plan mode — autonomous runs will stall waiting for approval"
        : `Vendor CLI sessions start with permission mode "${v}"`,
  },
  {
    path: "autonomous",
    label: "Autonomous",
    description: "Run without interactive prompts (implies acceptEdits when permissionMode is unset)",
    type: "boolean",
    category: "execution",
    impact: (v) =>
      v ? "Runs proceed without prompting" : "Runs may stop to ask for confirmation",
  },
  {
    path: "promptAgentToMarkInProgress",
    label: "Agent Marks In Progress",
    description: "Keep the workflow step asking the agent to set in_progress. Hench already does it before the agent starts, so the step is a duplicate write",
    type: "boolean",
    category: "execution",
    impact: (v) =>
      v
        ? "Agent is told to mark its task in_progress — one extra tool round trip rewriting a value hench already wrote"
        : "Workflow omits the step; hench makes the in_progress transition itself before the agent starts",
  },
  {
    path: "projectSkills",
    label: "Project Skills",
    description: "Project skills (directory names under .claude/skills or .agents/skills) the agent is told to read before the work they cover",
    type: "array",
    category: "execution",
    impact: (v) => {
      const names = (v as string[] | undefined) ?? [];
      return names.length
        ? `Agent is pointed at: ${names.join(", ")}`
        : "No project skills are named in the system prompt";
    },
  },
  {
    path: "maxSpawnsPerTask",
    label: "Max Spawns per Task",
    description: "Ceiling on vendor spawns for one task, counting retries and fallbacks",
    type: "number",
    category: "execution",
    impact: (v) => `Task fails with a breakdown after ${v} vendor spawns`,
  },
  {
    path: "livelockThreshold",
    label: "Livelock Threshold",
    description: "Identical tool calls with no disk write in between before a run is stopped. 0 disables",
    type: "number",
    category: "execution",
    impact: (v) =>
      Number(v) === 0
        ? "Livelock detection disabled"
        : `Run stops after ${v} identical tool calls with nothing written`,
  },
  {
    path: "promptCache",
    label: "Prompt Cache",
    description: "Mark cache_control breakpoints on provider=api Claude requests",
    type: "boolean",
    category: "execution",
    impact: (v) =>
      v
        ? "API requests carry cache_control breakpoints"
        : "API requests sent without cache_control — set this when a gateway rejects the field",
  },
  {
    path: "promptCacheTtl",
    label: "Prompt Cache TTL",
    description: 'TTL for both cache_control breakpoints: "5m" or "1h"',
    type: "enum",
    enumValues: ["5m", "1h"],
    category: "execution",
    impact: (v) =>
      v === "1h"
        ? "Cache writes cost 2x input and survive an hour — only pays off past a 5-minute turn gap"
        : "Cache writes cost 1.25x input and survive five minutes",
  },
  {
    path: "useEventPipeline",
    label: "Event Pipeline",
    description: "Capture the RuntimeEvent stream (required by 'hench show --events')",
    type: "boolean",
    category: "execution",
    impact: (v) => (v ? "Runs record their event stream" : "No event stream is recorded"),
  },
  {
    path: "useRegistryProvider",
    label: "Registry Provider",
    description: "Resolve the vendor through the provider registry rather than the built-in path",
    type: "boolean",
    category: "execution",
    impact: (v) =>
      v ? "Vendor resolved through the provider registry" : "Vendor resolved through the built-in path",
  },

  // ── Session reuse ──
  {
    path: "sessionStrategy",
    label: "Session Strategy",
    description: "How task spawns relate to vendor sessions: fork, batch or cold",
    type: "enum",
    enumValues: ["fork", "batch", "cold"],
    category: "session",
    impact: (v) =>
      v === "fork"
        ? "Orient once, then fork that session per task — no task re-pays cold-start context"
        : v === "batch"
          ? "Several tasks share one session"
          : "A fresh spawn per task",
  },
  {
    path: "tasksPerSession",
    label: "Tasks per Session",
    description: 'Tasks per session under the "batch" strategy',
    type: "number",
    category: "session",
    impact: (v) => `Up to ${v} tasks share one batched session`,
  },
  {
    path: "parentMaxAgeHours",
    label: "Parent Session Max Age (h)",
    description: "How long a cached orientation session may be forked before it is rebuilt",
    type: "number",
    category: "session",
    impact: (v) => `Orientation session rebuilt after ${v}h`,
  },
  {
    path: "batchMaxAgeHours",
    label: "Batch Chain Max Age (h)",
    description: 'How long a "batch" chain may keep serving tasks, measured from the task that opened it',
    type: "number",
    category: "session",
    impact: (v) => `Batch chain retired ${v}h after the task that opened it`,
  },
  {
    path: "batchMaxIdleHours",
    label: "Batch Chain Max Idle (h)",
    description: 'How long a "batch" chain may sit unused before it is retired',
    type: "number",
    category: "session",
    impact: (v) => `Batch chain retired after ${v}h unused`,
  },

  // ── Task selection ──
  {
    path: "maxFailedAttempts",
    label: "Max Failed Attempts",
    description: "Consecutive failures before a task is considered stuck",
    type: "number",
    category: "task-selection",
    impact: (v) =>
      `Tasks will be skipped as stuck after ${v} consecutive failures`,
  },
  {
    path: "escalation.enabled",
    label: "Escalate Before Stuck",
    description: "Run a task that keeps failing on hench.escalation.vendor before skipping it as stuck (default false)",
    type: "boolean",
    category: "task-selection",
    impact: (v) =>
      v === true || v === "true"
        ? "A failing task gets an attempt on the escalation vendor/model before it is skipped as stuck"
        : "Failing tasks are skipped as stuck after hench.maxFailedAttempts, as before",
  },
  {
    path: "escalation.after",
    label: "Escalate After (failures)",
    description: "Consecutive failed attempts before the next one is escalated (default 2)",
    type: "number",
    category: "task-selection",
    impact: (v) => `A task's attempt after ${v} consecutive failures runs on the escalation vendor/model`,
  },
  {
    path: "escalation.vendor",
    label: "Escalation Vendor",
    description: "Vendor an escalated attempt runs on; escalation needs one",
    type: "enum",
    enumValues: ["claude", "codex", "google", "local"],
    category: "task-selection",
    impact: (v) => `Escalated attempts run on ${v}`,
  },
  {
    path: "escalation.model",
    label: "Escalation Model",
    description: "Model an escalated attempt runs on. Unset means the escalation vendor's configured model",
    type: "string",
    category: "task-selection",
    impact: (v) => `Escalated attempts run on model "${v}"`,
  },
  {
    path: "escalation.maxAttempts",
    label: "Escalated Attempts",
    description: "Escalated attempts before the task is skipped as stuck (default 1)",
    type: "number",
    category: "task-selection",
    impact: (v) => `A task is skipped as stuck after ${v} failed escalated attempt${Number(v) === 1 ? "" : "s"}`,
  },
  {
    path: "rexDir",
    label: "Rex Directory",
    description: "Path to the .rex directory for task data",
    type: "string",
    category: "task-selection",
    impact: (v) => `Task data will be read from "${v}"`,
  },

  // ── Retry policy ──
  {
    path: "retry.maxRetries",
    label: "Max Retries",
    description: "Number of retry attempts for transient API errors",
    type: "number",
    category: "retry",
    impact: (v) => `Transient errors will be retried up to ${v} times`,
  },
  {
    path: "retry.baseDelayMs",
    label: "Base Retry Delay (ms)",
    description: "Initial delay before first retry (doubles each attempt)",
    type: "number",
    category: "retry",
    impact: (v) =>
      `First retry after ${Number(v) / 1000}s, then ${(Number(v) * 2) / 1000}s, ${(Number(v) * 4) / 1000}s...`,
  },
  {
    path: "retry.maxDelayMs",
    label: "Max Retry Delay (ms)",
    description: "Maximum delay between retries (caps exponential backoff)",
    type: "number",
    category: "retry",
    impact: (v) => `Retry delay capped at ${Number(v) / 1000}s`,
  },

  // ── Context prune (provider=api runs only) ──
  {
    path: "prune.triggerPairs",
    label: "Prune Trigger (turn-pairs)",
    description: "Turn-pairs tolerated before a prune fires. Sets peak context",
    type: "number",
    category: "prune",
    impact: (v) => `Prompt grows by append until ${v} turn-pairs, then a prune fires`,
  },
  {
    path: "prune.retainPairs",
    label: "Prune Retain (turn-pairs)",
    description: "Turn-pairs kept verbatim after a prune. Must be at least 2 and below the trigger",
    type: "number",
    category: "prune",
    impact: (v) => `${v} turn-pairs stay verbatim; everything older becomes a summary`,
  },
  {
    path: "prune.transcriptMessageChars",
    label: "Prune Summary Input (chars)",
    description: "Characters of each dropped message the summarizer is shown",
    type: "number",
    category: "prune",
    impact: (v) => `Summarizer sees the first ${Number(v).toLocaleString()} characters of each dropped message`,
  },

  // ── Test gate ──
  {
    path: "fullTestCommand",
    label: "Full Test Command",
    description: "Command that runs the whole suite before a commit. Auto-detected when unset",
    type: "string",
    category: "test-gate",
    impact: (v) => `Test gate will run "${v}"`,
  },
  {
    path: "testGate.command",
    label: "Test Gate Command Template",
    description: "Gate command template; {base} becomes the run's start commit. Takes precedence over fullTestCommand",
    type: "string",
    category: "test-gate",
    impact: (v) => `Test gate will run "${v}", with {base} replaced by the run's start commit`,
  },
  {
    path: "testGate.rerunCommand",
    label: "Test Gate Re-run Template",
    description: "Unattended runs re-run only the failed suites once; {suites} becomes their comma-joined labels",
    type: "string",
    category: "test-gate",
    impact: (v) => `An unattended gate failure will re-run its failed suites once with "${v}"`,
  },
  {
    path: "testGate.maxWorkers",
    label: "Test Worker Cap",
    description: "Sets NDX_TEST_MAX_WORKERS for the gate, post-task tests, the completion check and the agent's shell. Unset sets nothing",
    type: "number",
    category: "test-gate",
    impact: (v) => `Test commands hench runs get NDX_TEST_MAX_WORKERS=${v}`,
  },
  {
    path: "testGate.hostSlot",
    label: "Host Validation Slot",
    description: "Run the gate, its re-run, post-task tests and the completion check one at a time per OS user, across worktrees. Queue wait does not count against fullTestTimeoutMs",
    type: "boolean",
    category: "test-gate",
    impact: (v) =>
      v
        ? "Test commands hench runs wait for the host-wide validation slot"
        : "Test commands hench runs start at once, whatever else is testing",
  },
  {
    path: "fullTestTimeoutMs",
    label: "Full Test Timeout (ms)",
    description: "How long the test gate may run before it is killed. 0 means no limit",
    type: "number",
    category: "test-gate",
    impact: (v) =>
      Number(v) === 0
        ? "Test gate runs without a time limit"
        : `Test gate killed after ${Number(v) / 60000} minutes`,
  },

  // ── Review ──
  {
    path: "review.mode",
    label: "Review Mode",
    description:
      "Review pass after a task validates: off, self (the executor re-reads its own work) or pair " +
      "(a different vendor reviews the diff and reports findings; it edits no files)",
    type: "enum",
    enumValues: ["off", "self", "pair"],
    category: "review",
    impact: (v) =>
      v === "self"
        ? "Each task is reviewed by the executor's own vendor, as with --review"
        : v === "pair"
          ? "Each task is reviewed by the other vendor in a fresh, report-only session"
          : "Tasks run without a review unless --review or the task asks for one",
  },
  {
    path: "review.vendor",
    label: "Pair Reviewer",
    description: "Vendor that reviews in pair mode. Unset means the other one of claude and codex",
    type: "enum",
    enumValues: ["claude", "codex"],
    category: "review",
    impact: (v) => `Pair review is done by ${v}; it must differ from the executor's vendor`,
  },
  {
    path: "review.rounds",
    label: "Pair Fix Rounds",
    description: "How many times the executor may fix must-fix findings in pair mode (1-3, default 2)",
    type: "number",
    category: "review",
    impact: (v) => `The executor may fix must-fix findings up to ${v} time${Number(v) === 1 ? "" : "s"}`,
  },
  {
    path: "quickReview.enabled",
    label: "Quick Review (experimental)",
    description:
      "Experimental: after a task validates, fresh reviewers read the diff and one fresh " +
      "session fixes their must-fix and should-fix findings (true or false, default false)",
    type: "boolean",
    category: "review",
    impact: (v) =>
      v
        ? "Each task gets a quick review before any adversarial review, unless --no-quick-review"
        : "Tasks run without a quick review unless --quick-review",
  },
  {
    path: "quickReview.reviews",
    label: "Quick Reviewers",
    description: "How many fresh reviewers read the diff at once in a quick review (1-5, default 3)",
    type: "number",
    category: "review",
    impact: (v) => `A quick review starts ${v} reviewer${Number(v) === 1 ? "" : "s"} at once`,
  },

  // ── Git safety ──
  {
    path: "rollbackOnFailure",
    label: "Rollback on Failure",
    description: "Revert uncommitted changes when a run fails",
    type: "boolean",
    category: "git",
    impact: (v) =>
      v ? "Failed runs revert their uncommitted changes" : "Failed runs leave their changes in place",
  },
  {
    path: "autoCommit",
    label: "Auto Commit",
    description: "Let the agent commit itself at the end of a run",
    type: "boolean",
    category: "git",
    impact: (v) =>
      v
        ? "Agent runs 'git commit' directly — no approval prompt interrupts a loop"
        : "Agent stages changes and waits for approval before committing",
  },
  {
    path: "commitMsgTimeoutMs",
    label: "Commit Message Timeout (ms)",
    description:
      "Mid-run auto-commit timer, armed when the agent writes .hench-commit-msg.txt. " +
      "0 (default) disables it — the commit then happens only after the task is verified complete",
    type: "number",
    category: "git",
    impact: (v) =>
      Number(v) === 0
        ? "No mid-run commit: the only commit happens after the task is verified complete"
        : `Commits whatever is staged ${Number(v) / 60000} minutes after the agent writes its message — before any verification`,
  },
  {
    path: "git.checkpointThreshold",
    label: "Checkpoint Threshold (lines)",
    description: "Lines changed at/above which the pre-run gate defaults to committing a checkpoint. 0 disables",
    type: "number",
    category: "git",
    impact: (v) =>
      Number(v) === 0
        ? "Pre-run gate never escalates on change size"
        : `Pre-run gate escalates at ${v} changed lines`,
  },
  {
    path: "git.requireCleanTree",
    label: "Require Clean Tree",
    description: "Refuse to start runs against a dirty working tree",
    type: "boolean",
    category: "git",
    impact: (v) =>
      v ? "Runs abort on a dirty working tree" : "Runs may start against a dirty working tree",
  },
  {
    path: "git.commitMessage",
    label: "Pre-run Commit Subject",
    description: "Where the pre-run gate's proposed subject comes from: built from the changed file list, or summarised by a light-tier model",
    type: "enum",
    enumValues: ["deterministic", "llm"],
    category: "git",
    impact: (v) =>
      v === "llm"
        ? "Pre-run gate asks a light-tier model to summarise the diff for its proposed subject"
        : "Pre-run gate builds its proposed subject from the dirty file list — no model call",
  },

  // ── Guard settings ──
  {
    path: "guard.blockedPaths",
    label: "Blocked Paths",
    description: "Glob patterns for paths the agent cannot modify",
    type: "array",
    category: "guard",
    impact: (v) =>
      `Agent blocked from ${(v as string[]).length} path patterns`,
  },
  {
    path: "guard.allowedCommands",
    label: "Allowed Commands",
    description: "Shell commands the agent is permitted to execute",
    type: "array",
    category: "guard",
    impact: (v) =>
      `Agent can execute: ${(v as string[]).join(", ")}`,
  },
  {
    path: "guard.commandTimeout",
    label: "Command Timeout (ms)",
    description: "Maximum time for a single command execution",
    type: "number",
    category: "guard",
    impact: (v) => `Commands will be killed after ${Number(v) / 1000}s`,
  },
  {
    path: "guard.maxFileSize",
    label: "Max File Size (bytes)",
    description: "Maximum file size the agent can write",
    type: "number",
    category: "guard",
    impact: (v) =>
      `Agent limited to writing files under ${(Number(v) / 1024 / 1024).toFixed(1)}MB`,
  },
  {
    path: "guard.writeShrinkRatio",
    label: "Write Shrink Ratio",
    description: "write_file refuses to replace an existing file with content under this share of its size (0-1) unless the call sets rewrite: true. 0 disables",
    type: "number",
    category: "guard",
    impact: (v) =>
      Number(v) > 0
        ? `Whole-file writes that drop below ${Math.round(Number(v) * 100)}% of an existing file need rewrite: true`
        : "Whole-file writes may shrink an existing file without confirmation",
  },
  {
    path: "guard.writeShrinkMinBytes",
    label: "Write Shrink Min Bytes",
    description: "Existing files at or below this size are exempt from the write shrink check",
    type: "number",
    category: "guard",
    impact: (v) => `Files of ${v} bytes or less may be rewritten smaller without rewrite: true`,
  },
  {
    path: "guard.maxConcurrentProcesses",
    label: "Max Concurrent Processes",
    description: "Maximum simultaneous hench processes allowed (prevents memory exhaustion)",
    type: "number",
    category: "guard",
    impact: (v) =>
      `Up to ${v} hench processes can run simultaneously`,
  },
  {
    path: "guard.allowedGitSubcommands",
    label: "Git Subcommands",
    description: "Git subcommands the agent is permitted to execute",
    type: "array",
    category: "guard",
    impact: (v) =>
      `Agent can run git: ${(v as string[]).join(", ")}`,
  },
  {
    path: "guard.memoryThrottle.enabled",
    label: "Memory Throttle Enabled",
    description: "Enable memory-based throttling that delays/rejects runs when system memory is low",
    type: "boolean",
    category: "guard",
    impact: (v) =>
      v
        ? "Runs will be delayed or rejected when system memory is critically low"
        : "Memory throttling disabled — runs proceed regardless of system memory",
  },
  {
    path: "guard.memoryThrottle.rejectThreshold",
    label: "Memory Reject Threshold (%)",
    description: "System memory usage % at which new runs are rejected outright (0–100, default: 95)",
    type: "number",
    category: "guard",
    impact: (v) => `Runs rejected when system memory usage exceeds ${v}%`,
  },
  {
    path: "guard.memoryThrottle.delayThreshold",
    label: "Memory Delay Threshold (%)",
    description: "System memory usage % at which new runs are delayed with backoff (0–100, default: 80)",
    type: "number",
    category: "guard",
    impact: (v) => `Runs delayed with backoff when system memory usage exceeds ${v}%`,
  },
  {
    path: "guard.memoryThrottle.baseDelayMs",
    label: "Memory Throttle Base Delay (ms)",
    description: "Initial backoff before a throttled run is retried (doubles each attempt)",
    type: "number",
    category: "guard",
    impact: (v) => `First throttle backoff is ${Number(v) / 1000}s`,
  },
  {
    path: "guard.memoryThrottle.maxDelayMs",
    label: "Memory Throttle Max Delay (ms)",
    description: "Maximum backoff between throttled retries",
    type: "number",
    category: "guard",
    impact: (v) => `Throttle backoff capped at ${Number(v) / 1000}s`,
  },
  {
    path: "guard.memoryThrottle.maxRetries",
    label: "Memory Throttle Max Retries",
    description: "How many times a throttled run waits before it is rejected",
    type: "number",
    category: "guard",
    impact: (v) => `Throttled runs wait up to ${v} times before being rejected`,
  },
  {
    path: "guard.memoryMonitor.enabled",
    label: "Memory Monitor Enabled",
    description: "Check system memory before the agent spawns a process",
    type: "boolean",
    category: "guard",
    impact: (v) =>
      v ? "Process spawns are checked against system memory first" : "Process spawns are not memory-checked",
  },
  {
    path: "guard.memoryMonitor.spawnThreshold",
    label: "Memory Spawn Threshold (%)",
    description: "System memory usage % above which a process spawn is refused (0–100)",
    type: "number",
    category: "guard",
    impact: (v) => `Process spawns refused when system memory usage exceeds ${v}%`,
  },
  {
    path: "guard.spawnTimeout",
    label: "Spawn Timeout (ms)",
    description: "Maximum time a spawned vendor process may run",
    type: "number",
    category: "guard",
    impact: (v) => `Spawned processes killed after ${Number(v) / 1000}s`,
  },
  {
    path: "guard.sessionTimeout",
    label: "Session Timeout (ms)",
    description: "Wall-clock limit for one vendor CLI session (default: 7200000, two hours). 0 = no limit",
    type: "number",
    category: "guard",
    impact: (v) =>
      Number(v) === 0
        ? "Vendor CLI sessions have no time limit"
        : `A vendor CLI session is stopped after ${Number(v) / 1000}s and the run ends with status timeout`,
  },
  {
    path: "guard.policy.maxCommandsPerMinute",
    label: "Max Commands per Minute",
    description: "Rate limit on shell commands the agent may execute",
    type: "number",
    category: "guard",
    impact: (v) => `Agent limited to ${v} commands per minute`,
  },
  {
    path: "guard.policy.maxWritesPerMinute",
    label: "Max Writes per Minute",
    description: "Rate limit on file writes the agent may perform",
    type: "number",
    category: "guard",
    impact: (v) => `Agent limited to ${v} file writes per minute`,
  },
  {
    path: "guard.policy.maxTotalBytesWritten",
    label: "Max Total Bytes Written",
    description: "Ceiling on bytes the agent may write across one run",
    type: "number",
    category: "guard",
    impact: (v) => `Agent may write ${(Number(v) / 1024 / 1024).toFixed(1)}MB in total per run`,
  },
  {
    path: "guard.policy.maxTotalCommands",
    label: "Max Total Commands",
    description: "Ceiling on shell commands the agent may run across one run",
    type: "number",
    category: "guard",
    impact: (v) => `Agent may run ${v} commands in total per run`,
  },

  // ── General ──
  {
    path: "apiKeyEnv",
    label: "API Key Env Var",
    description: "Environment variable name for Anthropic API key",
    type: "string",
    category: "general",
    impact: (v) => `API key will be read from $${v}`,
  },
  {
    path: "claudePath",
    label: "Claude CLI Path",
    description: "Path to the Claude Code binary. Falls back to 'claude' on PATH",
    type: "string",
    category: "general",
    impact: (v) => `Claude Code will be invoked as "${v}"`,
  },
  {
    path: "language",
    label: "Project Language",
    description: "Project toolchain, which selects the guard defaults",
    type: "enum",
    enumValues: [...PROJECT_LANGUAGES],
    category: "general",
    impact: (v) => `Guard defaults tuned for a ${v} toolchain`,
  },
];

// ── Value access helpers ─────────────────────────────────────────────

/** Get a nested value from config using dot-path notation. */
export function getConfigValue(config: HenchConfig, path: string): unknown {
  const parts = path.split(".");
  let current: unknown = config;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== "object") {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/**
 * Path segments that walk `setConfigValue` off its clone and onto
 * `Object.prototype`: `"__proto__" in current` is true for every plain object,
 * so `__proto__.polluted` assigned on every object in the process. Both
 * callers allowlist the path against `CONFIG_FIELDS` first; this is the guard
 * behind the allowlist, inlined because hench shares no config helper with
 * web's `hench-config-fields`.
 */
const FORBIDDEN_CONFIG_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Set a nested value in config using dot-path notation. Returns a new config
 * object. Throws `CLIError` on a path segment in {@link FORBIDDEN_CONFIG_SEGMENTS}.
 */
export function setConfigValue(
  config: HenchConfig,
  path: string,
  value: unknown,
): HenchConfig {
  const parts = path.split(".");
  const reserved = parts.find((part) => FORBIDDEN_CONFIG_SEGMENTS.has(part));
  if (reserved !== undefined) {
    throw new CLIError(
      `Invalid config key "${path}": "${reserved}" is a reserved object property, not a setting.`,
      `Valid keys: ${CONFIG_FIELDS.map((f) => f.path).join(", ")}`,
    );
  }
  const clone = JSON.parse(JSON.stringify(config)) as HenchConfig;
  let current: Record<string, unknown> = clone as unknown as Record<string, unknown>;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!(parts[i] in current) || typeof current[parts[i]] !== "object") {
      current[parts[i]] = {};
    }
    current = current[parts[i]] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]] = value;
  return clone;
}

// ── Value coercion ───────────────────────────────────────────────────

/** Coerce a string value to the appropriate type based on field metadata. */
export function coerceValue(
  raw: string,
  field: ConfigFieldMeta,
): unknown {
  switch (field.type) {
    case "number": {
      const n = Number(raw);
      if (isNaN(n)) {
        throw new CLIError(
          `Invalid value for ${field.label}: "${raw}"`,
          "Expected a number.",
        );
      }
      return n;
    }
    case "boolean":
      if (raw === "true") return true;
      if (raw === "false") return false;
      throw new CLIError(
        `Invalid value for ${field.label}: "${raw}"`,
        'Expected "true" or "false".',
      );
    case "enum":
      if (field.enumValues && !field.enumValues.includes(raw)) {
        throw new CLIError(
          `Invalid value for ${field.label}: "${raw}"`,
          `Valid values: ${field.enumValues.join(", ")}`,
        );
      }
      return raw;
    case "array":
      return raw.split(",").map((s) => s.trim()).filter(Boolean);
    default:
      return raw;
  }
}

// ── Impact preview ──────────────────────────────────────────────────

export interface ConfigChangePreview {
  field: ConfigFieldMeta;
  oldValue: unknown;
  newValue: unknown;
  impact: string;
}

/** Generate a preview of the impact of changing a config value. */
export function previewChange(
  config: HenchConfig,
  path: string,
  newValue: unknown,
): ConfigChangePreview | null {
  const field = CONFIG_FIELDS.find((f) => f.path === path);
  if (!field) return null;

  const oldValue = getConfigValue(config, path);
  return {
    field,
    oldValue,
    newValue,
    impact: field.impact(newValue),
  };
}

// ── Display formatters ──────────────────────────────────────────────

function formatValue(value: unknown): string {
  if (Array.isArray(value)) return value.join(", ");
  // Most of the config is optional, and an absent key means "hench's own
  // default applies" — printing the literal "undefined" reads as a broken
  // value rather than an unset one.
  if (value === undefined || value === null) return "(unset)";
  return String(value);
}

const CATEGORY_LABELS: Record<ConfigFieldCategory, string> = {
  execution: "Execution Strategy",
  session: "Session Reuse",
  "task-selection": "Task Selection",
  retry: "Retry Policy",
  prune: "Context Prune",
  "test-gate": "Test Gate",
  review: "Review",
  git: "Git Safety",
  guard: "Guard Rails",
  general: "General",
};

/** Display order of the categories, and the full set of valid ones. */
export const CATEGORY_ORDER: ConfigFieldCategory[] = [
  "execution",
  "session",
  "task-selection",
  "retry",
  "prune",
  "test-gate",
  "review",
  "git",
  "guard",
  "general",
];

/**
 * What hench applies to a config that omits a key.
 *
 * Not `DEFAULT_HENCH_CONFIG()` on its own: that factory only carries the keys
 * it writes at init time, and the rest of the defaults live on the schema
 * (`maxSpawnsPerTask`, `livelockThreshold`, `fullTestTimeoutMs`, the session
 * trio…). Comparing against the bare factory marked every one of those as
 * differing from a default it simply had not been told about.
 */
function appliedDefaults(): HenchConfig {
  const parsed = validateConfig(DEFAULT_HENCH_CONFIG());
  return parsed.ok ? (parsed.data as HenchConfig) : DEFAULT_HENCH_CONFIG();
}

/** Format the full config as a readable display. */
export function formatConfigDisplay(config: HenchConfig): string {
  const lines: string[] = [];
  const defaults = appliedDefaults();

  for (const category of CATEGORY_ORDER) {
    const fields = CONFIG_FIELDS.filter((f) => f.category === category);
    if (fields.length === 0) continue;

    lines.push(`\n  ${CATEGORY_LABELS[category] ?? category}`);
    lines.push(`  ${"─".repeat(40)}`);

    const maxLabel = Math.max(...fields.map((f) => f.label.length));
    for (const field of fields) {
      const value = getConfigValue(config, field.path);
      const defaultValue = getConfigValue(defaults, field.path);
      // An absent key is the default by definition — hench fills it in on load
      // — so it is never marked as differing, whatever the default happens
      // to be.
      const isDefault =
        value === undefined || JSON.stringify(value) === JSON.stringify(defaultValue);
      const marker = isDefault ? " " : "*";
      lines.push(
        `  ${marker} ${field.label.padEnd(maxLabel + 2)}${formatValue(value)}`,
      );
    }
  }

  lines.push("");
  lines.push("  Fields marked with * differ from defaults.");
  lines.push("  Use 'hench config <key> <value>' to change a setting.");
  lines.push("  Use 'hench config --interactive' for guided configuration.");
  return lines.join("\n");
}

// ── Interactive menu ─────────────────────────────────────────────────

async function promptUser(question: string): Promise<string> {
  const readline = await import("node:readline");
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const answer = await new Promise<string>((resolve) =>
    rl.question(question, resolve),
  );
  rl.close();
  return answer.trim();
}

/** The stable code on the error writeHenchLocalSetting throws while a run holds n-dx's config. */
const CONFIG_HELD_BY_RUN_CODE = "NDX_CONFIG_HELD_BY_RUN";

/**
 * Write a local-only key to `.n-dx.local.json` and return that file. While a
 * run holds n-dx's config the write is refused and nothing is saved, here or
 * in `.hench/config.json`: the run's backstop would revert it and fail the run.
 */
function writeLocalSettingUnlessHeld(projectDir: string, key: string, value: unknown): string {
  try {
    return writeHenchLocalSetting(projectDir, key, value).localFile;
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code !== CONFIG_HELD_BY_RUN_CODE) throw err;
    throw new CLIError(
      `${(err as Error).message} Nothing was saved: the run would revert the change and fail.`,
      `Set hench.${key} again after the run ends.`,
    );
  }
}

interface PersistedChange {
  /** The file that now holds the value. */
  savedTo: string;
  /**
   * The project override file whose `hench` section also sets `path`, so the
   * effective value still comes from there rather than from `savedTo`.
   */
  overriddenBy?: string;
}

/**
 * Set `path` to `value` in `.hench/config.json` as parsed from disk, not in
 * the loaded config: that one carries the `.n-dx.json` / `.n-dx.local.json`
 * `hench` overrides, and saving it would copy them into the repository's
 * file, where deleting the override no longer undoes them.
 *
 * A key in `HENCH_LOCAL_ONLY_SETTINGS` goes to `.n-dx.local.json` instead:
 * the trust review reads `.hench/config.json` as the repository's credential
 * routing, so the user's own choice there would be ignored until the checkout
 * is trusted. `.hench/config.json` then holds the neutral value; an
 * `undefined` neutral removes the key.
 */
async function persistConfigChange(
  projectDir: string,
  henchDir: string,
  path: string,
  value: unknown,
): Promise<PersistedChange> {
  const configPath = join(henchDir, "config.json");
  const onDisk = JSON.parse(await readFile(configPath, "utf-8")) as HenchConfig;
  const localOnly = Object.hasOwn(HENCH_LOCAL_ONLY_SETTINGS, path);
  const toSave = localOnly
    ? withLocalOnlyNeutral(onDisk, path)
    : setConfigValue(onDisk, path, value);

  const validation = validateConfig(toSave);
  if (!validation.ok) {
    throw new CLIError(
      `Invalid value: ${formatValidationErrors(validation.errors).join(", ")}`,
      "Check the value and .hench/config.json, and try again.",
    );
  }

  const savedTo = localOnly
    ? writeLocalSettingUnlessHeld(projectDir, path, value)
    : configPath;
  await saveConfig(henchDir, toSave);
  if (localOnly) return { savedTo };

  const overriding = (await loadProjectOverrideSources(henchDir, "hench"))
    .filter((source) => getConfigValue(source.data as unknown as HenchConfig, path) !== undefined)
    .pop();
  return overriding ? { savedTo, overriddenBy: overriding.file } : { savedTo };
}

/** `config` with local-only `key` at its neutral value (removed when that is `undefined`). */
function withLocalOnlyNeutral(config: HenchConfig, key: string): HenchConfig {
  const copy: Record<string, unknown> = { ...config };
  const neutral = HENCH_LOCAL_ONLY_SETTINGS[key];
  if (neutral === undefined) delete copy[key];
  else copy[key] = neutral;
  return copy as unknown as HenchConfig;
}

/** The note printed when a project override still decides `path`'s effective value. */
function overrideNote(path: string, change: PersistedChange): string | undefined {
  return change.overriddenBy
    ? `Note: ${change.overriddenBy} sets hench.${path}, which overrides this value.`
    : undefined;
}

async function runInteractiveMenu(projectDir: string, henchDir: string): Promise<void> {
  let config = await loadConfig(henchDir);
  let done = false;

  info("\nHench Workflow Configuration");
  info("═".repeat(40));

  while (!done) {
    info("\nCategories:");
    for (let i = 0; i < CATEGORY_ORDER.length; i++) {
      info(`  ${i + 1}. ${CATEGORY_LABELS[CATEGORY_ORDER[i]]}`);
    }
    info(`  q. Save & exit`);

    const categoryChoice = await promptUser(
      `\nSelect category (1-${CATEGORY_ORDER.length}, q): `,
    );

    if (categoryChoice === "q" || categoryChoice === "quit") {
      done = true;
      continue;
    }

    const catIdx = parseInt(categoryChoice, 10) - 1;
    if (isNaN(catIdx) || catIdx < 0 || catIdx >= CATEGORY_ORDER.length) {
      info(`Invalid choice. Enter a number 1-${CATEGORY_ORDER.length} or 'q'.`);
      continue;
    }

    const category = CATEGORY_ORDER[catIdx];
    const fields = CONFIG_FIELDS.filter((f) => f.category === category);

    let categoryDone = false;
    while (!categoryDone) {
      info(`\n  ${CATEGORY_LABELS[category]}`);
      info(`  ${"─".repeat(40)}`);

      for (let i = 0; i < fields.length; i++) {
        const field = fields[i];
        const value = getConfigValue(config, field.path);
        info(`  ${i + 1}. ${field.label}: ${formatValue(value)}`);
        info(`     ${field.description}`);
      }
      info(`  b. Back to categories`);

      const fieldChoice = await promptUser(`\nEdit field (1-${fields.length}, b): `);

      if (fieldChoice === "b" || fieldChoice === "back") {
        categoryDone = true;
        continue;
      }

      const fieldIdx = parseInt(fieldChoice, 10) - 1;
      if (isNaN(fieldIdx) || fieldIdx < 0 || fieldIdx >= fields.length) {
        info(`Invalid choice. Enter a number 1-${fields.length} or 'b'.`);
        continue;
      }

      const field = fields[fieldIdx];
      const currentValue = getConfigValue(config, field.path);

      let prompt = `\n  Current: ${formatValue(currentValue)}`;
      if (field.type === "enum" && field.enumValues) {
        prompt += `\n  Options: ${field.enumValues.join(", ")}`;
      }
      if (field.type === "array") {
        prompt += "\n  Enter comma-separated values";
      }
      prompt += `\n  New value (or 'cancel'): `;

      info(prompt.split("\n").slice(0, -1).join("\n"));
      const rawValue = await promptUser(prompt.split("\n").pop()!);

      if (rawValue === "cancel" || rawValue === "") {
        continue;
      }

      try {
        const newValue = coerceValue(rawValue, field);
        const preview = previewChange(config, field.path, newValue);

        if (preview) {
          info(`\n  Impact: ${preview.impact}`);
        }

        const confirm = await promptUser("  Apply change? (y/n): ");
        if (confirm === "y" || confirm === "yes") {
          config = setConfigValue(config, field.path, newValue);

          // Validate before saving
          const validation = validateConfig(config);
          if (!validation.ok) {
            const errors = formatValidationErrors(validation.errors);
            info(`  Validation failed: ${errors.join(", ")}`);
            info("  Change reverted.");
            config = await loadConfig(henchDir);
          } else {
            const change = await persistConfigChange(projectDir, henchDir, field.path, newValue);
            info(`  Saved to ${relative(projectDir, change.savedTo)}.`);
            const note = overrideNote(field.path, change);
            if (note) info(`  ${note}`);
          }
        } else {
          info("  Change cancelled.");
        }
      } catch (err) {
        if (err instanceof CLIError) {
          info(`  Error: ${err.message}`);
          if (err.suggestion) info(`  Hint: ${err.suggestion}`);
        } else {
          info(`  Error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }

  info("\nConfiguration saved.");
}

// ── Accept n-dx's config as reviewed ────────────────────────────────

/** The subcommand that accepts n-dx's config as reviewed: `hench config accept [dir]`. */
export const CONFIG_ACCEPT_SUBCOMMAND = "accept";

/**
 * `hench config accept [dir]` — take n-dx's own config, as it is now, as
 * reviewed: exactly what `hench run --accept-config-changes` does before a
 * run, without starting one. The next run then starts on these files instead
 * of refusing because one changed after the last run ended and no n-dx
 * command wrote it.
 *
 * Refused while a run holds the config: that run records the files as it
 * leaves them when it ends, and what it holds now is not what the user
 * reviewed. With `--expect=<token>` (the dashboard passes the token of the
 * list it showed), refused when the changes are no longer those: the refusal
 * carries CLI_ERROR_CODES.CONFIG_CHANGED_SINCE_RUN and names the paths changed
 * now where the dashboard reads them back, so it shows the new list instead.
 *
 * `--format=json` prints `{ accepted: [paths] }`.
 */
export function cmdConfigAccept(dir: string, flags: Record<string, string> = {}): string[] {
  let accepted: string[];
  try {
    accepted = refuseConfigChangedSinceRun(dir, true, { refuseWhileHeld: true, expectToken: flags.expect });
  } catch (err) {
    throw acceptRefusal(err);
  }
  if (flags.format === "json") {
    result(JSON.stringify({ accepted }));
  } else if (accepted.length > 0) {
    info(`Accepted n-dx's config as reviewed: ${accepted.join(", ")}. The next run starts on it.`);
  } else {
    info("n-dx's config matches what the last run left; nothing to accept.");
  }
  return accepted;
}

/** The CLI error for an accept llm-client refused, or `err` itself when it is another failure. */
function acceptRefusal(err: unknown): unknown {
  const e = err as { code?: unknown; name?: unknown; hold?: { pid: number; startedAt: string; path: string }; paths?: readonly string[] } | null;
  if (e?.code === CONFIG_HELD_BY_RUN_CODE && e.hold) {
    return new CLIError(
      `A run is in progress (pid ${e.hold.pid}, started ${e.hold.startedAt}) and holds n-dx's config, so nothing was accepted.`,
      "Accept after the run ends; the run records the config as it leaves it. " +
      `If no run is in progress, remove ${e.hold.path}.`,
    );
  }
  if (e?.name === "ConfigChangesMovedError" && Array.isArray(e.paths)) {
    // Shaped like ConfigChangedSinceRunError ("made the change: " and the
    // list up to the first ". "), so the dashboard reads the new list back.
    return new CLIError(
      "n-dx's config changed again since the changes were shown, so nothing was accepted. " +
      `Changed now, and no n-dx command made the change: ${e.paths.join(", ")}. Review them and accept again.`,
      "Review the files listed, then accept again.",
      CLI_ERROR_CODES.CONFIG_CHANGED_SINCE_RUN,
    );
  }
  return err;
}

// ── CLI entry point ─────────────────────────────────────────────────

export async function cmdConfig(
  dir: string,
  positional: string[],
  flags: Record<string, string>,
): Promise<void> {
  if (positional[0] === CONFIG_ACCEPT_SUBCOMMAND) {
    cmdConfigAccept(dir, flags);
    return;
  }

  const { henchDir } = resolveHenchPaths(dir);

  // Interactive mode
  if (flags.interactive === "true") {
    if (!process.stdin.isTTY) {
      throw new CLIError(
        "Interactive mode requires a terminal.",
        "Use 'hench config <key> <value>' for non-interactive configuration.",
      );
    }
    await runInteractiveMenu(dir, henchDir);
    return;
  }

  // JSON output mode
  if (flags.format === "json") {
    const config = await loadConfig(henchDir);
    result(JSON.stringify(config, null, 2));
    return;
  }

  const key = positional[0];
  const value = positional[1];

  // No arguments — display all config
  if (!key) {
    const config = await loadConfig(henchDir);
    info("Hench Workflow Configuration");
    info(formatConfigDisplay(config));
    return;
  }

  // Get — single key
  if (key && !value) {
    const config = await loadConfig(henchDir);
    const field = CONFIG_FIELDS.find((f) => f.path === key);

    if (!field) {
      // Try direct path access even if not in metadata
      const val = getConfigValue(config, key);
      if (val === undefined) {
        throw new CLIError(
          `Unknown config key: "${key}"`,
          `Valid keys: ${CONFIG_FIELDS.map((f) => f.path).join(", ")}`,
        );
      }
      result(formatValue(val));
      return;
    }

    const val = getConfigValue(config, key);
    if (flags.format !== "json") {
      info(`${field.label}: ${formatValue(val)}`);
      info(`  ${field.description}`);
      info(`  Impact: ${field.impact(val)}`);
    } else {
      result(JSON.stringify(val));
    }
    return;
  }

  // Set — key + value
  const field = CONFIG_FIELDS.find((f) => f.path === key);
  if (!field) {
    throw new CLIError(
      `Unknown config key: "${key}"`,
      `Valid keys: ${CONFIG_FIELDS.map((f) => f.path).join(", ")}`,
    );
  }

  const config = await loadConfig(henchDir);
  const coerced = coerceValue(value, field);
  const preview = previewChange(config, key, coerced);
  const newConfig = setConfigValue(config, key, coerced);

  // Validate
  const validation = validateConfig(newConfig);
  if (!validation.ok) {
    const errors = formatValidationErrors(validation.errors);
    throw new CLIError(
      `Invalid value: ${errors.join(", ")}`,
      "Check the value and try again.",
    );
  }

  const change = await persistConfigChange(dir, henchDir, key, coerced);

  info(`${field.label}: ${formatValue(getConfigValue(config, key))} → ${formatValue(coerced)}`);
  if (preview) {
    info(`Impact: ${preview.impact}`);
  }
  info(`Saved to ${relative(dir, change.savedTo)}`);
  const note = overrideNote(key, change);
  if (note) info(note);
}
