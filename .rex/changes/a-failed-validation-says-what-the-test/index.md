---
id: "009994fe-6a74-4e79-8678-fa350ddca4dd"
type: "change"
title: "A failed validation says what the test command printed, and names a timeout"
slug: "a-failed-validation-says-what-the-test"
shortTitle: "Failed validation shows the real test output"
summary: "When a task's own tests fail, n-dx now shows the part of the test output that says what went wrong, and says so plainly when the tests ran out of time. Today people and repair runs often see only \"Command failed\", which gives them nothing to fix."
intent: "hench validates a task by running the project's test command (`rex.test`) in `validateCompletion`, `packages/hench/src/validation/completion.ts`. When the command fails, the reason is `Tests failed: ${testStderr.trim() || testError.message}`.\n\nWhat that does today:\n- Many tools (tsc, vitest, jest) print failures on stdout. With nothing on stderr the reason falls back to the exec error message, which embeds the whole argv. With the OS sandbox on that is about 8,000 characters of sandbox profile and no failure text.\n- With any text on stderr, only stderr is reported, so one Node warning hides the real failure on stdout.\n- A timeout is named only when stderr is empty. Otherwise it reads as an ordinary failure.\n- The run verdict classifies the first line of the run error (`src/agent/analysis/run-verdict.ts`, `classifyVendorError`), so a first line of test output mentioning 401 or a rate limit is read as a vendor failure.\n\nBuild the reason from a fixed first line plus both streams. The exec result's error tells the endings apart: `code: \"ETIMEDOUT\"` is the time limit, `code: \"ERR_CHILD_PROCESS_STDIO_MAXBUFFER\"` is the output limit, `signal` is an outside signal, and a numeric `code` is the exit code (see `packages/llm-client/src/exec.ts`).\n\nOut of scope: the 30-second default, making either limit configurable, the callers that print the reason twice, and `cli-loop.ts` (another open change edits it heavily). Expected files: `packages/hench/src/validation/completion.ts`, its unit tests and one changeset."
acceptanceCriteria:
  - "A test command that fails and writes only to stdout gives a reason containing its failure text. The test for this fails before the fix."
  - "When both streams have text, the reason holds both, each labelled, and neither can push the other out."
  - "Each stream is cut to at most 4,000 characters. The end is kept, and the reason says it was cut."
  - "The first line is one fixed sentence that starts \"Tests failed:\", names the configured command and says how it ended (exit code, time limit, signal or output limit). It never contains the sandbox wrapper or text the command printed."
  - "A timeout is named as a timeout, with the limit, whatever the command printed before it was stopped."
  - "A failure whose output mentions 401, a rate limit or similar is not classified as a vendor failure by the run verdict."
  - "Passing runs, commands that never launched and an interrupted slot wait report exactly as they do now."
  - "The 30-second default and the output ceiling are unchanged."
  - "There is a patch changeset for @n-dx/hench."
touches:
  - "6b0c3873-5607-4adc-9027-abd8d70ab0e3"
priority: "medium"
tags:
  - "hench"
  - "validation"
---
