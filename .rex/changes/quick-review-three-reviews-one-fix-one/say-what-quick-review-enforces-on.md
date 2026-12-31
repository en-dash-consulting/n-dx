---
id: "218f22a5-5ba4-4f34-9ca9-d37a405e89aa"
type: "task"
title: "Say what quick review enforces on Claude and only asks of Codex"
slug: "say-what-quick-review-enforces-on"
shortTitle: "Quick review enforces on Claude, only asks of Codex"
summary: "The guide promised that the quick review fix can never run commands or commit. That is only certain with Claude, so the guide now says what Codex can still do and what happens then."
description: "Review comment on PR 5, docs only. The \"Quick review (experimental)\" section of `docs/guide/configuration.md` promises more than hench enforces on Codex. Read the code before you write: `packages/hench/src/agent/lifecycle/quick-reviewer-call.ts`, `spawnQuickFix` and `checkoutMoved` in `cli-loop.ts`, and `compileCodexPolicyFlags`.\n\n**Correct**\n\n- **The reviewers and the check:** \"one model call with no tools\" is enforced on Claude. Codex has a shell, in a read-only sandbox without network and started in an empty folder: it can read files but change none. Codex is told to judge only what it is given.\n- **The fix session:** on Claude only the Read, Edit, Grep and Glob tools exist and no MCP server, so it cannot run a command or commit. Codex is told not to run commands, but it has a shell in its sandbox and could commit.\n- **When Codex commits:** hench reports it and leaves that commit where it is, also when the fix is undone: the files are then put back in a commit of their own. So on Codex a commit you did not approve is possible. Say this plainly, and that Claude is the choice for someone who has to approve every commit.\n\nPut this in one short paragraph or a small two-row table where a reader decides whether to turn quick review on, and shorten the sentences that repeat it. Do not add length elsewhere: the section is long already.\n\n**Also correct**\n\n- `docs/guide/dashboard-walkthrough.md`, about line 301: the stage is now called \"Validating the fix\". Where it lists how a fix can end, add the fix that failed and was left in the working tree.\n- Anything else in these two files or `docs/packages/hench.md` that says a fix passed tests where only validation is known.\n\nNo changeset: only docs change. Run the docs tests that cover these files."
acceptanceCriteria:
  - "The guide limits the no-tools, no-shell and never-commits promises to Claude"
  - "The guide says what Codex is asked to do and what happens when it commits"
priority: "medium"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-5"
  - "docs"
source: "ndx-capture"
---
