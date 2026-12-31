---
id: "30171eac-7894-4bbe-8602-1a8eb5920254"
type: "change"
title: "A run started with --allow-dirty can commit changes made before it"
slug: "the-completion-commit-takes-pre-run"
summary: "When you start a task with changes already in your tree, some of them can end up in the task's commit."
intent: "Found by the Codex pair review of the quick review fix. It is older than quick review and has nothing to do with it: quick review starts no fix session on such a tree.\n\nThree ways it can happen, all with `--allow-dirty`: a file staged before the run is in the index when hench commits the task; a self-mode review edits a file that was already changed, and the repair commit takes the whole file; the completion updates the task's row in a `state.yaml` that already held another change.\n\nA first attempt inside the quick review work changed the commit path for every run and made some runs fail, so this needs its own design. Refusing or warning at the start may be better than separating the changes at the end."
acceptanceCriteria:
  - "With either autoCommit setting, completing task A does not publish a pre-run staged change to task B's row in their shared state.yaml. The operator's pre-run staging remains intact."
touches:
  - "9af68a23-2d1f-4853-90a0-c81f118aaa6c"
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:high"
source: "ndx-adversarial-review"
---
