/**
 * One model call that somebody is waiting for, so it has to end.
 *
 * @module web/server/timed-completion
 */

import { ClaudeClientError } from "@n-dx/llm-client";
import type { CompletionRequest, CompletionResult, LLMClient } from "@n-dx/llm-client";

/**
 * Race the completion against the budget.
 *
 * `Promise.race` attaches handlers to both promises, so a provider rejection
 * arriving after the timer already won is still handled and cannot surface as
 * an unhandled rejection. `timeoutMs` is also passed to the provider so a
 * CLI-mode child bounds itself rather than outliving the response. `what`
 * names the call in the timeout's message.
 *
 * `onLateResult` is called when the provider finishes *after* the timer already
 * rejected. Those tokens were genuinely spent, so the ledger wants them even
 * though no one is left to read the answer. The extra `then` needs its own
 * rejection handler: `Promise.race` handles the original promise, but this
 * derived one would otherwise report a post-timeout rejection as unhandled.
 */
export async function completeWithTimeout(
  client: Pick<LLMClient, "complete">,
  request: CompletionRequest,
  timeoutMs: number,
  what: string,
  onLateResult?: (result: CompletionResult) => void,
): Promise<CompletionResult> {
  if (timeoutMs <= 0) return await client.complete(request);

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const inFlight = client.complete({ ...request, timeoutMs });
  inFlight.then(
    (result) => {
      if (timedOut) onLateResult?.(result);
    },
    () => {
      // Already surfaced through the race; nothing to account for.
    },
  );

  try {
    return await Promise.race([
      inFlight,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new ClaudeClientError(`${what} timed out after ${Math.round(timeoutMs / 1000)}s.`, "timeout", true));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
