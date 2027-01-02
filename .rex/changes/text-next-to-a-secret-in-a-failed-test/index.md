---
id: "80c093b0-9c2a-4fad-9a37-18d74f851bbc"
type: "change"
title: "Text next to a secret in a failed test's output no longer stops it being masked"
slug: "text-next-to-a-secret-in-a-failed-test"
shortTitle: "Mask secrets that terminal codes join to text"
summary: "When a task's tests fail, n-dx saves what they printed and hides passwords and tokens in it. Secrets printed right after a progress bar or a coloured word could slip through, and some output could lose real failure lines or take very long to process. This closes all three."
intent: "`stripTerminalCodes` in `packages/hench/src/validation/completion.ts` (added by item 10f6322f, PR #1298, commit f4bb7b4a8) has three defects. All were reproduced on f4bb7b4a8 with made-up secrets on Node 26.14.\n\n1. **It joins text to a secret, which then is not masked.** The strip deletes carriage returns, control characters and terminal codes, so `Uploading 100\\r--token VALUE` becomes `Uploading 100--token VALUE` and the redaction rule no longer sees where the secret starts. Affected after a letter or digit: `sk-…`, `Bearer …`, `Basic …`, `-u user:pass`, `Authorization: Token …`, `--token …`. The second redaction in `saveRun` misses them too. 60 of 233 cases leak.\n2. **It deletes ordinary lines.** `stripVTControlCharacters` treats an unfinished link code as running on to the next bell character, so the `FAIL` line and the assertion between them disappear.\n3. **It is quadratic on malformed codes.** 100 KB of repeated `\\x1b]` takes about 15 s, and a stream can be 1 MB.\n\n**The fix, already tried in a scratch script: 0 of 233 cases leak, 1 MB of malformed codes takes under 100 ms.**\n\n- Turn `\\r\\n` and a lone `\\r` into `\\n`.\n- Do not call `stripVTControlCharacters`. Match the existing `TERMINAL_SEQUENCES`, then other escapes with `/\\x1b[ -/]*[0-~]/g`, then leftover control characters except newline and tab.\n- Make two copies of the text: one with each of those removed, one with each replaced by a space. Redact both. For each line keep the copy with more `[redacted:` marks, and on a tie keep the one with them removed. Removing heals a secret that a code splits; the space keeps a secret apart from the text before it.\n- The two copies can end up with different line counts, because a private key block is masked as one mark. Handle that so a masked block never comes back and the other lines keep their protection as far as is simple.\n- Text with no control characters needs only one pass.\n\nOrders that were tried and must not be used: redact, strip, redact (leaves the tail of a token that changes colour partway); turning cursor moves into newlines (splits secrets: 84 of 233 leak); keeping `\\r` until after redaction (54 of 233 leak).\n\nKeep this in one small function that takes the printed text and returns it stripped and redacted. A later task moves it to `@n-dx/llm-client`, so it should not depend on anything else in `completion.ts`.\n\n**Known limit, to state in its comment and not to fix:** when one line holds both a secret joined to text and a secret split by a code, the end of the split one can still show.\n\nOut of scope: `packages/llm-client/src/redact.ts`, the full test gate, how the command is named, `run-verdict.ts`, and both limits. Expected files: `packages/hench/src/validation/completion.ts`, `packages/hench/tests/unit/validation/completion-test-failure.test.ts`, and the existing changeset `.changeset/failed-validation-shows-output.md` only if its wording is no longer true. It is not on `main` yet, so do not add a second one."
acceptanceCriteria:
  - "With `Uploading 100` directly before the secret and only a carriage return, a colour code, an erase code, a cursor move, the end of a link code, a bell or a NUL between them, no part of the value appears in the reason or in the error of the run file `saveRun` writes. Covered for an `sk-` key, `Bearer`, `Basic`, `-u user:password`, `Authorization: Token` and `--token`. The tests for this fail before the change."
  - "A secret split by any of those codes, early or near its end, is still masked whole, and so is a password whose key and colon are split."
  - "An unfinished link code removes no other line: a `FAIL` line and an assertion printed between it and a later bell character are still in the reason. The test for this fails before the change."
  - "1 MB of repeated unfinished codes is handled well within a second. The test for this uses a size that fails clearly before the change without making the suite slow, and a limit loose enough for a busy machine."
  - "A carriage return becomes a line break, `\\r\\n` stays one line break, and newlines and tabs are kept."
  - "Text with no control characters gives the same reason as before."
  - "A private key block in coloured output is still masked as a block."
  - "`completion.ts` no longer uses `stripVTControlCharacters`. Stripping and redacting live in one small function whose comment names the known limit."
  - "The existing tests in `completion-test-failure.test.ts` still pass."
touches:
  - "6b0c3873-5607-4adc-9027-abd8d70ab0e3"
priority: "high"
discoveredFrom: {"item":"10f6322f-0d3f-44af-bb5b-7169ca829086"}
tags:
  - "hench"
  - "validation"
  - "security"
---
