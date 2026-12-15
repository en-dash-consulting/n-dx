---
id: "892a7bd4-9bde-466a-921a-4b9e804f4044"
type: "task"
title: "A dashboard loop stops after its current task during a hold and keeps its place"
slug: "a-dashboard-loop-stops-after-its"
shortTitle: "Loops pause between tasks"
summary: "A long run of many tasks would otherwise keep an update waiting all night. It now pauses between two tasks and carries on afterwards."
description: "A hold must not wait for a whole --loop, --iterations or --epic-by-epic run, and must never cut off a task.\n\nSignal: while held, the hub keeps an owner-only file in the ndx home naming the hold and its expiry, removes it on release, and ignores a stale one at start. The project server passes its path to runs it spawns in one environment variable; hench reads it only between tasks, in runLoop, runIterations and runEpicByEpic, before selecting or claiming the next task. Terminal runs do not get the variable and are unaffected. A missing, expired, unreadable or malformed file means no hold. Keep the check in one small module rather than three copies.\n\nOn a hold the process finishes its normal between-task work (commit, claims released), says that it stopped for an update and how many tasks are left, and exits 0 with a distinct machine-readable outcome. It exits rather than waiting, because the files it runs from are about to be replaced.\n\nResume: the project server records the execution as held with what is left (remaining iterations, or the loop), and the hub puts it back at the head of the queue with the original options, mode, workspace and settings, so it starts once the hold ends. Loop mode continues without pinning the first task again when that task is done. A user's Stop on a held entry removes it. Live and the run views show it as paused, not failed or completed.\n\nWork the hub's queue does not see: the hub only gates POST /api/hench/execute, so today an epic-by-epic start or resume, and the dashboard commands counted in commandJobsInFlight and the rex analyze job, can still start during a hold. The project server reads the same hold signal and refuses each of those with 503 and a message that new work is paused for an update; the dashboard shows that message. Also put the JSDoc that packages/web/src/server/routes-rex/execution.ts lost back above ShutdownRexResult: rexExecutionsInFlight was inserted between the comment and what it documents."
acceptanceCriteria:
  - "A loop running when a hold starts finishes its current task, starts no other, and exits cleanly"
  - "After release the loop resumes with the remaining iterations and the same options, without repeating a completed task"
  - "A run started from a terminal ignores the hold"
  - "Live shows the loop as paused for an update"
  - "While held, starting or resuming an epic-by-epic run or a dashboard command is refused with a message saying new work is paused for an update"
priority: "high"
run: {"tier":"heavy","models":{"claude":"claude-opus-5-5"},"permissionMode":"acceptEdits","skipTestGate":true,"contextNotes":"Read packages/desktop/AGENTS.md and packages/web/src/hub/AGENTS.md first and keep them true: update any rule this task changes. Test only with a temporary NDX_HOME and spare ports, never the hub on 3117. Add a patch changeset for each published package you change (not @n-dx/desktop). Do not run ndx trust, ndx-use or ndx-update. Run only the scoped tests you touch."}
tags:
  - "hench"
  - "hub"
  - "desktop"
blockedBy:
  - "9b11bf36-02fc-4fad-a4a3-6ae1418ba6d9"
---
