---
id: "85c6c9f4-21d8-4eb4-9cdb-055ba818e7aa"
type: "task"
title: "The hub forgets a live adopted server when its identity cannot be read just before a signal"
slug: "the-hub-forgets-a-live-adopted-server"
shortTitle: "Unreadable identity is not a mismatch"
summary: "Keeps a running dashboard server on the hub's books when the hub briefly cannot check which process it is, so it never starts a second one beside it."
description: "https://github.com/en-dash-consulting/n-dx/pull/1232#discussion_r4983954677. In packages/web/src/hub/children.ts stillAdopted() answers false both when the identity read failed (null) and when the pid now names another process. stopNow() keeps the record only when adopted.identity is null, so with an identity already stored a failed read falls through to forgetting a live server: state stopped, null pid and port, and a respawn duplicates it.\n\nFix: make the check three-way: same process, different process, unavailable. A different process, the hub's own pid, and a pid this supervisor never adopted are still forgotten without a signal. On unavailable, when the pid is still alive, send nothing and keep the pid, port and adoption, with the existing \"still running but could not be identified\" reason. This covers the check before SIGTERM and the one before SIGKILL; a pid that has exited by then counts as stopped. A later stop or health check must be able to try again.\n\nScope: packages/web/src/hub/children.ts and packages/web/tests/integration/hub-adopted-pid-guard.test.ts. Do not skip, weaken or delete a test, change an existing assertion to suit the new code, or raise a timeout. Every decoy process a test signals must be one that test spawned. Update .changeset/hub-adopted-pid-guard.md where its wording stops being true; do not add a second changeset for this unreleased fix."
acceptanceCriteria:
  - "A test with the identity read sequence null, null, A, null shows no signal, the pid and port kept, and no second server; it fails on the code before this task"
  - "A test where the identity cannot be read after SIGTERM and the process is still alive shows no SIGKILL and the pid and port kept; it fails on the code before this task"
  - "A later stop, once the identity reads the same again, stops the server"
  - "A pid whose identity has changed is still forgotten without a signal"
priority: "critical"
tags:
  - "pr-review"
source: "pr-review"
---
