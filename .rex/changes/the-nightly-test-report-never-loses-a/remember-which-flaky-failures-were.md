---
id: "4e7592cf-1677-40a2-9e47-ee4c0a846896"
type: "task"
title: "Remember which flaky failures were reported, and name the two kinds apart"
slug: "remember-which-flaky-failures-were"
summary: "A test that passes on rerun just as the report is being made could be missed forever. The report will remember exactly which failures it has announced, and will stop describing two different kinds of failure as one."
description: "scripts/lib/flaky-tests.mjs, flakySection.\n\n1. FRESHNESS. News is judged by comparing a job's finish time with `since`, but only completed runs are read. A rerun that passed at 04:20 in a run that ends at 04:30 is not read at 04:23, and the next night its pass is older than `since`: never news.\n- Replace `since` with the failed executions already reported: the failed job's id (the original's, as findEvents gives it), with the day it failed. Group ids by day to keep the hidden JSON small. An event that names tests is news when its id is not there.\n- A complete collection saves the union of the kept ids and this night's. Union, not replacement: a run that is being rerun at report time is not listed that night, and its ids must survive. Drop ids whose failure day is before the collection's window; such a run can no longer be listed.\n- An incomplete collection sends no news and keeps the ids as they are, as now.\n- The same failed job moving from \"main only\" to \"passed on rerun\" keeps its id, so it is not news twice. The mainSameTree/failAt special case can go if nothing else needs it.\n- With no kept ids, every event is news, as now. Read an old `{ since }` state without failing.\n\n2. WORDING. \"Failed on main only\" was never seen to pass again. The title \"Tests that pass only on rerun\", the headline \"N tests failed and then passed on the same code\", the introduction and the empty message all claim it was.\n- Title: \"Flaky tests\". The headline gives the two counts apart and leaves out a zero one, for example \"2 tests passed only on rerun and 1 failed on main only, in 30 days.\" A test seen both ways counts in both.\n- The introduction and the empty message name both kinds. Check the header comments, scripts/test-health-report.mjs, the workflow's comments and TESTING.md for the same claim.\n\nTESTS, in tests/unit/flaky-tests.test.js:\n- two nights: a rerun that passed before the first report in a run that finished after it is absent the first night, news the second, and not news the third.\n- a reported run that is being rerun, so not listed one night, is not news when it is back.\n- main only, then passed on rerun: news once.\n- ids older than the window are dropped; an incomplete night changes nothing.\n- a main-only fixture: headline, introduction and title never say it passed on rerun or \"failed and then passed\".\n- no test title in the kept state.\n\nNo changeset."
acceptanceCriteria:
  - "A rerun that passed before one report in a run that ended after it is news in the next report, once"
  - "A failure already reported is not news again when its run was missing for a night or it later passes on rerun"
  - "The kept state is bounded by the 30-day window and holds only job ids and days"
  - "A report with only main failures does not say in its title, headline or introduction that they passed on rerun"
  - "The headline counts the two kinds separately"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
