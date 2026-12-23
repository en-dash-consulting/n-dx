/**
 * Centralized gateway for @n-dx/llm-client runtime imports.
 *
 * Mirrors rex-gateway.ts — all runtime imports from @n-dx/llm-client are
 * funnelled through this single module.  This makes the cross-package
 * dependency surface explicit and easy to audit, and prevents llm-client
 * imports from drifting across the ~160-file hench zone.
 *
 * ## Dependency DAG context
 *
 * ```
 *   hench → rex → llm-client
 *   hench → llm-client          ← this gateway
 *   sourcevision → llm-client
 * ```
 *
 * ## Maximum-scope policy
 *
 * **In-scope (re-export permitted):**
 * - Project configuration (load/merge config, resolve keys/paths)
 * - Process execution (exec, spawn, process pool)
 * - CLI primitives (output control, help formatting, error classes, typo suggestions)
 * - Token usage parsing (API and stream token parsing)
 * - Model resolution (resolve model names)
 * - Shared constants (PROJECT_DIRS)
 * - Folder layout resolution (resolveLayout, detectLayoutMode, relativeToRoot)
 * - The project's agent prompt file (agentPromptSection)
 * - Canonical JSON serialization
 * - Repository trust (guard baseline, execution-config evaluation, trust store)
 * - Credential redaction (redactDeep, redactSecrets)
 *
 * **Out-of-scope (must NOT be re-exported):**
 * - MCP server/client factories (web-tier concern)
 * - Transport internals (HTTP, stdio — consumed only by web package)
 * - Vendor adapter internals (implementation details)
 *
 * @module hench/prd/llm-gateway
 * @see packages/hench/src/prd/rex-gateway.ts — companion gateway for rex imports
 * @see gateway-rules.json — enforcement rules
 */

// ---- Project configuration --------------------------------------------------
export {
  loadClaudeConfig,
  loadLLMConfig,
  resolveVendorAuth,
  resolveCliPath,
  deepMerge,
  loadProjectOverrides,
  loadProjectOverrideSources,
  mergeWithOverrides,
  PROJECT_CONFIG_FILE,
  LOCAL_CONFIG_FILE,
  isFailForwardEnabled,
} from "@n-dx/llm-client";
export type { ProjectOverrideSource } from "@n-dx/llm-client";

// ---- Shared constants -------------------------------------------------------
export {
  CLI_LOG_FILENAME,
  DEFAULT_LLM_VENDOR,
  LLM_VENDOR,
  LLM_VENDORS,
  PROJECT_DIRS,
  isLLMVendor,
} from "@n-dx/llm-client";

// ---- Folder layout ----------------------------------------------------------
export {
  NDX_CONTAINER_DIRNAME,
  detectLayoutMode,
  projectRootOf,
  relativeToRoot,
  resolveLayout,
  // The per-user home: the host-wide validation slot lives under it.
  resolveNdxHome,
} from "@n-dx/llm-client";
export type { Layout, LayoutMode, ResolveLayoutOptions } from "@n-dx/llm-client";

// ---- Agent prompt file ------------------------------------------------------
// The operator's `.ndx/agent-prompt.md` (or `agent.promptFile`), appended to the
// system prompt of every run; llm-client reads it so the Sidecar appends the same.
export { agentPromptSection } from "@n-dx/llm-client";

// ---- Canonical JSON ---------------------------------------------------------
export { toCanonicalJSON } from "@n-dx/llm-client";

// ---- Repository trust -------------------------------------------------------
// What a checkout ships as execution config (guard, permission mode, test
// command, MCP servers) and whether this user has accepted it. The record
// lives in the per-user ndx home, never in the repository.
export {
  SECRET_PATH_PATTERNS,
  NDX_CONFIG_BLOCKED_PATHS,
  guardBaselineForLanguage,
  clampGuardToBaseline,
  evaluateRepoTrust,
  recordRepoTrust,
  clearRepoTrust,
  formatRepoTrustReport,
  escapeTerminalControls,
} from "@n-dx/llm-client";
// The hench keys `hench config` writes to .n-dx.local.json, since the review
// reads them from .hench/config.json as the repository's credential routing.
export { HENCH_LOCAL_ONLY_SETTINGS, writeHenchLocalSetting } from "@n-dx/llm-client";
// What n-dx's own config looked like when the last run ended, so the next run
// refuses to start on a write that landed after the backstop's last restore,
// and the hold n-dx's own writers wait on while a run holds that config.
// beginOwnConfigWrite marks the pre-run gate's stash/discard as n-dx's own;
// acceptProtectedConfig records the accept under the config write lock,
// refusing while a run holds the config or when the changes moved since shown.
export {
  recordProtectedConfig,
  protectedConfigChangedSinceRun,
  holdConfigForRun,
  beginOwnConfigWrite,
  acceptProtectedConfig,
} from "@n-dx/llm-client";
export type {
  GuardBaseline,
  RepoTrustEvaluation,
  RepoTrustFinding,
  RepoTrustState,
  RepoTrustStoreOptions,
} from "@n-dx/llm-client";
// ---- Credential redaction ---------------------------------------------------
// Applied to every run record and run log before it is written: a tool's
// output can carry a secret it read, and the records are served and exported.
// createLineRedactor is the line-at-a-time form the streaming run log needs —
// a PEM key spans lines, so per-line redactSecrets cannot see one.
export { redactDeep, redactSecrets, createLineRedactor } from "@n-dx/llm-client";
export type { LineRedactor } from "@n-dx/llm-client";

// ---- Credential store -------------------------------------------------------
// Where the per-user store lives and which commands read a credential (the
// Keychain read, each configured helper), so the agent's tools and the Claude
// CLI's deny rules can keep the agent away from both. hench never reads a value.
export { agentCredentialDenials } from "@n-dx/llm-client";

// ---- CLI output control -----------------------------------------------------
export {
  setQuiet,
  isQuiet,
  setVerbose,
  isVerbose,
  setDebug,
  isDebug,
  info,
  result,
  warn,
  verbose,
  debug,
  createSpinner,
} from "@n-dx/llm-client";

// ---- Deprecation filter and Windows command search (CLI entry points) -------
export { suppressKnownDeprecations, disableCwdCommandSearch } from "@n-dx/llm-client";

// ---- Parent watch (CLI entry point) -----------------------------------------
// The dashboard's epic-by-epic engine spawns `hench run` with parentWatch, so a
// server killed outright leaves no vendor CLI running behind hench.
export { watchParentProcess } from "@n-dx/llm-client";

// ---- Update hold (process/update-hold.ts) -----------------------------------
// A dashboard loop stops between tasks while the hub holds new work for an
// update; the hub writes the hold file, the run records its outcome in the
// file its project server named, and the server reads it back.
export { UPDATE_HOLD_ENV, RUN_OUTCOME_ENV, readUpdateHold, writeHeldForUpdateOutcome } from "@n-dx/llm-client";

// ---- Vendor/model header ----------------------------------------------------
export { printVendorModelHeader } from "@n-dx/llm-client";
export type { VendorModelHeaderOptions } from "@n-dx/llm-client";

// ---- CLI help formatting ----------------------------------------------------
export { formatHelp, formatTypoSuggestion } from "@n-dx/llm-client";

// ---- CLI color formatting ---------------------------------------------------
export {
  isColorEnabled,
  bold,
  dim,
  cyan,
  carolinaBlue,
  yellow,
  green,
  red,
  magenta,
  // Semantic color helpers (prefer over raw primitives for status/severity)
  colorSuccess,
  colorWarn,
  colorInfo,
  colorDim,
  colorPending,
  colorPink,
  // Canonical status→color map + helper (PRD statuses, run statuses, log-levels)
  STATUS_COLORS,
  colorStatus,
} from "@n-dx/llm-client";

// ---- CLI error classes & classification ------------------------------------
export { CLIError, ClaudeClientError, CLI_ERROR_CODES } from "@n-dx/llm-client";
export { classifyLLMError, isAuthError } from "@n-dx/llm-client";
export type { CLIErrorCode, LLMErrorCategory, LLMErrorClassification } from "@n-dx/llm-client";

// ---- Process execution ------------------------------------------------------
export {
  exec,
  execStdout,
  execShellCmd,
  hasPosixShell,
  resolveShellKind,
  getCurrentHead,
  getCurrentBranch,
  getWorktreeRoot,
  getGitCommonDir,
  listWorktrees,
  isExecutableOnPath,
  spawnTool,
  spawnManaged,
  ProcessPool,
  ProcessLimitError,
  quoteWindowsToken,
  buildWindowsCliCommandLine,
  spawnCli,
  terminateProcessTree,
  describeIncompleteTreeKill,
  diagnoseCliInvocation,
  diagnoseCliNotFound,
} from "@n-dx/llm-client";

// ---- Token usage parsing and accumulation ----------------------------------
export {
  parseApiTokenUsage,
  parseApiTokenUsageWithDiagnostic,
  parseStreamTokenUsage,
  parseStreamTokenUsageWithDiagnostic,
  mapCodexUsageToTokenUsage,
  accumulateTokenUsage,
  emptyAggregateTokenUsage,
  UsageMessageFilter,
} from "@n-dx/llm-client";

export type {
  TokenParseResult,
  AggregateTokenUsage,
} from "@n-dx/llm-client";

// ---- Model resolution & failover chains ------------------------------------
export {
  resolveModel,
  resolveVendorModel,
  resolveTaskModel,
  resolveReviewModel,
  NEWEST_MODELS,
  TIER_MODELS,
  REVIEW_MODELS,
  GOOGLE_MODELS,
  VENDOR_CONTEXT_CHAR_LIMITS,
  isModelCompatibleWithVendor,
  resetStaleModel,
  formatVendorChangeWarning,
  getNextFailoverAttempt,
} from "@n-dx/llm-client";
export type { VendorModelResetResult, FailoverAttemptResult } from "@n-dx/llm-client";

// ---- Claude API effort ------------------------------------------------------
export { resolveCodexCliEffort, resolveClaudeApiEffort, resolveClaudeCliEffort } from "@n-dx/llm-client";
export type { ClaudeEffort } from "@n-dx/llm-client";

// ---- Usage formatting -------------------------------------------------------
export { formatUsage } from "@n-dx/llm-client";

// ---- Model pricing ----------------------------------------------------------
// The spend caps (hench.maxCostUsdPerRun / PerDay) price the run ledger with
// the same table and arithmetic `ndx usage` quotes, so a cap and the bill agree.
export { resolveModelPricing, priceTokens } from "@n-dx/llm-client";

// ---- Runtime contract -------------------------------------------------------
export {
  DEFAULT_EXECUTION_POLICY,
  CANONICAL_PROMPT_SECTIONS,
  ALL_FAILURE_CATEGORIES,
  createPromptEnvelope,
  assemblePrompt,
  assemblePromptText,
  mapErrorReasonToFailureCategory,
  mapRunFailureToCategory,
  classifyVendorError,
  failureCategoryLabel,
} from "@n-dx/llm-client";

// ---- Vendor session drivers -------------------------------------------------
// Per-vendor turn argv (fresh, resume, fork), line parsing and session-id
// capture, shared with llm-client's resumable session API. The adapters build
// on them, so hench's batch and fork strategies resume through the same args
// the Sidecar's sessions do.
export {
  claudeSessionDriver,
  codexSessionDriver,
  vendorSessionDriver,
  normalizeCodexResponse,
  parseMaybeJson,
  WINDOWS_STDIN_PROMPT_SEPARATOR,
} from "@n-dx/llm-client";
export type { NormalizedCodexResponse, NormalizedCodexToolEvent } from "@n-dx/llm-client";

// ---- Prompt section measurement ---------------------------------------------
// The extractor lives in the foundation tier so rex and sourcevision — which
// sit below hench and cannot import from it — use the same implementation
// rather than a copy. hench keeps only the CLI rendering, in
// agent/lifecycle/prompt-diagnostics.ts.
export {
  extractPromptSectionDiagnostics,
  promptSectionCosts,
  dominantPromptSections,
  formatPromptSectionCosts,
} from "@n-dx/llm-client";

export type { PromptSectionCost } from "@n-dx/llm-client";

// ---- Codex policy compilation -----------------------------------------------
export {
  compileCodexPolicyFlags,
  createCodexScratch,
  assertCodexScratchEnvironment,
  mapSandboxToCodexFlag,
  mapApprovalToCodexFlag,
} from "@n-dx/llm-client";

// ---- Vendor-neutral tool schema ---------------------------------------------
export {
  toAnthropicToolDef,
  toAnthropicToolDefs,
  toOpenAiToolDef,
  toOpenAiToolDefs,
  toGeminiFunctionDeclaration,
  toGeminiFunctionDeclarations,
} from "@n-dx/llm-client";

// ---- Local API error parsing, streamed completions and connection retries ---
export { parseLmStudioError, resolveLocalTimeoutMs, fetchLocalCompletion } from "@n-dx/llm-client";

// ---- Anthropic client options -----------------------------------------------
// The key, endpoint and auth headers every Anthropic SDK client is built with:
// a custom claude.api_endpoint keeps x-api-key, the default host gets Bearer.
export { claudeApiClientOptions } from "@n-dx/llm-client";

// ---- Provider registry ------------------------------------------------------
export {
  ProviderRegistry,
  defaultRegistry,
  createOpenAiApiProvider,
  supportsOpenAiTurns,
} from "@n-dx/llm-client";

// ---- Type re-exports --------------------------------------------------------
export type {
  LLMProvider,
  ProviderInfo,
  GeminiToolProvider,
  GeminiContent,
  GeminiPart,
  GeminiToolBlock,
  GeminiGenerateResult,
  GenerateContentWithToolsArgs,
} from "@n-dx/llm-client";

export type { GoogleConfig } from "@n-dx/llm-client";

export type {
  ClaudeConfig,
  LLMConfig,
  LLMVendor,
  ExecResult,
  ExecOptions,
  GitWorktree,
  SpawnToolOptions,
  SpawnToolResult,
  ManagedChild,
  SpawnCliOptions,
  CliInvocationDiagnosis,
  HelpDefinition,
  PromptSectionName,
  PromptSection,
  PromptEnvelope,
  SandboxMode,
  ApprovalPolicy,
  ExecutionPolicy,
  RuntimeEventType,
  RuntimeEvent,
  FailureCategory,
  TokenDiagnosticStatus,
  RuntimeDiagnostics,
  CodexTokenMapping,
  ToolDefinition,
  ToolInputSchema,
  ToolPropertySchema,
  AnthropicToolDef,
  OpenAiToolDef,
  GeminiFunctionDeclaration,
  GeminiSchema,
} from "@n-dx/llm-client";

// Shared available-memory reading — the same decision the dashboard and hub use.
// macOS counts reclaimable pages and kernel pressure; unknown is `null`, never 0.
export {
  readAvailableMemory,
  getAvailableMemory,
  createAvailableMemoryReader,
} from "@n-dx/llm-client";

export type { AvailableMemoryReading } from "@n-dx/llm-client";
export {
  DEFAULT_ENV_DENY,
  DEFAULT_ENV_ALLOW,
  compileEnvPolicy,
  envNameAllowed,
  sanitizeChildEnv,
  strippedEnvNames,
  resolveVendorCliEnv,
  repoCommandEnv,
} from "@n-dx/llm-client";
export type { EnvPolicy, EnvPolicyConfig } from "@n-dx/llm-client";

// OS-level confinement for the processes an agent run starts (guard/sandbox.ts).
export {
  detectSandboxBackend,
  resolveSandboxSetting,
  wrapInSandbox,
  wrapShellInSandbox,
  nodeToolchainRoots,
  HOME_SECRET_DIRS,
  // Where the sandbox switch lives: the gate's message and the offer `ndx work` makes.
  locateSandboxSwitch,
  sandboxGateWaysForward,
  writeSandboxMode,
} from "@n-dx/llm-client";
export type {
  SandboxBackend,
  SandboxPolicy,
  SandboxSetting,
  SandboxedInvocation,
} from "@n-dx/llm-client";
