---
id: "9984de26-14c9-4039-a5cf-01eb07a700a3"
type: "task"
title: "Keep credentials and leftover temp folders out of the test harness, and run every suite when the fetch recorder changes"
slug: "keep-credentials-and-leftover-temp"
shortTitle: "Harness: credentials, temp folders, recorder"
summary: "Commands started by tests can still see a developer's API keys, and every test run leaves folders behind; one machine had about 445,000. This closes both, and makes a change to the shared network recorder run every suite that uses it."
description: "Hal's stack review of #1207, three harness threads. (1) hermeticEnv in tests/hermetic-harness.mjs copies the worker env, so ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL, CLAUDE_CODE_OAUTH_TOKEN, OPENAI_API_KEY, CODEX_API_KEY, GEMINI_API_KEY, GOOGLE_API_KEY, GH_TOKEN, GITHUB_TOKEN, NPM_TOKEN, CLAUDE_CLI_PATH, NDX_CLI_PATH, N_DX_CLI_PATH, NDX_HUB_URL, NDX_TOKEN_FILE and similar vendor credentials and CLI-path overrides reach the CLI under test. Drop a named set unless the test set the variable, using the rule HOME already uses (a value that differs from the worker's own is the test's choice). An allow-list env is out of scope. (2) Cleanup of ndx-h-*, ndx-test-codex-* and ndx-test-home-* is on process 'exit', which never fires because vitest stops a fork worker with SIGTERM; one test file run leaves three directories. Remove them from a globalSetup teardown keyed by a run id passed in the env, so concurrent runs never delete each other's directories. Package suites load the same setup file, so the teardown must cover them too. (3) selectAffected(['tests/fixtures/no-network/fetch-recorder.mjs']) returns only root, because the tooling scan cannot see a path built with join, though the recorder is preloaded into every harnessed CLI."
acceptanceCriteria:
  - "With each named credential and CLI-path variable set in the worker env, hermeticEnv() returns none of them, and a value the test itself sets still reaches the child; a unit test covers both"
  - "Hand-written scrubs of those variables in tests that go through the harness are removed where the harness now does the job"
  - "After a real vitest run of one root test file and of one package test file, no ndx-h-*, ndx-test-codex-* or ndx-test-home-* directory from that run remains; tests/integration/hermetic-worker-dirs.test.js starts a real vitest worker to show it"
  - "Cleanup removes only directories created by its own run, so two runs at once do not affect each other"
  - "A change to any file in tests/fixtures/no-network/ selects every suite, with a case in tests/unit/select-suites.test.js"
  - "TESTING.md describes the credential rule and the cleanup as they now work"
  - "No assertion is dropped, no test is skipped, no timeout is raised, and no row is added to tests/unit-tier-register.md"
priority: "high"
---
