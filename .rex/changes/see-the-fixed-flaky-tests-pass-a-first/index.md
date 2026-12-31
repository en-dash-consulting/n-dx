---
id: "ce002f81-5c60-47f6-a367-1c1ecc47c9b6"
type: "change"
title: "See the fixed flaky tests pass a first full CI run on Windows and macOS"
slug: "see-the-fixed-flaky-tests-pass-a-first"
shortTitle: "First full CI run of the flaky fixes"
summary: "Most of these failures happened on Windows, but the fixes had only been run on one Mac. The first full CI run has now passed them on Windows, and on macOS where CI runs them there."
intent: "Split from \"Fix the tests that fail, then pass on rerun\" (7505896e-8236-421e-8d49-8b7a79b89855), which closed when its last task did, before this check had been made (review of PR 1265, 2026-12-31).\n\nResult, 2026-12-31: passed. PR 1265's first and only full ci.yml run passed every job, CI Gate included, on its first attempt. It ran on c9b8ffefb, the head that merged.\n\n- Run: https://github.com/en-dash-consulting/n-dx/actions/runs/53009500725\n- Tests (Windows, root+llm-client): credential-store-writers, mcp-transport. https://github.com/en-dash-consulting/n-dx/actions/runs/53009500725/job/164135467129\n- Tests (Windows, web): branch-health-collect, branch-health-conflicts, hub-update-restart. https://github.com/en-dash-consulting/n-dx/actions/runs/53009500725/job/164135467526\n- Tests (macOS): credential-store-writers, mcp-transport, hub-update-restart. https://github.com/en-dash-consulting/n-dx/actions/runs/53009500725/job/164135467230\n\nThe criterion first asked for all five files on macOS. The two branch-health files are not in ci.yml's macOS list (scripts/lib/macos-tests.mjs), so no ci.yml run could meet it. It was corrected when this was recorded.\n\nOne clean run does not show that an intermittent failure is gone. \"Confirm the fixed flaky tests stay fixed for 30 days\" (5111ab09-5947-47bb-929f-e32b8f6b3a87) checks that."
acceptanceCriteria:
  - "The first full CI run of PR 1265 passes, without a rerun, credential-store-writers, branch-health-conflicts, branch-health-collect, mcp-transport and hub-update-restart on Windows, and on macOS those of the five that ci.yml's macOS job runs: credential-store-writers, mcp-transport and hub-update-restart"
  - "The run and its Windows and macOS job links are recorded on this change"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
discoveredFrom: {"item":"7505896e-8236-421e-8d49-8b7a79b89855"}
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
