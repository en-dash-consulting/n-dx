---
"@n-dx/web": patch
---

A dashboard server whose starter is killed before it can stop it (such as a test worker killed mid-run) now stops itself, along with the analysis and agent runs it started.

`web serve` watches the process that started it when that process names itself in `NDX_PARENT_PID` and is the server's real parent. When the starter goes, the server stops its child processes and releases the port. On macOS and Linux it runs its usual graceful shutdown; on Windows it and its child processes are force-stopped, so that shutdown does not run. Without that variable nothing changes: `ndx start`, the hub's per-project servers and a server started by hand keep running as before, and the `hub` command never watches.

The browser test helper now starts every test dashboard this way, so a killed Playwright or vitest worker no longer leaves a dashboard listening.
