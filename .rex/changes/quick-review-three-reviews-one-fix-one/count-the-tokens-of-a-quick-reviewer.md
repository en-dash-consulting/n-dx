---
id: "f40aa2df-94b7-449a-ac43-27eedb15d6db"
type: "task"
title: "Count the tokens of a quick reviewer that failed"
slug: "count-the-tokens-of-a-quick-reviewer"
summary: "A reviewer that times out has still cost something. Its tokens are now counted, so the cost limits see the real total."
description: "Review comment on PR 2, reproduced: a rejected reviewer call whose error carries `tokenUsage` (`ClaudeClientError.tokenUsage`, \"Spend retained even when completion fails\") is never charged. In `runStages` (`packages/hench/src/agent/lifecycle/quick-review-step.ts`) only the `.then` of a call charges, so the spend gate can start the next call on a total that is too low.\n\nCharge the usage an error carries, once, the moment the call fails, and keep the call a failed reviewer with its reason. An error without usage, or with unusable counters, charges nothing. Put it in one small helper that takes a promise of a reply, because the check of the fix in the next PR needs the same. Make sure `createQuickReviewer` (`quick-reviewer-call.ts`) lets the error's `tokenUsage` through on both vendors.\n\nTests: one timed-out call beside one that succeeds charges both, once each, on `record.spend`, through `charge` and on the run; an error without usage charges nothing. One test goes through `createQuickReviewer` with a fake Codex that reports usage and then times out.\n\nExtend the existing quick review changeset only if its text needs it."
acceptanceCriteria:
  - "Usage carried by a failed reviewer call is charged once to the step and the run"
  - "The reviewer still counts as failed, with its reason"
priority: "medium"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-2"
source: "ndx-capture"
---
