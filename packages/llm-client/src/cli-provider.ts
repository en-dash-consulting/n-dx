/**
 * CLI provider — calls Claude via the `claude` CLI binary.
 *
 * One half of the dual provider architecture. The CLI provider spawns the
 * Claude Code CLI binary and parses its output (JSON or stream-json format).
 *
 * ## When this provider is selected
 *
 * - Explicitly via `createClient({ mode: "cli" })`
 * - As the automatic fallback when no API key is available
 *
 * ## Use cases
 *
 * - Local development where Claude Code is already installed
 * - Environments where the CLI handles authentication (OAuth, session tokens)
 * - When leveraging CLI-specific features (output formats, CLI flags)
 *
 * ## Error handling
 *
 * Stderr output is classified into error categories (auth, rate-limit, unknown)
 * with automatic retry on transient failures using exponential backoff with
 * a configurable maximum delay cap.
 *
 * @see {@link createClient} in `create-client.ts` for provider selection logic
 * @see {@link createApiClient} in `api-provider.ts` for the alternative provider
 */

import type {
  ClaudeClient,
  ClaudeClientOptions,
  CompletionRequest,
  CompletionResult,
  TokenUsage,
} from "./types.js";
import { ClaudeClientError } from "./types.js";
import { resolveCliPath } from "./config.js";
import { addTokenUsage, parseCliTokenUsage, parseStreamTokenUsage } from "./token-usage.js";
import { LLM_VENDOR, type LLMProvider, type ProviderInfo } from "./provider-interface.js";
import { diagnoseCliInvocation, diagnoseCliNotFound, spawnCli } from "./exec.js";
import { classifyAuthError, extractJsonErrorMessage } from "./llm-error-classifier.js";
import { resolveClaudeCliEffort } from "./claude-effort.js";
import { printRateLimitRetryLine } from "./progress-reporter.js";
import { CLI_RATE_LIMIT_PATTERN, CLI_TRANSIENT_PATTERNS } from "./rate-limit.js";
import { resolveVendorCliEnv } from "./child-env.js";
import { closeSoonAfterExit } from "./process-tree.js";
import { isLlmDebugEnabled } from "./output.js";

/** Regex patterns for stderr content indicating an auth error. */
const AUTH_PATTERNS = /auth|unauthorized|api.key|credential|login|not logged in/i;

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_DELAY_MS = 1000;
const DEFAULT_MAX_DELAY_MS = 10000;

/** Options specific to the CLI provider. */
export interface CliProviderOptions extends ClaudeClientOptions {
  /** Maximum number of retries for transient failures (default: 2). */
  maxRetries?: number;
  /** Base delay in ms for exponential backoff (default: 1000). */
  baseDelayMs?: number;
  /** Maximum delay in ms for backoff (default: 10000). */
  maxDelayMs?: number;
  /**
   * Called before each rate-limit retry sleep.
   * Receives the upcoming attempt number (1-based, so 2 = first retry),
   * the total attempt count, and the delay in milliseconds.
   * When omitted, a default message is written to stderr.
   */
  onRetry?: (attempt: number, maxAttempts: number, delayMs: number) => void;
}

/**
 * Classify an error message as retryable or not.
 */
function isTransientError(message: string): boolean {
  return CLI_TRANSIENT_PATTERNS.some((p) => p.test(message));
}

/**
 * Classify stderr content into a structured error reason.
 */
function classifyStderr(stderr: string): { reason: "auth" | "rate-limit" | "unknown"; retryable: boolean } {
  if (AUTH_PATTERNS.test(stderr)) {
    return { reason: "auth", retryable: false };
  }
  if (CLI_RATE_LIMIT_PATTERN.test(stderr)) {
    return { reason: "rate-limit", retryable: true };
  }
  return { reason: "unknown", retryable: isTransientError(stderr) };
}

/** Per-call spawn tracing — opt-in via NDX_DEBUG_LLM / NDX_DEBUG. */
function debugLog(message: string): void {
  if (isLlmDebugEnabled()) {
    process.stderr.write(`[ndx:llm:claude] ${message}\n`);
  }
}

/**
 * Spawn the Claude CLI once and collect the result. Whatever ends a started
 * call, its error carries the tokens that call's output reported, if any.
 */
function spawnOnce(
  cliBinary: string,
  request: CompletionRequest,
  env: NodeJS.ProcessEnv,
  cwd?: string,
): Promise<CompletionResult> {
  return new Promise((resolve, reject) => {
    if (request.signal?.aborted) {
      reject(new ClaudeClientError("claude call aborted before it started", "unknown", false));
      return;
    }
    const format = request.outputFormat ?? "json";
    // `--effort` only when an `llm.effort` rule matched and the model accepts
    // one. Omitted otherwise so Claude Code applies its own per-model default
    // rather than ours — see resolveClaudeCliEffort.
    const effort = resolveClaudeCliEffort(request.model, request.effort, request.taskClass);
    const args = [
      "-p", "-",
      "--output-format", format,
      "--model", request.model,
      ...(effort ? ["--effort", effort] : []),
      ...(request.cliFlags ?? []),
    ];

    const spawnStart = Date.now();
    debugLog(`spawn ${cliBinary} model=${request.model} promptBytes=${request.prompt.length}`);
    // Windows-safe spawn (GH #37/#68/#69): routes .cmd shims through cmd.exe
    // with a self-quoted verbatim command line instead of shell:true+args.
    const proc = spawnCli(cliBinary, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: request.env ?? env,
      cwd: request.cwd ?? cwd,
      searchPathOnly: true,
    });
    // The call settles on `close`, which a process claude left behind can hold back.
    closeSoonAfterExit(proc);
    proc.stdin!.on("error", () => {/* handled by proc error/close */});
    proc.stdin!.write(request.prompt);
    proc.stdin!.end();

    let stdout = "";
    let stderr = "";
    const parseOutput = format === "json" ? parseJsonOutput : parseStreamOutput;
    const fail = (error: ClaudeClientError) => {
      const { tokenUsage } = parseOutput(stdout);
      if (tokenUsage) error.tokenUsage = tokenUsage;
      reject(error);
    };

    // Per-call timeout — caps any single claude invocation so a genuinely
    // stuck process surfaces as a clear, actionable error instead of hanging
    // forever. Configurable via NDX_CLAUDE_PER_CALL_TIMEOUT_MS so users with
    // slower networks / larger prompts can extend it without code changes.
    // Defaults to 300s: zone-enrichment prompts ask for several KB of JSON
    // (1.5–2.5k output tokens), and Sonnet's time-to-first-token alone can be
    // 30–120s before generation even begins. With --output-format json the
    // CLI buffers the whole response, so a slow-but-legitimate completion
    // looks like "stdout=0B" until it finishes — a 120s cap killed many such
    // calls mid-generation. 300s lets them complete; the graceful-degradation
    // fallback in zone enrichment still keeps algorithmic names if one does
    // exceed the cap.
    // A caller's own limit (`request.timeoutMs`) replaces the default and is
    // final: the call is not retried past it.
    const envTimeout = Number(process.env.NDX_CLAUDE_PER_CALL_TIMEOUT_MS);
    const callerTimeout = request.timeoutMs !== undefined && request.timeoutMs > 0 ? request.timeoutMs : undefined;
    const PER_CALL_TIMEOUT_MS = callerTimeout ??
      (Number.isFinite(envTimeout) && envTimeout >= 10_000 ? envTimeout : 300_000);
    // Set when the caller's limit or signal ended the call, so close reports it.
    let stopped: ClaudeClientError | undefined;
    const kill = () => {
      proc.kill("SIGTERM");
      setTimeout(() => proc.kill("SIGKILL"), 2000).unref();
    };
    const killTimer = setTimeout(() => {
      if (callerTimeout !== undefined) {
        stopped = new ClaudeClientError(`claude call timed out after ${callerTimeout}ms`, "timeout", false);
        kill();
        return;
      }
      // Always log — a hung CLI being force-killed is an exceptional event,
      // not per-call noise.
      process.stderr.write(
        `[ndx:llm:claude] claude hung past ${PER_CALL_TIMEOUT_MS / 1000}s — killing (stdout=${stdout.length}B, stderr=${stderr.length}B)\n`,
      );
      kill();
    }, PER_CALL_TIMEOUT_MS);
    killTimer.unref();
    const onAbort = () => {
      stopped ??= new ClaudeClientError("claude call aborted", "unknown", false);
      kill();
    };
    request.signal?.addEventListener("abort", onAbort, { once: true });

    proc.stdout!.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    proc.stderr!.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    proc.on("close", () => {
      clearTimeout(killTimer);
      request.signal?.removeEventListener("abort", onAbort);
      debugLog(`claude exited in ${Date.now() - spawnStart}ms (stdout=${stdout.length}B, stderr=${stderr.length}B)`);
    });

    proc.on("error", (err) => {
      clearTimeout(killTimer);
      request.signal?.removeEventListener("abort", onAbort);
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        const diagnosis = diagnoseCliInvocation(cliBinary, "llm.claude.cli_path");
        fail(new ClaudeClientError(diagnosis.message, "not-found", false));
      } else {
        fail(new ClaudeClientError(err.message, "unknown", isTransientError(err.message)));
      }
    });

    proc.on("close", (code) => {
      if (stopped) {
        fail(stopped);
        return;
      }
      if (code === 0) {
        resolve(parseOutput(stdout));
        return;
      }

      // When claude exits non-zero it often writes the error payload to stdout
      // as a JSON envelope ({ is_error: true, api_error_status, result }), not
      // stderr. Fall back to that so classifyStderr can see the status code
      // and message and downstream logs show a real reason instead of "unknown".
      const stdoutError = extractStdoutError(stdout, format);
      const detail = stderr.trim() || stdoutError || `claude exited with code ${code}`;

      // On Windows the cmd.exe shim spawns fine but exits non-zero with a
      // "not recognized" / "cannot find the path" message when the binary is
      // missing — no ENOENT fires. diagnoseCliNotFound anchors to the binary
      // (and confirms via existsSync/PATH) so a generic error the CLI itself
      // printed isn't misclassified, and preserves the raw stderr detail.
      const notFoundMessage = diagnoseCliNotFound(detail, cliBinary, "llm.claude.cli_path");
      if (notFoundMessage) {
        fail(new ClaudeClientError(notFoundMessage, "not-found", false));
        return;
      }

      const classified = classifyStderr(detail);
      if (classified.reason === "auth") {
        const authErr = classifyAuthError(new Error(detail), LLM_VENDOR.CLAUDE);
        if (authErr) { fail(authErr); return; }
      }
      fail(new ClaudeClientError(detail, classified.reason, classified.retryable));
    });
  });
}

/**
 * Attempt to extract a human-readable error message from a raw result string
 * that may contain an embedded JSON error body (e.g. the Claude CLI emits the
 * Anthropic API error envelope inside the `result` field of its stdout JSON).
 *
 * Scans for the first valid JSON object and returns `error.message` when
 * present. Returns empty string when no extractable message is found so the
 * caller can fall back to the original text.
 */
function cleanResultMessage(text: string): string {
  if (!text) return "";
  // Fast-path: whole value is a JSON object.
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const inner = parsed.error as Record<string, unknown> | undefined;
      if (inner && typeof inner.message === "string") return inner.message;
      if (typeof parsed.message === "string") return parsed.message;
    } catch { /* not pure JSON — fall through */ }
  }
  // Slow-path: JSON blob embedded mid-string (e.g. "Error: {...}").
  return extractJsonErrorMessage(text);
}

/**
 * Extract a human-readable error detail from stdout when claude exits non-zero.
 * The CLI emits errors like rate-limits as a JSON envelope on stdout with
 * `is_error: true`, while stderr stays empty. Returns null if no such envelope
 * is present.
 */
function extractStdoutError(stdout: string, format: "json" | "stream-json"): string | null {
  const text = stdout.trim();
  if (!text) return null;

  const fromEnvelope = (obj: unknown): string | null => {
    if (!obj || typeof obj !== "object") return null;
    const env = obj as Record<string, unknown>;
    if (env.is_error !== true) return null;
    const status = typeof env.api_error_status === "number" ? `HTTP ${env.api_error_status}` : "";
    let message = typeof env.result === "string" ? env.result.trim() : "";
    // Strip raw JSON blobs that the provider embeds in the result field so
    // callers never see JSON in the thrown error message.
    if (message) {
      const clean = cleanResultMessage(message);
      if (clean) message = clean;
    }
    if (message && status) return `${message} (${status})`;
    return message || status || null;
  };

  if (format === "json") {
    try {
      return fromEnvelope(JSON.parse(text));
    } catch {
      return null;
    }
  }

  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const detail = fromEnvelope(JSON.parse(line));
      if (detail) return detail;
    } catch {
      // skip unparseable lines
    }
  }
  return null;
}

/**
 * Parse --output-format json output.
 *
 * Handles the shapes the Claude Code CLI has emitted in this mode:
 *   - Legacy single envelope: `{ result: "...", input_tokens, ... }`
 *   - Single result object: `{ type: "result", result: "...", usage: { input_tokens, ... } }`
 *   - Newer JSON array of stream events:
 *     `[{type:"system",...}, {type:"assistant",...}, {type:"result", result:"...", usage:{...}}]`
 *
 * For the array form, the assistant text lives in the `result` field of the
 * `{type:"result"}` event and tokens live in the same event's nested `usage`
 * object — `parseStreamTokenUsage` already handles that nesting.
 */
function parseJsonOutput(stdout: string): CompletionResult {
  try {
    const parsed = JSON.parse(stdout) as unknown;

    if (Array.isArray(parsed)) {
      for (const event of parsed) {
        if (
          event &&
          typeof event === "object" &&
          (event as Record<string, unknown>).type === "result"
        ) {
          const env = event as Record<string, unknown>;
          const text = typeof env.result === "string" ? env.result : stdout;
          const tokenUsage = parseStreamTokenUsage(env);
          return { text, tokenUsage };
        }
      }
      return { text: stdout };
    }

    // A single object: the legacy envelope with top-level token counts, or
    // the current CLI's result object, whose counts are nested under `usage`
    // (reading only the top level recorded every such call as 0 tokens).
    const envelope = parsed as Record<string, unknown>;
    const text = typeof envelope.result === "string" ? envelope.result : stdout;
    const tokenUsage = parseCliTokenUsage(envelope) ?? parseStreamTokenUsage(envelope);
    return { text, tokenUsage };
  } catch {
    return { text: stdout };
  }
}

/**
 * Parse --output-format stream-json: newline-delimited JSON events.
 * Looks for a { type: "result" } event.
 */
function parseStreamOutput(stdout: string): CompletionResult {
  let resultText = "";
  let tokenUsage: TokenUsage | undefined;

  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line) as Record<string, unknown>;
      if (obj.type === "result") {
        resultText = typeof obj.result === "string" ? obj.result : "";
        tokenUsage = parseStreamTokenUsage(obj);
      }
    } catch {
      // Skip unparseable lines
    }
  }

  return { text: resultText, tokenUsage };
}

/**
 * Create a CLI-based Claude client that implements both the legacy
 * {@link ClaudeClient} interface and the generic {@link LLMProvider} interface.
 *
 * Spawns the `claude` binary for each completion request, with automatic
 * retry on transient failures and exponential backoff.
 *
 * Note: The CLI provider does not implement `validateAuth()` because the
 * Claude CLI authenticates through a browser session that cannot be probed
 * programmatically without making a real completion request.
 */
export function createCliClient(options: CliProviderOptions): ClaudeClient & LLMProvider {
  const cliBinary = resolveCliPath(options.claudeConfig);
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const onRetry = options.onRetry ?? printRateLimitRetryLine;

  const info: ProviderInfo = {
    vendor: LLM_VENDOR.CLAUDE,
    mode: "cli",
    ...(options.claudeConfig.model ? { model: options.claudeConfig.model } : {}),
    capabilities: [],
  };

  return {
    // ── LLMProvider ──────────────────────────────────────────────────────
    info,

    // ── ClaudeClient (backward compat) ───────────────────────────────────
    mode: "cli",

    async complete(request: CompletionRequest): Promise<CompletionResult> {
      let lastError: Error | undefined;
      // The attempts are added up here and nowhere else: the result or error
      // that leaves this method carries the tokens of all of them, so a caller
      // counts it once and adds nothing for retries.
      let spent: TokenUsage | undefined;
      const withSpent = <T extends CompletionResult | ClaudeClientError>(outcome: T): T => {
        if (outcome.tokenUsage) spent = addTokenUsage(spent ?? { input: 0, output: 0 }, outcome.tokenUsage);
        if (spent) outcome.tokenUsage = spent;
        return outcome;
      };
      const env = resolveVendorCliEnv({ vendor: LLM_VENDOR.CLAUDE, claude: options.claudeConfig });

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          return withSpent(await spawnOnce(cliBinary, request, env, options.cwd));
        } catch (err) {
          lastError = withSpent(err as ClaudeClientError);

          // Don't retry non-retryable errors
          if (err instanceof ClaudeClientError && !err.retryable) {
            throw err;
          }

          // Don't retry on last attempt
          if (attempt < maxRetries) {
            const delay = Math.min(baseDelayMs * 2 ** attempt, maxDelayMs);

            // Surface a user-visible message for rate-limit retries so the
            // command doesn't appear hung. Other transient errors retry silently.
            if (err instanceof ClaudeClientError && err.reason === "rate-limit") {
              onRetry(attempt + 2, maxRetries + 1, delay);
            }

            await new Promise((r) => setTimeout(r, delay));
          }
        }
      }

      // When all retries are exhausted due to rate limiting, throw an
      // actionable error rather than re-surfacing the raw provider message.
      if (lastError instanceof ClaudeClientError && lastError.reason === "rate-limit") {
        const exhausted = new ClaudeClientError(
          `Claude rate limit exceeded — all ${maxRetries + 1} attempts failed. ` +
          "Wait a few minutes and try again, or reduce request frequency.",
          "rate-limit",
          false,
        );
        if (spent) exhausted.tokenUsage = spent;
        throw exhausted;
      }

      throw lastError;
    },
  };
}
