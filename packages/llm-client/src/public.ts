/**
 * @n-dx/llm-client — Vendor-neutral LLM client foundation for n-dx.
 *
 * ## Dependency inversion foundation
 *
 * This package is the **shared foundation** of the n-dx monorepo. It sits
 * at the root of the dependency DAG, imported by every domain package but
 * importing none of them:
 *
 * ```
 *   hench ──→ rex ──→ llm-client
 *     │                    ↑
 *     └────────────────────┘
 *   sourcevision ──→ llm-client
 *   web ──→ rex, sourcevision
 * ```
 *
 * By centralizing LLM integration concerns here, the domain packages (rex,
 * sourcevision, hench) avoid any direct dependency on each other's
 * internals for AI communication. This **dependency inversion** ensures:
 *
 * - **No circular dependencies** — the DAG is strictly acyclic.
 * - **Independent development** — each domain package can be built and
 *   tested in isolation, with only llm-client as a shared contract.
 * - **Single point of change** — provider upgrades, auth changes, and
 *   retry policy updates happen here without touching domain packages.
 *
 * ## Architecture
 *
 * This package currently ships a production-ready Claude adapter and a
 * Codex CLI adapter behind a vendor-neutral API surface.
 * The Claude dual-provider architecture (CLI + API) ensures
 * the client works in any environment:
 *
 * - **API provider** — direct `@anthropic-ai/sdk` calls for CI/production
 * - **CLI provider** — spawns `claude` binary for local development
 *
 * Provider selection is automatic (based on credential availability)
 * or explicit. Both providers share identical retry, error classification,
 * and token usage tracking semantics.
 *
 * ## Package structure
 *
 * **Vendor-neutral core**
 * - `provider-interface.ts` — generic `LLMProvider` interface (vendor-agnostic contract)
 * - `provider-registry.ts` — provider registration, selection, and `defaultRegistry`
 * - `provider-session.ts` — active provider management and vendor switching
 * - `llm-types.ts` — vendor-neutral types (`LLMVendor`, `LLMConfig`, `CodexConfig`)
 * - `llm-client.ts` — vendor-neutral factory (`createLLMClient`, `detectLLMAuthMode`)
 * - `llm-config.ts` — vendor-neutral project config loader (`loadLLMConfig`),
 *   plus `resolveClaudeConfig`, the per-field `llm.claude.*` ?? legacy
 *   `claude.*` resolution every reader of those keys shares
 *
 * **Claude providers**
 * - `create-client.ts` — Claude factory with auto-detection logic
 * - `api-provider.ts` — Anthropic SDK provider
 * - `cli-provider.ts` — Claude Code CLI provider
 *
 * **Codex provider**
 * - `codex-cli-provider.ts` — Codex CLI provider (`codex exec`)
 *
 * **Shared utilities**
 * - `types.ts` — Claude-specific shared interfaces and error classes
 * - `config.ts` — credential resolution and model mapping
 * - `token-usage.ts` — usage parsing for API, CLI, and stream formats
 * - `auth.ts` — auth detection and diagnostics
 * - `exec.ts` — process execution utilities (`exec`, `spawnTool`, `ProcessPool`)
 * - `project-dirs.ts` — project directory constants (`PROJECT_DIRS`)
 * - `layout.ts` — folder-layout resolver (`.ndx/` first, legacy fallback)
 * - `project-config.ts` — `.n-dx.json` override loading and merging
 * - `agent-prompt.ts` — the project's agent prompt file, appended to every agent's system prompt
 * - `json.ts` — canonical JSON serialization
 * - `repo-trust.ts` — repository execution-config trust (baseline, digest, per-user trust store)
 * - `repo-command-env.ts` — the sanitized environment for repository-owned commands
 * - `redact.ts` — credential redaction for run records, logs and live output
 * - `auth-token.ts` — per-user dashboard token file (`<ndx home>/auth.token`)
 * - `update-hold.ts` — the hub's update hold as a file, read by dashboard runs between tasks
 * - `credential-store.ts` — per-user credential store (`<ndx home>/credentials.json`)
 * - `output.ts` — CLI output control (quiet mode)
 * - `suggest.ts` — CLI typo correction
 * - `help-format.ts` — CLI help formatting and color output
 *
 * @example
 * ```ts
 * import { createLLMClient, loadLLMConfig } from "@n-dx/llm-client";
 *
 * const config = await loadLLMConfig(projectDir);
 * const client = createLLMClient({ llmConfig: config, vendor: "claude" });
 *
 * const result = await client.complete({
 *   prompt: "Hello",
 *   model: "claude-sonnet-4-6",
 * });
 *
 * console.log(result.text);
 * console.log(client.mode); // "api" or "cli"
 * ```
 */

// Generic provider interface (vendor-agnostic)
export type {
  ProviderToolCall,
  ProviderMessage,
  ProviderTurnRequest,
  ProviderTurnResult,
  ProviderTurnEvent,
  ProviderAuthMode,
  ProviderCapability,
  ProviderInfo,
  StreamChunk,
  LLMProvider,
} from "./provider-interface.js";
export {
  DEFAULT_LLM_VENDOR,
  LLM_VENDOR,
  LLM_VENDORS,
  isLLMVendor,
} from "./provider-interface.js";

// Provider registry and selection
export type { ProviderFactory } from "./provider-registry.js";
export {
  ProviderRegistry,
  createDefaultRegistry,
  defaultRegistry,
} from "./provider-registry.js";

// Provider session (active provider management + vendor switching)
export {
  ProviderSession,
  createProviderSession,
} from "./provider-session.js";

// Vendor-neutral types
export type {
  LLMVendor,
  CodexConfig,
  GoogleConfig,
  LocalConfig,
  LocalVerifierConfig,
  LLMConfig,
  LLMClient,
  TaskWeight,
  TaskTier,
} from "./llm-types.js";

// Types
export type {
  TokenUsage,
  ClaudeConfig,
  AuthMode,
  VendorAuth,
  ClaudeClientOptions,
  CompletionRequest,
  CompletionResult,
  CLIErrorCode,
  ErrorReason,
  ClaudeClient,
} from "./types.js";

export { ClaudeClientError, CLIError, CLI_ERROR_CODES, AuthFailureError } from "./types.js";

// Vendor-neutral config + client factories
export { loadLLMConfig, parseLLMConfig, resolveClaudeConfig } from "./llm-config.js";
export type { ClaudeFieldSource, ResolvedClaudeConfig } from "./llm-config.js";
export {
  createLLMClient,
  detectLLMAuthMode,
} from "./llm-client.js";
export type { CreateLLMClientOptions } from "./llm-client.js";

// Config
export {
  DEFAULT_CLAUDE_MODEL,
  loadClaudeConfig,
  resolveApiKey,
  resolveCliPath,
  resolveModel,
  resolveVendorModel,
  resolveReviewModel,
  resolveTaskModel,
  DEFAULT_ROUTES,
  resolveJudgmentRoute,
  configuredJudgmentRoute,
  routesToTier,
  DEFAULT_JUDGMENT_ROUTES,
  JUDGMENT_ROUTE_TYPESAFE,
  TYPESAFE_API_KEY_ENV,
  NEWEST_MODELS,
  TIER_MODELS,
  RETIRED_MODELS,
  REVIEW_MODELS,
  GOOGLE_MODELS,
  VENDOR_CONTEXT_CHAR_LIMITS,
  MODEL_CONTEXT_WINDOWS,
  MODEL_COSTS,
} from "./config.js";
export type { TaskModelResolution, ModelSourceKey, JudgmentRoute, ModelCost } from "./config.js";

export { resolveCodexCliEffort } from "./codex-effort.js";

// Claude Messages API effort (output_config.effort)
export {
  CLAUDE_EFFORT_LEVELS,
  EFFORT_CAPABLE_CLAUDE_MODELS,
  CLAUDE_DEFAULT_EFFORT,
  isClaudeEffort,
  supportsClaudeEffort,
  resolveClaudeApiEffort,
  resolveClaudeCliEffort,
  resetClaudeEffortWarnings,
} from "./claude-effort.js";
export type { ClaudeEffort } from "./claude-effort.js";

// Whether a vendor and model take image input (the dashboard's attach-image control)
export { acceptsImageInput } from "./image-input.js";

// Model-aware token pricing (the single price table for every cost surface)
export {
  resolveModelPricing,
  priceTokens,
  cacheWrite1hShare,
  addCacheWrite1h,
  priceRunUsage,
  uncoveredRunUsage,
  FALLBACK_MODEL_PRICING,
  FALLBACK_PRICING_MODEL,
} from "./model-pricing.js";
export type {
  ModelTokenPricing,
  ResolvedModelPricing,
  RunUsageCounts,
  PricedRun,
  BillableTokens,
  TokenCostBreakdown,
} from "./model-pricing.js";

// Budget preflight
export { budgetPreflight, estimateTokens, CHARS_PER_TOKEN } from "./budget-preflight.js";
export type { BudgetPreflightResult } from "./budget-preflight.js";

// Token usage parsing
export {
  parseApiTokenUsage,
  parseApiTokenUsageWithDiagnostic,
  parseCliTokenUsage,
  parseCliTokenUsageWithDiagnostic,
  parseStreamTokenUsage,
  parseStreamTokenUsageWithDiagnostic,
  mapCodexUsageToTokenUsage,
} from "./token-usage.js";

export type {
  TokenParseResult,
  CodexTokenMapping,
} from "./token-usage.js";

// Usage de-duplication — one vendor message counted once
export { usageMessageId, UsageMessageFilter } from "./usage-dedup.js";

// Token usage accumulation (shared by rex and hench)
export {
  emptyAggregateTokenUsage,
  accumulateTokenUsage,
  mergeAggregateTokenUsage,
  addTokenUsage,
} from "./token-usage.js";

export type {
  AggregateTokenUsage,
} from "./token-usage.js";

// Providers
export { createApiClient } from "./api-provider.js";
export type { ApiProviderOptions } from "./api-provider.js";
export { claudeApiClientOptions } from "./anthropic-client-options.js";

export { createCliClient } from "./cli-provider.js";
export type { CliProviderOptions } from "./cli-provider.js";

export {
  DEFAULT_CODEX_MODEL,
  createCodexCliClient,
  compileCodexPolicyFlags,
  createCodexScratch,
  codexShellEnvFlags,
  mapSandboxToCodexFlag,
  mapApprovalToCodexFlag,
} from "./codex-cli-provider.js";
export type { CodexCliProviderOptions } from "./codex-cli-provider.js";
export { assertCodexScratchEnvironment } from "./codex-scratch-env.js";

export {
  CodexProjectConfigError,
  codexConfigMcpServerNames,
  codexProjectMcpDisableFlags,
} from "./codex-project-config.js";

export { codexUserConfigPath, codexUserModelProvider } from "./codex-user-config.js";
export { codexConfigAssignments } from "./codex-project-config.js";

export { supportsOpenAiTurns } from "./openai-responses.js";

export {
  createOpenAiApiProvider,
  resolveOpenAiApiKey,
  parseOpenAiTokenUsage,
} from "./openai-api-provider.js";
export type { OpenAiApiProviderOptions } from "./openai-api-provider.js";

export {
  createGoogleApiProvider,
  resolveGoogleApiKey,
  parseGeminiTokenUsage,
  validateGeminiModelId,
} from "./google-api-provider.js";

export {
  createLocalApiProvider,
  parseLmStudioError,
  resolveLocalTimeoutMs,
  resolveLocalRetryPolicy,
  isLocalNetworkError,
  fetchLocalWithRetry,
  fetchLocalCompletion,
  isLocalModelOutputError,
  DEFAULT_LOCAL_MAX_RETRIES,
  DEFAULT_LOCAL_MAX_FORMAT_RETRIES,
  DEFAULT_LOCAL_RETRY_BASE_DELAY_MS,
  DEFAULT_LOCAL_RETRY_MAX_DELAY_MS,
} from "./local-api-provider.js";
export type { LocalApiProviderOptions, LocalRetryPolicy, LocalFetchOptions, LocalCompletionOptions } from "./local-api-provider.js";

// The one host-and-port shape rule for the local LLM endpoint. Inference,
// the dashboard's probes and `ndx config` all splice these into a URL, so
// they share one judgement of what may be spliced; core carries an inline
// twin (spawn-only rule) pinned by tests/unit/local-endpoint-parity.test.js.
export {
  DEFAULT_LOCAL_HOST,
  DEFAULT_LOCAL_PORT,
  isPlausibleLlmHost,
  isValidPort,
  describeLocalEndpointProblem,
} from "./local-endpoint.js";
export type {
  GoogleApiProviderOptions,
  GeminiContent,
  GeminiPart,
  GeminiToolBlock,
  GeminiGenerateResult,
  GeminiToolProvider,
  GenerateContentWithToolsArgs,
} from "./google-api-provider.js";

// Factory
export {
  createClient,
  detectAuthMode,
} from "./create-client.js";
export type { CreateClientOptions } from "./create-client.js";

// MCP client roots → served workspace
export { resolveWorkspaceFromRoots } from "./workspace-roots.js";
export type {
  WorkspaceRoot,
  ResolveWorkspaceFromRootsOptions,
  WorkspaceResolution,
} from "./workspace-roots.js";

// Auth detection and validation
export {
  detectCliAvailability,
  validateApiKey,
  detectAvailableAuth,
  diagnoseAuth,
} from "./auth.js";
export type { AuthDetectionResult, AuthDiagnostics } from "./auth.js";

// Process execution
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
  sanitizeBranchName,
  isExecutableOnPath,
  spawnTool,
  spawnManaged,
  killWithFallback,
  terminateManagedTree,
  ProcessPool,
  ProcessLimitError,
  quoteWindowsToken,
  buildWindowsCliCommandLine,
  spawnCli,
  execFileSyncCli,
  execCli,
  diagnoseCliInvocation,
  isCliNotFoundError,
  diagnoseCliNotFound,
  isPosixFreezeKillEnabled,
} from "./exec.js";
export { resolveCommandOnPath, isBareCommandName, disableCwdCommandSearch } from "./command-path.js";
export type { ResolveCommandOptions } from "./command-path.js";

export type {
  ExecResult,
  ExecOptions,
  GitWorktree,
  ShellInvocation,
  SpawnToolOptions,
  SpawnToolResult,
  ManagedChild,
  SpawnCliOptions,
  CliInvocationDiagnosis,
} from "./exec.js";

// OS-level confinement for agent child processes (Seatbelt on macOS, bubblewrap on Linux).
export {
  detectSandboxBackend,
  buildSeatbeltProfile,
  buildBwrapArgs,
  wrapInSandbox,
  wrapShellInSandbox,
  nodeToolchainRoots,
  resolveSandboxSetting,
  SANDBOX_MODE_ENV,
  SANDBOX_NETWORK_ENV,
  HOME_SECRET_DIRS,
  maskedProjectPathsFor,
  readOnlyProjectPathsFor,
  gitControlPathsFor,
  removeSandboxPlaceholders,
  validationSlotDirFor,
  VALIDATION_SLOT_DIRNAME,
  SANDBOX_MACH_SERVICES,
  SANDBOX_MACH_SERVICES_DNS,
  SANDBOX_MACH_SERVICES_VENDOR,
} from "./sandbox.js";
export type {
  SandboxPolicy,
  SandboxBackend,
  SandboxBackendName,
  SandboxNetwork,
  SandboxSpawnKind,
  SandboxedInvocation,
  OsSandboxMode,
  SandboxSetting,
  ToolNetwork,
  SandboxPathKind,
  GitControlPaths,
} from "./sandbox.js";
// Where the sandbox switch lives and how to set it, for the gate's message
// and the offers to make the change.
export { locateSandboxSwitch, sandboxGateWaysForward, writeSandboxMode } from "./sandbox-local-setting.js";
export type { SandboxSwitchLocation, SandboxModeWrite } from "./sandbox-local-setting.js";

// Process-tree termination — a kill that reaches descendants, not just the child.
export {
  terminateProcessTree,
  terminateTreeByPidSync,
  terminateOwnTree,
  describeIncompleteTreeKill,
  treeKillSpawnOptions,
  treeKillCommand,
  parentWatchSpawnOptions,
} from "./process-tree.js";
export type {
  TerminateTreeOptions,
  TerminateByPidOptions,
  TerminateOwnTreeOptions,
  TreeKillResult,
  FailedProcessLookup,
} from "./process-tree.js";

// A child that terminates its own tree when the process that spawned it is gone.
export { PARENT_CHANNEL_ENV, PARENT_PID_ENV, watchParentProcess } from "./parent-watch.js";
export type { WatchParentOptions } from "./parent-watch.js";

// Project feature toggles - read by the dashboard and by the run loop alike.
export {
  isProjectFeatureEnabled,
  isFailForwardEnabled,
  FAIL_FORWARD_FEATURE,
  FAIL_FORWARD_DEFAULT,
} from "./project-features.js";

// Project directory constants
export { PROJECT_DIRS } from "./project-dirs.js";
export type { ProjectDir } from "./project-dirs.js";

// Folder-layout resolver (.ndx/ container, falling back to the legacy layout)
export {
  NDX_CONTAINER_DIRNAME,
  NDX_HOME_DIRNAME,
  LEGACY_NDX_HOME_DIRNAME,
  NDX_HOME_ENV,
  LEGACY_NDX_HOME_ENV,
  detectLayoutMode,
  resolveLayout,
  relativeToRoot,
  projectRootOf,
  layoutStateNames,
  resolveNdxHome,
} from "./layout.js";
export type {
  Layout,
  LayoutMode,
  LayoutStateNames,
  ResolveLayoutOptions,
  ResolveNdxHomeOptions,
} from "./layout.js";

// The project's agent prompt file (`.ndx/agent-prompt.md`, or `agent.promptFile`),
// appended to the system prompt of every n-dx agent process
export {
  AGENT_PROMPT_MAX_BYTES,
  AGENT_PROMPT_CONFIG_KEY,
  resolveAgentPromptPath,
  readAgentPrompt,
  formatAgentPromptSection,
  agentPromptSection,
  writeAgentPrompt,
} from "./agent-prompt.js";
export type { AgentPrompt, AgentPromptLocation, AgentPromptSection } from "./agent-prompt.js";

// Canonical JSON serialization
export { toCanonicalJSON } from "./json.js";

// Repository trust: what a checkout ships as execution config, and whether
// this user has accepted it (record kept in <ndx home>/trust/, never in the repo)
export {
  SECRET_PATH_PATTERNS,
  NDX_CONFIG_BLOCKED_PATHS,
  GIT_SUBCOMMAND_BASELINE,
  guardBaselineForLanguage,
  detectRepoLanguage,
  clampGuardToBaseline,
  collectRepoExecutionConfig,
  assessRepoExecutionConfig,
  collectRepoInventory,
  repoTrustRecordPath,
  readRepoTrustRecord,
  recordRepoTrust,
  clearRepoTrust,
  evaluateRepoTrust,
  isRepoRestricted,
  scanFrontMatterRunBlock,
  formatRepoTrustReport,
  escapeTerminalControls,
  isLocalConfigTracked,
  HENCH_OVERRIDE_FIELD_CHECKS,
} from "./repo-trust.js";
export type {
  LocalConfigTrackOptions,
  GuardBaseline,
  DetectedRepoLanguage,
  RepoMcpServer,
  RepoGateTestCommand,
  RepoExecutionConfig,
  RepoRunPosture,
  RepoLlmEndpoints,
  RepoAssistantFile,
  RepoClaudeSettings,
  RepoPrdRunBlock,
  RepoTrustFindingCode,
  RepoTrustFinding,
  RepoInventory,
  RepoTrustRecord,
  RepoTrustStoreOptions,
  RepoTrustState,
  RepoTrustEvaluation,
  RepoTrustReportOptions,
} from "./repo-trust.js";
// What readers of the tracked project config ignore while the repository is
// not trusted, and the loader hook that applies it
export { stripTrackedExecutionConfig } from "./tracked-config-clamp.js";
export type { TrackedConfigClamp } from "./tracked-config-clamp.js";
export { clampTrackedProjectConfig, resolveApiEndpoint } from "./config.js";
export type { LoadProjectConfigOptions } from "./config.js";
// Project and local config with the trust-gated fields (API endpoints, key
// variables, binary paths) removed while the repository is untrusted
export { trustedProjectConfig, trustedLocalConfig } from "./credential-routing.js";
// Hench settings every writer stores in .n-dx.local.json, since the trust
// review reads them from the repository's config as credential routing
export { HENCH_LOCAL_ONLY_SETTINGS, isHenchLocalOnlySetting, writeHenchLocalSetting } from "./hench-local-settings.js";
export type { HenchLocalSettingWrite } from "./hench-local-settings.js";
// n-dx's own config between runs: the run-end record, n-dx's own writes to it, and a run's hold on it
export {
  CONFIG_RUN_HOLD_STALE_MS,
  ConfigChangesMovedError,
  ConfigHeldError,
  UNRESTORED_FINGERPRINT,
  acceptProtectedConfig,
  beginOwnConfigWrite,
  configRunHolder,
  configRunsDir,
  describeConfigRunHold,
  fingerprintPath,
  holdConfigForRun,
  noteOwnConfigWrite,
  protectedConfigChangedSinceRun,
  protectedConfigChanges,
  protectedConfigRecordPath,
  recordProtectedConfig,
  withConfigWriteLock,
  writeConfigUnlessHeld,
  writeConfigWhenFree,
} from "./protected-config-record.js";
export type { ConfigRunHold, OwnConfigWrite, ProtectedConfigChanges } from "./protected-config-record.js";
// Credential redaction for persisted or displayed text (run records, logs, live output)
export {
  REDACTED_TOKEN,
  REDACTED_VALUE,
  REDACTED_KEY_BLOCK,
  REDACTED_PASSWORD,
  redactSecrets,
  redactSecretsDetailed,
  redactDeep,
  createLineRedactor,
} from "./redact.js";
export type { RedactionResult, LineRedactor } from "./redact.js";

// The one git-remote-URL parser — sourcevision's manifest and iso export and
// web's project route all read the same origin and must agree on what it says
export { parseGitRemoteUrl, remoteToWebUrl, stripRemoteCredentials } from "./git-remote-url.js";
export type { ParsedGitRemote, RemoteHostKind } from "./git-remote-url.js";

// Per-user dashboard token file (`<ndx home>/auth.token`); the request check lives in web/shared/auth.ts
export { AUTH_TOKEN_FILENAME, resolveAuthTokenPath, readAuthToken, ensureAuthToken, hasAuthToken, writeOwnerOnlyFile } from "./auth-token.js";
export type { AuthTokenPathOptions } from "./auth-token.js";

// The hub's update hold as a file (`<ndx home>/update-hold.json`): the hub
// writes it, dashboard-spawned runs read it between tasks
export {
  UPDATE_HOLD_ENV,
  UPDATE_HOLD_FILENAME,
  RUN_OUTCOME_ENV,
  writeUpdateHold,
  removeUpdateHold,
  readUpdateHold,
  writeHeldForUpdateOutcome,
  takeHeldForUpdateOutcome,
} from "./update-hold.js";
export type { UpdateHold } from "./update-hold.js";

// Per-user credential store (`<ndx home>/credentials.json`). The orchestration
// tier spawns dist/cli/credentials.js rather than importing these.
export {
  CREDENTIALS_FILENAME,
  CREDENTIAL_STORE_VERSION,
  CREDENTIAL_NAME_PATTERN,
  CREDENTIAL_ENV_VARS,
  TYPESAFE_CREDENTIAL,
  credentialStorePath,
  credentialFingerprint,
  resolveCredential,
  setCredential,
  setHelperCredential,
  unsetCredential,
  credentialStatus,
  jevAvailability,
  storedCredential,
  storedCredentialNames,
  hasStoredCredential,
  agentCredentialDenials,
} from "./credential-store.js";
export type {
  AgentCredentialDenials,
  CredentialSource,
  CredentialStatus,
  CredentialStatusOptions,
  CredentialStoreOptions,
  CredentialWriteOptions,
  JevAvailability,
  ResolvedCredential,
} from "./credential-store.js";

// `llm.<vendor>.auth`: which credential a vendor gets (CLI login or API key),
// and its key from config, the environment or the credential store.
export {
  VENDOR_AUTH_VALUES,
  DEFAULT_VENDOR_AUTH,
  KEYED_VENDORS,
  isKeyedVendor,
  hasVendorCliLogin,
  vendorKeyEnv,
  vendorAuthSetting,
  resolveVendorKey,
  resolveVendorAuth,
  resolveVendorApiKey,
  requireVendorApiKey,
  missingVendorKeyError,
  cliAuthConflictError,
  describeVendorAuth,
} from "./vendor-auth.js";
export type {
  KeyedVendor,
  VendorKeySource,
  ResolvedVendorKey,
  VendorKeyOptions,
  VendorAuthDecision,
} from "./vendor-auth.js";

// Project-level config utilities (.n-dx.json overrides)
export {
  deepMerge,
  loadProjectOverrides,
  loadProjectOverrideSources,
  mergeWithOverrides,
  PROJECT_CONFIG_FILE,
  LOCAL_CONFIG_FILE,
} from "./project-config.js";
export type { ProjectOverrideSource } from "./project-config.js";

// CLI output control (quiet/verbose/debug modes)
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
} from "./output.js";

// Brand and animation
export { createSpinner } from "./cli-brand.js";

// Monotonic progress reporting (phase-qualified counters, retry lines)
export {
  createProgressReporter,
  formatRetryLine,
  printRetryLine,
  setActiveProgressReporter,
  getActiveProgressReporter,
} from "./progress-reporter.js";
export type { ProgressReporter } from "./progress-reporter.js";


// Vendor/model header (surfaces active vendor+model at command start)
export {
  printVendorModelHeader,
} from "./vendor-header.js";
export type { VendorModelHeaderOptions, ModelSource } from "./vendor-header.js";

// Vendor-change detection and model reset
export {
  isModelCompatibleWithVendor,
  isChatModelId,
  detectVendorChange,
  resetStaleModel,
  formatVendorChangeWarning,
} from "./vendor-model-reset.js";
export type { VendorModelResetResult } from "./vendor-model-reset.js";

// Codex CLI client catalog (not an inference entitlement check)
export { listCodexModels } from "./codex-model-list.js";
export type { CodexModelListOptions } from "./codex-model-list.js";

// Live model listing from the vendor APIs
export { listVendorModels } from "./vendor-model-list.js";
export type {
  VendorModelListing,
  ListableVendor,
  ListVendorModelsOptions,
} from "./vendor-model-list.js";

// CLI typo correction
export {
  editDistance,
  suggestCommands,
  formatTypoSuggestion,
} from "./suggest.js";

// Runtime contract (normalized Claude/Codex execution contract)
export type {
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
} from "./runtime-contract.js";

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
} from "./runtime-contract.js";

// Resumable multi-turn vendor CLI sessions — shared by hench and the Sidecar
export type {
  SessionResume,
  SessionTurnInput,
  SessionTurnSpawn,
  ClaudeTurnFlags,
  CodexTurnFlags,
  VendorSessionDriver,
  NormalizedCodexResponse,
  NormalizedCodexToolEvent,
  ParseLineOptions,
} from "./vendor-session-driver.js";
export {
  claudeSessionDriver,
  codexSessionDriver,
  vendorSessionDriver,
  normalizeCodexResponse,
  parseMaybeJson,
  WINDOWS_STDIN_PROMPT_SEPARATOR,
} from "./vendor-session-driver.js";
export type {
  VendorSession,
  VendorSessionOptions,
  ResumeVendorSessionOptions,
  VendorSessionState,
  SessionTurnResult,
  SessionTurnStatus,
} from "./vendor-session.js";
export { startVendorSession, resumeVendorSession } from "./vendor-session.js";

// Per-section prompt measurement — shared by rex, sourcevision, and hench
export type {
  PromptSectionDiagnostic,
  PromptSectionCost,
} from "./prompt-diagnostics.js";

export {
  extractPromptSectionDiagnostics,
  promptSectionCosts,
  dominantPromptSections,
  formatPromptSectionCosts,
} from "./prompt-diagnostics.js";

// Vendor-neutral tool schema
export type {
  JsonSchemaType,
  ToolPropertySchema,
  ToolInputSchema,
  ToolDefinition,
  AnthropicToolDef,
  OpenAiToolDef,
  GeminiFunctionDeclaration,
  GeminiSchema,
} from "./tool-schema.js";

export {
  toAnthropicToolDef,
  toAnthropicToolDefs,
  toOpenAiToolDef,
  toOpenAiToolDefs,
  toGeminiFunctionDeclaration,
  toGeminiFunctionDeclarations,
} from "./tool-schema.js";

// Deprecation warning filter (CLI entry points)
export { suppressKnownDeprecations } from "./suppress-deprecations.js";

// LLM error classification (shared across domain packages)
export {
  classifyLLMError,
  extractProviderDetail,
  isAuthError,
  parseAuthPayload,
  classifyAuthError,
} from "./llm-error-classifier.js";
export type {
  LLMErrorCategory,
  LLMErrorClassification,
  LLMErrorContext,
} from "./llm-error-classifier.js";

// Canonical re-authentication guidance (shared wording across all entry points)
export { authFailureGuidance, authFailureMessage, VERIFY_CREDENTIALS_STEP } from "./auth-guidance.js";
export type { AuthFailureGuidance } from "./auth-guidance.js";

// Rate-limit detection and retry utilities
export {
  parseRetryAfterHeader,
  formatRetryCountdown,
  shouldAutoRetry,
  extractRetryAfterMs,
  classifyTimeout,
  DEFAULT_AUTO_RETRY_THRESHOLD_MS,
} from "./rate-limit.js";
export type { TimeoutKind } from "./rate-limit.js";

// Vendor-specific failover chains for automatic model/vendor fallback
export {
  getNextFailoverAttempt,
} from "./vendor-failover.js";
export type { FailoverAttemptResult } from "./vendor-failover.js";

// CLI help formatting
export {
  isColorEnabled,
  resetColorCache,
  bold,
  dim,
  cyan,
  carolinaBlue,
  yellow,
  green,
  red,
  magenta,
  // Status-semantic color helpers
  colorSuccess,
  colorError,
  colorPending,
  colorWarn,
  colorInfo,
  colorDim,
  colorPink,
  // Canonical status→color map (PRD statuses + log-levels)
  STATUS_COLORS,
  colorStatus,
  cmd,
  flag,
  sectionHeader,
  requiredParam,
  optionalParam,
  formatHelp,
  formatUsage,
} from "./help-format.js";

export type {
  HelpOption,
  HelpExample,
  HelpDefinition,
  UsageSection,
  UsageDefinition,
} from "./help-format.js";

// Shared available-memory reading (macOS counts reclaimable pages + kernel pressure)
export {
  readAvailableMemory,
  getAvailableMemory,
  createAvailableMemoryReader,
  parseVmStatAvailableBytes,
  parseDarwinPressureLevel,
  derivePressure,
  MEMORY_READING_TTL_MS,
  MEMORY_EXEC_TIMEOUT_MS,
  PRESSURE_CRITICAL_USED_PERCENT,
  PRESSURE_WARN_USED_PERCENT,
} from "./system-memory.js";

export type {
  AvailableMemoryReading,
  MemoryPressure,
  ExecRunner,
  SystemMemoryDeps,
  AvailableMemoryReader,
} from "./system-memory.js";

// TypeSafe Jev — judgment-shaped calls (typed questions, calibrated answers).
// Foundation-tier because rex and sourcevision both need judgments and cannot
// import each other; per-call accounting is inverted through setJevObserver.
export {
  askJev,
  probeJevKey,
  choice,
  noul,
  score,
  setJevObserver,
  JEV_VENDOR,
} from "./jev-client.js";

export type {
  AskJevOptions,
  ChoiceAnswer,
  ChoiceQuestion,
  JevAnswer,
  JevCallRecord,
  JevObserver,
  JevProbeResult,
  JevQuestion,
  JevRequest,
  JevResponse,
  JsonValue,
  NoulAnswer,
  NoulQuestion,
  ScoreAnswer,
  ScoreQuestion,
} from "./jev-client.js";

// Content-addressed cache for Jev answers. The consumer names the directory;
// this module has no opinion about where a package keeps its state. Only the
// switch is public — askJev does the lookups and stores itself.
export { configureJudgmentCache } from "./judgment-cache.js";
export {
  DEFAULT_ENV_DENY,
  DEFAULT_ENV_ALLOW,
  compileEnvPolicy,
  envNameAllowed,
  sanitizeChildEnv,
  strippedEnvNames,
  resolveVendorCliEnv,
} from "./child-env.js";
export type { EnvPolicy, EnvPolicyConfig } from "./child-env.js";
// The one environment every repository-owned command runs with (test gate,
// post-task tests, audit, validation commands, rex verify).
// repoEnvPolicy is the same policy for a vendor CLI's resolveVendorCliEnv.
export { repoCommandEnv, repoEnvPolicy } from "./repo-command-env.js";
export type { RepoCommandEnvOptions } from "./repo-command-env.js";

// ---- Vendor-CLI invocation log ----------------------------------------------
// The file name is public so consumers that classify a project's files (hench's
// uncommitted-work gate, ndx init's gitignore) name the log the writer writes.
export { CLI_LOG_FILENAME } from "./cli-log.js";

// Dated OpenAI API metadata; surface limits and subscription billing stay distinct.
export { OPENAI_MODEL_METADATA, resolveOpenAIModel, resolveOpenAICost } from "./openai-model-metadata.js";
export type { ModelSurface, OpenAIProcessingMode, ModelEstimateOptions, OpenAIModelMetadata } from "./openai-model-metadata.js";
