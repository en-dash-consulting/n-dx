/**
 * Shared types for the Claude API client abstraction layer.
 *
 * These types define the unified interface that both CLI and API providers
 * implement, plus common token usage and configuration types shared across
 * all n-dx packages.
 *
 * ## Architectural role
 *
 * These types form the **cross-package contract** for the n-dx monorepo.
 * Domain packages (rex, sourcevision, hench) import these types to
 * interact with Claude without coupling to each other. Keeping the
 * contract here — in the leaf of the dependency DAG — prevents circular
 * dependencies and allows each package to be built and tested in
 * isolation.
 *
 * When adding new shared types, add them here rather than in a domain
 * package to preserve the acyclic dependency graph.
 */

// ── Token usage ──────────────────────────────────────────────────────────────

/** Per-call token usage breakdown. */
export interface TokenUsage {
  input: number;
  output: number;
  cacheCreationInput?: number;
  /** The part of `cacheCreationInput` kept for 1 hour. It only sets the price: never add it to a total. */
  cacheCreation1hInput?: number;
  cacheReadInput?: number;
}

// ── Configuration ────────────────────────────────────────────────────────────

/**
 * Claude configuration from the unified .n-dx.json config.
 * These settings apply across all packages (hench, rex, sourcevision).
 */
export interface ClaudeConfig {
  /** Path to Claude Code CLI binary. When set, used instead of looking for "claude" on PATH. */
  cli_path?: string;
  /** Anthropic API key. When set, used instead of reading from env var. */
  api_key?: string;
  /** Custom API endpoint URL. When set, used instead of the default Anthropic API URL. */
  api_endpoint?: string;
  /** Default Claude model name. When set, used instead of the default model. */
  model?: string;
  /**
   * Model override for the 'light' task weight tier.
   * When set, resolveVendorModel uses this model for light-weight tasks
   * instead of TIER_MODELS.claude.light.
   */
  lightModel?: string;
  /**
   * Model override for the adversarial review pass (`ndx work --review`).
   * When set, the reviewer runs on this model instead of the recommended
   * default in `REVIEW_MODELS`. The `--review-model` CLI flag outranks it.
   */
  reviewModel?: string;
  /** `llm.claude.auth`: which credential Claude gets. See {@link VendorAuth}. */
  auth?: VendorAuth;
}

// ── Provider types ───────────────────────────────────────────────────────────

/** Authentication mode the client is operating in. */
export type AuthMode = "api" | "cli";

/**
 * `llm.<vendor>.auth`: which credential a vendor gets. `cli` is the vendor
 * CLI's own login, `api` an API key from config, the environment or the
 * credential store, and `auto` (the default) the API only when a key is
 * configured or exported — a key held only in the store never selects it.
 */
export type VendorAuth = "cli" | "api" | "auto";

/** Options for creating a Claude client. */
export interface ClaudeClientOptions {
  /** Claude configuration (from .n-dx.json). */
  claudeConfig: ClaudeConfig;
  /** Environment variable name for API key fallback (default: "ANTHROPIC_API_KEY"). */
  apiKeyEnv?: string;
  /**
   * Working directory the CLI provider spawns the vendor binary in. When
   * omitted the child inherits the current process's cwd (Node's default
   * `child_process.spawn` behaviour). Callers that serve multiple projects
   * from one process (e.g. the dashboard) must pass the project directory
   * explicitly — otherwise the vendor CLI runs wherever the server itself
   * was launched from. Ignored by the API provider (no child process).
   */
  cwd?: string;
}

/** Input to a Claude completion request. */
export interface CompletionRequest {
  /** The prompt text to send. */
  prompt: string;
  /** Model to use (e.g., "claude-sonnet-4-6"). */
  model: string;
  /** Output format: "json" for a single JSON envelope, "stream-json" for streaming events. */
  outputFormat?: "json" | "stream-json";
  /** Additional CLI flags to pass (only used in CLI mode). */
  cliFlags?: string[];
  /**
   * Timeout in milliseconds (CLI mode and OpenAI blocking text completions).
   * The Claude CLI uses it in place of its per-call default. Neither CLI
   * provider retries a call that runs past it.
   */
  timeoutMs?: number;
  /**
   * Cancellation for CLI calls and OpenAI blocking text completions. A CLI
   * provider kills the vendor process when it fires and does not retry.
   */
  signal?: AbortSignal;
  /**
   * CLI mode: directory this call spawns the vendor binary in, over the
   * client's own `cwd`. A caller that wants no project files in reach passes
   * an empty folder.
   */
  cwd?: string;
  /**
   * CLI mode: the vendor binary's whole environment, in place of the one the
   * provider resolves from its own config. For a caller that has already
   * applied its own environment policy (hench's `guard.env`).
   */
  env?: NodeJS.ProcessEnv;
  /**
   * Codex CLI only: the execution policy for this call, over the client's own
   * (`read-only` for a call that must not write).
   */
  policy?: import("./runtime-contract.js").ExecutionPolicy;
  /**
   * The `llm.effort` value matched for this call's task class
   * (`TaskModelResolution.effort`).
   *
   * The Claude API provider reads it through `resolveClaudeApiEffort`, which
   * validates it and applies the per-model default. The Claude CLI provider
   * reads it through `resolveClaudeCliEffort` and passes `--effort`, sharing
   * the validation but not the default — Claude Code picks its own.
   * Codex CLI validates against its advertised model catalog;
   * OpenAI Chat Completions validates model support before sending reasoning_effort.
   */
  effort?: string;
  /** Task class of the call, named in effort warnings. */
  taskClass?: string;
}

/** Result from a Claude completion request. */
export interface CompletionResult {
  /** The text response from Claude. */
  text: string;
  /** Token usage from the call, if available. */
  tokenUsage?: TokenUsage;
  /** Coverage of request accounting; absent on providers without provenance. */
  usageStatus?: "measured" | "unavailable" | "malformed" | "partial";
}

/**
 * Error classification for structured error handling. Why a call failed. `"network"`: the server could not be reached, or dropped
 * the connection, after the provider's own retries — transient, so retryable.
 */
export type ErrorReason = "auth" | "timeout" | "rate-limit" | "not-found" | "network" | "cli" | "unknown";

/** A classified error from a Claude call or CLI operation. */
export class ClaudeClientError extends Error {
  /** Spend retained even when completion fails. */
  tokenUsage?: TokenUsage;
  usageStatus?: CompletionResult["usageStatus"];
  readonly reason: ErrorReason;
  /** Whether this error is transient and the call could be retried. */
  readonly retryable: boolean;
  /**
   * When the server specifies a Retry-After delay (e.g. 429 responses),
   * this holds the parsed value in milliseconds. Consumers can use it
   * to display a countdown or decide whether to auto-retry.
   */
  readonly retryAfterMs?: number;

  constructor(message: string, reason: ErrorReason, retryable: boolean, retryAfterMs?: number) {
    super(message);
    this.name = "ClaudeClientError";
    this.reason = reason;
    this.retryable = retryable;
    if (retryAfterMs != null && retryAfterMs > 0) {
      this.retryAfterMs = retryAfterMs;
    }
  }
}

export const CLI_ERROR_CODES = {
  API_KEY_MISSING: "NDX_CLI_API_KEY_MISSING",
  AUTH_FAILED: "NDX_CLI_AUTH_FAILED",
  BUDGET_EXCEEDED: "NDX_CLI_BUDGET_EXCEEDED",
  CONCURRENCY_LIMIT: "NDX_CLI_CONCURRENCY_LIMIT",
  CONFIG_CHANGED_SINCE_RUN: "NDX_CLI_CONFIG_CHANGED_SINCE_RUN",
  CONFIG_NOT_FOUND: "NDX_CLI_CONFIG_NOT_FOUND",
  DIRECTORY_NOT_FOUND: "NDX_CLI_DIRECTORY_NOT_FOUND",
  EPIC_NOT_FOUND: "NDX_CLI_EPIC_NOT_FOUND",
  GENERIC: "NDX_CLI_GENERIC",
  INVALID_CONFIGURATION: "NDX_CLI_INVALID_CONFIGURATION",
  INVALID_PRD: "NDX_CLI_INVALID_PRD",
  INVALID_RUN_RECORD: "NDX_CLI_INVALID_RUN_RECORD",
  JSON_PARSE_FAILED: "NDX_CLI_JSON_PARSE_FAILED",
  LLM_CLI_NOT_FOUND: "NDX_CLI_LLM_CLI_NOT_FOUND",
  LLM_RATE_LIMITED: "NDX_CLI_LLM_RATE_LIMITED",
  LLM_SERVER_ERROR: "NDX_CLI_LLM_SERVER_ERROR",
  MEMORY_THRESHOLD: "NDX_CLI_MEMORY_THRESHOLD",
  NETWORK_ERROR: "NDX_CLI_NETWORK_ERROR",
  NOT_INITIALIZED: "NDX_CLI_NOT_INITIALIZED",
  PERMISSION_DENIED: "NDX_CLI_PERMISSION_DENIED",
  PRD_NOT_FOUND: "NDX_CLI_PRD_NOT_FOUND",
  RESOURCE_NOT_FOUND: "NDX_CLI_RESOURCE_NOT_FOUND",
  SOURCEVISION_MANIFEST_NOT_FOUND: "NDX_CLI_SOURCEVISION_MANIFEST_NOT_FOUND",
  TIMEOUT: "NDX_CLI_TIMEOUT",
  UNKNOWN_COMMAND: "NDX_CLI_UNKNOWN_COMMAND",
} as const;

export type CLIErrorCode = typeof CLI_ERROR_CODES[keyof typeof CLI_ERROR_CODES];

/**
 * Base CLI error class for domain packages.
 *
 * Extends {@link ClaudeClientError} with an optional user-facing suggestion,
 * providing a consistent error hierarchy across all n-dx packages. Domain
 * packages (rex, hench, sourcevision) extend this class for their CLI errors
 * instead of plain `Error`, enabling unified `instanceof` checks up the chain.
 */
export class CLIError extends ClaudeClientError {
  /** Actionable hint shown to the user (e.g. "Run 'n-dx init' ..."). */
  readonly suggestion?: string;
  /** Stable machine-readable code for cross-platform CLI failures. */
  readonly code: CLIErrorCode;

  constructor(
    message: string,
    suggestion?: string,
    code: CLIErrorCode = CLI_ERROR_CODES.GENERIC,
  ) {
    super(message, "cli", false);
    this.name = "CLIError";
    this.suggestion = suggestion;
    this.code = code;
  }
}

/**
 * Structured auth failure from an LLM provider preflight or runtime call.
 *
 * Thrown instead of a generic {@link ClaudeClientError} when a provider
 * returns a 401, 403, or authentication_error response. Carries provider
 * context so callers can surface targeted re-authentication guidance.
 *
 * Consumers can narrow to this type with `instanceof AuthFailureError` to
 * access the structured fields without breaking existing `reason === "auth"` checks.
 */
export class AuthFailureError extends ClaudeClientError {
  /** LLM vendor name (e.g. "claude", "google", "codex"). */
  readonly provider: string;
  /** HTTP status code from the failed request (401, 403), or null for CLI-based errors. */
  readonly httpStatus: number | null;
  /** Normalized, human-readable reason extracted from the provider payload. */
  readonly authReason: string;

  constructor(
    message: string,
    provider: string,
    httpStatus: number | null,
    authReason: string,
  ) {
    super(message, "auth", false);
    this.name = "AuthFailureError";
    this.provider = provider;
    this.httpStatus = httpStatus;
    this.authReason = authReason;
  }
}

/**
 * The unified Claude client interface.
 *
 * Both CLI and API providers implement this interface. Consumers don't need
 * to know which provider is active — they call `complete()` and get back
 * a consistent result.
 */
export interface ClaudeClient {
  /** Which authentication mode this client is using. */
  readonly mode: AuthMode;

  /**
   * Send a prompt to Claude and get a text response.
   *
   * @throws {ClaudeClientError} on classified failures (auth, timeout, rate-limit, etc.)
   */
  complete(request: CompletionRequest): Promise<CompletionResult>;
}
