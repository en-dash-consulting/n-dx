---
id: "a019c680-a9b8-4102-a8cc-37b1c15e4d6b"
type: "change"
title: "Price Claude's 1-hour cache writes at their own rate"
slug: "price-claude-s-1-hour-cache-writes-at"
summary: "Claude charges more to keep text in its cache for an hour than for five minutes, and its command line uses the one-hour cache. n-dx prices both the same, so the costs it shows are too low. This makes costs and spend limits use the right price."
intent: "Anthropic bills a 5-minute cache write at 1.25x the input price and a 1-hour one at 2x (platform.claude.com pricing page, checked 2026-12-31). `MODEL_COSTS` in `packages/llm-client/src/config.ts` has only the 5-minute rate, and its comment lists the gap as a known inaccuracy. The Claude CLI writes its main conversation to the 1-hour cache and its subagents to the 5-minute one, so costs of Claude runs read about 18% too low once tokens are counted once (change 3558be9b).\n\n**The data is already there.** Every usage payload of the Claude CLI (`assistant` and `result` lines), its session transcripts and the Messages API carry the split. Recorded on Claude Code 2.1.336:\n\n- main conversation: `\"cache_creation_input_tokens\":9034,\"cache_creation\":{\"ephemeral_5m_input_tokens\":0,\"ephemeral_1h_input_tokens\":9034}`\n- subagent: `\"cache_creation_input_tokens\":25761,\"cache_creation\":{\"ephemeral_5m_input_tokens\":25761,\"ephemeral_1h_input_tokens\":0}`\n\n**One rule everywhere.** The 1-hour count is a new optional field that is a SUBSET of the existing cache-write count. It changes prices only. It is never added to a token total, a token budget or a displayed token count. When it is absent or zero it stays omitted and the cache writes are priced at the 5-minute rate, so old records keep their price and no record is rewritten.\n\n**Names.** `TokenUsage.cacheCreation1hInput`, `AggregateTokenUsage.cacheCreation1hInputTokens`, `BillableTokens.cacheCreation1hTokens`, `ModelCost.cacheWrite1hPerMToken`, `ModelTokenPricing.cacheWrite1hPerMillion`; all optional.\n\n**Out of scope.** New UI, the Haiku 5.5 long-prompt rate, and the shared session driver's output under-count."
acceptanceCriteria:
  - "A Claude run whose usage carries the split costs the same in the hench spend cap, `ndx usage`, the PRD item rollup and the dashboard, with 1-hour writes at 2x the input price."
  - "Records without the split cost exactly what they cost before, and no token total or token budget changes."
touches:
  - "5f775d38-468c-42a8-9c81-2a1ce800a983"
priority: "high"
tags:
  - "hench"
  - "llm-client"
  - "rex"
  - "sourcevision"
  - "web"
  - "usage"
  - "cost"
source: "side-session: usage double count"
blockedBy:
  - "3558be9b-a150-4c01-bb13-090ab4e9a7ad"
---
