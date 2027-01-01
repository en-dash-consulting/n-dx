---
id: "f91e465f-c7f1-4f87-9da8-b8defeb6637d"
type: "task"
title: "Pause the commit timer while quick review works"
slug: "pause-the-commit-timer-while-quick"
summary: "If you set a time limit after which hench commits on its own, it could commit in the middle of a quick review and make a good task fail. The timer now waits until the quick review is done."
description: "Found by a fresh review, reproduced. With `hench.commitMsgTimeoutMs` set (off by default) and `autoCommit` off, hench's own timer (`startCommitMsgWatcher`, started in `packages/hench/src/agent/lifecycle/cli-loop.ts`) can fire while quick review works. It commits the staged work, HEAD moves, and the step then holds a good fix with \"HEAD moved ..., and the fix session cannot commit\". The task fails though nothing was wrong.\n\nPause the timer before the reviewers start and resume it when the step is over, with the time that was left. It must not fire between the reviewers' diff and the end of the check, and must work as before when quick review is off, did not run or has finished. A commit it is already making when the step starts is waited for, and the diff is read after it. A stopped run leaves no timer behind.\n\nTests, failing before the change: a timeout shorter than the quick review, where the task completes with the fix in the commit; the timer still commits afterwards when the run is then left waiting; quick review off, unchanged. Use short times and fake clocks where the existing watcher tests do, and keep the tests free of races.\n\nMention it in the quick review fix changeset only if a user would notice; otherwise give it one line there."
acceptanceCriteria:
  - "hench's commit timer never commits while a quick review works"
  - "The timer still commits after the quick review, and as before when quick review is off"
priority: "medium"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-3"
source: "ndx-capture"
---
