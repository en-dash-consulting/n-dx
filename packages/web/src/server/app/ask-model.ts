/**
 * The one model call the desktop app's server makes for itself: text in, text
 * out, on the light tier, with no tools.
 *
 * A vendor's command turns on its tools, the project's settings and its MCP
 * servers unless told otherwise. What was typed is somebody's words, so the
 * Claude call turns each off, the Codex call is read-only and turns off all
 * that reads a file or goes to the web, and either runs in an empty folder with
 * nothing of the project in reach. A call to an API has no tools to begin with.
 *
 * @module web/server/app/ask-model
 */

import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_EXECUTION_POLICY, DEFAULT_LLM_VENDOR, ClaudeClientError, codexConfigMcpServerNames, codexUserConfigPath, createLLMClient,
  loadLLMConfig, resolveTaskModel,
} from "@n-dx/llm-client";
import type { CompletionRequest, ExecutionPolicy, LLMClient, LLMConfig, LLMVendor, TokenUsage } from "@n-dx/llm-client";
import { APP_READ_COMMAND, recordDashboardUsage, tokenFields, type DashboardUsageOutcome } from "../dashboard-usage.js";
import { errorMessage } from "../response-utils.js";
import { completeWithTimeout } from "../timed-completion.js";
import type { AskModel } from "./read-request.js";

/** Somebody is looking at the page while this runs. */
const READ_TIMEOUT_MS = 60_000;

export interface AskModelOptions {
  /** Test injection. Production gets `createLLMClient`. */
  createClient?: (options: { vendor: LLMVendor; llmConfig: LLMConfig; cwd: string }) => LLMClient;
  timeoutMs?: number;
}

/**
 * In place of Claude Code's own system prompt, under which the model believes
 * it has tools. One line, which every platform's shell can carry.
 */
const SYSTEM = "You read one request about a product and reply with one JSON object. You have no tools.";

const CLAUDE_WITHOUT_TOOLS = [
  "--system-prompt", SYSTEM, "--tools", "", "--strict-mcp-config", "--setting-sources=", "--disable-slash-commands",
  "--no-session-persistence",
];

const CODEX_READS_ONLY: ExecutionPolicy = {
  ...DEFAULT_EXECUTION_POLICY, sandbox: "read-only", approvals: "never", networkAccess: false, writableRoots: [], allowedCommands: [],
};

/**
 * Read-only still lets a command read any file by its path, so Codex gets no
 * shell. Plugins bring servers of their own. Its config is checked strictly: a
 * version that does not know one of these fails the call, which ends in a
 * question. The rest of its tools, such as a clock, read no file.
 */
const CODEX_WITHOUT_TOOLS = [
  "features.shell_tool=false", "features.view_image=false", "features.apps=false", "features.plugins=false", 'web_search="disabled"',
];

/**
 * The user's own config stays, since it can name the provider the text has to
 * go to. So each MCP server in it is turned off by its name. When one can't be,
 * this throws and the model is asked nothing.
 */
function codexFlags(): string[] {
  const path = codexUserConfigPath(process.env);
  const servers = existsSync(path) ? codexConfigMcpServerNames(readFileSync(path, "utf-8")) : [];
  if (!servers.every((name) => /^[\w-]+$/.test(name))) {
    throw new Error("a server in Codex's own config has a name that can't be turned off");
  }
  return [...CODEX_WITHOUT_TOOLS, ...servers.map((name) => `mcp_servers.${name}.enabled=false`)].flatMap((setting) => ["-c", setting]);
}

/** Asks the project's own model. Null when there is none, it failed or it took too long; the reason is logged. */
export function modelFor(projectDir: string, options: AskModelOptions = {}): AskModel {
  const { createClient = createLLMClient, timeoutMs = READ_TIMEOUT_MS } = options;
  return async (prompt) => {
    let record: (tokens: TokenUsage | undefined, outcome: DashboardUsageOutcome, calls: number) => void = () => {};
    try {
      const llmConfig = await loadLLMConfig(projectDir);
      const vendor = llmConfig.vendor ?? DEFAULT_LLM_VENDOR;
      // A literal: tests/integration/task-class-registry.test.js finds declared classes at their call sites.
      const { model, effort } = resolveTaskModel("app.read", llmConfig, { vendor });
      const client = createClient({ vendor, llmConfig, cwd: projectDir });
      record = (tokens, outcome, calls) => {
        recordDashboardUsage(projectDir, {
          timestamp: new Date().toISOString(), command: APP_READ_COMMAND, vendor, model, ...tokenFields(tokens), calls, outcome,
        });
      };
      const request: CompletionRequest = {
        prompt, model, effort, taskClass: "app.read",
        ...(vendor === "claude" ? { cliFlags: CLAUDE_WITHOUT_TOOLS } : {}),
        ...(vendor === "codex" ? { policy: CODEX_READS_ONLY, cliFlags: codexFlags() } : {}),
      };
      const result = await completeWithTimeout(inEmptyFolder(client), request, timeoutMs, "Reading a request",
        (late) => record(late.tokenUsage, "timeout", 0));
      record(result.tokenUsage, "success", 1);
      return result.text;
    } catch (err) {
      const known = err instanceof ClaudeClientError ? err : undefined;
      record(known?.tokenUsage, known?.reason === "timeout" ? "timeout" : "error", 1);
      console.warn(`[app-read] no answer from the model: ${errorMessage(err)}`);
      return null;
    }
  };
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
