---
id: "1c661f1b-9332-434c-a1d8-0d16d2a3f8a9"
type: "task"
title: "A server from an old binary goes back into service when the hub cannot replace it"
slug: "a-server-from-an-old-binary-goes-back"
shortTitle: "Pending server replacement"
summary: "After an update, an outdated dashboard server is kept out of use until it has really been replaced, even if the hub restarts in between."
description: "https://github.com/en-dash-consulting/n-dx/pull/1232#discussion_r4983954691. For attach({ adopt: false }) with an unreadable identity, stopNow() in packages/web/src/hub/children.ts marks the old binary's server healthy, spawnAndWait() returns because the pid is live, the proxy routes to it and the next good health check clears the error. healRecordedBinaries() in hub.ts has already saved the registry without ndxBin, so a hub restart forgets the replacement is due.\n\nFix: persist an optional pending-replacement marker (a boolean, never the old binary's path) on the project record, written in the same save that drops ndxBin, in place of the in-memory replaceOnAttach set. It survives hub restarts and is cleared only once a server from the hub's own entry has been spawned. A health check does not clear it or the reason.\n\nWhile it is set and the old server is still running: the state is the existing \"unreachable\" (no new ChildState value), lastError says why, and nothing is routed to the server: /p/<id>/, the root alias, WebSocket upgrades, the reload signal, the hub session, queued runs and tracker sync. HTTP routes answer the existing 503 with the reason. Decided by the user on 2026-12-18. Work already running there must still count: the running-run count and the live-work read used by updates go on asking the server on its real port, so a withheld project neither undercounts the run limit nor blocks an update as unchecked.\n\nEach health check retries the replacement: once the identity is confirmed the old server is stopped and a new one spawned; if the old process has exited, a new one is spawned. These retries do not use the automatic respawn budget.\n\nScope: packages/web/src/hub, its tests, and the Spawned binary paragraph of packages/web/src/hub/AGENTS.md. Do not skip, weaken or delete a test, change an existing assertion to suit the new code, or raise a timeout. Every decoy process a test signals must be one that test spawned. Update .changeset/hub-adopted-pid-guard.md where its wording stops being true; do not add a second changeset for this unreleased fix."
acceptanceCriteria:
  - "hub-registry-heal.test.ts covers a live old server whose identity is unreadable at first: it is not routed to, the saved registry holds the pending marker and no ndxBin, and a later health check replaces it and clears the marker; it fails on the code before this task"
  - "A second hub started from that saved registry still replaces the old server instead of adopting it"
  - "While pending, the project's HTTP routes and WebSocket upgrades are refused with the reason, and a successful health answer from the old server does not make it healthy"
  - "While pending, runs on the old server still count towards the running-run limit and the live-work answer"
priority: "critical"
tags:
  - "pr-review"
source: "pr-review"
blockedBy:
  - "85c6c9f4-21d8-4eb4-9cdb-055ba818e7aa"
  - "f34dacae-6d0e-4151-83a7-d9afaf554d24"
---
