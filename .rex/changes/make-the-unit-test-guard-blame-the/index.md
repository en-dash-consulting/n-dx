---
id: "fe478f68-aa48-40d2-9b20-ace716b8563c"
type: "change"
title: "Make the unit-test guard blame the right file"
slug: "make-the-unit-test-guard-blame-the"
summary: "When a test breaks the rule against starting programs, the failure can name an innocent test file. This makes the message point at the file that did it, so people fix the right thing."
intent: "Trust in CI, PR 4 of 5 (audit of #1258, 2026-12-28).\n\nattempt() in tests/unit-tier-guard.mjs charges a spawn to s.file, the file active in the worker when the spawn happens. In CI run 52400629757 (PR #1108, Linux, root+llm-client) it blamed packages/llm-client/tests/unit/provider-session.test.ts for `ps -A -o pid=,ppid=,state=`, during a first test that only builds an object. The stack ends in readProcessTable in packages/llm-client/src/process-tree.ts.\n\nA leak from an earlier file in the same shared worker is the leading explanation, but it is unproven: two full llm-client runs on macOS logged 121 process-tree kills each and none outlived its file. The cause has to be found on Linux first."
acceptanceCriteria:
  - "A spawn started by one test file and performed while another is active fails with a message naming the file that started it"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
