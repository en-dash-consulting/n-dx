---
id: "1d2f997f-7ef1-486d-b38f-a7827f4b5ce0"
type: "task"
title: "A notification's page can be seen, and news from while it was off stays quiet"
slug: "a-notification-s-page-can-be-seen-and"
summary: "Pressing a notification shows its page even when the Guide lies over it, and turning notifications on again doesn't announce what happened while they were off."
description: "Starts from pull request 1286 (`feat/desktop-ui-notify`), with the plan merged in. In `packages/desktop` and `packages/app`.\n\n1. In a window under 960 px the Guide lies over the page: `packages/app/src/ui/shell.tsx` gives `main` the `hidden` attribute, and the address stays the same. So `mayRaise` (`packages/desktop/src/shared/waiting.ts`) keeps quiet about a page nobody can see, and `#openNotice` (`packages/desktop/src/main/desktop.ts`) returns without uncovering it. The window has to know whether the page itself can be seen. When it is covered, a notification comes, and pressing it closes the Guide. The page is not loaded again and nothing typed on it, or in the Guide, is lost. The view's own preload, `dashboard.cts`, already reports the theme and can carry this too; it stays sandboxed, and only the page of the view's own origin is listened to.\n2. `#setNotifications` only turns a switch, which `mayRaise` reads when an answer comes. So what happened while notifications were off is announced when they come on again before the next look. Remember when they were turned on. What the records date before that is not announced. What they date after it is, also when the answer that tells of it was asked for before. What has no date is announced: saying something twice is better than losing it. The number on the Dock doesn't change with any of this.\n\nFor every point: write the test that fails first, then the smallest change that makes it pass. Keep to the points; note anything else in the run's summary. A patch changeset for each published package that changes. In a test file that starts processes, also through a helper, every recursive removal is written `{ recursive: true, force: true, maxRetries: 10, retryDelay: 100 }`. Everything a person reads is plain American English with no internal names."
acceptanceCriteria:
  - "With the Guide over the page, a notification about that page comes though the window is in front, and pressing it uncovers the page with what was typed still there"
  - "Pressing it does the same when the window is in the background, and a page that is in full view is still not announced"
  - "A build that ended while notifications were off is not announced when they are turned on before the next look; one that ended just after is, also when that look was already under way"
  - "The Dock counts the same whether notifications are on or off"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "3ffca351-7703-4978-9f4b-cfae781c827d"
---
