/**
 * A Claude session's tokens are counted once: the `result` line completes the
 * messages it totals instead of adding to them. Driven through a real child on
 * both hench paths, then through `cliLoop` to the saved run record.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnWithAdapter } from "../../src/agent/lifecycle/cli-loop.js";
import { claudeCliAdapter } from "../../src/agent/lifecycle/adapters/claude-cli-adapter.js";
import { EventAccumulator } from "../../src/agent/lifecycle/event-accumulator.js";
import { loadConfig } from "../../src/store/config.js";
import { loadRun } from "../../src/store/runs.js";
import type { TurnTokenUsage } from "../../src/schema/index.js";
import { cleanupProjectDir } from "../helpers/index.js";
import { createScriptedClaudeCli, setupScriptedProject } from "../helpers/scripted-claude-cli.js";
import {
  NEW_SESSION,
  RESUMED_SESSION,
  SUBAGENT_SESSION,
  TWO_RESULTS,
  messageLine,
  usageResultLine,
  type ExpectedUsage,
} from "../helpers/claude-usage-streams.js";

function sumRows(rows: readonly TurnTokenUsage[]): ExpectedUsage {
  const sum = { input: 0, output: 0, cacheCreationInput: 0, cacheReadInput: 0 };
  for (const row of rows) {
    sum.input += row.input;
    sum.output += row.output;
    sum.cacheCreationInput += row.cacheCreationInput ?? 0;
    sum.cacheReadInput += row.cacheReadInput ?? 0;
  }
  return sum;
}

describe.each([
  ["event pipeline", true],
  ["legacy path", false],
])("Claude session usage on the %s", (_name, pipeline) => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "hench-test-claude-usage-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function spawnStream(lines: object[]) {
    const script = join(dir, "fake-claude.mjs");
    const text = lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
    await writeFile(script, `process.stdout.write(${JSON.stringify(text)});\n`, "utf-8");
    const liveProgress = { turns: 0, tokenUsage: { input: 0, output: 0 } };
    const result = await spawnWithAdapter({
      adapter: claudeCliAdapter,
      spawnConfig: { binary: process.execPath, args: [script], env: {}, stdinContent: null, cwd: dir },
      cliBinary: process.execPath,
      cliEnv: { ...process.env },
      cwd: dir,
      tokenMetadata: { vendor: "claude", model: "sonnet" },
      liveProgress,
      useEventPipeline: pipeline,
      accumulator: pipeline ? new EventAccumulator() : undefined,
    });
    return { result, liveProgress };
  }

  it.each([
    ["a new session", NEW_SESSION],
    ["a resumed session", RESUMED_SESSION],
    ["two result lines in one process", TWO_RESULTS],
    ["a session with a subagent", SUBAGENT_SESSION],
  ])("counts %s once", async (_label, { lines, expected }) => {
    const { result, liveProgress } = await spawnStream(lines);

    expect(result.tokenUsage).toEqual(expected);
    expect(sumRows(result.turnTokenUsage)).toEqual(expected);
    expect(liveProgress.tokenUsage).toEqual(expected);
  });

  it("counts usage that is only on the result line once, in full", async () => {
    const { result } = await spawnStream([usageResultLine(1, [6, 294, 9034, 93778])]);

    expect(result.tokenUsage).toEqual({ input: 6, output: 294, cacheCreationInput: 9034, cacheReadInput: 93778 });
    expect(result.turnTokenUsage).toHaveLength(1);
    expect(result.turnTokenUsage[0]).toMatchObject({ diagnosticStatus: "complete", cacheProvenance: "measured" });
  });

  it("does not count a result line with only cache tokens a second time", async () => {
    // Input and output of zero is what the completion fallback looks for.
    const { result } = await spawnStream([usageResultLine(1, [0, 0, 500, 700])]);

    expect(result.tokenUsage).toEqual({ input: 0, output: 0, cacheCreationInput: 500, cacheReadInput: 700 });
    expect(result.turnTokenUsage).toHaveLength(1);
  });

  it("reads a result line that names its counts total_*", async () => {
    const { result } = await spawnStream([
      { type: "result", num_turns: 1, usage: { total_input_tokens: 20, total_output_tokens: 5 } },
    ]);

    expect(result.tokenUsage).toEqual({ input: 20, output: 5 });
    expect(sumRows(result.turnTokenUsage)).toMatchObject({ input: 20, output: 5 });
  });

  it("adds no row when the result line adds nothing", async () => {
    const { result } = await spawnStream([
      messageLine("msg_1", [2, 16, 100, 200]),
      usageResultLine(1, [2, 16, 100, 200]),
    ]);

    expect(result.tokenUsage).toEqual({ input: 2, output: 16, cacheCreationInput: 100, cacheReadInput: 200 });
    expect(result.turnTokenUsage).toHaveLength(1);
  });

  it("reports the messages of a session that ends without a result line", async () => {
    const { result } = await spawnStream(NEW_SESSION.lines.slice(0, -1));

    expect(result.tokenUsage).toEqual({ input: 6, output: 33, cacheCreationInput: 9034, cacheReadInput: 93778 });
    expect(result.turnTokenUsage).toHaveLength(3);
  });
});

describe.each([
  ["event pipeline", true],
  ["legacy path", false],
])("Claude run record usage on the %s", (_name, useEventPipeline) => {
  let projectDir: string;
  let henchDir: string;
  let rexDir: string;

  beforeEach(async () => {
    vi.resetModules();
    ({ projectDir, henchDir, rexDir } = await setupScriptedProject("hench-claude-usage-"));
    for (const method of ["log", "error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.doUnmock("node:child_process");
    vi.restoreAllMocks();
    await cleanupProjectDir(projectDir);
  });

  it.each([
    ["new", NEW_SESSION],
    ["resumed", RESUMED_SESSION],
  ])("saves a %s session's real usage, with per-turn rows that add up to it", async (_label, { lines, expected }) => {
    const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    const cli = createScriptedClaudeCli(actual.spawn);
    cli.script(() => ({ lines }));
    vi.doMock("node:child_process", () => ({ ...actual, spawn: cli.spawn }));
    const { createStore } = await import("@n-dx/rex/dist/store/index.js");
    const { cliLoop } = await import("../../src/agent/lifecycle/cli-loop.js");
    const config = await loadConfig(henchDir);

    const { run } = await cliLoop({
      config: { ...config, useEventPipeline, retry: { ...config.retry!, maxRetries: 0 } },
      store: createStore("file", rexDir),
      projectDir,
      henchDir,
      taskId: "task-1",
      autonomous: true,
      yes: true,
      reviewOptional: true,
    });

    const saved = await loadRun(henchDir, run.id);
    expect(saved.tokenUsage).toEqual(expected);
    expect(sumRows(saved.turnTokenUsage ?? [])).toEqual(expected);
  });
});
