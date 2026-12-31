---
id: "870a0d13-78a0-4bba-a8dc-03c7799917d2"
type: "task"
title: "The pages number only what will be built, and name the right day"
slug: "the-pages-number-only-what-will-be"
summary: "A request n-dx won't start on its own no longer has a number, a failed one says so and can be built again, and dates follow the person's own clock."
description: "Starts from pull request 1285 (`feat/desktop-ui-pages`), with the task about the state answer merged in. In `packages/app`.\n\n1. `model.ts` numbers every request that is agreed, also those Rex would not start; hench puts a request off itself after most failed builds, so the page promises a build that never comes. Number only a request with a `turn`, in that order. Add `turn` and `held` to `domain/schema.ts`. Say why the others have none, in plain words for each `held` (`words.ts`, `replies.ts`): after a failed build \"It won't start on its own again\". Keep \"Build it\" for `failed` and `put off`; it is how a person tries again. A blocked one has no such button, because it can only be refused. The desktop's copy of these rules (`packages/desktop/src/shared/waiting.ts`, from pull request 1286) has a parity test: leave its side to the task about notifications, and say so if a rule changed.\n2. `live.ts`: with an unchanged answer the clock moves only when the UTC day changes. In Los Angeles \"today at 11:59 PM\" stays wrong until 4 PM. Move it when the day changes where the person is.\n3. `ago`, `keptOn` and `weekdayOf` count UTC days, so every evening in the US something of the same afternoon is \"yesterday\". Use local days throughout, and find any other place that takes the day from the text of a date.\n4. `story.tsx` credits the whole build to the AI of its last run. Name one only when every run says the same; otherwise \"It was built in …\".\n\nTests set `TZ`, once west and once east of UTC.\n\nFor every point: write the test that fails first, then the smallest change that makes it pass. Keep to the points; note anything else in the run's summary. A patch changeset for each published package that changes. In a test file that starts processes, also through a helper, every recursive removal is written `{ recursive: true, force: true, maxRetries: 10, retryDelay: 100 }`. Everything a person reads is plain American English with no internal names."
acceptanceCriteria:
  - "The numbers on Pending work are the turns of the answer, and a request without one says why"
  - "After a failed build the page doesn't promise that it starts again, and Build it is there"
  - "Every day word is right at 11:59 PM and 12:01 AM in Los Angeles and in Tokyo, also when nothing else changed"
  - "No AI is credited for a build that two worked on, or where one is unknown"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "1136c2c2-9a6d-4bae-b0ec-5e06cd225850"
---
