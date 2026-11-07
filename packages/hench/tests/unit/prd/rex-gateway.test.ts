/**
 * Gateway compatibility test for hench → rex re-exports.
 *
 * Verifies that every function re-exported through rex-gateway.ts actually
 * exists in rex's public API and is callable. This catches rex API changes
 * at test time rather than at runtime inside an agent loop, where they are
 * expensive to diagnose.
 *
 * @see packages/hench/src/prd/rex-gateway.ts
 */

import { describe, it, expect } from "vitest";
import * as gateway from "../../../src/prd/rex-gateway.js";

/**
 * Expected re-exports from rex-gateway.ts.
 *
 * Keep this list in sync with the gateway file. If a function is added or
 * removed from the gateway, this test must be updated — ensuring deliberate
 * acknowledgment of cross-package surface changes.
 */
const EXPECTED_EXPORTS = [
  // Schema version
  "SCHEMA_VERSION",
  "isCompatibleSchema",
  "assertSchemaVersion",
  // Store factory
  "resolveStore",
  // Folder-tree storage path
  "PRD_TREE_DIRNAME",
  "TREE_META_FILENAME",
  // Derived, never-committed state inside rex's directory. The completion
  // gate discounts it; `rex init` gitignores it from the same constant.
  "PRD_CACHE_DIRNAME",
  // Save file report — the paths the last PRD save(s) wrote and deleted
  "takeSaveFileReport",
  // PRD tree slug conformance — the pre-run gate
  "checkTreeConformance",
  // Self-heal tag scoping
  "SELF_HEAL_TAG",
  // Tree utilities
  "findItem",
  "walkTree",
  // Task selection
  "findNextTask",
  "findActionableTasks",
  "collectCompletedIds",
  "explainSelection",
  // The subtree-pruning rule the selector applies. Hench reads it to say why
  // an epic has nothing selectable when its tasks all read "pending".
  "traversalBlock",
  "matchesAssignee",
  // v2 work selection — the entry points get_next_task uses on a v2 tree
  "prdLayout",
  "isChangeLayerStore",
  "findNextWorkTask",
  "findActionableWork",
  "resolveWorkById",
  "openChangeTasks",
  // the checked-out branch's work set, which v2 autoselection narrows to
  "currentWorkSet",
  // v2 agent brief
  "buildChangeBrief",
  "listAttachments",
  // v2 completion — what update_task_status runs on a v2 tree
  "completeV2Work",
  // v2 applied changes — a failure after the completion keeps an applied change's completion
  "isAppliedChange",
  "indexTree",
  "enclosingChangeIds",
  // the Inbox hold `--task` refuses on
  "awaitsPlacement",
  // v2 reader — which untracked intent files a completion's state.yaml holds rows for
  "loadPrdModel",
  // Cross-worktree task claims
  "openClaimsStore",
  "resolveClaimHolder",
  // Timestamps
  "computeTimestampUpdates",
  // Parent auto-completion
  "allChildrenSuccessful",
  "findAutoCompletions",
  "reconcileAutoCompletions",
  // Parent reset
  "findParentResets",
  // Requirements validation
  "collectRequirements",
  "validateAutomatedRequirements",
  "formatRequirementsValidation",
  // Level helpers
  "isRootLevel",
  "isWorkItem",
  // Finding acknowledgment
  "loadAcknowledged",
  "saveAcknowledged",
  "acknowledgeFinding",
  // Actor identity
  "resolveActor",
  // Saved run settings — the `run` block a task carries, validated with the
  // same validator every writer (MCP, `rex update --run`, the dashboard) gates
  // on, so what `ndx work` honours cannot drift from what may be saved.
  "validateRunSettings",
  // Commit re-pointing — a run record's SHAs are rewritten by a rebase or a
  // squash merge, and which commit one became is decided by rex's rules, not
  // a second set here.
  "repointCommits",
] as const;

describe("rex-gateway compatibility", () => {
  it("re-exports all expected symbols from rex", () => {
    const missing: string[] = [];

    for (const name of EXPECTED_EXPORTS) {
      const exported = (gateway as Record<string, unknown>)[name];
      if (exported === undefined) {
        missing.push(name);
      }
    }

    if (missing.length > 0) {
      expect.fail(
        `rex-gateway is missing exports: ${missing.join(", ")}.\n` +
        "This means rex's public API has changed. Update rex-gateway.ts and this test.",
      );
    }
  });

  it("does not have unexpected exports beyond the declared surface", () => {
    const actualExports = Object.keys(gateway);
    const expectedSet = new Set<string>(EXPECTED_EXPORTS);
    const unexpected = actualExports.filter((name) => !expectedSet.has(name));

    if (unexpected.length > 0) {
      expect.fail(
        `rex-gateway has undeclared exports: ${unexpected.join(", ")}.\n` +
        "Add new exports to the EXPECTED_EXPORTS list in this test to acknowledge " +
        "the expanded cross-package surface.",
      );
    }
  });

  // Constants (non-function exports) — string constants
  const CONSTANT_EXPORTS = new Set([
    "SCHEMA_VERSION",
    "PRD_TREE_DIRNAME",
    "TREE_META_FILENAME",
    "PRD_CACHE_DIRNAME",
    "SELF_HEAL_TAG",
  ]);

  // Verify each individual export to give clear diagnostics on failure
  for (const name of EXPECTED_EXPORTS) {
    if (CONSTANT_EXPORTS.has(name)) {
      it(`exports "${name}" as a constant`, () => {
        const exported = (gateway as Record<string, unknown>)[name];
        expect(exported).toBeDefined();
        expect(typeof exported).toBe("string");
      });
    } else {
      it(`exports "${name}" as a function`, () => {
        const exported = (gateway as Record<string, unknown>)[name];
        expect(exported).toBeDefined();
        expect(typeof exported).toBe("function");
      });
    }
  }
});
