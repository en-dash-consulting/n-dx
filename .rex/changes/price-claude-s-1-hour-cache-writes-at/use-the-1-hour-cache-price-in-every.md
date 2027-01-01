---
id: "97d1c494-fc06-4d6f-ac39-a5ceb26bb290"
type: "task"
title: "Use the 1-hour cache price in every cost that ndx usage, sourcevision and the dashboard show"
slug: "use-the-1-hour-cache-price-in-every"
shortTitle: "Show costs with the 1-hour cache price"
summary: "Every place that shows a cost now charges the one-hour cache at its real price, so the command line and the dashboard agree on what a run cost."
description: "Second half of the change: the readers. Read the parent change for the rule and the field names. The previous task added the fields, the parsers, the rates in `priceTokens` and the 1-hour share on hench run records (`tokenUsage.cacheCreation1hInput` and the same on `turnTokenUsage` rows).\n\nCarry the 1-hour share from where usage is read to where it is priced. Every bucket that sums `cacheCreationTokens` needs the optional `cacheCreation1hTokens` beside it, including residual arithmetic, which must subtract the attributed 1-hour share too.\n\n**`packages/rex/src`**: `core/token-usage.ts` (`henchBillable`, the rex and sourcevision readers, buckets, `byModel`, `estimateCostFromTotals` and its residual); `core/item-token-rollup.ts`; `cli/commands/analyze.ts`, `analyze/reason.ts`, `analyze/decompose.ts`, `analyze/llm-bridge.ts`, `analyze/analyze-shared.ts`; `schema/v1.ts`.\n\n**`packages/sourcevision/src`**: `analyzers/run-ledger.ts`, `analyzers/token-usage.ts`, `cli/commands/analyze.ts`, `schema/v1.ts` and `schema/validate.ts` (an unlisted field can be dropped on load).\n\n**`packages/web/src`**: `server/routes-token-usage.ts`, `server/task-usage/incremental-task-usage.ts`, `server/routes-live.ts`, `server/routes-live-analyze.ts`, `server/routes-live-task.ts`, `server/routes-worktrees.ts` (the run digest feeds the live routes), `server/routes-hench.ts`, `server/routes-sidecar.ts`, `server/sidecar/session-registry.ts` (the before/after difference), `server/dashboard-usage.ts` (the dashboard's own spend ledger), `hub/usage-ledger.ts`. No new UI and no new text.\n\n**A bug on the same path, fix it here.** `tokensFromRecord` in `core/item-token-rollup.ts` prefers a run's `tokens` block and reads `cacheCreation` and `cacheRead` from it. hench writes that block with one combined `cached` count (`normalizeRunTokens`), so both read as zero and the item cost leaves out every cache token. Measured on a real run: the rollup says $0.61, the same tokens price at $3.09. When the block has no split, take the cache counts from the run's `tokenUsage`. Keep `total` as it is today.\n\nCheck `git grep -E 'cacheCreation(Tokens|Input)' packages/{rex,sourcevision,web}/src` for any place that copies usage field by field."
acceptanceCriteria:
  - "One run record with a 1-hour share costs the same in ndx usage, the rex item rollup, the dashboard's utilization, task usage, live and run views, and the hench spend cap (parity test)."
  - "Tokens left over after per-model attribution are priced with their own 1-hour share, and the attributed share is not charged twice (test)."
  - "The rex item rollup prices a hench run record's cache writes and reads: a record in the shape hench saves, with only a combined cached count in tokens, costs the same as its tokenUsage does, and its token total is unchanged (test that fails before the fix)."
  - "A sourcevision manifest and a dashboard spend ledger line keep the 1-hour share through write and read, and are priced with it (tests)."
  - "Run records, manifests and ledger lines without the field give the same costs as before, except the item rollup's corrected cache cost (tests)."
  - "Every displayed token total and token budget figure is the same with and without the split (test)."
  - "tests/unit/token-pricing-parity.test.js passes, and neither web nor rex gains its own pricing arithmetic."
  - "A patch changeset for the affected packages, by scoped name, says that costs of new Claude usage are higher because 1-hour cache writes are charged at 2x the input price, that older records keep the 5-minute price, and that the PRD item cost now includes cache tokens."
priority: "high"
tags:
  - "rex"
  - "sourcevision"
  - "web"
  - "usage"
  - "cost"
source: "side-session: usage double count"
blockedBy:
  - "0431e517-f983-475d-9a16-f3fd0f96a893"
---
