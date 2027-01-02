/**
 * The `gate_started` event through finalizeRun: on record before the full test
 * gate's command runs, once for each attempt, and absent when none runs.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DEFAULT_HENCH_CONFIG } from "../../src/schema/v1.js";
import type { RunRecord } from "../../src/schema/index.js";
import { finalizeRun, type FinalizeRunOptions } from "../../src/agent/lifecycle/shared.js";
import { openRunEvents, setActiveRunEvents, type RunEvent } from "../../src/store/run-events.js";
import { initGitFixtureRepo, cleanupProjectDir } from "../helpers/index.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });

let projectDir: string;
let outside: string;
let henchDir: string;
let baseline: string;

beforeEach(async () => {
  projectDir = await mkdtemp(join(tmpdir(), "hench-gate-started-"));
  outside = await mkdtemp(join(tmpdir(), "hench-gate-started-script-"));
  henchDir = join(projectDir, ".hench");
  await mkdir(join(henchDir, "runs"), { recursive: true });
  await initGitFixtureRepo(projectDir);
  await writeFile(join(projectDir, "src.ts"), "export const a = 1;\n");
  git(projectDir, "add", "-A");
  git(projectDir, "commit", "-q", "-m", "baseline");
  baseline = git(projectDir, "rev-parse", "HEAD").trim();
  await writeFile(join(projectDir, "src.ts"), "export const a = 2;\n");
  git(projectDir, "add", "-A");
  git(projectDir, "commit", "-q", "-m", "feat: the work");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupProjectDir(projectDir);
  await rm(outside, { recursive: true, force: true });
});

/** A gate that notes when it ran, then exits with `code`. */
async function gate(code: number): Promise<string> {
  const path = join(outside, "gate.cjs");
  const ran = JSON.stringify(join(outside, "ran"));
  await writeFile(path, `require("fs").appendFileSync(${ran}, Date.now() + " "); process.exit(${code});`);
  return `node "${path}"`;
}

const ranAt = async () => (await readFile(join(outside, "ran"), "utf-8")).trim().split(" ").map(Number);

/** Finalize a completed run whose gate is `command`; its test gate events. */
async function gateEvents(command: string, more: Partial<FinalizeRunOptions> = {}): Promise<RunEvent[]> {
  const run: RunRecord = {
    id: "r1", taskId: "t", taskTitle: "t", startedAt: new Date().toISOString(), status: "completed",
    turns: 1, tokenUsage: { input: 1, output: 1 }, turnTokenUsage: [], toolCalls: [], model: "test-model",
  };
  const writer = await openRunEvents(henchDir, run.id);
  setActiveRunEvents(writer);
  await finalizeRun({
    run, henchDir, projectDir, config: { ...DEFAULT_HENCH_CONFIG(), testGate: { command } },
    autonomous: true, rollbackOnFailure: false, startingHead: baseline, ...more,
  });
  const events = (await readFile(writer.path, "utf-8")).trim().split("\n").map((line) => JSON.parse(line) as RunEvent);
  expect(events.at(-1)?.kind).toBe("run_finished");
  return events.filter((e) => e.kind === "gate_started" || (e.kind === "gate" && e.summary.startsWith("Test gate")));
}

describe("gate_started", () => {
  it("is written before the gate's command runs, with no verdict on it", async () => {
    const command = await gate(0);
    const [started, verdict, ...rest] = await gateEvents(command);
    expect(started).toEqual({
      kind: "gate_started", at: expect.any(String), summary: "Running the full test suite", detail: command,
    });
    expect(Date.parse(started!.at)).toBeLessThanOrEqual((await ranAt())[0]!);
    expect(verdict).toMatchObject({ kind: "gate", ok: true });
    expect(rest).toEqual([]);
  });

  it("is written once for each attempt", async () => {
    const events = await gateEvents(await gate(1), { undoQuickFix: async () => true });
    expect(events.map((e) => e.kind)).toEqual(["gate_started", "gate", "gate_started", "gate"]);
    expect(await ranAt()).toHaveLength(2);
  });

  it("is not written when the gate is skipped", async () => {
    expect(await gateEvents(await gate(0), { skipFullTestGate: true })).toEqual([]);
  });

  it("is not written when no file changed", async () => {
    const startingHead = git(projectDir, "rev-parse", "HEAD").trim();
    expect(await gateEvents(await gate(0), { startingHead })).toEqual([]);
  });
});
