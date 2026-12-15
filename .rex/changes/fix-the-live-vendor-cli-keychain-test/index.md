---
id: "9132e223-17d7-4e79-9fae-47fc3c242e82"
type: "change"
title: "Fix the live vendor-cli keychain test: run security without the Claude-only arguments"
slug: "fix-the-live-vendor-cli-keychain-test"
summary: "A macOS test this change added fails after the rebase because the sandbox now adds Claude-only flags to every command it wraps. Run the test's keychain lookup without those flags."
intent: "The live test 'live vendor-cli keychain lookup > answers without a Module Directory Service error' in packages/hench/tests/unit/guard/sandbox.test.ts calls sandbox.wrap('/usr/bin/security', ['find-generic-password', '-s', ...]) on the claude vendor-cli sandbox. Since main a3849dffa, createVendorCliSandbox's wrap appends CLAUDE_INNER_SANDBOX_OFF_ARGS ('--settings {...}') to every command it wraps, so security exits 'find-generic-password: illegal option -- -' and the test fails on macOS. Change only the test so security runs inside the same vendor-cli profile without those arguments (sandbox.wrapShell uses the same policy and appends nothing), keeping both assertions: no Module Directory Service error, and an ordinary 'could not be found'. Do not change sandbox behaviour in packages/hench/src or packages/llm-client/src."
acceptanceCriteria:
  - "On macOS with a usable Seatbelt, 'live vendor-cli keychain lookup' passes and still asserts no Module Directory Service error and a 'could not be found' answer"
  - "Only packages/hench/tests/unit/guard/sandbox.test.ts changes; no source file under packages/hench/src or packages/llm-client/src changes"
  - "Every other test in packages/hench/tests/unit/guard/sandbox.test.ts still passes"
touches:
  - "1bb0333a-d834-4e68-81d6-d728c2f8fcef"
priority: "high"
source: "ndx-adversarial-review"
---
