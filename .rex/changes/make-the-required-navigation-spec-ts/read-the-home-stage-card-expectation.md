---
id: "98aaa2df-5616-476c-ad15-fa91771de7a1"
type: "task"
title: "Read the Home stage-card expectation in navigation.spec.ts from STAGE_ORDER instead of a stale hard-coded 4"
slug: "read-the-home-stage-card-expectation"
shortTitle: "Derive Home stage cards in navigation test from model"
summary: "The navigation test still expects a fourth Home card for Tune, which was folded into Work on purpose in November. The test should read the stages from the same model the page uses, so it checks the real three cards and cannot drift again."
description: "`packages/web/tests/e2e-ui/navigation.spec.ts:121` asserts `toHaveCount(4)` on `.stage-card`. Home renders 3, and 3 is correct. e4d0cc896 (2026-11-04) changed the count from 3 to 4 when Tune was a stage. d0f11344b (2026-11-20) folded Tune into Work deliberately: `STAGE_ORDER` in `src/viewer/views/stages.ts:299` is `[\"analyze\",\"plan\",\"work\"]`, Home's heading says \"Three stages\", and `tests/unit/viewer/home-tune-facts.test.ts` asserts that no Tune card exists. That commit updated the unit tests and `tests/e2e-ui/happy-click/shell.spec.ts`, which use `STAGES`, but not this spec, because CI never runs it.\n\nFix the test, not the page. Do not simply change 4 to 3. Import `STAGE_ORDER` from `../../src/viewer/views/stages.js`, the same way the spec already imports `VIEW_META` and for the same reason (its header: read from the navigation model rather than hand-kept). Assert that the cards' `data-stage` attributes equal `STAGE_ORDER` in order. That is stricter than a count: it checks which stages appear and their order. Keep the rest of the test, including the Plan-card click and the timeout, unchanged. Test-only change: no changeset. No product code changes."
acceptanceCriteria:
  - "navigation.spec.ts takes the expected Home cards from STAGE_ORDER and asserts the `.stage-card` data-stage values equal it in order; no literal stage count remains in the test."
  - "The 10_000 ms timeout and every other assertion in 'a bare URL lands on home…' are unchanged."
  - "No product source file changes."
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "web"
  - "e2e-ui"
  - "test"
---
