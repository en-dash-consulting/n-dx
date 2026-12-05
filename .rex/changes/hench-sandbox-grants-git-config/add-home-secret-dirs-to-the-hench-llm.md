---
id: "960ca6a7-519a-4395-be6b-c33fbce3d568"
type: "task"
title: "Add HOME_SECRET_DIRS to the hench llm-gateway contract list in cross-package-contracts.test.js"
slug: "add-home-secret-dirs-to-the-hench-llm"
shortTitle: "Sync llm-gateway contract list with HOME_SECRET_DIRS"
summary: "The sandbox fix made one more shared value available to the agent package; a cross-package check that lists every such value needs to know about it."
description: "`packages/hench/src/prd/llm-gateway.ts` now re-exports `HOME_SECRET_DIRS` from `@n-dx/llm-client` (used by `src/guard/git-config-roots.ts`). The test `tests/integration/cross-package-contracts.test.js` > \"gateway export auto-detection\" > \"hench llm-gateway source exports match contract test list\" fails with: `New exports not in contract test: + HOME_SECRET_DIRS. Update GATEWAY_FUNCTIONS/GATEWAY_CLASSES/GATEWAY_CONSTANTS in cross-package-contracts.test.js`. Add `HOME_SECRET_DIRS` to the hench llm-gateway constants list in that file (it is a readonly string array, so the constants list), following the neighbouring entries' style, and add any matching value/shape assertion the file makes for other constants in that list. Change nothing else. Verify with `node_modules/.bin/vitest run tests/integration/cross-package-contracts.test.js` from the repository root (pnpm is a corepack shim the sandbox blocks, so call the vitest binary directly). Commit with the task's N-DX-Item trailer."
acceptanceCriteria:
  - "HOME_SECRET_DIRS is listed in the hench llm-gateway contract list in tests/integration/cross-package-contracts.test.js"
  - "tests/integration/cross-package-contracts.test.js passes"
  - "No other file changes"
priority: "high"
run: {"tier":"light","skipTestGate":true,"contextNotes":"pnpm is a corepack shim the sandbox blocks; run vitest via node_modules/.bin/vitest. The operator runs the full suites outside the sandbox afterwards."}
tags:
  - "hench"
  - "tests"
  - "gateway"
---
