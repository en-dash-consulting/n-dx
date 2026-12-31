---
id: "5111ab09-5947-47bb-929f-e32b8f6b3a87"
type: "change"
title: "Confirm the fixed flaky tests stay fixed for 30 days"
slug: "confirm-the-fixed-flaky-tests-stay"
summary: "A test that fails once in thirty runs can look fixed after a few good ones. This checks a month of real runs before we call these tests fixed, and reopens the work if one comes back."
intent: "Follow-up to \"Fix the tests that fail, then pass on rerun\" (7505896e-8236-421e-8d49-8b7a79b89855), from review of PR 1262.\n\nWhen the 30 days start: when PR 1290 merges, not PR 1265 (changed 2026-12-31). PR 1265 merged on 2026-12-31 at 18:45 UTC. PR 1290 (change c22127fb-7eae-4410-afa2-f9df0a2b0ef4) fixes a separate cause of hub-update-restart failures: another web test file leaves a fake setInterval behind in the worker, and the hub test then sticks at \"waiting for quiet\". Main still has that leak until PR 1290 merges, so an earlier start would measure a known, unfixed cause. That change is not in blockedBy because it is not on main yet; add it once it is. If PR 1290 is closed without merging, start from whatever fixes the leak instead.\n\nWhy a month: ci.yml ran 377 times in the 30 days to 2026-12-30. The most frequent of these tests, the credential store takeover, failed 10 jobs in that time, about 3% of the runs that finished. Twenty clean runs would still happen more than half the time with that flake present (0.97^20 = 54%). A hundred clean runs would happen about 5% of the time.\n\nHow to check: query GitHub's records for the whole period, from the merge of PR 1265 to the day of the check. The query starts earlier than the 30 days so that a failure of the other four files in between is not missed. Do not read the nightly Test health issue for this. It shows 25 rows at most, covers only the last 30 days, and can be incomplete, so a test missing from it proves nothing. The collector behind it can be called directly: `collectFlakes` in scripts/lib/flaky-tests.mjs (change 489a9f2c-ca86-44d4-b97b-f2d47246cda8) takes `days` and `budget` and returns every event with its tests, uncut. Its `incomplete` list must be empty. GitHub lists at most 1,000 runs per query; if the collector says some are not listed, query the period in parts by creation date. Filter the events to the five files.\n\nThe collector sees tests that later passed on rerun, and failures on main where the same code passed on its PR. Also look at failed main runs outside those two groups for the five files. A failure on code that does not contain the fixes does not count; name it and say so. For hub-update-restart the fixes are PR 1265 and PR 1290; for the other four, PR 1265.\n\nIf one of the files appears, find its cause and open a follow-up fix with the failing job linked. Do not raise its limits to quiet it."
acceptanceCriteria:
  - "At least 30 days after PR 1290 merges, and after at least 100 finished ci.yml runs since then, a complete query from the merge of PR 1265 to the day of the check finds no failure of these files on code that contains their fixes: credential-store-writers, branch-health-conflicts, branch-health-collect, mcp-transport (PR 1265), and hub-update-restart (PR 1265 and PR 1290)"
  - "The query's result is not cut to a number of rows, reports nothing incomplete, and is recorded on this change with its start, end, number of runs and any failures of the five files"
  - "Any of the five that does appear has a follow-up change with the failing job linked"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "medium"
discoveredFrom: {"item":"7505896e-8236-421e-8d49-8b7a79b89855"}
tags:
  - "trust-in-ci"
source: "ndx-capture"
blockedBy:
  - "7505896e-8236-421e-8d49-8b7a79b89855"
  - "489a9f2c-ca86-44d4-b97b-f2d47246cda8"
  - "ce002f81-5c60-47f6-a367-1c1ecc47c9b6"
---
