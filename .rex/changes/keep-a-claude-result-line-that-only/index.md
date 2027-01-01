---
id: "44f4e73d-516d-4636-9307-9ffdd0dd89bb"
type: "change"
title: "Keep a Claude result line that only completes measured calls from setting the Sidecar's context size"
slug: "keep-a-claude-result-line-that-only"
shortTitle: "Keep partial result usage out of context size"
summary: "When Claude leaves the usage off one message of a Sidecar turn, a long conversation can look shorter than it is and miss its refresh. This keeps the size right while still counting every token toward the cost."
intent: "**Defect.** Two readers take a Sidecar conversation's context size from the latest `token_usage` event that carries input or cache tokens: `runTurn` in `packages/web/src/server/sidecar/session-registry.ts` (`ended = contextTokens(event.tokenUsage) || ended`) and `latestContextTokens` in `packages/web/src/viewer/hooks/use-sidecar.ts`. A Claude `result` line's event holds what its messages left out. When a message reported no usage, that remainder carries input tokens, and it replaces the last call's real context.\n\nReproduced with a ceiling of 1,000: the first call reports no usage, the last call reports 1,200 input, `result.usage` says 1,800 input. 1,800 is billed, which is right, but the drawer shows 600 and the checkpoint is skipped.\n\n**Fix.** Tell apart a `result` that supplements measured calls from a `result` that supplies the only measurement of the last call.\n\n- In the shared driver (`claudeUsageEvent`, `packages/llm-client/src/vendor-session-driver.ts`), mark the `result` line's `token_usage` event when the last main-conversation call before it, since the previous `result` line, reported its own usage. A new optional field on `RuntimeEvent` (`packages/llm-client/src/runtime-contract.ts`), for example `tokenUsageSupplement?: true`, documented as: counts toward spend, but is no call's context size.\n- `UsageMessageFilter` (`packages/llm-client/src/usage-dedup.ts`) holds the per-process state, so it is the place to remember whether the last main-conversation call was measured. Only `assistant` lines are calls: `user` and `system` lines also reach the driver and must not change it, nor must subagent lines (`parent_tool_use_id` set). One message arrives as several lines with the same id, so a repeat of a measured message stays measured. What `take` returns must not change: hench counts through it.\n- Both readers skip a marked event, and keep skipping one with no input or cache tokens. The field travels in the stored frames, so add it to the viewer's own type (`packages/web/src/viewer/hooks/sidecar-types.ts`). Frames without the field read as today.\n- The event still adds to `SessionTurnResult.tokenUsage`, the session's tokens, the ledger line and the cost.\n\n**Must stay as it is** (all checked before the fix, ceiling 1,000):\n- Usage only on the `result` line, 5,000 input: drawer 5,000, checkpoint at 5,000.\n- First call reports 900, the last call reports none, `result` says 2,100: the remainder of 1,200 is the last call's, so drawer 1,200 and checkpoint at 1,200.\n- One `result` interval measured at 900, then a second interval with usage only on its `result` line, 1,200: drawer 1,200, checkpoint at 1,200.\n\n**Tests.** `packages/web/tests/unit/server/sidecar-context-refresh.test.ts` has scripted streams with `earlierCalls` and `usageOnlyOnResult`; `packages/web/tests/unit/viewer/hub-session-drawer.test.ts` covers the drawer's figure; `packages/llm-client/tests/unit/vendor-session-usage.test.ts` and `vendor-session-driver.test.ts` cover the driver.\n\n**Out of scope.** `packages/hench/src/agent/lifecycle/cli-loop.ts` (do not edit it) and Codex. No changeset to add: the unreleased `.changeset/sidecar-claude-output-counted.md` already says the ceiling is measured from the last call of a turn."
acceptanceCriteria:
  - "A test runs a Sidecar turn with a ceiling of 1,000 whose first call reports no usage, whose last call reports 1,200 input and whose result line reports 1,800 input: 1,800 input is billed, the recorded context is 1,200 and the checkpoint runs. It fails on the code before the fix."
  - "For the same turn's stored frames the drawer's context figure is 1,200 (test that fails before the fix)."
  - "A turn with usage only on its result line still sets the context and checkpoints from it (test)."
  - "When the last call reports no usage but an earlier one does, the result line's remainder still sets the context (test)."
  - "After one measured interval, a second interval with usage only on its result line sets the context from that line (test)."
  - "The driver marks a result line's usage event only when the last main-conversation call since the previous result line reported usage; user, system and subagent lines do not change that (test)."
  - "Token totals from the recorded-stream, usage-less result and Codex tests are unchanged, and cli-loop.ts is not changed."
touches:
  - "5f775d38-468c-42a8-9c81-2a1ce800a983"
  - "1710be37-554f-47bf-a9e0-609a6ab90768"
priority: "high"
discoveredFrom: {"item":"ee54029f-f1aa-48e4-bc06-b36e6e1a43ef"}
tags:
  - "llm-client"
  - "web"
  - "sidecar"
  - "usage"
source: "review comment 5113216380 on PR 1306"
---
