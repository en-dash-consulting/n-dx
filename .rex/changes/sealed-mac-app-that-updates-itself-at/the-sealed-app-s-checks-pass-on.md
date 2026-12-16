---
id: "47f29e61-10d3-47d0-bbbd-ce5353324b73"
type: "task"
title: "The sealed app's checks pass on Windows and in code scanning"
slug: "the-sealed-app-s-checks-pass-on"
description: "Three checks failed on the pull request. None is a fault in how the app behaves.\n\n1. tests/unit/build-exe.test.js, \"is used only for an executable in <name>.app/Contents/MacOS\": on Windows sealedRuntimeRoot in scripts/exe/launcher.cjs joins a macOS path with the host's separator. That function only ever handles macOS paths, so use path.posix in it. Make the sibling tests of the sealed runtime host-independent too.\n\n2. packages/web/tests/integration/hub-session-handover.test.ts line 171 asserts owner-only POSIX mode bits, which Windows does not have. Skip only that assertion on win32, as the file's other tests do, and keep the rest of the test running there.\n\n3. CodeQL js/resource-exhaustion at packages/web/src/hub/admission.ts takeHold: the timer's length comes from the request. boundHoldTtl already clamps it to 1 s to 5 min, but the scanner cannot see that. Do not suppress the alert. Use a timer of fixed length instead: a repeating, unref'd check every second that calls currentHold() and stops when the hold is gone, so no timer length depends on the request. The hold must still end within a second of its expiry, and release must still stop the timer. Update the unit tests."
acceptanceCriteria:
  - "build-exe.test.js and hub-session-handover.test.ts hold on Windows as well as macOS and Linux"
  - "No timer in the hold code takes its length from the request, and a hold still ends on its own within a second of its expiry"
  - "No scanner alert is suppressed"
priority: "high"
run: {"tier":"standard","models":{"claude":"claude-sonnet-5-5"},"permissionMode":"acceptEdits","skipTestGate":true,"contextNotes":"Read packages/web/src/hub/AGENTS.md first. Do not run ndx trust, ndx-use or ndx-update, and never touch the hub on 3117. Run only the tests you touch plus packages/web/tests/unit/hub. No new changeset: this branch's changesets already cover the hold."}
---
