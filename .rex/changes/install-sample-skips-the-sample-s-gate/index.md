---
id: "72bdae21-49a9-4bf3-9577-7f25eae3211e"
type: "change"
title: "install-sample skips the sample's gate command in a project whose package.json has no test script"
slug: "install-sample-skips-the-sample-s-gate"
shortTitle: "Sample gate skipped when package.json has no tests"
summary: "A project with a package.json but no test script still gets no test command from the sample, so unattended runs on the sample fail there just as before."
intent: "Failure: project with package.json {\"name\":\"x\"} (no scripts.test or scripts.test:all) and no configured command → install-sample sets nothing → hench auto-detection finds nothing → an unattended run fails the gate with \"No test command configured\". Evidence: packages/core/sample-app.js projectHasTestCommand treats the existence of package.json as a test command; hench's resolver (packages/hench/src/tools/test-command-resolver.ts autoDetectTestCommand) only returns one for scripts.test or scripts.test:all. Reachable: install-sample in a JS project without tests. Verdict: should-fix, low; cheap. Fix: read package.json and count it only when it has scripts.test or scripts.test:all. A present placeholder test script still counts (hench would run it), so that case is left alone."
acceptanceCriteria:
  - "install-sample sets the sample's gate command in a project whose package.json has neither scripts.test nor scripts.test:all"
  - "install-sample leaves a project whose package.json has scripts.test or scripts.test:all alone"
  - "tests/e2e/cli-install-sample.test.js covers both"
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "low"
discoveredFrom: {"item":"69558c16-bc00-4e21-8bc5-5ecc7e802e98"}
tags:
  - "ndx-adversarial-review"
  - "severity:low"
  - "demo-walkthrough"
  - "bug"
source: "ndx-adversarial-review"
---
