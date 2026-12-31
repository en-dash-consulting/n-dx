---
id: "ecb5b4b4-170e-4df5-97d7-0e87e32fc0ed"
type: "task"
title: "Keep an alert on record when its check could not run"
slug: "keep-an-alert-on-record-when-its-check"
shortTitle: "Keep an alert on record when its check cannot run"
summary: "When one night's check fails, the report forgets the warning it had given and gives it again the next night. It will now keep the warning on record until a real check clears it."
description: "scripts/lib/test-health-report.mjs. `reported` is rebuilt from the problems found tonight, so a problem whose check could not run drops out and is new again the next night. Reproduced for the cache: over the limit, then a failed lookup, then over the limit gives \"create, update, reopen + comment\".\n\nDO:\n- A section can list the key prefixes it could not check tonight (name it plainly, for example `unchecked`). renderReport keeps every previously reported key that matches one, beside tonight's problem keys. Compare whole key parts, so `coverage:below:rex` never matches a suite whose name starts with \"rex\".\n- cacheSection: on a failed or unreadable lookup, `cache:over-limit` is unchecked. Only a successful measurement at or under the limit clears it.\n- coverageSection has the same gap: a suite below its floor, then not measured for a night (a lost runner), then below again alerts twice. For a suite that was not measured, its `coverage:below:` keys, and its `coverage:tests:` key when its tests did not run, are unchecked. With coverage skipped and no earlier numbers, all coverage keys are.\n- A kept key is not counted as one of tonight's problems. Say in the report that it was reported before and could not be checked this time, naming the key.\n- planIssue: a kept key is not new.\n\nTESTS, in tests/unit/test-health-report.test.js:\n- cache: over, failed lookup, over: one notification in all, also when a person closed the issue in between. Over, failed, under, over: two.\n- a suite: below, not measured, below: \"below\" is notified once; \"not measured\" is notified on its own night.\n- the prefix match does not cross suite names (for example web and web-x).\n- the report with a kept key does not read \"Nothing wrong\" and names the key.\n\nUpdate the header comment and TESTING.md. No changeset."
acceptanceCriteria:
  - "Over the limit, a failed lookup, then over the limit gives one notification"
  - "A successful measurement at or under the limit clears the alert, and going over again is new"
  - "A suite below its floor that is not measured for a night is not reported as newly below"
  - "The report says which earlier alert it could not check"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
