---
id: "81cf549c-2480-4065-9abf-b746ebe99899"
type: "task"
title: "Report on the quick review pilot and decide what to do with it"
slug: "report-on-the-quick-review-pilot-and"
summary: "When the pilot ends, the team looks at what quick review found, fixed, broke and cost here, then decides whether to make it the default, keep it opt-in or remove it."
description: "**Not before 2027-01-28.** The pilot ends four weeks after the setting reaches `main`, or after 20 runs with the step, whichever is later. 2027-01-28 assumes it reaches `main` on 2026-12-31: move the date by as many days as the merge is later. This task is deferred until then so no autonomous run picks it up.\n\nReport from the run records of the runs that had the step (`run.quickReview`, and the findings in `.hench/reviews/<run-id>-quick.json`). Run records stay on each person's machine, so collect them from everyone who ran the pilot:\n\n- how many runs had the step, and how many of those skipped the full test gate\n- findings per run, and how many were fixed, skipped, dropped or deferred\n- fixes repaired and fixes undone, and why\n- fixes kept without a check\n- cost and time the step added per run, next to the replay's $1.60 and three minutes, and how the cost was measured\n- what an adversarial, pair or human review still found afterwards in the same changes\n\nThen the team decides: make quick review the default, keep it opt-in, or remove it. Whatever it decides, the experimental labels, the trials page and this repository's setting follow."
acceptanceCriteria:
  - "A report on docs/analysis/quick-review-trials.md gives the numbers above from at least 20 runs over at least four weeks, or says how many there were"
  - "The team's decision is recorded with its reasons"
  - "This repository's setting, the guides and the experimental labels match the decision"
priority: "medium"
tags:
  - "quick-review"
  - "pilot"
source: "ndx-capture"
blockedBy:
  - "f4f684bc-7c83-4800-93c9-2c744df92cf4"
---
