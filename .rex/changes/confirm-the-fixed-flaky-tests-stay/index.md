---
id: "5111ab09-5947-47bb-929f-e32b8f6b3a87"
type: "change"
title: "Confirm the fixed flaky tests stay fixed for 30 days"
slug: "confirm-the-fixed-flaky-tests-stay"
summary: "A test that fails once in thirty runs can look fixed after a few good ones. This checks a month of real runs before we call these tests fixed, and reopens the work if one comes back."
intent: "Follow-up to \"Fix the tests that fail, then pass on rerun\" (7505896e-8236-421e-8d49-8b7a79b89855), from review of PR 1262.\n\nWhy a month: ci.yml ran 377 times in the 30 days to 2026-12-30. The most frequent of these tests, the credential store takeover, failed 10 jobs in that time, about 3% of the runs that finished. Twenty clean runs would still happen more than half the time with that flake present (0.97^20 = 54%). A hundred clean runs would happen about 5% of the time.\n\nThe nightly Test health report (change 489a9f2c-ca86-44d4-b97b-f2d47246cda8) lists every test that failed and then passed on the same code, so it is the record to read. Start counting when PR 1265 is on main. Only failures after that date count: the report's window reaches back 30 days, so its first reports still show the old ones.\n\nIf a changed test appears, find its cause and open a follow-up fix with the failing job linked. Do not raise its limits to quiet it."
acceptanceCriteria:
  - "30 days after the fixes reach main, and after at least 100 finished ci.yml runs, the Test health report names none of these files with a failure later than the merge: credential-store-writers, branch-health-conflicts, branch-health-collect, mcp-transport, hub-update-restart"
  - "Any of them that does appear has a follow-up change with the failing job linked"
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
---
