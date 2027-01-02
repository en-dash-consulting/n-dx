---
"@n-dx/web": patch
---

A dashboard server started with a parent watch now stops itself, and the analysis and agent runs it started, when its starter is killed (such as a test worker killed mid-run).

`web serve` watches the process that started it when that process names itself in `NDX_PARENT_PID` and is the server's real parent. When the starter goes, the server stops its child processes and releases the port. On macOS and Linux it runs its usual graceful shutdown; on Windows it and its child processes are force-stopped, so that shutdown does not run. Without that variable nothing changes: `ndx start`, the hub's per-project servers and a server started by hand keep running as before, and the `hub` command never watches.

`NDX_PARENT_PID` alone works reliably only once the server has started watching its real parent. If your own launcher needs the server to stop even when the launcher dies during startup, give the server an IPC channel and set both `NDX_PARENT_PID` and `NDX_PARENT_CHANNEL` to the launcher's own pid. For a Node child, `spawnManaged` from `@n-dx/llm-client` with `parentWatch: true` does all of this.

The browser test helper now starts every test dashboard this way, so a killed Playwright or vitest worker no longer leaves a dashboard listening.
