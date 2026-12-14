---
id: "069a8b4f-6f5b-4ac5-baaa-5963d1ed0e0b"
type: "task"
title: "Fix the five host-dependent tests: git ignore file, hub memory total, missing GOPATH, PHP grammar skip guard"
slug: "fix-the-five-host-dependent-tests-git"
shortTitle: "Fix five host-dependent tests (gitignore, memory, GOPATH, PHP)"
summary: "Makes five tests that fail on a developer's machine but pass in CI give the same result everywhere."
description: "Causes found in the December 2026 review:\n- hench `tests/integration/rollback.test.ts` and root `tests/unit/git-preflight.test.js` expect `.env` to be untracked; the XDG default ignore file (`~/.config/git/ignore`) hides it. `tests/setup-session-env.js` sets GIT_CONFIG_GLOBAL but the fixture config sets no `core.excludesFile`.\n- web `tests/integration/hub-admission.test.ts` injects 8 GB free memory, but `hub/admission.ts` derives pressure with the real `totalmem()`; on a 32 GB machine the result is \"warn\". Inject the total as well.\n- llm-client `tests/unit/sandbox.test.ts` calls `realpathSync` on every `nodeToolchainRoots()` entry; a GOPATH that does not exist throws. Decide and test what the sandbox itself does with a missing root.\n- sourcevision `tests/e2e/cli-analyze-credentials.test.ts` skips the PHP case when the pack fails to load, not when its grammar is unbuilt.\nAlso state in TESTING.md that `pnpm build` does not build grammars and most lang-* tests skip without them."
acceptanceCriteria:
  - "rollback.test.ts and git-preflight.test.js pass with a global ignore file that lists `.env`"
  - "hub-admission.test.ts passes regardless of the machine's total memory, with the total injected alongside free memory"
  - "sandbox.test.ts passes with GOPATH set to a directory that does not exist, and a test states what the sandbox policy does with a missing toolchain root"
  - "The PHP case in cli-analyze-credentials.test.ts skips when the PHP grammar is not built and runs when it is"
  - "TESTING.md says which tests skip without built grammars and how to build them"
priority: "high"
source: "ndx-capture"
---
