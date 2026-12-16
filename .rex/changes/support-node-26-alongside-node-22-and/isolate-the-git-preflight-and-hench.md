---
id: "da21c645-9f65-4347-8c00-408d9979d99c"
type: "task"
title: "Isolate the git-preflight and hench rollback tests from the developer's global Git config"
slug: "isolate-the-git-preflight-and-hench"
summary: "Two tests fail on any machine whose personal Git settings ignore .env files. Making them ignore personal settings keeps local test runs trustworthy."
description: "tests/unit/git-preflight.test.js and packages/hench/tests/integration/rollback.test.ts create a .env file and expect git status to list it. A developer's global excludes file (core.excludesFile, e.g. ~/.config/git/ignore) that lists .env hides it, so both fail locally on Node 22 and 26 alike while passing in CI. The rollback code itself is correct: it only cleans files the agent created."
acceptanceCriteria:
  - "Both tests pass when the developer's global Git ignore file lists .env"
  - "The tests' Git commands do not read the developer's global or system Git config (for example GIT_CONFIG_GLOBAL and GIT_CONFIG_NOSYSTEM pointed at an empty config)"
  - "No production code changes"
priority: "medium"
source: "ndx-capture"
---
