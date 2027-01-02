---
id: "d0ffecfa-ad91-4e1b-b7e8-fd8148818fb6"
type: "change"
title: "A project with a plan and no analysis opens on the setup form instead of its dashboard"
slug: "a-project-with-a-plan-and-no-analysis"
summary: "A fresh clone of a project that has a plan looks as if n-dx was never set up in it: its dashboard shows the welcome page with the setup form, and the list of projects offers only Initialize."
intent: "Found while building the desktop app's new pages.\n\n`isProjectInitialized` in `packages/web/src/server/routes-static.ts` looks for an analysis (`manifest.json`), `prd.json` or `prd_tree/`, and not for a plan in today's format (`product/`). A project with `product/` and no analysis, such as a fresh clone where the analysis isn't committed, counts as not set up. Then `/` serves the welcome page with the setup form, `/api/status` says `initialized: false`, and by that the hub's home page has a card for it with only \"Initialize\" and no link.\n\nAsk `rexDirHoldsPrd` (rex gateway) for the plan, which knows every format. Seen with a real server on a folder that holds only a v2 plan."
acceptanceCriteria:
  - "A project with a plan in today's format and no analysis opens on its dashboard"
  - "The hub's home page links to it and doesn't offer Initialize"
  - "A folder with nothing of n-dx still opens on the setup form"
source: "ndx-capture"
---
