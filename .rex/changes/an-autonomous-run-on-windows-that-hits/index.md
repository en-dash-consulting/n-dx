---
id: "0384a3be-f89c-4429-9538-c10298e8927f"
type: "change"
title: "An autonomous run on Windows that hits the sandbox gate tells the user how to proceed"
slug: "an-autonomous-run-on-windows-that-hits"
summary: "On Windows no sandbox is available, so every unattended run started from the dashboard stops with an \"unexpected error\". This reports the stop as the safety gate it is, before the run starts where possible, and offers the ways forward: run attended, or switch the sandbox off on purpose."
intent: "`assertSandboxReady` (`packages/hench/src/guard/sandbox.ts`) throws a `GuardError` for an autonomous run when the sandbox posture is `unavailable`; on win32 that is always (\"no sandbox backend for win32\"). The CLI prints it as `Error [unexpected error]`, and the dashboard shows it buried in the run output. The gate itself stays: this change is about reporting it and offering the existing opt-outs (`NDX_SANDBOX=off`, or `\"sandbox\": { \"mode\": \"off\" }` in `.n-dx.local.json`, or an attended run), not about running unconfined by default."
acceptanceCriteria:
  - "A run stopped by the sandbox gate is reported as a sandbox gate stop, not as \"unexpected error\"."
  - "The dashboard shows the sandbox gate stop as the run's failure reason, with the two ways forward: run attended, or turn the sandbox off in local settings."
  - "Before starting an autonomous run on a platform with no sandbox backend, the dashboard warns that the run will stop at the gate and offers the same two choices."
  - "Choosing to turn the sandbox off from the dashboard writes the setting only to the machine-local config, never to a tracked file, and requires an explicit confirmation."
  - "With the sandbox off, an autonomous run on Windows starts, and its output and run record state that it ran unsandboxed."
  - "With no opt-out set, an autonomous run on Windows still refuses to start; the default is unchanged."
touches:
  - "3bc1cab2-ebb4-4f6a-8d4f-a19e3fb22a09"
priority: "high"
tags:
  - "hench"
  - "web"
  - "sandbox"
  - "windows"
source: "ndx-capture"
---
