import { describe, it, expect } from "vitest";

/**
 * The quick review's fix session runs as in the trials: on Claude only the
 * Read, Edit, Grep and Glob tools exist and no MCP server, so no grant, the
 * operator's own included, lets it run a command, and so commit. Its final
 * message is its answer, kept whole.
 */

import { claudeCliAdapter } from "../../../src/agent/lifecycle/adapters/claude-cli-adapter.js";
import { codexCliAdapter } from "../../../src/agent/lifecycle/adapters/codex-cli-adapter.js";
import { QUICK_FIX_PROMPT, QUICK_FIX_TOOLS } from "../../../src/agent/analysis/quick-review.js";
import { DEFAULT_EXECUTION_POLICY, createPromptEnvelope } from "../../../src/prd/llm-gateway.js";
import type { PromptSection, PromptSectionName } from "../../../src/prd/llm-gateway.js";

const envelope = createPromptEnvelope([
  { name: "system" as PromptSectionName, content: QUICK_FIX_PROMPT } as PromptSection,
  { name: "brief" as PromptSectionName, content: "1. [high/must-fix] a finding" } as PromptSection,
]);
const policy = { ...DEFAULT_EXECUTION_POLICY, allowedCommands: ["npm", "git"], allowedGitSubcommands: ["add", "commit"] };

/** The value after `flag`, or undefined. */
const after = (args: string[], flag: string): string | undefined => {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
};

describe("the quick review fix session on Claude", () => {
  it("has only the read, search and edit tools, and no MCP server", () => {
    const { args } = claudeCliAdapter.buildSpawnConfig(envelope, policy, {
      permissionMode: "acceptEdits",
      onlyTools: QUICK_FIX_TOOLS,
      mcpConfigPath: "/run/mcp.json",
    });
    expect(after(args, "--tools")).toBe("Read,Edit,Grep,Glob");
    expect(args).toContain("--strict-mcp-config");
    expect(args).not.toContain("--mcp-config");
    // No settings file loads, so none of the operator's hooks runs a command.
    expect(after(args, "--setting-sources")).toBe("");
    // The run's shell grants are not carried over.
    expect(args).not.toContain("Bash(npm:*)");
    expect(args).not.toContain("Bash(git commit:*)");
  });

  it("leaves a work session's tools and servers as they were", () => {
    const { args } = claudeCliAdapter.buildSpawnConfig(envelope, policy, { mcpConfigPath: "/run/mcp.json" });
    expect(args).not.toContain("--tools");
    expect(args).not.toContain("--setting-sources");
    expect(after(args, "--mcp-config")).toBe("/run/mcp.json");
    expect(args).toContain("Bash(git commit:*)");
  });
});

describe("the quick review fix prompt", () => {
  it("is the trials' prompt: no commands, the answer as the final message", () => {
    expect(QUICK_FIX_PROMPT).toContain("You cannot run commands.");
    expect(QUICK_FIX_PROMPT).toContain("When done, answer with one JSON object and nothing else:");
    expect(QUICK_FIX_PROMPT).not.toMatch(/write .* to /);
  });
});

describe("a final message longer than the summary limit", () => {
  const long = `{"results":[${Array.from({ length: 40 }, (_, n) =>
    `{"n":${n + 1},"action":"skipped","reason":"the finding describes the intended behaviour of this code path"}`).join(",")}]}`;

  it("is kept whole when the caller asks, on Claude and Codex", () => {
    const claudeLine = JSON.stringify({ type: "result", subtype: "success", result: long });
    expect(claudeCliAdapter.parseEvent(claudeLine, 1, { textLimit: Infinity })?.completionSummary).toBe(long);
    expect(claudeCliAdapter.parseEvent(claudeLine, 1, {})?.completionSummary?.length).toBeLessThan(long.length);

    const codexLine = JSON.stringify({ type: "item.completed", item: { id: "i1", type: "agent_message", text: long } });
    expect(codexCliAdapter.parseEvent(codexLine, 1, { textLimit: Infinity })?.text).toBe(long);
  });
});
