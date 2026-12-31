/**
 * Plan-only detection on the Claude API loop, with the default
 * planOnlyMaxRetries.
 *
 * A finished run normally ends with a text-only end_turn after its tool turns.
 * The check used to read only that last turn, so a run that wrote its files
 * and then said it was done was re-prompted twice and failed as "Plan-only
 * completion". A run that never modified code must still be held to it.
 *
 * @see packages/hench/src/agent/lifecycle/loop.ts — gatePlanOnlyStop
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const create = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create };
    models = { list: vi.fn() };
  },
}));

import { commitGitFixtureBaseline, disableMemoryGuard } from "../helpers/index.js";
import { initConfig } from "../../src/store/config.js";
import { removeTempDir } from "../../../../tests/temp-dir.mjs";

const usage = { input_tokens: 100, output_tokens: 20 };

function toolTurn(id: string, name: string, input: Record<string, unknown>): Record<string, unknown> {
  return {
    id: `msg-${id}`, type: "message", role: "assistant", model: "claude-sonnet-4-6",
    content: [{ type: "tool_use", id, name, input }],
    stop_reason: "tool_use", stop_sequence: null, usage,
  };
}

function textTurn(text: string): Record<string, unknown> {
  return {
    id: `msg-${text.length}`, type: "message", role: "assistant", model: "claude-sonnet-4-6",
    content: [{ type: "text", text }],
    stop_reason: "end_turn", stop_sequence: null, usage,
  };
}

describe("Claude API loop plan-only detection", () => {
  let projectDir: string;
  let henchDir: string;

  beforeEach(async () => {
    projectDir = await mkdtemp(join(tmpdir(), "hench-test-api-plan-only-"));
    henchDir = join(projectDir, ".hench");
    await initConfig(henchDir);
    await disableMemoryGuard(henchDir);

    const rexDir = join(projectDir, ".rex");
    await mkdir(rexDir, { recursive: true });
    await writeFile(
      join(rexDir, "config.json"),
      JSON.stringify({ schema: "rex/v1", project: "test", adapter: "file" }),
      "utf-8",
    );
    await writeFile(
      join(rexDir, "prd.json"),
      JSON.stringify({
        schema: "rex/v1",
        title: "Test",
        items: [{ id: "task-1", title: "Write the output file", status: "pending", level: "task", priority: "high" }],
      }),
      "utf-8",
    );
    await writeFile(join(rexDir, "execution-log.jsonl"), "", "utf-8");
    await writeFile(
      join(projectDir, ".n-dx.json"),
      JSON.stringify({ llm: { vendor: "claude", claude: { api_key: "sk-ant-test" } } }),
      "utf-8",
    );
    commitGitFixtureBaseline(projectDir);
    create.mockReset();
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await removeTempDir(projectDir);
  });

  function script(turns: Record<string, unknown>[]): void {
    let call = 0;
    create.mockImplementation(async () => turns[Math.min(call++, turns.length - 1)]);
  }

  async function runLoop() {
    const { agentLoop } = await import("../../src/agent/lifecycle/loop.js");
    const { createStore } = await import("@n-dx/rex/dist/store/index.js");
    const { loadConfig } = await import("../../src/store/config.js");

    const config = await loadConfig(henchDir);
    config.provider = "api";
    config.skipFullTestGate = true;
    expect(config.planOnlyMaxRetries ?? 2).toBe(2);
    const store = createStore("file", join(projectDir, ".rex"));
    const { run } = await agentLoop({
      config, store, projectDir, henchDir,
      model: "claude-sonnet-4-6", yes: true, autonomous: true,
    });
    return run;
  }

  it("accepts a text-only end_turn after earlier turns wrote code, without a re-prompt", async () => {
    script([
      toolTurn("call-1", "write_file", { path: "api-output.ts", content: "export const source = 'api';\n" }),
      toolTurn("call-2", "git", { subcommand: "add", args: "api-output.ts" }),
      toolTurn("call-3", "write_file", { path: ".hench-commit-msg.txt", content: "feat: write api output\n" }),
      textTurn("Done — the file is written."),
    ]);

    const run = await runLoop();

    expect(create).toHaveBeenCalledTimes(4);
    expect(run.error ?? "").not.toMatch(/Plan-only completion/);
    expect(run.status).toBe("completed");
  });

  it("still re-prompts, then fails, a run that never modified code", async () => {
    script([textTurn("I will add the file and commit it.")]);

    const run = await runLoop();

    // The first stop plus two re-prompts.
    expect(create).toHaveBeenCalledTimes(3);
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/^Plan-only completion/);
  });
});
