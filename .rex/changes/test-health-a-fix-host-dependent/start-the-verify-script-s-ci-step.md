---
id: "f48001e2-442c-4baa-b570-61232224a245"
type: "task"
title: "Start the verify script's CI step through the hermetic harness, and correct the evals comment"
slug: "start-the-verify-script-s-ci-step"
shortTitle: "Harness the verify CI step test"
summary: "One end-to-end test was missed when the others moved to the clean shared environment, so it can still pick up a developer's own settings. This moves it across and corrects a misleading comment."
description: "Two small leftovers from task 7e599435. Read TESTING.md#hermetic-harness first.\n\n1. tests/e2e/verify-script-ci-step.test.js spawns `[...verifyCiStep(), tmpDir, \"--format=json\"]` with no `env`. The step comes from package.json's `verify` script (`node packages/core/cli.js ci .`), so it starts our CLI with the worker's own home and PATH. Build its env with `hermeticEnv()` from tests/hermetic-harness.mjs. Change nothing else in the test; every assertion stays.\n\nThe static policy test (tests/e2e/hermetic-spawn-policy.test.js) cannot see this file because the path is read at run time. Add the file to the header comment's list of forms it cannot see (a command read from package.json). If one cheap, reliable rule would catch this form, add it with a scanner test; otherwise leave the scanner alone.\n\n2. The comment on EVALS_EXCLUDE in scripts/hostile-profile.mjs says the sourcevision evals make real LLM calls. They do not: tests/gauntlet/sourcevision-evals/evals.test.js runs `analyze --fast`, which makes no model call. Say instead that they are slow, write .gitignore files into tests/fixtures/sv-evals, and run only through `pnpm gauntlet:evals`.\n\nDO NOT EDIT anything else: no n-dx config, no .github/workflows, no timeouts, no product code. No changeset.\n\nTESTS. Run in the foreground: tests/e2e/verify-script-ci-step.test.js, tests/e2e/hermetic-spawn-policy.test.js, tests/integration/hostile-profile.test.js, tests/e2e/cli-dev.test.js, tests/integration/scheduler-startup.test.js. Do not run the full root suite. Leave no command running when you finish."
acceptanceCriteria:
  - "tests/e2e/verify-script-ci-step.test.js starts the CI step with a harness-built env and keeps every assertion"
  - "The policy test's header names the form it could not see, or the scanner catches it with a test"
  - "The EVALS_EXCLUDE comment no longer says the evals make real LLM calls"
priority: "medium"
source: "ndx-capture"
---
