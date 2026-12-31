---
id: "1543c75f-3ad9-4816-bb89-7f73a5f57447"
type: "change"
title: "The nightly test report never loses a warning or claims more than it checked"
slug: "the-nightly-test-report-never-loses-a"
shortTitle: "Nightly report keeps every warning"
summary: "In a few cases the nightly report could drop a warning, repeat one, or say all is well when it had not looked. This closes those gaps before the report goes live."
intent: "Second review of PR 1270 (2026-12-31), five points, all confirmed on 3652ff497:\n1. A failed report run, or one started on another branch, counts as \"already checked\", so coverage is skipped for that commit; with no saved numbers the report then says \"Nothing wrong\".\n2. The issue is saved before the comment is posted, so a failed post loses that notification for good.\n3. A rerun that passes while its run is still finishing is missed by that night's report and never becomes news.\n4. The headline, introduction and section title call failures seen only on main \"failed and then passed\".\n5. A failed cache lookup forgets the over-limit alert, so the next night repeats it."
acceptanceCriteria:
  - "A night in which any step of the report fails loses no notification, and the next good night sends each one once"
  - "Coverage is skipped only when a successful run on main already measured that commit"
  - "The report never says nothing is wrong about something it did not check"
  - "Tests that passed on rerun and tests that failed only on main are never described as the same thing"
  - "A failed lookup neither clears an alert nor repeats it"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
discoveredFrom: {"item":"489a9f2c-ca86-44d4-b97b-f2d47246cda8"}
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
