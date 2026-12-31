---
id: "3ffca351-7703-4978-9f4b-cfae781c827d"
type: "task"
title: "A notification opens its page, and none hides a new problem"
slug: "a-notification-opens-its-page-and-none"
summary: "Pressing a notification still works after the project was away for a moment, the window stays where the person put it, and an old problem no longer hides a new one."
description: "Starts from pull request 1286 (`feat/desktop-ui-notify`), with the tasks before it merged in. In `packages/desktop`.\n\n1. `desktop.ts` `#update()` clears `#pendingView` although nothing was loaded, so a notification pressed while the hub or the project is away opens the project's first page later. Clear it only when the load it was meant for starts, and put it back when that load fails. Drop it when the person picks another project, section or look, or the project is gone.\n2. In `#hide()`, the `leave-full-screen` callback hides the window also after the person has opened it again, and then the Dock can't bring it back. Hide only while `#hidden` still says so.\n3. `waiting-watch.ts` `#saysSignedOut`: a sign-out another project had at the first look hides a new one for good. Another project's sign-out counts only for an hour after it was seen to begin; one that was there at the first look doesn't count.\n4. `waiting.ts` `takeAnswer` remembers another computer's failure as this one's, so a local failure after it is never announced. Store `isWrong(rec)`.\n5. Follow the rules the pages now have for numbers and for what a failed request says (`tests/unit/desktop-needs-parity.test.js`).\n\nFor every point: write the test that fails first, then the smallest change that makes it pass. Keep to the points; note anything else in the run's summary. A patch changeset for each published package that changes. In a test file that starts processes, also through a helper, every recursive removal is written `{ recursive: true, force: true, maxRetries: 10, retryDelay: 100 }`. Everything a person reads is plain American English with no internal names."
acceptanceCriteria:
  - "A notification pressed while the hub or the project is away opens its own page once it is back, unless the person chose something else"
  - "A window opened again before full screen has ended stays open"
  - "A sign-out in one project is announced though another project was signed out before"
  - "A local failure is announced after the same request failed on another computer"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "870a0d13-78a0-4bba-a8dc-03c7799917d2"
---
