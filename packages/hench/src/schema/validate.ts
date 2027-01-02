import { z, ZodError } from "zod";
import { DEFAULT_HENCH_CONFIG, PROJECT_LANGUAGES, DEFAULT_PROMPT_AGENT_TO_MARK_IN_PROGRESS, DEFAULT_PRUNE_CONFIG, DEFAULT_RETRY_CONFIG, MAX_QUICK_REVIEWS, MAX_REVIEW_ROUNDS, MIN_PRUNE_PAIRS, MIN_QUICK_REVIEWS, MIN_REVIEW_ROUNDS } from "./v1.js";
import { DEFAULT_WRITE_SHRINK_MIN_BYTES, DEFAULT_WRITE_SHRINK_RATIO } from "./v1.js";
import type { HenchConfig } from "./v1.js";
import { guardBaselineForLanguage } from "../prd/llm-gateway.js";

/** The git subcommands an absent or empty `guard.allowedGitSubcommands` grants. */
const DEFAULT_GIT_SUBCOMMANDS: readonly string[] = guardBaselineForLanguage().allowedGitSubcommands;

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: ZodError };

const PolicyLimitsConfigSchema = z.object({
  maxCommandsPerMinute: z.number().int().nonnegative().optional(),
  maxWritesPerMinute: z.number().int().nonnegative().optional(),
  maxTotalBytesWritten: z.number().int().nonnegative().optional(),
  maxTotalCommands: z.number().int().nonnegative().optional(),
}).optional();

const MemoryThrottleConfigSchema = z.object({
  enabled: z.boolean().optional(),
  delayThreshold: z.number().min(0).max(100).optional(),
  rejectThreshold: z.number().min(0).max(100).optional(),
  baseDelayMs: z.number().positive().optional(),
  maxDelayMs: z.number().positive().optional(),
  maxRetries: z.number().int().nonnegative().optional(),
}).optional();

const MemoryMonitorConfigSchema = z.object({
  enabled: z.boolean().optional(),
  spawnThreshold: z.number().min(0).max(100).optional(),
}).optional();

const GuardConfigSchema = z.object({
  blockedPaths: z.array(z.string()),
  allowedCommands: z.array(z.string()),
  commandTimeout: z.number().positive(),
  maxFileSize: z.number().positive(),
  spawnTimeout: z.number().nonnegative().optional().default(300000),
  // No default: absent means DEFAULT_SESSION_TIMEOUT_MS, kept in one place.
  sessionTimeout: z.number().int().nonnegative().optional(),
  maxConcurrentProcesses: z.number().int().positive().optional().default(3),
  // An explicit empty list reads as the baseline, like an absent key: a guard
  // that names no subcommands gets the defaults, never every subcommand. The
  // Claude CLI adapter applies the same reading to a policy built outside
  // this schema (`agent/lifecycle/git-subcommands.ts`).
  allowedGitSubcommands: z
    .array(z.string())
    .optional()
    .transform((list) => (list && list.length > 0 ? list : [...DEFAULT_GIT_SUBCOMMANDS])),
  writeShrinkRatio: z.number().min(0).max(1).optional().default(DEFAULT_WRITE_SHRINK_RATIO),
  writeShrinkMinBytes: z.number().int().nonnegative().optional().default(DEFAULT_WRITE_SHRINK_MIN_BYTES),
  policy: PolicyLimitsConfigSchema,
  memoryThrottle: MemoryThrottleConfigSchema,
  memoryMonitor: MemoryMonitorConfigSchema,
  env: z.object({
    deny: z.array(z.string()).optional(),
    allow: z.array(z.string()).optional(),
  }).optional(),
});

// Per-field defaults so a partial retry group loads: the dashboard's config
// editor writes one dotted key at a time (`retry.maxRetries`), which can put
// a `retry` object with a single member on disk. Requiring the other members
// bricked the next `ndx work` over a file every present value of which was valid.
const RetryConfigSchema = z.object({
  maxRetries: z.number().int().nonnegative().default(DEFAULT_RETRY_CONFIG.maxRetries),
  baseDelayMs: z.number().positive().default(DEFAULT_RETRY_CONFIG.baseDelayMs),
  maxDelayMs: z.number().positive().default(DEFAULT_RETRY_CONFIG.maxDelayMs),
});

/**
 * Per-field defaults for the same reason RetryConfigSchema has them: the
 * dashboard's config editor writes one dotted key at a time (`prune.retainPairs`),
 * so a single-member group reaches disk and must still load.
 *
 * {@link MIN_PRUNE_PAIRS} is the floor, shared with the pruner rather than
 * restated: this schema refuses a bad value in `.hench/config.json`, and
 * `loadConfig` re-validates a `.n-dx.json`/`.n-dx.local.json` override
 * against it too (reverting an invalid one — see `store/config.ts`). The
 * pruner still clamps to the same floor at runtime as a second line of
 * defense for a `PruneConfig` built outside `loadConfig`.
 */
const PruneConfigSchema = z
  .object({
    triggerPairs: z
      .number()
      .int("prune.triggerPairs must be a whole number of turn-pairs")
      .min(MIN_PRUNE_PAIRS, `prune.triggerPairs must be at least ${MIN_PRUNE_PAIRS}`)
      .default(DEFAULT_PRUNE_CONFIG.triggerPairs),
    retainPairs: z
      .number()
      .int("prune.retainPairs must be a whole number of turn-pairs")
      .min(MIN_PRUNE_PAIRS, `prune.retainPairs must be at least ${MIN_PRUNE_PAIRS}`)
      .default(DEFAULT_PRUNE_CONFIG.retainPairs),
    transcriptMessageChars: z
      .number()
      .int("prune.transcriptMessageChars must be a whole number of characters")
      .positive("prune.transcriptMessageChars must be greater than zero")
      .default(DEFAULT_PRUNE_CONFIG.transcriptMessageChars),
  })
  // Equal values would prune every turn and drop nothing; a retention above the
  // trigger would never let a prune reach a droppable span at all. Both are
  // configuration mistakes with no useful reading, so they fail the load rather
  // than being silently clamped.
  .refine((prune) => prune.retainPairs < prune.triggerPairs, {
    path: ["retainPairs"],
    message:
      "prune.retainPairs must be below prune.triggerPairs — the gap between them is " +
      "how many turns of cache-friendly growth follow each prune",
  });

// Every member of `ProjectLanguage`: `DEFAULT_HENCH_CONFIG(language)` writes the
// value straight into `.hench/config.json`, so a language this enum omitted
// would produce a config hench itself then refuses to load.
const ProjectLanguageSchema = z.enum(PROJECT_LANGUAGES).optional();

export const HenchConfigSchema = z.object({
  schema: z.string(),
  provider: z.enum(["cli", "api"]).default("cli"),
  // Deprecated and never read — see the field docs on HenchConfig. Kept
  // required so existing configs keep validating unchanged.
  model: z.string(),
  // Agent-only per-vendor model override. Keys are spelled out rather than
  // built from LLM_VENDORS so an unknown vendor key is a validation failure
  // (which loadConfig reverts with a warning) instead of a silently inert
  // entry the user would have no way to notice. Non-empty: an empty string
  // would resolve to "no override" while reading as a deliberate pin.
  models: z
    .object({
      claude: z.string().min(1).optional(),
      codex: z.string().min(1).optional(),
      google: z.string().min(1).optional(),
      local: z.string().min(1).optional(),
    })
    .strict()
    .optional(),
  maxTurns: z.number().positive(),
  maxTokens: z.number().positive(),
  tokenBudget: z.number().int().nonnegative().optional().default(0),
  rexDir: z.string(),
  apiKeyEnv: z.string(),
  guard: GuardConfigSchema,
  retry: RetryConfigSchema.optional().default(() => ({ ...DEFAULT_RETRY_CONFIG })),
  // Left optional rather than defaulted: an absent group means "the pruner's own
  // defaults", which are the same numbers, and defaulting here would write them
  // into every config that round-trips through validation.
  prune: PruneConfigSchema.optional(),
  loopPauseMs: z.number().int().nonnegative().optional().default(2000),
  maxFailedAttempts: z.number().int().positive().optional().default(3),
  language: ProjectLanguageSchema,
  selfHeal: z.boolean().optional(),
  useEventPipeline: z.boolean().optional(),
  useRegistryProvider: z.boolean().optional(),
  claudePath: z.string().optional(),
  rollbackOnFailure: z.boolean().optional(),
  autoCommit: z.boolean().optional(),
  autonomous: z.boolean().optional(),
  sessionStrategy: z.enum(["fork", "batch", "cold"]).optional(),
  tasksPerSession: z.number().int().positive().optional().default(4),
  parentMaxAgeHours: z.number().positive().optional().default(24),
  // No `.default()` on these two: leaving them undefined lets
  // isBatchChainUsable apply DEFAULT_BATCH_MAX_AGE_HOURS /
  // DEFAULT_BATCH_MAX_IDLE_HOURS, so the defaults live in exactly one place
  // rather than being mirrored here (which is what the note above had to do,
  // and what keeps needing a comment to stay honest).
  batchMaxAgeHours: z.number().positive().optional(),
  batchMaxIdleHours: z.number().positive().optional(),
  maxSpawnsPerTask: z.number().int().positive().optional().default(8),
  // 0 disables livelock detection — see the field docs on HenchConfig. Mirrors
  // DEFAULT_LIVELOCK_THRESHOLD in agent/analysis/livelock.ts (schema cannot
  // import from agent without inverting the layering).
  livelockThreshold: z.number().int().nonnegative().optional().default(6),
  // USD spend caps; absent or 0 = unlimited. Finite so a typo like 1e999
  // (Infinity) cannot read as a cap.
  maxCostUsdPerRun: z.number().finite().nonnegative().optional(),
  maxCostUsdPerDay: z.number().finite().nonnegative().optional(),
  // Declared so a parse keeps them: zod strips undeclared keys, and
  // `loadConfig` returns the parsed `.hench/config.json`, so `ndx config
  // hench.skipFullTestGate true` used to be dropped on every load.
  // tests/unit/schema/config-schema-drift.test.ts holds every persisted
  // HenchConfig field to a declaration here.
  skipFullTestGate: z.boolean().optional(),
  planOnlyMaxRetries: z.number().int().nonnegative().optional(),
  fullTestCommand: z.string().optional(),
  // 0 means "no limit" — see the field docs on HenchConfig. Mirrors
  // DEFAULT_TEST_GATE_TIMEOUT_MS in tools/test-runner.ts (schema cannot import
  // from tools without inverting the layering); its docblock has the measured
  // rationale for 15 minutes.
  fullTestTimeoutMs: z.number().int().nonnegative().optional().default(900_000),
  permissionMode: z.enum(["default", "acceptEdits", "bypassPermissions", "plan"]).optional(),
  // Materialised rather than left undefined: agent/planning/prompt.ts applies
  // the same constant with `??`, and the dashboard's "differs from default"
  // marker is pinned against what parsing a default config yields.
  promptAgentToMarkInProgress: z
    .boolean()
    .optional()
    .default(DEFAULT_PROMPT_AGENT_TO_MARK_IN_PROGRESS),
  projectSkills: z.array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)).optional(),
  commitMsgTimeoutMs: z.number().int().nonnegative().optional().default(0),
  git: z
    .object({
      checkpointThreshold: z.number().int().nonnegative().optional(),
      requireCleanTree: z.boolean().optional(),
      commitMessage: z.enum(["deterministic", "llm"]).optional(),
    })
    .optional(),
  // All members optional, no defaults: absent means today's gate command.
  testGate: z
    .object({
      command: z.string().optional(),
      rerunCommand: z.string().optional(),
      maxWorkers: z.number().int().positive().optional(),
      hostSlot: z.boolean().optional(),
    })
    .optional(),
  // No defaults, like testGate: the run-settings resolver applies them so
  // `--resolve` can say which settings the project actually set.
  review: z
    .object({
      mode: z.enum(["off", "self", "pair"]).optional(),
      vendor: z.enum(["claude", "codex"]).optional(),
      rounds: z.number().int().min(MIN_REVIEW_ROUNDS).max(MAX_REVIEW_ROUNDS).optional(),
    })
    .optional(),
  // No defaults, like review: the run-settings resolver applies them.
  quickReview: z
    .object({
      enabled: z.boolean().optional(),
      reviews: z.number().int().min(MIN_QUICK_REVIEWS).max(MAX_QUICK_REVIEWS).optional(),
    })
    .optional(),
  // No defaults, like review: the escalation resolver applies them.
  escalation: z
    .object({
      enabled: z.boolean().optional(),
      after: z.number().int().positive().optional(),
      vendor: z.enum(["claude", "codex", "google", "local"]).optional(),
      // Blank is accepted and means unset (activeEscalation trims it).
      model: z.string().optional(),
      maxAttempts: z.number().int().positive().optional(),
    })
    .optional(),
  promptCache: z.boolean().optional(),
  promptCacheTtl: z.enum(["5m", "1h"]).optional(),
});

const RunStatusSchema = z.enum([
  "running",
  "completed",
  "failed",
  "timeout",
  "budget_exceeded",
  "error_transient",
  "cancelled",
]);

const ToolCallRecordSchema = z.object({
  turn: z.number(),
  tool: z.string(),
  input: z.record(z.string(), z.unknown()),
  output: z.string(),
  durationMs: z.number(),
});

const TokenUsageSchema = z.object({
  input: z.number(),
  output: z.number(),
  cacheCreationInput: z.number().optional(),
  cacheReadInput: z.number().optional(),
});

const TokenProvenanceSchema = z.enum(["measured", "estimated", "unavailable"]);

const RunTokensSchema = z.object({
  input: z.number(),
  output: z.number(),
  cached: z.number(),
  total: z.number(),
  cachedProvenance: TokenProvenanceSchema.optional(),
});

const TokenDiagnosticStatusSchema = z.enum(["complete", "partial", "unavailable"]);

const TurnTokenUsageSchema = z.object({
  turn: z.number(),
  input: z.number(),
  output: z.number(),
  cacheCreationInput: z.number().optional(),
  cacheReadInput: z.number().optional(),
  vendor: z.string().optional(),
  model: z.string().optional(),
  diagnosticStatus: TokenDiagnosticStatusSchema.optional(),
  cacheProvenance: TokenProvenanceSchema.optional(),
});

/**
 * The session-cache decision (`RunSessionRecord`).
 *
 * `reason` is a plain string here for the same reason it is one in the type:
 * the rejection codes belong to the cache, not to the schema, and a record
 * naming a reason this build has since renamed must still load.
 */
const RunSessionRecordSchema = z.object({
  strategy: z.enum(["fork", "batch", "cold"]),
  outcome: z.enum(["hit", "miss"]),
  reason: z.string(),
  ageMs: z.number().optional(),
  sessionId: z.string().optional(),
});

const CommandRecordSchema = z.object({
  command: z.string(),
  exitStatus: z.enum(["ok", "error", "timeout", "blocked"]),
  durationMs: z.number(),
});

const TestRecordSchema = z.object({
  command: z.string(),
  passed: z.boolean(),
  durationMs: z.number(),
});

const SummaryCountsSchema = z.object({
  filesRead: z.number(),
  filesChanged: z.number(),
  commandsExecuted: z.number(),
  testsRun: z.number(),
  toolCallsTotal: z.number(),
});

const PostRunTestRecordSchema = z.object({
  ran: z.boolean(),
  passed: z.boolean(),
  command: z.string().optional(),
  output: z.string().optional(),
  durationMs: z.number().optional(),
  targetedFiles: z.array(z.string()),
  error: z.string().optional(),
  queueMs: z.number().nonnegative().optional(),
  executionMs: z.number().nonnegative().optional(),
});

const RunSummaryDataSchema = z.object({
  filesChanged: z.array(z.string()),
  filesRead: z.array(z.string()),
  commandsExecuted: z.array(CommandRecordSchema),
  testsRun: z.array(TestRecordSchema),
  postRunTests: PostRunTestRecordSchema.optional(),
  counts: SummaryCountsSchema,
});

const RunMemoryStatsSchema = z.object({
  peakRssBytes: z.number(),
  systemAvailableAtStartBytes: z.number(),
  systemAvailableAtEndBytes: z.number(),
  systemTotalBytes: z.number(),
});

const PromptSectionDiagnosticSchema = z.object({
  name: z.string(),
  byteLength: z.number().int().nonnegative(),
});

const RunDiagnosticsSchema = z.object({
  tokenDiagnosticStatus: TokenDiagnosticStatusSchema,
  parseMode: z.string(),
  notes: z.array(z.string()),
  promptSections: z.array(PromptSectionDiagnosticSchema).optional(),
  vendor: z.string().optional(),
  sandbox: z.string().optional(),
  approvals: z.string().optional(),
  testGateOutputTail: z.string().optional(),
  testGateFailureDigest: z.string().optional(),
});

const PersistedRuntimeEventSchema = z.object({
  type: z.string(),
  vendor: z.string(),
  turn: z.number(),
  timestamp: z.string(),
  text: z.string().optional(),
  toolCall: z.object({
    tool: z.string(),
    input: z.record(z.string(), z.unknown()),
    id: z.string().optional(),
  }).optional(),
  toolResult: z.object({
    tool: z.string(),
    output: z.string(),
    durationMs: z.number(),
    id: z.string().optional(),
    isError: z.boolean().optional(),
  }).optional(),
  tokenUsage: TokenUsageSchema.optional(),
  failure: z.object({
    category: z.string(),
    message: z.string(),
    vendorDetail: z.string().optional(),
  }).optional(),
  completionSummary: z.string().optional(),
});

/**
 * The adversarial review outcome (`RunReviewRecord`) as it survives a load.
 *
 * Declared at all because zod strips unknown keys: without a `review` entry on
 * {@link RunRecordSchema}, every `loadRun` returned a record with the field
 * silently removed, so `hench show` could not report whether a run was
 * reviewed and stuck-task detection could not see the `gated` marker that
 * exempts a missing-review refusal from the retry budget. Both read the field
 * off disk, and both were reading `undefined`.
 *
 * Passthrough, and every field optional, deliberately. The record is a
 * two-shape union (success | failure) that has gained fields over time, and a
 * precise schema would reject a run written before the newest one existed —
 * which `listRuns` swallows, dropping the run from usage rollups entirely.
 * Losing a whole run to a strict review schema is far worse than accepting a
 * shape that is one field short. What is declared here is exactly what
 * consumers branch on; the rest rides along untouched.
 */
const RunReviewRecordSchema = z
  .object({
    failed: z.string().optional(),
    detail: z.string().optional(),
    gated: z.boolean().optional(),
    // Gate-only retry: the run this review was copied from.
    inheritedFrom: z.string().optional(),
  })
  .passthrough();

/**
 * A sub-record the run writes whole and nothing inside hench branches on:
 * `testGate`, `dependencyAudit`, `cleanupTransformations`.
 *
 * Kept rather than described. Declaring their inner shape would buy
 * validation that no consumer here needs and would cost the thing the
 * `review` schema above already refuses to risk — a run written before the
 * newest sub-field existed failing `safeParse`, which `listRuns` swallows,
 * dropping the whole run from usage rollups. An empty passthrough object
 * says "an object, kept intact", which is exactly the contract.
 */
const OpaqueRunSectionSchema = z.object({}).passthrough();

/** A single commit a run produced. See `RunRecord.commits`. */
const RunCommitRecordSchema = z.object({
  sha: z.string(),
  subject: z.string(),
  attribution: z.enum(["start-head", "subject", "trailer", "window"]).optional(),
  // Optional so a record written before commit facts were stored still
  // validates; see the field doc on RunCommitRecord.
  authorDate: z.string().optional(),
});

/** See `RunRecord.commitsMissingItem`. */
const RunCommitItemMismatchSchema = RunCommitRecordSchema.extend({
  items: z.array(z.string()),
});

export const RunRecordSchema = z.object({
  id: z.string(),
  taskId: z.string(),
  taskTitle: z.string(),
  startedAt: z.string(),
  finishedAt: z.string().optional(),
  lastActivityAt: z.string().optional(),
  status: RunStatusSchema,
  turns: z.number(),
  summary: z.string().optional(),
  error: z.string().optional(),
  tokenUsage: TokenUsageSchema,
  tokens: RunTokensSchema.optional(),
  turnTokenUsage: z.array(TurnTokenUsageSchema).optional(),
  // Any value: hench only writes it, and an odd one must not cost the run.
  planUsage: z.unknown().optional(),
  toolCalls: z.array(ToolCallRecordSchema),
  model: z.string(),
  trust: z.object({
    state: z.enum(["baseline", "trusted", "untrusted", "changed"]),
    digest: z.string(),
    restricted: z.boolean(),
    findings: z.array(z.string()),
  }).optional(),
  vendorCliSandbox: z.enum(["confined", "off", "unavailable"]).optional(),
  protectedConfigWrites: z.array(z.object({
    path: z.string(),
    change: z.enum(["created", "modified", "deleted", "replaced"]),
    restored: z.boolean(),
  })).optional(),
  // Where the run sits in a --iterations/--loop/--epic-by-epic invocation.
  // `mode` is a bare string rather than an enum so a record written by a build
  // that knows a fourth mode still loads with its position intact; the Live
  // view shows the mode, it does not branch on it.
  loop: z.object({
    mode: z.string(),
    iteration: z.number().int().positive(),
    max: z.number().int().positive().optional(),
  }).optional(),
  worktreeRoot: z.string().optional(),
  branch: z.string().optional(),
  startHead: z.string().optional(),
  startHeadCommit: RunCommitRecordSchema.optional(),
  ndxVersion: z.string().optional(),
  cliPath: z.string().optional(),
  assisted: z.boolean().optional(),
  retryAttempts: z.number().int().nonnegative().optional(),
  spawnCount: z.number().int().nonnegative().optional(),
  spawnBreakdown: z.record(z.string(), z.number().int().nonnegative()).optional(),
  backgroundResume: z.object({ tool: z.string(), detail: z.string() }).optional(),
  readOnlyRefusal: z.object({ reason: z.string() }).optional(),
  structuredSummary: RunSummaryDataSchema.optional(),
  memoryStats: RunMemoryStatsSchema.optional(),
  diagnostics: RunDiagnosticsSchema.optional(),
  events: z.array(PersistedRuntimeEventSchema).optional(),
  review: RunReviewRecordSchema.optional(),
  // Passthrough and all-optional for the same reason as `review` above.
  reviewPlan: z
    .object({ model: z.string().optional(), modelSource: z.string().optional(), optional: z.boolean().optional() })
    .passthrough()
    .optional(),
  reviewSpend: z.object({}).passthrough().optional(),
  // Passthrough for the same reason as the opaque sections below: a record
  // written by a build that audits one more counter must still load.
  guardAudit: z.object({}).passthrough().optional(),
  // One entry per pair-review fix round; the fields ride along untouched.
  reviewRounds: z.array(z.object({ round: z.number() }).passthrough()).optional(),
  // The quick review step. Passthrough and all-optional like `review`: the
  // record gains fields as the step grows, and an
  // older run must still load.
  quickReview: z
    .object({
      model: z.string().optional(),
      reviews: z.number().optional(),
      usable: z.number().optional(),
      failures: z.array(z.string()).optional(),
      omittedFiles: z.array(z.string()).optional(),
      notRun: z.string().optional(),
      findings: z.array(z.object({}).passthrough()).optional(),
      reviewersByFile: z.record(z.string(), z.number()).optional(),
      reviewersByTitle: z.record(z.string(), z.number()).optional(),
      stage: z.string().optional(),
      durationMs: z.number().optional(),
      spend: z.object({}).passthrough().optional(),
      costUsd: z.number().optional(),
      reportPath: z.string().optional(),
      // The fix session. The commit paths read changedFiles, so it is typed;
      // the rest rides along.
      fix: z
        .object({
          vendor: z.string().optional(),
          model: z.string().optional(),
          changedFiles: z.array(z.string()).optional(),
          commit: z.string().optional(),
        })
        .passthrough()
        .optional(),
    })
    .passthrough()
    .optional(),
  actor: z.string().optional(),
  host: z.string().optional(),
  logPath: z.string().optional(),
  eventsPath: z.string().optional(),
  pid: z.number().int().positive().optional(),
  vendorPid: z.number().int().positive().optional(),
  commits: z.array(RunCommitRecordSchema).optional(),
  commitsMissingItem: z.array(RunCommitItemMismatchSchema).optional(),
  // Boolean is the legacy shape (records written before the paths existed);
  // new records carry the paths the record commit tried to stage.
  recordCommitPending: z
    .union([z.boolean(), z.object({ paths: z.array(z.string()), error: z.string() })])
    .optional(),
  uncommittedPaths: z.array(z.string()).optional(),
  // Passthrough so a field a later build adds survives this one's load.
  unsavedBefore: z.array(z.object({
    path: z.string(), file: z.string(), index: z.string(), mode: z.number().nullable().optional(),
  }).passthrough()).optional(),
  unsavedTouched: z.array(z.string()).optional(),
  unsavedRefusal: z.object({
    code: z.string(),
    files: z.array(z.object({ path: z.string(), copyOf: z.string(), commit: z.string().optional() }).passthrough()),
  }).passthrough().optional(),
  unsavedCopy: z.object({ files: z.array(z.string()), run: z.string().optional() }).passthrough().optional(),
  ignoredUnchecked: z.array(z.object({ path: z.string(), why: z.string() }).passthrough()).optional(),
  hookVersions: z.array(z.object({ path: z.string(), object: z.string() }).passthrough()).optional(),
  claimLost: z
    .object({ at: z.string(), taskId: z.string(), holderWorktree: z.string() })
    .optional(),
  // `outcome` a bare string for the same reason as invocationContext below: a
  // value this build does not know must not cost the whole run.
  completionHold: z
    .object({
      outcome: z.string(),
      resolutionType: z.string().optional(),
      resolutionDetail: z.string().optional(),
      requestedAt: z.string().optional(),
    })
    .optional(),
  // Fields the record has gained over time that this schema had not been
  // told about. Zod strips what it does not declare, so each was written to
  // disk by `saveRun` and then dropped by every `loadRun` that read it back
  // — silent, because the writer and the reader are different processes and
  // neither had reason to compare. `run-record-schema-drift.test.ts` now
  // fails if a ninth is added the same way.
  vendor: z.string().optional(),
  weight: z.string().optional(),
  modelSource: z.string().optional(),
  // Passthrough so a field a later build adds survives this one's load.
  escalation: z
    .object({ escalated: z.literal(true), vendor: z.string(), failures: z.number() })
    .passthrough()
    .optional(),
  parentSessionId: z.string().optional(),
  session: RunSessionRecordSchema.optional(),
  contextCondensations: z.number().optional(),
  // `"cli" | "api"` in the type, a bare string here: an enum would reject a
  // record carrying a third value rather than accept a field it does not
  // recognise, and rejecting means losing the run.
  invocationContext: z.string().optional(),
  testGate: OpaqueRunSectionSchema.optional(),
  dependencyAudit: OpaqueRunSectionSchema.optional(),
  cleanupTransformations: OpaqueRunSectionSchema.optional(),
  // Read back by the next retry's loop guard: a gate-only retry is never
  // followed by another one, so stripping this would loop.
  gateOnlyRetry: z
    .object({ sourceRunId: z.string(), base: z.string(), commits: z.array(RunCommitRecordSchema) })
    .optional(),
  // Passthrough with a bare-string class: a verdict written by a build that
  // knows a tenth class must not cost the whole run.
  diagnosis: z
    .object({
      class: z.string(),
      summary: z.string(),
      evidence: z.array(z.string()),
      actions: z.array(z.object({ kind: z.string(), label: z.string() }).passthrough()),
      attempt: z.object({ n: z.number(), of: z.number() }),
    })
    .passthrough()
    .optional(),
  gateFailureReason: z.string().optional(),
});

export function validateConfig(
  data: unknown,
): ValidationResult<z.infer<typeof HenchConfigSchema>> {
  const result = HenchConfigSchema.safeParse(data);
  if (result.success) {
    return { ok: true, data: result.data };
  }
  return { ok: false, errors: result.error };
}

export interface FieldRevertResult {
  /**
   * The repaired document as {@link HenchConfigSchema} parsed it: schema
   * defaults materialized, keys the schema does not declare stripped. Right
   * for a caller whose non-repair path also returns a parsed config (the
   * `.hench/config.json` salvage in `loadConfig`).
   */
  config: HenchConfig;
  /**
   * The repaired document as it was built — the input with each implicated
   * top-level field replaced, and nothing else touched.
   *
   * Prefer this over {@link config} when the caller's own success path
   * returns or persists an *unparsed* object: a parse materialises defaults
   * the caller never wrote and strips any key the schema does not declare
   * (an override layer may carry one), so returning {@link config} would
   * make one bad field change unrelated ones, a difference the caller never
   * warned about.
   */
  candidate: Record<string, unknown>;
  /** Top-level field names that were replaced, sorted for stable messages. */
  replacedFields: string[];
}

/**
 * For each top-level field implicated in a validation failure, replace it
 * with the corresponding value from `fallback` (or the schema default when
 * `fallback` doesn't carry it) and re-validate.
 *
 * Shared by every place that must not let an unvalidated source — a hand-
 * edited `.hench/config.json`, a `.n-dx.json`/`.n-dx.local.json` override, a
 * workflow template overlay — put a value past {@link HenchConfigSchema}: each
 * calls this with its own idea of "the value to fall back to" (the schema
 * defaults for a config file salvage, the already-validated base config for
 * an override or template layered on top of it).
 *
 * Returns null when the failure isn't attributable to specific top-level
 * fields (e.g. the document isn't an object), or the candidate is still
 * invalid once every implicated field has been replaced.
 */
export function revertInvalidFields(
  data: Record<string, unknown>,
  issues: Array<{ path: Array<PropertyKey> }>,
  fallback: Record<string, unknown>,
): FieldRevertResult | null {
  const defaults = DEFAULT_HENCH_CONFIG() as unknown as Record<string, unknown>;
  const badKeys = new Set<string>();
  for (const issue of issues) {
    const key = issue.path[0];
    if (typeof key === "string" && key.length > 0) badKeys.add(key);
  }
  if (badKeys.size === 0) return null;

  const candidate: Record<string, unknown> = { ...data };
  for (const key of badKeys) {
    if (key in fallback) candidate[key] = fallback[key];
    else if (key in defaults) candidate[key] = defaults[key];
    else delete candidate[key];
  }
  const result = validateConfig(candidate);
  if (!result.ok) return null;
  return {
    config: result.data as HenchConfig,
    candidate,
    replacedFields: [...badKeys].sort(),
  };
}

/**
 * Format the issues implicating a single top-level field, in the same
 * "path: message" shape as {@link formatValidationErrors}. Used to explain
 * *why* {@link revertInvalidFields} reverted a specific key, without
 * repeating every unrelated issue in the same message.
 */
export function formatFieldIssues(
  issues: Array<{ path: Array<PropertyKey>; message: string }>,
  key: string,
): string {
  return issues
    .filter((issue) => issue.path[0] === key)
    .map((issue) => `${issue.path.map(String).join(".")}: ${issue.message}`)
    .join("; ");
}

export function validateRunRecord(
  data: unknown,
): ValidationResult<z.infer<typeof RunRecordSchema>> {
  const result = RunRecordSchema.safeParse(data);
  if (result.success) {
    return { ok: true, data: result.data };
  }
  return { ok: false, errors: result.error };
}

/**
 * Format Zod validation errors into clear, actionable messages.
 *
 * Each error includes the field path and what was expected, making it
 * easy to pinpoint and fix the issue.
 */
export function formatValidationErrors(errors: ZodError): string[] {
  return errors.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
    return `${path}: ${issue.message}`;
  });
}
