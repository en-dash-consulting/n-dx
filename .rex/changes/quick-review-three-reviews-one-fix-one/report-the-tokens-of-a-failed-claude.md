---
id: "d0605b74-8cd3-4e17-8cc0-dd7f175d8624"
type: "task"
title: "Report the tokens of a failed Claude CLI call"
slug: "report-the-tokens-of-a-failed-claude"
summary: "When a Claude reviewer failed after using tokens, they were not counted in the run's cost, though a failed Codex reviewer's were. Both now count."
description: "Found by a fresh review of this stack, reproduced with a fake CLI. The quick review charges the `tokenUsage` an error carries, and the Codex provider sets it. The Claude CLI provider (`packages/llm-client/src/cli-provider.ts`) never does: a call that exits 1 with an `is_error` envelope reporting 32,000 output tokens charges 0, and a 529 that is retried and then succeeds reports only the second attempt's tokens.\n\nWhen the CLI's output holds a usage block, put it on the `ClaudeClientError` (`tokenUsage`, which the class already has), for both output formats, with the parsers the success path uses. Where the provider retries, add up the attempts: a success returns the sum, a final failure carries it, as `codex-cli-provider.ts` does with its `account` helper. A call that was aborted or timed out carries what its output had already reported, and nothing is estimated. The message, reason and retry behaviour of every error stay as they are.\n\nLook at who else reads `tokenUsage` from a result or an error of this provider, so that nothing is now counted twice, and say in the code where the sum is made.\n\nTests: `packages/llm-client` unit tests for the error envelope in both formats, an envelope without usage, a retry that succeeds, retries that all fail, and a timeout after usage was printed; in hench, one quick reviewer on the fake Claude CLI whose failure is charged once.\n\nChangeset: patch for `@n-dx/llm-client`, and extend this PR's quick review changeset only if its text becomes wrong."
acceptanceCriteria:
  - "A failed Claude CLI call carries the tokens its output reported"
  - "A retried call reports the tokens of every attempt once"
  - "Calls without reported usage behave as before"
priority: "medium"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-2"
source: "ndx-capture"
---
