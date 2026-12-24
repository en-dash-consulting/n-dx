---
id: "5c145efd-80be-49d9-8689-d9c7397f0188"
type: "task"
title: "Convert the 19 package e2e tests still outside the hermetic harness and empty the baseline"
slug: "convert-the-19-package-e2e-tests-still"
shortTitle: "Convert 19 remaining package e2e tests to hermetic harness"
summary: "Nineteen of our command-line tests still start our tools with the developer's own settings, so they can pass on one machine and fail on another. This gives them the same clean, isolated setup the rest already use."
description: "PACKAGE_E2E_BASELINE in tests/e2e/hermetic-spawn-policy.test.js names 19 package e2e files that start our CLIs outside tests/hermetic-harness.mjs: graview 1, hench 1, rex 6, sourcevision 11. Convert each one the way 688b01c43 converted packages/rex/tests/e2e/cli-blocked-by.test.ts and packages/sourcevision/tests/e2e/cli-workspace.test.ts: pass the spawn options through withHarnessEnv. Remove each file from the baseline as it is converted. When the list is empty, remove the baseline, its stale-entry check if nothing is left for it to check, and the TESTING.md sentence about it, so the policy covers every package e2e file directly.\n\nSeveral files already build an env by hand (a local hermeticEnv, cleanEnv or userEnv, or a spread of process.env in rex cli-init, cli-hints, cli-smart-add, add-stdin-hang, cli-legacy-layout-notice, sourcevision cli-workspace-discover and graview serve-face). Keep what each test sets on purpose, such as a decoy PATH, a fake home or a credential variable, and layer it on the harness env. Replace a hand-made copy of the harness only when the harness gives the same isolation. Test files only; do not change product code or the harness's defaults. If a test shows a real product bug under the harness, report it in the run summary and leave that file in the baseline with the reason."
acceptanceCriteria:
  - "All 19 files spawn our CLIs through the hermetic harness, and PACKAGE_E2E_BASELINE is empty or removed; a file that cannot be converted stays listed with a written reason."
  - "tests/e2e/hermetic-spawn-policy.test.js passes, and still fails when a package e2e file starts a CLI outside the harness."
  - "Every environment variable a converted test sets or removes on purpose still reaches the child as before."
  - "Every existing assertion stays, no test is skipped or removed and no timeout is raised."
  - "The graview, hench, rex and sourcevision suites and the root suite pass, and TESTING.md describes the policy as it now is."
priority: "medium"
---
