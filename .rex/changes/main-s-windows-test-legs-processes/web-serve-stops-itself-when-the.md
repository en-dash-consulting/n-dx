---
id: "10994075-faff-4693-9440-52ef29bfe3bd"
type: "task"
title: "web serve stops itself when the process that spawned it with a parent watch dies"
slug: "web-serve-stops-itself-when-the"
shortTitle: "web serve watches its parent"
summary: "The dashboard server only stops when it is told to. If the program that started it is killed first, as a browser test worker can be, the server keeps running for good with nothing tracking it. This lets a starter ask the server to watch it and shut down cleanly when it disappears, and has the browser test helper ask for that."
description: "Found 2026-12-18 while tracing 22 orphaned `web serve` processes on the developer's machine (see the sibling task on the POSIX process query, which is why their teardown never signalled them).\n\nCAUSE. `web serve` (packages/web/src/cli/index.ts, startServer in src/server/start.ts) handles SIGINT and SIGTERM and nothing else: watchParentProcess appears nowhere in packages/web/src. hench and sourcevision install it at CLI start; web does not. startDashboard (packages/web/tests/e2e-ui/helpers/fixture-project.ts) starts the server with a plain spawn, no NDX_PARENT_PID and no IPC channel. So when a Playwright worker or vitest worker is killed before afterAll runs (SIGKILL, a runner timeout, a killed agent run), or teardown throws before its SIGTERM, the server is reparented to PID 1 and listens until someone finds it.\n\nFIX. (1) Product, @n-dx/web: the `serve` command calls watchParentProcess() from @n-dx/llm-client at start. Its default onParentGone (terminateOwnTree) stops the server's descendants and then sends the server SIGTERM, so the existing graceful shutdown runs. It is a no-op unless NDX_PARENT_PID names the process's real parent, so `ndx start`, the hub's per-project servers and a server started by hand behave as before. Do not add it to the `hub` command. (2) Test helper: startDashboard spawns the server with NDX_PARENT_PID set to the worker's pid and an IPC channel on a POSIX-safe stdio slot, keeping stdout and stderr piped, and unrefs the channel so it never holds the worker open. Use the spawned node's real path, not a version-manager shim, or the watch ignores the pid (see spawnManaged in packages/llm-client/src/exec.ts). Windows: a watching child must be spawned outside the parent's job object (parentWatchSpawnOptions); follow that rule or leave Windows on its current path and say so.\n\nCheck the web package's llm-client import surface before adding the import: follow packages/web/AGENTS.md and src/server/AGENTS.md on gateways, and add the export to the existing gateway if one is required.\n\nSEQUENCING. Same helper file as the sibling tasks on the POSIX process query and the Windows tree kill; land after them. Patch changeset for @n-dx/web.\n\nNever skip, weaken or delete a test, and never raise a timeout."
acceptanceCriteria:
  - "`web serve` started with NDX_PARENT_PID naming its real parent and an IPC channel exits through its graceful shutdown within a few seconds of that parent being killed with SIGKILL, and the port is released"
  - "A process the server had started with parentWatch (the sv analyze or ndx work stand-in from tests/fixtures/orphan-tree) is gone as well"
  - "`web serve` started without NDX_PARENT_PID, or with one that does not name its parent, installs no watch and keeps running when its starter exits; the `hub` command is unchanged"
  - "Fail-first: an integration test that spawns a stand-in parent which starts the server the way startDashboard does, then SIGKILLs the stand-in, finds the server still listening on the current code and gone with the fix; liveness is judged by the port or a connection, not a pid"
  - "startDashboard's servers carry the watch: with the helper's own spawn, killing the spawning process ends the server with no call to stopDashboardAndWait"
  - "A patch changeset for @n-dx/web describes the change in user terms; tests/e2e/cli-dev.test.js and tests/integration/scheduler-startup.test.js pass"
priority: "medium"
tags:
  - "web"
  - "process-leak"
  - "posix"
source: "Process-leak investigation on the developer's machine, 2026-12-18; approved by the user."
---
