---
id: "df83fc6d-da0a-44e3-a63a-74ed317d88bb"
type: "task"
title: "Correct what the dashboard guide says about a held quick review fix"
slug: "correct-what-the-dashboard-guide-says"
shortTitle: "Correct the dashboard guide for a held quick review fix"
summary: "The dashboard guide said a failed fix is left uncommitted in the working tree. It can also be in the last commit, so the guide now says what the page says."
description: "`docs/guide/dashboard-walkthrough.md`, in \"8. Start the agent and watch it work\", says the run page's **Review** tab shows \"whether the fix was kept, was undone, or failed and was left in the working tree uncommitted\". A fix the run stopped on was not always failing, and on Codex it can already be in the last commit. The page now says the run stopped and the fix was not undone, and tells the reader to look in the last commit, the index and the working tree (`packages/web/src/viewer/views/live-quick-review-model.ts`).\n\nSay that in one or two plain sentences and link to the quick review section of the configuration guide. Look for the same claim in the other pages this branch added or changed: `docs/analysis/quick-review-trials.md`, `docs/packages/hench.md` and `docs/guide/configuration.md`. In the trials page, where it says what has changed since the replay, if it says so at all, mention that the fix session is now also told not to edit files git ignores.\n\nDocs only, so no changeset. Check with the docs suites in `tests/e2e` that read these pages."
acceptanceCriteria:
  - "No guide says a held quick review fix is always uncommitted or always in the working tree"
priority: "medium"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-5"
  - "docs"
source: "ndx-capture"
---
