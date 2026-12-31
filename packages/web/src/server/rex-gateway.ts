/**
 * Centralized gateway for rex runtime imports.
 *
 * Web route handlers and the rex MCP server need access to rex domain types,
 * constants, tree utilities, and the MCP server factory. Rather than scattering
 * `import … from "@n-dx/rex"` across route files, all web→rex runtime imports pass
 * through this single module.
 *
 * **Minimal surface:** This gateway re-exports only the symbols actually
 * consumed by web package source files. If a new route needs a rex symbol,
 * add the re-export here — don't import rex directly in the route file.
 *
 * By concentrating all web→rex runtime imports here, we ensure:
 * - The cross-package surface is **explicit** (re-exports in one file, not scattered).
 * - The DAG stays **acyclic** — rex never imports from web.
 * - Future changes to rex's public API need only be updated in this single file.
 *
 * @module web/server/rex-gateway
 * @see packages/web/src/server/domain-gateway.ts — web's gateway for sourcevision imports
 * @see packages/hench/src/prd/rex-gateway.ts — hench's equivalent gateway for rex
 */

// ---- Rex MCP server factory -------------------------------------------------
export { createRexMcpServer } from "@n-dx/rex";

// ---- Rex legacy PRD migration -----------------------------------------------
export { ensureLegacyPrdMigrated } from "@n-dx/rex";

// ---- Rex folder-tree storage path -------------------------------------------
export { PRD_CACHE_DIRNAME, PRD_TREE_DIRNAME, resolveStore, cascadeParentReset, cascadeParentCompletion } from "@n-dx/rex";

// ---- Rex storage layout -----------------------------------------------------
// On a v2 tree the dashboard's PRD cache is the change-layer projection
// `resolveStore` returns, not a parse of `prd_tree/`.
export { prdLayout } from "@n-dx/rex";
// prdLayout says v1 whenever product/ is absent, PRD or not; Ready next tells
// a project with no PRD to run init, not migrate.
export { rexDirHoldsPrd } from "@n-dx/rex";
// Which test checks a line of a finish line is rex's mapping, the one
// verify_criteria reports by; the desktop app's answer reads it.
export { mapCriteriaToTests } from "@n-dx/rex";
export { findNextWorkTask, findActionableWork } from "@n-dx/rex";
// Whether a change runs as one task (a task-less change is the unit `ndx work`
// runs) is rex's selection rule; the server sends the viewer the computed flag.
export { changeWorkShape } from "@n-dx/rex";
// Item writes on a v2 tree: the guard narrows resolveStore's answer to the
// change-layer store, and completion is rex's own v2 completion (apply-on-complete).
export { isChangeLayerStore, completeV2Work } from "@n-dx/rex";
// A task added under a change from the detail panel: rex's own add rule (the
// one MCP add_item runs), so a closed change, a split and the slug stay rex's.
export { addChangeNode } from "@n-dx/rex";
// Accepting analyze proposals on a v2 tree: rex's own mapping (one Inbox change
// per proposed leaf, its proposed subtasks as tasks), the one `rex analyze
// --accept` runs, so the dashboard and the CLI create the same changes.
export { changeInputsFromProposals, addProposedChanges } from "@n-dx/rex";
export type { ProposedWork } from "@n-dx/rex";
export type { PRDStore } from "@n-dx/rex";
// The Product, Changes and capability views on a v2 tree: rex's model and its
// derived product status, never recomputed in web (routes-rex/product.ts).
export { loadPrdModel, productReport, capabilityReport, indexTree, isOpenChange, isAppliedChange, isInboxChange, awaitsPlacement, specHash, nodeSpec } from "@n-dx/rex";
export type { V2Tree, RuleNode, ChangeNode, TreeIndex } from "@n-dx/rex";
// The area view: which constraints bind a product node (`boundBy`) is rex's
// rule, the one `get_capability` reports (routes-rex/product.ts).
export { computeEdges } from "@n-dx/rex";
// The capability page's edit form: rex decides what a spec edit does (editorial
// re-stamp or a drafted change), inside rex's own v2 transaction (routes-rex/product.ts).
export { handleProductEdit, ProductEditError, withPrdModelTransaction } from "@n-dx/rex";
// Plan's "Scan code for areas" and "New area": rex proposes areas from the
// analysis on disk and adds the accepted ones (routes-rex/product-areas.ts).
export { scanForAreas, addAreas } from "@n-dx/rex";
// A change's Apply… in the detail panel: rex previews and applies, the entry MCP
// apply_change runs, and returns its refusal as data (routes-rex/apply.ts).
export { applyChange } from "@n-dx/rex";
// Quick Add's image attachments: rex stores them in the new change's folder,
// under the PRD lock, and refuses a file that is not an accepted image.
export { attachImages, AttachmentError } from "@n-dx/rex";
// The assignee picker's "me": the identity `ndx work --mine` selects by, so the
// Mine filter and the CLI agree on who the current user is (routes-rex/people.ts).
export { resolveActor } from "@n-dx/rex";

// ---- Rex trailer-commit evidence ---------------------------------------------
// The commits whose `N-DX-Item` trailer names an item, and the files each
// changed: the code evidence a Sidecar lens packet quotes (sidecar/packet-sources.ts).
export { loadTrailerCommits, loadCommitFiles } from "@n-dx/rex";

// ---- Rex change placement ---------------------------------------------------
// The Inbox routes read a change's placement shortlist and place or propose it
// through rex's own rule (the one `rex change place` and MCP `place_change`
// run), so the shortlist, the strength bands and the refusals stay rex's.
// `suggestPlacements` ranks one change or many against one tree, building rex's
// placement inputs once: the area read and the Inbox list rank every Inbox change.
// `recordUnplacement` is "Place & add another"'s Remove: rex refuses a closed change and runs its rules.
export { suggestPlacements, recordPlacement, recordProposal, recordUnplacement, ChangePlacementError, placementStrength } from "@n-dx/rex";
export type { ChangePlacementErrorKind, SuggestedPlacementCandidate } from "@n-dx/rex";
export type { RecordPlacementInput } from "@n-dx/rex";
export type { RecordProposalInput, RecordProposalResult } from "@n-dx/rex";
export type { PlacementCandidate, PlacementStrength } from "@n-dx/rex";
// "Draft with the model" (behind rex.placementDraft): the `prd.place` text
// model drafts a pick or a proposal and writes nothing.
export { draftChangePlacement } from "@n-dx/rex";

// ---- Rex duplicate match ----------------------------------------------------
// The Sidecar change-set card flags a proposed item that matches an existing
// one by the rule smart add flags duplicates by.
export { findDuplicateItem } from "@n-dx/rex";
export type { DuplicateItemMatch } from "@n-dx/rex";

// ---- Rex short-title rule ---------------------------------------------------
// The detail panel's edits and the status routes are refused, naming the item,
// when a new short title or title, or a reopen, would give an item a name an
// open item already shows: the rule edit_item, update_task_status and the rex
// CLI refuse by.
export { nameCheckBeforeWrite } from "@n-dx/rex";
// Saving a draft in the desktop app: a name an open item already shows is left
// off the new request, which then shows what was typed (app/plan-acts.ts).
export { findNameCollision } from "@n-dx/rex";
// A generated short title for an item the dashboard creates or retitles
// without one: rex makes the light-tier call, after the write, under its own
// `rex.generateShortTitles` setting, which the Workflow page reads and saves.
export { scheduleShortTitles, loadGenerateShortTitles } from "@n-dx/rex";

// ---- Rex PRD tree slug conformance ------------------------------------------
// The Execute route's pre-run gate. The run it spawns writes the PRD when it
// completes, so a tree this build would re-slug must stop the run before it
// starts rather than after it has already made its code changes.
export { checkTreeConformance } from "@n-dx/rex";

// ---- Rex schema version contract --------------------------------------------
export { SCHEMA_VERSION, isCompatibleSchema } from "@n-dx/rex";

// ---- Rex domain types & constants -------------------------------------------
// The level system is deliberately absent. Web reads a node's type through
// `shared/item-type.ts` — the one module that knows about v1's `level` — so
// routes no longer need rex's `LEVEL_HIERARCHY` / `CHILD_LEVEL` / `isItemLevel`
// and the mirror is pinned against rex by
// `tests/unit/shared/item-type-contract.test.ts`.
export type { ItemStatus } from "@n-dx/rex";
export type { PRDItem, PRDDocument, Requirement } from "@n-dx/rex";
export {
  VALID_STATUSES,
  VALID_REQUIREMENT_CATEGORIES,
  VALID_VALIDATION_TYPES,
  isPriority,
  isRequirementCategory,
  isValidationType,
} from "@n-dx/rex";

// ---- Rex tree utilities -----------------------------------------------------
export {
  findItem,
  walkTree,
  insertChild,
  updateInTree,
  removeFromTree,
  computeStats,
  collectAllIds,
} from "@n-dx/rex";
export type { TreeEntry, TreeStats } from "@n-dx/rex";

// ---- Rex PRD tree diff ------------------------------------------------------
// The Workspaces board's PRD delta is a projection of `rex tree-diff`'s
// engine, not a second implementation of it. `walkTree` is still exported
// above for other callers; prd-delta.ts reaches the diff itself through here
// so the dashboard and the CLI cannot disagree about the same two trees.
export { diffTrees } from "@n-dx/rex";
export type { TreeDiff } from "@n-dx/rex";

// ---- Rex task selection -----------------------------------------------------
export { findNextTask, findActionableTasks, collectCompletedIds } from "@n-dx/rex";

// ---- Rex cross-worktree task claims -----------------------------------------
// The dashboard's execute route refuses (409) a task another worktree holds.
export { openClaimsStore, resolveClaimHolder } from "@n-dx/rex";

// ---- Rex timestamps ---------------------------------------------------------
export { computeTimestampUpdates } from "@n-dx/rex";

// ---- Rex per-item token rollup ----------------------------------------------
// Only the symbols actively consumed by the web server route handler
// are re-exported through the gateway. ItemTokenAggregation lives in rex's
// public API but is not (yet) consumed by web — if a future route needs it,
// add the re-export here.
export { aggregateItemTokenUsage } from "@n-dx/rex";
export type { ItemTokenTotals, ItemTokenTuple, ItemRunTokens } from "@n-dx/rex";

// ---- Rex per-model cost estimation -------------------------------------------
// The dashboard keeps its own event aggregation (it has a `web` bucket rex's
// shape does not model) but prices it through rex's arithmetic so both
// surfaces quote the same figure. tests/unit/token-pricing-parity.test.js
// pins that routes-token-usage.ts holds no local copy of the pricing loop.
export { extractRexTokenEvents, estimateCostFromTotals } from "@n-dx/rex";
export type { CostEstimate, ModelCostLine } from "@n-dx/rex";

// ---- Rex per-item duration rollup -------------------------------------------
export { aggregateItemDurations } from "@n-dx/rex";
export type { ItemDurationTotals } from "@n-dx/rex";

// ---- Rex merge/consolidation ------------------------------------------------
export { validateMerge, previewMerge, mergeItems } from "@n-dx/rex";
// On a v2 change layer a merge goes through rex's change-layer rule: sibling
// changes only, never one carrying amends, and the absorbed change's touches
// and ids carried onto the target.
export { validateChangesMerge, mergeChanges } from "@n-dx/rex";
export type { ChangesMergeOutcome } from "@n-dx/rex";

// ---- Rex prune --------------------------------------------------------------
export { countSubtree } from "@n-dx/rex";

// ---- Rex analytics ----------------------------------------------------------
export {
  computeEpicStats,
  computePriorityDistribution,
  computeRequirementsSummary,
} from "@n-dx/rex";

// ---- Rex health -------------------------------------------------------------
export { computeHealthScore, checkStaleReleasePlans } from "@n-dx/rex";

// ---- Rex reorganize ---------------------------------------------------------
export { detectReorganizations, applyProposals } from "@n-dx/rex";

// ---- Rex reshape (LLM-powered restructuring) --------------------------------
export { applyReshape, reasonForReshape } from "@n-dx/rex";
export type { ReshapeProposal } from "@n-dx/rex";

// ---- Rex MCP tool handlers (direct invocation) -----------------------------
// The Sidecar's item-edit and status cards write through the handlers MCP edit_item
// and update_task_status run; validateTransition is the rule update_task_status
// applies, which the status card quotes before approval.
export { handleEditItem, handleUpdateTaskStatus, validateTransition } from "@n-dx/rex";

// ---- Rex PRD tree backup snapshots (undo for reorganize/prune/reshape/fix) --
export { getAvailableBackups, restoreFromBackup, isValidSnapshotId, V2RestoreRefusedError } from "@n-dx/rex";
export type { BackupSnapshot } from "@n-dx/rex";

// ---- Saved run settings -----------------------------------------------------
// The `run` block a task carries. `PUT /api/hench/prep/:taskId` saves it, and
// what makes a block valid is rex's to say — the same validator the MCP write
// tools, `rex update --run` and `ndx work` all gate on. A web-local shape check
// would be a second definition, free to drift from the one the store enforces,
// and the dashboard would then accept a block hench refuses (or refuse one it
// would honour).
export { validateRunSettings } from "@n-dx/rex";
export type { RunSettings } from "@n-dx/rex";

// ---- Project settings rex owns (`rex.*` in .n-dx.json) ----------------------
// The Workflow page edits `rex.applyOn` and `rex.placement.autoAccept`, which
// the CLI reads from the same file. The dashboard already holds `.n-dx.json`
// parsed, so it validates the section through rex's own parsers rather than a
// second copy of the rule — and offers exactly the values those parsers accept.
// A web-local list is how a chooser comes to write a setting the CLI silently
// falls back from, which looks like a save that did nothing.
export { APPLY_ON, DEFAULT_APPLY_ON, parseApplyOn } from "@n-dx/rex";
export type { ApplyOn } from "@n-dx/rex";
export { PLACEMENT_AUTO_ACCEPT, DEFAULT_PLACEMENT_SETTINGS, parsePlacementSettings } from "@n-dx/rex";
export type { PlacementAutoAccept, PlacementSettings } from "@n-dx/rex";

// ---- Rex proposal types (consumed by viewer analyze-panel) ------------------
export type { Proposal } from "@n-dx/rex";

// ---- Rex Markdown serializer / parser (used by prd-io cache) ----------------
export { serializeDocument, parseDocument } from "@n-dx/rex";

// ---- Rex folder-tree parser (used by prd-io cache) --------------------------
export { parseFolderTree } from "@n-dx/rex";

// ---- Rex folder-tree slug resolver (used by merge-history graph builder) ----
// `resolveSiblingSlugs` is the canonical way to determine the on-disk slug for
// each PRDItem at a given level, accounting for collisions and short-id
// suffixes. The merge-history graph builder uses it to label PRD nodes with
// their folder-tree path so the context-graph hierarchy mirrors `.rex/prd_tree/`
// without re-walking the directory.
export { resolveSiblingSlugs } from "@n-dx/rex";

export { checkBranchGuard, branchGuardRefusal } from "@n-dx/rex";
