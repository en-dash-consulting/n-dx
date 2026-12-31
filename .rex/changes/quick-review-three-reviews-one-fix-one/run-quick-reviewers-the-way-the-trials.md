---
id: "f81a26ba-b013-4f38-aaf9-bd0edf743c44"
type: "task"
title: "Run quick reviewers the way the trials did, and never lose the diff"
slug: "run-quick-reviewers-the-way-the-trials"
summary: "The first real run showed that a reviewer can waste its whole reply, and that some git settings hide the change from reviewers. This makes both impossible."
description: "Found by running the built reviewers on this pull request's own diff with the real Claude CLI on 2026-12-30: three reviewers, $2.31, 7 findings, and one reviewer lost.\n\n**1. The review instructions must be the system prompt.** The trials passed the reviewer prompt with `--system-prompt` and sent only the task and the diff as the message. The built step puts everything in the message, so Claude Code's own system prompt stays active and tells the model it has tools. One of three reviewers then invented terminal commands and looped until it had written 64,934 tokens ($1.53) with no report. None of 31 saved trial replies was unusable, and the longest was 10,962 tokens. On Claude, pass `QUICK_REVIEW_PROMPT` with `--system-prompt` and keep it out of the message. Codex has no such flag here, so it keeps the combined prompt. Also pass `--no-session-persistence`, as the trials did, so the diff is not left in a saved session.\n\n**2. Git settings must not change what the reviewers see** (`collectQuickReviewDiff`, `splitGitDiff` in agent/analysis/quick-review.ts). Reproduced:\n\n- `color.ui=always`, `color.diff=always` or `diff.external` set: no file is recognised, and the run records \"no change to review\".\n- `diff.noprefix` or `diff.mnemonicPrefix` set: the file names are wrong.\n- a tracked file with a space in its name keeps git's trailing tab (`my spec.test.ts\\t`), so a test file is shown in full.\n- a name with a quote or a control character arrives quoted.\n\nPin the output format on the command line and read the names from a NUL-separated listing, as `listUntrackedPaths` does. If git reports changed files but none could be read from the diff, say that, not \"no change to review\".\n\n**3. A project in a subfolder of its repository.** Untracked paths are relative to the repository, and hench's and rex's own paths are relative to the project, so the filter does not match there. `matchesProjectPath` already takes a `repoPrefix` for this.\n\n**4. A time limit set by the caller is final on Codex too.** `codex-cli-provider.ts` rejects its timeout as retryable, so a reviewer can run for several times the session limit. The Claude provider already treats it as final.\n\n**5. Keep an unusable reply.** Today only \"no usable report\" is kept, which is not enough to find a cause like the one above. Save the reply text beside the report in `.hench/reviews/` and name the file in the failure line.\n\n**6. The step never fails a task,** also when its pre-check throws, for example because the spend ledger cannot be read.\n\nReported by two reviewers and not real: a second quick review in the same run overwriting the first one's cost. `processSuccessfulResult` reaches the step only on a valid result, and every path after it ends the attempt loop."
acceptanceCriteria:
  - "On the Claude CLI the recorded arguments carry the trial prompt as the system prompt, the message holds only the task and the diff, and no session is saved"
  - "With color.ui=always, diff.external, diff.noprefix or diff.mnemonicPrefix set in the repository, the reviewers get the same diff and file names as without them, tested against a real git repository"
  - "A changed test file with a space in its name is named and not shown, and a file name with a quote is reported as it is"
  - "In a project that is a subfolder of its repository, a new file is shown with its contents and hench's and rex's own files are left out"
  - "A Codex call that passes a time limit set by the caller is not started again"
  - "An unusable reply is saved, and the failure names the file"
  - "If the pre-check throws, the task still completes and the summary says why the quick review did not run"
priority: "high"
run: {"tier":"heavy"}
tags:
  - "quick-review"
  - "pr-2"
source: "ndx-capture"
blockedBy:
  - "f9a02bd3-0b9f-4fcd-bd56-62fc8867b4da"
---
