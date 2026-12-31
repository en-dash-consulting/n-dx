---
id: "1ae5ee81-30eb-4f46-ad9f-a6a20a89f26f"
type: "task"
title: "A finished build waits for Keep"
slug: "a-finished-build-waits-for-keep"
summary: "A request built from the app stays open until the person keeps it, so they hear that it is ready to try, and can ask for a tweak."
description: "Starts from part 9 of the stack (`feat/desktop-ui-build`), with every task before it merged in. In `packages/web/src/server/app` and `packages/hench`.\n\nToday Rex completes a request with its last step and, by default, applies it at once (`rex.applyOn` is `complete`). The pages then said \"kept\", no \"ready to try\" came, and a tweak was refused (`ClosedChangeError`). Part 9 has a first correction (`request-stage.ts`, `requests.ts`, `build-store.ts`) that says `trying` for a request the app built. It treats the sign, not the cause: the product already has the ability before anybody kept it.\n\n1. `build-now` sets the request itself to `in_progress`, which Rex never completes on its own. A request without steps gets one step with its own words and finish line first, because a change that is built itself completes itself. Nothing in Rex changes.\n2. The stage goes by what is recorded: every step done and no decision is `trying`, for as long as it takes; the 14 days don't end it for such a request. The desktop's \"ready to try\" comes. Remove what of the first correction this makes unneeded.\n3. Keep itself is a later task (f6e7d3e0): it completes the request under the project's own `applyOn` and records who and when. Leave a tested function for it here, used by nothing but its tests, only if that keeps the two from drifting; otherwise leave it.\n4. A request somebody builds with `ndx work` in a terminal goes on by the project's own setting. That is their way of keeping it.\n5. `build-now` and `carry-on` release the hold an idea has (`blocked` with nothing it waits on, from the task about settling), only for that request.\n6. For a request that was put off, the server passes `--reset-deferred`, and hench then releases every item that was put off (`collectResettableTasks` in `run.ts`). With `--task`, release only that task and what it is part of; say so in the help and the changeset. Without `--task` nothing changes.\n\nTry it with the real rex and hench under `complete`, `review` and `release`, with a stand-in for the AI: build all steps, look at the stage and the notification, add a step as a tweak would, build it, look again.\n\nFor every point: write the test that fails first, then the smallest change that makes it pass. Keep to the points; note anything else in the run's summary. A patch changeset for each published package that changes. In a test file that starts processes, also through a helper, every recursive removal is written `{ recursive: true, force: true, maxRetries: 10, retryDelay: 100 }`. Everything a person reads is plain American English with no internal names."
acceptanceCriteria:
  - "After its last step a request built from the app is trying, not applied, under all three settings, and the notification comes"
  - "A step added after that is accepted, built, and ends in trying again"
  - "ndx work --auto picks nothing of a request that waits for Keep"
  - "An undecided result is still trying after 30 days"
  - "Building one request that was put off leaves every other one as it was"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "8bf33b23-6143-4029-a9ae-f2465f2bc864"
---
