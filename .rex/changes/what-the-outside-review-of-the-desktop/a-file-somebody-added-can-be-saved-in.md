---
id: "fd0f966e-b909-42e1-817c-093f3af52371"
type: "task"
title: "A file somebody added can be saved in the project from the app"
slug: "a-file-somebody-added-can-be-saved-in"
summary: "When a build needs a picture or a note the person added, the app has a button that saves it in the project, so the request can be built without git."
description: "Starts from pull request 1302 (`feat/desktop-ui-build`), with the tasks before it merged in. In `packages/web` and `packages/app`.\n\nSomebody puts `logo.png` into the folder and asks for it on the home page. The build needs that file, and a build that keeps unsaved files never commits it. Nothing in the app can save a file, so the request fails every time.\n\n1. An act that saves files the person names: one commit with those files and nothing else, with the file's name in its message and no mark of n-dx's builds. Only files that are unsaved now, and only as they are at that moment: when one changed since the page showed it, the act is refused. A file git ignores can't be saved this way. What else is staged or unsaved stays as it was. It waits for a build that is running, and keeps to the folder's lock like the other acts.\n2. The button, \"Save logo.png in the project\", in two places: where the page lists the unsaved files before a build, and where a build stopped because it needed such a file. Before a build, the next press is \"Build it\". After a stopped one, its work is still in the folder, so \"Set it aside\" comes first and then \"Build it\".\n3. Several files: each can be chosen. Saving all of them is never what a single press does without saying so.\n\nBoth copies of the contract change in one commit: `packages/web/src/shared/app-contract.ts` and `packages/app/src/contract.ts`.\n\nFor every point: write the test that fails first, then the smallest change that makes it pass. Keep to the points; note anything else in the run's summary. A patch changeset for each published package that changes. In a test file that starts processes, also through a helper, every recursive removal is written `{ recursive: true, force: true, maxRetries: 10, retryDelay: 100 }`. Everything a person reads is plain American English with no internal names."
acceptanceCriteria:
  - "After pressing it, one commit holds that file alone, and everything else in the folder and in the index is byte for byte as it was"
  - "A file that changed since the page showed it, or that git ignores, is refused with a sentence that says what to do"
  - "A request that needs an added picture can be finished from the app alone: the build stops, the file is saved, its work is set aside, the next build passes"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "05292a83-b8bc-42a4-9b3c-2e3b21ea7374"
  - "1ae5ee81-30eb-4f46-ad9f-a6a20a89f26f"
---
