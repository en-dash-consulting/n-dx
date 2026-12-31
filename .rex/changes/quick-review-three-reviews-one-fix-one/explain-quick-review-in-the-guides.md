---
id: "eae05daa-297e-4efe-8b84-565d32104d6a"
type: "task"
title: "Explain quick review in the guides"
slug: "explain-quick-review-in-the-guides"
summary: "The guides say what quick review does, what it costs, and when to add an adversarial review as well."
description: "Write for a person deciding whether to turn quick review on, in plain words. Docs only: change no code, no setting and no config file. All numbers come from `.run-logs/quick-review-trials-facts.md` (git-ignored, read it with its full path); copy them exactly, and do not commit or link that file.\n\n1. `docs/analysis/quick-review-trials.md` (new, and linked in `docs/.vitepress/config.ts` beside the other analysis pages): the trials' method and results, the first four real tasks, the replay of the built step and the limits. Open with the short answer: what quick review did, that the replay removed 18 of the 53 known bugs and missed its bar of 20, and what that means for the pilot. Name no known bug that the facts file does not name.\n\n2. `docs/guide/configuration.md`, \"Quick review (experimental)\": it already covers the settings, flags, saved setting and the API provider. Check it against the code, and add:\n   - the order in one line: flag, then the task's saved choice, then the project, then off;\n   - when to use it alone and when to add a self or pair review: it is a first pass and does not replace adversarial review;\n   - what it adds: in the replay, about $1.60 and three minutes a change, from $0.72 to $2.54, as a measurement and not a promise, with a link to the analysis page;\n   - that the fix is tested by the project's own test command (`test` in the rex config). With none set, hench only checks that something changed, so the last reviewer and the full test gate are all that check the fix;\n   - that a fix whose check could not run is kept, and the summary says so.\n   Split a long paragraph rather than adding to it.\n\n3. `docs/packages/hench.md`, \"Settings Saved on a Task\": `quickReview` true or false, and `--quick-review` / `--no-quick-review` beside the other flags. Short, with a link to the configuration guide.\n\n4. `docs/guide/dashboard-walkthrough.md`: a few lines in step 4 (the switch and the number of reviewers) and step 8 (choosing it for one run, and what the live run page shows). It is optional and off by default, so do not make it a step. No new pictures.\n\n5. `packages/hench/AGENTS.md`, \"Review modes\": one line pointing at the analysis page and correcting anything the guides now contradict. The file has a size budget (`tests/e2e/agents-md-size-budget.test.js`), so do not lengthen it otherwise.\n\nChecks: the root docs and instruction tests that cover these files (`tests/e2e/agents-md-size-budget.test.js`, `tests/e2e/instruction-alignment.test.js`, and any test that names these docs), and that every link you add resolves. No changeset: nothing a user installs changes."
acceptanceCriteria:
  - "The configuration guide covers both settings, both flags, the saved task setting and their order"
  - "The guide says when to use quick review alone and when to add a self or pair review"
  - "The guide says what tests the fix, and that without a test command only the last reviewer and the full test gate check it"
  - "The trial's method, results and limits are in the repository, with the replay of the built step and that it missed its bar"
  - "The per-task and dashboard guides say how to choose quick review for one task or one run"
  - "No guide presents the cost or the bug counts as a promise"
  - "Every number matches the facts file, and every added link resolves"
priority: "medium"
tags:
  - "quick-review"
  - "pr-5"
source: "ndx-capture"
blockedBy:
  - "dd6614ed-782c-43d8-b86e-c755681035e1"
---
