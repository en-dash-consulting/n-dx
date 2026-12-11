---
id: "e3dadaec-7697-4a7e-ade6-ffb75b2b9b33"
type: "task"
title: "Restore the HOME_SECRET_DIRS gateway export and raise the llm-gateway export cap to 262 after the rebase onto main"
slug: "restore-the-home-secret-dirs-gateway"
shortTitle: "Restore HOME_SECRET_DIRS gateway export after rebase"
summary: "Bringing this work up to date with the main line dropped one shared value the sandbox fix needs; this puts it back alongside the new ones the main line added."
description: "The branch was rebased onto main (cc325eefc). Main added three hench llm-gateway exports (`locateSandboxSwitch`, `sandboxGateWaysForward`, `writeSandboxMode`) and raised the cap in `tests/e2e/architecture-policy.test.js` from 258 to 261. This branch had added `HOME_SECRET_DIRS` with a cap of 259. The two conflicted hunks were resolved by keeping main's lines exactly, so right now `packages/hench/src/guard/git-config-roots.ts` imports `HOME_SECRET_DIRS` from `../prd/llm-gateway.js` but the gateway no longer exports it, and the build is broken.\n\nDo exactly this:\n1. In `packages/hench/src/prd/llm-gateway.ts`, add `HOME_SECRET_DIRS,` to the `export { ... } from \"@n-dx/llm-client\"` block that holds the sandbox exports (`wrapInSandbox`, `wrapShellInSandbox`, `nodeToolchainRoots`, `locateSandboxSwitch`, ...), keeping main's three new exports and their comment.\n2. In `tests/e2e/architecture-policy.test.js`, raise the hench llm-gateway entry's `maxExports` from 261 to 262 and rewrite its `description` to read \"Raised from 261 to 262 for HOME_SECRET_DIRS: ...\" followed by a one-clause reason (the sandbox grants the file a symlinked git config entry resolves to and must refuse one that is or resolves to a credential path; the home credential list is the one the sandbox policy denies), keeping the existing sentence about main's three exports if the description carries history.\n3. Check `docs/architecture/gateways.md`: its hench llm-gateway row merged without a conflict; make sure it names both `HOME_SECRET_DIRS` and main's sandbox-switch exports exactly once each, and fix only that row if not.\nChange no other file. Verify with `node_modules/.bin/vitest run tests/e2e/architecture-policy.test.js tests/e2e/domain-isolation.test.js` from the repository root and `node_modules/.bin/tsc --noEmit -p packages/hench` (call binaries directly; pnpm is a corepack shim the sandbox blocks). Commit with the task's N-DX-Item trailer."
acceptanceCriteria:
  - "packages/hench/src/prd/llm-gateway.ts exports HOME_SECRET_DIRS alongside main's locateSandboxSwitch, sandboxGateWaysForward and writeSandboxMode"
  - "The hench llm-gateway maxExports in tests/e2e/architecture-policy.test.js is 262 with a description naming HOME_SECRET_DIRS"
  - "docs/architecture/gateways.md names HOME_SECRET_DIRS and main's sandbox-switch exports once each"
  - "hench typechecks and architecture-policy and domain-isolation tests pass"
  - "No other file changes"
priority: "high"
run: {"tier":"light"}
tags:
  - "hench"
  - "gateway"
  - "rebase"
---
