---
id: "32827ef2-c689-4b12-ae69-edcbafb7c322"
type: "task"
title: "Write the vocabulary and page map for the simplified journey"
slug: "write-the-vocabulary-and-page-map-for"
summary: "One reference page that fixes the everyday words n-dx uses and which pages exist, so every screen says the same thing the same way."
description: "Add a document under `docs/` (suggested: `docs/design/journey-redesign.md`) and link it from the docs index.\n\nContents:\n- The success test and the display rule, quoted from the parent change.\n- A vocabulary table: today's term, the new term, and where it appears. Start from: change -> request, Inbox -> Ideas, run -> build, Robot Wrangler -> AI connection, Sidecar -> Guide, tokens -> cost, worktree -> working copy. Read the prototype (`mockups/ndx-simple-desktop/index.html`) for the rest and list every user-facing noun it uses.\n- A page map: each page in the prototype, what question it answers for the user, and which existing dashboard page or API holds its data today.\n- The seven-phase roadmap with the checkpoint for each phase.\n\nDocumentation only. Do not rename anything in product code in this task."
acceptanceCriteria:
  - "The document exists under docs/ and is reachable from the docs index"
  - "Every user-facing noun in the prototype appears in the vocabulary table with the term it replaces"
  - "Each prototype page has a row in the page map naming its data source in today's code"
  - "The docs build and link checks pass"
priority: "high"
tags:
  - "journey-redesign"
  - "docs"
---
