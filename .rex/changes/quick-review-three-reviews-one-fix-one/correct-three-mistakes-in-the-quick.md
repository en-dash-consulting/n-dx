---
id: "a1b6ec5f-bc3d-4aeb-bf94-23490b048937"
type: "task"
title: "Correct three mistakes in the quick review screen fixes"
slug: "correct-three-mistakes-in-the-quick"
shortTitle: "Correct the quick review screen fixes"
summary: "The quick review screens show file names unharmed, keep a choice made while another is being saved, and no longer point at a current step for a run that has died."
description: "A check of commit `95aab3857` found three mistakes. Each fix is small and should leave less code or the same; do not restructure and do not widen the task.\n\n- **Paths in messages.** `repoPathStripper` in packages/web/src/server/routes-live-task.ts damages other paths when the repository sits in a short folder. With the project at `/app`, `src/app/main.ts:3` becomes `srcmain.ts:3`, `~/app/x` becomes `~x` and `../app/x` becomes `..x`. `/app[old]/a` becomes `.[old]/a`. It is also slow on long text: 300 KB of repeated repository paths takes 10 to 21 seconds and 100 KB of slashes 4 seconds, because it walks back from every match and repeats `[\\\\/]+`. Replace the walk with one pattern: the repository's path counts only where a path starts (a lookbehind for the start of the text or a delimiter, with an optional `file://`), its separators are matched one for one, and what follows is a separator, a delimiter, the end of the text, or a full stop that ends a sentence. `PATH_DELIMITER`, `NAME_CONTINUES` and the `strip` callback's loop should no longer be needed. Results that must stay as they are: every case in the existing test \"makes a path under the repository relative wherever a text holds one\", and the one for a repository opened through a link. A project at the filesystem root needs no handling.\n- **A choice made while saving.** `handleSave` in packages/web/src/viewer/views/robot-wrangler.ts now waits for `loadConfig()` before it clears the saved provider from the unsaved edits. The connection cards stay usable meanwhile, so picking another connection in that moment is thrown away. Clear the provider edit only if it still holds the value that was saved.\n- **The Work tab of a dead run.** `WorkTab` in packages/web/src/viewer/views/live-task.ts marks the last step as current whenever the record says running. For a run whose process has died, the Review tab and the side panel now say it ended, so the Work tab contradicts them. Pass it the same `dead` verdict and count such a run as not running there.\n\nAccepted, leave as they are: the terminal's `hench review pending` heads a problem with the worst rating among the reports still waiting; repeats show their severity without their verdict; one-run quick review sends the provider the window shows.\n\nUpdate the existing PR 4 changesets only if a sentence in them is no longer true."
acceptanceCriteria:
  - "With the project at /app, src/app/main.ts, ~/app/x, ../app/x and /app[old]/a come back unchanged from the live task API, and /app/src/a.ts becomes src/a.ts"
  - "A test shows that 300 KB of repeated repository paths and 300 KB of slashes are each handled in well under a second"
  - "The existing path tests pass unchanged"
  - "A connection picked in Robot Wrangler while another is being saved is still there as an unsaved edit afterwards"
  - "The Work tab marks no step as current for a run whose process has died, and still does for a live or unverified one"
priority: "high"
tags:
  - "quick-review"
  - "pr-4"
blockedBy:
  - "4b2add16-3c45-4087-8904-b012de663aa9"
---
