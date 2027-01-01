---
id: "10f6322f-0d3f-44af-bb5b-7169ca829086"
type: "change"
title: "A failed validation's reason keeps credentials out and cannot be mistaken for another failure"
slug: "a-failed-validation-s-reason-keeps"
shortTitle: "Failed validation reason leaks no credentials"
summary: "When a task's tests fail, n-dx saves the command and its output so people can see what went wrong. This makes sure passwords and tokens in either one are not saved with it, and that words in the test output cannot make n-dx give the wrong advice."
intent: "Review findings on PR #1298, each reproduced on a1b286537 with dummy values. All concern the reason `validateCompletion` builds (`describeTestFailure`, `streamSection` in `packages/hench/src/validation/completion.ts`), which is saved as `run.error` by `saveRun`.\n\n1. **The command leaks credentials.** The first line names the whole configured command. `redactSecrets` misses `--auth-token dummy_token_1234`, all but the first word of `--password \"test only phrase\"`, `-k value`, and anything inside `sh -c '…'`. The second pass in `saveRun` misses them too. Naming more flags cannot close this, so build the name from an allowlist: the plain words that open the command, stopping for good at the first word that is a flag, is quoted, or holds any other shell syntax, and marking that the rest was left out. `&&`, `||`, `;` and `|` between plain commands may be kept, so `npm run lint && npm test` still reads in full. Keep the `redactSecrets` call on the result, for a token with a known shape in a plain word. When no plain word opens the command, say \"the configured test command\".\n2. **Terminal codes split a secret.** With a colour reset between `\"password\"` and its colon, or inside a token, no redaction rule matches. Strip terminal control sequences (colours, cursor moves, OSC hyperlinks) and leftover control characters other than newline and tab from each stream before `redactSecrets` and the cut. `stripVTControlCharacters` from `node:util` does the sequences.\n3. **Test output steers the verdict.** In `packages/hench/src/agent/analysis/run-verdict.ts`, `uncommittedRefusal` and `budgetTimeout` search all of `run.error`, so a test that prints `Expected: Brief too large for configured context window` is diagnosed as `budget-timeout`, and the \"Refusing to mark this task completed\" text as `completion-held`. hench writes both messages at the start of `run.error` (the refusals start with `⚠ `), so anchor both patterns to the start. Keep this edit small: PR #1282 also edits this file.\n4. **A leading assignment hides the command.** `API_TOKEN=$CI_TOKEN sh fixture.sh` is named only as `API_TOKEN=[redacted:value]`. Leave leading `NAME=value` assignments out of the name, including quoted values with spaces.\n\nOut of scope: `packages/llm-client/src/redact.ts`, the full test gate's own output, and both limits. Expected files: the two source files above, `packages/hench/tests/unit/validation/completion-test-failure.test.ts`, `packages/hench/tests/unit/agent/run-verdict.test.ts`, and the existing changeset `.changeset/failed-validation-shows-output.md`, which is not on `main` yet, so edit it rather than adding a second one."
acceptanceCriteria:
  - "For `sh fixture.sh --auth-token dummy_token_1234`, `sh fixture.sh --password \"test only phrase\"`, `sh fixture.sh -k dummy_token_1234` and `sh -c 'sh fixture.sh --auth-token dummy_token_1234'`, with text on stderr, no part of the value appears in the reason or in the error of the run file `saveRun` writes. The tests for this fail before the fix."
  - "The name in the first line is made only of the plain words that open the command. It stops at the first flag, quote or other shell syntax and shows that the rest was left out. When nothing plain opens the command, it says the configured test command."
  - "`npm test` and `npm run lint && npm test` are still named in full."
  - "`API_TOKEN=$CI_TOKEN npm test` and `API_TOKEN=\"two words\" npm test` are named as `npm test`, with no assignment and no value."
  - "Terminal control sequences are stripped from each stream before redaction and before the cut. Output with a colour code between a password key and its colon, and output with a colour code inside a token, leave no part of the value in the reason or in the saved run file, and the surrounding failure text remains. The tests for this fail before the fix."
  - "A failed validation whose stdout holds `Expected: Brief too large for configured context window` is not classified as `budget-timeout`, and one whose stdout holds `Expected: Refusing to mark this task completed: work is uncommitted` is not classified as `completion-held`. The tests for this fail before the fix."
  - "The real brief-too-large error, both real uncommitted-work refusals, and the explicit status and hold signals classify exactly as they do now."
  - "The existing changeset for @n-dx/hench still describes what the user sees, including that the command is shortened."
touches:
  - "6b0c3873-5607-4adc-9027-abd8d70ab0e3"
priority: "high"
discoveredFrom: {"item":"009994fe-6a74-4e79-8678-fa350ddca4dd"}
tags:
  - "hench"
  - "validation"
  - "security"
---
