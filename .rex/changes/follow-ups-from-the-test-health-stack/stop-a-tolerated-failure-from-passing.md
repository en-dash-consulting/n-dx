---
id: "103eb4a6-0732-45ed-b052-ff37ad9c27d6"
type: "task"
title: "Stop a tolerated failure from passing CI Gate"
slug: "stop-a-tolerated-failure-from-passing"
summary: "One setting could make our single required check pass even though tests failed. A test will now catch anyone adding it, and the switch-over steps will list every old check to remove."
description: "Found while reviewing c19523f3-8ee0-4501-b15d-1fdce5897526, before it was pushed.\n\n1. A job-level `continue-on-error` makes `needs.<job>.result` read success even when the job failed, so CI Gate would pass. Adding `continue-on-error: true` to the `test` job left every test in tests/e2e/ci-gate.test.js green. Add a test there that fails when a job CI Gate needs sets `continue-on-error` at job level, whatever its value. Step-level uses stay allowed: `build` has one on the advisory analysis-age step. Add one line on this to the comment beside the ci-gate job.\n\n2. TESTING.md, \"Required CI check\", step 3 lists ten names to remove. The maintainer may have added `Tests (Linux, root+lang)` and `Tests (Windows, root+lang)` to the ruleset before the switch. List those two as well, marked as present only if they were added. Drop the sentence about Tests (macOS) and CLI Smoke Parity: the ruleset does not list them.\n\nChange nothing else."
acceptanceCriteria:
  - "Adding continue-on-error at job level to build or test in ci.yml fails tests/e2e/ci-gate.test.js"
  - "The existing step-level continue-on-error in the build job does not fail it"
  - "TESTING.md step 3 names the two root+lang checks as ones to remove if present"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
