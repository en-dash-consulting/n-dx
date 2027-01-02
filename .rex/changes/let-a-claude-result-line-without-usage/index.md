---
id: "567e5a8e-f4d0-4bbd-8071-400b084e3f36"
type: "change"
title: "Let a Claude result line without usage end its interval in the shared session driver"
slug: "let-a-claude-result-line-without-usage"
shortTitle: "End the interval on a usage-less result line"
summary: "If Claude closes part of a dashboard Sidecar turn without saying what it used, the rest of that turn is counted too low. This makes the rest of the turn count in full."
intent: "**Defect.** `claudeUsageEvent` in `packages/llm-client/src/vendor-session-driver.ts` returns early in two cases before it reaches `seen.take`: the line has no usage payload, or `parsed.diagnosticStatus === \"unavailable\"` (for example `usage: {}`). `take` is the only place that resets the filter's running sum, so a Claude `result` line without usage does not end its interval. When the same process prints another `result` line, that one is reduced by messages it never covered.\n\nReproduced: a message with 5 input / 16 output, a `result` without usage, then a `result` with 7 / 40 counts 7 / 40 instead of 12 / 56. With a message of 7 / 2 before the second `result` it counts 12 / 40 instead of 12 / 56. `usage: {}` gives the same as a missing `usage`. No recorded stream has such a line, so this is an edge case.\n\n**Fix.** `UsageMessageFilter.take(rawJson, null)` (`packages/llm-client/src/usage-dedup.ts`, commit a50bec728) ends the interval, counts nothing and keeps the message ids already seen. Pass `null` to it in both early-return cases instead of returning before it; it is a no-op for lines that are not a `result`. Still emit no event for such a line. `takeUncountedUsage` in `packages/hench/src/agent/lifecycle/cli-loop.ts` does the same for hench: read it, do not edit it. Codex is not affected and must not change.\n\n**Tests.** Add the cases to `packages/llm-client/tests/unit/vendor-session-usage.test.ts`, which runs streams through a vendor session with a scripted child; `messageLine` and `resultLine` are in `packages/llm-client/tests/helpers/claude-usage-streams.ts`.\n\n**Changeset.** None to add: `.changeset/sidecar-claude-output-counted.md` on this branch is unreleased and already describes the behaviour."
acceptanceCriteria:
  - "A test runs a message, a result line with no usage field, and a second result line with usage through one vendor-session turn, and the turn reports the message's usage plus the second line's in full; it fails on the code before the fix."
  - "The same holds when the first result line has an empty usage object (test that fails before the fix)."
  - "The same holds when a second message comes before the second result line, whose usage is then reduced by that message only (test)."
  - "A result line without usage emits no token_usage event (test)."
  - "The recorded-stream and Codex tests in vendor-session-usage.test.ts pass unchanged, and cli-loop.ts is not changed."
touches:
  - "5f775d38-468c-42a8-9c81-2a1ce800a983"
priority: "medium"
discoveredFrom: {"item":"ee54029f-f1aa-48e4-bc06-b36e6e1a43ef"}
tags:
  - "llm-client"
  - "sidecar"
  - "usage"
source: "review of PR 1301, reproduced on PR 1306"
---
