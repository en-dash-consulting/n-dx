---
"@n-dx/core": patch
"@n-dx/web": patch
"@n-dx/hench": patch
"@n-dx/llm-client": patch
---

While `ndx work` runs, `ndx config` and `ndx init` now wait and write when the run ends, and a dashboard settings save, or `hench config apiKeyEnv|claudePath`, is refused with a message to save again after the run.

Both used to write straight away, where the run reverted the save and failed. `ndx work` now keeps a hold on n-dx's own config (`.n-dx.json`, `.n-dx.local.json`, `.mcp.json`) for as long as a task runs. `ndx config` waits for the hold to go, says so on stderr and saves after it (Ctrl-C cancels). A dashboard save answers HTTP 409 naming the run (its pid, start time and hold file); the settings page shows that error and keeps the edit unsaved, and nothing is written or kept to apply later. A hold whose process has exited, or that its run has not touched for two minutes, is ignored and removed, so a hard-killed run whose pid was reused blocks saves for two minutes at most; the messages name the hold file to remove by hand. A run that exits without unwinding (a second Ctrl-C) removes its hold on the way out.

The hold only decides whether to wait or refuse. Removing or faking it cannot get a write accepted: a save that lands during the run is still reverted.
