---
id: "b309987f-a0aa-4f7f-9f7a-7e1c6a152572"
type: "task"
title: "Commit a fresh full scan and drop the rex exemption"
slug: "commit-a-fresh-full-scan-and-drop-the"
summary: "This brings the saved map of our code up to date, so the architecture checks judge the code we have today. It also removes a temporary exception that was waiting for this refresh."
description: "Last step of this change. Merge current main into the branch, then run the full model-backed `ndx analyze --deep --full .`, as efc5293f2 did, directly in the checkout and outside hench's sandbox, with no other n-dx write command running. Do not use --fast. October's run took about 14 minutes and used about 885,000 input and 92,000 output Claude tokens; expect more now. It sends file paths, code structure, doc comments and rule files to the configured model.\n\nRemove the `rex` entry from COHESION_EXCEPTIONS, whose comment asks for exactly this refresh. Commit only the files .sourcevision/.gitignore tracks."
acceptanceCriteria:
  - "The committed manifest names a gitSha on current main and a finished narration"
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
