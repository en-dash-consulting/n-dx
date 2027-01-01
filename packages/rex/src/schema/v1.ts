/**
 * Rex schema v1 — canonical type definitions and domain constants.
 *
 * This is the single source of truth for Rex's data model. All types
 * and constants defined here are re-exported via the schema barrel
 * (`./index.ts`) and the public API (`../public.ts`).
 *
 * ## Cross-package type strategy
 *
 * - **Hench** depends on Rex and uses `import type` for compile-time
 *   contracts. These are erased at runtime, so the packages remain
 *   independently deployable while sharing type safety.
 *
 * - **Web server routes** import types and constants from Rex through
 *   the gateway module (`packages/web/src/server/mcp-deps.ts`), which
 *   re-exports from this file. No duplication needed.
 *
 * - **Web viewer** intentionally duplicates core types (ItemLevel,
 *   ItemStatus, Priority) because the viewer is bundled as standalone
 *   browser code via esbuild and cannot import from Node.js packages.
 *   The duplicates are documented with `@see` back-references and
 *   verified by compile-time consistency tests.
 *
 * When modifying types or constants here, also update:
 *   - packages/web/src/viewer/components/prd-tree/types.ts (viewer types)
 *   - packages/web/tests/unit/server/type-consistency.test.ts
 *
 * @module rex/schema/v1
 */

import type { LLMVendor, TaskWeight } from "@n-dx/llm-client";

/**
 * The schema version string embedded in every PRD document.
 *
 * This constant is the contract between rex and all `.rex/prd.json`
 * consumers: hench (reader/writer via rex-gateway), web server (reader
 * via MCP and REST), and CI (validator). When the schema changes
 * incompatibly, bump the major version to trigger `isCompatibleSchema()`
 * failures at every read boundary, preventing silent data corruption
 * across the three-tier hierarchy (domain → execution → orchestration).
 */
export const SCHEMA_VERSION = "rex/v1";

/**
 * Check if a schema version string is compatible with the current version.
 *
 * Compatibility rules:
 * - Exact match always passes.
 * - Same major version (prefix before `/`) is considered compatible
 *   (e.g. "rex/v1" is compatible with "rex/v1.1" — forward-compatible).
 * - Different prefix or missing version fails.
 *
 * This is a lightweight check that does NOT require Zod. Use it in
 * hot paths (e.g. web server reads) where full validation is too expensive.
 */
export function isCompatibleSchema(version: string | undefined): boolean {
  if (!version) return false;
  if (version === SCHEMA_VERSION) return true;
  // Allow forward-compatible minor versions (e.g. "rex/v1.1" matches "rex/v1")
  return version.startsWith(SCHEMA_VERSION + ".");
}

/**
 * Assert that a document's schema field is compatible with the current version.
 * Throws a descriptive error if the schema is missing or incompatible.
 *
 * Use this at read boundaries (store loads, API handlers) to catch
 * version drift early rather than letting it surface as cryptic type errors.
 */
export function assertSchemaVersion(doc: { schema?: string }): void {
  if (!isCompatibleSchema(doc.schema)) {
    throw new Error(
      `Incompatible PRD schema: found "${doc.schema ?? "(missing)"}",` +
      ` expected "${SCHEMA_VERSION}". ` +
      `Run "rex validate" to check and migrate your PRD.`,
    );
  }
}

export type ItemLevel = "epic" | "feature" | "task" | "subtask";

export type ItemStatus = "pending" | "in_progress" | "completed" | "failing" | "deferred" | "blocked" | "cancelled" | "deleted";

export type Priority = "critical" | "high" | "medium" | "low";

/**
 * How a task was resolved. Tracks whether completion involved actual code
 * changes or just configuration overrides, enabling escalation when zones
 * accumulate too many override-based resolutions.
 */
export type ResolutionType = "code-change" | "config-override" | "acknowledgment" | "deferred" | "unclassified";

// ── Requirements ─────────────────────────────────────────────────

/**
 * Category of a requirement.
 *
 * - `technical`: implementation constraints (language, framework, API compatibility)
 * - `performance`: latency, throughput, resource usage targets
 * - `security`: authentication, authorization, data protection
 * - `accessibility`: WCAG compliance, screen reader support
 * - `compatibility`: browser, OS, device support matrix
 * - `quality`: code coverage, lint rules, documentation standards
 */
export type RequirementCategory =
  | "technical"
  | "performance"
  | "security"
  | "accessibility"
  | "compatibility"
  | "quality";

/**
 * How a requirement should be validated.
 *
 * - `automated`: a command/script can verify it (exit 0 = pass)
 * - `manual`: requires human inspection and sign-off
 * - `metric`: a numeric threshold must be met (parsed from output)
 */
export type RequirementValidationType = "automated" | "manual" | "metric";

/**
 * A structured requirement that can be attached to any PRD item.
 *
 * Requirements are first-class objects within the PRD tree.
 * They carry their own acceptance criteria, validation strategy,
 * and optional automation command so hench can verify compliance
 * before marking a task complete.
 */
export interface Requirement {
  /** Unique identifier (UUID). */
  id: string;
  /** Human-readable title. */
  title: string;
  /** Detailed description of the requirement. */
  description?: string;
  /** Requirement category. */
  category: RequirementCategory;
  /** How this requirement is validated. */
  validationType: RequirementValidationType;
  /** Measurable acceptance criteria for this requirement. */
  acceptanceCriteria: string[];
  /**
   * Shell command that validates this requirement (for `automated` or `metric` types).
   * Exit code 0 = pass. For `metric` type, stdout should contain the measured value.
   */
  validationCommand?: string;
  /**
   * Numeric threshold for `metric` validation type.
   * The measured value (from validationCommand stdout) must be >= this threshold.
   */
  threshold?: number;
  /** Priority of this requirement. */
  priority?: Priority;
}

/**
 * Audit marker persisted on items created by explicitly overriding
 * duplicate protection in smart-add flows.
 */
export interface DuplicateOverrideMarker {
  /** Fixed marker type for downstream filtering/reporting. */
  type: "duplicate_guard_override";
  /** Duplicate reason category (e.g. exact_title, semantic_title). */
  reason: string;
  /** Stable reference combining reason + matched item id. */
  reasonRef: string;
  /** Existing PRD item id that was matched as duplicate. */
  matchedItemId: string;
  /** Existing PRD item title that was matched as duplicate. */
  matchedItemTitle: string;
  /** Existing PRD item level that was matched as duplicate. */
  matchedItemLevel: ItemLevel;
  /** Existing PRD item status that was matched as duplicate. */
  matchedItemStatus: ItemStatus;
  /** Timestamp when the override-created item was persisted. */
  createdAt: string;
}

/**
 * Provenance entry for a proposal node that was merged into an existing item
 * during smart-add duplicate resolution.
 */
export interface MergedProposalRecord {
  /** Stable node key from the proposal set (e.g. p0:task:0:1). */
  proposalNodeKey: string;
  /** Human-readable proposal title that was merged. */
  proposalTitle: string;
  /** Proposal node level in the generated structure. */
  proposalKind: "epic" | "feature" | "task";
  /** Duplicate-reason category used for this merge. */
  reason: string;
  /** Similarity score that triggered duplicate detection. */
  score: number;
  /** Timestamp when the merge was applied. */
  mergedAt: string;
  /** Merge source identifier. */
  source: "smart-add";
}

/**
 * Commit attribution: hash, author, and timestamp of a commit
 * associated with this PRD item. Array accumulates as an item
 * is touched across multiple commits (especially for items
 * completed across multiple commits).
 */
export interface CommitAttribution {
  /** Full git commit SHA-1 hash (40 hex characters). */
  hash: string;
  /** Commit author name (from git config or commit object). */
  author: string;
  /** Author email address. */
  authorEmail: string;
  /** ISO 8601 timestamp of the commit. */
  timestamp: string;
  /** Optional commit message (first line). */
  message?: string;
}

/**
 * Sync lifecycle state of a single work-item linkage.
 * - `pending`: link recorded locally, not yet pushed to / confirmed with the remote system
 * - `synced`: the last sync with the remote system succeeded
 * - `error`: the last sync attempt failed (see `error` for detail)
 */
export type WorkItemSyncState = "pending" | "synced" | "error";

/**
 * A link between a PRD item and a downstream work-tracking item in an
 * integrated system (Notion, Jira, GitHub Projects, Asana, …).
 *
 * This is the common, system-agnostic linkage model shared by all
 * work-tracking integrations. A PRD item may carry multiple links (e.g. one
 * Notion page and one GitHub issue). Link identity is (`system`, `workItemId`).
 */
export interface WorkItemLink {
  /** Integrated system identifier, e.g. "notion" | "jira" | "github" | "asana". */
  system: string;
  /** Opaque identifier of the work item within the remote system (page id, issue key, …). */
  workItemId: string;
  /** Optional deep link to the work item in the remote system. */
  url?: string;
  /** Optional human-readable label/title of the remote work item. */
  title?: string;
  /** Latest known status of the remote work item, in the remote system's own vocabulary. */
  remoteStatus?: string;
  /** Sync lifecycle state of this linkage. Treated as "pending" when absent. */
  syncState?: WorkItemSyncState;
  /** ISO 8601 timestamp of the last successful sync of this link. */
  lastSyncedAt?: string;
  /** Error detail when `syncState` is "error". */
  error?: string;
}

/** All valid requirement categories as a Set. */
export const VALID_REQUIREMENT_CATEGORIES = new Set<RequirementCategory>([
  "technical",
  "performance",
  "security",
  "accessibility",
  "compatibility",
  "quality",
]);

/** All valid validation types as a Set. */
export const VALID_VALIDATION_TYPES = new Set<RequirementValidationType>([
  "automated",
  "manual",
  "metric",
]);

/** Type guard: narrows a string to RequirementCategory. */
export function isRequirementCategory(value: string | undefined): value is RequirementCategory {
  return value !== undefined && VALID_REQUIREMENT_CATEGORIES.has(value as RequirementCategory);
}

/** Type guard: narrows a string to RequirementValidationType. */
export function isValidationType(value: string | undefined): value is RequirementValidationType {
  return value !== undefined && VALID_VALIDATION_TYPES.has(value as RequirementValidationType);
}

/**
 * A single active work interval. An interval with no `end` is open — the item
 * is currently in `in_progress` status. Intervals accumulate: re-opening a
 * completed task appends a new interval rather than overwriting the prior one.
 */
export interface ActiveInterval {
  /** ISO timestamp when work started (entered `in_progress`). */
  start: string;
  /** ISO timestamp when work paused/completed. Absent if still running. */
  end?: string;
}

/**
 * Run settings saved on a task: how `ndx work` should run it. Every key is
 * optional; an absent key falls back to `hench.*`, then `llm.*`, then the
 * default, and a CLI flag overrides any of them. Keys match hench's task-scope
 * run options (plus `contextNotes`), with `model` split into `tier` + `models`
 * and `reviewModel` into `reviewTier` + `reviewModels`; pinned by
 * `tests/e2e/run-options-contract.test.js`.
 *
 * Vendor-agnostic: a task may be saved under one vendor and run under another,
 * so model intent is a portable tier plus optional exact pins per vendor,
 * never a bare model id. On vendor V `ndx work` applies (PR 3) the agent model
 * as CLI flag > `models[V]` > `tier` (`llm.tiers.V.<tier>`, then the built-in
 * tier table) > `hench.models.V` > `llm.*` > default, and the reviewer as
 * `--review-model` > `reviewModels[V]` > `reviewTier` > `llm.V.reviewModel` /
 * `llm.reviewModel` > vendor default.
 *
 * Launch-time options (workspace, allowDirty, fresh, resetDeferred) are chosen
 * per launch and are never saved here. Validate with `validateRunSettings`.
 */
export interface RunSettings {
  /** Portable model weight, resolved to a model per vendor at run time. */
  tier?: RunSettingTier;
  /** Exact agent model per vendor; each id at most {@link RUN_SETTING_MODEL_MAX_BYTES} UTF-8 bytes. */
  models?: RunSettingModels;
  provider?: "cli" | "api";
  permissionMode?: "default" | "acceptEdits" | "bypassPermissions";
  review?: boolean;
  /**
   * How the task is reviewed: `off`, `self` (the executor's vendor reviews) or
   * `pair` (another vendor reviews and the executor fixes). Outranks `review`
   * when both are saved.
   */
  reviewMode?: RunSettingReviewMode;
  /** The pair reviewer. Must differ from the executor's vendor at run time. */
  reviewVendor?: RunSettingReviewVendor;
  /** Portable model weight for the reviewer. */
  reviewTier?: RunSettingTier;
  /** Exact reviewer model per vendor; same bounds as `models`. */
  reviewModels?: RunSettingModels;
  reviewOptional?: boolean;
  /** `false` is meaningful: it re-enables a gate hench config skips. */
  skipTestGate?: boolean;
  /** Integer, {@link RUN_SETTING_MAX_TURNS_MIN}..{@link RUN_SETTING_MAX_TURNS_MAX}. */
  maxTurns?: number;
  /** Non-negative safe integer; 0 means unlimited. */
  tokenBudget?: number;
  /** Notes for the agent, at most {@link RUN_SETTING_CONTEXT_NOTES_MAX_BYTES} UTF-8 bytes. */
  contextNotes?: string;
}

/** The portable tiers: llm-client's `TaskWeight` values. */
export const RUN_SETTING_TIERS = ["light", "standard", "heavy"] as const satisfies ReadonlyArray<TaskWeight>;
export type RunSettingTier = (typeof RUN_SETTING_TIERS)[number];

/** Review modes a task may save; the same three `hench.review.mode` takes. */
export const RUN_SETTING_REVIEW_MODES = ["off", "self", "pair"] as const;
export type RunSettingReviewMode = (typeof RUN_SETTING_REVIEW_MODES)[number];

/** Vendors that can review: those with a CLI to spawn. */
export const RUN_SETTING_REVIEW_VENDORS = ["claude", "codex"] as const satisfies ReadonlyArray<LLMVendor>;
export type RunSettingReviewVendor = (typeof RUN_SETTING_REVIEW_VENDORS)[number];

/** Model ids keyed by vendor name (`LLM_VENDORS`); at least one entry when present. */
export type RunSettingModels = Partial<Record<LLMVendor, string>>;

/** Every key a {@link RunSettings} block may hold, in command-line-ish order. */
export const RUN_SETTING_KEYS = [
  "tier",
  "models",
  "provider",
  "permissionMode",
  "review",
  "reviewMode",
  "reviewVendor",
  "reviewTier",
  "reviewModels",
  "reviewOptional",
  "skipTestGate",
  "maxTurns",
  "tokenBudget",
  "contextNotes",
] as const satisfies ReadonlyArray<keyof RunSettings>;

export const RUN_SETTING_MODEL_MAX_BYTES = 256;
export const RUN_SETTING_CONTEXT_NOTES_MAX_BYTES = 8 * 1024;
export const RUN_SETTING_MAX_TURNS_MIN = 1;
export const RUN_SETTING_MAX_TURNS_MAX = 500;

export interface PRDItem {
  id: string;
  title: string;
  status: ItemStatus;
  level: ItemLevel;
  /** Git branch the item originated from or was last attributed to. */
  branch?: string;
  /** PRD source file the item originated from or was last written to. */
  sourceFile?: string;
  /**
   * Optional short name the dashboard shows in place of the title, which stays
   * the full name. The shown name (short title, else title) is unique among
   * open items (`core/short-title.ts`). Intent on v2 change-layer nodes.
   */
  shortTitle?: string;
  /**
   * One or two plain sentences for a reader who does not write code: what the
   * work does and why it is worth doing. Shown in place of the title when
   * present; replaces neither the title nor the description. Stored as intent
   * on v2 change-layer nodes; on v1 it round-trips as an unknown field.
   */
  summary?: string;
  description?: string;
  acceptanceCriteria?: string[];
  priority?: Priority;
  /**
   * Leads the Inbox and the Open changes list ahead of unflagged items, on top
   * of `priority`. Carried by a v2 change (intent) or a v1 epic (an unknown
   * field there); see `core/prioritized.ts`. Written only as `true`.
   */
  prioritized?: boolean;
  tags?: string[];
  source?: string;
  blockedBy?: string[];
  /**
   * Identity string of the person this item is assigned to, in the same
   * "Name <email>" form `core/identity.ts` resolves for the current actor.
   * Optional and round-trips through the folder tree via the generic
   * unknown-field path (like `lastModifiedBy`); omitted entirely when unset.
   * Never read by `findNextTask`/`findActionableTasks` unless a caller opts
   * in via `PrioritizationOptions.assignee` (`ndx work --mine`) — a tree with
   * no `assignee` fields at all selects exactly as it always has.
   */
  assignee?: string;
  /** Structured requirements associated with this item. */
  requirements?: Requirement[];
  /**
   * Whether `rex ready` last evaluated this item as ready to work: it has at
   * least one automated or metric requirement (own or inherited) and no open
   * blocker. Written only as `true`; a no-longer-qualifying item has the
   * field cleared rather than flipped to `false`; so absence always means
   * "not currently ready" (either never evaluated, or evaluated and found
   * not ready) rather than a stale positive. Recomputed by `rex ready`, not
   * maintained automatically by other mutations. Never read by task
   * selection (`findNextTask`) — a tree with no `ready` fields at all
   * selects exactly as it always has.
   */
  ready?: boolean;
  /** ISO timestamp of the first transition into `in_progress`. Preserved across re-opens. */
  startedAt?: string;
  /** ISO timestamp of the latest transition into `completed`. Cleared if the item is re-opened. */
  completedAt?: string;
  /** ISO timestamp of the most recent transition out of `in_progress` into a terminal state. Cleared when work resumes. */
  endedAt?: string;
  /**
   * Append-only log of work intervals. Each `in_progress` entry pushes a new
   * open interval; leaving `in_progress` closes the last one. Re-opening a
   * completed task appends a new interval without mutating earlier ones, so
   * cumulative duration can be derived by summing `end - start` across the list.
   */
  activeIntervals?: ActiveInterval[];
  failureReason?: string;
  /** How this item was resolved (code change, config override, etc.). */
  resolutionType?: ResolutionType;
  /** Brief description of how the resolution was achieved. */
  resolutionDetail?: string;
  /** Present only when duplicate protection was explicitly overridden. */
  overrideMarker?: DuplicateOverrideMarker;
  /** Present when duplicate proposals were merged into this existing item. */
  mergedProposals?: MergedProposalRecord[];
  /** Commits (SHA hash + author + timestamp) associated with this item. */
  commits?: CommitAttribution[];
  /** Links to downstream work-tracking items (Notion, Jira, GitHub, Asana, …). */
  links?: WorkItemLink[];
  /**
   * ISO timestamp of the last local write. Stamped by every store adapter on
   * `addItem`/`updateItem` — see `stampModified` in core/sync.ts.
   */
  lastModified?: string;
  /**
   * Who last wrote the item, as resolved by core/identity.ts. Declared here
   * rather than left to the index signature because the auto-completion
   * cascade must read it back to preserve it (`WriteOptions.preserveModifiedBy`,
   * GitHub #368), and `unknown` made that read a cast.
   */
  lastModifiedBy?: string;
  /**
   * Saved run settings for this item. Never `{}`: an empty block is the
   * same as none and is not written.
   */
  run?: RunSettings;
  children?: PRDItem[];
  [key: string]: unknown;
}

export interface PRDDocument {
  schema: string;
  title: string;
  items: PRDItem[];
  [key: string]: unknown;
}

/** Token/cost budget thresholds for usage warnings. */
export interface BudgetThresholds {
  /** Maximum total tokens (input + output). 0 = unlimited. */
  tokens?: number;
  /** Maximum estimated cost in USD. 0 = unlimited. */
  cost?: number;
  /**
   * Warning threshold as a percentage (0–100).
   * Warn when usage reaches this percentage of the budget.
   * Default: 80.
   */
  warnAt?: number;
  /** Abort operations when budget is exceeded. Default: false. */
  abort?: boolean;
}

/** Level-of-Effort estimation and decomposition thresholds (stored in config.json). */
export interface LoEConfig {
  /**
   * Maximum task size in engineer-weeks before automatic decomposition.
   * Tasks with LoE exceeding this threshold are broken into smaller children.
   * Default: 2.
   */
  taskThresholdWeeks?: number;
  /**
   * Maximum recursion depth for decomposition.
   * Prevents runaway decomposition of deeply nested items.
   * Default: 2.
   */
  maxDecompositionDepth?: number;
  /**
   * Maximum number of proposal task items per input description before
   * triggering a secondary LLM consolidation pass. When the LLM produces
   * more tasks than this ceiling, a re-consolidation prompt is sent to
   * reduce over-granular output.
   * Default: 10.
   */
  proposalCeiling?: number;
}

/** Default LoE configuration values. */
export const LOE_DEFAULTS = {
  taskThresholdWeeks: 2,
  maxDecompositionDepth: 2,
  proposalCeiling: 10,
} as const;

/** Configuration for a single facet dimension (stored in config.json). */
export interface FacetDefinition {
  label: string;
  values: string[];
  required?: boolean;
}

export interface RexConfig {
  schema: string;
  project: string;
  adapter: string;
  validate?: string;
  test?: string;
  sourcevision?: string;
  model?: string;
  budget?: BudgetThresholds;
  /** Level-of-Effort estimation thresholds for proposal decomposition. */
  loe?: LoEConfig;
  /** Facet dimensions for item classification (e.g. component, concern). */
  facets?: Record<string, FacetDefinition>;
  /** Structural health thresholds — warn when PRD shape degrades. */
  structureHealth?: StructureHealthThresholds;
  /**
   * Content-similarity threshold for title-collision routing during `rex add`.
   *
   * When two siblings share the same normalized title, their descriptions and
   * acceptance criteria are compared. If the similarity score is **at or above**
   * this threshold the items are treated as true duplicates and merged via the
   * reshape merge path. If the score is **below** the threshold they are treated
   * as semantically distinct and routed to the LLM rename path.
   *
   * Range: 0–1 (inclusive). Default: 0.5.
   */
  titleCollisionSimilarityThreshold?: number;
  /** Opt in to `rex codeowners`: CODEOWNERS files generated from the product layer's stewards. Off unless true. */
  codeOwners?: boolean;
  /**
   * Have the model write a short title (ten words or fewer) for a new or
   * retitled item whose title runs longer, and ask for one in analyze
   * proposals. On unless false. See `core/short-title-policy.ts`.
   */
  generateShortTitles?: boolean;
  /**
   * How much of the acting identity a PRD write stamps as `lastModifiedBy`:
   * `"full"` (`Name <email>`, the default), `"name"` (the git user name only)
   * or `"none"` (no author; `lastModified` is still stamped). Existing stamps
   * are never rewritten. See `resolveStampActor` in core/identity.ts.
   */
  attribution?: "full" | "name" | "none";
  future?: Record<string, unknown>;
  [key: string]: unknown;
}

/** Configurable thresholds for PRD structural health checks. */
export interface StructureHealthThresholds {
  /** Maximum number of top-level epics before warning (default: 15). */
  maxTopLevelEpics?: number;
  /** Maximum tree depth before warning (default: 5). */
  maxTreeDepth?: number;
  /** Maximum children per container before warning (default: 20). */
  maxChildrenPerContainer?: number;
  /** Minimum children per container before warning (default: 2). */
  minChildrenPerContainer?: number;
  /** Maximum criteria per capability, own plus inherited, before warning (default: 15). */
  maxCriteriaPerCapability?: number;
}

export interface LogEntry {
  timestamp: string;
  event: string;
  itemId?: string;
  detail?: string;
  [key: string]: unknown;
}

/** Token usage from a Claude API call. */
export interface TokenUsage {
  input: number;
  output: number;
  cacheCreationInput?: number;
  /** The part of `cacheCreationInput` kept for 1 hour. It only sets the price: never add it to a total. */
  cacheCreation1hInput?: number;
  cacheReadInput?: number;
}

/** Aggregated token usage across one or more LLM calls. */
export interface AnalyzeTokenUsage {
  /** Number of LLM calls made. */
  calls: number;
  /** Total input tokens across all calls. */
  inputTokens: number;
  /** Total output tokens across all calls. */
  outputTokens: number;
  /** LLM vendor used for this token event (e.g. "claude", "codex"). */
  vendor?: string;
  /** Model used for this token event. */
  model?: string;
  /** Total cache creation input tokens (if any). */
  cacheCreationInputTokens?: number;
  /** The part of `cacheCreationInputTokens` kept for 1 hour. It only sets the price: never add it to a total. */
  cacheCreation1hInputTokens?: number;
  /** Total cache read input tokens (if any). */
  cacheReadInputTokens?: number;
}

/**
 * Canonical priority ordering — lower number = higher priority.
 * This is the single source of truth for priority sort order.
 */
export const PRIORITY_ORDER: Record<Priority, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

/**
 * Valid parent levels for each item level.
 *
 * - `null` entries mean the level can be a root (no parent required).
 * - Multiple entries mean several parent levels are accepted (e.g. a task
 *   can live under a feature *or* directly under an epic).
 * - Subtasks can now have subtask parents for recursive nesting.
 */
export const LEVEL_HIERARCHY: Record<ItemLevel, Array<ItemLevel | null>> = {
  epic: [null],
  feature: ["epic"],
  task: ["feature", "epic"],
  subtask: ["task", "subtask"],
};

// ── Validation sets ────────────────────────────────────────────────

/** All valid item levels as a Set (derived from LEVEL_HIERARCHY keys). */
export const VALID_LEVELS = new Set<ItemLevel>(
  Object.keys(LEVEL_HIERARCHY) as ItemLevel[],
);

/**
 * All valid item statuses as a Set.
 * Includes "deleted" — downstream consumers may exclude it for API-settable
 * status lists (e.g. the web server's VALID_STATUSES omits "deleted").
 */
export const VALID_STATUSES = new Set<ItemStatus>([
  "pending",
  "in_progress",
  "completed",
  "failing",
  "deferred",
  "blocked",
  "cancelled",
  "deleted",
]);

/** All valid priority values as a Set (derived from PRIORITY_ORDER keys). */
export const VALID_PRIORITIES = new Set<Priority>(
  Object.keys(PRIORITY_ORDER) as Priority[],
);

// ── Child level inference ──────────────────────────────────────────

/**
 * Map parent level → default child level for inference.
 * Used when adding items under a parent without specifying a level.
 * Subtasks can now have subtask children (recursive nesting).
 */
export const CHILD_LEVEL: Record<ItemLevel, ItemLevel | null> = {
  epic: "feature",
  feature: "task",
  task: "subtask",
  subtask: "subtask",
};

// ── Type guards ────────────────────────────────────────────────────

/** Type guard: narrows a string to Priority if it's a valid priority value. */
export function isPriority(value: string | undefined): value is Priority {
  return value !== undefined && VALID_PRIORITIES.has(value as Priority);
}

/** Type guard: narrows a string to ItemLevel if it's a valid level value. */
export function isItemLevel(value: string | undefined): value is ItemLevel {
  return value !== undefined && VALID_LEVELS.has(value as ItemLevel);
}

/** Type guard: narrows a string to ItemStatus if it's a valid status value. */
export function isItemStatus(value: string | undefined): value is ItemStatus {
  return value !== undefined && VALID_STATUSES.has(value as ItemStatus);
}

export function DEFAULT_CONFIG(project: string): RexConfig {
  return {
    schema: SCHEMA_VERSION,
    project,
    adapter: "file",
    sourcevision: "auto",
  };
}
