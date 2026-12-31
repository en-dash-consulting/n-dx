---
id: "90f5d0bd-475d-42bb-9863-884632bbf055"
type: "task"
title: "Stop quick review paying for a cache nobody reads"
slug: "stop-quick-review-paying-for-a-cache"
shortTitle: "Cheaper prompt cache for quick review"
summary: "Each quick reviewer makes one call, yet pays extra to store its text for an hour. Turning that off, and storing the fix session's text for five minutes, should cut the step's price by about a quarter without changing what anyone reads."
description: "On a Claude subscription, Claude Code writes the prompt cache for one hour by default, at twice the input price. A quick reviewer, and the check of the fix, are one call each: across 33 recorded runs they wrote 3,762,996 tokens to the cache and read back 14,800. The fix session has many turns and does read its cache, but within minutes.\n\nClaude Code takes the choice from the environment of the process: `DISABLE_PROMPT_CACHING=1` turns caching off, and `FORCE_PROMPT_CACHING_5M=1` uses the five-minute cache, at 1.25 times the input price. Both were tried on real calls with Claude CLI 2.1.336.\n\n**Build**\n\n1. In `packages/hench/src/agent/lifecycle/quick-reviewer-call.ts`, add two exported constants beside `QUICK_REVIEW_CLAUDE_FLAGS`: `QUICK_REVIEW_CLAUDE_ENV` (`DISABLE_PROMPT_CACHING: \"1\"`) and `QUICK_FIX_CLAUDE_ENV` (`FORCE_PROMPT_CACHING_5M: \"1\"`). Say in one short comment each why.\n2. In `createQuickReviewer`, when the vendor is Claude, call with `{ ...opts.cliEnv, ...QUICK_REVIEW_CLAUDE_ENV }`. This covers the reviewers and the check. Codex keeps `opts.cliEnv` as it is.\n3. In `spawnQuickFix` in `cli-loop.ts`, when the vendor is Claude, pass `{ ...ctx.cliEnv, ...QUICK_FIX_CLAUDE_ENV }` as `cliEnv`. This covers the fix and its one repair. Codex is unchanged.\n\nDo not change `ctx.cliEnv` or `opts.cliEnv` themselves: the work session, the review pass and everything else share them and keep the default cache. Add no setting. Do not touch how costs are counted.\n\n**Tests**\n\n- In `packages/hench/tests/integration/quick-review-call.test.ts`: the fake Claude CLI also records the two variables. A reviewer call gets `DISABLE_PROMPT_CACHING=1` and not the other, and the `cliEnv` object it was given is unchanged. A Codex reviewer gets neither, if that file or a neighbouring one already fakes a Codex CLI.\n- In `packages/hench/tests/integration/quick-review.test.ts`, in the test harness that already fakes the whole loop: the fix session and its repair get `FORCE_PROMPT_CACHING_5M=1` and not the other; the work session gets neither; the check gets `DISABLE_PROMPT_CACHING=1`.\n\nIf the environment of the test process itself holds either variable, the tests must still pass: set or clear them in the test.\n\n**Changeset:** one patch changeset for `@n-dx/hench`. Say what the user gets: the quick review step costs less on Claude, with the same reviewers and the same input. Say that prices are list prices, and that a session with an API key already used the five-minute cache.\n\nDocs are a task of their own. Do not edit `docs/` or any `AGENTS.md` here."
acceptanceCriteria:
  - "On Claude, every quick reviewer and the check run with DISABLE_PROMPT_CACHING=1"
  - "On Claude, the fix session and its repair run with FORCE_PROMPT_CACHING_5M=1"
  - "The work session, the review pass and every Codex call keep the environment they have today"
  - "Tests fail without the change and pass with it"
priority: "medium"
tags:
  - "quick-review"
  - "pr-7"
source: "ndx-capture"
---
