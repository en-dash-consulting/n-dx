---
id: "ec8ffc35-2b24-4e96-b881-4637b74b705f"
type: "task"
title: "Build now: start a build from the Ask page with no dead ends"
slug: "build-now-start-a-build-from-the-ask"
summary: "Makes \"Build now\" always lead somewhere useful: the build starts, or the screen explains the one thing in the way and offers the fix."
description: "Wire Build now on the Ask page to start a run for the request's task through the existing dashboard execution route (the one behind today's run controls in `packages/web/src/server/routes-hench.ts`), then show the Building page.\n\nBefore starting, check the three things that refuse a run today and turn each into a screen the user can act on, in plain words, with no terminal command shown:\n- Uncommitted work in the working folder: explain that a save point will keep it safe (depends on the save-point task) and continue; if save points are unavailable, offer \"Build anyway\" and \"Not now\".\n- No test command configured: offer \"Build without an automatic check\" for this build only, and say what that means; do not change saved configuration.\n- Trust needed: handled by the trust task; here, show its prompt inline.\n\nAlso handle: no AI connected (one action to connect), and the concurrency limit reached (the build is queued and says so). Each refusal the server can return for a start must map to one of these screens or a named generic one; list the mapping in the PR."
acceptanceCriteria:
  - "On a clean, trusted project with a test command, Build now starts a run and shows the Building page"
  - "A project with uncommitted work, with no test command, or with no AI connected each shows a screen with one primary action and no terminal command"
  - "A start refused for the concurrency limit shows the build as queued"
  - "Every start refusal the server returns is mapped to a screen, with a test per refusal"
  - "Building without a check applies to that build only and leaves saved configuration unchanged"
priority: "high"
tags:
  - "journey-redesign"
  - "web"
  - "hench"
blockedBy:
  - "d59da569-c404-4f83-828d-75efcb43876d"
  - "875c3e2a-1370-4914-9a9f-d11811bb741c"
  - "85a0b741-ee4b-4b1b-9eb5-6f0296e227bb"
---
