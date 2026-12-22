---
id: "f34dacae-6d0e-4151-83a7-d9afaf554d24"
type: "task"
title: "Removing a project deletes it from the hub even when its server could not be stopped"
slug: "removing-a-project-deletes-it-from-the"
shortTitle: "Failed stop keeps the project"
summary: "When the hub cannot stop a project's server, the project stays registered and the person is told why, instead of the server being left running with nothing tracking it."
description: "https://github.com/en-dash-consulting/n-dx/pull/1232#discussion_r4983954683. ProjectSupervisor.stop() resolves normally when the server is still running. Hub.removeProject() in packages/web/src/hub/hub.ts then deletes the supervisor and registry entry, and removeWorktree() has already emptied record.worktrees by then. A later registration starts a duplicate.\n\nFix: stop() answers an explicit outcome, stopped or still running. On still running, removeProject() keeps the supervisor, registry entry, held-run state and queue and reports it; removeWorktree() leaves the worktree list as it was, so nothing needs undoing, and hubExiting is false. The saved hub.json must show the project with its pid, port and worktrees.\n\nBoth DELETE routes in routes.ts (project, and project worktree) answer 409 with an error that names the pid, says the server is still running and the project stays registered, and says to check that the pid is this project's n-dx server, end it if so, and try again (the hub could not identify the pid, so it may by now name an unrelated program: the message must not tell anyone to end it unchecked); the body also carries the project view. The hub does not exit. Decided by the user on 2026-12-18. ndx start stop already prints the hub's error for such an answer and keeps the directory's marker files, so packages/core needs no code change; pin that with a test.\n\nScope: packages/web/src/hub (children.ts, hub.ts, routes.ts, hub-host.ts, project-view.ts), their tests, and one core test for what ndx start stop prints. Do not skip, weaken or delete a test, change an existing assertion to suit the new code, or raise a timeout. Every decoy process a test signals must be one that test spawned. Update .changeset/hub-adopted-pid-guard.md where its wording stops being true; do not add a second changeset for this unreleased fix."
acceptanceCriteria:
  - "A hub-level test removes the last worktree while identity reads are unavailable and shows projectRemoved false, hubExiting false, and the saved registry still holding the project, its worktree, pid and port; it fails on the code before this task"
  - "Both DELETE routes answer 409 naming the pid when the server could not be stopped, and the hub keeps running"
  - "Once the server can be stopped, or has exited, the same DELETE removes the project"
  - "ndx start stop prints the hub's reason, exits non-zero and keeps the marker files on a 409"
priority: "critical"
tags:
  - "pr-review"
source: "pr-review"
blockedBy:
  - "85c6c9f4-21d8-4eb4-9cdb-055ba818e7aa"
---
