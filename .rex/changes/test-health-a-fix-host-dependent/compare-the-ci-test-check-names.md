---
id: "bef42711-f571-44b4-a4b6-d35081d30541"
type: "task"
title: "Compare the CI test check names exactly on both Node versions"
slug: "compare-the-ci-test-check-names"
shortTitle: "Compare CI check names exactly"
summary: "The repository decides whether a change may merge by waiting for checks with particular names. This makes a test fail whenever one of those checks is added, dropped or renamed by accident, so a required check cannot quietly stop reporting."
description: "Commit c1c299f55 added a fifth CI test group and loosened `tests/e2e/ci-node-versions.test.js` so that extra check names are allowed. Before that the test compared the Node 22 names exactly. The looser form no longer notices an unplanned extra or renamed check, so put the exact comparison back, for both Node versions.\n\nChange only `tests/e2e/ci-node-versions.test.js`:\n\n- Node 22: exactly fifteen names, `Tests (<os>, <group>)` for Linux, macOS and Windows and the groups `root+llm-client`, `root+lang`, `rex+sourcevision`, `hench` and `web`.\n- Node 26: exactly five names, `Tests (Linux, Node 26, <group>)` for the same five groups. This is the form GitHub reported on CI run 49677952589 for the four groups that existed then.\n- Keep taking the actual names from the job's own `name:` template, as the test does now. Keep the expected names written out from the lists above, not derived from the workflow.\n- The test name and comment must be true today. main's ruleset requires only the twelve older Node 22 names at present; the other eight are to be added to it by hand when this work merges. So say that the list is what CI must report, and that changing it means changing main's ruleset too. Remove the comment that begins \"A subset\". Do not write that the ruleset requires all twenty.\n- Change no other test in the file, no workflow, no helper and no script.\n\nRun in the foreground, one at a time, never waiting on a background command: `npx vitest run tests/e2e/ci-node-versions.test.js`, `node scripts/run-all-tests.mjs root-policy`, `tests/e2e/cli-dev.test.js` and `tests/integration/scheduler-startup.test.js`. Commit before you finish, in one commit. No changeset, because nothing that ships changes. Start no CI run. Do not edit n-dx config.\n\nKnown sandbox failures you do not own: anything that needs a port, the two hench `test-gate-kill-tree` tests, and llm-client's `repo-trust` test \"requires review of this repository's own run posture and assistant grants\"."
acceptanceCriteria:
  - "The test requires the Node 22 check names to be exactly fifteen: Linux, macOS and Windows for each of root+llm-client, root+lang, rex+sourcevision, hench and web"
  - "The test requires the Node 26 check names to be exactly five, in the form `Tests (Linux, Node 26, <group>)`"
  - "The expected names are written out from lists in the test, and the actual names come from the job's own name template"
  - "An extra, missing or renamed group on either Node version fails the test, shown by trying a rename and an addition in a scratch copy that is not committed"
  - "The test name and comment say that the list is what CI must report and that changing it means changing main's ruleset too, and do not claim the ruleset already requires all twenty"
  - "No file other than tests/e2e/ci-node-versions.test.js changes"
priority: "high"
tags:
  - "testing"
  - "ci"
source: "ndx-capture"
---
