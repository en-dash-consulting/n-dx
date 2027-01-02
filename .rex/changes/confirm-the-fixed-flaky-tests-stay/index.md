---
id: "5111ab09-5947-47bb-929f-e32b8f6b3a87"
type: "change"
title: "Confirm the fixed flaky tests stay fixed for 30 days"
slug: "confirm-the-fixed-flaky-tests-stay"
summary: "A test that fails once in thirty runs can look fixed after a few good ones. This checks a month of real runs before we call these tests fixed, and reopens the work if one comes back."
intent: "Follow-up to \"Fix the tests that fail, then pass on rerun\" (7505896e-8236-421e-8d49-8b7a79b89855), from review of PR 1262.\n\nWhen the 30 days start: 2026-12-31 at 19:38 UTC, when PR 1290 merged (d19addace). The check cannot be made before 2027-01-30 at 19:38 UTC, and later if 100 ci.yml runs have not finished by then. The start is not PR 1265's merge, 2026-12-31 at 18:45 UTC, because PR 1290 (change c22127fb-7eae-4410-afa2-f9df0a2b0ef4) fixed a separate cause of hub-update-restart failures: another web test file left a fake setInterval behind in the worker, and the hub test then stuck at \"waiting for quiet\". Main still had that leak between the two merges, so the earlier start would have measured a known, unfixed cause.\n\nWhy a month: ci.yml ran 377 times in the 30 days to 2026-12-30. The most frequent of these tests, the credential store takeover, failed 10 jobs in that time, about 3% of the runs that finished. Twenty clean runs would still happen more than half the time with that flake present (0.97^20 = 54%). A hundred clean runs would happen about 5% of the time.\n\nHow to check: query GitHub's records for the whole period, from the merge of PR 1265 to the day of the check. The query starts earlier than the 30 days so that a failure of the other four files in between is not missed. Do not read the nightly Test health issue for this. It shows 25 rows at most, covers only the last 30 days, and can be incomplete, so a test missing from it proves nothing. The collector behind it can be called directly: `collectFlakes` in scripts/lib/flaky-tests.mjs (change 489a9f2c-ca86-44d4-b97b-f2d47246cda8) takes `days` and `budget` and returns every event with its tests, uncut. Its `incomplete` list must be empty. GitHub lists at most 1,000 runs per query; if the collector says some are not listed, query the period in parts by creation date. Filter the events to the five files.\n\nThe collector sees tests that later passed on rerun, and failures on main where the same code passed on its PR. It asks GitHub for jobs only for runs that were rerun and failed pushes to main, so it misses a pull request run that failed on its only attempt, and its `incomplete` list stays empty.\n\nSo also check the rest by hand. List every finished ci.yml run in the period that did not succeed, for any event and branch, including cancelled and timed-out runs: a run replaced by a new push can be cancelled after one of its jobs has failed. For each attempt, read the failed jobs the collector did not return. They are pull request runs that were never rerun, including those a new push replaced, and failed main runs outside the collector's two groups. Look for the five files.\n\nGitHub keeps at most 10 error annotations per step. When a failed job has 10 in a step, or names no test, read its log before counting it as clean. If a log is needed and is gone, the check is not complete.\n\nA failure on code that does not contain the fixes does not count; name it and say so. For hub-update-restart the fixes are PR 1265 and PR 1290; for the other four, PR 1265.\n\nIf one of the files appears, find its cause and open a follow-up fix with the failing job linked. Do not raise its limits to quiet it."
acceptanceCriteria:
  - "On or after 2027-01-30 at 19:38 UTC, 30 days after PR 1290 merged, and after at least 100 finished ci.yml runs since that merge, a complete query from the merge of PR 1265 to the day of the check finds no failure of these files on code that contains their fixes: credential-store-writers, branch-health-conflicts, branch-health-collect, mcp-transport (PR 1265), and hub-update-restart (PR 1265 and PR 1290)"
  - "The query's result is not cut to a number of rows, reports nothing incomplete, and is recorded on this change with its start, end, number of runs and any failures of the five files"
  - "The check covers the failed jobs of every ci.yml run in the period that did not succeed, including pull request runs that were never rerun or were replaced by a new push, and reads the log of any failed job whose annotations were cut short or name no test"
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
  - "c22127fb-7eae-4410-afa2-f9df0a2b0ef4"
---
