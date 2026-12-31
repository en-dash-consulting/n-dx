---
id: "4dc8a6fe-f313-4926-b2de-91588c147de3"
type: "task"
title: "Explain the quick review cache settings in the docs"
slug: "explain-the-quick-review-cache"
summary: "The guides give the step's measured cost from before the cheaper cache. They should say what changed, and that the new figure is a calculation, not a new measurement."
description: "Docs only; the code is the task before this one.\n\n**`docs/analysis/quick-review-trials.md`**, in the section about the replay of the built step, after \"Against the bar\", add a short subsection titled \"What a shorter cache would have cost\". Facts, all from the replay's own 32 recorded calls at list prices:\n\n- Claude Code kept the prompt cache for an hour, which costs twice the input price to write. The reviewers and the check make one call each and read almost nothing back.\n- hench now turns the cache off for those calls and uses the five-minute cache for the fix session. The same calls would have cost $1.15 a pull request on average instead of $1.60.\n- This is the replay's calls priced again, not a new replay. The reviewers read the same text, so what they find should not change, but that was not measured.\n- On a Claude subscription there is no bill per call, and Claude Code's docs, as read on 2026-12-31, do not say how the two cache lengths count towards plan limits. With an API key the five-minute cache was already the default, so there the saving is smaller.\n\nKeep every number already on the page as it is.\n\n**`docs/guide/configuration.md`**, \"Quick review (experimental)\", in the paragraph \"What it adds\": keep the measured figures and add one sentence that hench has since stopped caching the one-call reviewers, which would bring the same calls to about $1.15, linking to the new subsection. In the paragraphs about the reviewers or the fix, add one sentence naming the two variables hench sets on those Claude calls: `DISABLE_PROMPT_CACHING=1` for the reviewers and the check, `FORCE_PROMPT_CACHING_5M=1` for the fix session.\n\n**`packages/hench/AGENTS.md`**, the quick review paragraph: at most one short clause naming `QUICK_REVIEW_CLAUDE_ENV` and `QUICK_FIX_CLAUDE_ENV`. `tests/e2e/agents-md-size-budget.test.js` caps the size.\n\nNo changeset: the code's own changeset covers it."
acceptanceCriteria:
  - "The trials page says $1.15 is the replay's calls priced again, not a new measurement"
  - "The configuration guide names the two variables and which calls get which"
  - "No measured number on the trials page changes"
  - "The size budget test for AGENTS.md passes"
priority: "medium"
tags:
  - "quick-review"
  - "pr-7"
source: "ndx-capture"
blockedBy:
  - "90f5d0bd-475d-42bb-9863-884632bbf055"
---
