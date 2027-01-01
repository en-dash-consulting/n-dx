---
id: "85d5cc6b-5e7c-453f-a89e-6b6b53d34661"
type: "change"
title: "The dashboard server picks another port when its port is taken just before it listens, instead of failing to start"
slug: "the-dashboard-server-picks-another"
shortTitle: "Retry when the port is lost at listen"
summary: "A dashboard can fail to start when another program takes its port in the last moment, and several dashboards starting together are likely to collide. This makes the server try another port and report the one it really got."
intent: "Review of PR #1311. startServer in packages/web/src/server/start.ts calls findAvailablePort, then migrates, starts watchers and writes the PRD cache, and only then listens. A port lost in that gap rejects with \"Port N became unavailable during startup. Please try again.\" Main has the gap too. PR #1311 makes it likelier outside 3117-3200: servers falling back together now all scan to the same next port. Measured with three concurrent findAvailablePort callers on one taken port and 50 ms before each binds: main binds 3 of 3, PR #1311 binds 1 of 3.\n\nFIX, packages/web/src/server/start.ts. When listen fails with EADDRINUSE, allocate again from the originally requested port and listen again, up to a fixed number of attempts (about 10: each is quick, and servers colliding together lose one rival per round). Only the first allocation needs the long TIME_WAIT retries. When the attempts run out, reject with a clear error as today. Any other listen error fails at once as today. Do not stack handlers: server.listen(port, host, callback) adds a new 'listening' callback per call, so a retried listen must run the startup callback once.\n\nEverything that reports a port must use the one really bound: ctx.port (read by /api/status and the sidecar routes; check no copy of ctx was taken earlier), the port file, logStartup, registerShutdownHandlers and the StartResult. \"Port N is in use - using port M instead.\" is printed today before the server listens, so print it once the port is bound, once, naming the bound port. isFallback is true when the requested port was lost at any point, and stays false for a requested port of 0, which gets another ephemeral port.\n\nTESTS, packages/web/tests/integration, following port-zero-reporting.test.ts (startServer in a child process). Force the loss: in the child, wrap http.Server.prototype.listen so a plain net server takes the port first and the real listen then runs and fails. Cover: lost once; lost every time (bounded, rejects with the clear error); requested port 0; and several servers started together on one taken port, which must all end up listening on different ports. Change no existing test, assertion or timeout, and add no skips.\n\nALSO\n- .changeset/server-stays-near-requested-port.md (added by this PR, unreleased) overstates the change: ndx already moved near the port for another project's dashboard or the hub. Say it applies when the port is lost after that check.\n- The findAvailablePort comment in packages/web/src/server/port.ts says \"as close to `preferred` as possible\", but a taken port inside 3117-3200 scans from 3117. Correct the comment, not the behaviour.\n- Add one new patch changeset for @n-dx/web for the retry, following .claude/skills/ndx-release-notes/SKILL.md.\n\nOUT OF SCOPE. packages/core/web.js, after 30s with no port file, prints and saves an unconfirmed port. Main does this too, and `stop` and `status` identify the server by the saved port, so it is not a small fix."
acceptanceCriteria:
  - "A server whose port is taken between the check and listen starts on another port; the test that forces this fails without the retry"
  - "The port file, /api/status, the startup output and StartResult all name the port really bound, and the \"is in use\" line is printed once, with that port"
  - "When every attempt is lost, the start fails after a fixed number of attempts with a clear error, and other listen errors still fail at once"
  - "A requested port of 0 that is lost gets another ephemeral port and is not reported as a fallback"
  - "Several servers started together on one taken port outside 3117-3200 all end up listening, each on its own port"
  - "The startup callback, shutdown handlers and port file write run once, however many attempts were needed"
  - "The existing web changeset and the findAvailablePort comment describe what the code does, and a new @n-dx/web patch changeset passes the changeset policy test"
  - "No existing test, assertion or timeout is changed"
touches:
  - "5ec16345-5c46-4197-9fa3-bcb50d58ce19"
priority: "medium"
discoveredFrom: {"item":"9c59561c-f897-47a9-897e-ec244ec50746"}
tags:
  - "web"
  - "macos"
  - "tests"
source: "ndx-capture"
---
