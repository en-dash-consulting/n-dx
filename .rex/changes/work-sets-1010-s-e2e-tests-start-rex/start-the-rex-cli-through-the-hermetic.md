---
id: "4827f62c-2546-48bd-b9cf-546784d925b5"
type: "task"
title: "Start the rex CLI through the hermetic harness in #1010's three work-set e2e tests"
slug: "start-the-rex-cli-through-the-hermetic"
shortTitle: "Hermetic env for work-set e2e CLI spawns"
summary: "Three work-set tests launch rex with the developer's own environment. They should use the shared clean one, as the other rex tests do."
description: "tests/e2e/hermetic-spawn-policy.test.js fails \"no file starts a CLI with the worker's own env\" on packages/rex/tests/e2e/cli-branch-earlier-use.test.ts:29,304,343, cli-branch.test.ts:21 and cli-next-work-set.test.ts:22. Each calls spawnSync(\"node\", [cliPath, ...], { encoding: \"utf-8\", timeout: 20000 }). Build those options with withHarnessEnv(...) from tests/hermetic-harness.mjs (as tests/e2e/cli-blocked-by.test.ts does), keeping every other option, the 20000 ms timeout included. Policy is TESTING.md#hermetic-harness. Do not add an EXCEPTIONS entry, do not widen the allow-list, and opt in to { tools }, { network } or { ambientPath } only if a test truly needs it (git is on the harness PATH, and the fixture GIT_CONFIG_GLOBAL is added). Do not skip, weaken or delete a test, and do not raise a timeout. Verify: tests/e2e/hermetic-spawn-policy.test.js passes, and the three rex e2e files pass."
acceptanceCriteria:
  - "tests/e2e/hermetic-spawn-policy.test.js passes with no EXCEPTIONS entry added"
  - "cli-branch-earlier-use, cli-branch and cli-next-work-set pass with their CLI spawns built through withHarnessEnv or hermeticEnv"
  - "Nothing skipped, weakened or deleted; no timeout raised; no product code changes"
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"}}
tags:
  - "rex"
  - "tests"
---
