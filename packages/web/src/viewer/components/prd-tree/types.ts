/**
 * Types for PRD hierarchy visualization.
 *
 * These mirror the canonical types in packages/rex/src/schema/v1.ts.
 * Duplication is intentional: the viewer is bundled as standalone browser
 * code via esbuild and cannot import from the Rex Node.js package at
 * runtime. If the canonical Rex types change, update these to match.
 *
 * Drift between these types and the canonical source is caught by
 * compile-time consistency tests in tests/unit/server/type-consistency.test.ts.
 *
 * @see packages/rex/src/schema/v1.ts — canonical source: ItemLevel, ItemStatus, Priority, PRDItem, PRDDocument
 * @see packages/web/src/server/rex-gateway.ts — server-side gateway (re-exports from rex)
 */

export type ItemLevel = "epic" | "feature" | "task" | "subtask";

export type ItemStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "failing"
  | "deferred"
  | "blocked"
  | "cancelled"
  | "deleted";

export type Priority = "critical" | "high" | "medium" | "low";

/**
 * @see packages/rex/src/schema/v1.ts — RequirementCategory
 */
export type RequirementCategory =
  | "technical"
  | "performance"
  | "security"
  | "accessibility"
  | "compatibility"
  | "quality";

/**
 * @see packages/rex/src/schema/v1.ts — RequirementValidationType
 */
export type RequirementValidationType = "automated" | "manual" | "metric";

/**
 * @see packages/rex/src/schema/v1.ts — Requirement
 */
export interface RequirementData {
  id: string;
  title: string;
  description?: string;
  category: RequirementCategory;
  validationType: RequirementValidationType;
  acceptanceCriteria: string[];
  validationCommand?: string;
  threshold?: number;
  priority?: Priority;
}

/**
 * @see packages/rex/src/schema/v1.ts — ActiveInterval
 */
export interface ActiveIntervalData {
  start: string;
  end?: string;
}

/**
 * @see packages/rex/src/schema/v1.ts — RunSettings
 */
export interface RunSettingsData {
  tier?: "light" | "standard" | "heavy";
  models?: Partial<Record<"claude" | "codex" | "google" | "local", string>>;
  provider?: "cli" | "api";
  permissionMode?: "default" | "acceptEdits" | "bypassPermissions";
  review?: boolean;
  reviewMode?: "off" | "self" | "pair";
  reviewVendor?: "claude" | "codex";
  reviewTier?: "light" | "standard" | "heavy";
  reviewModels?: Partial<Record<"claude" | "codex" | "google" | "local", string>>;
  reviewOptional?: boolean;
  quickReview?: boolean;
  skipTestGate?: boolean;
  maxTurns?: number;
  tokenBudget?: number;
  contextNotes?: string;
}

export interface PRDItemData {
  id: string;
  title: string;
  status: ItemStatus;
  /**
   * v2 node type. Absent on a v1 tree, which carries {@link PRDItemData.level}
   * instead — read either through `itemTypeOf` from `shared/item-type.ts`,
   * never directly.
   */
  type?: string;
  /** @deprecated v1 spelling of {@link PRDItemData.type}; read via `itemTypeOf`. */
  level?: ItemLevel;
  /** Short name rows show in place of the title; unique among open items. */
  shortTitle?: string;
  /** Plain-language summary for non-coders; rows show it in place of the title. */
  summary?: string;
  description?: string;
  acceptanceCriteria?: string[];
  priority?: Priority;
  /** A v2 change or v1 epic listed first in the Inbox and Open changes. @see packages/rex/src/core/prioritized.ts */
  prioritized?: boolean;
  tags?: string[];
  /** Who the item belongs to; `ndx work --mine` selects by it. Inherited by descendants. */
  assignee?: string;
  blockedBy?: string[];
  /** @see packages/rex/src/schema/v1.ts — PRDItem.requirements */
  requirements?: RequirementData[];
  startedAt?: string;
  endedAt?: string;
  completedAt?: string;
  activeIntervals?: ActiveIntervalData[];
  failureReason?: string;
  /** v2 change: when it was applied to the product map. */
  appliedAt?: string;
  /** v2 change: the release that shipped it. */
  shippedIn?: string;
  /**
   * v2 change with no tasks: `ndx work` runs it as one unit. Computed by the
   * server from rex's selection rule (`runnable-units.ts`); never stored.
   */
  runsAsOneTask?: boolean;
  /** Indexed explicit-run eligibility, supplied by the server. */
  executionEligible?: boolean;
  /** Actionable hold to show under Status; absent for ordinary non-runnable items. */
  executionRefusal?: string;
  /** @see packages/rex/src/schema/v1.ts — PRDItem.branch */
  branch?: string | null;
  /** @see packages/rex/src/schema/v1.ts — PRDItem.sourceFile */
  sourceFile?: string | null;
  /** @see packages/rex/src/schema/v1.ts — PRDItem.run */
  run?: RunSettingsData;
  children?: PRDItemData[];
}

export interface PRDDocumentData {
  schema: string;
  title: string;
  items: PRDItemData[];
}

export type WeeklyBudgetSource = "vendor_model" | "vendor_default" | "global_default" | "missing_budget";

export interface WeeklyBudgetResolution {
  /** Resolved weekly token budget; null means no configured budget applies. */
  budget: number | null;
  /** Which lookup tier produced the result. */
  source: WeeklyBudgetSource;
}

export interface TaskUtilizationSummary {
  /** Rounded weekly utilization percentage, if budget is available. */
  percent: number | null;
  /** Shared display label used in chips and detail panel. */
  label: string;
  /** Resolver source reason used for fallback diagnostics. */
  reason: WeeklyBudgetSource;
}

/** Aggregated token usage for a single task across associated runs. */
export interface TaskUsageSummary {
  totalTokens: number;
  runCount: number;
  utilization?: TaskUtilizationSummary;
}

/**
 * Bucketed token totals for one item, plus what they cost.
 *
 * `totalTokens` counts every billed class, cache reads included. On an agent
 * loop cache reads outweigh the other three by roughly an order of magnitude
 * while costing about a tenth as much per token, so `totalTokens` answers "how
 * much context moved", not "what did this cost". {@link costUsd} answers the
 * second question and is what the tree leads with.
 *
 * Every field but `totalTokens` and `runCount` is optional, because a server
 * built before the per-class wire shape sends only those two and the tree must
 * still render against it.
 */
export interface ItemUsageBucket {
  totalTokens: number;
  runCount: number;
  /** Fresh (uncached) input tokens. */
  inputTokens?: number;
  /** Output tokens. */
  outputTokens?: number;
  /** Input tokens written to the prompt cache. Billed above the input rate. */
  cacheCreationTokens?: number;
  /** Input tokens served from the prompt cache. Billed at roughly a tenth. */
  cacheReadTokens?: number;
  /** USD cost, summed from per-run figures priced at each run's own model. */
  costUsd?: number;
}

/**
 * Rolled-up per-item work duration.
 *
 * `totalMs` is the sum of this item's elapsed intervals plus every
 * descendant's `totalMs`. `runningMs` is the portion of `totalMs`
 * currently "live" (open intervals measured from their start to the
 * server clock at response time). `isRunning` is true when any interval
 * in the subtree is open.
 *
 * Mirrors the `ItemDurationTotals` wire shape emitted by the
 * `/api/hench/task-usage` endpoint; the server computes this via rex's
 * `aggregateItemDurations` so the viewer never aggregates tree duration
 * itself. Live-tick rendering multiplies elapsed client time against
 * `runningMs` to avoid re-polling for every frame.
 *
 * @see packages/rex/src/core/item-duration-rollup.ts — canonical aggregator
 */
export interface ItemDurationRollup {
  totalMs: number;
  runningMs: number;
  isRunning: boolean;
}

/**
 * Rolled-up per-item token usage + duration.
 *
 * `self` captures runs that directly targeted this item; `descendants`
 * sums every descendant's `total`; `total = self + descendants`.
 *
 * `duration` is the matching duration rollup so the tree row can render
 * token and duration columns from a single fetch.
 *
 * Mirrors the wire shape emitted by `/api/hench/task-usage`; the server
 * computes this via rex's `aggregateItemTokenUsage` + `aggregateItemDurations`
 * so the viewer never aggregates tree usage itself.
 *
 * @see packages/rex/src/core/item-token-rollup.ts — canonical token aggregator
 * @see packages/rex/src/core/item-duration-rollup.ts — canonical duration aggregator
 */
export interface ItemUsageRollup {
  self: ItemUsageBucket;
  descendants: ItemUsageBucket;
  total: ItemUsageBucket;
  /**
   * Duration rollup added in the combined `{ tokens, duration }` accessor.
   * Optional so older server payloads (pre-combined-accessor) and existing
   * fixtures without duration fields still type-check.
   */
  duration?: ItemDurationRollup;
}

/** Computed stats for a branch of the tree. */
export interface BranchStats {
  total: number;
  completed: number;
  inProgress: number;
  pending: number;
  failing: number;
  deferred: number;
  blocked: number;
  deleted: number;
}
