---
id: "24f554cf-1838-4746-afb7-21ff9a01208d"
type: "task"
title: "Let the orphan-tree preload exit on a stop signal and assert the tool process dies"
slug: "let-the-orphan-tree-preload-exit-on-a"
summary: "Fix the test fixture so the stand-in analysis process stops when it is told to, and make the test check that it really stopped."
description: "Test-side change only; do not change product code (sourcevision analyze, llm-client parent-watch/process-tree, web server).\n\n1. `packages/web/tests/fixtures/orphan-tree/preload.mjs`: keep `process.exit` a no-op only for the CLI's own natural finish. Once SIGTERM or SIGINT arrives, let exit through: install a listener that marks \"stopping\" so analyze's own stop handler's `process.exit(128+n)` really exits, plus a backstop that exits with 128+signal number (setImmediate) when no other handler does (for example once analyze's handlers are removed). Keep the leaf spawn and the hench stand-in behaviour as they are.\n2. In the same preload, write `<tool>.pid` (its own process.pid) into NDX_TEST_ORPHAN_DIR next to `<tool>.leaf.pid`.\n3. `packages/web/tests/integration/server-teardown-children.test.ts`: read the tool pid the same way as the leaf pid (waitFor, record, rm the file), and after killing the server assert within GONE_WITHIN_MS that both the leaf and the tool process (hench stand-in or sv analyze) are gone. afterEach also kills any recorded tool pid still alive, so a failing case leaves nothing behind. Update the file's header comment to say the tree includes the tool process itself.\n4. Do not skip, weaken or delete any case, and do not raise timeouts."
acceptanceCriteria:
  - "Running `npx vitest run tests/integration/server-teardown-children.test.ts` in packages/web passes, and afterwards no `sourcevision/dist/cli/index.js analyze` process from this worktree is left with ppid 1 (checked 10 s after the run)"
  - "With the old preload.mjs (exit swallowed after a stop signal) and the new test file, the SIGKILL sv-analyze case fails on the tool-pid assertion, proving the check catches the leak"
  - "Only test files under packages/web/tests change; no product source changes"
  - "The web package suite and the required tests in TESTING.md (tests/e2e/cli-dev.test.js, tests/integration/scheduler-startup.test.js) pass"
priority: "high"
tags:
  - "test-hygiene"
  - "web"
---
