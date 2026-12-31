/**
 * Resumable multi-turn vendor CLI sessions.
 *
 * A {@link VendorSession} holds one conversation with the Claude or Codex CLI
 * across turns. Each turn is one CLI spawn: the first starts the session (or
 * resumes / forks an existing one by id), every later turn resumes the id the
 * previous turn reported. The id is the session's only state, so a session
 * outlives its process — store {@link VendorSession.sessionId} and
 * {@link resumeVendorSession} picks it up after a restart.
 *
 * Each turn's output is normalized into {@link RuntimeEvent}s, `token_usage`
 * included, delivered live through `onEvent` and returned with the turn.
 *
 * Vendor knowledge (argv, line parsing, session-id capture, usage) is the
 * driver's — see `vendor-session-driver.ts`. One-shot completion stays with
 * `createLLMClient`; this is the multi-turn surface beside it.
 *
 * @module llm-client/vendor-session
 */

import { resolveVendorCliEnv } from "./child-env.js";
import type { EnvPolicyConfig } from "./child-env.js";
import { diagnoseCliInvocation, diagnoseCliNotFound, spawnCli } from "./exec.js";
import { resolveCliPath } from "./config.js";
import { resolveCodexCliPath } from "./codex-cli-provider.js";
import type { LLMConfig } from "./llm-types.js";
import type { SpawnCliOptions } from "./exec.js";
import { terminateProcessTree } from "./process-tree.js";
import type { RuntimeEvent } from "./runtime-contract.js";
import { addTokenUsage } from "./token-usage.js";
import type { TokenUsage } from "./types.js";
import { UsageMessageFilter } from "./usage-dedup.js";
import type {
  ClaudeTurnFlags,
  CodexTurnFlags,
  SessionResume,
  SessionTurnSpawn,
  VendorSessionDriver,
} from "./vendor-session-driver.js";
import { vendorSessionDriver } from "./vendor-session-driver.js";

type ChildProcess = ReturnType<typeof spawnCli>;

/**
 * How long an interrupted CLI gets to exit on SIGTERM before it is killed.
 * An operator pressed Stop and waits on it, so this stays well under the 2 s
 * an interrupt is allowed — not the 5 s default a background run gets.
 */
export const INTERRUPT_GRACE_MS = 500;

/**
 * Budget for the process-table read that finds the CLI's children. Separate from
 * the grace: on a loaded host `ps` can outlast 500 ms, and an empty read leaves
 * the children running. It is only a ceiling; the read usually takes a few ms.
 */
export const INTERRUPT_SCAN_MS = 1000;

export type VendorSessionState = "idle" | "running" | "ended";

export interface VendorSessionOptions {
  /** `claude` or `codex`. Any other vendor has no resumable CLI session. */
  readonly vendor: string;
  /** Working directory every turn runs in. */
  readonly cwd: string;
  /** System prompt sent with each turn. */
  readonly systemPrompt?: string;
  /** Model override for every turn. */
  readonly model?: string;
  /** CLI binary override; otherwise uses llmConfig's vendor cli_path, then PATH. */
  readonly binary?: string;
  /**
   * Child environment. When omitted, the parent's is filtered through
   * {@link resolveVendorCliEnv} with {@link envPolicy} and {@link llmConfig};
   * the unfiltered `process.env` is never passed.
   */
  readonly env?: NodeJS.ProcessEnv;
  /** The project's `guard.env` policy, applied when {@link env} is omitted. */
  readonly envPolicy?: EnvPolicyConfig;
  /** Trusted LLM config supplying the vendor CLI path and, without {@link env}, authentication. */
  readonly llmConfig?: LLMConfig;
  /**
   * Named variables added to the child environment after it is resolved —
   * values the caller supplies itself (the Sidecar's broker headers), never
   * ones read from the parent. Widens nothing else: the env policy still
   * decides every inherited variable. A Codex caller that sets one should
   * also name it in `codex.hiddenEnv`, so the agent's commands read it empty.
   */
  readonly extraEnv?: Readonly<Record<string, string>>;
  readonly claude?: ClaudeTurnFlags;
  readonly codex?: CodexTurnFlags;
  /** Called with each event as it is parsed. */
  readonly onEvent?: (event: RuntimeEvent) => void;
  /** @internal Test seam; production uses `spawnCli`. */
  readonly spawn?: (binary: string, args: string[], opts: SpawnCliOptions) => ChildProcess;
}

export interface ResumeVendorSessionOptions extends VendorSessionOptions {
  /**
   * Branch the session on the first turn instead of continuing it, leaving
   * the original transcript as it was. Claude only.
   */
  readonly fork?: boolean;
}

export type SessionTurnStatus = "completed" | "failed" | "interrupted";

export interface SessionTurnResult {
  /** 1-based turn number within this session object. */
  readonly turn: number;
  readonly status: SessionTurnStatus;
  /** The id the next turn resumes; undefined if the CLI never reported one. */
  readonly sessionId?: string;
  /** Every event the turn produced, in order. */
  readonly events: readonly RuntimeEvent[];
  /** Sum of the turn's `token_usage` events. */
  readonly tokenUsage: TokenUsage;
  /** Completion summary, else the last assistant text. */
  readonly text?: string;
  readonly error?: string;
  readonly exitCode: number | null;
}

export interface VendorSession {
  readonly vendor: string;
  /** The id the next turn resumes, once there is one. */
  readonly sessionId: string | undefined;
  readonly state: VendorSessionState;
  /** Turns sent so far. */
  readonly turns: number;
  /** Run one turn. Rejects while another turn runs or after {@link end}. */
  sendTurn(prompt: string): Promise<SessionTurnResult>;
  /** Stop the running turn, if any; the session stays usable. */
  interrupt(): Promise<void>;
  /** Stop any running turn and refuse further turns. Idempotent. */
  end(): Promise<void>;
}

function requireDriver(vendor: string): VendorSessionDriver {
  const driver = vendorSessionDriver(vendor);
  if (!driver) {
    throw new Error(`No resumable CLI session for vendor "${vendor}" (supported: claude, codex)`);
  }
  return driver;
}

/** Start a new session. Nothing is spawned until the first {@link VendorSession.sendTurn}. */
export function startVendorSession(opts: VendorSessionOptions): VendorSession {
  return createSession(requireDriver(opts.vendor), opts, undefined);
}

/**
 * Continue a session by its vendor id — after a restart, or to branch a
 * shared parent with `fork`.
 */
export function resumeVendorSession(
  sessionId: string,
  opts: ResumeVendorSessionOptions,
): VendorSession {
  const driver = requireDriver(opts.vendor);
  if (!sessionId) throw new Error("resumeVendorSession needs a session id");
  if (opts.fork && !driver.canFork && !driver.probeFork) {
    throw new Error(`The ${driver.vendor} CLI cannot fork a session`);
  }
  return createSession(driver, opts, { sessionId, fork: opts.fork || undefined });
}

function createSession(
  driver: VendorSessionDriver,
  opts: VendorSessionOptions,
  initial: SessionResume | undefined,
): VendorSession {
  const spawnImpl = opts.spawn ?? spawnCli;
  const binary = opts.binary ?? (driver.vendor === "codex"
    ? resolveCodexCliPath(opts.llmConfig?.codex)
    : resolveCliPath(opts.llmConfig?.claude ?? {}));
  const cliPathKey = `llm.${driver.vendor}.cli_path`;
  const baseEnv = opts.env
    ?? resolveVendorCliEnv({ ...opts.llmConfig, vendor: driver.vendor }, opts.envPolicy);
  const env = opts.extraEnv ? { ...baseEnv, ...opts.extraEnv } : baseEnv;
  let pending: SessionResume | undefined = initial;
  let sessionId: string | undefined = initial?.sessionId;
  let state: VendorSessionState = "idle";
  let turns = 0;
  let child: ChildProcess | undefined;
  let interrupted = false;

  async function stopChild(): Promise<void> {
    if (!child) return;
    interrupted = true;
    await terminateProcessTree(child, {
      forceKillTimeoutMs: INTERRUPT_GRACE_MS,
      scanTimeoutMs: INTERRUPT_SCAN_MS,
    });
  }

  /** The next turn's spawn. A throw (from `codex.turnConfigFlags`) refuses the turn before anything runs. */
  function turnSpawn(prompt: string): SessionTurnSpawn {
    const resume: SessionResume | undefined = pending ?? (sessionId ? { sessionId } : undefined);
    const capability = resume?.fork && driver.probeFork ? driver.probeFork(binary, env, opts.cwd) : undefined;
    if (capability && !capability.supported) throw new Error(capability.reason);
    return driver.turnSpawn({
      systemPrompt: opts.systemPrompt ?? "",
      prompt,
      model: opts.model,
      resume,
      claude: opts.claude,
      codex: { ...opts.codex, forkSupported: capability?.supported },
    });
  }

  function runTurn(spawnSpec: SessionTurnSpawn, turn: number): Promise<SessionTurnResult> {
    return new Promise((resolve) => {
      const events: RuntimeEvent[] = [];
      // One filter per turn: each turn is its own CLI process, and Claude's
      // `result` line totals that process only. A turn stopped before its
      // `result` line must not leave its messages to be subtracted from the next.
      const usageFilter = new UsageMessageFilter();
      let tokenUsage: TokenUsage = { input: 0, output: 0 };
      let turnSessionId: string | undefined;
      let completion: string | undefined;
      let lastAssistant: string | undefined;
      let failure: string | undefined;
      let spawnError: string | undefined;
      let stderr = "";
      let buffer = "";
      let settled = false;
      // The kill started when a fork reports its parent's id. The turn settles
      // only after it, so it cannot outlive sendTurn.
      let identityKill: Promise<unknown> | undefined;

      const emit = (event: RuntimeEvent): void => {
        events.push(event);
        if (event.type === "token_usage" && event.tokenUsage) {
          tokenUsage = addTokenUsage(tokenUsage, event.tokenUsage);
        } else if (event.type === "completion" && event.completionSummary) {
          completion = event.completionSummary;
        } else if (event.type === "assistant" && event.text) {
          lastAssistant = event.text;
        } else if (event.type === "failure" && event.failure) {
          failure = event.failure.message;
        }
        opts.onEvent?.(event);
      };

      const processLine = (line: string): void => {
        if (!line.trim()) return;
        // The whole reply: a conversation shows it, where hench's run
        // records keep the driver's 500-character summary.
        for (const event of driver.parseLineEvents(line, turn, { textLimit: Infinity })) emit(event);
        let raw: unknown;
        try {
          raw = JSON.parse(line);
        } catch {
          return; // not JSON: no session id or usage to read
        }
        // First id of the turn wins, so a late payload cannot redirect the
        // next resume.
        if (!turnSessionId) {
          const id = driver.extractSessionId(raw);
          if (id && pending?.fork && id === pending.sessionId) {
            failure = "Fork did not report a distinct child session id";
            if (child && !identityKill) {
              // Best effort, like every interrupt here: the turn has already
              // failed, and a kill that threw, synchronously or not, has
              // nothing to add to it beyond not hanging the turn.
              const target = child;
              identityKill = Promise.resolve()
                .then(() => terminateProcessTree(target, {
                  forceKillTimeoutMs: INTERRUPT_GRACE_MS, scanTimeoutMs: INTERRUPT_SCAN_MS,
                }))
                .catch(() => undefined);
            }
            return;
          }
          turnSessionId = id;
        }
        const usage = driver.usageEvent(raw, turn, usageFilter);
        if (usage) emit(usage);
      };

      const proc = spawnImpl(binary, spawnSpec.args, {
        cwd: opts.cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      child = proc;

      proc.stdin?.on("error", () => {
        // The CLI exited before reading its prompt; `close` reports why.
      });
      proc.stdin?.end(spawnSpec.stdin, "utf-8");

      // Decode as a stream: a pipe chunk can end inside a multi-byte
      // character, and decoding chunks one by one would corrupt it.
      proc.stdout?.setEncoding("utf8");
      proc.stdout?.on("data", (chunk: string) => {
        buffer += chunk;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) processLine(line);
      });
      proc.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });

      const finish = (exitCode: number | null): void => {
        if (settled) return;
        settled = true;
        child = undefined;
        if (buffer.trim()) processLine(buffer);
        buffer = "";

        if (pending?.fork && (!turnSessionId || turnSessionId === pending.sessionId)) {
          if (!failure && !spawnError && exitCode === 0) {
            failure = "Fork did not report a distinct child session id";
          }
          turnSessionId = undefined;
        }
        if (turnSessionId) {
          sessionId = turnSessionId;
          pending = undefined;
        } else if (!pending?.fork) {
          // A plain resume that reported nothing still continues the same id.
          pending = undefined;
        }

        const status: SessionTurnStatus = interrupted
          ? "interrupted"
          : spawnError || failure || exitCode !== 0
            ? "failed"
            : "completed";
        const error = status === "failed"
          ? spawnError ?? failure ??
            (diagnoseCliNotFound(stderr.trim(), binary, cliPathKey)
              ?? (stderr.trim() || `${driver.vendor} exited with code ${exitCode}`))
          : undefined;

        const result: SessionTurnResult = {
          turn,
          status,
          sessionId: pending?.fork ? undefined : sessionId,
          events,
          tokenUsage,
          text: completion ?? lastAssistant,
          error,
          exitCode,
        };
        if (identityKill) void identityKill.then(() => resolve(result));
        else resolve(result);
      };

      proc.on("error", (err) => {
        spawnError = (err as NodeJS.ErrnoException).code === "ENOENT"
          ? `${driver.vendor} CLI not found: ${diagnoseCliInvocation(binary, cliPathKey).message}`
          : err.message;
        finish(null);
      });
      proc.on("close", (code) => finish(code));
    });
  }

  return {
    vendor: driver.vendor,
    get sessionId() {
      return sessionId;
    },
    get state() {
      return state;
    },
    get turns() {
      return turns;
    },

    async sendTurn(prompt: string): Promise<SessionTurnResult> {
      if (state === "ended") throw new Error("Session has ended");
      if (state === "running") throw new Error("A turn is already running in this session");
      state = "running";
      interrupted = false;
      try {
        const spawnSpec = turnSpawn(prompt);
        turns += 1;
        return await runTurn(spawnSpec, turns);
      } finally {
        if (state === "running") state = "idle";
      }
    },

    async interrupt(): Promise<void> {
      await stopChild();
    },

    async end(): Promise<void> {
      if (state === "ended") return;
      state = "ended";
      await stopChild();
    },
  };
}
