---
id: "4391fb11-096a-40cb-9b7b-5a2d2fa6374d"
type: "task"
title: "Sweep Windows descendants that taskkill /T missed"
slug: "sweep-windows-descendants-that"
summary: "On Windows, stopping a command can miss a program it started at the very moment of the stop, which then keeps running. This makes the stop check again and finish the job."
description: "Fixes hench tests/unit/tools/shell.test.ts \"handles command timeout\" (main run 49630583467, EBUSY).\n\nCause: terminateWindowsTree (packages/llm-client/src/process-tree.ts) runs `taskkill /PID <root> /T /F`, which snapshots the tree and then terminates it. A process the shell creates between the snapshot and the shell's death is never seen; Windows never reparents, and after taskkill the code only checks the direct child. sh is not node, so libuv's job object does not cover it.\n\nFix: after taskkill, read the process table (PowerShell `Get-CimInstance Win32_Process`: ProcessId, ParentProcessId, CreationDate; wmic is absent on windows-2025). Kill any process whose parent is in the killed set and whose creation time is after that parent's (rules out recycled PIDs). Repeat until a pass finds nothing or the budget ends. A survivor or an unread table is reported as incomplete in #1209's tree-kill result. Mirror it in packages/core/child-lifecycle.js (terminateTree) and keep tests/unit/tree-kill-parity.test.js passing.\n\nSequencing: same file and result type as #1209 (feat/process-tree-kill-fix-4d5b34); land after #1209 merges. This is the \"option (2b)\" capture from #1209's adversarial-review triage, so do not capture it again.\n\nRepro on macOS (main afa8124d5): copy process-tree.ts beside a small script and run it with Node 26 (type stripping). Force platform \"win32\" and inject a spawnImpl whose \"taskkill\" snapshots the root's descendants, waits 300ms, then kills them. Start `sh -c \"sleep 0.6; node -e 'setTimeout(()=>{},60000)'\"` with treeKillSpawnOptions(\"win32\"), call terminateProcessTree after 500ms, and the node started inside the gap is alive 1s after terminateProcessTree returns. With `sleep 0.1` (node already running at snapshot time) it is killed."
acceptanceCriteria:
  - "On win32, terminateProcessTree does not return while a descendant created during the kill is still alive, within the kill's existing budget"
  - "A process whose creation time is earlier than its supposed parent's is never killed (recycled PID)"
  - "The process-table read is bounded; a table that cannot be read, or a survivor, is reported as an incomplete tree kill, not as success"
  - "core child-lifecycle.js terminateTree gets the same sweep and tree-kill-parity.test.js passes"
  - "Fail-first: a new integration test with real processes, run on every OS, forces platform win32, injects a snapshot-then-kill stand-in for taskkill (and the table reader off Windows), and starts a shell that creates node inside the gap; it expects node dead when terminateProcessTree returns. It fails on main before the fix and passes after; on Windows CI it uses the real CIM reader"
  - "A unit test proves a recycled PID (created before the dead parent) is spared"
  - "hench shell.test.ts is unchanged and still passes"
priority: "high"
tags:
  - "windows"
  - "process-tree"
  - "llm-client"
  - "core"
---
