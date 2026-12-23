---
id: "af7020d3-5d74-44ad-8414-18edcf134ef9"
type: "change"
title: "Split CI's root suite into two jobs and run both on Intel on macOS"
slug: "split-ci-s-root-suite-into-two-jobs"
shortTitle: "Split the root CI job, run it on Intel"
summary: "The largest Mac test job keeps being cancelled because GitHub has too few Apple silicon Macs, and it is too slow for an Intel Mac. Splitting it in two lets both halves run on Intel Macs, which are nearly always available."
intent: "macOS root+llm-client got no Apple silicon runner in any of the three attempts of run 51389947242 (2026-12-23), and as one job it was killed at its 20 minute limit on Intel (run 51158226872). The split already exists on branch feat/test-health-a-b505ec (PR #1207, tasks 1f640218, 1792a767 and bef42711), which is far from merging. The user decided to bring only the split here and run both halves on macos-15-intel.\n\nScope, and nothing else:\n1. Bring over the content of four commits, in this order: 4e690155b, c1c299f55, 1c4a2ace0, c2588f652. All are in the local object store. Leave out everything under .rex/, scripts/hostile-profile.mjs and tests/integration/hostile-profile.test.js: the last two do not exist on this branch and must not be added. With those left out, each `git diff <commit>^ <commit>` applies with `git apply --3way` and no conflict. Do not cherry-pick or commit them one by one. c2588f652 is required: c1c299f55 loosens the check-name test to a subset and c2588f652 makes it exact again.\n2. .github/workflows/ci.yml, `test` job: add two include entries beside the existing Intel ones, `os: macos-latest`, `group: root+llm-client` and `group: root+lang`, each with `machine: macos-15-intel` and no other key. web keeps no machine, so it stays on macos-latest.\n3. tests/e2e/ci-node-versions.test.js, \"runs each macOS group on its machine\": root+llm-client and root+lang expect macos-15-intel; the others are unchanged. Correct the comment above it.\n4. Comments made wrong by this. In ci.yml: the CLI Smoke comment's \"two of its four macOS groups\" becomes four of five; the comment above the Intel entries says four groups run on Intel and only web stays on Apple silicon, keeps web's reason and the hench and rex+sourcevision times, and says the undivided root+llm-client was killed at 20 minutes on Intel and that the halves have not been timed there. Remove \"stays on macos-latest until the root suite is split\". Also check the comments on the macOS timeout and the grammar cache key. In scripts/lib/evals-exclude.mjs, do not mention the hostile profile, which is not on this branch. Keep comments short.\n\nDo not change any timeout, trigger, permission, concurrency setting or existing check name, or anything under packages/. No changeset."
acceptanceCriteria:
  - "Tests (macOS, root+llm-client | root+lang | rex+sourcevision | hench) and CLI Smoke (macOS) run on macos-15-intel; Tests (macOS, web) runs on macos-latest"
  - "Every root test file runs in exactly one half, except the paid sourcevision evals, and a test checks it against vitest's own listing"
  - "The check names of the test job are the existing ones plus root+lang on each OS and on Linux Node 26, compared exactly by a test"
  - "No timeout in ci.yml or release.yml changes"
  - "Grammars are built for root+lang and not for root+llm-client, in ci.yml and release.yml"
  - "Neither scripts/hostile-profile.mjs nor tests/integration/hostile-profile.test.js is added, and no file mentions the hostile profile"
  - "ci-*.test.js, root-shards, select-suites, run-vitest-bind-aware, release-validation and run-all-tests-selection tests pass, with no existing assertion removed or loosened except where the split changes the expected value"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
discoveredFrom: {"item":"0b8a59e8-a3af-4eda-a9a7-e9acebdecf94"}
tags:
  - "ci"
  - "macos"
source: "conversation"
---
