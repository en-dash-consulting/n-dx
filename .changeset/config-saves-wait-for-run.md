---
"@n-dx/core": patch
"@n-dx/web": patch
"@n-dx/hench": patch
"@n-dx/llm-client": patch
---

A dashboard settings save or `ndx config` while `ndx work` runs is now applied when the run ends, instead of being reverted by the run and failing it.

`ndx work` keeps a hold on n-dx's own config (`.n-dx.json`, `.n-dx.local.json`, `.mcp.json`) for as long as a task runs. `ndx config` waits for the hold to go, says so on stderr and saves after it (Ctrl-C cancels); the dashboard keeps the save in its own memory and applies it then, redone against the files as the run left them so two saves do not overwrite each other. A hold whose process has exited is ignored and removed, and a run that exits without unwinding (a second Ctrl-C) removes its hold on the way out.

The hold only decides whether to wait. Removing or faking it cannot get a write accepted: a save that lands during the run is still reverted, and nothing on disk is read to accept a deferred save.
