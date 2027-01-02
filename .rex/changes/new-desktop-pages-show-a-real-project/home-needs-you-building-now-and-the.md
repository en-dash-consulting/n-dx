---
id: "c68a62c5-4673-4bb9-8699-0dca02180688"
type: "task"
title: "Home, Needs you, Building now and the Guide"
slug: "home-needs-you-building-now-and-the"
summary: "The first page answers: what can I ask for, what needs me, and what is happening."
description: "Bring over the prototype's Home (`src/ui/pages-home.tsx`, `rows.tsx`, `drawings.tsx`, `first-change.tsx` where it still applies), the sidebar's sections, the notices in the corner (`shell.tsx`) and the Guide (`guide.tsx`, `replies.ts`).\n\nHome's three columns come from the store: ideas, building, done, with the counts the records give. The ask box is drawn when `read` is in `can`. Needs you lists only what waits for the person: a result to decide on, a question, trouble, a signed-out AI, a build that waits for a limit. A notice about a page goes away once that page was opened. The Projects section lists the projects the hub knows, with a dot for state, from the hub's own queue and project addresses when the page is served through the hub, and only this project otherwise; pressing one opens that project's `/app/`.\n\nThe Guide answers from the records and a glossary of the words the app uses, with links to the page or button that does it, and says so when it does not know. It never makes up an answer and calls no model."
acceptanceCriteria:
  - "Home lists the project's real ideas, builds and finished requests, newest first"
  - "Needs you is absent when nothing waits, and each row opens the page where it is settled"
  - "A notice disappears once its page was opened"
  - "The Guide answers every question it suggests from the records, and says it does not know otherwise"
  - "The projects list works through the hub, and shows only this project without it"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "15c9289f-0a9b-4919-a538-4ac14d730977"
---
