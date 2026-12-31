---
id: "52d6c737-cbaf-4e45-8f7c-7ac7295634ab"
type: "change"
title: "Codex quick fix discards a successful final answer"
slug: "codex-quick-fix-discards-a-successful"
shortTitle: "Codex fixer drops completed replies"
intent: "Verdict: must-fix\n\nRun quick review with Codex as executor. The fixer edits feature.ts, emits an item.completed agent_message with valid results marking finding 1 fixed, emits the standard turn.completed event with usage, and exits 0. The adapter yields the assistant text but neither parser path emits a completion event for turn.completed. The raw tracker closes the turn and accounts for usage but never sets sawCompletion. Hench reports 'it ended without a final result' and defers finding 1 even though it commits the edit.\n\nEvidence: packages/hench/src/agent/lifecycle/cli-loop.ts:1494\n\nReproduced the adapter's event classification with a standard Codex JSONL stream. [Codex JSONL format](https://learn.chatgpt.com/docs/non-interactive-mode#make-output-machine-readable).\n\nExpected: Accept the completed Codex turn's final agent message and keep deferring genuinely incomplete streams."
acceptanceCriteria:
  - "An end-to-end quick-fix test using item.completed (agent_message) followed by turn.completed settles the finding. The same stream without turn.completed leaves the finding deferred."
touches:
  - "6eb227af-ffb2-4f39-8f62-d4afbad09a57"
priority: "high"
tags:
  - "ndx-adversarial-review"
  - "severity:high"
source: "ndx-adversarial-review"
---
