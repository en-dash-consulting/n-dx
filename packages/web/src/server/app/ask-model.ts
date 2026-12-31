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
import { CantReadHere } from "./cant-read.js";
import { closedCall, doesNotKnowASetting, namesSomething } from "./closed-call.js";
import type { AskModel } from "./read-request.js";

/** Somebody is looking at the page while this runs. */
const READ_TIMEOUT_MS = 60_000;

export interface AskModelOptions {
  /** Test injection. Production gets `createLLMClient`. */
  createClient?: (options: { vendor: LLMVendor; llmConfig: LLMConfig; cwd: string }) => LLMClient;
  timeoutMs?: number;
  /** Test injection: see `CallPlace`. */
  machine?: string;
}

/**
 * Asks the project's own model. Null when there is none, it failed or it took
 * too long; the reason is logged. Throws {@link CantReadHere} when it was not asked.
 */
export function modelFor(projectDir: string, options: AskModelOptions = {}): AskModel {
  const { createClient = createLLMClient, timeoutMs = READ_TIMEOUT_MS, machine } = options;
  return async (prompt) => {
    const stop = new AbortController();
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
      if (namesSomething(prompt)) throw new Error("the text would make the command fetch something");
      const closed = client.mode === "api" ? {} : closedCall(vendor, { llmConfig, projectDir, ...(machine ? { machine } : {}) });
      const request: CompletionRequest = { prompt, model, effort, taskClass: "app.read", signal: stop.signal, ...closed };
      const result = await completeWithTimeout(inEmptyFolder(client), request, timeoutMs, "Reading a request",
        (late) => record(late.tokenUsage, "timeout", 0));
      record(result.tokenUsage, "success", 1);
      return result.text;
    } catch (err) {
      if (err instanceof CantReadHere) throw err;
      if (doesNotKnowASetting(errorMessage(err))) throw new CantReadHere(ai, "this version does not know a setting that is needed");
      const known = err instanceof ClaudeClientError ? err : undefined;
      record(known?.tokenUsage, known?.reason === "timeout" ? "timeout" : "error", 1);
      // Its own words can hold what was typed, or an address in the person's settings.
      console.warn(`[app-read] no answer from the model: ${known?.reason ?? "it could not be asked"}`);
      return null;
    } finally {
      // Nobody waits for it anymore, so it is not to be sent again either.
      stop.abort();
    }
  };
}

function nameOf(vendor: LLMVendor): string {
  return ASSISTANTS.find(([id]) => id === vendor)?.[1] ?? "This AI";
}

/** The folder goes when the call ends, which can be after the person stopped waiting for it. */
function inEmptyFolder(client: LLMClient): Pick<LLMClient, "complete"> {
  return {
    complete: async (request) => {
      const cwd = await mkdtemp(join(tmpdir(), "ndx-app-read-"));
      try {
        return await client.complete({ ...request, cwd });
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    },
  };
}
