/**
 * Public API for the rex package.
 *
 * ## API philosophy: runtime functions + types
 *
 * Rex is consumed as a **library** by hench (via `prd/ops.ts` gateway).
 * This public API therefore exports runtime functions for store access,
 * tree manipulation, and task selection — everything hench needs to
 * manage PRD state programmatically.
 *
 * Each package's public surface reflects its actual consumption pattern —
 * see PACKAGE_GUIDELINES.md for the full decision tree and comparison table.
 *
 * ## Configuration
 *
 * `DEFAULT_CONFIG(project)` is exported for consumers that need to generate
 * default Rex configurations programmatically (e.g., init scripts, tooling).
 * Note it requires a project name parameter.
 *
 * ## Architectural isolation
 *
 * Rex depends only on `@n-dx/llm-client` (the shared foundation)
 * and has **no dependency on hench or sourcevision**. This strict
 * one-way dependency ensures the monorepo's DAG remains acyclic:
 *
 * ```
 *   hench → rex → claude-client ← sourcevision
 * ```
 *
 * ## Cross-package imports
 *
 * Hench uses `import type { PRDStore, PRDItem, ... } from "rex"` for
 * compile-time type safety. These `import type` statements are erased
 * during compilation and create zero runtime coupling — the packages
 * remain independently deployable.
 *
 * Runtime imports from rex are funnelled through a single gateway module
 * (`hench/src/prd/ops.ts`) to keep the cross-package surface explicit
 * and auditable.
 *
 * Zod schemas are NOT exported here. Consumers that need document
 * validation should import directly from `rex/src/schema/validate.js`.
 * The exception is `validateRunSettings`, a plain function every `run`
 * writer must share so the rules cannot fork.
 *
 * @module rex/public
 */

// ---- Store ------------------------------------------------------------------

export {
  resolveStore,
  PRD_FILENAME,
  PRD_CACHE_DIRNAME,
  PRD_TREE_DIRNAME,
  TREE_META_FILENAME,
  SELF_HEAL_TAG,
} from "./store/index.js";

// Cross-worktree task claims (git common dir)
export {
  openClaimsStore,
  claimsStorePath,
  resolveClaimHolder,
  defaultIsPidAlive,
  NOOP_CLAIMS_STORE,
  DEFAULT_CLAIM_TTL_MS,
  CLAIMS_DIRNAME,
  CLAIMS_FILENAME,
} from "./store/claims.js";
export type { ClaimsStore, ClaimsStoreOptions, ClaimOptions, ClaimResult, ClaimHolder, ClaimOwner, TaskClaim, ClaimHoldReason, PendingCompletion, ReleaseOptions } from "./store/claims.js";
export type { PRDStore, SaveFileReport } from "./store/contracts.js";
export { takeSaveFileReport } from "./store/contracts.js";

// ---- Store: the PRD model (product + change layers) --------------------------
// EXPERIMENTAL, from here to the migrations section's end: these helpers are
// outside the declared freeze (docs/architecture/public-surface.md, "Rex
// TypeScript helpers"), so their TypeScript signatures may change in a patch
// release. Not what they return through MCP: productReport, capabilityReport,
// prdStatusReport and suggestPlacement are get_product, get_capability,
// get_prd_status and place_change's results, which are soft-frozen, and the
// node types are the soft-frozen rex/v2 schema. docs/packages/rex.md lists
// what this covers.
// One reader for both layouts. A v1 tree reads as changes only (V1_LEVEL_TYPES:
// epics and features become changes), so a consumer such as the dashboard's
// Product and Changes views or the Graview projection holds one code path over
// any repository. Zod schemas for the v2 node shapes stay internal.

export { loadPrdModel, prdLayout, rexDirHoldsPrd, V1_LEVEL_TYPES, NEWEST_SCHEMA, SchemaSkewError } from "./store/prd-model-reader.js";
export type { PrdModel, LoadPrdModelOptions, FolderStateKeys } from "./store/prd-model-reader.js";

// ---- Schema: v2 node types ---------------------------------------------------

export { SCHEMA_VERSION_V2, PRODUCT_NODE_TYPES, CHANGE_NODE_TYPES, NODE_TYPES } from "./schema/v2.js";
export type {
  NodeType, ProductNodeType, ChangeNodeType, Layer,
  NodeIntent, AreaIntent, CapabilityIntent, ConstraintIntent, ChangeIntent, TaskIntent, SubtaskIntent,
  ItemState, V2Node, AreaNode, CapabilityNode, ConstraintNode, ChangeNode, TaskNode, SubtaskNode,
  Amendment, AmendmentDelta, Criterion, DiscoveredFrom, CheckResult,
} from "./schema/v2.js";

// ---- Schema: v2 tree index ---------------------------------------------------

export { indexTree, isAppliedChange, isOpenChange, isBuildingChange, isInboxChange, awaitsPlacement, specHash, nodeSpec } from "./schema/v2-rules.js";
export type { V2Tree, RuleNode, TreeIndex, TreeEntry as V2TreeEntry, IndexOptions } from "./schema/v2-rules.js";

// ---- Core: change placement --------------------------------------------------
// Rank where an open change belongs and record the choice: the same core the
// CLI (`rex change place`) and MCP (`place_change`) call. `placementStrength`
// holds the strength bands, so no surface keeps its own thresholds.
// `recordProposal` records a new capability or constraint when nothing fits.
// `recordUnplacement` takes back one touches.

// `draftChangePlacement` asks the configured `prd.place` text model for a pick
// or a proposal and writes nothing; a drafted proposal has no target, so
// accepting it through `recordProposal` mints the new node's id.

export { suggestPlacement, suggestPlacements, recordPlacement, recordProposal, recordUnplacement, ChangePlacementError } from "./core/change-place.js";
export type {
  ChangePlacementErrorKind, PlacementSuggestion, PlacementSuggestionResult, SuggestedPlacementCandidate, SuggestedPlacementRow, RecordPlacementInput, RecordPlacementResult,
  RecordProposalInput, RecordProposalOptions, RecordProposalResult, PlacementDraft, DraftedProposal,
} from "./core/change-place.js";
export { draftChangePlacement } from "./analyze/place-draft.js";
export type { DraftChangePlacementOptions, ChangePlacementDraft } from "./analyze/place-draft.js";
export { placementStrength, PLACEMENT_STRONG_SCORE, PLACEMENT_POSSIBLE_SCORE } from "./core/placement.js";
export type { PlacementCandidate, PlacementProposal, PlacementStrength } from "./core/placement.js";

// ---- Core: product edges, status and realization -----------------------------
// The derived relations a v2 tree implies: which changes touch a product node,
// which constraints bind it, what it shares changes with, and (through the
// N-DX-Item trailers) which commits, files and zones realize a capability.

export { computeAreaLinks, computeEdges, computeRealizedBy, deriveChangeKind, resolveNode, trailerIds, CHANGE_KINDS } from "./core/product-edges.js";
export type { AreaLink, ProductEdges, CoChange, Realization, RealizedByOptions, ChangeKind } from "./core/product-edges.js";
export { loadTrailerCommits, loadCommitFiles } from "./core/change-commits.js";
export type { ChangeCommitsOptions, TrailerCommit } from "./core/change-commits.js";
export { computeLandings, listReleaseTags, releasesContaining } from "./core/change-landing.js";
export type { ChangeLanding, ReleaseTag } from "./core/change-landing.js";

// ---- Migrations: the v1-to-v2 plan's rules stage ----------------------------
// Pure and deterministic: where each v1 item lands in v2 (an epic an area, a
// feature with completed work a capability, work under them changes placed on
// them) and the template capability specs. A proposal for review; nothing
// here writes.
export { classifyV1Tree, DEFAULT_PRODUCT_NAMES } from "./migrations/v1-to-v2/migration-plan.js";
export { capabilityCodeFiles } from "./migrations/v1-to-v2/migration-plan.js";
export type { MigrationPlan, PlanEntry, PlanTargetType, ProposedArea, ProposedConstraint, ClassifyOptions } from "./migrations/v1-to-v2/migration-plan.js";
export { draftCapabilitySpecs } from "./migrations/v1-to-v2/capability-spec.js";
export type { CapabilitySpecDraft, SpecCriterion, SpecDraftOptions } from "./migrations/v1-to-v2/capability-spec.js";
export { computeProductStatus, INTENT_STATUSES, HEALTH_VALUES } from "./core/product-status.js";
export type { IntentStatus, Health, ProductStatus } from "./core/product-status.js";
export { productReport, capabilityReport, prdStatusReport } from "./core/product-report.js";
export type {
  ProductReportNode, CapabilityReport, RelatedChange, ChangePageOptions,
  PrdStatusReport, ChangeCounts, AreaStatus, ReleaseStatus,
} from "./core/product-report.js";

// ---- Markdown serializer / parser ------------------------------------------

export { serializeDocument } from "./store/markdown-serializer.js";
export { parseDocument, MarkdownParseError } from "./store/markdown-parser.js";
export type { ParseResult } from "./store/markdown-parser.js";

// ---- Folder-tree parser -----------------------------------------------------

export { parseFolderTree } from "./store/folder-tree-parser.js";
export type { ParseWarning, FolderParseResult } from "./store/folder-tree-parser.js";

// ---- Folder-tree serializer -------------------------------------------------

export {
  serializeFolderTree,
  slugify,
  slugifyTitle,
  resolveSiblingSlugs,
  findTreeIdentityFaults,
  findNonConformingSlugs,
  SLUG_RULE_VERSION,
} from "./store/folder-tree-serializer.js";
export {
  assertSlugRuleWritable,
  checkTreeConformance,
  readSlugRuleMarker,
  SlugRuleMismatchError,
} from "./store/slug-rule-guard.js";
export type { TreeConformanceRefusal } from "./store/slug-rule-guard.js";
export type {
  SerializeResult,
  TreeIdentityFault,
  SlugMismatch,
} from "./store/folder-tree-serializer.js";

// ---- Title-to-filename normalization ----------------------------------------

export { titleToFilename } from "./store/title-to-filename.js";

// ---- Store: git branch helpers and PRD filename composers ------------------

export {
  sanitizeBranchName,
  resolveGitBranch,
  getFirstCommitDate,
  generatePRDFilename,
  resolvePRDFilename,
  currentWorkSetBranch,
} from "./store/branch-naming.js";

// ---- Store: branch-scoped PRD discovery and resolution ---------------------

export {
  discoverPRDFiles,
  parsePRDBranchSegment,
  parsePRDFileDate,
  findPRDFileForBranch,
  resolvePRDFile,
} from "./store/prd-discovery.js";
export type { PRDFileResolution } from "./store/prd-discovery.js";

// ---- Store: legacy PRD migration -------------------------------------------

export { migrateLegacyPRD } from "./store/prd-migration.js";
export type { MigrationResult } from "./store/prd-migration.js";
export {
  migrateJsonPrdToMarkdown,
  PRD_MARKDOWN_FILENAME,
  PRDMarkdownMigrationError,
} from "./store/prd-md-migration.js";
export type { MarkdownMigrationResult } from "./store/prd-md-migration.js";
export {
  ensureLegacyPrdMigrated,
  LegacyPrdMigrationError,
} from "./store/ensure-legacy-prd-migrated.js";
export type { LegacyPrdMigrationResult } from "./store/ensure-legacy-prd-migrated.js";

// ---- Schema types & constants -----------------------------------------------

export type {
  PRDItem, PRDDocument, ItemLevel, ItemStatus, Priority, ResolutionType, RexConfig,
  RequirementCategory, RequirementValidationType, Requirement,
  FacetDefinition, LoEConfig, ActiveInterval, RunSettings,
} from "./schema/v1.js";
export {
  SCHEMA_VERSION,
  isCompatibleSchema,
  assertSchemaVersion,
  PRIORITY_ORDER,
  LEVEL_HIERARCHY,
  VALID_LEVELS,
  VALID_STATUSES,
  VALID_PRIORITIES,
  VALID_REQUIREMENT_CATEGORIES,
  VALID_VALIDATION_TYPES,
  CHILD_LEVEL,
  LOE_DEFAULTS,
  isPriority,
  isItemLevel,
  isItemStatus,
  isRequirementCategory,
  isValidationType,
  DEFAULT_CONFIG,
  RUN_SETTING_KEYS,
} from "./schema/v1.js";

// The one `run` validator every writer shares (MCP, CLI, web, hench).
export { validateRunSettings } from "./schema/validate.js";
export type { RunSettingsCheck } from "./schema/validate.js";

// ---- Schema: level helpers --------------------------------------------------

export type { LevelDisplay } from "./schema/levels.js";
export {
  isRootLevel,
  isWorkItem,
  isContainerLevel,
  isLeafLevel,
  isValidLevel,
  getLevelLabel,
  getLevelPlural,
  getLevelEmoji,
  getLevelDisplayMap,
  getChildLevel,
  getParentLevels,
  getAllLevels,
  getWorkItemLevels,
  getContainerLevels,
  formatLevelSummary,
  setLevelDisplay,
  resetLevelDisplay,
} from "./schema/levels.js";

// ---- Core: tree utilities ---------------------------------------------------

export {
  findItem, resolveItem, walkTree, collectAllIds,
  insertChild, updateInTree, removeFromTree,
} from "./core/tree.js";
export type { TreeEntry } from "./core/tree.js";

// ---- Core: tree diff --------------------------------------------------------
// One definition of "how do these two PRD trees differ", shared by
// `rex tree-diff`, the dashboard's Workspaces board, and the pull-request
// summary. Consumers pass their own comparedFields where they have a
// published contract of their own.

export { diffTrees, TREE_DIFF_COMPARED_FIELDS } from "./core/tree-diff.js";
export type {
  TreeDiff,
  TreeDiffCounts,
  TreeDiffOptions,
  DiffItemRef,
  DiffEntry,
  DiffChangedEntry,
  DiffMovedEntry,
  DiffFieldChange,
} from "./core/tree-diff.js";

// ---- Core: stats ------------------------------------------------------------

export { computeStats } from "./core/stats.js";
export type { TreeStats } from "./core/stats.js";

// ---- Core: work-item linkage model ------------------------------------------

export {
  getLinks,
  findLink,
  upsertLink,
  removeLink,
  updateLinkSyncState,
} from "./core/work-item-link.js";
export type { WorkItemLinkSyncPatch } from "./core/work-item-link.js";
export type { WorkItemLink, WorkItemSyncState } from "./schema/index.js";

// ---- Core: deletion ---------------------------------------------------------

export { deleteItem, cleanBlockedByRefs } from "./core/delete.js";
export { removeEpic } from "./core/remove-epic.js";
export type { RemoveEpicResult } from "./core/remove-epic.js";
export { removeTask } from "./core/remove-task.js";
export type { RemoveTaskResult, ParentAutoCompletion } from "./core/remove-task.js";
export { preCheckFeatureDeletion, removeFeature } from "./core/remove-feature.js";
export type {
  DeletionPreCheck, RemoveFeatureResult,
  ExternalDependent, SyncedItem,
} from "./core/remove-feature.js";

// ---- Core: task selection ---------------------------------------------------

export {
  findNextTask,
  findActionableTasks,
  collectCompletedIds,
  explainSelection,
  extractTaskKeywords,
  matchTasksByKeywords,
  requirementsScore,
  matchesAssignee,
  traversalBlock,
} from "./core/next-task.js";
export type { SelectionExplanation, SelectionReasonCode, TaskMatch, PrioritizationOptions, RiskTolerance, TraversalBlock } from "./core/next-task.js";

// ---- Core: identity -----------------------------------------------------------

export { resolveActor } from "./core/identity.js";

// ---- Core: keywords ---------------------------------------------------------

export { extractKeywords, scoreMatch } from "./core/keywords.js";

// ---- Core: duplicate match --------------------------------------------------

export { findDuplicateItem } from "./core/duplicate-match.js";
export type { DuplicateItemMatch, DuplicateCandidateText } from "./core/duplicate-match.js";

// ---- Core: short titles -----------------------------------------------------

export { assertShortTitleAvailable, nameCheckBeforeWrite, findNameCollision, shownName, ShortTitleCollisionError, NAME_HOLDING_STATUSES, MAX_SHORT_TITLE_WORDS, deriveShortTitle, displayTitle, needsShortTitle, cleanGeneratedShortTitle } from "./core/short-title.js";
// Generated short titles: the `rex.generateShortTitles` setting, and the
// light-tier call that names an item created or retitled without one.
export { loadGenerateShortTitles, parseGenerateShortTitles, DEFAULT_GENERATE_SHORT_TITLES } from "./core/short-title-policy.js";
export { scheduleShortTitles, scheduleShortTitle, generateShortTitlesWith, setShortTitleCompleterFactory, whenShortTitlesSettle } from "./analyze/short-title-generate.js";
export type { ShortTitleBatch, ShortTitleCompleter, ShortTitleCompleterFactory } from "./analyze/short-title-generate.js";

// ---- Core: fix (structural auto-repair) -------------------------------------

export {
  detectIssues,
  applyFixes,
  detectTimestampIssues,
  detectOrphanBlockedBy,
  detectParentChildMisalignment,
  detectStuckParents,
} from "./fix/index.js";
export type { FixKind, FixAction, FixResult } from "./fix/index.js";

// ---- Core: verify (acceptance criteria → test file mapping) -----------------

export {
  verify,
  findTestFiles,
  mapCriteriaToTests,
  collectVerifiableTasks,
} from "./core/verify.js";
export type {
  CriterionResult,
  TaskVerification,
  TestRunResult,
  VerifyResult,
  VerifyOptions,
} from "./core/verify.js";

// ---- Core: timestamps -------------------------------------------------------

export { computeTimestampUpdates } from "./core/timestamps.js";
export type { TimestampUpdates } from "./core/timestamps.js";

// ---- Core: durations --------------------------------------------------------

export { getTaskDuration } from "./core/durations.js";
export type { TaskDuration } from "./core/durations.js";

// ---- Core: parent auto-completion -------------------------------------------

export { allChildrenSuccessful, findAutoCompletions, reconcileAutoCompletions, cascadeParentCompletion } from "./core/parent-completion.js";

// ---- Core: parent status reset ----------------------------------------------

export { findParentResets, cascadeParentReset } from "./core/parent-reset.js";

// ---- Core: requirements -----------------------------------------------------

export {
  collectRequirements,
  collectRequirementsByCategory,
  collectRequirementsByValidationType,
  validateRequirements,
  validateAutomatedRequirements,
  formatRequirementsValidation,
  buildTraceabilityMatrix,
} from "./core/requirements.js";
export type {
  TracedRequirement,
  RequirementValidationResult,
  RequirementsValidationSummary,
  CommandExecutor,
} from "./core/requirements.js";

// ---- Core: merge/consolidation ----------------------------------------------

// On a v2 change layer, merge with mergeChanges (and preview-check with
// validateChangesMerge), never mergeItems directly: it keeps the absorbed
// changes' touches and ids, and refuses to absorb a change carrying amends.
export { validateMerge, previewMerge, mergeItems, validateChangesMerge, mergeChanges } from "./core/merge.js";
export type { MergeOptions, MergeValidation, MergePreview, MergeResult, ChangesMergeOutcome } from "./core/merge.js";

// ---- Core: prune ------------------------------------------------------------

export {
  countSubtree, isFullyCompleted,
  findPrunableItems, findKeptItems, pruneKeepReason, pruneItems,
} from "./core/prune.js";
export type { PruneResult, KeptItem } from "./core/prune.js";

// ---- Core: reorganize -------------------------------------------------------

export {
  detectReorganizations,
  formatReorganizationPlan,
} from "./core/reorganize.js";
export type {
  ProposalType, RiskLevel,
  ReorganizationProposal, ReorganizationPlan,
  ProposalDetail, MergeDetail, MoveDetail, SplitDetail,
  DeleteDetail, PruneDetail, CollapseDetail,
  DetectorOptions,
} from "./core/reorganize.js";

export {
  applyProposals,
  formatApplyResult,
} from "./core/reorganize-executor.js";
export type { ApplyResult, ProposalResult } from "./core/reorganize-executor.js";

// ---- Core: reshape ----------------------------------------------------------

export { applyReshape } from "./core/reshape.js";
export type { ReshapeProposal, ReshapeAction, ReshapeResult } from "./core/reshape.js";

// ---- Core: folder-per-task migration ----------------------------------------

export { migrateToFolderPerTask } from "./core/folder-per-task-migration.js";
export type { FolderPerTaskMigrationResult } from "./core/folder-per-task-migration.js";

// ---- Analyze: reshape-reason ------------------------------------------------

export { reasonForReshape, formatReshapeProposal } from "./analyze/reshape-reason.js";
export type { ReshapeReasonOptions, ReshapeReasonResult } from "./analyze/reshape-reason.js";

// ---- Core: health -----------------------------------------------------------

export {
  computeHealthScore,
  formatHealthScore,
  checkStaleReleasePlans,
} from "./core/health.js";
export type {
  StructureHealthScore, HealthDimensions, HealthOptions,
} from "./core/health.js";

// ---- Core: analytics --------------------------------------------------------

export {
  computeEpicStats, computePriorityDistribution,
  computeRequirementsSummary,
} from "./core/analytics.js";
export type {
  EpicStats, PriorityDistribution, RequirementsSummary,
} from "./core/analytics.js";

// ---- Core: per-item token rollup --------------------------------------------

export {
  aggregateItemTokenUsage,
  readRunTokensFromHench,
} from "./core/item-token-rollup.js";
export type {
  ItemTokenTuple,
  ItemRunTokens,
  ItemTokenTotals,
  ItemTokenAggregation,
} from "./core/item-token-rollup.js";

// ---- Core: per-model cost estimation ------------------------------------------
// The dashboard aggregates its own token shape (it has a `web` bucket) but must
// quote the same dollar figure as `ndx usage`. It imports the arithmetic — not
// a copy of it — through its rex gateway.

export { extractRexTokenEvents, estimateCostFromTotals, estimateCost, aggregateTokenUsage } from "./core/token-usage.js";
export type { CostEstimate, ModelCostLine, AggregateTokenUsage } from "./core/token-usage.js";

// ---- Core: per-item duration rollup -----------------------------------------

export { aggregateItemDurations } from "./core/item-duration-rollup.js";
export type {
  ItemDurationTotals,
  ItemDurationAggregation,
} from "./core/item-duration-rollup.js";

// ---- Analyze: finding acknowledgment ----------------------------------------

export {
  computeFindingHash, loadAcknowledged, saveAcknowledged,
  acknowledgeFinding, isAcknowledged, isAcknowledgedFuzzy,
} from "./analyze/acknowledge.js";
export type { AcknowledgedFinding, AcknowledgedStore } from "./analyze/acknowledge.js";

// ---- Recommend: PRD creation from recommendations ---------------------------

export { createItemsFromRecommendations } from "./recommend/create-from-recommendations.js";
export type {
  EnrichedRecommendation, RecommendationMeta, CreationResult,
  SkippedRecommendation, UpdatedRecommendation, ReparentedRecommendation,
} from "./recommend/create-from-recommendations.js";

// ---- Core: facets -----------------------------------------------------------

export {
  isFacetTag,
  parseFacetTag,
  getFacetValue,
  setFacetValue,
  removeFacet,
  getItemFacets,
  getItemsByFacet,
  groupByFacet,
  suggestFacets,
  computeFacetDistribution,
} from "./core/facets.js";
export type { FacetConfig, FacetSuggestion } from "./core/facets.js";

// ---- Core: scope creep detection --------------------------------------------

export {
  detectScopeCreep,
  setInitialChildCount,
} from "./core/scope-creep.js";
export type { ScopeCreepResult } from "./core/scope-creep.js";

// ---- Core: code coverage cross-reference ------------------------------------

export { crossReferenceChanges } from "./core/code-coverage.js";
export type {
  AffectedTask, UncoveredChange, CrossReferenceResult,
} from "./core/code-coverage.js";

// ---- Analyze: LoE decomposition ---------------------------------------------

export type { DecomposedTask, DecompositionResult } from "./analyze/decompose.js";
export { applyDecompositionPass, buildDecompositionPrompt } from "./analyze/decompose.js";

// ---- Analyze: proposal types ------------------------------------------------

export type { Proposal, ProposalEpic, ProposalFeature, ProposalTask } from "./analyze/propose.js";

// ---- Analyze: consolidation guard -------------------------------------------

export type { ConsolidationGuardResult } from "./analyze/consolidation-guard.js";
export { countProposalTasks, buildConsolidationGuardPrompt, applyConsolidationGuard } from "./analyze/consolidation-guard.js";

// ---- Analyze: structured extraction -----------------------------------------

export {
  extractFromMarkdown,
  extractFromText,
  extractFromFile,
  classifyHeadingLevels,
  isAmbiguousStructure,
  maybeDisambiguate,
} from "./analyze/extract.js";
export type { ExtractionOptions, ExtractionResult } from "./analyze/extract.js";

// ---- Analyze: file validation -----------------------------------------------

export {
  validateFileInput,
  validateMarkdownContent,
  validateTextContent,
  validateJsonContent,
  validateYamlContent,
  detectMagicBytes,
  FileValidationError,
  SUPPORTED_EXTENSIONS,
  MAX_FILE_SIZE_BYTES,
  LARGE_FILE_WARNING_BYTES,
} from "./analyze/file-validation.js";
export type {
  FileValidationResult,
  MarkdownValidationResult,
  TextValidationResult,
  JsonValidationResult,
  YamlValidationResult,
  FileValidationErrorCode,
} from "./analyze/file-validation.js";

// ---- PRD tree backup snapshots ----------------------------------------------

export {
  getAvailableBackups,
  restoreFromBackup,
  V2RestoreRefusedError,
  encodeSnapshotId,
  isValidSnapshotId,
} from "./core/backup-snapshots.js";
export type { BackupSnapshot } from "./core/backup-snapshots.js";

// ---- MCP server factory -----------------------------------------------------

export { createRexMcpServer } from "./cli/mcp.js";

// ---- MCP tool handlers (for direct invocation by web/gateway) ---------------

export { handleEditItem, handleUpdateTaskStatus } from "./cli/mcp-tools/index.js";

// The status rule `update_task_status` applies without `force`.
export { validateTransition } from "./core/transitions.js";

// ---- Execution log -----------------------------------------------------------
// Shared writer behind `append_log` (MCP) and `rex log` / `ndx log` (CLI).

export { appendExecutionLogEntry } from "./core/execution-log.js";
export type { AppendLogArgs } from "./core/execution-log.js";

// ---- Default workflow --------------------------------------------------------
// Exported so consumers (e.g. hench tests asserting the CLI-provider prompt
// carries the non-MCP `append_log` route) can check against the canonical
// text rather than a hand-copied fixture.

export { NDX_WORKFLOW, USER_WORKFLOW_TEMPLATE } from "./workflow/default.js";

// ---- Project settings rex owns (`rex.*` in .n-dx.json) -----------------------
// When a change's amendments reach the product layer, and when a placement is
// accepted without a human. Both are read from the same `rex` config section by
// `loadApplyOn` / `loadPlacementSettings`, which the CLI uses; the parsers below
// are pure, so a surface that already holds the parsed section (the dashboard
// reads `.n-dx.json` itself) validates against rex's rule rather than its own.
// The accepted-value lists come with them for the same reason: a chooser that
// offers a value the parser would reject is a chooser that silently writes a
// setting the CLI then ignores.

export { APPLY_ON, DEFAULT_APPLY_ON, parseApplyOn } from "./core/apply-policy.js";
export { PLACEMENT_AUTO_ACCEPT, DEFAULT_PLACEMENT_SETTINGS, parsePlacementSettings } from "./core/placement-policy.js";
export type { PlacementAutoAccept, PlacementSettings } from "./core/placement-policy.js";

// ---- Commit re-pointing ------------------------------------------------------
// A rebase or squash rewrites the SHAs other tools recorded. This maps a
// recorded SHA to the commit it became on main, and names the rule that
// matched. Rex's own v2 state stores no SHAs, so the consumers are the tools
// that do — hench run records are the first.

export { repointCommits } from "./core/repoint-commits.js";
export type {
  CommitHost,
  RepointMatch,
  RepointMiss,
  RepointOptions,
  RepointResult,
  RecordedCommitFacts,
  RepointRule,
} from "./core/repoint-commits.js";

// ---- v2 runtime (product/change layers) -------------------------------------
//
// What hench (stack B) and the dashboard (D1) need to read, select, brief and
// complete v2 work without re-implementing what the MCP tools run. The reader
// (prdLayout, loadPrdModel, PrdModel, LoadPrdModelOptions) and the tree types
// (V2Tree, RuleNode) are exported above with #648's v2 model; they are not
// repeated here, because a second re-export of a name is a duplicate export.

// Reader and transaction
export { withPrdModelTransaction, PrdLayoutError } from "./store/prd-model-transaction.js";
export type { PrdModelEdit, PrdModelTransactionOptions, PrdModelTransactionResult } from "./store/prd-model-transaction.js";

// Steward apply of an open change, or its preview (MCP apply_change, the dashboard's Apply)
export { applyChange } from "./core/apply-change.js";
export type { ApplyChangeOptions, ApplyChangeOutcome, AppliedAmendmentEffect } from "./core/apply-change.js";

// Direct edit of a product node's spec (`rex product edit`, the dashboard's capability form)
export { handleProductEdit, ProductEditError } from "./core/product-edit.js";

// Areas for an empty or thin product layer: proposed from the code, then added (the dashboard's Plan scan)
export { scanForAreas, addAreas } from "./core/product-areas.js";
export type { AreaScanResult, ScannedArea, LookalikeArea, NewArea, AddedArea, AddAreasResult } from "./core/product-areas.js";

// Selection
export { findNextWork, findActionableWork, resolveWorkById, openChangeTasks, changeWorkShape, enclosingChangeIds } from "./core/change-selection.js";
export type { WorkUnit, WorkKind, WorkSelectionOptions, ResolveWorkOptions, OpenChangeTask, ChangeWorkShape, WorkShapeChild } from "./core/change-selection.js";
export { findNextWorkTask, completedWorkIds } from "./core/change-next-task.js";
export type { NextWorkTask, NextWorkOptions, WorkspaceNextWork, WorkspaceNextWorkOptions } from "./core/change-next-task.js";
// The checked-out branch's work set, the narrowing `get_next_task`, `rex next` and `ndx work` apply
export { currentWorkSet } from "./core/work-set.js";

// Completion and apply-on-complete
export { completeTask, completeChange, completeWork, ChangeCompletionError } from "./core/change-completion.js";
export type {
  ChangeCompletionOptions,
  ChangeCompletionResult,
  CompleteWorkOptions,
  CompleteWorkResult,
} from "./core/change-completion.js";
export { loadApplyOn } from "./core/apply-policy.js";
export type { ApplyOn } from "./core/apply-policy.js";
// Adding a node to the change layer: the rule MCP add_item and `rex add` run.
export { addChangeNode, AddChangeNodeError } from "./core/change-add.js";
export type { AddChangeNodeInput, AddChangeNodeResult } from "./core/change-add.js";
// Accepted analyze proposals as changes: the mapping `rex analyze --accept`
// runs on a v2 tree, so the dashboard's accept routes create the same changes.
export { changeInputsFromProposals, addProposedChanges } from "./recommend/changes-from-proposals.js";
export type { ProposedWork, ProposedChangeInput } from "./recommend/changes-from-proposals.js";
export { completeV2Work } from "./cli/v2-completion.js";
export type { V2Completion, V2CompletionOptions } from "./cli/v2-completion.js";
export { ChangeLayerStore, isChangeLayerStore } from "./store/change-layer-store.js";

// Brief
export { buildChangeBrief, renderChangeBrief } from "./core/change-brief.js";
export type { ChangeBrief, ChangeBriefOptions, BriefCommands, BriefLogEntry } from "./core/change-brief.js";

// Images attached to a change: stored in its folder, listed for the agent brief.
export { attachImages, listAttachments, AttachmentError } from "./core/change-attachments.js";
export type { AttachmentImage, NodeAttachments } from "./core/change-attachments.js";

// Whole-tree write policy, shared by CLI, MCP and dashboard bulk routes.
export { checkBranchGuard, branchGuardRefusal } from "./core/branch-guard.js";
