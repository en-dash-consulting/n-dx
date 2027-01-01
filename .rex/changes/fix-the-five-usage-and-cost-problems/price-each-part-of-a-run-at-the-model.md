---
id: "a054dbc9-3d7d-42d0-9939-9c038902373c"
type: "task"
title: "Price each part of a run at the model that used it, on every cost surface"
slug: "price-each-part-of-a-run-at-the-model"
shortTitle: "Price a review at the reviewer's rate everywhere"
summary: "When a run is reviewed by a different model, some screens price the review at the main model's rate and others at the reviewer's. Every screen will use the rate of the model that did the work."
description: "**Defect.** `chargeReviewToRun` (`packages/hench/src/agent/lifecycle/cli-loop.ts`) adds the reviewer's tokens to `run.tokenUsage` and keeps the reviewer's model on its `turnTokenUsage` rows. `ndx usage` and hench's spend cap (`priceRunUsd` in `packages/hench/src/agent/lifecycle/spend-cap.ts`) price each row at its own model and the uncovered rest at `run.model`. Other surfaces price the whole total at `run.model`.\n\nReproduced: a `claude-sonnet-4-6` run whose only row is a `claude-opus-5` review that wrote 1M one-hour cache tokens costs $6 in the item rollup and $10 in the spend cap.\n\n**Surfaces that price a whole run at `run.model`:**\n- `packages/rex/src/core/item-token-rollup.ts`, `costOf`\n- `packages/web/src/server/task-usage/incremental-task-usage.ts`, `readFileContribution`\n- `packages/web/src/server/routes-live.ts`, `priceRuns` (works from run digests, which carry no per-model split today)\n- `packages/web/src/server/routes-live-task.ts`, `priceTokens` for a run's `costUsd`. Its review share (`reviewSpendOf`) already uses the reviewer's model: keep that.\n- `packages/web/src/server/routes-hench.ts`, `priceRun` for the estimates\n\nSearch for any other place that prices a run record's `tokenUsage` at `run.model`, and fix it too.\n\n**Fix.** Price each `turnTokenUsage` row at its own model (the run's model when a row has none), then price only what the run total holds beyond the rows at the run's model, never below zero for each token kind. This is what `priceRunUsd` does, so all surfaces must give its answer. Prefer one shared function in `@n-dx/llm-client` (the foundation tier, which hench, rex and web may all use, through their gateways where they have one) over five copies, and make `priceRunUsd` use it as well. A run with no rows prices exactly as today.\n\nToken counts do not change anywhere: only costs. Keep `costKnown` honest: it is false when any model that is priced has no known rate. In the item rollup the tokens may come from the `tokens` block, so keep its present rules for which counts are used.\n\n**Test.** Extend `tests/integration/cache-write-1h-cost-parity.test.js`: its fixture gives every row the same model, which is why it missed this. Add a case with an executor and a reviewer on different models, both with one-hour cache writes, plus some usage that no row covers, and require one hand-computed cost on all eight surfaces.\n\nDo not change saved run records. Do not edit `packages/llm-client/src/vendor-session-driver.ts` or `vendor-session.ts`: another branch is changing them. The other four review findings are a separate task."
acceptanceCriteria:
  - "The parity test has a mixed-model case (executor and reviewer on different models, one-hour cache writes on both, and usage no row covers) and all eight surfaces give the same hand-computed cost; it fails on the code before this task."
  - "For a claude-sonnet-4-6 run whose only row is a claude-opus-5 review with 1M one-hour cache writes, the rex item cost is $10, the same as priceRunUsd (test)."
  - "A run with no turnTokenUsage rows, and a run whose rows all use the run's model, cost the same as before on every surface (test)."
  - "Token counts and totals are unchanged on every surface."
  - "The live task view still prices the review share at the reviewer's model, and the review share is not counted twice in the run's cost (test)."
  - "A patch changeset with scoped package names says that a run reviewed by another model now shows that model's price for the review in PRD item and dashboard costs."
priority: "high"
tags:
  - "rex"
  - "web"
  - "llm-client"
  - "usage"
  - "cost"
source: "review: en-dash-consulting/n-dx#1301"
---
