/**
 * The dashboard server's Sidecar session registry.
 *
 * A Sidecar session is a conversation with a vendor CLI held across turns.
 * Each turn is one CLI spawn that resumes the vendor's own session id (see
 * `startVendorSession` in `@n-dx/llm-client`), so the only state that must
 * outlive the server is that id. The registry keeps it, with the session's
 * name, vendor, model, lens, turn count, tokens and transcript cursor, in
 * `<henchDir>/sidecar/index.json`, and each session's transcript as JSONL
 * frames beside it (`<id>.jsonl`). A restarted server reads the index and the
 * next turn resumes the stored id.
 *
 * **No idle processes, so idling is forgetting.** A session idle longer than
 * the TTL (default 2 h) loses its resume id; the record and transcript stay,
 * and its next turn starts a fresh vendor session. There is no timer: reads
 * (`list`, `get`) apply the TTL in memory and never write, so a GET stays
 * read-only; the writing paths (`sendTurn`) persist the forgetting.
 *
 * **Machine-local.** The directory carries its own `.gitignore` (`*`), so a
 * project with no ignore line for it still never commits a transcript.
 *
 * Sessions are keyed by `(scope, worktree, id)`: `worktree` is the checkout a
 * session runs in, `scope` is `worktree` or `hub`. The hub session's registry
 * is `<ndx home>/hub/sidecar/` and runs in that directory, in no checkout
 * ({@link createHubSidecarRegistry}).
 */

import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { addTokenUsage, agentPromptSection, isLLMVendor, resolveLayout, resumeVendorSession, startVendorSession } from "@n-dx/llm-client";
import type {
  RuntimeEvent,
  SessionTurnResult,
  SessionTurnStatus,
  TokenUsage,
  VendorSession,
  VendorSessionOptions,
} from "@n-dx/llm-client";
import { writeRunFileAtomic } from "../run-end.js";
import { errorMessage } from "../response-utils.js";
import {
  CHECKPOINT_PROMPT,
  COLD_EXCHANGES,
  composeColdPrompt,
  composeOpeningPrompt,
  contextTokens,
  type Exchange,
  type SidecarScope,
} from "./context-refresh.js";
import { dropPartialTail, renderLedger, type LedgerEntry } from "./ledger.js";
import type { PacketTarget } from "./packet-builders.js";
import { resolveSidecarSessionEnv } from "./session-env.js";
import { ensureSidecarDir } from "./sidecar-dir.js";
import { admitCodexHub, hubCodexSnapshotPath } from "./hub-codex.js";
import { readSidecarCodexProvider, sidecarProviderConnection, protectProviderSession, providerEvent, type SidecarCodexProvider } from "./codex-provider.js";
import {
  candidateCodexHubSpawn,
  hubVendorRefusal,
  sidecarCodexSpawn,
  sidecarSpawnFlags,
  strayMcpServer,
  strayMcpStopReason,
  writeBrokerMcpConfig,
  type SidecarBrokerEndpoint,
} from "./spawn-policy.js";

/** Idle time after which a session forgets its resume id. */
export const DEFAULT_SIDECAR_TTL_MS = 2 * 60 * 60 * 1000;

export type { SidecarScope };

export interface SidecarSessionRecord {
  id: string;
  scope: SidecarScope;
  /** Absolute path of the checkout the session runs in. */
  worktree: string;
  name: string;
  vendor: string;
  model?: string;
  /** Non-secret selection persisted so a removed custom config cannot resume on OpenAI. */
  codexProvider?: string;
  lens?: string;
  /** What the lens is pointed at (an item id, display id or alias); absent means no target. */
  target?: PacketTarget;
  /**
   * The next turn carries the packet and the ledger even though it resumes:
   * the lens or target changed, the hub handed the session off, or the turn
   * that carried them did not complete. A turn that opens a vendor session
   * always carries them.
   */
  packetDue?: true;
  /** Vendor session id the next turn resumes; absent before the first turn and after the TTL. */
  resumeId?: string;
  /** Sequence number of the last transcript frame. */
  cursor: number;
  turns: number;
  tokens: TokenUsage;
  createdAt: string;
  lastActivityAt: string;
  endedAt?: string;
  /**
   * Set when a turn ended above the context ceiling, or checkpoint setup
   * failed: the next turn starts cold. An unreadable ceiling is omitted.
   * Cleared once that turn completes.
   */
  refresh?: { contextTokens: number; ceiling?: number };
  /**
   * How the last finished turn ended, kept so a reload or a second tab still
   * shows a signed-out vendor CLI. Cleared when the next turn starts.
   */
  lastTurn?: SidecarTurnOutcome;
}

/** The outcome of a finished turn, as the drawer reads it. */
export interface SidecarTurnOutcome {
  status: string;
  error?: string;
  /** The failure was the vendor CLI's sign-in error. */
  signedOut?: true;
}

/** One transcript line. */
export type SidecarFrame =
  | { seq: number; at: string; type: "user"; text: string }
  /** `checkpoint` marks an event of the ledger-writing turn, which is not part of the conversation. */
  | { seq: number; at: string; type: "event"; event: RuntimeEvent; checkpoint?: true }
  /** A cold session began: the context was refreshed, carrying `notes` ledger entries. */
  | { seq: number; at: string; type: "context-refreshed"; notes: number; contextTokens: number };

export interface CreateSidecarSessionInput {
  scope: SidecarScope;
  worktree: string;
  vendor: string;
  model?: string;
  name?: string;
  lens?: string;
  target?: PacketTarget;
}

/** The fields {@link SidecarSessionRegistry.update} can change. */
export interface UpdateSidecarSessionInput {
  name?: string;
  lens?: string;
  target?: PacketTarget;
}

/** Session options the registry does not own: env policy, LLM config, binary. */
type SidecarConnectionOptions = Omit<VendorSessionOptions, "vendor" | "cwd"> & { provider?: SidecarCodexProvider };
export type SidecarSessionConnect = (
  record: SidecarSessionRecord,
) => SidecarConnectionOptions | Promise<SidecarConnectionOptions>;

/** What a session needs to checkpoint at its context ceiling and start cold. */
export interface SidecarContextOptions {
  /** Tokens of context above which a turn checkpoints. */
  ceiling: (record: SidecarSessionRecord) => number;
  /** The session's ledger, oldest first. A turn carrying the packet carries it too. */
  ledger: (record: SidecarSessionRecord) => LedgerEntry[];
  /** What the checkpoint turn asks; defaults to a worktree session's {@link CHECKPOINT_PROMPT}. */
  checkpointPrompt?: string;
  /** The lens packet rebuilt fresh; `undefined` for a lens that sends none. */
  packet?: (record: SidecarSessionRecord, signal: AbortSignal) => Promise<string | undefined>;
  /**
   * Every turn carries a freshly built packet, not only one that opens a
   * vendor session or follows a lens change. The hub session's snapshot
   * describes a machine that moves between turns.
   */
  packetEveryTurn?: boolean;
  /**
   * Called once a turn that carried a packet completes, so state the packet's
   * build only proposed (the hub snapshot's fingerprints) is committed for
   * what the model actually received. A failed or stopped turn never calls it.
   */
  packetDelivered?: (record: SidecarSessionRecord) => void;
}

/** What one finished turn spent, checkpoint included. */
export interface SidecarTurnSpend {
  /** The session as the turn started, so a lens changed mid-turn is not credited with its spend. */
  record: SidecarSessionRecord;
  status: SessionTurnStatus;
  tokens: TokenUsage;
}

export interface SidecarRegistryOptions {
  /** Called once per finished turn, after its tokens are added to the session. */
  onTurnSpend?: (spend: SidecarTurnSpend) => void;
  /** Directory holding `index.json` and the transcripts. */
  dir: string;
  /** Per-session options; called each time a vendor session is opened. */
  connect: SidecarSessionConnect;
  /** Without it a session never checkpoints. */
  context?: SidecarContextOptions;
  /** The idle window in ms, or a function read each time it applies, so a saved change takes effect at once. */
  ttlMs?: number | (() => number);
  now?: () => number;
}

interface IndexFile {
  schema: typeof INDEX_SCHEMA;
  sessions: SidecarSessionRecord[];
}

export interface WorktreeSidecarRegistryOptions extends Pick<SidecarRegistryOptions, "ttlMs" | "now" | "context" | "onTurnSpend"> {
  /** Where a session reaches the `ndx-sidecar` broker; absent gives it no MCP server at all. */
  broker?: (sessionId: string) => SidecarBrokerEndpoint | undefined;
}

/** The directory holding a worktree's Sidecar index, transcripts, cards and allow-list. */
export function worktreeSidecarDir(projectDir: string): string {
  return join(resolveLayout(projectDir).henchDir, "sidecar");
}

/**
 * The worktree-scope registry for `projectDir`: `<henchDir>/sidecar/`, each
 * session's vendor CLI given the project's guard.env-filtered environment
 * (never the server's full `process.env`) — see `session-env.ts` — and spawned
 * read-only with the broker as its only MCP server — see `spawn-policy.ts`.
 */
export function createWorktreeSidecarRegistry(
  projectDir: string,
  opts: WorktreeSidecarRegistryOptions = {},
): SidecarSessionRegistry {
  const { broker, ...rest } = opts;
  const dir = worktreeSidecarDir(projectDir);
  return new SidecarSessionRegistry({ ...rest, dir, connect: sidecarSessionConnect(dir, broker, undefined, rest.ttlMs) });
}

/**
 * What every Sidecar session's vendor CLI is opened with: the filtered
 * environment, the read-only spawn flags for the session's scope and the
 * broker as its only MCP server.
 *
 * Claude reads the broker from a fresh MCP config file. Codex gets it through
 * `-c` flags, its headers through variables set in its child environment
 * only; its MCP config file names no server, so the broker credential is
 * written nowhere a Codex session reads.
 *
 * @param envDir The project whose env policy and LLM config the session
 *   takes; defaults to the session's own checkout. A hub session runs in no
 *   checkout, so it takes its host project's.
 * @param idleMs The session idle window, which bounds how long a Codex broker
 *   call may wait on its card. Read on every connect, so a saved change
 *   applies to the next session opened.
 */
export function sidecarSessionConnect(
  dir: string,
  broker?: WorktreeSidecarRegistryOptions["broker"],
  envDir?: string,
  idleMs: SidecarRegistryOptions["ttlMs"] = DEFAULT_SIDECAR_TTL_MS,
): SidecarSessionConnect {
  const admitted = new Map<string, { identity: string; spawn: ReturnType<typeof candidateCodexHubSpawn> }>();
  return async (record) => {
    // Checked again here, past the create route: a hand-edited index must not open a hub session on a vendor that can read repositories.
    const hubCodex = record.scope === "hub" && record.vendor === "codex";
    const refusal = record.scope === "hub" && !hubCodex ? hubVendorRefusal(record.vendor) : null;
    if (refusal) throw new Error(refusal);
    const endpoint = broker?.(record.id);
    const isCodex = record.vendor === "codex";
    // The operator's agent prompt file, as every hench run gets it; a hub
    // session takes its host project's. Read per connect, so an edit applies
    // to the next session opened. Absent or empty: no system prompt at all.
    const agentPrompt = agentPromptSection(envDir ?? record.worktree).text;
    if (hubCodex) {
      if (!endpoint || !envDir || record.worktree !== dir) throw new Error("Codex hub requires its host, broker and dedicated workspace");
      const settings = await admitCodexHub(envDir);
      const previous = admitted.get(record.id);
      if (previous && previous.identity !== settings.identity) throw new Error("Codex hub executable identity changed; end the session before selecting another executable");
      previous?.spawn.codex.turnConfigFlags?.();
      const profile = candidateCodexHubSpawn(endpoint, typeof idleMs === "function" ? idleMs() : idleMs, {
        cwd: dir, snapshot: hubCodexSnapshotPath(dir, record.id), repositories: [envDir],
        version: settings.version, platform: process.platform,
      });
      const spawn = {
        ...profile,
        codex: { ...profile.codex, turnConfigFlags: () => {
          settings.check();
          return profile.codex.turnConfigFlags?.() ?? [];
        } },
      };
      if (!previous) admitted.set(record.id, { identity: settings.identity, spawn: profile });
      return { ...sidecarProviderConnection(settings, spawn, record.worktree, record.scope, record.model), ...(agentPrompt && { systemPrompt: agentPrompt }) };
    }
    const codex = sidecarCodexSpawn(isCodex ? endpoint : undefined, typeof idleMs === "function" ? idleMs() : idleMs, record.worktree);
    const settings = await resolveSidecarSessionEnv(envDir ?? record.worktree);
    if (isCodex) {
      writeBrokerMcpConfig(dir, record.id);
      return { ...sidecarProviderConnection(settings, codex, record.worktree, record.scope, record.model), ...(agentPrompt && { systemPrompt: agentPrompt }) };
    }
    return {
      ...settings,
      ...(agentPrompt && { systemPrompt: agentPrompt }),
      ...sidecarSpawnFlags(writeBrokerMcpConfig(dir, record.id, endpoint), record.scope, codex.codex),
    };
  };
}

export interface HubSidecarRegistryOptions extends WorktreeSidecarRegistryOptions {
  /** `<ndx home>/hub/sidecar/`: the index, transcripts, ledger and cards, and the session's working directory. */
  dir: string;
  /** The host project: its env policy and LLM config are the session's. */
  hostProjectDir: string;
}

/**
 * The hub-scope registry: sessions under `<ndx home>/hub/sidecar/`, each
 * vendor CLI spawned with no built-in tool and the broker as its only MCP
 * server, in that directory rather than any repository.
 */
export function createHubSidecarRegistry(opts: HubSidecarRegistryOptions): SidecarSessionRegistry {
  const { broker, dir, hostProjectDir, ...rest } = opts;
  return new SidecarSessionRegistry({ ...rest, dir, connect: sidecarSessionConnect(dir, broker, hostProjectDir, rest.ttlMs) });
}

/** How a Sidecar turn ended, and whether its answer reached the operator. */
export interface SidecarTurnResult extends SessionTurnResult {
  /**
   * The turn's own answer completed, so the agent read everything its prompt
   * carried — even when a checkpoint after it was stopped or failed, which
   * changes `status` but not what the agent already saw.
   */
  delivered: boolean;
}

/** Stops a turn that reaches an MCP server other than the broker; see `SidecarSessionRegistry.mcpGuard`. */
interface McpGuard {
  /** True once the guard has stopped the turn. */
  readonly fired: boolean;
  observe(event: RuntimeEvent): void;
  /** The result as the operator should see it: failed with the reason once the guard has fired. */
  settle(result: SessionTurnResult): SessionTurnResult;
}

/** An open vendor session, and where its running turn's events go. */
interface LiveSession {
  session: VendorSession;
  sink?: (event: RuntimeEvent) => void;
}

const INDEX_SCHEMA = "ndx/sidecar-index/v1";
const INDEX_NAME = "index";

function isRecord(value: unknown): value is SidecarSessionRecord {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return typeof r.id === "string" && /^[\w-]+$/.test(r.id)
    && (r.scope === "worktree" || r.scope === "hub")
    && typeof r.worktree === "string" && typeof r.vendor === "string"
    && typeof r.lastActivityAt === "string";
}

/**
 * Every registry this process made, weakly held, so the turns in flight
 * across all of them can be counted without any one owner keeping a list.
 */
const instances = new Set<WeakRef<SidecarSessionRegistry>>();

/**
 * Sidecar turns in progress in this process, by scope: a project's own
 * sessions (`worktree`) and the hub-scope session this server hosts
 * (`hub`). Replacing the hub stops this server, which would cut those turns
 * off, so `ndx start` waits for them (`GET /api/live-work`).
 */
export function sidecarTurnsInFlight(): { worktree: number; hub: number } {
  const counts = { worktree: 0, hub: 0 };
  for (const ref of instances) {
    const registry = ref.deref();
    if (!registry) {
      instances.delete(ref);
      continue;
    }
    for (const scope of registry.turnScopes()) counts[scope]++;
  }
  return counts;
}

export class SidecarSessionRegistry {
  private readonly dir: string;
  private readonly connect: SidecarSessionConnect;
  private readonly ttl: () => number;
  private readonly now: () => number;
  private readonly context?: SidecarContextOptions;
  private readonly onTurnSpend?: (spend: SidecarTurnSpend) => void;
  /** Sessions with a turn in progress, from the moment `sendTurn` is called until it settles. */
  private readonly turnOpen = new Set<string>();
  /** Open turns the operator stopped before their vendor call began (a cold turn building its packet). */
  private readonly stopRequested = new Set<string>();
  /** One per running turn; a stop or an end aborts it, so a packet still building stops its reads. */
  private readonly turnAborts = new Map<string, AbortController>();
  /** Callers of {@link whenIdle}, woken whenever a turn settles. */
  private idleWaiters: Array<() => void> = [];
  private readonly records = new Map<string, SidecarSessionRecord>();
  private readonly live = new Map<string, LiveSession>();
  /** Sessions whose cursor has been checked against the transcript; see {@link reconcileCursor}. */
  private readonly reconciled = new Set<string>();

  constructor(opts: SidecarRegistryOptions) {
    this.dir = opts.dir;
    this.connect = opts.connect;
    const ttl = opts.ttlMs ?? DEFAULT_SIDECAR_TTL_MS;
    this.ttl = typeof ttl === "function" ? ttl : () => ttl;
    this.now = opts.now ?? Date.now;
    this.context = opts.context;
    this.onTurnSpend = opts.onTurnSpend;
    for (const record of this.readIndex()) this.records.set(record.id, record);
    instances.add(new WeakRef(this));
  }

  /** The scope of each session with a turn in progress. */
  turnScopes(): SidecarScope[] {
    return [...this.turnOpen].map((id) => this.records.get(id)?.scope ?? "worktree");
  }

  create(input: CreateSidecarSessionInput): SidecarSessionRecord {
    const at = this.iso();
    const record: SidecarSessionRecord = {
      id: randomUUID(),
      scope: input.scope,
      worktree: input.worktree,
      name: input.name ?? "Sidecar",
      vendor: input.vendor,
      ...(input.vendor === "codex" && { codexProvider: readSidecarCodexProvider().provider }),
      ...(input.model && { model: input.model }),
      ...(input.lens && { lens: input.lens }),
      ...(input.target && { target: { ...input.target } }),
      cursor: 0,
      turns: 0,
      tokens: { input: 0, output: 0 },
      createdAt: at,
      lastActivityAt: at,
    };
    this.records.set(record.id, record);
    this.persist();
    return { ...record };
  }

  /**
   * Rename a session, point it at another lens or target, or both. A new lens
   * or target makes the next turn carry its packet, even one made mid-turn.
   * Returns undefined for an unknown session.
   */
  update(id: string, input: UpdateSidecarSessionInput): SidecarSessionRecord | undefined {
    const record = this.records.get(id);
    if (!record) return undefined;
    if (input.name !== undefined) record.name = input.name;
    const lensChanged = input.lens !== undefined && input.lens !== record.lens;
    const targetChanged = input.target !== undefined && input.target.ref !== record.target?.ref;
    if (input.lens !== undefined) record.lens = input.lens;
    if (input.target !== undefined) record.target = { ...input.target };
    if (lensChanged || targetChanged) record.packetDue = true;
    this.persist();
    return this.view(record);
  }

  /**
   * Make the session's next turn carry its packet and ledger even though it
   * resumes: the hub just left a handoff in the ledger. Bumps its activity,
   * so the drawer opens it first. Returns undefined for an unknown session.
   */
  carryContextNext(id: string): SidecarSessionRecord | undefined {
    const record = this.records.get(id);
    if (!record) return undefined;
    record.packetDue = true;
    record.lastActivityAt = this.iso();
    this.persist();
    return this.view(record);
  }

  /** Keep how a turn ended on the session. No-op for an unknown session. */
  recordTurnEnd(id: string, outcome: SidecarTurnOutcome): void {
    const record = this.records.get(id);
    if (!record) return;
    record.lastTurn = outcome;
    this.persist();
  }

  list(filter: { scope?: SidecarScope; worktree?: string } = {}): SidecarSessionRecord[] {
    return [...this.records.values()]
      .filter((r) => (!filter.scope || r.scope === filter.scope)
        && (!filter.worktree || r.worktree === filter.worktree))
      .map((r) => this.view(r));
  }

  get(id: string): SidecarSessionRecord | undefined {
    const record = this.records.get(id);
    return record && this.view(record);
  }

  /**
   * Run one turn: open (or resume) the vendor session, append the prompt and
   * every event to the transcript, and store the id the turn reported.
   *
   * @param notes What happened since the last turn that no tool result
   *   reported. The vendor prompt carries them before the operator's message;
   *   the transcript keeps the operator's message alone.
   */
  async sendTurn(
    id: string,
    prompt: string,
    onFrame?: (frame: SidecarFrame) => void,
    notes: readonly string[] = [],
  ): Promise<SidecarTurnResult> {
    this.sweep();
    const record = this.records.get(id);
    if (!record) throw new Error(`No Sidecar session ${id}`);
    if (record.endedAt) throw new Error(`Sidecar session ${id} has ended`);
    if (this.turnOpen.has(id)) throw new Error(`A turn is already running in Sidecar session ${id}`);
    this.turnOpen.add(id);
    const abort = new AbortController();
    this.turnAborts.set(id, abort);
    try {
      return await this.runTurn(record, prompt, notes, abort.signal, onFrame);
    } finally {
      this.turnOpen.delete(id);
      this.turnAborts.delete(id);
      this.stopRequested.delete(id);
      const waiters = this.idleWaiters;
      this.idleWaiters = [];
      for (const wake of waiters) wake();
    }
  }

  private async runTurn(
    record: SidecarSessionRecord,
    prompt: string,
    notes: readonly string[],
    signal: AbortSignal,
    onFrame?: (frame: SidecarFrame) => void,
  ): Promise<SidecarTurnResult> {
    // A checkpointed session never resumes: its next turn is a new vendor session.
    const context = this.context;
    const cold = !!context && record.refresh !== undefined;
    if (cold) {
      this.live.delete(record.id);
      delete record.resumeId;
    }
    // A turn that opens a vendor session (the first, or after a restart without
    // a resume id or the TTL) knows nothing yet, so it carries the packet.
    const fresh = !this.live.has(record.id) && !record.resumeId;
    let live: LiveSession | undefined;
    // Capture before asynchronous connection setup: a re-lens applies to the next turn.
    const ranAs = { ...record };
    const interrupted = (): SidecarTurnResult => ({
      turn: this.live.get(record.id)?.session.turns ?? 0,
      status: "interrupted", events: [], tokenUsage: { input: 0, output: 0 }, exitCode: null, delivered: false,
    });

    this.reconcileCursor(record);
    // The packet and the ledger open a fresh vendor session and the turn after
    // a lens or target change or a handoff; a refreshed turn carries both in
    // its cold prompt.
    const opening = !cold && !!context && (fresh || record.packetDue === true || context.packetEveryTurn === true);
    // Consumed now, so a lens or target change made while this turn runs
    // stays due for the next one; restored below unless the turn completes.
    let delivered = false;
    if (opening || cold) delete record.packetDue;
    const exchanges = cold ? this.lastExchanges(record.id) : [];
    const append = (frame: SidecarFrame): void => {
      this.appendFrame(record, frame);
      onFrame?.(frame);
    };
    record.lastActivityAt = this.iso();
    delete record.lastTurn;
    append({ seq: record.cursor + 1, at: record.lastActivityAt, type: "user", text: prompt });
    this.persist();

    try {
      let vendorPrompt = notes.length > 0 ? composeOpeningPrompt({ notes, prompt }) : prompt;
      if (cold && context && record.refresh) {
        const packet = await context.packet?.(record, signal);
        const ledger = renderLedger(context.ledger(record));
        append({
          seq: record.cursor + 1,
          at: this.iso(),
          type: "context-refreshed",
          notes: ledger.carried,
          contextTokens: record.refresh.contextTokens,
        });
        vendorPrompt = composeColdPrompt({ packet, ledger: ledger.text, exchanges, notes, prompt });
        // Stopped while the packet was built: settle without spawning. The
        // session stays marked, so its next turn starts cold again.
        if (this.stopRequested.has(record.id)) {
          return interrupted();
        }
      }

      if (opening && context) {
        const packet = await context.packet?.(record, signal);
        const ledger = renderLedger(context.ledger(record)).text;
        if (packet || ledger) vendorPrompt = composeOpeningPrompt({ packet, ledger, notes, prompt });
        if (this.stopRequested.has(record.id)) {
          return interrupted();
        }
      }

      live = await this.liveSession(ranAs, signal);
      if (!live || signal.aborted) return interrupted();

      // The context the turn ended with: what its last call sent in. A
      // supplement, or usage with only output tokens, measures no context.
      let ended = 0;
      const guard = this.mcpGuard(record, append);
      live.sink = (event) => {
        if (event.type === "token_usage" && event.tokenUsage && !event.tokenUsageSupplement) {
          ended = contextTokens(event.tokenUsage) || ended;
        }
        append({ seq: record.cursor + 1, at: this.iso(), type: "event", event });
        guard.observe(event);
      };
      const before = record.tokens;
      let result = guard.settle(await live.session.sendTurn(vendorPrompt));
      record.turns += 1;
      record.tokens = addTokenUsage(record.tokens, result.tokenUsage);
      if (result.sessionId) record.resumeId = result.sessionId;
      if (cold && result.status === "completed") delete record.refresh;
      delivered = result.status === "completed";
      const turnVendor = live.session.vendor;
      const diagnostic = (message: string): void => {
        console.error(`[sidecar] session ${record.id}: ${message}`);
        const at = this.iso();
        // Deliberately not a checkpoint frame: the drawer hides those.
        if (isLLMVendor(turnVendor)) append({ seq: record.cursor + 1, at, type: "event", event: {
          type: "failure", vendor: turnVendor, turn: result.turn, timestamp: at,
          failure: { category: "unknown", message },
        } });
      };
      if (context && result.status === "completed") {
        try {
          const ceiling = context.ceiling(record);
          if (ended > ceiling) {
            await this.checkpoint(record, live, { contextTokens: ended, ceiling }, append, guard);
          }
        } catch (error) {
          // The answer was delivered. A refused checkpoint must neither
          // fail it nor skip its spend; never resume the oversized context.
          record.refresh ??= { contextTokens: ended };
          delete record.resumeId;
          // A checkpoint stopped by the MCP guard or the Stop control did not
          // fail: the guard's reason (settled below) or the stop is the one
          // outcome the turn reports.
          if (!guard.fired && signal.aborted) result = { ...result, status: "interrupted" };
          else if (!guard.fired) {
            diagnostic(`Checkpoint failed; the answer is complete and the next turn will start cold: ${errorMessage(error)}`);
          }
        }
        result = guard.settle(result);
      }
      try {
        // Keep this after checkpointing so its measured usage is included.
        this.onTurnSpend?.({ record: ranAs, status: result.status, tokens: subtractTokenUsage(record.tokens, before) });
      } catch (error) {
        // A callback may have appended before throwing. Retrying could bill
        // the turn twice; report it without changing the delivered outcome.
        diagnostic(`Turn spend recorder failed (not retried): ${errorMessage(error)}`);
      }
      return { ...result, delivered };
    } finally {
      // An opening turn that failed or was stopped may never have reached
      // the model: the next turn carries the packet again.
      if (opening && !delivered) record.packetDue = true;
      if (live) live.sink = undefined;
      record.lastActivityAt = this.iso();
      this.persist();
      // After the persist, so the turn is saved whatever the hook does.
      if ((opening || cold) && delivered) context?.packetDelivered?.(record);
    }
  }

  /**
   * Ask the agent to write its ledger, and mark the session so its next turn
   * starts cold. The mark comes first: a server that stops mid-checkpoint
   * still refreshes the context instead of resuming an oversized one.
   */
  private async checkpoint(
    record: SidecarSessionRecord,
    live: LiveSession,
    measured: { contextTokens: number; ceiling: number },
    append: (frame: SidecarFrame) => void,
    guard: McpGuard,
  ): Promise<void> {
    record.refresh = measured;
    this.persist();
    live.sink = (event) => {
      append({ seq: record.cursor + 1, at: this.iso(), type: "event", event, checkpoint: true });
      guard.observe(event);
    };
    if (record.scope === "hub" && record.vendor === "codex") await this.connect(record);
    const result = await live.session.sendTurn(this.context?.checkpointPrompt ?? CHECKPOINT_PROMPT);
    record.tokens = addTokenUsage(record.tokens, result.tokenUsage);
    if (result.status !== "completed") {
      throw new Error(result.error ?? `Checkpoint ${result.status}`);
    }
  }

  /**
   * The backstop behind the spawn flags: at the first tool use or result on
   * an MCP server other than the broker, stop the running turn as the Stop
   * control does. Once it has fired, {@link McpGuard.settle} appends a
   * failure event with the reason to the transcript (once) and fails the
   * result with it, so the drawer shows why the turn ended.
   */
  private mcpGuard(record: SidecarSessionRecord, append: (frame: SidecarFrame) => void): McpGuard {
    let stray: { reason: string; vendor: RuntimeEvent["vendor"] } | undefined;
    let recorded = false;
    return {
      get fired() {
        return stray !== undefined;
      },
      observe: (event) => {
        if (stray) return;
        const server = strayMcpServer(event);
        if (!server) return;
        stray = { reason: strayMcpStopReason(server), vendor: event.vendor };
        this.interrupt(record.id).catch((error: unknown) => {
          console.error(`[sidecar] could not stop session ${record.id} after it reached MCP server ${server}: ${(error as Error).message}`);
        });
      },
      settle: (result) => {
        if (!stray) return result;
        if (!recorded) {
          recorded = true;
          const at = this.iso();
          append({
            seq: record.cursor + 1, at, type: "event",
            event: { type: "failure", vendor: stray.vendor, turn: result.turn, timestamp: at, failure: { category: "unknown", message: stray.reason } },
          });
        }
        return { ...result, status: "failed", error: stray.reason };
      },
    };
  }

  /**
   * The last {@link COLD_EXCHANGES} exchanges of the transcript, verbatim: each
   * user message with the assistant text that answered it. The checkpoint
   * turn's events are not part of the conversation.
   */
  private lastExchanges(id: string): Exchange[] {
    const exchanges: Exchange[] = [];
    for (const frame of this.readFrames(id)) {
      if (frame.type === "user") {
        exchanges.push({ user: frame.text, assistant: "" });
      } else if (frame.type === "event" && !frame.checkpoint && frame.event.type === "assistant" && frame.event.text) {
        const current = exchanges.at(-1);
        if (current) current.assistant = current.assistant ? `${current.assistant}\n\n${frame.event.text}` : frame.event.text;
      }
    }
    return exchanges.slice(-COLD_EXCHANGES);
  }

  /**
   * Transcript frames after `cursor`, in order. Every frame is written with a
   * trailing newline, so a final line without one is a crash mid-append and is
   * skipped; a malformed line anywhere else is real corruption and throws.
   */
  readFrames(id: string, after = 0): SidecarFrame[] {
    if (!this.records.has(id)) throw new Error(`No Sidecar session ${id}`);
    const path = this.transcriptPath(id);
    if (!existsSync(path)) return [];
    const lines = readFileSync(path, "utf-8").split("\n");
    lines.pop(); // "" after a clean final newline, else the partial fragment
    const frames: SidecarFrame[] = [];
    for (const [index, line] of lines.entries()) {
      if (!line.trim()) continue;
      try {
        frames.push(JSON.parse(line) as SidecarFrame);
      } catch (error) {
        throw new Error(`${path} line ${index + 1} is not a JSON frame: ${(error as Error).message}`);
      }
    }
    return frames.filter((frame) => frame.seq > after);
  }

  /** Whether a turn is running in the session now. */
  isRunning(id: string): boolean {
    return this.turnOpen.has(id);
  }

  /** Settles once no session has a turn running; at once when none has. */
  async whenIdle(): Promise<void> {
    while (this.turnOpen.size > 0) {
      await new Promise<void>((resolve) => this.idleWaiters.push(resolve));
    }
  }

  /**
   * Stop the running turn; the session stays usable and its next turn
   * resumes. The turn settles as `interrupted`.
   *
   * @returns false when no turn was running.
   */
  async interrupt(id: string): Promise<boolean> {
    if (!this.isRunning(id)) return false;
    const session = this.live.get(id)?.session;
    // A turn still before its vendor call has nothing to signal yet; it checks this before spawning.
    if (session?.state === "running") await session.interrupt();
    else this.stopRequested.add(id);
    this.turnAborts.get(id)?.abort();
    return true;
  }

  /** {@link interrupt} every session's running turn. */
  async interruptAll(): Promise<void> {
    await Promise.all([...this.turnOpen].map((id) => this.interrupt(id)));
  }

  /** Stop any running turn; the session keeps its record and transcript but never resumes. */
  async end(id: string): Promise<void> {
    const record = this.records.get(id);
    if (!record || record.endedAt) return;
    this.turnAborts.get(id)?.abort();
    await this.live.get(id)?.session.end();
    this.live.delete(id);
    record.endedAt = this.iso();
    delete record.resumeId;
    this.persist();
  }

  /** Whether the record holds a resume id its idle time has already forfeited. */
  private expired(record: SidecarSessionRecord): boolean {
    return !!record.resumeId
      && this.live.get(record.id)?.session.state !== "running"
      && Date.parse(record.lastActivityAt) <= this.now() - this.ttl();
  }

  /** A copy of the record as a reader sees it: the TTL applied, nothing written. */
  private view(record: SidecarSessionRecord): SidecarSessionRecord {
    const copy = { ...record };
    if (this.expired(record)) delete copy.resumeId;
    return copy;
  }

  /** Forget the resume id of every session idle longer than the TTL, and persist that. */
  sweep(): void {
    let changed = false;
    for (const record of this.records.values()) {
      if (!this.expired(record)) continue;
      delete record.resumeId;
      this.live.delete(record.id);
      changed = true;
    }
    if (changed) this.persist();
  }

  /** The open vendor session, resuming the stored id when there is none — after a restart or the TTL. */
  private async liveSession(record: SidecarSessionRecord, signal: AbortSignal): Promise<LiveSession | undefined> {
    const existing = this.live.get(record.id);
    // Every Codex turn re-resolves provider/auth/model. The hub additionally
    // revalidates audited binary and filesystem identity. Retain the resume id,
    // not the previous handle's captured environment or configuration.
    if (existing && record.vendor !== "codex") return existing;
    const connection = await this.connect(record);
    if (signal.aborted) return undefined;
    if (connection.provider) {
      // Records predating provider selection could only have run on OpenAI.
      if ((record.codexProvider ?? "openai") !== connection.provider.provider) {
        throw new Error("Codex Sidecar selected provider changed; end this session and create one for the new provider. No fallback was attempted.");
      }
      const stored = this.records.get(record.id);
      if (stored) stored.codexProvider = connection.provider.provider;
    }
    const options: VendorSessionOptions = {
      ...connection,
      vendor: record.vendor,
      cwd: record.worktree,
      ...(record.model && { model: record.model }),
      onEvent: (event) => entry.sink?.(providerEvent(connection.provider, event)),
    };
    const entry: LiveSession = {
      session: protectProviderSession(record.resumeId
        ? resumeVendorSession(record.resumeId, options)
        : startVendorSession(options), connection.provider),
    };
    this.live.set(record.id, entry);
    return entry;
  }

  /**
   * Event frames reach the transcript before the index is saved, so a server
   * that stopped mid-turn left the index cursor behind the transcript. Take
   * the cursor from the transcript once per session per registry, or the next
   * turn would reuse sequence numbers a client already fetched past.
   */
  private reconcileCursor(record: SidecarSessionRecord): void {
    if (this.reconciled.has(record.id)) return;
    // A crash mid-append leaves a fragment the next frame would glue onto:
    // it moves to `<id>.jsonl.corrupt`.
    dropPartialTail(this.transcriptPath(record.id));
    const last = this.readFrames(record.id, record.cursor).at(-1);
    if (last) record.cursor = last.seq;
    this.reconciled.add(record.id);
  }

  private appendFrame(record: SidecarSessionRecord, frame: SidecarFrame): void {
    ensureSidecarDir(this.dir);
    appendFileSync(this.transcriptPath(record.id), JSON.stringify(frame) + "\n", "utf-8");
    record.cursor = frame.seq;
  }

  private transcriptPath(id: string): string {
    return join(this.dir, `${id}.jsonl`);
  }

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  private persist(): void {
    ensureSidecarDir(this.dir);
    const index: IndexFile = { schema: INDEX_SCHEMA, sessions: [...this.records.values()] };
    writeRunFileAtomic(this.dir, INDEX_NAME, index as unknown as Record<string, unknown>);
  }

  private readIndex(): SidecarSessionRecord[] {
    const path = join(this.dir, `${INDEX_NAME}.json`);
    if (!existsSync(path)) return [];
    const parsed = JSON.parse(readFileSync(path, "utf-8")) as Partial<IndexFile>;
    if (parsed.schema !== INDEX_SCHEMA || !Array.isArray(parsed.sessions)) {
      throw new Error(`${path} is not a Sidecar session index (schema ${String(parsed.schema)})`);
    }
    return parsed.sessions.filter(isRecord);
  }
}


/** `after` minus `before`, field by field; both are running totals of the same session. */
function subtractTokenUsage(after: TokenUsage, before: TokenUsage): TokenUsage {
  const out: TokenUsage = { input: after.input - before.input, output: after.output - before.output };
  const cacheCreationInput = (after.cacheCreationInput ?? 0) - (before.cacheCreationInput ?? 0);
  const cacheReadInput = (after.cacheReadInput ?? 0) - (before.cacheReadInput ?? 0);
  const cacheCreation1hInput = (after.cacheCreation1hInput ?? 0) - (before.cacheCreation1hInput ?? 0);
  if (cacheCreationInput) out.cacheCreationInput = cacheCreationInput;
  if (cacheCreation1hInput) out.cacheCreation1hInput = cacheCreation1hInput;
  if (cacheReadInput) out.cacheReadInput = cacheReadInput;
  return out;
}
