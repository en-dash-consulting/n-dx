import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { initConfig, loadConfig } from "../../src/store/config.js";
import { finalizeRun } from "../../src/agent/lifecycle/shared.js";
import { classifyRun } from "../../src/agent/analysis/run-verdict.js";
import { TEST_GATE_BOOTSTRAP_REASON } from "../../src/agent/planning/test-gate-bootstrap.js";
import type { RunRecord } from "../../src/schema/index.js";
import type { PRDStore } from "../../src/prd/rex-gateway.js";
import type { PRDItem, PRDDocument, RexConfig, LogEntry } from "rex";

/**
 * The lifecycle half of the test-gate bootstrap. On a project with no test
 * command, a bootstrap run (planned by agent/planning/test-gate-bootstrap.ts)
 * completes with the gate recorded as skipped; any other autonomous run fails
 * as before, and its diagnosis recommends a PRD item for a test suite.
 */

function buildRun(): RunRecord {
  return {
    id: randomUUID(),
    taskId: "task-1",
    taskTitle: "Test task",
    startedAt: new Date().toISOString(),
    status: "completed",
    turns: 3,
    tokenUsage: { input: 100, output: 50 },
    turnTokenUsage: [],
    // One write, so the run did work and the gate is reached.
    toolCalls: [{ turn: 1, tool: "write_file", input: { path: "src/index.ts" }, output: "ok", durationMs: 1 }],
    model: "test-model",
  };
}

function buildStore(): { store: PRDStore; status: () => PRDItem["status"] } {
  let current: PRDItem["status"] = "in_progress";
  const logs: LogEntry[] = [];
  const store: PRDStore = {
    async loadDocument(): Promise<PRDDocument> {
      return { version: 1, title: "Test", items: [] };
    },
    async saveDocument(): Promise<void> {},
    async getItem(id: string): Promise<PRDItem | null> {
      return id === "task-1" ? ({ id, title: "Test task", status: current, level: "task" } as PRDItem) : null;
    },
    async addItem(): Promise<void> {},
    async updateItem(_id: string, updates: Partial<PRDItem>): Promise<void> {
      if (updates.status) current = updates.status;
    },
    async removeItem(): Promise<void> {},
    async loadConfig(): Promise<RexConfig> {
      return {} as RexConfig;
    },
    async saveConfig(): Promise<void> {},
    async appendLog(entry: LogEntry): Promise<void> {
      logs.push(entry);
    },
    async readLog(): Promise<LogEntry[]> {
      return logs;
    },
    async loadWorkflow(): Promise<string> {
      return "";
    },
    async saveWorkflow(): Promise<void> {},
    async withTransaction<T>(fn: (doc: PRDDocument) => Promise<T>): Promise<T> {
      return fn(await this.loadDocument());
    },
    capabilities() {
      return { adapter: "mock", supportsTransactions: false, supportsWatch: false };
    },
  };
  return { store, status: () => current };
}

describe("finalizeRun on a project with no test command", () => {
  let projectDir: string;
  let henchDir: string;

  beforeEach(async () => {
    projectDir = await mkdtemp(join(tmpdir(), "hench-gate-bootstrap-"));
    henchDir = join(projectDir, ".hench");
    await initConfig(henchDir);
    await mkdir(join(henchDir, "runs"), { recursive: true });
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(projectDir, { recursive: true, force: true });
  });

  it("completes a bootstrap run and records the skipped gate with its reason", async () => {
    const config = {
      ...(await loadConfig(henchDir)),
      skipFullTestGate: true,
      testGateBootstrap: TEST_GATE_BOOTSTRAP_REASON,
    };
    const { store, status } = buildStore();
    const run = buildRun();

    await finalizeRun({
      run, henchDir, projectDir, store, config,
      rollbackOnFailure: false, autonomous: true, skipFullTestGate: true,
    });

    expect(run.status).toBe("completed");
    expect(run.testGateBootstrap).toBe(true);
    expect(run.testGate).toMatchObject({ ran: false, skipReason: TEST_GATE_BOOTSTRAP_REASON });
    expect(status()).toBe("completed");
  });

  it("fails any other autonomous run, and its diagnosis recommends a PRD item for a test suite", async () => {
    const config = await loadConfig(henchDir);
    const { store, status } = buildStore();
    const run = buildRun();

    await finalizeRun({ run, henchDir, projectDir, store, config, rollbackOnFailure: false, autonomous: true });

    expect(run.status).toBe("failed");
    expect(run.testGateBootstrap).toBeUndefined();
    expect(run.error).toContain("No test command configured");
    expect(status()).not.toBe("completed");

    const diagnosis = classifyRun({ run: { ...run, finishedAt: new Date().toISOString() }, attempt: 1, rexDir: ".rex" });
    expect(diagnosis.class).toBe("no-test-command");
    expect(diagnosis.actions[0]!.kind).toBe("add-prd-item");
  });
});
