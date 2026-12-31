---
id: "a1750d4d-484e-44b9-b18d-5d85164f1756"
type: "change"
title: "Make the zone checks judge only the current scan"
slug: "make-the-zone-checks-judge-only-the"
summary: "Review found that the architecture checks still grade a code group that no longer exists, and that two of them could never fail. This makes them read only the current scan and proves each one can fail."
intent: "Review of PR 1263 (2026-12-29), each point confirmed against the code on 2026-12-30. The refreshed baseline has 73 top-level zones in zones.json and 74 folders in .sourcevision/zones; 236 summary.json files for 175 zones and sub-zones. The gates in tests/e2e/architecture-policy.test.js read folders, compare family names that never match, and exempt zones for a reason that no longer holds."
acceptanceCriteria:
  - "Every folder under .sourcevision/zones belongs to a zone or sub-zone in zones.json"
  - "Each of the cycle, coupling and cohesion gates has a test with planted data that makes it fail"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
discoveredFrom: {"item":"ff6f4d5e-b4e6-40ba-8e2f-66a864229bfb"}
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
