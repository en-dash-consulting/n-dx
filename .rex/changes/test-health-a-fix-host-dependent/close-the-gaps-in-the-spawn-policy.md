---
id: "2eb9cd8c-7a92-452a-b9b7-024b87172bd7"
type: "task"
title: "Close the gaps in the spawn policy scan and the listen guard, and say why ndx ci's docs build failed"
slug: "close-the-gaps-in-the-spawn-policy"
shortTitle: "Spawn scan, listen guard, ci message"
summary: "A check meant to catch tests that skip the shared harness can be fooled by an ordinary word in a string, and a test guard can crash where it should do nothing. This fixes both, plus an unexplained failure message in ndx ci."
description: "Hal's stack review of #1207, smaller threads. (1) unharnessedCliSpawns in tests/e2e/hermetic-spawn-policy.test.js resolves words inside string literals, so a spawn with \"init\" is accepted in packages/hench/tests/e2e/cli-init.test.ts because that file has a function init that uses the harness; the same happens with \"analyze\" in sourcevision's cli-analyze-schema-version and cli-analyze-parse-issues. Strip string contents and comments before the word scan (keep code inside template ${...}), and treat default and namespace imports of child_process as spawn sources. If that flags a file that really starts a CLI with the worker env, convert the file; do not add an exception. packages/llm-client/tests/e2e/credential-store-writers.test.ts is handled in #1247's own task. (2) The net.Server.listen patch in tests/unit-tier-guard.mjs builds its message with JSON.stringify before checking that the guard is active, so listen() with a cyclic or BigInt option throws in an integration test. Return early when inactive and format with util.inspect. (3) ndx ci without pnpm prints only 'docs build failed': packages/core/ci.js keeps stderr lines containing 'dead link' or 'error', and 'spawn pnpm ENOENT' matches neither. (4) .changeset/desktop-test-coverage.md lacks its Test-only: marker. (5) TESTING.md and the register header say an unlisted file fails at the call; for sleeps, a wait in product code or a helper is not seen. State that limit. Better sleep detection is later work in the measured-evidence change."
acceptanceCriteria:
  - "The scanner flags an unharnessed CLI spawn whose arguments contain a word that names a harnessed same-file helper, and one made through a default or namespace import of child_process; scanner tests cover each"
  - "Every file the stricter scan flags is converted to the harness, and EXCEPTIONS stays empty"
  - "With the guard inactive, server.listen() given a cyclic or BigInt option behaves as Node does without the guard; a test covers it"
  - "In human mode, ndx ci on a machine without pnpm names pnpm as the reason the docs build failed; a test covers it"
  - ".changeset/desktop-test-coverage.md starts with Test-only:, and the ndx ci change has a changeset entry"
  - "TESTING.md and the tests/unit-tier-register.md header say that waits in product code and helpers are not detected"
  - "No assertion is dropped, no test is skipped, no timeout is raised, and no row is added to tests/unit-tier-register.md"
priority: "medium"
---
