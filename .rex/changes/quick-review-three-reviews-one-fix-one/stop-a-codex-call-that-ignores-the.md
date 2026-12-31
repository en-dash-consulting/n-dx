---
id: "27960e29-e0c2-47ba-8033-a7b3d76d123d"
type: "task"
title: "Stop a Codex call that ignores the stop signal, and make its timeout tests reliable"
slug: "stop-a-codex-call-that-ignores-the"
shortTitle: "Stop Codex call ignoring stop signal; reliable timeout tests"
summary: "Pressing Stop, or reaching a time limit, could leave a run waiting on a Codex process that would not quit. It is now forced to stop after a short wait. Two tests that failed on a busy computer no longer depend on its speed."
description: "**1. Bounded stop.** In `packages/llm-client/src/codex-cli-provider.ts`, a timeout and an abort each send `SIGTERM` once and wait for `close`. A fake CLI that ignored the signal returned after 9.2 seconds, when it ended by itself, for a 1 second limit. The quick reviewers wait on `Promise.allSettled`, so one such process holds the whole run.\n\n- After either, send `SIGTERM`, then force the stop after about 2 seconds, as `cli-provider.ts` does.\n- The call must settle within a bound even when a process that Codex started keeps its output pipe open, because `close` does not fire then. Use `terminateProcessTree` from `process-tree.ts` if it fits, as `codex-model-list.ts` does, and otherwise settle on `exit` plus a short wait. Say in a comment which, and why.\n- Still no retry after either, and the same error reasons and messages.\n- No timer may keep the process alive after the call has settled, and the abort listener is removed on every path.\n- Token usage already read from the output must still reach the caller wherever it does today.\n- Check whether `cli-provider.ts` can also wait for ever on a held pipe. If it can, give it the same bound; if that would be more than a few lines, leave it and say so in the summary.\n\n**2. Reliable timeout tests.** In `packages/llm-client/tests/integration/cli-provider-request-options.test.ts`, \"ends the call at request.timeoutMs as a timeout, without a retry\" (Claude and Codex) gives the child 300 ms and then expects it to have written its start marker. On a busy machine the child is stopped before it starts, so the count is 0. Count the starts where they are made, in the parent, or let the time limit begin only once the child has said it is ready. Do not just raise the number. Keep checking that there was exactly one start and the reason was `timeout`. The new test below must not have the same race.\n\n**Tests:** a fake Codex CLI that ignores `SIGTERM`, for the timeout and for the abort, settles within a few seconds, and its process is gone afterwards; one whose child keeps the pipe open also settles. Skip on Windows only what Windows cannot do, and say why. Recursive removals use `maxRetries: 10, retryDelay: 100`.\n\n**Changeset:** one patch changeset for `@n-dx/llm-client`. Do not touch `packages/hench`."
acceptanceCriteria:
  - "A Codex call whose process ignores SIGTERM ends within a few seconds of its time limit or an abort"
  - "A pipe held open by another process cannot keep the call waiting"
  - "The timeout tests do not depend on how fast the child starts"
priority: "high"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-2"
source: "ndx-capture"
---
