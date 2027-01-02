/**
 * What the Claude CLI says of its plan, from its stream to the run record on
 * disk, through both of the loop's readers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cleanupProjectDir } from "../helpers/index.js";
import { createScriptedClaudeCli, setupScriptedProject, initLine, textLine, type ScriptedClaudeCli } from "../helpers/scripted-claude-cli.js";
import { loadConfig } from "../../src/store/config.js";
import { listRuns, loadRun } from "../../src/store/runs.js";
import type { HenchConfig } from "../../src/schema/index.js";

const SESSION = "sess-plan-0001";
const RESETS = 1_798_800_000;
const RESETS_AT = new Date(RESETS * 1000).toISOString();
const line = (info: object) => ({
  type: "rate_limit_event", session_id: SESSION, account: "ann@shop.io",
  rate_limit_info: { status: "allowed", resetsAt: RESETS, note: "Ann Lee", ...info },
});
const DONE = { type: "result", subtype: "success", result: "nothing to do", num_turns: 1, session_id: SESSION };

describe.each([["the event pipeline", true], ["the legacy reader", false]])("planUsage through %s", (_, useEventPipeline) => {
  let projectDir: string;
  let henchDir: string;
  let rexDir: string;
  let cli: ScriptedClaudeCli;

  beforeEach(async () => {
    vi.resetModules();
    ({ projectDir, henchDir, rexDir } = await setupScriptedProject("hench-plan-usage-"));
    for (const method of ["log", "error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
    const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    cli = createScriptedClaudeCli(actual.spawn);
    vi.doMock("node:child_process", () => ({ ...actual, spawn: cli.spawn }));
  });

  afterEach(async () => {
    vi.doUnmock("node:child_process");
    vi.restoreAllMocks();
    await cleanupProjectDir(projectDir);
  });

  async function run(maxRetries = 0) {
    const { createStore } = await import("@n-dx/rex/dist/store/index.js");
    const { cliLoop } = await import("../../src/agent/lifecycle/cli-loop.js");
    const config = await loadConfig(henchDir);
    const result = await cliLoop({
      config: { ...config, useEventPipeline, retry: { ...config.retry!, maxRetries, baseDelayMs: 1, maxDelayMs: 1 } } as HenchConfig,
      store: createStore("file", rexDir), projectDir, henchDir, taskId: "task-1", autonomous: true, yes: true, reviewOptional: true,
    });
    return loadRun(henchDir, result.run.id);
  }

  it("keeps the last line of each window with its moment, and no other text of it", async () => {
    cli.script(() => ({
      lines: [
        initLine(SESSION),
        line({ rateLimitType: "seven_day", utilization: 0.4 }),
        line({ rateLimitType: "five_hour", utilization: 0.7 }),
        textLine(SESSION, "working"),
        line({ rateLimitType: "seven_day", utilization: 0.41 }),
        line({ rateLimitType: "seven_day_opus", utilization: 0.9 }),
        line({ rateLimitType: "seven_day" }),
        DONE,
      ],
    }));
    const before = Date.now();
    const record = await run();
    expect(record.planUsage).toEqual([
      { window: "five-hour", used: 0.7, resetsAt: RESETS_AT, recordedAt: expect.any(String) },
      { window: "week", used: 0.41, resetsAt: RESETS_AT, recordedAt: expect.any(String) },
    ]);
    for (const { recordedAt } of record.planUsage!) expect(Date.parse(recordedAt)).toBeGreaterThanOrEqual(before);
    expect(cli.invocations).toHaveLength(1);

    const file = join(henchDir, "runs", `${record.id}.json`);
    const text = await readFile(file, "utf-8");
    expect(text).not.toMatch(/ann@shop\.io|Ann Lee/);

    // A record with an odd value in the field, or without it, is still a run.
    for (const planUsage of ["soon", { week: 1 }, [3, null], undefined]) {
      await writeFile(file, JSON.stringify({ ...JSON.parse(text), planUsage }));
      expect((await loadRun(henchDir, record.id)).id).toBe(record.id);
      expect(await listRuns(henchDir)).toHaveLength(1);
    }
  });

  it("keeps nothing of a stream that says no share or no window", async () => {
    cli.script(() => ({
      lines: [initLine(SESSION), line({ rateLimitType: "seven_day", status: "rejected" }), line({ utilization: 0.4 }), textLine(SESSION, "working"), DONE],
    }));
    expect(await run()).not.toHaveProperty("planUsage");
  });

  it("keeps what an attempt said when the next one says nothing", async () => {
    cli.script(() => ({ lines: [initLine(SESSION), line({ rateLimitType: "seven_day", utilization: 0.4 })], code: 1 }));
    cli.script(() => ({ lines: [initLine(SESSION), textLine(SESSION, "working"), DONE] }));
    const record = await run(1);
    expect(cli.invocations).toHaveLength(2);
    expect(record.planUsage).toMatchObject([{ window: "week", used: 0.4 }]);
  });
});
