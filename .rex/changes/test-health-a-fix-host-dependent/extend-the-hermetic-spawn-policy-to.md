---
id: "b42eae3e-4ab7-4dae-a401-32aabe9094f5"
type: "task"
title: "Extend the hermetic spawn policy to package e2e tests, force the missing-pnpm case in cli-ci, and escape scanner regexes fully"
slug: "extend-the-hermetic-spawn-policy-to"
shortTitle: "Hermetic spawn policy for package e2e tests"
summary: "Tests that start n-dx's own commands should run them in a sealed test environment. This extends the check that enforces that to each package's end-to-end tests, fixes two of them now and lists the rest for a follow-up, and makes one test independent of the machine it runs on."
description: "Codex review of #1207: (a) should-fix tests/e2e/hermetic-spawn-policy.test.js:35. SCAN_DIRS covers only root tests/e2e and tests/integration; the same scan over packages/*/tests/e2e flags 21 of 50 files (graview 1, hench 1, rex 7, sourcevision 12), including packages/rex/tests/e2e/cli-blocked-by.test.ts:19 and packages/sourcevision/tests/e2e/cli-workspace.test.ts:35, which spawn the CLI with no env. The user chose: extend the scan to packages/*/tests/e2e now; convert the two cited helpers to `withHarnessEnv`; hold the other 19 in an explicit baseline list that the test enforces can only shrink (a listed file that no longer offends, or no longer exists, fails the test until removed); no other file is converted here. The other 19 are converted in a follow-up delivered as its own PR stacked on #1207. (b) should-fix tests/e2e/cli-ci.test.js:130: the missing-pnpm case relies on pnpm being absent from the hermetic PATH, which keeps /usr/bin (POSIX) and node's directory (Windows, where a Corepack pnpm.cmd shim can sit), and matches English cmd.exe text. Force the condition (a controlled PATH known to hold no pnpm, or an injected spawn failure) and assert on the structured failure, not localized text. (c) Four CodeQL alerts (js/incomplete-sanitization) at hermetic-spawn-policy.test.js:107, 159, 160, 170: building a RegExp from identifiers escapes only `$`. Use one helper that escapes every RegExp metacharacter."
acceptanceCriteria:
  - "The spawn-policy scan covers packages/*/tests/e2e; rex cli-blocked-by and sourcevision cli-workspace spawn through withHarnessEnv and pass"
  - "The other 19 flagged files are named in a baseline list the test enforces only shrinks; adding a new offending package e2e file fails the test"
  - "cli-ci's missing-pnpm case fails to find pnpm whatever pnpm exists on the host, and asserts no English-only text"
  - "The four CodeQL sites use a full RegExp escape; no existing test skipped, weakened or deleted, no timeout raised"
priority: "medium"
tags:
  - "test-health"
  - "review-followup"
  - "hermetic-harness"
---
