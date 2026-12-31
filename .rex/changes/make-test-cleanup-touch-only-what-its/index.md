---
id: "a09a99f2-e853-4884-87ce-4d6fb0095991"
type: "change"
title: "Make test cleanup touch only what its own suite started"
slug: "make-test-cleanup-touch-only-what-its"
summary: "Review found that one test suite's cleanup could stop a server belonging to another, and that cleanup errors on Windows were hidden. This makes cleanup prove what it owns and report anything unexpected."
intent: "Review of PR 1265 (2026-12-29), three comments, each confirmed against the code on 2026-12-30. The first is a must-fix. Follow-up to 7505896e-8236-421e-8d49-8b7a79b89855. Only tests, test helpers and docs change."
acceptanceCriteria:
  - "No test teardown stops or signals a hub its suite did not start"
  - "Temp-directory cleanup hides only the Windows lock errors it exists for"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
discoveredFrom: {"item":"7505896e-8236-421e-8d49-8b7a79b89855"}
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
