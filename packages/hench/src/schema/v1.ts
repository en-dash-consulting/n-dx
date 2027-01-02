import { PROJECT_DIRS, guardBaselineForLanguage } from "../prd/llm-gateway.js";
import type { LLMVendor, EnvPolicyConfig } from "../prd/llm-gateway.js";
export type { MemoryThrottleConfig } from "../process/memory-throttle.js";
export type { MemoryMonitorConfig } from "../process/memory-monitor.js";
export type { RuntimePoolConfig } from "../process/pool.js";
import type { MemoryThrottleConfig } from "../process/memory-throttle.js";
import type { MemoryMonitorConfig } from "../process/memory-monitor.js";
import type { RuntimePoolConfig } from "../process/pool.js";
export { DEFAULT_WRITE_SHRINK_RATIO, DEFAULT_WRITE_SHRINK_MIN_BYTES } from "../guard/contracts.js";

export const HENCH_SCHEMA_VERSION = "hench/v1";

/**
 * Supported project languages for language-aware guard configuration.
 * "auto" triggers detection during `hench init`. The schema, `hench config`
 * and init derive from this list; the trust review's copy in llm-client and
 * web's settings field are held to it by tests.
 */
export const PROJECT_LANGUAGES = ["typescript", "javascript", "go", "swift", "php"] as const;
export type ProjectLanguage = (typeof PROJECT_LANGUAGES)[number];

export function isProjectLanguage(value: unknown): value is ProjectLanguage {
  return (PROJECT_LANGUAGES as readonly unknown[]).includes(value);
}

/**
 * Configurable subset of policy limits (all optional, defaults applied at runtime).
 *
 * Defined here (schema) rather than in guard/contracts so that schema/v1
 * stays self-contained and guard stays free of schema imports.  The two
 * definitions are structurally identical; TypeScript's structural typing
 * ensures they remain compatible wherever HenchConfig.guard is passed to
 * GuardRails (which accepts the guard-owned GuardConfig interface).
 */
export interface PolicyLimitsConfig {
  /** Maximum commands per minute (0 = unlimited). */
  maxCommandsPerMinute?: number;
  /** Maximum file writes per minute (0 = unlimited). */
  maxWritesPerMinute?: number;
  /** Maximum total bytes written in the session (0 = unlimited). */
  maxTotalBytesWritten?: number;
  /** Maximum total commands in the session (0 = unlimited). */
  maxTotalCommands?: number;
}

/**
 * Security guard configuration embedded in {@link HenchConfig}.
 *
 * Defined here (schema) rather than in guard/contracts so that schema/v1
 * stays self-contained and guard stays free of schema imports.  The two
 * definitions are structurally identical; TypeScript's structural typing
 * ensures they remain compatible wherever HenchConfig.guard is passed to
 * GuardRails (which accepts the guard-owned GuardConfig interface).
 */
export interface GuardConfig {
  blockedPaths: string[];
  allowedCommands: string[];
  /** Credential filtering shared by tool processes and vendor CLIs. */
  env?: EnvPolicyConfig;
  commandTimeout: number;
  maxFileSize: number;
  /** Timeout in ms for spawn-based execution (spawnTool/spawnManaged). 0 = no timeout. */
  spawnTimeout: number;
  /**
   * Wall-clock limit in ms for one vendor CLI session (one `claude`/`codex`
   * spawn). When it elapses the session's process tree is terminated and the
   * run ends with status `timeout`. 0 = no limit. Absent = the built-in
   * default, {@link DEFAULT_SESSION_TIMEOUT_MS}.
   *
   * Separate from {@link spawnTimeout}, which bounds a single tool child:
   * `hench init` writes that value (five minutes) into every config, and a
   * five-minute ceiling on a whole agent session would end ordinary runs.
   */
  sessionTimeout?: number;
  /** Maximum concurrent child processes allowed. */
  maxConcurrentProcesses: number;
  /** Allowed git subcommands. Centralizes the git safety allowlist in guard config. */
  allowedGitSubcommands: string[];
  /**
   * `write_file` refuses to replace an existing file with content smaller than
   * this share of its size (0-1) unless the call passes `rewrite: true`, so a
   * model cannot blank a file it meant to change one line of. 0 disables the
   * check. Default {@link DEFAULT_WRITE_SHRINK_RATIO}.
   */
  writeShrinkRatio?: number;
  /** Existing files at or below this many bytes are exempt from the shrink check. */
  writeShrinkMinBytes?: number;
  /** Policy limits for session-aware rate limiting and resource tracking. */
  policy?: PolicyLimitsConfig;
  /** Memory-based execution throttling configuration. */
  memoryThrottle?: Partial<MemoryThrottleConfig>;
  /** Pre-spawn memory monitoring configuration. */
  memoryMonitor?: Partial<MemoryMonitorConfig>;
  /** Runtime process pool configuration for warm worker reuse. */
  pool?: Partial<RuntimePoolConfig>;
}

export interface RetryConfig {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

/**
 * Canonical retry defaults — the single source for {@link DEFAULT_HENCH_CONFIG}
 * and the per-field defaults in `validate.ts`'s RetryConfigSchema, so a config
 * carrying only some retry members loads with the same values init would write.
 */
export const DEFAULT_RETRY_CONFIG: Readonly<RetryConfig> = {
  maxRetries: 3,
  baseDelayMs: 2000,
  maxDelayMs: 30000,
};

/**
 * Tuning for the summarizing context prune in `agent/lifecycle/context-prune.ts`.
 *
 * Every member trades the same two things against each other: how much of the
 * run the agent can still read verbatim, and how often the prompt prefix the
 * provider cached is invalidated. See {@link DEFAULT_PRUNE_CONFIG} for what the
 * defaults are and why.
 *
 * Only the API loops prune — the CLI loops hand the conversation to the vendor
 * binary, which manages its own window.
 */
export interface PruneConfig {
  /**
   * Turn-pairs tolerated before a prune fires. Sets peak context: the prompt
   * grows by pure append until it crosses this, so raising it raises the
   * largest request the run will send.
   */
  triggerPairs?: number;
  /**
   * Turn-pairs kept verbatim after a prune. Everything older is replaced by a
   * summary, so this is how much of the recent run the agent can still read
   * word-for-word.
   *
   * The gap between this and {@link triggerPairs} is how many turns of
   * append-only, cache-friendly growth follow each prune — raising retention
   * toward the trigger narrows that gap and invalidates the cached prefix more
   * often. Must stay below the trigger.
   */
  retainPairs?: number;
  /**
   * Characters of each dropped message the summarizer is shown. A message
   * longer than this is truncated with a visible marker before the light model
   * ever sees it, so anything past the cap cannot reach the summary.
   */
  transcriptMessageChars?: number;
}

/**
 * Canonical prune defaults — the single source for {@link DEFAULT_HENCH_CONFIG},
 * the per-field defaults in `validate.ts`'s PruneConfigSchema, and the exported
 * constants in `agent/lifecycle/context-prune.ts`.
 *
 * `20`/`10`: unchanged from the pre-configuration behavior — carried, not
 * measured. The 0.7.1 post-release batch was meant to settle them and could
 * not: {@link DEFAULT_HENCH_CONFIG} sets `provider: "cli"`, and only the API
 * loops prune (`agent/lifecycle/cli-loop.ts` hands the window to the vendor
 * binary and never constructs a `ConversationPruner`), so a batch of
 * default-config runs fires no prune at all and reports nothing about these
 * two numbers. Do not read the batch's cost figures as evidence for them.
 *
 * What the pair does rest on is arithmetic. The gap between them is twenty
 * messages, so each prune is followed by ten turns of pure append — the shape
 * the prompt cache rewards — and peak context is the trigger. Against the
 * default `maxTurns: 200` that is a few dozen prunes per run at most. Moving either
 * number trades a known cadence for an unmeasured one, so it wants a batch
 * that actually exercises an API loop first.
 *
 * `2000`: matches {@link MAX_TOOL_OUTPUT_STORED}, the
 * size at which hench truncates a tool result for the run record. Below that the
 * summarizer sees less of a tool result than the run itself keeps — at the
 * original 800 a 2,000-character result lost 60% of its characters before
 * summarization, which is the finding this config surface came from.
 */
export const DEFAULT_PRUNE_CONFIG: Readonly<Required<PruneConfig>> = {
  triggerPairs: 20,
  retainPairs: 10,
  transcriptMessageChars: 2000,
};

/**
 * Floor on {@link PruneConfig.triggerPairs} and {@link PruneConfig.retainPairs}.
 *
 * A floor on usefulness rather than on arithmetic: one retained pair leaves the
 * agent a single turn of verbatim history, and a trigger of 1 prunes on every
 * turn — the front-splice behavior the summarizing prune exists to replace.
 *
 * Lives here, with the defaults, because both places that enforce it are
 * downstream of this module: `validate.ts` refuses a smaller value in
 * `.hench/config.json` and in a `.n-dx.json`/`.n-dx.local.json` override
 * (`loadConfig` re-validates the merged result — see `store/config.ts` —
 * reverting an invalid override instead of letting it through), and
 * `agent/lifecycle/context-prune.ts` clamps to it at runtime as a second
 * line of defense for any `PruneConfig` built outside that path. One
 * constant, so the refusal and the clamp cannot disagree.
 */
export const MIN_PRUNE_PAIRS = 2;

/**
 * Git-safety configuration embedded in {@link HenchConfig}.
 *
 * Governs how checkpoint decisions (currently the pre-run commit gate) react
 * to uncommitted changes in the working tree. Persisted in
 * `.hench/config.json` and editable via `n-dx config hench.git.*`.
 */
export interface GitSafetyConfig {
  /**
   * Lines-changed threshold (insertions + deletions vs HEAD) at or above
   * which the pre-run commit gate escalates: interactive prompts warn about
   * the change size and default to committing instead of proceeding.
   * Below the threshold, behavior is unchanged. 0 disables escalation.
   * Default: {@link DEFAULT_CHECKPOINT_THRESHOLD}.
   */
  checkpointThreshold?: number;
  /**
   * When true, runs refuse to start against a dirty working tree: the
   * interactive gate drops the "proceed" option (commit or stop only) and
   * non-interactive runs (--yes, piped, autonomous) abort. The
   * `--allow-dirty` CLI flag always overrides this setting for a single
   * run. Default: false.
   */
  requireCleanTree?: boolean;
  /**
   * How the pre-run commit gate proposes a subject for the operator's
   * pre-existing changes.
   *
   * `"deterministic"` (default) builds it from the dirty file list — see
   * `pre-run-commit-subject.ts`. `"llm"` restores the previous behaviour:
   * a light-tier model call summarising the diff, sanitised by
   * `extractCommitSubject`, falling back to a fixed string when no
   * provider, no credentials, or unusable output.
   *
   * Only ever reached on the attended path: the gate prompts, and so
   * proposes a subject, solely in an interactive TTY session.
   */
  commitMessage?: GitCommitMessageSource;
}

/** Values for {@link GitSafetyConfig.commitMessage}. */
export type GitCommitMessageSource = "deterministic" | "llm";

/** Default {@link GitSafetyConfig.commitMessage}. */
export const DEFAULT_GIT_COMMIT_MESSAGE_SOURCE: GitCommitMessageSource = "deterministic";

/**
 * Default {@link HenchConfig.promptAgentToMarkInProgress}.
 *
 * False: hench performs the `in_progress` transition itself before the
 * agent starts (`transitionToInProgress`), so instructing the agent to
 * repeat it buys a tool round-trip and a second write of a value already on
 * disk. Set the flag to restore the instruction.
 */
export const DEFAULT_PROMPT_AGENT_TO_MARK_IN_PROGRESS = false;

/**
 * Default {@link GitSafetyConfig.checkpointThreshold}: escalate the pre-run
 * gate when uncommitted changes reach 200 changed lines.
 */
export const DEFAULT_CHECKPOINT_THRESHOLD = 200;

export type Provider = "cli" | "api";

/**
 * Permission posture for the spawned Claude CLI session.
 *
 * Maps directly to Claude CLI's `--permission-mode` flag values.
 * Only meaningful when `provider === "cli"` and the active vendor is Claude;
 * Codex ignores it.
 */
export type PermissionMode = "default" | "acceptEdits" | "bypassPermissions" | "plan";

/** All four valid PermissionMode values, in stable order for validation/UX. */
export const PERMISSION_MODES: readonly PermissionMode[] = [
  "default",
  "acceptEdits",
  "bypassPermissions",
  "plan",
];

export function isPermissionMode(value: unknown): value is PermissionMode {
  return typeof value === "string" && (PERMISSION_MODES as readonly string[]).includes(value);
}

/**
 * Per-vendor agent model override. Only the entry matching the *active*
 * vendor is consulted; the rest are inert, so a config can carry a pinned
 * model for every vendor it switches between.
 *
 * Sits between `--model` and all `llm.*` model configuration in `ndx work`'s
 * resolution order, which is what makes it an agent-only override: `analyze`,
 * `plan` and Ask keep resolving from `llm.*` alone.
 */
export type HenchAgentModels = Partial<Record<LLMVendor, string>>;

/** `hench.testGate.*` — see {@link HenchConfig.testGate}. */
export interface TestGateConfig {
  /**
   * Gate command template. When set it outranks `fullTestCommand` and
   * auto-detection. `{base}` is replaced with the commit the run's diff is
   * measured from (a hex SHA), so a project can gate only what the run
   * touched. Without `{base}` the template is used as written. When it
   * contains `{base}` and no valid base is known, the gate falls back to the
   * command it would have run without the template and records
   * `testGate.scopeFallback`.
   */
  command?: string;
  /**
   * Re-run template for an unattended gate failure. `{suites}` is replaced
   * with the labels on the gate's `test-gate: failed-suites=<list>` line,
   * comma-joined, and the command runs once. A pass absorbs the flake
   * (`testGate.flakyRerun`); a failure fails the run as before. Absent means
   * no re-run.
   */
  rerunCommand?: string;
  /**
   * Test worker cap. When set, hench puts `NDX_TEST_MAX_WORKERS=<n>` into the
   * environment of the gate, its re-run, post-task tests, the completion
   * check's test run and the agent session's shell. Absent sets nothing.
   */
  maxWorkers?: number;
  /**
   * Run the gate, its re-run, post-task tests and the completion check's test
   * run inside the host-wide validation slot: one at a time per OS user across
   * every hench process and worktree. Absent or false takes no slot.
   */
  hostSlot?: boolean;
}

/** Values for {@link ReviewConfig.mode}. */
export type ReviewMode = "off" | "self" | "pair";

/** Default {@link ReviewConfig.mode}. */
export const DEFAULT_REVIEW_MODE: ReviewMode = "off";

/** Vendors that can review in pair mode. Narrower than `LLMVendor`: only CLI vendors. */
export type ReviewerVendor = "claude" | "codex";

/** Bounds and default of {@link ReviewConfig.rounds}. */
export const MIN_REVIEW_ROUNDS = 1;
export const MAX_REVIEW_ROUNDS = 3;
export const DEFAULT_REVIEW_ROUNDS = 2;

/**
 * `hench.review.*` — the project's review pass, one rung below `--review` /
 * `--no-review` and a task's saved `run.review`. The reviewer's model is not
 * set here: it stays `llm.<vendor>.reviewModel`, then `llm.reviewModel`.
 */
export interface ReviewConfig {
  /**
   * `"off"` (default) runs no review. `"self"` is `--review`: the executor's
   * own vendor re-reads the work. `"pair"` has the other vendor review the
   * diff in a fresh session and report only; fixing is the executor's job.
   */
  mode?: ReviewMode;
  /** Reviewer for pair mode. Unset means the other one of claude/codex. */
  vendor?: ReviewerVendor;
  /** Times the executor may fix must-fix findings in pair mode, 1-3. Default 2. */
  rounds?: number;
}

/** Bounds and default of {@link QuickReviewConfig.reviews}. */
export const MIN_QUICK_REVIEWS = 1;
export const MAX_QUICK_REVIEWS = 5;
export const DEFAULT_QUICK_REVIEWS = 3;

/**
 * `hench.quickReview.*` — the experimental quick review step: several fresh
 * reviewers read a validated diff, and one fresh session fixes their must-fix
 * and should-fix findings; the check of the fix comes later. One rung below `--quick-review` /
 * `--no-quick-review`. No zod defaults, like `review`: the run-settings
 * resolver applies them so `--resolve` can tell a set value from an absent one.
 * The reviewers use the review model (`llm.<vendor>.reviewModel`, then
 * `llm.reviewModel`, then the vendor default).
 */
export interface QuickReviewConfig {
  /** Off (default) runs no quick review. */
  enabled?: boolean;
  /** Reviewers started at once, 1-5. Default 3. */
  reviews?: number;
}

/** Default {@link EscalationConfig.after}. */
export const DEFAULT_ESCALATION_AFTER = 2;
/** Default {@link EscalationConfig.maxAttempts}. */
export const DEFAULT_ESCALATION_MAX_ATTEMPTS = 1;

/**
 * `hench.escalation.*` — run a task that keeps failing on a stronger vendor
 * or model before it is skipped as stuck. No zod defaults, like `review`: the
 * resolver applies {@link DEFAULT_ESCALATION_AFTER} and
 * {@link DEFAULT_ESCALATION_MAX_ATTEMPTS}, so `--resolve` can tell a set value
 * from an absent one. See `agent/analysis/escalation.ts`.
 */
export interface EscalationConfig {
  /** Off (default) leaves stuck-task handling exactly as before. */
  enabled?: boolean;
  /** Consecutive failed attempts before the next one is escalated. Default 2. */
  after?: number;
  /** The vendor an escalated attempt runs on. Required for escalation to happen. */
  vendor?: LLMVendor;
  /**
   * The model an escalated attempt runs on. Unset means the escalation
   * vendor's own configured model (`hench.models.<vendor>`, then `llm.*`).
   */
  model?: string;
  /** Escalated attempts allowed before the task is treated as stuck. Default 1. */
  maxAttempts?: number;
}

export interface HenchConfig {
  schema: string;
  provider: Provider;
  /**
   * @deprecated Never read. `ndx work` resolves its model from `--model`, then
   * `hench.models.<vendor>`, then the `llm.*` fields — this scalar is consulted
   * at no point, and its "sonnet" default is meaningless on a non-Claude vendor.
   * Use {@link HenchConfig.models} instead. Retained so existing configs keep
   * validating; setting it changes nothing.
   */
  model: string;
  /**
   * Agent-only model override, keyed by vendor. See {@link HenchAgentModels}.
   * Absent means `ndx work` resolves exactly as every other LLM command does.
   */
  models?: HenchAgentModels;
  maxTurns: number;
  maxTokens: number;
  /**
   * Total token budget per run. 0 = unlimited.
   *
   * Counts every token the run processed at face value: uncached input,
   * cache-write input, cache-read input, and output. Cached input counts
   * toward the budget — otherwise a prompt-cached run would bound only its
   * output, since caching moves nearly all input tokens out of the uncached
   * `input` field.
   */
  tokenBudget: number;
  rexDir: string;
  apiKeyEnv: string;
  guard: GuardConfig;
  retry: RetryConfig;
  loopPauseMs: number;
  maxFailedAttempts: number;
  /** When true, the agent is running in self-heal mode (structural fixes). */
  selfHeal?: boolean;
  /** Detected project language. Drives guard defaults during init. */
  language?: ProjectLanguage;
  /**
   * When true, the CLI loop uses EventAccumulator for result accumulation
   * instead of inline SpawnResult mutation. Spin detection and token budget
   * checks operate on the RuntimeEvent stream via the accumulator.
   *
   * This is a migration flag — both paths produce equivalent run records.
   * Will be removed once the event pipeline is validated in production.
   */
  useEventPipeline?: boolean;
  /**
   * When true, the API loop resolves the LLM provider via ProviderRegistry
   * instead of a hardcoded Claude vendor check. Enables registry-based
   * provider resolution for future multi-vendor API support.
   *
   * This is a migration flag — both paths produce identical results for
   * Claude. Will be removed once the registry path is validated.
   */
  useRegistryProvider?: boolean;
  /** Discovered claude CLI path, persisted by ndx init to avoid re-discovery on every run. */
  claudePath?: string;
  /**
   * Offer to revert uncommitted file changes when a run fails. Default: true.
   * The revert is prompt-only — it never runs without an interactive
   * confirmation, so non-interactive/autonomous/--yes runs never revert.
   * Set to false to suppress the prompt entirely (equivalent to --no-rollback).
   * The --no-rollback CLI flag always overrides this setting for a single run.
   */
  rollbackOnFailure?: boolean;
  /**
   * When true, the agent performs `git commit` itself at the end of the run
   * (legacy behavior — Claude CLI does this by default when the prompt tells
   * it to commit). When false (default), the agent stages changes and writes
   * its proposed commit message to `.hench-commit-msg.txt`; n-dx then prompts
   * the user to approve the commit before running `git commit -F <file>`.
   */
  autoCommit?: boolean;
  /**
   * Keep the workflow step telling the agent to mark its task `in_progress`
   * through `rex_update_status`.
   *
   * Off by default, and the instruction is gone with it, because hench has
   * already made that transition before the agent is given the prompt —
   * `transitionToInProgress` runs in both the API and CLI loops, ahead of
   * the first turn. What the instruction bought was a tool round-trip and a
   * second write of a value already on disk, which also leaves
   * `.rex/prd_tree/` dirty at a moment the uncommitted-work gate inspects.
   *
   * This governs the `in_progress` step only. The *completion* step stays
   * regardless: the agent's `rex_update_status(completed)` call does not
   * write the PRD — rex parks it on the task claim and hench applies it
   * after the test gate — and it carries the `resolutionType` and
   * `resolutionDetail` nothing else can supply.
   */
  promptAgentToMarkInProgress?: boolean;
  /**
   * Project skills to name in every run's system prompt, by directory name
   * (`.claude/skills/<name>/SKILL.md`, else `.agents/skills/<name>/SKILL.md`).
   * The agent is told to read a listed skill's file before the work it covers,
   * since it cannot invoke skills by name. Opt-in: operator workflows such as
   * `ndx-work` live in the same directories and must not reach a running agent.
   * A name with no file is skipped with a warning. Default: none.
   */
  projectSkills?: string[];
  /**
   * When true, runs are in autonomous mode (non-interactive) without passing
   * --auto/--loop/--epic-by-epic on every invocation. In this mode:
   * - Test gate failures fail the run, as they do for any autonomous run —
   *   there is no operator to answer the rerun/skip/abort prompt
   * - Commit prompts are bypassed; the agent commits itself directly
   * - Rollback on failure is disabled (no non-interactive revert prompt)
   *
   * The CLI flags above always take precedence over this setting.
   */
  autonomous?: boolean;
  /**
   * How task spawns relate to vendor sessions.
   *
   * - `"fork"` (default where supported) — run orientation once, then fork
   *   that session per task (Claude: `--resume <id> --fork-session`;
   *   capability-gated Codex: `exec fork <id>`), so tasks reuse orientation.
   * - `"batch"` — execute up to {@link tasksPerSession} tasks in one session,
   *   feeding each next brief as a follow-up turn. Vendor-neutral.
   * - `"cold"` — a fresh spawn per task (the original behavior).
   *
   * Forking supports Claude CLI and Codex CLI when capability and execution
   * identity checks pass. Unsupported CLIs, unverifiable Codex identities and
   * the API provider resolve to `"cold"`. Resume support alone is insufficient. See
   * `resolveSessionStrategy` in `agent/lifecycle/session-cache.ts`.
   */
  sessionStrategy?: "fork" | "batch" | "cold";
  /**
   * Tasks executed per session under the `"batch"` strategy (default: 4).
   * Bounded deliberately — a longer shared session saves more cold starts
   * but accumulates cross-task context that can bleed between them.
   */
  tasksPerSession?: number;
  /**
   * How long a cached orientation session may be forked before it is
   * rebuilt, in hours (default: 24). The analysis fingerprint invalidates a
   * parent when the repo is re-analyzed; this bounds how stale an
   * orientation can get without one.
   */
  parentMaxAgeHours?: number;
  /**
   * Total lifetime of a `"batch"` chain, measured from the task that opened
   * it, in hours (default: 8). Bounds how far the repository can move beneath
   * a long-running loop before the shared transcript is retired.
   */
  batchMaxAgeHours?: number;
  /**
   * Idle window of a `"batch"` chain, measured from its last task, in hours
   * (default: 1). Separate from {@link batchMaxAgeHours} because the two catch
   * different drift: a loop that has run a long time, versus one that stopped
   * while someone worked in the same tree by hand.
   */
  batchMaxIdleHours?: number;
  /**
   * Ceiling on vendor spawns for a single task (default: 8).
   *
   * Every spawn counts — the initial one, failure retries, plan-mode
   * re-spawns, and fallbacks — because the defect this bounds was
   * multiplication between independent allowances, not any single one being
   * too generous. Hitting the ceiling fails the task loudly with the
   * breakdown rather than continuing to spend.
   */
  maxSpawnsPerTask?: number;
  /**
   * Identical tool calls, inside a sliding window and with no file written in
   * between, before a run is stopped as livelocked (default: 6; 0 disables).
   *
   * The escape hatch exists because the threshold is a judgement call about
   * other people's workloads — see `agent/analysis/livelock.ts` for how it was
   * picked and what "identical" means.
   */
  livelockThreshold?: number;
  /**
   * USD spend cap for one run (one task), priced from its token usage with
   * llm-client's model table. Checked before every vendor spawn and every
   * API-provider model request; a run that has reached it stops with status `budget_exceeded`. 0 or absent =
   * unlimited. A task's saved `run` block cannot set or raise it.
   */
  maxCostUsdPerRun?: number;
  /**
   * USD spend cap across every run started today (local calendar day), read
   * from `.hench/runs` before every vendor spawn or API request. Same pricing, status and
   * saved-block rule as {@link maxCostUsdPerRun}. 0 or absent = unlimited.
   */
  maxCostUsdPerDay?: number;
  /**
   * When true, skip the mandatory full test suite gate before commit.
   * Default: false (gate is mandatory). The --skip-test-gate CLI flag sets this.
   * Test gate failure blocks commit unless this flag is set or user selects skip.
   */
  skipFullTestGate?: boolean;
  /**
   * Set by `applyRepoTrust` (store/trust.ts) while the checkout is restricted:
   * `fullTestCommand` and `testGate.command` / `rerunCommand` were removed, and
   * the test-command resolver must not read them back from the project config.
   * Never persisted; not in the schema.
   */
  repositoryTestCommandsWithheld?: boolean;
  /**
   * Full test suite command for mandatory pre-commit gate.
   * Resolution precedence:
   * 1. .hench/config.json fullTestCommand field
   * 2. .n-dx.json hench.fullTestCommand field
   * 3. Auto-detect from package.json (test, test:all scripts)
   * 4. Interactive prompt (when none of above are available)
   * Example: "pnpm test" or "npm run test:all"
   */
  fullTestCommand?: string;
  /**
   * Milliseconds the full test suite gate may take before it is killed and the
   * run fails. Default: 900000 (15 min), mirroring
   * `DEFAULT_TEST_GATE_TIMEOUT_MS` in `tools/test-runner.ts` — see its docblock
   * for the measurement the number comes from.
   *
   * The default is roughly 3x this repo's own measured suite duration. A large
   * monorepo running every package can still legitimately exceed it — and
   * because the gate runs while an agent is also competing for CPU, headroom
   * matters:
   * a timeout aborts a task whose work was already done and committed. Raise
   * this rather than reaching for `skipFullTestGate`, which gives up the check
   * entirely.
   *
   * Set to 0 for no limit. That trades a hung suite blocking the run forever
   * against never being cut off mid-suite; prefer a generous number over 0.
   *
   * Resolution: `.hench/config.json` is merged with `.n-dx.json`'s
   * `hench.fullTestTimeoutMs`, which wins (see `loadConfig`).
   */
  fullTestTimeoutMs?: number;
  /**
   * Maximum number of times to re-prompt the agent when it produces a plan
   * without executing code modifications (default: 2).
   * Set to 0 to disable plan-only detection and allow completion with plans only.
   * Applies to autonomous and pair-programming modes.
   */
  planOnlyMaxRetries?: number;
  /**
   * Permission posture for the spawned Claude CLI session.
   *
   * When set, hench passes `--permission-mode <value>` to the Claude CLI.
   * When omitted, hench picks a default at runtime: autonomous runs
   * (`--auto`/`--loop`/`--epic-by-epic`) default to `"acceptEdits"` so the
   * agent can drive edits to completion without waiting on plan-mode
   * approval; interactive one-shot runs leave the flag off so Claude CLI
   * uses its built-in `default` mode and the user approves each tool.
   *
   * Only meaningful when `provider === "cli"` and the active vendor is
   * Claude — Codex ignores the field.
   */
  permissionMode?: PermissionMode;
  /**
   * Milliseconds to wait after `.hench-commit-msg.txt` is first detected with
   * non-empty content before automatically committing staged changes.
   *
   * **Default 0 — disabled.** This commits mid-run, before the test gate,
   * the uncommitted-work gate and the completion write have had their say,
   * and it commits only what happens to be staged at that moment: no PRD
   * paths, no review repairs, and nothing the agent staged afterwards. It
   * then suppresses the real commit path, so the completion write never
   * reaches a commit either.
   *
   * It was a safety net for runs that die after the agent staged its work
   * but before finalization. That case is now covered without committing
   * anything unverified: the uncommitted-work gate refuses to record the
   * task done, and the next run's pre-run commit gate offers the leftovers
   * as a checkpoint. A positive value restores the timer.
   */
  commitMsgTimeoutMs?: number;
  /**
   * Git-safety settings for checkpoint decisions (pre-run commit gate).
   * See {@link GitSafetyConfig} for field semantics and defaults.
   */
  git?: GitSafetyConfig;
  /**
   * Opt-in test-gate templates. Absent leaves the gate exactly as
   * `fullTestCommand` / auto-detection resolve it.
   */
  testGate?: TestGateConfig;
  /** The project's review pass. See {@link ReviewConfig}. */
  review?: ReviewConfig;
  /** The experimental quick review step. See {@link QuickReviewConfig}. */
  quickReview?: QuickReviewConfig;
  /** Escalating a failing task before it is skipped as stuck. See {@link EscalationConfig}. */
  escalation?: EscalationConfig;
  /**
   * Whether the Anthropic API loop marks `cache_control` breakpoints on the
   * request (see `agent/lifecycle/prompt-cache.ts`). Default: true.
   *
   * Set to false when `claude.api_endpoint` points at a gateway or proxy that
   * rejects the `cache_control` field (some OpenAI-to-Anthropic shims, some
   * enterprise gateways, Bedrock's legacy InvokeModel path for models without
   * caching) — those return a 400 on turn 1 with no other way to disable the
   * markers. When false, the request is sent as it was before prompt caching
   * was added: `system` as a plain string, tools and messages untouched.
   * Only meaningful when `provider === "api"` with the Claude vendor; the CLI
   * loop never calls into `prompt-cache.ts`.
   */
  promptCache?: boolean;
  /**
   * TTL for the Anthropic API loop's `cache_control` breakpoints (see
   * `agent/lifecycle/prompt-cache.ts`). Default: `"5m"`.
   *
   * Anthropic measures a cache entry's TTL from the start of the request
   * that wrote or read it, so time spent on generation and tool calls
   * counts against the window. A turn whose tool call runs long (the test
   * gate alone allows up to `fullTestTimeoutMs`) commonly exceeds the
   * 5-minute default before the next request, so the cached prefix is
   * re-written at the 1.25x-input rate instead of read at 0.1x.
   *
   * `"1h"` extends both breakpoints (there are always exactly two — see the
   * module header on `prompt-cache.ts`) to Anthropic's one-hour TTL. It only
   * pays off when the start-to-start gap between turns regularly falls
   * between 5 and 60 minutes: below 5 minutes the default window already
   * covers it, and above 60 minutes neither TTL helps. A 1-hour write costs
   * 2x input rather than 1.25x — cost estimates do not price that
   * difference; see the caveat above `MODEL_COSTS` in llm-client's
   * `config.ts`, which documents that every write is priced at the
   * 1.25x rate regardless of TTL, so enabling `"1h"` makes estimated spend
   * under-report the real bill by the gap between 1.25x and 2x on writes.
   * Enable it only when turns are consistently slow enough to miss the
   * default window.
   *
   * Only meaningful when `provider === "api"` with the Claude vendor and
   * `promptCache !== false`.
   */
  promptCacheTtl?: PromptCacheTtl;
  /**
   * Tuning for the summarizing context prune the API loops run once a
   * conversation outgrows the trigger. See {@link PruneConfig} for field
   * semantics and {@link DEFAULT_PRUNE_CONFIG} for the defaults.
   */
  prune?: PruneConfig;
}

/** The two prompt-cache TTLs Anthropic's `cache_control` breakpoints support. */
export type PromptCacheTtl = "5m" | "1h";

// ── Language-specific guard defaults ──────────────────────────────────

/**
 * The three allow/block lists come from `@n-dx/llm-client`'s
 * `guardBaselineForLanguage`, which is also what repository trust compares a
 * checkout's `.hench/config.json` against — so "the defaults" and "the
 * baseline an untrusted repository is clamped to" are one table and cannot
 * drift. The baseline blocks credential files (`.env`, keys) for every
 * language. The timeouts and limits here are hench's own.
 */
function guardWithBaseline(
  language: string,
  limits: Omit<GuardConfig, "blockedPaths" | "allowedCommands" | "allowedGitSubcommands">,
): GuardConfig {
  return { ...guardBaselineForLanguage(language), ...limits };
}

/** Guard defaults for JS/TS projects (the existing default). */
const JS_TS_GUARD_DEFAULTS: GuardConfig = guardWithBaseline("typescript", {
  commandTimeout: 30000,
  maxFileSize: 1048576,
  spawnTimeout: 300000,          // 5 minutes
  maxConcurrentProcesses: 3,
});

/** Guard defaults for Go projects. */
const GO_GUARD_DEFAULTS: GuardConfig = guardWithBaseline("go", {
  commandTimeout: 30000,
  maxFileSize: 1048576,
  spawnTimeout: 300000,          // 5 minutes
  maxConcurrentProcesses: 3,
});

/**
 * Guard defaults for Swift projects (SwiftPM / Xcode).
 *
 * `swift` covers `swift build`, `swift test`, `swift package …`. `make` is
 * included because Swift app codebases very commonly wrap their full build +
 * test + lint gate in a Makefile target (e.g. `make validate`). `xcodebuild`
 * + `xcrun` cover Xcode-driven builds and CLI tools. Blocked paths are the
 * shared baseline, which keeps every ecosystem's dependency and build
 * directories (`.build/`, `DerivedData/`, `node_modules/`, …) out of reach.
 */
const SWIFT_GUARD_DEFAULTS: GuardConfig = guardWithBaseline("swift", {
  commandTimeout: 60000,           // Swift builds are slower than `go test` — 60s.
  maxFileSize: 1048576,
  spawnTimeout: 600000,            // 10 minutes — Xcode builds can run long.
  maxConcurrentProcesses: 3,
});

/**
 * Guard defaults for PHP projects: `php`, `composer` and `vendor/bin/phpunit`
 * are admitted, and `vendor/` is blocked like every dependency directory.
 * The checks hench itself runs on the agent's PHP changes (`php -l`,
 * `composer validate`, PHPUnit) are in `tools/php-guards.ts`.
 */
const PHP_GUARD_DEFAULTS: GuardConfig = guardWithBaseline("php", {
  commandTimeout: 30000,
  maxFileSize: 1048576,
  spawnTimeout: 300000,          // 5 minutes
  maxConcurrentProcesses: 3,
});

/**
 * Returns the language-appropriate guard defaults.
 * Falls back to JS/TS defaults for unknown languages.
 */
export function guardDefaultsForLanguage(language?: ProjectLanguage): GuardConfig {
  if (language === "go") return { ...GO_GUARD_DEFAULTS };
  if (language === "swift") return { ...SWIFT_GUARD_DEFAULTS };
  if (language === "php") return { ...PHP_GUARD_DEFAULTS };
  return { ...JS_TS_GUARD_DEFAULTS };
}

/**
 * Default hench configuration. When `language` is provided, guard defaults
 * are tuned for that language's toolchain. Omitting it preserves the
 * existing JS/TS defaults for backward compatibility.
 */
export function DEFAULT_HENCH_CONFIG(language?: ProjectLanguage): HenchConfig {
  return {
    schema: HENCH_SCHEMA_VERSION,
    provider: "cli",
    model: "sonnet",
    maxTurns: 200,
    maxTokens: 8192,
    tokenBudget: 0,
    rexDir: PROJECT_DIRS.REX,
    apiKeyEnv: "ANTHROPIC_API_KEY",
    guard: guardDefaultsForLanguage(language),
    retry: { ...DEFAULT_RETRY_CONFIG },
    prune: { ...DEFAULT_PRUNE_CONFIG },
    loopPauseMs: 2000,
    maxFailedAttempts: 3,
    autoCommit: false,
    planOnlyMaxRetries: 2,
    ...(language ? { language } : {}),
  };
}

/** Default {@link GuardConfig.sessionTimeout}: two hours per vendor CLI session. */
export const DEFAULT_SESSION_TIMEOUT_MS = 2 * 60 * 60 * 1000;

export type RunStatus = "running" | "completed" | "failed" | "timeout" | "budget_exceeded" | "error_transient" | "cancelled";

/**
 * Statuses a run ends in when it failed. The rollback gate
 * (`agent/lifecycle/shared.ts`) and the consecutive-failure counter
 * (`cli/commands/consecutive-failures.ts`) both answer "did this run end in
 * failure?" from this one set, so a status cannot be rolled back yet still
 * reset the counter (or vice versa).
 */
export const FAILED_RUN_STATUSES: ReadonlySet<string> = new Set<RunStatus>([
  "failed",
  "timeout",
  "budget_exceeded",
  "error_transient",
  "cancelled",
]);

/**
 * Statuses that count as a hard failure for stuck-task detection and workflow
 * analysis. Transient errors (API rate limits, network blips) do not count
 * because they are expected to self-resolve on retry.
 */
export const HARD_FAILURE_RUN_STATUSES: ReadonlySet<string> = new Set<RunStatus>([
  "failed",
  "timeout",
  "budget_exceeded",
]);

export interface ToolCallRecord {
  turn: number;
  tool: string;
  input: Record<string, unknown>;
  output: string;
  durationMs: number;
}

/** How much of a tool's output a run record keeps in {@link ToolCallRecord.output}. */
export const MAX_TOOL_OUTPUT_STORED = 2000;

export interface TokenUsage {
  input: number;
  output: number;
  cacheCreationInput?: number;
  cacheReadInput?: number;
}

/**
 * Normalized per-run token totals suitable for PRD rollup.
 *
 * Derived from {@link TokenUsage} via {@link normalizeRunTokens}. Stored on
 * every {@link RunRecord} so that downstream consumers (dashboards, rollup
 * queries) can join runs to PRD items by `taskId` without re-parsing
 * transcripts or re-deriving cache accounting on every read.
 *
 * - `input`  — uncached input tokens
 * - `output` — completion tokens
 * - `cached` — cache-write + cache-read tokens (combined)
 * - `total`  — sum of the three fields above
 */
export interface RunTokens {
  input: number;
  output: number;
  cached: number;
  total: number;
  /**
   * Whether {@link cached} is a measurement, a derivation, or unknown.
   *
   * `cached: 0` is two different facts wearing one number — a vendor that
   * accounted for caching and cached nothing, and a vendor that never
   * reported cache data at all. The second is the common case for a Codex
   * run whose token counts were scraped from `Tokens used: N in, N out`, and
   * reading it as "no cache" is what let those runs be priced as if they had
   * spent nothing on context.
   *
   * v1 additive field — old records without it load normally, and readers
   * should treat its absence the same way they treat `"unavailable"`.
   */
  cachedProvenance?: TokenProvenance;
}

/**
 * Where a token count came from. Mirrors `TokenCacheProvenance` in
 * `@n-dx/llm-client`, declared inline here for the same reason
 * {@link RunDiagnostics.tokenDiagnosticStatus} is: the persisted schema owns
 * its own literals so a foundation-layer rename cannot silently change what
 * a run file is allowed to contain.
 *
 * Nothing produces `"estimated"` today. It is in the type so that a future
 * estimator has somewhere to land that a reader cannot mistake for a
 * measurement.
 */
export type TokenProvenance = "measured" | "estimated" | "unavailable";

/** Ranked best-first, for {@link rollUpProvenance}. */
const PROVENANCE_RANK: readonly TokenProvenance[] = ["measured", "estimated", "unavailable"];

/**
 * The strongest provenance any turn reported.
 *
 * A run whose first turn was measured and whose last reported nothing still
 * has real cache numbers in its total, so the total is a measurement — it is
 * simply an incomplete one, which {@link RunDiagnostics.tokenDiagnosticStatus}
 * is the field that says so.
 */
function rollUpProvenance(turns: ReadonlyArray<TurnTokenUsage> | undefined): TokenProvenance {
  if (!turns || turns.length === 0) return "unavailable";
  for (const candidate of PROVENANCE_RANK) {
    if (turns.some((turn) => turn.cacheProvenance === candidate)) return candidate;
  }
  return "unavailable";
}

/**
 * Normalize a {@link TokenUsage} into the PRD-rollup shape.
 *
 * Accepts `undefined` (and missing cache fields) so it can be called
 * unconditionally at save time — aborted, failed, and zero-usage runs
 * all produce a valid tuple with the correct zeros.
 *
 * @param turns Per-turn usage, when the run recorded any. Supplies
 *   {@link RunTokens.cachedProvenance}, which {@link TokenUsage} cannot carry:
 *   an absent cache field and a zero one collapse to the same value there, and
 *   telling them apart is the whole point of the provenance.
 */
export function normalizeRunTokens(
  usage: TokenUsage | undefined,
  turns?: ReadonlyArray<TurnTokenUsage>,
): RunTokens {
  const input = usage?.input ?? 0;
  const output = usage?.output ?? 0;
  const cached = (usage?.cacheCreationInput ?? 0) + (usage?.cacheReadInput ?? 0);
  return {
    input,
    output,
    cached,
    total: input + output + cached,
    cachedProvenance: rollUpProvenance(turns),
  };
}

/** Token usage for a single API turn. */
export interface TurnTokenUsage {
  turn: number;
  input: number;
  output: number;
  cacheCreationInput?: number;
  cacheReadInput?: number;
  /** LLM vendor used for this token event (e.g. "claude", "codex"). */
  vendor?: string;
  /** Model used for this token event. */
  model?: string;
  /**
   * Diagnostic status of token usage data for this turn.
   * - `complete` — both input and output fields were present and numeric
   * - `partial` — only one of input/output was present; the other was backfilled to 0
   * - `unavailable` — neither field was present; values are synthetic zeros
   */
  diagnosticStatus?: "complete" | "partial" | "unavailable";
  /**
   * Whether this turn's cache counts were reported by the vendor.
   *
   * Separate from {@link diagnosticStatus}, which is about input and output:
   * a turn can report those two completely and still say nothing about
   * caching, which is exactly what a Codex turn scraped from text does.
   *
   * v1 additive field — old records without it load normally.
   */
  cacheProvenance?: TokenProvenance;
}

/**
 * Diagnostic metadata for a single prompt section.
 *
 * Captured at prompt construction time and stored on the run record
 * so post-hoc analysis can verify prompt composition without replaying
 * the full prompt text.
 */
export interface PromptSectionDiagnostic {
  /** Section name (e.g. "system", "brief", "workflow"). */
  name: string;
  /** Byte length of the section content (UTF-8). */
  byteLength: number;
}

/**
 * Run-level diagnostics captured during execution.
 *
 * Provides observability into how token usage was parsed and whether
 * the data is trustworthy. Stored on the run record so that post-hoc
 * analysis can distinguish "vendor returned zeros" from "vendor omitted
 * usage data and we backfilled zeros".
 */
export interface RunDiagnostics {
  /**
   * Overall token diagnostic status for the run.
   * Derived from per-turn diagnostic statuses:
   * - `complete` — all turns reported complete token data
   * - `partial` — at least one turn had partial data
   * - `unavailable` — at least one turn had no token data
   */
  tokenDiagnosticStatus: "complete" | "partial" | "unavailable";
  /** Output parse mode used by the vendor wrapper (e.g. "stream-json", "json", "api-sdk"). */
  parseMode: string;
  /** Vendor-specific diagnostic notes (e.g. "codex_usage_missing"). */
  notes: string[];
  /**
   * Prompt section diagnostics from the initial prompt envelope.
   *
   * Captures the name and byte size of each section assembled into
   * the prompt, enabling observability into prompt composition without
   * storing the full prompt text.
   */
  promptSections?: PromptSectionDiagnostic[];

  // ── Runtime identity fields (captured at run start) ───────────────

  /**
   * LLM vendor active for this run (e.g. "claude", "codex").
   *
   * v1 additive field — old records without this field load normally.
   */
  vendor?: string;
  /**
   * Sandbox mode in effect (e.g. "workspace-write", "read-only").
   *
   * v1 additive field — old records without this field load normally.
   */
  sandbox?: string;
  /**
   * Approval policy in effect (e.g. "never", "on-request").
   *
   * v1 additive field — old records without this field load normally.
   */
  approvals?: string;
  /**
   * Last 200 lines of the full test suite gate's combined stdout/stderr,
   * copied from `RunRecord.testGate.outputTail` when the gate fails or
   * cannot be launched. Kept here too (not just on `testGate`) so gate
   * output is discoverable wherever diagnostics are already being read.
   *
   * v1 additive field — old records without this field load normally.
   */
  testGateOutputTail?: string;
  /**
   * The gate's failure digest — FAIL lines, first assertion blocks, suite
   * summary — copied from `RunRecord.testGate.failureDigest`. The tail above
   * can be all noise from passing suites (run 6eacca42); this cannot.
   *
   * v1 additive field — old records without this field load normally.
   */
  testGateFailureDigest?: string;
}

/**
 * Serializable representation of a RuntimeEvent for persistence.
 *
 * Mirrors the `RuntimeEvent` contract from `@n-dx/llm-client` but uses
 * plain (non-readonly) fields so that the type is JSON-serializable and
 * Zod-validatable. Stored on `RunRecord.events` when verbose/debug mode
 * is enabled.
 */
export interface PersistedRuntimeEvent {
  /** Event type. */
  type: string;
  /** Which vendor produced this event. */
  vendor: string;
  /** Monotonically increasing turn number (1-based). */
  turn: number;
  /** ISO 8601 timestamp when the event was received. */
  timestamp: string;

  // ── Type-specific payloads (only one is set per event) ──

  /** Assistant message text (type: "assistant"). */
  text?: string;

  /** Tool invocation details (type: "tool_use"). */
  toolCall?: {
    tool: string;
    input: Record<string, unknown>;
    /** The vendor's id for this call, when it reports one. */
    id?: string;
  };

  /** Tool execution result (type: "tool_result"). */
  toolResult?: {
    tool: string;
    output: string;
    durationMs: number;
    /** `toolCall.id` of the call this answers, when known. */
    id?: string;
    /** Whether the call failed, when the vendor reported it. Absent in older frames and when unknown. */
    isError?: boolean;
  };

  /** Token usage for this turn or cumulative (type: "token_usage"). */
  tokenUsage?: TokenUsage;

  /** Failure details (type: "failure"). */
  failure?: {
    category: string;
    message: string;
    vendorDetail?: string;
  };

  /** Completion summary text (type: "completion"). */
  completionSummary?: string;
}

export interface CommandRecord {
  command: string;
  exitStatus: "ok" | "error" | "timeout" | "blocked";
  durationMs: number;
}

export interface TestRecord {
  command: string;
  passed: boolean;
  durationMs: number;
}

export interface SummaryCounts {
  filesRead: number;
  filesChanged: number;
  commandsExecuted: number;
  testsRun: number;
  toolCallsTotal: number;
}

export interface PostRunTestRecord {
  /** Whether tests were executed. */
  ran: boolean;
  /** Whether all tests passed. */
  passed: boolean;
  /** The command that was executed. */
  command?: string;
  /** Human-readable test output (truncated). */
  output?: string;
  /** Duration in ms. */
  durationMs?: number;
  /** Test files that were specifically targeted. Empty if full suite. */
  targetedFiles: string[];
  /** Error message if tests couldn't be run. */
  error?: string;
  /** Milliseconds spent waiting for the validation slot. Set only when `hench.testGate.hostSlot` is on. */
  queueMs?: number;
  /** Milliseconds the command ran inside the validation slot. Set only when `hench.testGate.hostSlot` is on. */
  executionMs?: number;
}

export interface RunSummaryData {
  filesChanged: string[];
  filesRead: string[];
  commandsExecuted: CommandRecord[];
  testsRun: TestRecord[];
  /** Automatic post-task test results. */
  postRunTests?: PostRunTestRecord;
  /**
   * Files changed with their git status codes (A/M/D/R/C/T).
   *
   * Populated from git diff-tree after commit. Format is "STATUS\tPATH"
   * matching git's output. Provides accurate tracking of what was actually
   * committed, replacing tool-call-based heuristics.
   *
   * v1 additive field — old records without this field load normally.
   */
  fileChangesWithStatus?: string[];
  counts: SummaryCounts;
}

export interface RunMemoryStats {
  /** Peak RSS of the hench process during this run (bytes). */
  peakRssBytes: number;
  /** System available memory at run start (bytes). -1 if unavailable. */
  systemAvailableAtStartBytes: number;
  /** System available memory at run end (bytes). -1 if unavailable. */
  systemAvailableAtEndBytes: number;
  /** System total memory (bytes). */
  systemTotalBytes: number;
}

export interface TestPackageResult {
  /** Package name/path (e.g., "packages/hench", "packages/rex") */
  name: string;
  /** Whether tests passed for this package */
  passed: boolean;
  /** Total number of tests run */
  testCount?: number;
  /** Number of failed tests */
  failureCount?: number;
  /** Abbreviated error output (last 500 chars) */
  failureOutput?: string;
  /** Elapsed time for this package (ms) */
  durationMs?: number;
}

/**
 * Outcome of the mandatory pre-commit test gate.
 *
 * Three outcomes, and `ran` is what distinguishes them — check it before
 * `passed`:
 *
 * - `ran: true`  — the command executed. Missing required coverage fails the gate.
 * - `ran: false` + `skipReason` — deliberately not run (e.g. no files changed).
 * - `ran: false` + `error` — INCONCLUSIVE. The gate could not be executed at
 *   all (the command could not be spawned). `passed` is meaningless here and is
 *   set false only because the field is required; treating it as a verdict
 *   reports "your tests failed" for a suite that never started.
 */
export interface TestGateResult {
  /** Whether the test gate ran at all. See the interface docblock — check this before `passed`. */
  ran: boolean;
  /** Overall pass/fail (all packages must pass). Only meaningful when `ran` is true. */
  passed: boolean;
  /** Per-package results */
  packages: TestPackageResult[];
  /** Reason gate was deliberately skipped, if applicable */
  skipReason?: string;
  /** Required files excluded by the launcher, including on a failed retry. */
  excluded?: Array<{ profile: string; reason: string; files: string[] }>;
  /** Selection before any optional retry. Absent on older records. */
  source?: "test-gate-template" | "config" | "project-config" | "auto-detect" | "user-prompt";
  /** Null for interrupted processes, absent when no process started. */
  exitCode?: number | null;
  /** First actionable output line from a failing suite. */
  failureReason?: string;
  /** The full test command executed */
  command?: string;
  /** Total elapsed time (ms) */
  totalDurationMs?: number;
  /**
   * Milliseconds spent waiting for the validation slot, summed over the gate
   * and its re-run. Set only when `hench.testGate.hostSlot` is on.
   */
  queueMs?: number;
  /** Milliseconds the gate and its re-run ran inside the slot. Set only when `hench.testGate.hostSlot` is on. */
  executionMs?: number;
  /** Why the gate could not produce a verdict (never launched, or timed out) */
  error?: string;
  /**
   * Last 200 lines of the gate's combined stdout/stderr, for post-hoc
   * diagnosis. Only populated when the gate did not pass (or could not be
   * launched) and produced some output — a green gate needs no post-mortem.
   */
  outputTail?: string;
  /**
   * What failed, extracted from the whole output rather than its tail: the
   * FAIL lines, the first failures' assertion blocks, and the per-suite
   * summary. Present only when the output had a FAIL line or a suite summary,
   * so a timeout or crash with neither keeps just {@link outputTail}. See
   * `extractFailureDigest` in tools/test-runner.ts.
   */
  failureDigest?: string;
  /**
   * The commit `{base}` was replaced with in `hench.testGate.command`.
   * Absent when no template was used (or it had no `{base}`).
   */
  base?: string;
  /**
   * Suites the gate command said it selected, parsed from a
   * `test-gate: selected-suites=<comma list>` line in its whole output.
   * Absent when the output carried no such line.
   */
  suites?: string[];
  /**
   * Why the templated command was not used and the untemplated one ran
   * instead (the template needs `{base}` and no valid base was known).
   */
  scopeFallback?: string;
  /**
   * Suites that failed and then passed on the `hench.testGate.rerunCommand`
   * re-run — flakes absorbed. `firstFailure` is one line naming what failed
   * the first time. Present only when the re-run passed.
   */
  flakyRerun?: TestGateFlakyRerun[];
  /**
   * The first attempt of a gate that was re-run. When the re-run passed, the
   * top-level fields describe the re-run and this keeps the original verdict.
   */
  firstAttempt?: TestGateFirstAttempt;
  /** The one `hench.testGate.rerunCommand` re-run of the failed suites, if any. */
  rerun?: TestGateRerun;
  /**
   * Why `hench.testGate.rerunCommand` did not run after this gate failed
   * (no failed-suites line, an unsafe label, no `{suites}` placeholder).
   */
  rerunSkipped?: string;
}

/** One absorbed flake. See {@link TestGateResult.flakyRerun}. */
export interface TestGateFlakyRerun {
  suite: string;
  firstFailure: string;
}

/** See {@link TestGateResult.firstAttempt}. */
export interface TestGateFirstAttempt {
  exitCode?: number | null;
  failureReason?: string;
  command?: string;
  totalDurationMs?: number;
  failedSuites: string[];
  /** Suites the first attempt selected (its own `selected-suites=` line). */
  suites?: string[];
}

/** See {@link TestGateResult.rerun}. */
export interface TestGateRerun {
  exitCode?: number | null;
  failureReason?: string;
  command: string;
  suites: string[];
  passed: boolean;
  totalDurationMs?: number;
  /** Why the re-run gave no verdict (timed out, never launched). */
  error?: string;
}

export interface DependencyVulnerability {
  /** Package name */
  name: string;
  /** Current version */
  version: string;
  /** Severity level */
  severity: "critical" | "high" | "moderate" | "low";
}

export interface DependencyOutdated {
  /** Package name */
  name: string;
  /** Current version */
  current: string;
  /** Latest available version */
  latest: string;
  /** Type of update: major, minor, or patch */
  type: "major" | "minor" | "patch";
}

export interface DependencyAuditPackageResult {
  /** Workspace package name or path */
  name: string;
  /** Number of vulnerabilities found */
  vulnerabilityCount: number;
  /** Number of outdated packages */
  outdatedCount: number;
}

/**
 * One `pnpm` invocation made by the dependency audit.
 *
 * `ran` is what separates "this step found nothing" from "this step could not
 * look". The two are otherwise identical: a step that never launched leaves
 * every count it feeds at zero, exactly like a step that ran and found nothing.
 */
export interface DependencyAuditCommandRecord {
  /** The command string executed. */
  command: string;
  /** Exit code, or null when the command was killed (timeout) or never spawned. */
  exitCode: number | null;
  /**
   * Whether this step produced counts that can be trusted.
   *
   * false means its contribution to the aggregate counts is zeros that carry no
   * information — not an absence of findings. `error` says why.
   *
   * Required rather than optional so every construction site has to state it.
   */
  ran: boolean;
  /** Why the step produced no counts. Present iff `ran` is false. */
  error?: string;
}

/**
 * Outcome of the pre-loop dependency audit (self-heal mode).
 *
 * Check `ran` before reading any count. Three outcomes:
 *
 * - `ran: true`, no `error` — both steps executed; the counts are real.
 * - `ran: true` + `error` — PARTIAL. One step executed, the other could not.
 *   The failed half contributed zeros that mean nothing; `commands` says which
 *   half and why.
 * - `ran: false` + `error` — INCONCLUSIVE. Neither step produced counts. Every
 *   count is zero and none of them means "clean".
 *
 * WHAT AN INCONCLUSIVE AUDIT MEANS FOR THE CALLER: warn and proceed. It does
 * not block the run. Three reasons, recorded because this is a security-adjacent
 * gate and the default instinct is to fail closed:
 *
 * 1. The audit is advisory. No code path gates on its findings — a run with ten
 *    critical vulnerabilities proceeds today. A step that could not launch must
 *    not be treated more harshly than one that launched and found those ten.
 * 2. The defect this shape exists to prevent is the opposite one: reporting "no
 *    vulnerabilities found" for an audit that never ran. That is fixed by never
 *    claiming a clean result, not by stopping the run.
 * 3. Blocking would turn a local tooling gap (`pnpm` absent from PATH, no
 *    lockfile) into a total work stoppage, on exactly the platforms where spawn
 *    failures are common.
 *
 * If the audit is ever promoted to a gate that can fail a run, revisit the
 * decision THERE, not here: the inconclusive state is already distinguishable,
 * so such a gate can fail closed without a schema change.
 */
export interface DependencyAuditResult {
  /**
   * Whether the audit produced any trustworthy counts at all.
   *
   * See the interface docblock — check this, and `error`, before reading a
   * count. false with all-zero counts is "could not look", not "nothing found".
   */
  ran: boolean;
  /** Whether the audit was skipped */
  skipped: boolean;
  /** Reason audit was skipped if applicable */
  skipReason?: string;
  /** ISO timestamp when audit started */
  startedAt: string;
  /** ISO timestamp when audit finished */
  finishedAt: string;
  /** Total elapsed time (ms) */
  totalDurationMs: number;
  /** Aggregated vulnerability counts by severity */
  vulnerabilities: {
    critical: number;
    high: number;
    moderate: number;
    low: number;
    packages: DependencyVulnerability[];
  };
  /** Aggregated outdated package counts by update type */
  outdated: {
    major: string[];
    minor: string[];
    patch: string[];
  };
  /** Per-workspace-package results */
  perPackage: DependencyAuditPackageResult[];
  /** Per-step records — which command ran, and why one did not. */
  commands?: {
    audit?: DependencyAuditCommandRecord;
    outdated?: DependencyAuditCommandRecord;
  };
  /**
   * Why the audit is inconclusive or partial. Present iff at least one step
   * failed to produce counts; see the interface docblock for how to read it
   * together with `ran`.
   */
  error?: string;
}

export interface CleanupTransformationRecord {
  /** Type of transformation applied. */
  type: "dead_export_removal" | "unused_import_prune" | "utility_consolidation";
  /** File path (relative to project root). */
  file: string;
  /** Start line (1-indexed). */
  startLine: number;
  /** End line (1-indexed). */
  endLine: number;
  /** Human-readable description. */
  description: string;
  /** The removed/modified code snippet. */
  removedCode?: string;
}

export interface CleanupBatchRecord {
  /** Transformations in this batch. */
  transformations: CleanupTransformationRecord[];
  /** Whether tsc validated the batch. */
  validated: boolean;
  /** Whether the batch was rolled back. */
  rolledBack: boolean;
  /** Error message if validation failed. */
  error?: string;
}

export interface CleanupTransformationResult {
  /** Whether cleanup ran at all */
  ran: boolean;
  /** Number of transformations successfully applied */
  appliedCount: number;
  /** Number of transformations rolled back due to validation failure */
  rolledBackCount: number;
  /** All transformation batches (for logging) */
  batches: CleanupBatchRecord[];
  /** Total elapsed time (ms) */
  totalDurationMs: number;
  /** Error if cleanup itself failed */
  error?: string;
}

/**
 * What the adversarial review pass did, recorded on the run it reviewed.
 *
 * A discriminated pair of shapes rather than one shape with optional fields:
 * a failed review has no finding counts, and a successful one has no failure
 * reason. Collapsing them would make `findingCount: 0` ambiguous between "the
 * attack found nothing" and "the reviewer never ran".
 */
export type RunReviewRecord =
  | {
      /** `"pair"` when a different vendor reviewed. Absent on older records: self. */
      mode?: RunReviewMode;
      /** Vendor the reviewer ran on. Absent on older records: the executor's. */
      vendor?: string;
      /** Model the reviewer ran on. Empty for the local vendor. */
      model: string;
      /** True when the reviewer resumed the work session rather than starting fresh. */
      resumedSession: boolean;
      /** Findings surviving both passes, including the ones deliberately dropped. */
      findingCount: number;
      /**
       * Findings left unresolved for either reason — the sum of the two counts
       * below. Not a must-fix count: it also carries findings below must-fix
       * whose action failed. Kept as the single "needs a look" headline.
       */
      unresolvedCount: number;
      /**
       * Must-fix findings the pass could not repair. Non-zero means a defect
       * is still in the tree and needs a human.
       */
      unrepairedMustFixCount: number;
      /**
       * Findings below must-fix whose action failed (e.g. the PRD capture
       * threw). The code is fine; the record of it is not. A failed must-fix
       * counts under `unrepairedMustFixCount`, never here.
       */
      failedActionCount: number;
      /**
       * Findings the run parked for the operator instead of dropping, because
       * no human was at the reviewer's capture prompt to rule on them — on an
       * attended run as much as an autonomous one, since the reviewer is
       * always headless.
       * See `deriveDisposition` in `agent/analysis/adversarial-review.ts` for
       * what earns a deferral; `hench review pending <run-id>` lists them.
       *
       * v1 additive field, and orthogonal to `unresolvedCount` rather than a
       * slice of it: an unrepaired must-fix is counted by both, while a
       * should-fix nobody answered for is deferred but not unresolved. Absent
       * on records written before the field existed, and when nothing was
       * parked. Attended runs written before PR BG park nothing either.
       */
      deferredCount?: number;
      /** True when the reviewer edited a file. */
      fixesApplied: boolean;
      /** Absolute path of the JSON report the reviewer wrote. */
      reportPath: string;
      /**
       * Repo-relative paths the review pass changed, computed from
       * working-tree snapshots taken around the reviewer spawn. Excludes
       * `.rex/` (committed as completion metadata) and `.hench/` (the report
       * itself). Absent when the snapshot could not be taken.
       */
      repairedFiles?: string[];
      /**
       * Commit that captured the repairs when nothing else would have.
       *
       * Set on the autoCommit path, and — since #483 — on the commit-prompt
       * path when the executor committed its own work without writing
       * `.hench-commit-msg.txt`, so no commit prompt followed to sweep the
       * repairs in. Absent in the ordinary commit-prompt case, where the
       * repairs are staged into the executor's own commit rather than getting
       * one of their own.
       */
      repairCommit?: string;
      /**
       * True when the reviewer ended waiting on a background command without
       * writing its report and was resumed once to write it.
       */
      backgroundResumed?: boolean;
      /**
       * Run id this review was copied from. Set by a gate-only retry whose
       * source run's review passed on the same HEAD: the work under review is
       * unchanged, so the earlier verdict still holds. See
       * `agent/lifecycle/gate-only-retry.ts`.
       */
      inheritedFrom?: string;
      failed?: undefined;
    }
  | {
      /** Why the pass produced no usable report. */
      failed: string;
      /** Human-readable detail for the failure. */
      detail: string;
      /**
       * True when this failure *blocked* the run's completion — the operator
       * asked for a review gate, no reviewer ever ran, and the run was refused
       * rather than reported `completed`.
       *
       * Load-bearing beyond bookkeeping: a run failed for this reason says
       * nothing about whether the *task* is stuck, so stuck-task detection
       * skips it (see `agent/analysis/stuck.ts`) and the rollback gate leaves
       * the validated work in the tree. Absent on a best-effort
       * (`--review-optional`) failure, which does not block anything.
       */
      gated?: boolean;
      /** As on the success shape: the reviewer was resumed once, and still wrote nothing usable. */
      backgroundResumed?: boolean;
      /**
       * The last report the reviewer wrote, when there was one. Set by a pair
       * review that ended with must-fix findings still open
       * (`failed: "must-fix-unresolved"`): the findings are in it.
       */
      reportPath?: string;
    };

/** Who reviewed a run: the executor's own vendor (`self`) or the other one (`pair`). */
export type RunReviewMode = Exclude<ReviewMode, "off">;

/** Which setting chose the reviewer's model. */
export type ReviewModelSource = "flag" | "vendor-config" | "shared-config" | "vendor-default";

/** The review pass a run was launched with. See {@link RunRecord.reviewPlan}. */
export interface RunReviewPlan {
  /** `"pair"` when a different vendor reviews. Absent on older records: self. */
  mode?: RunReviewMode;
  /** Vendor that runs the review. Absent on older records: the executor's. */
  vendor?: string;
  /** Resolved reviewer model. Empty for the local vendor. */
  model: string;
  /** `--review-model`, `llm.<vendor>.reviewModel`, `llm.reviewModel` or the vendor default. */
  modelSource: ReviewModelSource;
  /** `--review-optional`: a reviewer that cannot start warns instead of refusing completion. */
  optional: boolean;
}

/**
 * One pair-review fix round: the executor was handed the reviewer's must-fix
 * findings, its tests re-ran, and the reviewer checked again. See
 * {@link RunRecord.reviewRounds}.
 */
export interface RunReviewRound {
  /** 1-based; the first round follows the reviewer's first report. */
  round: number;
  /** Must-fix findings the executor was asked to fix. */
  findingsIn: number;
  /** Of those, how many the re-review no longer reports. Zero when it never ran. */
  findingsFixed: number;
  /** Must-fix findings open after the round, new ones included. */
  remaining: number;
  /**
   * The round's outcome. `pass`: no must-fix finding left. `must-fix`: some
   * remain. `executor-failed`: the fix session could not run. `validation-failed`:
   * the task's tests failed after the fix, so no re-review was spent on it.
   * `reviewer-failed`: the re-review wrote no usable report.
   */
  verdict: "pass" | "must-fix" | "executor-failed" | "validation-failed" | "reviewer-failed";
  /** The report the re-review wrote, when it did. */
  reportPath?: string;
}

/**
 * What happened to a quick review finding. `fixed`: the fix session fixed it.
 * `dropped`: the reviewer judged it not worth fixing, or the fix session
 * skipped it and gave a reason. `deferred`: nobody settled it.
 */
export type QuickReviewOutcome = "fixed" | "deferred" | "dropped";

/** One quick reviewer's finding, as hench settled it. See {@link RunQuickReviewRecord}. */
export interface RunQuickReviewFinding {
  /**
   * `q1`, `q2`, … in record order: the id `hench review pending` lists it
   * under, apart from the review pass's `f` ids.
   */
  id: string;
  /** 1-based reviewer that reported it. Absent on a finding of the check. */
  reviewer?: number;
  /** 1-based check of the fix that reported it. See {@link RunQuickFixRecord.checks}. */
  check?: number;
  title: string;
  location?: string;
  severity: string;
  verdict: string;
  scenario: string;
  expected?: string;
  /** Set by hench: the reviewer's reply carries no action. */
  outcome: QuickReviewOutcome;
  reason: string;
}

/** What the quick review step is doing. See {@link RunQuickReviewRecord.stage}. */
export type QuickReviewStage = "reviewing" | "fixing" | "testing" | "checking";

/** One check of the fix. See {@link RunQuickFixRecord.checks}. */
export interface RunQuickCheckRecord {
  /** True when the check reported no must-fix finding. Absent when it did not run. */
  passed?: boolean;
  /** Why the fix was not checked. It is kept all the same: validation passed with it. */
  notRun?: string;
  /** What it reported, by `q` id; the findings are in {@link RunQuickReviewRecord.findings}. */
  findings: string[];
  /** Files left out of the check's diff because it was too long. */
  omittedFiles?: string[];
}

/**
 * The quick review's fix session: one fresh session of the executor's vendor
 * and model, given every must-fix and should-fix finding. See
 * {@link RunQuickReviewRecord.fix}.
 */
export interface RunQuickFixRecord {
  vendor: string;
  /** Model the session ran on; its tokens are priced at it. */
  model: string;
  /** Findings it was given, by `q` id, in the order it numbered them 1, 2, …. */
  findings: string[];
  /**
   * Set when no session started, including on a tree that held changes
   * outside the PRD before the run; every finding stays deferred.
   */
  notStarted?: string;
  /** Set when the session started but ended in an error, or its answer could not be read. */
  error?: string;
  /**
   * Repo-relative files the session changed, from working-tree snapshots taken
   * around it; hench's and rex's own records are left out. The fix is
   * committed with the task's work, or on its own with run-scoped trailers
   * when the executor had already committed.
   */
  changedFiles: string[];
  /**
   * The one repair: the session resumed after the fix failed validation, with
   * the failing output, or after its check, with the must-fix findings. Its
   * files are in {@link changedFiles}.
   */
  repair?: { after: "validation" | "check"; changedFiles: string[]; error?: string };
  /**
   * One fresh reviewer per entry, shown only what the fix changed: after
   * validation passed, and again after a repair the check asked for. Two at
   * most. Absent when no validated fix changed a file.
   */
  checks?: RunQuickCheckRecord[];
  /**
   * Why the fix was undone: validation or the check still failed with no
   * repair left, or the full test gate failed with the fix in the tree. Every
   * file it touched was put back as it was before the fix, with whatever it
   * had staged, and the findings it had fixed are deferred. {@link changedFiles}
   * then holds only files still to commit, because HEAD moved since.
   */
  undone?: string;
  /** Patch of what the undo took out, later edits to the same files included. */
  undonePatch?: string;
  /** Why validation failed when it ran again after the undo. Absent when it passed. */
  undoneValidation?: string;
  /** Commit that captured the fix on its own. Absent when it rode the task's commit. */
  commit?: string;
  /** The session's tokens. Already charged to the run; kept apart so the step's cost includes it. */
  spend?: RunReviewSpend;
  /** {@link spend} priced at {@link model}, in USD. */
  costUsd?: number;
}

/**
 * The quick review step (`hench.quickReview`). See {@link RunRecord.quickReview}.
 * Must-fix and should-fix findings go to one fix session ({@link fix}), which
 * settles each as fixed or dropped; the rest are dropped. A finding nobody
 * settled is deferred.
 */
export interface RunQuickReviewRecord {
  /** Model the reviewers ran on. */
  model: string;
  /** Reviewers asked for. */
  reviews: number;
  /** Reviewers whose reply was a usable report. */
  usable: number;
  /** Why each failed reviewer gave no usable report, `reviewer N: detail`. */
  failures?: string[];
  /** Changed files left out of the reviewers' diff because it was too long. */
  omittedFiles?: string[];
  /** Set when no quick review ran at all: no reviewer started, or none reported. */
  notRun?: string;
  findings: RunQuickReviewFinding[];
  /**
   * Distinct reviewers that reported a finding in each file (the location
   * before any `:`), and with each title (trimmed, lower case). A count above
   * one is reviewers agreeing.
   */
  reviewersByFile?: Record<string, number>;
  reviewersByTitle?: Record<string, number>;
  /** What the step is doing, saved at each change. Absent once the step has ended. */
  stage?: QuickReviewStage;
  /** Wall-clock time of the step, from its start to its record. */
  durationMs?: number;
  /**
   * The reviewers' and the check's tokens, one turn per call that returned.
   * Already charged to the run's `tokenUsage` and `turnTokenUsage`; kept apart so the step's
   * share can be shown and the spend gate can price it at the review model.
   */
  spend?: RunReviewSpend;
  /**
   * The step's cost in USD: {@link spend} priced at {@link model}, plus the fix session's {@link RunQuickFixRecord.costUsd}.
   */
  costUsd?: number;
  /** `.hench/reviews/<run-id>-quick.json`: every finding in full. Absent when no finding was written. */
  reportPath?: string;
  /** The fix session. Absent when no finding was must-fix or should-fix, or no reviewer reported. */
  fix?: RunQuickFixRecord;
}

/** Reviewer spend. See {@link RunRecord.reviewSpend}. */
export interface RunReviewSpend {
  turns: number;
  input: number;
  output: number;
  cacheCreationInput: number;
  cacheReadInput: number;
}

/**
 * The API-loop guard's audit, persisted at run end. See {@link RunRecord.guardAudit}.
 *
 * Mirrors `PolicyEngine.auditSummary()` and `PolicyEngine.counters` (guard/
 * policy.ts) structurally; schema stays free of guard imports.
 */
export interface RunGuardAudit {
  /** Guard decisions made during the run. */
  total: number;
  allowed: number;
  denied: number;
  /**
   * The denials, oldest first, capped at the most recent
   * {@link RUN_GUARD_AUDIT_MAX_DENIALS}. `denialsDropped` counts what the cap left out.
   */
  denials: Array<{ timestamp: number; operation: string; target: string; reason?: string }>;
  denialsDropped?: number;
  /** Session counters at run end. */
  counters: {
    commandsRun: number;
    bytesWritten: number;
    filesRead: number;
    filesWritten: number;
    operationsTotal: number;
  };
}

/** How many guard denials a run record keeps. */
export const RUN_GUARD_AUDIT_MAX_DENIALS = 50;

/**
 * A completion whose PRD "record" commit did not land — the work itself is
 * committed and the task stays completed; only the bookkeeping is pending.
 * See {@link RunRecord.recordCommitPending}.
 */
export interface RecordCommitPending {
  /** Project-relative paths the record commit tried to stage. */
  paths: string[];
  /** Why the commit failed, verbatim from git. */
  error: string;
}

/**
 * Which multi-task invocation a run belongs to, and where in it the run sits.
 *
 * Written at run start, so a run that is still going already says it is the
 * third of five rather than only saying so once it ends. A run started on its
 * own (`ndx work`, `ndx work --task=…`, the dashboard) carries no loop block
 * at all — "position 1 of 1" would be a loop that does not exist.
 *
 * `max` is set only by `--iterations=N`, the one mode that knows its length up
 * front. `--loop` and `--epic-by-epic` run until the tree is out of actionable
 * tasks, so their end is not knowable at the start of any iteration and is
 * left absent rather than guessed.
 */
export interface RunLoopPosition {
  /** The flag that drove the invocation. */
  mode: "iterations" | "loop" | "epic-by-epic";
  /** 1-based position of this run within the invocation. */
  iteration: number;
  /** Total runs planned — `--iterations=N` only. */
  max?: number;
}

/** Repository-trust summary captured on a run record. */
export interface RunTrustRecord {
  state: "baseline" | "trusted" | "untrusted" | "changed";
  /** Digest of the execution config the run saw. */
  digest: string;
  /** True when the guard was clamped to the baseline and bypassPermissions lowered. */
  restricted: boolean;
  /** Warning-level findings, one line each. */
  findings: string[];
}

/** One of n-dx's own config files a run changed. See `RunRecord.protectedConfigWrites`. */
export interface RunProtectedConfigWrite {
  /** Project-relative path. */
  path: string;
  /** `replaced`: a protected directory swapped for something else, such as a link out of the project. */
  change: "created" | "modified" | "deleted" | "replaced";
  /** False when the pre-run file could not be put back. */
  restored: boolean;
}

/** How an escalated attempt ran — see {@link RunRecord.escalation}. */
export interface RunEscalation {
  escalated: true;
  /** Vendor the attempt ran on. */
  vendor: string;
  /** Model the attempt ran on, as resolved for that vendor. */
  model?: string;
  /** The vendor the task would have run on without escalation. */
  fromVendor?: string;
  /** Consecutive failed attempts that triggered it. */
  failures: number;
  /** One line saying why, as logged. */
  reason: string;
}

/** How much of the agent's closing message a run record keeps as {@link RunRecord.summary}. */
export const MAX_SUMMARY_LENGTH = 500;

/** How much of one of the AI's plan windows was used, as its own CLI said during the run. */
export interface RunPlanUsage {
  window: "week" | "five-hour";
  /** 0 to 1. */
  used: number;
  /** When the window starts again, ISO 8601. */
  resetsAt: string;
  /** When the CLI said it, ISO 8601. */
  recordedAt: string;
}

/** One file a person had not committed when a `--keep-unsaved` run started. */
export interface UnsavedFile {
  /** Repository-relative; a rename is recorded as both of its paths. */
  path: string;
  /** Hash of the bytes plus the execute bit, a link's hashed target, a nested repository's hashed state, or a marker for a missing file. */
  file: string;
  /** Mode and object id git's index held; empty when git did not track it. */
  index: string;
  /**
   * Set when git was told not to look at the file: `git ls-files -v`'s letter,
   * lower case for assume-unchanged, `S` for skip-worktree, `s` for both.
   */
  flag?: string;
  /** Permission bits. Absent or null for anything but an ordinary file, and in older records. */
  mode?: number | null;
  /**
   * The file was taken out of git and git ignored it, with other content than
   * the last commit has. Only its staged removal is recorded, and it counts as
   * missing here whatever it holds: no copy is made of what git ignores.
   */
  ignored?: true;
}

/** A file or folder git ignores that a `--keep-unsaved` run could not read or compare. */
export interface IgnoredUnchecked {
  /** Repository-relative; a folder has a trailing slash. */
  path: string;
  /**
   * `unreadable`: it could not be read or listed. `too-many`: the folder holds
   * more files than are listed. `changed`: too large to be read at once, it was
   * not as it was any more when something of its size was to be compared.
   */
  why: "unreadable" | "too-many" | "changed";
}

/** A version of a file a commit hook staged that only git's object store holds. */
export interface HookVersion {
  /** Repository-relative. */
  path: string;
  /** Git's name for it: `git cat-file -p <object>` shows it. */
  object: string;
}

/** A file of the build that holds what a person's unsaved file held when the run started. */
export interface DraftCopy {
  /** Repository-relative, as {@link copyOf} is. */
  path: string;
  /** The person's unsaved file. */
  copyOf: string;
  /** The commit that holds it, when the agent made one. */
  commit?: string;
}

export interface RunRecord {
  id: string;
  taskId: string;
  taskTitle: string;
  startedAt: string;
  finishedAt?: string;
  /** ISO timestamp of the most recent agent activity. Updated on every periodic save. */
  lastActivityAt?: string;
  status: RunStatus;
  turns: number;
  summary?: string;
  error?: string;
  tokenUsage: TokenUsage;
  /**
   * Normalized per-run token totals used for PRD rollup.
   *
   * Populated automatically by `saveRun()` from {@link tokenUsage} on every
   * write, including aborted/failed runs — so downstream rollups can
   * `{ itemId: taskId, tokens }`-join to the PRD without undercounting.
   *
   * Optional on read for backward compatibility with legacy run files; new
   * writes always include it.
   */
  tokens?: RunTokens;
  /** Per-turn token breakdown. One entry per API call. */
  turnTokenUsage?: TurnTokenUsage[];
  /**
   * The last thing the vendor CLI said of each plan window in the work
   * sessions. Absent when it said nothing, which is usual.
   * v1 additive field.
   */
  planUsage?: RunPlanUsage[];
  toolCalls: ToolCallRecord[];
  model: string;
  /**
   * LLM vendor used for this run ("claude" | "codex").
   * Also available via `diagnostics.vendor` but captured here for easy commit-time access.
   * v1 additive field — old records without this field load normally.
   */
  vendor?: string;
  /**
   * Repository trust at run start: whether the checkout's execution config
   * (guard, permission mode, test command, MCP servers) was the baseline,
   * trusted by this user, or restricted because it was not. When `restricted`
   * is true the run executed under the clamped default guard, whatever
   * `.hench/config.json` said. v1 additive field.
   */
  trust?: RunTrustRecord;
  /**
   * Whether hench's OS sandbox confined the vendor CLI it spawned (the Claude
   * CLI). Absent when hench does not confine the vendor process: the API loop,
   * and a Codex run, which brings its own sandbox. The run classifier reads it
   * to tell a login the sandbox hid from a login that is really gone.
   * v1 additive field.
   */
  vendorCliSandbox?: "confined" | "off" | "unavailable";
  /**
   * n-dx's own config files the run changed — by whichever vendor, provider or
   * tool — and whether each was put back. Present only when there were any;
   * the run is failed when it is. Paths only, never content.
   * v1 additive field.
   */
  protectedConfigWrites?: RunProtectedConfigWrite[];
  /**
   * Where this run sits in a `--iterations`/`--loop`/`--epic-by-epic`
   * invocation. Absent for a run started on its own. Written at run start so
   * the Live view can say "3 of 5" while the run is still going.
   * v1 additive field — old records without this field load normally.
   */
  loop?: RunLoopPosition;
  /**
   * Realpath-resolved root of the git worktree this run started in.
   *
   * Captured at run start and re-checked before every automatic commit: a run
   * whose worktree or branch has moved refuses to commit rather than writing
   * to whatever HEAD now points at. Absent outside a git repository.
   * v1 additive field — old records without this field load normally.
   */
  worktreeRoot?: string;
  /**
   * Branch checked out when this run started. Absent when HEAD was detached
   * (then {@link startHead} is what identifies the checkout) or outside a git
   * repository. v1 additive field.
   */
  branch?: string;
  /**
   * Commit HEAD pointed at when this run started. v1 additive field.
   */
  startHead?: string;
  /**
   * {@link startHead}'s own subject and author date, so the baseline can be
   * re-pointed after a rewrite like any commit the run produced.
   *
   * A separate field rather than a change to `startHead` because `startHead`
   * is read as a bare SHA in a dozen places (the diff baseline, the gate, the
   * reviewer's scope); widening it would touch all of them to record a fact
   * only the re-point uses. `sha` here always equals `startHead`.
   *
   * Absent outside a git repository, for a record written before this field
   * existed, or when the commit could not be read. v1 additive field.
   */
  startHeadCommit?: RunCommitRecord;
  /**
   * Version of the `@n-dx/hench` build that executed this run, or the
   * `NDX_VERSION` the orchestrator exported. Together with {@link cliPath} this
   * is what tells several active checkouts apart in token and outcome reports.
   * Absent when the package manifest could not be read.
   * v1 additive field — old records without this field load normally.
   */
  ndxVersion?: string;
  /**
   * Path of the CLI that launched this run — `NDX_CLI_PATH` / `N_DX_CLI_PATH`
   * (exported by `packages/core/cli.js`) when the run came through `ndx work`,
   * otherwise hench's own entry point. v1 additive field.
   */
  cliPath?: string;
  /**
   * The tier of the model this run actually used — "light", "standard",
   * "heavy", or "custom" for a model in no tier this project can reach.
   *
   * Not the tier `agent.execute` routes to: that is what it used to record,
   * so every record said "standard" even for a run an explicit `--model` or a
   * `hench.models` pin put on opus, and `ndx usage` priced them accordingly.
   * Resolved by `weightOfModel` (cli/commands/run-settings.ts) from the model
   * that was actually sent. Defaults to "standard" when not specified.
   * v1 additive field — old records without this field load normally.
   */
  weight?: string;
  /**
   * Which setting supplied {@link model}: `cli-flag`, `task.run.tier`,
   * `task.run.models`, `hench.models.<vendor>`, an `llm.*` key, or
   * `vendor-default`. The same vocabulary `ndx work --resolve` reports, so a
   * record answers "why did this run use that model" without re-deriving the
   * chain against config that may since have changed.
   * v1 additive field — old records without this field load normally.
   */
  modelSource?: string;
  /**
   * Set when this attempt ran on `hench.escalation.*` because the task had
   * failed {@link RunEscalation.failures} times in a row. Its presence is what
   * counts the attempt against `hench.escalation.maxAttempts`.
   * v1 additive field — old records without this field load normally.
   */
  escalation?: RunEscalation;
  /**
   * Orientation session this run's task spawn was forked from, when the
   * warm-parent strategy was active. Its presence is what makes the saving
   * auditable: a run with a parent paid no cold start, one without spawned
   * cold. v1 additive field.
   */
  parentSessionId?: string;
  /**
   * What the session cache was asked for at the start of this run, and what
   * it answered. See {@link RunSessionRecord}.
   *
   * v1 additive field — old records without this field load normally.
   */
  session?: RunSessionRecord;
  /**
   * Total vendor spawns this task made, including retries, plan-mode
   * re-spawns, and fallbacks. Recorded so `ndx usage` can report retry
   * overhead: a task that cost four spawns to complete is a different story
   * from one that cost one. v1 additive field.
   */
  spawnCount?: number;
  /**
   * Spawns by reason, so the same total can be told apart — six plan-mode
   * re-spawns and six failure retries call for entirely different fixes.
   * v1 additive field.
   */
  spawnBreakdown?: Record<string, number>;
  /**
   * Set when the work session ended waiting on a background command (a
   * backgrounded Bash call, `ScheduleWakeup`, or `Monitor`) with its work
   * uncommitted, and the run resumed it once to finish in the foreground.
   * Names the call that triggered the resume, so a run that needed one is
   * distinguishable from one that did not. See
   * `agent/lifecycle/background-wait.ts`. v1 additive field.
   */
  backgroundResume?: { tool: string; detail: string };
  /**
   * Set when an attempt that forked the warm orientation parent ended with no
   * changes and no file-edit tool calls, and the run re-spawned the task once
   * cold (spawn reason `read-only-retry`). `reason` is what was reported for
   * the refused attempt. Distinguishes this from a fork fallback (the fork
   * itself failed) and from an ordinary retry. See
   * `agent/lifecycle/read-only-refusal.ts`. v1 additive field.
   */
  readOnlyRefusal?: { reason: string };
  /**
   * How many times the in-memory conversation window was condensed during
   * the run (tool-output digests and LLM summarization passes both count).
   * Set by the local (LM Studio) tool loop; absent for vendors that manage
   * their own context. v1 additive field.
   */
  contextCondensations?: number;
  retryAttempts?: number;
  /** Structured metadata derived from tool calls at run finalization. */
  structuredSummary?: RunSummaryData;
  /** Memory usage statistics captured during the run. */
  memoryStats?: RunMemoryStats;
  /** Full test suite gate results (self-heal mode only). */
  testGate?: TestGateResult;
  /** Dependency audit results (self-heal mode only). */
  dependencyAudit?: DependencyAuditResult;
  /** Cleanup transformation results (self-heal mode only). */
  cleanupTransformations?: CleanupTransformationResult;
  /** Run-level diagnostics for token parsing and vendor observability. */
  diagnostics?: RunDiagnostics;
  /**
   * Outcome of the adversarial review pass (`ndx work --review`).
   *
   * Absent when `--review` was not passed. Present-and-failed is a distinct,
   * meaningful state: a review that could not run must not be readable as a
   * review that found nothing, and the terminal output where the warning was
   * printed does not survive the session.
   *
   * v1 additive field — records without it load normally.
   */
  review?: RunReviewRecord;
  /**
   * The review pass this run was started with (`--review`), written with the
   * record at launch. Unlike {@link review}, it exists before the reviewer
   * does, so a reader can tell "review pending" from "no review requested".
   * Absent when `--review` was not passed.
   *
   * v1 additive field — records without it load normally.
   */
  reviewPlan?: RunReviewPlan;
  /**
   * Pair-review fix rounds, in order. Absent unless the reviewer's first report
   * held a must-fix finding. The executor's fix sessions are charged to the
   * run's own token usage; the re-reviews to {@link reviewSpend}.
   */
  reviewRounds?: RunReviewRound[];
  /**
   * The quick review step, when it was on. Absent when it was off. A step
   * that started no reviewer, or got no usable report, carries `notRun`.
   *
   * v1 additive field — records without it load normally.
   */
  quickReview?: RunQuickReviewRecord;
  /**
   * What the reviewer spent, accumulated as its spawns finish. Already
   * included in {@link tokenUsage}; kept apart so the review's share can be
   * shown. Absent until a reviewer has run.
   *
   * v1 additive field — records without it load normally.
   */
  reviewSpend?: RunReviewSpend;
  /**
   * The hench guard's audit summary and session counters, for runs whose tool
   * calls go through the guard (the API provider loops). Absent on CLI-provider
   * runs, where the vendor CLI executes tools itself.
   *
   * v1 additive field — records without it load normally.
   */
  guardAudit?: RunGuardAudit;
  /**
   * Full RuntimeEvent stream captured during the run.
   *
   * Only populated when verbose/debug mode is enabled (to avoid bloating
   * run records during normal operation). Useful for post-hoc debugging
   * and event pipeline analysis.
   *
   * v1 additive field — no migration needed. Existing records without
   * this field load normally.
   */
  events?: PersistedRuntimeEvent[];
  /**
   * Context in which hench was invoked ("cli" for CLI invocation, "api" for HTTP/MCP).
   *
   * v1 additive field — no migration needed. Existing records without
   * this field load normally.
   */
  invocationContext?: "cli" | "api";
  /**
   * True when the record was written by an assisted execution path (a skill
   * driving the work through Claude Code) rather than by a spawned hench agent.
   *
   * Assisted runs DO carry token usage: Claude Code does not hand a skill its
   * counts, but it writes them to the session transcript, which `hench record`
   * reads (see `store/session-usage.ts`). The flag therefore marks provenance —
   * assisted vs agent — not the absence of usage. It stays useful for exactly
   * that: `turns` and `toolCalls` are thin on these records, so analytics that
   * expect per-turn detail should branch on it.
   *
   * A 0-token assisted record is still possible and still valid — no transcript
   * was found, or `--no-tokens` was passed — and is not an anomaly.
   *
   * v1 additive field — old records without this field load normally.
   */
  assisted?: boolean;
  /**
   * Actor identity that started this run, e.g. `"Jane Doe <jane@example.com>"`.
   * Resolved from git `user.name`/`user.email`, falling back to the OS
   * username, then `"unknown"`. See `process/actor-identity.ts`.
   *
   * v1 additive field — old records without this field load normally.
   */
  actor?: string;
  /**
   * Host name the run executed on (`os.hostname()`).
   *
   * v1 additive field — old records without this field load normally.
   */
  host?: string;
  /**
   * Absolute path of this run's log file under `.run-logs/`.
   *
   * Written before the agent produces anything, because the file is written
   * incrementally and the point of recording it is to be tailed while the run
   * is still going — a reader that has to reconstruct the timestamped
   * filename has already lost the race. Absent when the run was started
   * without a project directory, or when the log file could not be opened
   * (the run proceeds either way; the log is not load-bearing).
   *
   * v1 additive field — old records without this field load normally.
   */
  logPath?: string;
  /**
   * Absolute path of this run's structured progress event stream, a JSON Lines
   * file under `.hench/runs/`.
   *
   * Distinct from {@link logPath}, which is the run's terminal output, and from
   * {@link events}, which is the raw `RuntimeEvent` stream kept only in
   * verbose mode and only at the end of the run. This file carries a small
   * typed vocabulary — brief loaded, files read, file edited, tests run,
   * retry, gate, review, finished — written as each happens, so a viewer can
   * render a run's progress without parsing log text.
   *
   * Written before the agent produces anything, for the same reason
   * {@link logPath} is: the point of recording it is to be tailed while the
   * run is still going. Absent when the events file could not be opened; the
   * run proceeds either way, since this is narration rather than state.
   *
   * v1 additive field — old records without this field load normally.
   */
  eventsPath?: string;
  /**
   * Pid of the hench process driving this run (`process.pid`).
   *
   * Written when the run starts and re-written by every heartbeat, so a viewer
   * can tell a slow run (pid alive, heartbeat old) from a dead one (pid gone)
   * and can stop a run that was started from a terminal. Meaningful only while
   * `status` is `"running"`, and only on the host named by {@link host}.
   *
   * v1 additive field — old records without it load normally and mean
   * "pid unknown".
   */
  pid?: number;
  /**
   * Pid of the vendor CLI subprocess currently spawned for this run.
   *
   * Set from the heartbeat while a spawn is live and absent between spawns
   * (retries, the plan-mode prompt) and on the API provider, which spawns
   * nothing. On Windows the CLI is launched through cmd.exe, so this is the
   * wrapper's pid, which lives exactly as long as the CLI.
   *
   * v1 additive field — old records without it load normally.
   */
  vendorPid?: number;
  /**
   * Commits this run produced — the task's own work commit, the
   * review-repair commit, and the completion-metadata ("record") commit,
   * whichever landed — in the order git created them.
   *
   * Read by the run summary printer to name what actually happened instead of
   * inferring it from `status` alone: a run can land its work commits and
   * still have the follow-up record commit pending (see
   * {@link recordCommitPending}), and without this list the summary had
   * nothing to point at.
   *
   * v1 additive field — old records without this field load normally.
   */
  commits?: RunCommitRecord[];
  /**
   * Commits in {@link commits} whose `N-DX-Item` trailer, as git parses it,
   * does not name this run's task — most often an agent-written commit that
   * dropped the trailer lines its brief gave it. Recorded rather than fixed:
   * hench never amends or rewrites an agent's commit. Absent when every
   * commit carries the task id.
   *
   * v1 additive field — old records without this field load normally.
   */
  commitsMissingItem?: RunCommitItemMismatch[];
  /**
   * Set when the task's own work already succeeded but the follow-up PRD
   * "record" commit (completion metadata) could not be committed.
   *
   * The run stays `"completed"` — the work landed and validated; a failed
   * bookkeeping commit is a pending record, not a failed task. The object
   * form carries the project-relative paths the record commit tried to
   * stage and why it failed, so the operator (or a later resume) can land
   * the record with commands scoped to exactly those paths.
   *
   * The bare `true` form is the legacy shape: records written before the
   * paths existed set a boolean, and on that era's runs `status` also read
   * `"failed"`. Readers should treat any truthy value as "work completed,
   * record pending" (see `classifyRunOutcome` in cli/commands/run.ts).
   *
   * v1 additive field — old records without this field load normally.
   */
  recordCommitPending?: boolean | RecordCommitPending;
  /**
   * Operator-visible paths still dirty in the working tree when the run
   * finished, after any rollback — what the run actually left behind rather
   * than what it touched along the way. Hench's own runtime artifacts are
   * discounted, the same list the pre-run gate discounts.
   *
   * Read by the run summary beside {@link commits} so "Changes: none" means
   * it: a run that lands no commit and whose edits the tool-call heuristic
   * does not recognize used to report "none" while its finished work sat
   * uncommitted in the tree — the very state the completion gate had just
   * refused on, printed two lines below the refusal.
   *
   * v1 additive field — old records without this field load normally.
   */
  uncommittedPaths?: string[];
  /**
   * The files that were unsaved before a `--keep-unsaved` run, as they were:
   * paths and hashes, never content. The run commits none of them and fails
   * when one is no longer the same. Absent without the option, and when
   * nothing was unsaved.
   *
   * v1 additive field — old records without this field load normally.
   */
  unsavedBefore?: UnsavedFile[];
  /**
   * Those of {@link unsavedBefore} that are no longer as they were when the run
   * ended, paths only. The run is failed, also when a commit hook changed one
   * during a commit that went through.
   *
   * v1 additive field — old records without this field load normally.
   */
  unsavedTouched?: string[];
  /**
   * Why a `--keep-unsaved` run that did its work made no commit, or left one the
   * agent made, in a form a program can read: files of the build hold what one
   * of {@link unsavedBefore} did. The run is failed, and `error` says the same.
   *
   * v1 additive field — old records without this field load normally.
   */
  unsavedRefusal?: { code: "unsaved-draft-copied"; files: DraftCopy[] };
  /**
   * The copy of the unsaved files made before a `--keep-unsaved` run, on the
   * computer it ran on: the paths in it. It is there until every file is as it
   * was when the build ends, or the person is done with it; `hench unsaved list`
   * says. `run` names the run it was made for when that is not this one: the
   * tasks of one loop share a copy.
   *
   * v1 additive field — old records without this field load normally.
   */
  unsavedCopy?: { files: string[]; run?: string };
  /**
   * What git ignores and a `--keep-unsaved` run could not read or compare, so it
   * cannot say that no commit holds the same. The run goes on. The tasks of one
   * loop share the list. Absent when there is none.
   *
   * v1 additive field — old records without this field load normally.
   */
  ignoredUnchecked?: IgnoredUnchecked[];
  /**
   * Versions of files a commit hook staged during a `--keep-unsaved` run that no
   * file holds and that are not staged, each once: only git still has them, for
   * a while. Also there when a later commit went through and the run is
   * completed. Absent when there is none.
   *
   * v1 additive field — old records without this field load normally.
   */
  hookVersions?: HookVersion[];
  /**
   * Set when another worktree took this run's task over while it was still
   * running — the renewal timer's refresh was refused. The run continues by
   * design (abandoning work in progress would be worse than the overlap), so
   * this is the only trace that the task is no longer this run's to finish.
   *
   * v1 additive field — old records without this field load normally.
   */
  claimLost?: RunClaimLost;
  /**
   * The completion the agent asked for while the run held its task — through
   * rex MCP, `rex update`, or the API loop's `rex_update_status` — and what
   * the run did with it. rex records such a completion on the run's claim
   * instead of writing it (see `TaskClaims.pendingCompletion`), so it cannot
   * ride the agent's work commit ahead of the test gate.
   *
   * - `applied`: the gate passed (or did not apply) and the run marked the
   *   task completed with this resolution, in its own record commit.
   * - `not-applied`: the run failed after the agent asked; the task was not
   *   completed, and the resolution is kept here — and in the rex execution
   *   log — for the retry.
   * - `bypassed`: the task was already `completed` on disk with nothing
   *   held, so the write did not go through the hold (a rex server that
   *   predates it, or a direct edit). The run withdraws it if it then fails.
   *
   * v1 additive field — old records without this field load normally.
   */
  completionHold?: RunCompletionHold;
  /**
   * Set when this run skipped the agent: the task's previous run failed only
   * at the test gate, with its work committed and its completion held, so
   * this run re-ran the gate and applied that held completion on green.
   * See `agent/lifecycle/gate-only-retry.ts`.
   *
   * v1 additive field — old records without this field load normally.
   */
  gateOnlyRetry?: RunGateOnlyRetry;
  /**
   * Why a non-completed run failed and what to do next, as classified by the
   * rule-based run classifier (`agent/analysis/run-verdict.ts`) at run end.
   * Separate from {@link diagnostics}, which is vendor and token observability.
   * Absent on completed runs and on records written before the field existed.
   *
   * v1 additive field — old records without this field load normally.
   */
  diagnosis?: RunDiagnosis;
  /**
   * The reason hench wrote as the task's failureReason when this run failed
   * the test gate (`agent/analysis/gate-failure-reason.ts`). Kept so a later
   * completing run can tell its own earlier write, which it clears, from a
   * reason a person or the agent wrote, which it keeps.
   *
   * v1 additive field — old records without this field load normally.
   */
  gateFailureReason?: string;
}

/** Failure classes the run classifier can assign. See {@link RunDiagnosis}. */
export const RUN_VERDICT_CLASSES = [
  "test-gate-new",
  "test-gate-preexisting",
  "completion-held",
  "review-blocked",
  "claim-lost",
  "budget-timeout",
  "vendor-transient",
  "no-changes",
  "unclassified",
] as const;
export type RunVerdictClass = (typeof RUN_VERDICT_CLASSES)[number];

/** Kinds of next action the classifier ranks. */
export type RunVerdictActionKind =
  | "follow-up-run"
  | "re-run"
  | "verify-on-main"
  | "fresh"
  | "hand-fix"
  | "release-claim"
  | "clean-tree"
  | "split-task"
  | "raise-tier"
  | "retry-later"
  | "re-authenticate"
  | "sandbox-login"
  | "tighten-done-when";

/** One ranked next action. */
export interface RunVerdictAction {
  kind: RunVerdictActionKind;
  /** One plain-language line. */
  label: string;
}

/** See {@link RunRecord.diagnosis}. */
export interface RunDiagnosis {
  class: RunVerdictClass;
  /** One line; also written as the task's failureReason when it has none. */
  summary: string;
  /** Recorded facts the class rests on. */
  evidence: string[];
  /** Ranked, best first. */
  actions: RunVerdictAction[];
  /** Finished, non-completed runs of the task so far, capped at `of`. */
  attempt: { n: number; of: 2 };
}

/** See {@link RunRecord.gateOnlyRetry}. */
export interface RunGateOnlyRetry {
  /** The failed run whose work and held completion this run gated. */
  sourceRunId: string;
  /** Commit the gate diffed from: the earliest still-reachable start commit of the task's runs. */
  base: string;
  /** The source run's commits, all contained in HEAD when this run started. */
  commits: RunCommitRecord[];
}

/**
 * The session-cache decision this run was started under.
 *
 * Recorded because the decision is otherwise invisible after the fact. A run
 * that forked a warm parent and a run that spawned cold differ by thousands of
 * cached input tokens and several turns of re-exploration, and until this
 * existed the only trace was a `detail()` line in a terminal nobody was
 * capturing — so "is batching actually hitting?" could not be answered from
 * the run history, and a strategy that silently never hit looked exactly like
 * one that was working.
 *
 * Written once, at the point the decision is made, before the task spawns.
 *
 * @see RunRecord.session
 */
export interface RunSessionRecord {
  /** Strategy resolved for this run — see `resolveSessionStrategy`. */
  strategy: "fork" | "batch" | "cold";
  /** Whether a cached session was reused. */
  outcome: "hit" | "miss";
  /**
   * Why, in one token.
   *
   * Deliberately a bare `string` rather than a union of the rejection codes.
   * Those live in `agent/lifecycle/session-cache.ts` and change as the
   * identity checks do; pinning them here would mean either a schema bump per
   * new check, or — worse — old run files failing to load because they name a
   * reason this build has since renamed. A reason is a label to read, not a
   * value to branch on.
   */
  reason: string;
  /**
   * Age of the cached entry when it was consulted, in milliseconds. Absent
   * when there was nothing cached to measure, which is not the same as zero.
   */
  ageMs?: number;
  /** Session that was reused, on a hit. */
  sessionId?: string;
}

/** See {@link RunRecord.completionHold}. */
export interface RunCompletionHold {
  outcome: "applied" | "not-applied" | "bypassed";
  resolutionType?: string;
  resolutionDetail?: string;
  /** When the agent asked for the completion. Absent for `bypassed`. */
  requestedAt?: string;
}

/** See {@link RunRecord.claimLost}. Mirrors ClaimLostEvent in process/task-claims.ts. */
export interface RunClaimLost {
  /** When the refusal was observed. */
  at: string;
  taskId: string;
  /** Worktree root that now holds the task. */
  holderWorktree: string;
}

/**
 * How a commit was tied to its run. `start-head`: it is in `startHead..HEAD`
 * when the run ended (the live path). The rest are `hench backfill-commits`
 * reading git for a record written without `startHead`: `subject`, the
 * commit's subject names the run id; `trailer`, its `N-DX-Item` trailer names
 * the run's task; `window`, it was authored on the main branch inside the
 * run's window and no other run's window holds it. Absent on records written
 * before the field existed, which were all live.
 */
export type RunCommitAttribution = "start-head" | "subject" | "trailer" | "window";

/** A single commit a run produced. See {@link RunRecord.commits}. */
export interface RunCommitRecord {
  /** Full commit SHA. */
  sha: string;
  /** First line of the commit message. */
  subject: string;
  /** How the commit was tied to the run; see {@link RunCommitAttribution}. */
  attribution?: RunCommitAttribution;
  /**
   * Author date, ISO 8601 with offset, as git prints `%aI`.
   *
   * Recorded because the SHA alone stops identifying the commit the moment a
   * stack rebase or squash merge rewrites it — on 2026-10-07 every commit
   * cited in the PR 27/8 and #548/#549 run records left main at once. A rebase
   * preserves author email, author date and subject, so those three are what
   * find the twin; see `store/repoint-runs.ts`.
   *
   * Optional: records written before this existed are still valid, and a
   * re-point simply has one fewer rule available for them.
   */
  authorDate?: string;
  /**
   * Author email, as git prints `%ae`.
   *
   * Recorded because rex's twin rule keys on email + author date + subject.
   * Without it the stored facts cannot identify a rewritten commit whose
   * original object is gone, which is the case they exist for.
   */
  authorEmail?: string;
}

/** A run commit whose N-DX-Item does not name the run's task. See {@link RunRecord.commitsMissingItem}. */
export interface RunCommitItemMismatch extends RunCommitRecord {
  /** The N-DX-Item values git parsed from the commit; empty when it has none. */
  items: string[];
}

export interface TaskBriefTask {
  id: string;
  title: string;
  level: string;
  status: string;
  description?: string;
  acceptanceCriteria?: string[];
  priority?: string;
  tags?: string[];
  blockedBy?: string[];
  failureReason?: string;
}

export interface TaskBriefParent {
  id: string;
  title: string;
  level: string;
  description?: string;
}

export interface TaskBriefSibling {
  id: string;
  title: string;
  status: string;
}

export interface TaskBriefProject {
  name: string;
  validateCommand?: string;
  testCommand?: string;
  /**
   * The project's resolved CLI command name (`cli.name` from `.n-dx.json`,
   * default "n-dx"). Injected into system prompts and task briefs so agents
   * reference the correct command in generated code, docs, and instructions.
   */
  cliName?: string;
  /**
   * Project skills the operator named in `hench.projectSkills`, resolved to
   * their files. The system prompt lists them so the agent reads the right
   * one before the work it covers — it cannot invoke a skill by name.
   */
  skills?: TaskBriefProjectSkill[];
  /**
   * The project's agent prompt file as a system-prompt section (heading
   * naming the file, then its text), read by `agentPromptSection` from
   * `@n-dx/llm-client`. Absent when the file is absent or empty.
   */
  agentPrompt?: string;
}

/** One entry of {@link TaskBriefProject.skills}. */
export interface TaskBriefProjectSkill {
  name: string;
  /** Project-relative path to the skill's SKILL.md. */
  path: string;
  /** The skill's frontmatter description (may be empty). */
  description: string;
}

export interface TaskBriefLogEntry {
  timestamp: string;
  event: string;
  detail?: string;
}

/**
 * A requirement included in the task brief for agent awareness.
 */
export interface TaskBriefRequirement {
  id: string;
  title: string;
  category: string;
  validationType: string;
  acceptanceCriteria: string[];
  /** Where this requirement was defined (item title). */
  source: string;
}

/** One rendered section of rex's v2 change brief (`task`, `change`, `capabilities`, …). */
export interface TaskBriefChangeSection {
  name: string;
  text: string;
}

/** On a v2 tree, what the run is for: a task, or a task-less change that runs as one task. */
export interface TaskBriefWorkUnit {
  kind: "change" | "task";
  /** The change the unit belongs to (the unit itself for kind "change"). */
  changeTitle: string;
}

export interface TaskBrief {
  /** Present on a v2 tree only; a v1 brief keeps the v1 words. */
  workUnit?: TaskBriefWorkUnit;
  /**
   * On a v2 tree, rex's change brief for this unit, in render order: the work
   * item, its change, the capabilities and constraints it touches or amends,
   * and the rest within rex's budget. When present, `formatTaskBrief`
   * renders it instead of the v1 sections below, which stay populated for the
   * code that reads single fields (title, status, acceptance criteria).
   */
  changeBrief?: TaskBriefChangeSection[];
  /**
   * On a v2 tree, the images attached to the unit's change (and to the unit
   * itself when it has a folder of its own), as paths relative to the project
   * directory when it is known, else absolute. Absent when there are none.
   */
  attachments?: string[];
  task: TaskBriefTask;
  parentChain: TaskBriefParent[];
  siblings: TaskBriefSibling[];
  /** Requirements that apply to this task (own + inherited). */
  requirements: TaskBriefRequirement[];
  project: TaskBriefProject;
  workflow: string;
  recentLog: TaskBriefLogEntry[];
  /**
   * Active session-level filters applied during task selection.
   * Present when the caller restricted selection (e.g. self-heal tag filter).
   */
  sessionFilters?: {
    /** Only tasks with at least one of these tags were eligible for selection. */
    tags?: string[];
    /** Only tasks assigned to this identity were eligible for selection (`ndx work --mine`). */
    assignee?: string;
  };
  /**
   * The trailer lines (`N-DX: …`, `N-DX-Item: <taskId>`) the agent ends its
   * commit messages with. Set once the run record exists, because the `N-DX:`
   * line names the run; absent in a dry run and in the selection-time brief.
   * Kept here, not in the system prompt, which is built per project and must
   * stay task-independent.
   */
  commitTrailers?: string[];
  /** Files that were unsaved before the run ({@link RunRecord.unsavedBefore}) and are not the agent's. */
  notYours?: string[];
}
