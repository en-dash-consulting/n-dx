---
id: "61354a0b-9276-45ab-90a2-f2c113b0cda6"
type: "task"
title: "Close four edge cases in Claude usage counting and cache-write pricing"
slug: "close-four-edge-cases-in-claude-usage"
shortTitle: "Close four usage edge cases"
summary: "Four rare cases, such as a damaged record or an older progress file, could make a token count or cost come out wrong. Each one is now handled, so a bad record cannot lower the day's spend."
description: "Four findings from review of en-dash-consulting/n-dx#1301, all reproduced.\n\n**1. A Claude `result` line without usage must still end its interval.** `takeUncountedUsage` in `packages/hench/src/agent/lifecycle/cli-loop.ts` returns before `seen.take` when the line has no usage payload, and `take` is the only place that clears `UsageMessageFilter`'s running sum (`sinceResult`, `packages/llm-client/src/usage-dedup.ts`). Sequence: a message with 16 output tokens, a `result` with no usage, then a second `result` with 40 output tokens and no message between them. Counted today: 40. Correct: 56. Clear the sum on every Claude `result` line, keep the seen message ids, and count nothing for the line without usage. Put the behaviour in `UsageMessageFilter`, so that the shared session driver can use it too.\n\n**2. A negative one-hour share must not lower a cost.** `priceTokens` in `packages/llm-client/src/model-pricing.ts` caps the share at the cache-write count but not at zero. On `claude-opus-5-6`, 1M cache writes with `cacheCreation1hInput: -2000000` price at -$1 through `priceRunUsd`; correct is $5. Use the same normalization as `cacheWrite1hShare`. Where a run's rows are summed to find what they cover, a negative share must not raise the uncovered share either.\n\n**3. Cap the transcript's one-hour share per message.** `sumUsage` in `packages/hench/src/store/session-usage.ts` caps the share against all writes seen so far, so the result depends on the order of messages. A 100-token five-minute write followed by a message with 10 writes and a share of 110 gives 110; the reverse order gives 10. Correct in both orders: 10. Cap each message's share at its own write count before adding it. Keep the cap that covers marks saved before the share was recorded.\n\n**4. Read the older per-class cache names in the live analysis cost.** `priceAnalyzeUsage` in `packages/web/src/server/routes-live-analyze.ts` reads only `cacheCreationTokens` and `cacheReadTokens`. `priceRunLedger` in `packages/sourcevision/src/analyzers/run-ledger.ts` falls back to `cacheCreationInputTokens` and `cacheReadInputTokens`. A `claude-opus-5` bucket with 1M of each old name costs $6.75 there and $0 here. Use the same fallback, with the current names taking precedence.\n\nDo not edit `packages/llm-client/src/vendor-session-driver.ts` or `vendor-session.ts`: another branch is changing them. Do not change saved run records or Codex counts.\n\nThese correct behaviour that this branch adds and that is not released yet, so no new changeset is needed. Correct an existing changeset on this branch only if its text becomes wrong."
acceptanceCriteria:
  - "On both hench paths (the event pipeline and the legacy path), a message with 16 output tokens, a result without usage, then a result with 40 output tokens count 56 output tokens; the test fails on the code before this task."
  - "A message id seen before a result without usage is still not counted again after it (test)."
  - "The recorded new, resumed, two-result and subagent streams keep their exact totals."
  - "priceRunUsd on 1M claude-opus-5-6 cache writes with a one-hour share of -2000000 gives $5, and a row with a negative share does not change what the other rows or the uncovered rest cost (test)."
  - "The transcript total has a one-hour share of 10 in both message orders of the example (test)."
  - "priceAnalyzeUsage gives $6.75 for a claude-opus-5 bucket with 1M of each older cache name, and uses the current names when a bucket has both (test)."
priority: "high"
tags:
  - "hench"
  - "llm-client"
  - "web"
  - "usage"
  - "cost"
source: "review: en-dash-consulting/n-dx#1301"
---
