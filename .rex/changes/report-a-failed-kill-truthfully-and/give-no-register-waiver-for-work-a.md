---
id: "a1db4511-f8da-4412-9bfb-6a0bf77490d8"
type: "task"
title: "Give no register waiver for work a test file leaves running"
slug: "give-no-register-waiver-for-work-a"
shortTitle: "No register waiver for work a test leaves running"
summary: "When a test leaves work running after it ends, our update tool would add that test to the approved exceptions list, hiding the fault. It will report the fault instead and approve nothing."
description: "Review of PR 1268, scripts/unit-tier-register.mjs. summarise() charges an attempt to `rec.owner ?? rec.file`. When the owner is another file than the one running, the work was LEFT RUNNING after its suite ended. That is a fault to fix, never something the register may allow; the guard (tests/unit-tier-guard.mjs attempt()) refuses it whatever the rows say. Yet compare() lists the owner as unregistered and `report --write` then writes it a waiver, even for an integration file, which has no place in the register.\n\nFIX.\n- summarise(): an attempt with `owner` set and different from `file` adds nothing to either file's `reasons` or `programs`, nor to `delays`. It goes into a new `leaks` list: { owner, file, reason, detail }, repeats of the same four collapsed with a count. An attempt with no owner, or whose owner is the running file, is charged as today.\n- compare() and rewriteRows() read only `files`, so neither can add or widen a row for a leak. A row the owner already has is judged only by the owner's own calls, as the guard does.\n- report(): print one line per leak, `LEAK  <reason>  <owner> left it running; it ran during <file>: <detail>`, add the number to the closing count, and exit 1 when there is any leak, ALSO with --write, since a rewrite cannot fix one. Put the exit decision where a test can reach it without running a recording.\n- Update the header comment, the comment in summarise, and the TESTING.md sentence near line 56 (\"stores the owner, and scripts/unit-tier-register.mjs charges it\").\n\nTESTS. In tests/unit/unit-tier-register-script.test.js change the \"charges an attempt to the file that started it\" test to the new rule and carry it through compare() and rewriteRows() with \"linux\": no unregistered entry and no added or widened row for the leaker or the running file, with and without an existing row of the leaker for another system; the leaks list names both; the no-owner attempt still makes a row. In tests/e2e/unit-tier-guard.test.js change \"records a leaked call with its owner, and the recorder charges the owner\" the same way, using the real recording: no row for any of the four fixture files, three leaks. Do not change the guard or its diagnostics, and keep every other assertion.\n\nThe register file itself must not change: check `git diff tests/unit-tier-register.md` is empty. No changeset (root scripts and tests only)."
acceptanceCriteria:
  - "A recording with a leaked call produces no new or widened row for either file through compare and rewriteRows"
  - "The report names the file that left the work running and exits 1, also with --write"
  - "An attempt with no known owner is still charged to the running file"
  - "The real leak fixture's recording gives three leaks and no rows"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
