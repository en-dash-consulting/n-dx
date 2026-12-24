---
id: "875c3e2a-1370-4914-9a9f-d11811bb741c"
type: "task"
title: "Save points: snapshot the working folder, uncommitted work included, before every build"
slug: "save-points-snapshot-the-working"
shortTitle: "Save points: snapshot uncommitted work before every build"
summary: "Takes a complete snapshot of the project before each build, including work the user has not committed, so anything a build does can be undone."
description: "Decided by the product owner: a save point includes the user's own uncommitted work.\n\nBefore a run starts, record a snapshot of the whole working folder (tracked changes, staged changes and untracked files that are not ignored) as a commit object under a hidden reference, suggested `refs/ndx/savepoints/<runId>`, without changing the user's working files, index, branch or stash. Build the snapshot tree with a temporary index file so the real index is never touched. Record the reference and the HEAD at that moment in the run record beside the existing `startHead` fields.\n\nLimits to state in code comments and docs: ignored files are not captured; the snapshot is local and is not pushed. Add retention: keep the save point for a run until its result is kept or undone, then for a configurable number of days (default 14), and prune older ones at run start.\n\nPlace the git logic where hench already runs git for runs, respecting the gateway rules (hench must not import `node:child_process` directly; see `tests/e2e/architecture-policy.test.js`). Must work in a linked worktree and in a repository with no commits beyond the first. A snapshot failure must not start the build silently: report it and let the caller decide."
acceptanceCriteria:
  - "Before a run starts, a reference exists whose tree matches the working folder, including modified, staged and untracked non-ignored files"
  - "Taking a save point leaves the working files, the index, the current branch and the stash list byte-for-byte unchanged, with a test asserting each"
  - "The run record names the save point reference"
  - "It works in a linked worktree and in a repository with a single commit"
  - "A failed snapshot is reported to the caller and the run does not start silently"
  - "Save points older than the retention period are pruned at run start, and a patch changeset for @n-dx/hench is included"
priority: "high"
run: {"tier":"heavy","reviewMode":"pair"}
tags:
  - "journey-redesign"
  - "hench"
  - "git"
---
