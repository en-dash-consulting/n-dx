/**
 * The one model call the desktop app's server makes for itself: text in, text
 * out, on the light tier. It reaches nothing but the text: `closed-call.ts`
 * turns the rest off, and it runs in an empty folder.
 *
 * @module web/server/app/ask-model
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_LLM_VENDOR, ClaudeClientError, createLLMClient, loadLLMConfig, resolveTaskModel,
} from "@n-dx/llm-client";
import type { CompletionRequest, LLMClient, LLMConfig, LLMVendor, TokenUsage } from "@n-dx/llm-client";
import { APP_READ_COMMAND, recordDashboardUsage, tokenFields, type DashboardUsageOutcome } from "../dashboard-usage.js";
import { errorMessage } from "../response-utils.js";
import { completeWithTimeout } from "../timed-completion.js";
import { ASSISTANTS } from "./assistants.js";
import { CantReadHere, closedCall, doesNotKnowASetting } from "./closed-call.js";
import type { AskModel } from "./read-request.js";

/** Somebody is looking at the page while this runs. */
const READ_TIMEOUT_MS = 60_000;

export interface AskModelOptions {
  /** Test injection. Production gets `createLLMClient`. */
  createClient?: (options: { vendor: LLMVendor; llmConfig: LLMConfig; cwd: string }) => LLMClient;
  timeoutMs?: number;
}

/**
 * Asks the project's own model. Null when there is none, it failed or it took
 * too long; the reason is logged. Throws {@link CantReadHere} when it was not asked.
 */
export function modelFor(projectDir: string, options: AskModelOptions = {}): AskModel {
  const { createClient = createLLMClient, timeoutMs = READ_TIMEOUT_MS } = options;
  return async (prompt) => {
    let ai = "This AI";
    let record: (tokens: TokenUsage | undefined, outcome: DashboardUsageOutcome, calls: number) => void = () => {};
    try {
      const llmConfig = await loadLLMConfig(projectDir);
      const vendor = llmConfig.vendor ?? DEFAULT_LLM_VENDOR;
      ai = nameOf(vendor);
      // A literal: tests/integration/task-class-registry.test.js finds declared classes at their call sites.
      const { model, effort } = resolveTaskModel("app.read", llmConfig, { vendor });
      const client = createClient({ vendor, llmConfig, cwd: projectDir });
      record = (tokens, outcome, calls) => {
        recordDashboardUsage(projectDir, {
          timestamp: new Date().toISOString(), command: APP_READ_COMMAND, vendor, model, ...tokenFields(tokens), calls, outcome,
        });
      };
      const request: CompletionRequest = { prompt, model, effort, taskClass: "app.read" };
      const closed = inEmptyFolder(client, (cwd) => closedCall(vendor, llmConfig, cwd));
      const result = await completeWithTimeout(closed, request, timeoutMs, "Reading a request",
        (late) => record(late.tokenUsage, "timeout", 0));
      record(result.tokenUsage, "success", 1);
      return result.text;
    } catch (err) {
      if (err instanceof CantReadHere) throw err;
      if (doesNotKnowASetting(errorMessage(err))) throw new CantReadHere(ai, errorMessage(err));
      const known = err instanceof ClaudeClientError ? err : undefined;
      record(known?.tokenUsage, known?.reason === "timeout" ? "timeout" : "error", 1);
      console.warn(`[app-read] no answer from the model: ${errorMessage(err)}`);
      return null;
    }
  };
}

function nameOf(vendor: LLMVendor): string {
  return ASSISTANTS.find(([id]) => id === vendor)?.[1] ?? "This AI";
}

/** The folder goes when the call ends, which can be after the person stopped waiting for it. */
function inEmptyFolder(client: LLMClient, closed: (cwd: string) => ReturnType<typeof closedCall>): Pick<LLMClient, "complete"> {
  return {
    complete: async (request) => {
      const cwd = await mkdtemp(join(tmpdir(), "ndx-app-read-"));
      try {
        return await client.complete({ ...request, ...await closed(cwd), cwd });
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    },
  };
}
