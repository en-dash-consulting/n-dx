---
id: "8ee2c8a4-9446-46f4-8357-004e115891b4"
type: "task"
title: "The safety copy of a build can't be lost while it starts"
slug: "the-safety-copy-of-a-build-can-t-be"
summary: "A build over unsaved files makes a copy of them first. That copy can no longer be deleted while the build is starting, and a folder without git is refused instead of being promised a copy."
description: "Starts from pull request 1289 (`feat/desktop-ui-keep-unsaved`). In `packages/hench`.\n\n1. The copy is made by `beginKeepUnsaved` before `ProcessLimiter` takes its lock (`cli/commands/run.ts`), and `endKeepUnsaved` runs after the lock is given back. In between, `hench unsaved done --yes` deleted the copy, the build went on, the agent overwrote the file and put-back had nothing. The gap is 126 to 262 ms before the lock and 80 to 141 ms after it, and minutes when the start waits for free memory or `--reset-deferred` commits through slow hooks. With `--keep-unsaved`, take the lock before `beginKeepUnsaved` and give it back after `endKeepUnsaved`, on every way out (refusal, error, signal). `unsaved put-back` and `unsaved done` refuse while a run holds it. A build that waits for memory then counts toward the limit of three: say so in the changeset.\n2. In a folder without git, `--keep-unsaved` records nothing, copies nothing and starts: the agent overwrote `notes.txt` and deleted `keep.txt`. Refuse with a `KeepUnsavedRefusal` of its own code in both `beginKeepUnsaved` and `keepUnsavedRefusal`, so `--resolve` says it too. Add the code wherever the codes are listed (`run-resolve.ts`, the help, the docs).\n\nFor every point: write the test that fails first, then the smallest change that makes it pass. Keep to the points; note anything else in the run's summary. A patch changeset for each published package that changes. In a test file that starts processes, also through a helper, every recursive removal is written `{ recursive: true, force: true, maxRetries: 10, retryDelay: 100 }`. Everything a person reads is plain American English with no internal names."
acceptanceCriteria:
  - "While a build over unsaved files is starting, running or cleaning up, put-back and done are refused and its copy stays"
  - "Outside git the option is refused by the run and by --resolve, the agent is never called and no file changes"
  - "The lock is given back on every way a run can end"
priority: "high"
source: "ndx-capture"
---
