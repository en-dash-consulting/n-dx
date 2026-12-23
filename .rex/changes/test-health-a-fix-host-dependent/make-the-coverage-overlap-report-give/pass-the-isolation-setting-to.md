---
id: "b6788f4d-d486-402e-b525-603fd737d25f"
type: "subtask"
title: "Pass the isolation setting to isolationProjects instead of stubbing NDX_TEST_ISOLATE_ALL in the recordEnv test"
slug: "pass-the-isolation-setting-to"
shortTitle: "recordEnv test without an NDX env stub"
summary: "The new recordEnv test sets an NDX_ variable on the shared test worker, which a root policy test forbids because it can change how other tests in that worker behave. Passing the setting in as an argument keeps the check without touching the worker."
description: "tests/unit/coverage-overlap.test.js (added by c7f7c9b0, commit c80311449) calls vi.stubEnv(\"NDX_TEST_ISOLATE_ALL\", ...) to check that isolationProjects isolates every file when recording. tests/unit/color-env-neutralized.test.js fails any root test file that stubs an NDX_* variable onto the worker env, and fails on this one (root suite: 1 failed, 5925 passed, macOS, outside the sandbox). Give isolationProjects in tests/vitest-isolation.mjs an env argument that defaults to process.env and read NDX_TEST_ISOLATE_ALL and NDX_TEST_EXTRA_EXCLUDE from it; the test passes recordEnv(...)'s result instead of stubbing."
acceptanceCriteria:
  - "tests/unit/color-env-neutralized.test.js passes with tests/unit/coverage-overlap.test.js present"
  - "isolationProjects takes an env argument that defaults to process.env, so every existing caller behaves as before"
  - "The recordEnv test still checks that a recording env puts every lang-kit test file in the isolated project, without vi.stubEnv"
  - "No assertion is dropped, no test is skipped, and no timeout is changed"
---
