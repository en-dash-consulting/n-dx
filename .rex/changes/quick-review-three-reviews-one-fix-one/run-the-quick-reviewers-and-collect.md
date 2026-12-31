---
id: "d89cf879-9011-4ad2-96eb-28f941ee256b"
type: "task"
title: "Run the quick reviewers and collect their findings"
slug: "run-the-quick-reviewers-and-collect"
summary: "Several independent reviewers read the change at the same time, so mistakes that one of them misses can still be caught."
description: "After `validateCompletion` passes and before `runReview` in `processSuccessfulResult` (packages/hench/src/agent/lifecycle/cli-loop.ts), start the configured number of reviewers together. Put the sequencing in its own module with callbacks, as pair-review-rounds.ts does, so it can be tested without a CLI and cli-loop.ts does not grow by it.\n\n**The call.** A quick review is one model call, not an agent session. Use `provider.complete()` from @n-dx/llm-client, as pre-run-commit-gate.ts does. That call leaves Claude's tools, project settings and MCP servers on unless it is told otherwise, so pass `--tools \"\"`, `--strict-mcp-config`, `--setting-sources=` and `--disable-slash-commands` in `cliFlags`, and run it in an empty temporary folder. For Codex use the read-only sandbox in the same kind of folder. Use the same trust-checked environment as the review pass (`resolveSessionCliEnv`).\n\n**The diff.** `collectPairReviewScope` lists untracked files by name only and expects the reviewer to open them. A reviewer with no tools cannot, so their contents have to be added to the diff. List changed test files by name and leave their contents out, as the trials did. Cut an over-long diff between files, never inside one.\n\n**The answer.** Take the JSON object out of the reply text, then read it with `parseReviewReport`, which refuses anything but bare JSON. The reply has no `action`, and the parser reads a missing one as `failed`, so hench sets each finding's outcome itself. The model writes no report file.\n\n**The prompt.** This is the reviewer prompt used in the trials. Change its wording only with a reason, because the results depend on it:\n\n```text\nYou are running an adversarial review pass. You are a fresh reviewer: you did not write this change.\n\nYour job is to find what breaks. You are not summarizing the change or confirming it looks reasonable. Treat every completion claim, acceptance criterion and confident comment as an assertion under test.\n\nTwo rules keep this pass honest:\n1. Every finding needs a concrete failure trigger: specific inputs or state, and the specific wrong output, crash or corruption that results. If you cannot construct one, drop the finding.\n2. Before writing a finding down, look for the guard, caller-side check or type that makes your scenario impossible. If you find it, drop the finding.\n\nWork these dimensions: inputs that were not imagined; failure paths, especially an error the caller reads as success; concurrency and ordering, including state that changes between a check and its use; platform differences; contract drift between caller and callee; and each acceptance criterion, one at a time.\n\nA short list of real defects is the goal. Invented findings cost a human triage each. Report only defects in this change or defects it exposes.\n\nAnswer with one JSON object and nothing else:\n{\"findings\":[{\"title\":\"the defect, stated as a defect\",\"location\":\"path or path:function\",\"severity\":\"critical|high|medium|low\",\"verdict\":\"must-fix|should-fix|not-worth-fixing\",\"scenario\":\"concrete trigger -> wrong result\",\"expected\":\"what the code should do\"}],\"summary\":\"what you attacked\"}\n```\n\nIn this pull request the findings are only reported: every must-fix and should-fix finding is recorded as deferred."
acceptanceCriteria:
  - "A fake provider sees the configured number of calls start before the first one finishes"
  - "Each call gets the task brief and the diff and nothing about the other reviewers"
  - "On the Claude CLI the recorded arguments turn off tools, project settings, MCP servers and slash commands, and the working folder is empty"
  - "A new file that is not committed appears in the reviewers' diff with its contents"
  - "An over-long diff is cut between files, and the files left out are named in the brief and on the run"
  - "One failed or unreadable report does not stop the step; when all fail, the task completes and the summary says the quick review did not run"
  - "An interrupt, the session time limit and the cost limits stop the reviewers as they stop any other session of the run"
  - "The help text, the configuration guide, the dashboard's setting description and the unreleased changeset say that findings are only reported for now, not fixed"
priority: "high"
run: {"tier":"heavy"}
tags:
  - "quick-review"
  - "pr-2"
source: "ndx-capture"
blockedBy:
  - "efa337db-724e-4022-9399-2a27327dabc0"
---
