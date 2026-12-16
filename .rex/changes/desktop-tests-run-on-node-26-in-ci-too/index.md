---
id: "c02af2d5-0425-467b-bebb-5162bbe6f687"
type: "change"
title: "Desktop tests run on Node 26 in CI too"
slug: "desktop-tests-run-on-node-26-in-ci-too"
shortTitle: "Desktop tests on Node 26"
summary: "Main now runs every test group on both supported Node versions. The desktop tests were only in the Node 22 group after the merge."
intent: "After merging main's Node 26 support (#1181), tests/e2e/ci-node-versions.test.js fails: the rex+sourcevision group in .github/workflows/ci.yml lists the desktop suite on Node 22 but not in its Node 26 Linux twin. Make the Node 26 entry list exactly the same suites, runner and timeout as its Node 22 counterpart. Change only .github/workflows/ci.yml. No changeset."
acceptanceCriteria:
  - "npx vitest run tests/e2e/ci-node-versions.test.js passes"
  - "Only ci.yml and this PRD item change"
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "high"
discoveredFrom: {"item":"8fbc23b1-709a-483c-89c7-e7beca1211a4"}
run: {"tier":"light","models":{"claude":"claude-haiku-5-5"},"permissionMode":"acceptEdits","skipTestGate":true}
tags:
  - "desktop"
  - "ci"
---
