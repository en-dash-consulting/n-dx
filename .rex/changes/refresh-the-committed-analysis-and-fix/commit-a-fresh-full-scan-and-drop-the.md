---
id: "b309987f-a0aa-4f7f-9f7a-7e1c6a152572"
type: "task"
title: "Commit a fresh full scan and drop the rex exemption"
slug: "commit-a-fresh-full-scan-and-drop-the"
summary: "This brings the saved map of our code up to date, so the architecture checks judge the code we have today. It also removes a temporary exception that was waiting for this refresh."
description: "The scan half is done: the full `ndx analyze --deep --full --wait .` output is committed on this branch, directly before this run. Do not run any analysis, and do not change .n-dx.json or anything under .sourcevision.\n\nWhat is left: remove the `rex` entry and its comment from COHESION_EXCEPTIONS in tests/e2e/architecture-policy.test.js. Its comment asks for exactly this refresh. Keep the COHESION_EXCEPTIONS map and its staleness test in place even when the map is empty, so the next exemption is still checked. Then run the policy suite and confirm every zone gate runs and passes.\n\nThe recorded gitSha is this branch's commit, not a main commit, because the scan had to include this branch's zone pins and types. The branch contained all of main (a29609f44) at the time."
acceptanceCriteria:
  - "The committed manifest names a commit that contains current main and this branch's zone settings"
  - "COHESION_EXCEPTIONS has no rex entry"
  - "tests/e2e/architecture-policy.test.js passes with every zone gate run, not skipped"
  - "Any new exemption or zone type has a written reason"
  - "No file outside the tracked .sourcevision set is committed by the scan"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
blockedBy:
  - "88cc79c3-0bf2-4aed-8064-3c1d1f2c38e1"
  - "322b67bb-a96c-4a0c-b179-26777fb496e9"
---
