---
id: "110a103d-72c4-46bd-bf3f-1917b81cd125"
type: "task"
title: "List describeIncompleteTreeKill in the hench llm-gateway contract test"
slug: "list-describeincompletetreekill-in-the"
shortTitle: "Gateway contract list: describeIncompleteTreeKill"
summary: "Brings the cross-package contract test up to date with the warning helper hench now imports, so the repository's own checks pass again."
description: "cc6f63f42 (task 4cb3647c) re-exported `describeIncompleteTreeKill` from `packages/hench/src/prd/llm-gateway.ts` but did not add it to the contract test, so the root suite fails outside the sandbox:\n\n`tests/integration/cross-package-contracts.test.js > gateway export auto-detection > hench llm-gateway source exports match contract test list` — \"New exports not in contract test: + describeIncompleteTreeKill. Update GATEWAY_FUNCTIONS/GATEWAY_CLASSES/GATEWAY_CONSTANTS in cross-package-contracts.test.js\".\n\nHench's gate cannot run the root suite in the sandbox (loopback unavailable), so the gate never saw this.\n\nDo: add `describeIncompleteTreeKill` to the hench llm-gateway tested symbols in `tests/integration/cross-package-contracts.test.js`, in whichever list the file uses for runtime functions, with a one-line comment beside it like its neighbours (the test gate and run interrupt warn when a tree kill could not read the process table). If the file also checks that each listed function is callable at runtime, make sure that check covers it. Change nothing else; weaken no check.\n\nRun `npx vitest run tests/integration/cross-package-contracts.test.js` from the repository root and make sure it passes."
acceptanceCriteria:
  - "tests/integration/cross-package-contracts.test.js lists describeIncompleteTreeKill among the hench llm-gateway exports and passes"
  - "No other check in that file is changed or weakened"
priority: "medium"
tags:
  - "hench"
  - "llm-client"
  - "process-lifecycle"
---
