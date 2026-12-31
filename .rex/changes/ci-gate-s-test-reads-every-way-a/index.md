---
id: "db534de8-c4e5-4141-bd87-5d22bfe9b42d"
type: "change"
title: "CI Gate's test reads every way a workflow can write a setting"
slug: "ci-gate-s-test-reads-every-way-a"
shortTitle: "Gate test sees quoted settings"
summary: "The test that guards our merge check misses a \"ignore this failure\" setting when it is written in quotes. This makes the test see it, and fail on anything it cannot read."
intent: "Second review of PR 1264 (2026-12-31), reproduced on bba58ccbd: `\"continue-on-error\": true` added to the step that runs the tests, or to the `test` job itself, disappears during parsing, so the gate's tests stay green while failing tests would be tolerated."
acceptanceCriteria:
  - "A failure-tolerating setting on a job or step that CI Gate needs fails the gate's test however YAML allows its key to be written, or the parser refuses the file"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
discoveredFrom: {"item":"89368b98-0cb0-4190-b394-5b21bb36a54e"}
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
