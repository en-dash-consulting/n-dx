---
id: "7435978f-9dd4-40dd-aa8f-4e8681b4cab7"
type: "task"
title: "Clear the two CodeQL alerts the unit-tier and network guard fixes added"
slug: "clear-the-two-codeql-alerts-the-unit"
shortTitle: "Clear CodeQL alerts from unit and network guard fixes"
summary: "The security scanner flagged two lines in our own test code after the last round of fixes. Neither is a real risk, but clearing them keeps the scanner's report clean so a real problem stands out."
description: "CodeQL reports two new high alerts on #1207, both in test code, plus one formatting slip to tidy:\n\n1. js/reflected-xss, tests/e2e/hermetic-harness.test.js:315, test \"still follows a loopback fetch's redirect that stays on loopback\": the loopback server echoes req.url in its body. Answer /start with the redirect, /final with a fixed body, and anything else with a 404, so the test still proves the redirect was followed. Check the other loopback servers in that file for the same pattern of a request value written to a response: the { network: true } test echoes req.headers.host, which CodeQL does not flag today; leave its assertion as strong as it is.\n2. js/incomplete-sanitization, tests/unit-tier-wait-scan.mjs:248, isCleared: it escapes only `.` and `$` when building a RegExp from a handle name. Escape every RegExp metacharacter, backslash included. Importing the helper from a *.test.js file is not an option; a local one is fine.\n3. tests/e2e/extension-fixture.test.js, hub suite afterAll: `const pids = [...sidecarPids, ...projectPids];` and the following `if (existsSync(...))` share one line. Put the line break back.\n\nChange only these three files."
acceptanceCriteria:
  - "No loopback server in tests/e2e/hermetic-harness.test.js writes req.url into a response, and the redirect test still fails if the redirect to /final is not followed."
  - "isCleared in tests/unit-tier-wait-scan.mjs escapes every RegExp metacharacter, including the backslash, and the existing wait-scan tests pass unchanged."
  - "The two statements in the extension-fixture hub suite's afterAll are on separate lines, with no other change to that file."
  - "No test is skipped, no assertion is weakened and no timeout is raised."
  - "node scripts/unit-tier-register.mjs record reports 0 unregistered, 0 stale and 0 missing, with no register row added."
priority: "medium"
tags:
  - "tests"
  - "test-health"
  - "security"
---
