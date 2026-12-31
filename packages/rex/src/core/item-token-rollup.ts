/**
 * Per-PRD-item token rollup.
 *
 * Walks the PRD tree and sums run token totals from each hench run into the
 * item the run targeted, then rolls those sums up to every ancestor so the
 * dashboard and MCP consumers can read usage at any level (subtask → task →
 * feature → epic) without recomputing from the raw run records on every
 * request.
 *
 * Design constraints
 * ------------------
 * - **Pure.** `aggregateItemTokenUsage(items, runs)` has no I/O and no hidden
 *   state. The disk-reading helper (`readRunTokensFromHench`) is separate so
 *   callers can substitute their own source (e.g. already-listed run tuples
 *   from hench's `listCompletedRunTokens`) and so tests can run on synthetic
 *   inputs.
 * - **Orphan-aware.** Runs whose `itemId` is no longer in the PRD (archived,
 *   pruned, or deleted) are collected into an `orphans` array rather than
 *   silently dropped — callers decide whether to surface them.
 * - **Linear.** A single walk of the tree builds the id map; a single pass
 *   over runs attributes self-usage; a post-order walk of the tree rolls
 *   descendants into totals. Cost is O(items + runs), which comfortably
 *   fits the < 50 ms budget at 500 items × 5k runs on any modern hardware.
 *
 * This module sits next to the existing package-level `token-usage.ts`
 * aggregator but is independent — that one sums by source package (rex,
 * hench, sv); this one sums by PRD node.
 *
 * @module rex/core/item-token-rollup
 */

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { cacheWrite1hShare, priceTokens, resolveLayout, resolveModelPricing } from "@n-dx/llm-client";
import type { PRDItem } from "../schema/v1.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Normalized token tuple (matches hench's RunTokens shape). */
export interface ItemTokenTuple {
  input: number;
  output: number;
  /** Tokens consumed creating prompt-cache entries (distinct from cache-read). */
  cacheCreation: number;
  /** Tokens consumed re-reading prompt-cache entries across turns. */
  cacheRead: number;
  total: number;
  /**
   * What these tokens cost, in USD.
   *
   * Carried through the rollup rather than derived from it, because the rate
   * depends on the model and `total` has already lost that — one item's runs
   * can span Haiku and Opus, whose output rates differ by a factor of twelve.
   * The caller prices each run at the model that run recorded and the tree
   * arithmetic here only adds the results up.
   *
   * It is also the only honest headline for an agent workload. `total` is
   * dominated by cache reads, which are billed at a tenth of the input rate,
   * so a tree column showing `total` reports tens of millions for work that
   * cost a few dollars — the number that made the dashboard unreadable.
   *
   * Optional on input so a caller with no model information can omit it;
   * every tuple this module *returns* carries a number.
   */
  costUsd?: number;
}

/**
 * A single run's token attribution, shaped for the aggregator's input.
 *
 * Matches the projection produced by hench's
 * `listCompletedRunTokens`, without depending on the hench package (rex is
 * in the domain tier and cannot import from the execution tier).
 */
export interface ItemRunTokens {
  itemId: string;
  tokens: ItemTokenTuple;
}

/** Rolled-up token totals for a single PRD item. */
export interface ItemTokenTotals {
  /** Tokens consumed by runs that directly targeted this item. */
  self: ItemTokenTuple;
  /** Tokens consumed by runs targeting any descendant of this item. */
  descendants: ItemTokenTuple;
  /** Convenience sum: `self + descendants`. */
  total: ItemTokenTuple;
  /** Number of runs counted toward `total` (self + descendants). */
  runCount: number;
}

/** Result of aggregating run tokens over a PRD tree. */
export interface ItemTokenAggregation {
  /** Map of `itemId → totals` for every item in the PRD. */
  totals: Map<string, ItemTokenTotals>;
  /**
   * Runs whose `itemId` is not present in the PRD (archived, pruned, or
   * deleted). Reported separately so callers can surface them rather than
   * silently losing the token cost.
   */
  orphans: ItemRunTokens[];
}

// ---------------------------------------------------------------------------
// Aggregator
// ---------------------------------------------------------------------------

function zeroTuple(): ItemTokenTuple {
  return { input: 0, output: 0, cacheCreation: 0, cacheRead: 0, total: 0, costUsd: 0 };
}

function addInto(target: ItemTokenTuple, src: ItemTokenTuple): void {
  target.input += src.input;
  target.output += src.output;
  target.cacheCreation += src.cacheCreation;
  target.cacheRead += src.cacheRead;
  target.total += src.total;
  // A contribution with no priced cost adds no cost. That under-reports rather
  // than guessing a rate, and the caller can tell the two apart by comparing
  // tokens against dollars.
  target.costUsd = (target.costUsd ?? 0) + (src.costUsd ?? 0);
}

function emptyTotals(): ItemTokenTotals {
  return {
    self: zeroTuple(),
    descendants: zeroTuple(),
    total: zeroTuple(),
    runCount: 0,
  };
}

/**
 * Sum per-item run tokens and roll them up through the PRD tree.
 *
 * For every item the returned map contains a `{ self, descendants, total }`
 * triple. `total` is always `self + descendants` and `descendants` is the
 * sum of every child's `total` (recursively).
 *
 * Runs whose `itemId` is not present in the tree are returned in `orphans`;
 * they never contribute to any item's totals.
 *
 * Pure: no I/O, no mutation of the input tree, safe to call repeatedly.
 */
export function aggregateItemTokenUsage(
  items: PRDItem[],
  runs: Iterable<ItemRunTokens>,
): ItemTokenAggregation {
  // 1. One walk of the tree to build id → item map and initialize totals.
  const idToItem = new Map<string, PRDItem>();
  const totals = new Map<string, ItemTokenTotals>();

  const stack: PRDItem[] = [...items];
  while (stack.length > 0) {
    const node = stack.pop()!;
    idToItem.set(node.id, node);
    totals.set(node.id, emptyTotals());
    const kids = node.children;
    if (kids && kids.length > 0) {
      for (let i = 0; i < kids.length; i++) stack.push(kids[i]);
    }
  }

  // 2. Attribute each run's tokens to its item's `self` bucket (and the
  //    item's own self-run count), or bucket orphans if the item no longer
  //    exists in the tree. `runCount` is temporarily used to hold SELF runs
  //    only; it is replaced with the rolled-up count in step 3.
  const orphans: ItemRunTokens[] = [];
  const selfRunCount = new Map<string, number>();
  for (const id of totals.keys()) selfRunCount.set(id, 0);
  for (const run of runs) {
    const t = totals.get(run.itemId);
    if (!t) {
      orphans.push(run);
      continue;
    }
    addInto(t.self, run.tokens);
    selfRunCount.set(run.itemId, selfRunCount.get(run.itemId)! + 1);
  }

  // 3. Post-order walk: fold each child's rolled-up `total` into its
  //    parent's `descendants`, derive `total = self + descendants`, and
  //    fold child runCounts upward (parent.runCount = ownSelf + Σ child.runCount).
  function rollUp(node: PRDItem): ItemTokenTotals {
    const t = totals.get(node.id)!;
    let runCount = selfRunCount.get(node.id)!;
    const kids = node.children;
    if (kids && kids.length > 0) {
      for (let i = 0; i < kids.length; i++) {
        const child = rollUp(kids[i]);
        addInto(t.descendants, child.total);
        runCount += child.runCount;
      }
    }
    t.total.input = t.self.input + t.descendants.input;
    t.total.output = t.self.output + t.descendants.output;
    t.total.cacheCreation = t.self.cacheCreation + t.descendants.cacheCreation;
    t.total.cacheRead = t.self.cacheRead + t.descendants.cacheRead;
    t.total.total = t.self.total + t.descendants.total;
    t.total.costUsd = (t.self.costUsd ?? 0) + (t.descendants.costUsd ?? 0);
    t.runCount = runCount;
    return t;
  }

  for (const root of items) rollUp(root);

  return { totals, orphans };
}

// ---------------------------------------------------------------------------
// Disk reader: project hench run files into ItemRunTokens
// ---------------------------------------------------------------------------

/**
 * Subset of hench's `RunRecord` shape that we need for rollup.
 *
 * We intentionally don't import from the hench package (domain tier cannot
 * depend on the execution tier). The structure is stable because rex is
 * hench's schema source of truth.
 */
interface MinimalRunRecord {
  taskId?: string;
  status?: string;
  /** The model the run actually ran on; what its tokens are priced at. */
  model?: string;
  /** hench writes one combined `cached` count here in place of the cache split. */
  tokens?: Partial<ItemTokenTuple>;
  tokenUsage?: {
    input?: number;
    output?: number;
    cacheCreationInput?: number;
    /** The part of `cacheCreationInput` kept for 1 hour; it only sets the price. */
    cacheCreation1hInput?: number;
    cacheReadInput?: number;
  };
}

/**
 * What one run's tokens cost, at the model that run recorded.
 *
 * Priced per run rather than over the summed rollup: a task's Haiku and Opus
 * runs bill an order of magnitude apart, so one blended rate over the total
 * would be wrong for every item that mixed them. A run with no model, or one
 * `resolveModelPricing` does not know, prices at the fallback rate — the same
 * rate `rex usage` quotes for it, rather than silently contributing nothing.
 */
function costOf(run: MinimalRunRecord, tuple: ItemTokenTuple): number {
  const { pricing } = resolveModelPricing(run.model ?? "");
  return priceTokens(
    {
      inputTokens: tuple.input,
      outputTokens: tuple.output,
      cacheCreationTokens: tuple.cacheCreation,
      ...cacheWrite1hShare(tuple.cacheCreation, run.tokenUsage?.cacheCreation1hInput),
      cacheReadTokens: tuple.cacheRead,
    },
    pricing,
  ).totalRaw;
}

/**
 * One run's tuple, from its `tokens` block when it has one.
 *
 * hench writes that block with a single combined `cached` count, which cannot
 * be priced: writes and reads bill at very different rates. The split then
 * comes from `tokenUsage`; the block's `total` already includes it.
 */
function tokensFromRecord(run: MinimalRunRecord): ItemTokenTuple {
  const u = run.tokenUsage;
  if (run.tokens) {
    const block = run.tokens;
    const input = block.input ?? 0;
    const output = block.output ?? 0;
    const total = block.total ?? input + output + (block.cacheCreation ?? 0) + (block.cacheRead ?? 0);
    const hasSplit = block.cacheCreation !== undefined || block.cacheRead !== undefined;
    const cacheCreation = (hasSplit ? block.cacheCreation : u?.cacheCreationInput) ?? 0;
    const cacheRead = (hasSplit ? block.cacheRead : u?.cacheReadInput) ?? 0;
    const tuple = { input, output, cacheCreation, cacheRead, total };
    return { ...tuple, costUsd: costOf(run, tuple) };
  }
  if (!u) return zeroTuple();
  const input = u.input ?? 0;
  const output = u.output ?? 0;
  const cacheCreation = u.cacheCreationInput ?? 0;
  const cacheRead = u.cacheReadInput ?? 0;
  const tuple = { input, output, cacheCreation, cacheRead, total: input + output + cacheCreation + cacheRead };
  return { ...tuple, costUsd: costOf(run, tuple) };
}

/**
 * Read `.hench/runs/*.json` and project each terminal-state run into an
 * `ItemRunTokens` tuple suitable for `aggregateItemTokenUsage`.
 *
 * Only runs with a `taskId` and non-`running` status are returned — in-flight
 * runs are provisional and their counts should not feed rollups.
 *
 * Missing or malformed files are silently skipped; a missing `.hench/runs/`
 * directory returns an empty array.
 */
export async function readRunTokensFromHench(
  projectDir: string,
): Promise<ItemRunTokens[]> {
  const runsDir = join(resolveLayout(projectDir).henchDir, "runs");
  let files: string[];
  try {
    files = await readdir(runsDir);
  } catch {
    return [];
  }

  const out: ItemRunTokens[] = [];
  const jsonFiles = files.filter((f) => f.endsWith(".json"));
  for (const file of jsonFiles) {
    try {
      const raw = await readFile(join(runsDir, file), "utf-8");
      const run = JSON.parse(raw) as MinimalRunRecord;
      if (!run.taskId) continue;
      if (run.status === "running") continue;
      out.push({ itemId: run.taskId, tokens: tokensFromRecord(run) });
    } catch {
      // Unreadable or invalid run file — skip.
    }
  }
  return out;
}
