---
id: "c0d47208-0ce8-4b95-84c9-59caf6679bda"
type: "task"
title: "Result: a page to try the change, see what changed, and decide"
slug: "result-a-page-to-try-the-change-see"
summary: "The page a user lands on when a build is ready: try it, read what changed in plain words, then keep it, undo it or ask for a tweak."
description: "Build the Result page behind the journey flag, matching the prototype.\n\n- Header: the request's title, then one chip. When the test gate and review passed: \"All checks passed\". Otherwise: \"N things to look at\", and one panel per problem that could change the decision, with what is wrong in one sentence and an action. Test counts, review outcome, steps, time, cost and the save point sit behind a Details link, closed by default.\n- Try it: when the project has a run command configured, start it through the existing \"Run project\" slot (`packages/web/src/server/routes-run-commands.ts`) and show its address with \"Open in a new tab\". With no run command, omit the section; do not show an empty box.\n- What changed: three to five plain statements. Source them from the run's review report or summary when present; otherwise one light-tier model call over the diff summary, cached on the run record. Never list file paths here.\n- Buttons: Keep and Undo call the Keep/Undo actions. Ask for a tweak opens the Ask page pre-filled with a reference to this result.\n\nRead the gate and review outcome from the run record and event stream; do not re-run anything."
acceptanceCriteria:
  - "A run whose gate and review passed shows one checks chip and no checks panel"
  - "A run with a failed gate or a review finding shows one panel per problem with an action"
  - "Details is closed by default and shows tests, review, time, cost and save point when opened"
  - "Try it appears only when a run command is configured, and starts and stops the app through the existing slot"
  - "What changed shows plain statements with no file paths, and the model is called at most once per run"
  - "Keep and Undo call their actions and return to Home with the request in the right list"
priority: "high"
tags:
  - "journey-redesign"
  - "web"
blockedBy:
  - "7c2fadc4-54c2-41a0-bfce-9cff60b410d4"
---
