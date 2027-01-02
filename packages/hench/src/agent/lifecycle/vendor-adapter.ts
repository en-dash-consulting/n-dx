/**
 * VendorAdapter interface and SpawnConfig type.
 *
 * Defines the contract that vendor-specific adapter modules (ClaudeCliAdapter,
 * CodexCliAdapter) must implement. This interface replaces the ad hoc
 * `dispatchVendorSpawn` switch in `cli-loop.ts` with a pluggable adapter
 * pattern.
 *
 * ## Contract areas
 *
 * 1. **SpawnConfig** — All data needed to spawn a vendor CLI process:
 *    binary path, arguments, environment, optional stdin, working directory.
 *
 * 2. **VendorAdapter** — Four-method interface that each vendor implements:
 *    - `buildSpawnConfig` — Translate a PromptEnvelope + policy into spawn args
 *    - `parseEvent` — Parse a single stdout/stderr line into a RuntimeEvent
 *    - `classifyError` — Map an error to the shared FailureCategory taxonomy
 *    - `vendor` / `parseMode` — Read-only identification properties
 *
 * ## Architectural role
 *
 * Lives in the execution layer (`hench/src/agent/lifecycle/`). Consumes
 * foundation-layer types from `@n-dx/llm-client` via `llm-gateway.ts`.
 * Consumed by `cli-loop.ts` for adapter-based dispatch.
 *
 * @see packages/llm-client/src/runtime-contract.ts — source of RuntimeEvent, FailureCategory, etc.
 * @see docs/architecture/phase2-vendor-normalization.md — design rationale
 */

import type { LLMVendor } from "../../prd/llm-gateway.js";
import type {
  PromptEnvelope,
  ExecutionPolicy,
  RuntimeEvent,
  FailureCategory,
} from "../../prd/llm-gateway.js";
import type { PermissionMode, RunPlanUsage } from "../../schema/index.js";

// ── SpawnConfig ──────────────────────────────────────────────────────────

/**
 * Configuration needed to spawn a vendor CLI subprocess.
 *
 * Captures everything `child_process.spawn()` needs in a vendor-neutral
 * shape. Each adapter's `buildSpawnConfig` method produces one of these.
 *
 * Design notes:
 * - `stdinContent` is `string | null` rather than `string | undefined`
 *   because the distinction is semantically meaningful:
 *   - `string` → write to stdin then close (Claude: pipe-based prompt delivery)
 *   - `null` → do not write to stdin; use `"ignore"` stdio (Codex: prompt in args)
 * - `env` is a plain record rather than `NodeJS.ProcessEnv` so the type
 *   is portable and doesn't depend on Node.js typings.
 */
export interface SpawnConfig {
  /** Bind a private scratch directory at spawn time. The caller owns cleanup. */
  readonly withScratchDir?: (dir: string) => SpawnConfig;
  /** Codex cumulative usage boundary, including inherited fork history. */
  readonly usageResumeSessionId?: string;
  /** Path to the vendor CLI binary (e.g. "claude", "codex", or absolute path). */
  readonly binary: string;

  /** CLI arguments passed to the spawned process. */
  readonly args: readonly string[];

  /** Environment variables for the spawned process. */
  readonly env: Readonly<Record<string, string | undefined>>;

  /**
   * Content to write to the process's stdin, or `null` if stdin is not used.
   *
   * - Claude: prompt text (and optionally system prompt on Windows) written to stdin
   * - Codex: combined SYSTEM+TASK prompt written to stdin; "-" is used as the
   *   positional arg so `codex exec -` reads from stdin. This avoids the
   *   cmd.exe newline-injection vector (BatBadBut / CVE-2024-24576 class) where
   *   a multi-line argv token is split at CR/LF regardless of quoting.
   */
  readonly stdinContent: string | null;

  /** Working directory for the spawned process. */
  readonly cwd: string;
}

// ── VendorSpawnOptions ───────────────────────────────────────────────────

/**
 * Per-spawn options accepted by every {@link VendorAdapter#buildSpawnConfig}.
 *
 * All fields are optional. Adapters must ignore options that don't apply to
 * their vendor (e.g. Codex ignores `permissionMode`).
 */
export interface VendorSpawnOptions {
  /** Model override (e.g. "claude-sonnet-4-6", "gpt-5-codex"). */
  readonly model?: string;
  /**
   * Permission posture for the spawned session.
   *
   * Currently only honored by the Claude CLI adapter, which forwards it as
   * `--permission-mode <value>`. Other adapters silently ignore it.
   */
  readonly permissionMode?: PermissionMode;
  /**
   * Effort level for the spawned session, already validated for this model.
   *
   * Claude forwards this as `--effort`; Codex as `model_reasoning_effort`,
   * after the caller validates the selected client catalog. Undefined means no
   * `llm.effort` rule matched, and the vendor picks its own default.
   */
  readonly effort?: string;
  /**
   * Resume an existing vendor session instead of starting a fresh one.
   *
   * Set by the adversarial review pass so the reviewer re-enters the session
   * that just executed the task and inherits its context — what was tried,
   * what was rejected, which files were read — rather than rediscovering it
   * from the diff alone.
   *
   * Honored by the Claude CLI adapter (`--resume <session-id>`) and the Codex
   * CLI adapter (`exec resume <session-id>`). Other adapters ignore it and
   * fall back to a fresh session.
   */
  readonly resumeSessionId?: string;
  /**
   * Fork the resumed session rather than continuing it, leaving the parent
   * transcript unmutated so it can be reused by later spawns.
   *
   * Set by the warm-parent session strategy, where one orientation session
   * is forked per task: every fork inherits the same byte-identical prefix,
   * which is both the cache-read win and the reason no task re-explores the
   * repo. Claude uses `--fork-session`; capability-gated Codex uses `exec fork`.
   * Both require {@link resumeSessionId}. Unsupported binaries use cold spawns.
   */
  readonly forkSession?: boolean;
  readonly codexForkSupported?: boolean;
  readonly codexOrientationFlags?: readonly string[];
  /**
   * Path to a file that becomes the spawned session's only source of MCP
   * servers, naming this run's project directory absolutely.
   *
   * Set by the run so the agent's rex writes PRD changes to the worktree the
   * run is executing in, rather than to whichever checkout an inherited
   * local-scope registration happens to pin.
   *
   * Only honored by the Claude CLI adapter (`--mcp-config <file>
   * --strict-mcp-config`). Other adapters ignore it and keep inheriting the
   * session's ambient registrations, so the run pre-flight still warns for
   * them.
   *
   * @see packages/hench/src/process/agent-mcp-config.ts — builds the file
   */
  readonly mcpConfigPath?: string;
  /**
   * Turn cap for the session (`hench.maxTurns`, as the run resolved it).
   *
   * Honoured natively only by an adapter whose {@link VendorAdapter.enforcesTurnCap}
   * is true (the Claude CLI's `--max-turns`). For any other adapter the spawn
   * counts agent steps from the event stream and terminates the process tree
   * when the cap is passed — see `spawnWithAdapter`'s `maxTurns`. Undefined or
   * 0 means no cap.
   */
  readonly maxTurns?: number;
  /**
   * The only built-in tools the session has, no MCP server and no settings
   * file: the quick review's fix session, which reads and edits and never
   * runs a command. A tool left out does not exist, so no allow rule can
   * grant it, and with no settings loaded no hook runs one either.
   *
   * Only honored by the Claude CLI adapter (`--tools`, `--strict-mcp-config`,
   * `--setting-sources` empty).
   * `codex exec` always has its shell; there the caller checks HEAD instead.
   */
  readonly onlyTools?: readonly string[];
}

// ── VendorAdapter ────────────────────────────────────────────────────────

/**
 * A tool call that handed work to the background — something whose result
 * arrives as a later notification, which a non-interactive session never
 * receives. See `agent/lifecycle/background-wait.ts`.
 */
export interface BackgroundWaitSignal {
  /** Tool name as the vendor reported it. */
  tool: string;
  /** What the call was waiting on, for the operator, in one line. */
  detail: string;
}

/**
 * Adapter interface for vendor-specific CLI execution.
 *
 * Each LLM vendor (Claude, Codex, future providers) implements this
 * interface to encapsulate:
 * - How a PromptEnvelope is compiled into CLI spawn arguments
 * - How stdout/stderr lines are parsed into normalized RuntimeEvents
 * - How errors are classified into the shared FailureCategory taxonomy
 *
 * The adapter pattern replaces the vendor-specific branching in
 * `cli-loop.ts`'s `dispatchVendorSpawn` function, making the vendor
 * surface pluggable and independently testable.
 */
export interface VendorAdapter {
  /** Which LLM vendor this adapter handles. */
  readonly vendor: LLMVendor;

  /**
   * Whether the run loop may resume a session it saw end unfinished — a work
   * session that ended waiting on a background command with its work
   * uncommitted, or a reviewer that ended waiting without writing its report.
   * Each is resumed once with {@link VendorSpawnOptions.resumeSessionId}.
   *
   * A capability of the adapter, not a check on the vendor's name, so
   * enabling it for another vendor is a change here rather than in the loop.
   * Deliberately separate from the transient-retry resume, which has its own
   * rule. Absent means false.
   */
  readonly resumesUnfinishedSessions?: boolean;

  /**
   * Whether the vendor CLI stops itself at {@link VendorSpawnOptions.maxTurns}
   * (the Claude CLI's `--max-turns`). When false or absent, the spawn enforces
   * the cap itself by counting agent steps — assistant messages and tool
   * calls — from the event stream and terminating the process tree. Codex
   * has no turn flag on `codex exec`, so it takes that path.
   */
  readonly enforcesTurnCap?: boolean;

  /**
   * Output parse mode identifier.
   *
   * Recorded in {@link RuntimeDiagnostics} for observability. Each vendor
   * uses a different output format:
   * - Claude: `"stream-json"` (newline-delimited JSON stream)
   * - Codex: `"json"` (JSONL events)
   */
  readonly parseMode: string;

  /**
   * Build the spawn configuration for a vendor CLI invocation.
   *
   * Translates the vendor-neutral PromptEnvelope and ExecutionPolicy
   * into the vendor-specific binary, arguments, environment, and stdin
   * content needed by `child_process.spawn()`.
   *
   * @param envelope - Structured prompt with named sections
   * @param policy - Execution policy (sandbox, approvals, allowed tools)
   * @param opts - Per-spawn options:
   *   - `model`: optional model override (e.g. "claude-sonnet-4-20250514", "gpt-5-codex")
   *   - `permissionMode`: optional Claude permission posture; only the
   *     Claude adapter honors it, other adapters ignore it.
   * @returns SpawnConfig ready for process creation
   */
  buildSpawnConfig(
    envelope: PromptEnvelope,
    policy: ExecutionPolicy,
    opts: VendorSpawnOptions,
  ): SpawnConfig;

  /**
   * Parse a single line of vendor CLI output into a RuntimeEvent.
   *
   * Called for each newline-delimited line from stdout (and potentially
   * stderr). Returns `null` for lines that don't represent a meaningful
   * event (e.g. progress indicators, empty lines).
   *
   * @param line - A single line from the CLI process output
   * @param turn - Current turn number (1-based, monotonically increasing)
   * @param metadata - Additional context for parsing. `textLimit` (a number,
   *   `Infinity` for none) is how much of a message's text an event keeps.
   * @returns A normalized RuntimeEvent, or `null` if the line is not an event
   */
  parseEvent(
    line: string,
    turn: number,
    metadata: Record<string, unknown>,
  ): RuntimeEvent | null;

  /**
   * Every event one output line carries, in order. Optional: an adapter whose
   * lines never hold more than one event leaves it out and the run loop uses
   * {@link parseEvent}. Claude implements it because one `user` line answers
   * several tool calls.
   */
  parseEvents?(
    line: string,
    turn: number,
    metadata: Record<string, unknown>,
  ): RuntimeEvent[];

  /**
   * Pull the vendor's session id out of one parsed JSONL line, or return
   * `undefined` when the line does not carry one.
   *
   * Vendors disagree on both the event and the key: the Claude CLI puts
   * `session_id` on many lines, while `codex exec --json` emits exactly one
   * `{"type":"thread.started","thread_id":"…"}`. Keeping that knowledge here
   * rather than in the run loop is what lets the loop stay vendor-neutral —
   * it records whatever the adapter reports and feeds it back as
   * {@link VendorSpawnOptions.resumeSessionId}.
   *
   * Optional: an adapter that omits it falls back to the loop's `session_id`
   * lookup, which is the Claude shape.
   *
   * @param rawJson - One already-parsed JSONL line from the vendor's stdout
   * @returns The session id, or `undefined` if this line has none
   */
  extractSessionId?(rawJson: unknown): string | undefined;

  /**
   * How much of the plan one parsed line says is used, at most once for each
   * window. Optional: an adapter whose vendor's stream never says omits it.
   */
  readPlanUsage?(rawJson: unknown): Array<Omit<RunPlanUsage, "recordedAt">>;

  /**
   * True for a raw line that ends the session's turn when the parser yields
   * no completion event for it: `codex exec --json` ends with
   * `{"type":"turn.completed",…}`, which carries usage and no text. Its last
   * assistant message is then the session's final reply.
   *
   * Optional: an adapter whose parser emits a `completion` event omits it.
   */
  endsTurn?(rawJson: unknown): boolean;

  /**
   * Recognise a tool call that hands work to the background, or return
   * `undefined` for one that does not.
   *
   * Which tools do that is vendor knowledge — the Claude CLI has Bash's
   * `run_in_background` plus `ScheduleWakeup` and `Monitor` — so it lives
   * here, and the run loop only records what the adapter reports.
   *
   * Optional: an adapter that omits it never reports a background wait.
   *
   * @param toolCall - The tool name and input from one `tool_use` event
   */
  /** Per-spawn structured stream state; inspected only after a successful exit. */
  createUnfinishedSessionTracker?(): {
    observe(rawJson: unknown): void;
    signal(): BackgroundWaitSignal | undefined;
  };

  detectBackgroundWait?(toolCall: {
    tool: string;
    input: Readonly<Record<string, unknown>> | undefined;
  }): BackgroundWaitSignal | undefined;

  /**
   * Classify an error into the shared failure taxonomy.
   *
   * Maps vendor-specific error objects, exit codes, and error messages
   * into the normalized {@link FailureCategory} so run evaluation and
   * PRD status updates work identically regardless of vendor.
   *
   * @param err - The error to classify (may be Error, string, or unknown)
   * @returns The appropriate FailureCategory
   */
  classifyError(err: unknown): FailureCategory;
}

/** The driver's parse options a {@link VendorAdapter.parseEvent} metadata object carries. */
export function parseOptions(metadata: Record<string, unknown> | undefined): { textLimit?: number } {
  return typeof metadata?.textLimit === "number" ? { textLimit: metadata.textLimit } : {};
}

/** Every event one output line carries: {@link VendorAdapter.parseEvents}, else {@link VendorAdapter.parseEvent}. */
export function parseLineEvents(
  adapter: VendorAdapter,
  line: string,
  turn: number,
  metadata: Record<string, unknown> = {},
): RuntimeEvent[] {
  if (adapter.parseEvents) return adapter.parseEvents(line, turn, metadata);
  const event = adapter.parseEvent(line, turn, metadata);
  return event ? [event] : [];
}
