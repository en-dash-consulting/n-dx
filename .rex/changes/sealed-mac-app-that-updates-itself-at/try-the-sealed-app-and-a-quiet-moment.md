---
id: "62e8b756-2396-4a65-8c72-7b0f41bf8b88"
type: "task"
title: "Try the sealed app and a quiet-moment update on a Mac"
slug: "try-the-sealed-app-and-a-quiet-moment"
shortTitle: "Try the sealed app on a Mac"
summary: "Checks on a real Mac that the sealed app works, that tampering is caught, and that an update leaves no task cut off."
description: "With a temporary NDX_HOME and spare ports: build both architectures ad hoc, run the smoke test on the packaged app, start a hub from it with no node or ndx on PATH, confirm every child runs from the bundle and nothing is written to the cache, change one runtime file and confirm the refusal. With simulated runs, take a hold during a loop, confirm it stops between tasks, stop for an update, start the hub again and confirm the queue resumes. The full Squirrel install needs a Developer ID signature: do that part with the first signed build, including notarization of the sealed runtime."
acceptanceCriteria:
  - "The sealed app passes the smoke test on Apple silicon and Intel (Rosetta)"
  - "The tamper, hold, stop and resume checks pass"
  - "A signed build installs an update over itself with work queued, and the work resumes"
priority: "high"
tags:
  - "desktop"
  - "release"
blockedBy:
  - "ed3528a5-0784-42d3-b993-0f55f6e3b07f"
---
