import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { join } from "node:path";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import {
  extractRexTokenUsage,
  extractHenchTokenUsage,
  extractSvTokenUsage,
  aggregateTokenUsage,
  estimateCost,
  extractRexTokenEvents,
  extractHenchTokenEvents,
  extractSvTokenEvents,
  collectTokenEvents,
  groupByCommand,
  groupByTimePeriod,
  periodKey,
  checkBudget,
} from "../../../src/core/token-usage.js";
import {
  formatAggregateTokenUsage,
  formatBudgetWarnings,
} from "../../../src/cli/commands/token-format.js";
import type {
  AggregateTokenUsage,
  TokenEvent,
  BudgetConfig,
  TokenUsageLogEntry,
} from "../../../src/core/token-usage.js";
import type { BillableTokens } from "@n-dx/llm-client";

// ---------------------------------------------------------------------------
// extractRexTokenUsage
// ---------------------------------------------------------------------------

describe("extractRexTokenUsage", () => {
  it("extracts token usage from analyze_token_usage log entries", () => {
    const entries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-15T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 2, inputTokens: 3000, outputTokens: 500 }),
      },
    ];

    const usage = extractRexTokenUsage(entries);

    expect(usage.calls).toBe(2);
    expect(usage.inputTokens).toBe(3000);
    expect(usage.outputTokens).toBe(500);
  });

  it("accumulates across multiple log entries", () => {
    const entries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-15T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 1, inputTokens: 1000, outputTokens: 200 }),
      },
      {
        timestamp: "2026-01-16T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 3, inputTokens: 5000, outputTokens: 800 }),
      },
    ];

    const usage = extractRexTokenUsage(entries);

    expect(usage.calls).toBe(4);
    expect(usage.inputTokens).toBe(6000);
    expect(usage.outputTokens).toBe(1000);
  });

  it("ignores non-token events", () => {
    const entries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-15T10:00:00.000Z",
        event: "task_completed",
        detail: "some task finished",
      },
      {
        timestamp: "2026-01-15T11:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 1, inputTokens: 500, outputTokens: 100 }),
      },
    ];

    const usage = extractRexTokenUsage(entries);

    expect(usage.calls).toBe(1);
    expect(usage.inputTokens).toBe(500);
    expect(usage.outputTokens).toBe(100);
  });

  it("skips entries with malformed detail JSON", () => {
    const entries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-15T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: "not valid json {",
      },
      {
        timestamp: "2026-01-15T11:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 1, inputTokens: 200, outputTokens: 50 }),
      },
    ];

    const usage = extractRexTokenUsage(entries);

    expect(usage.calls).toBe(1);
    expect(usage.inputTokens).toBe(200);
  });

  it("skips entries without detail field", () => {
    const entries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-15T10:00:00.000Z",
        event: "analyze_token_usage",
      },
    ];

    const usage = extractRexTokenUsage(entries);

    expect(usage.calls).toBe(0);
    expect(usage.inputTokens).toBe(0);
  });

  it("returns zero usage for empty log", () => {
    const usage = extractRexTokenUsage([]);

    expect(usage.calls).toBe(0);
    expect(usage.inputTokens).toBe(0);
    expect(usage.outputTokens).toBe(0);
  });

  describe("time filtering", () => {
    const entries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-10T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 1, inputTokens: 1000, outputTokens: 200 }),
      },
      {
        timestamp: "2026-01-20T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 1, inputTokens: 2000, outputTokens: 400 }),
      },
      {
        timestamp: "2026-01-30T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 1, inputTokens: 3000, outputTokens: 600 }),
      },
    ];

    it("filters by --since", () => {
      const usage = extractRexTokenUsage(entries, {
        since: "2026-01-15T00:00:00.000Z",
      });

      expect(usage.calls).toBe(2);
      expect(usage.inputTokens).toBe(5000);
    });

    it("filters by --until", () => {
      const usage = extractRexTokenUsage(entries, {
        until: "2026-01-25T00:00:00.000Z",
      });

      expect(usage.calls).toBe(2);
      expect(usage.inputTokens).toBe(3000);
    });

    it("filters by both --since and --until", () => {
      const usage = extractRexTokenUsage(entries, {
        since: "2026-01-15T00:00:00.000Z",
        until: "2026-01-25T00:00:00.000Z",
      });

      expect(usage.calls).toBe(1);
      expect(usage.inputTokens).toBe(2000);
    });

    it("returns zero when filter excludes all entries", () => {
      const usage = extractRexTokenUsage(entries, {
        since: "2099-01-01T00:00:00.000Z",
      });

      expect(usage.calls).toBe(0);
      expect(usage.inputTokens).toBe(0);
    });
  });
});

// ---------------------------------------------------------------------------
// extractHenchTokenUsage
// ---------------------------------------------------------------------------

describe("extractHenchTokenUsage", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "rex-token-hench-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true });
  });

  function writeRun(id: string, run: Record<string, unknown>): void {
    mkdirSync(join(tmp, ".hench", "runs"), { recursive: true });
    writeFileSync(
      join(tmp, ".hench", "runs", `${id}.json`),
      JSON.stringify(run),
    );
  }

  it("reads token usage from hench run files", async () => {
    writeRun("run-001", {
      id: "run-001",
      startedAt: "2026-01-15T10:00:00.000Z",
      tokenUsage: { input: 5000, output: 1500 },
    });

    const usage = await extractHenchTokenUsage(tmp);

    expect(usage.calls).toBe(1);
    expect(usage.runs).toBe(1);
    expect(usage.inputTokens).toBe(5000);
    expect(usage.outputTokens).toBe(1500);
  });

  it("aggregates across multiple run files", async () => {
    writeRun("run-001", {
      id: "run-001",
      startedAt: "2026-01-15T10:00:00.000Z",
      tokenUsage: { input: 3000, output: 1000 },
    });
    writeRun("run-002", {
      id: "run-002",
      startedAt: "2026-01-16T10:00:00.000Z",
      tokenUsage: { input: 4000, output: 1200 },
    });

    const usage = await extractHenchTokenUsage(tmp);

    expect(usage.calls).toBe(2);
    expect(usage.runs).toBe(2);
    expect(usage.inputTokens).toBe(7000);
    expect(usage.outputTokens).toBe(2200);
  });

  it("returns zero when .hench/runs does not exist", async () => {
    const usage = await extractHenchTokenUsage(tmp);

    expect(usage.calls).toBe(0);
    expect(usage.inputTokens).toBe(0);
    expect(usage.outputTokens).toBe(0);
  });

  it("skips invalid run files", async () => {
    mkdirSync(join(tmp, ".hench", "runs"), { recursive: true });
    writeFileSync(
      join(tmp, ".hench", "runs", "bad.json"),
      "not valid json",
    );
    writeRun("run-001", {
      id: "run-001",
      startedAt: "2026-01-15T10:00:00.000Z",
      tokenUsage: { input: 1000, output: 200 },
    });

    const usage = await extractHenchTokenUsage(tmp);

    expect(usage.calls).toBe(1);
    expect(usage.inputTokens).toBe(1000);
  });

  it("skips runs without tokenUsage field", async () => {
    writeRun("run-001", {
      id: "run-001",
      startedAt: "2026-01-15T10:00:00.000Z",
    });

    const usage = await extractHenchTokenUsage(tmp);

    expect(usage.calls).toBe(0);
  });

  it("skips non-json files", async () => {
    mkdirSync(join(tmp, ".hench", "runs"), { recursive: true });
    writeFileSync(join(tmp, ".hench", "runs", "notes.txt"), "not a run");
    writeRun("run-001", {
      id: "run-001",
      startedAt: "2026-01-15T10:00:00.000Z",
      tokenUsage: { input: 500, output: 100 },
    });

    const usage = await extractHenchTokenUsage(tmp);

    expect(usage.calls).toBe(1);
  });

  describe("model attribution", () => {
    it("prices a real Opus run at Opus rates, not Sonnet's", async () => {
      // End-to-end over the path that produced the reported 40% understatement:
      // a hench run record on disk, through extraction, to a dollar figure.
      const turns = { input: 1_000_000, output: 1_000_000, cacheCreationInput: 0, cacheReadInput: 0 };
      writeRun("run-opus", {
        id: "run-opus",
        startedAt: "2026-01-15T10:00:00.000Z",
        model: "claude-opus-5",
        tokenUsage: { input: 1_000_000, output: 1_000_000 },
        turnTokenUsage: [{ turn: 1, ...turns, vendor: "claude", model: "claude-opus-5" }],
      });

      const usage = await extractHenchTokenUsage(tmp);
      const cost = estimateCost({
        packages: {
          rex: { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 0 },
          hench: usage,
          sv: { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 0 },
        },
        totalInputTokens: usage.inputTokens,
        totalOutputTokens: usage.outputTokens,
        totalCacheCreationTokens: usage.cacheCreationTokens,
        totalCacheReadTokens: usage.cacheReadTokens,
        totalCalls: usage.calls,
        byModel: usage.byModel,
      });

      // Opus: $5 + $25 = $30. The old flat-Sonnet answer was $12.
      expect(cost.total).toBe("$30.00");
      expect(cost.totalRaw).not.toBe(18);
      expect(cost.fullyAttributed).toBe(true);
    });

    it("splits a run that switched models mid-flight", async () => {
      // Light-tier routing, retry escalation and vendor failover all move a
      // single run between models, so run.model alone cannot price it.
      writeRun("run-mixed", {
        id: "run-mixed",
        startedAt: "2026-01-15T10:00:00.000Z",
        model: "claude-opus-5",
        tokenUsage: { input: 300, output: 30 },
        turnTokenUsage: [
          { turn: 1, input: 100, output: 10, model: "claude-opus-5" },
          { turn: 2, input: 200, output: 20, model: "claude-haiku-4-5" },
        ],
      });

      const usage = await extractHenchTokenUsage(tmp);

      expect(usage.byModel).toEqual({
        "claude-opus-5": {
          inputTokens: 100, outputTokens: 10,
          cacheCreationTokens: 0, cacheReadTokens: 0,
        },
        "claude-haiku-4-5": {
          inputTokens: 200, outputTokens: 20,
          cacheCreationTokens: 0, cacheReadTokens: 0,
        },
      });
      // Flat totals keep coming from the run-level record.
      expect(usage.inputTokens).toBe(300);
      // One run, two LLM calls — `calls` counts turns, `runs` counts runs.
      expect(usage.calls).toBe(2);
      expect(usage.runs).toBe(1);
    });

    it("falls back to the run-level model when turns carry none", async () => {
      writeRun("run-turnless", {
        id: "run-turnless",
        startedAt: "2026-01-15T10:00:00.000Z",
        model: "claude-opus-5",
        tokenUsage: { input: 100, output: 10 },
      });

      const usage = await extractHenchTokenUsage(tmp);
      expect(Object.keys(usage.byModel ?? {})).toEqual(["claude-opus-5"]);
    });

    it("leaves a run with no model unattributed rather than inventing a bucket", async () => {
      writeRun("run-modelless", {
        id: "run-modelless",
        startedAt: "2026-01-15T10:00:00.000Z",
        tokenUsage: { input: 100, output: 10 },
      });

      const usage = await extractHenchTokenUsage(tmp);
      expect(usage.byModel).toEqual({});
      expect(usage.inputTokens).toBe(100);
    });
  });

  describe("time filtering", () => {
    it("filters by --since", async () => {
      writeRun("run-001", {
        id: "run-001",
        startedAt: "2026-01-10T10:00:00.000Z",
        tokenUsage: { input: 1000, output: 200 },
      });
      writeRun("run-002", {
        id: "run-002",
        startedAt: "2026-01-20T10:00:00.000Z",
        tokenUsage: { input: 2000, output: 400 },
      });

      const usage = await extractHenchTokenUsage(tmp, {
        since: "2026-01-15T00:00:00.000Z",
      });

      expect(usage.calls).toBe(1);
      expect(usage.inputTokens).toBe(2000);
    });

    it("filters by --until", async () => {
      writeRun("run-001", {
        id: "run-001",
        startedAt: "2026-01-10T10:00:00.000Z",
        tokenUsage: { input: 1000, output: 200 },
      });
      writeRun("run-002", {
        id: "run-002",
        startedAt: "2026-01-20T10:00:00.000Z",
        tokenUsage: { input: 2000, output: 400 },
      });

      const usage = await extractHenchTokenUsage(tmp, {
        until: "2026-01-15T00:00:00.000Z",
      });

      expect(usage.calls).toBe(1);
      expect(usage.inputTokens).toBe(1000);
    });
  });
});

// ---------------------------------------------------------------------------
// extractSvTokenUsage
// ---------------------------------------------------------------------------

describe("extractSvTokenUsage", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "rex-token-sv-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true });
  });

  function writeManifest(manifest: Record<string, unknown>): void {
    mkdirSync(join(tmp, ".sourcevision"), { recursive: true });
    writeFileSync(
      join(tmp, ".sourcevision", "manifest.json"),
      JSON.stringify(manifest),
    );
  }

  it("reads token usage from sourcevision manifest", async () => {
    writeManifest({
      schemaVersion: "1.0.0",
      analyzedAt: "2026-01-15T10:00:00.000Z",
      tokenUsage: { calls: 3, inputTokens: 2000, outputTokens: 600, cacheReadInputTokens: 8000 },
    });

    const usage = await extractSvTokenUsage(tmp);

    expect(usage.calls).toBe(3);
    expect(usage.inputTokens).toBe(2000);
    expect(usage.outputTokens).toBe(600);
    expect(usage.cacheReadTokens).toBe(8000);
    expect((await extractSvTokenEvents(tmp))[0].cacheReadTokens).toBe(8000);
  });

  it("returns zero when .sourcevision does not exist", async () => {
    const usage = await extractSvTokenUsage(tmp);

    expect(usage.calls).toBe(0);
    expect(usage.inputTokens).toBe(0);
    expect(usage.outputTokens).toBe(0);
  });

  it("returns zero when manifest has no tokenUsage field", async () => {
    writeManifest({
      schemaVersion: "1.0.0",
      analyzedAt: "2026-01-15T10:00:00.000Z",
    });

    const usage = await extractSvTokenUsage(tmp);

    expect(usage.calls).toBe(0);
  });

  it("returns zero for invalid manifest JSON", async () => {
    mkdirSync(join(tmp, ".sourcevision"), { recursive: true });
    writeFileSync(
      join(tmp, ".sourcevision", "manifest.json"),
      "not valid json",
    );

    const usage = await extractSvTokenUsage(tmp);

    expect(usage.calls).toBe(0);
  });

  describe("time filtering", () => {
    it("filters by --since using analyzedAt", async () => {
      writeManifest({
        schemaVersion: "1.0.0",
        analyzedAt: "2026-01-10T10:00:00.000Z",
        tokenUsage: { calls: 2, inputTokens: 1000, outputTokens: 300 },
      });

      const usage = await extractSvTokenUsage(tmp, {
        since: "2026-01-15T00:00:00.000Z",
      });

      expect(usage.calls).toBe(0);
      expect(usage.inputTokens).toBe(0);
    });

    it("includes data when analyzedAt is within range", async () => {
      writeManifest({
        schemaVersion: "1.0.0",
        analyzedAt: "2026-01-20T10:00:00.000Z",
        tokenUsage: { calls: 2, inputTokens: 1000, outputTokens: 300 },
      });

      const usage = await extractSvTokenUsage(tmp, {
        since: "2026-01-15T00:00:00.000Z",
      });

      expect(usage.calls).toBe(2);
      expect(usage.inputTokens).toBe(1000);
    });

    it("filters by --until using analyzedAt", async () => {
      writeManifest({
        schemaVersion: "1.0.0",
        analyzedAt: "2026-01-20T10:00:00.000Z",
        tokenUsage: { calls: 2, inputTokens: 1000, outputTokens: 300 },
      });

      const usage = await extractSvTokenUsage(tmp, {
        until: "2026-01-15T00:00:00.000Z",
      });

      expect(usage.calls).toBe(0);
    });

    it("includes data when no analyzedAt is present", async () => {
      writeManifest({
        schemaVersion: "1.0.0",
        tokenUsage: { calls: 2, inputTokens: 1000, outputTokens: 300 },
      });

      const usage = await extractSvTokenUsage(tmp, {
        since: "2026-01-15T00:00:00.000Z",
      });

      // No analyzedAt means we can't filter — include the data
      expect(usage.calls).toBe(2);
    });
  });
});

// ---------------------------------------------------------------------------
// aggregateTokenUsage
// ---------------------------------------------------------------------------

describe("aggregateTokenUsage", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "rex-token-agg-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true });
  });

  function writeRun(id: string, run: Record<string, unknown>): void {
    mkdirSync(join(tmp, ".hench", "runs"), { recursive: true });
    writeFileSync(
      join(tmp, ".hench", "runs", `${id}.json`),
      JSON.stringify(run),
    );
  }

  function writeSvManifest(manifest: Record<string, unknown>): void {
    mkdirSync(join(tmp, ".sourcevision"), { recursive: true });
    writeFileSync(
      join(tmp, ".sourcevision", "manifest.json"),
      JSON.stringify(manifest),
    );
  }

  it("combines rex, hench, and sv token usage", async () => {
    const logEntries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-15T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 2, inputTokens: 3000, outputTokens: 500 }),
      },
    ];
    writeRun("run-001", {
      id: "run-001",
      startedAt: "2026-01-15T10:00:00.000Z",
      tokenUsage: { input: 5000, output: 1500 },
    });
    writeSvManifest({
      schemaVersion: "1.0.0",
      analyzedAt: "2026-01-15T10:00:00.000Z",
      tokenUsage: { calls: 3, inputTokens: 2000, outputTokens: 600 },
    });

    const result = await aggregateTokenUsage(logEntries, tmp);

    expect(result.packages.rex.calls).toBe(2);
    expect(result.packages.rex.inputTokens).toBe(3000);
    expect(result.packages.hench.calls).toBe(1);
    expect(result.packages.hench.inputTokens).toBe(5000);
    expect(result.packages.sv.calls).toBe(3);
    expect(result.packages.sv.inputTokens).toBe(2000);
    expect(result.packages.sv.outputTokens).toBe(600);
    expect(result.totalInputTokens).toBe(10000);
    expect(result.totalOutputTokens).toBe(2600);
    expect(result.totalCalls).toBe(6);
  });

  it("returns zero when no data exists", async () => {
    const result = await aggregateTokenUsage([], tmp);

    expect(result.totalInputTokens).toBe(0);
    expect(result.totalOutputTokens).toBe(0);
    expect(result.totalCalls).toBe(0);
  });

  it("passes filter to all extractors", async () => {
    const logEntries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-10T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 1, inputTokens: 1000, outputTokens: 200 }),
      },
      {
        timestamp: "2026-01-20T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 1, inputTokens: 2000, outputTokens: 400 }),
      },
    ];
    writeRun("run-001", {
      id: "run-001",
      startedAt: "2026-01-10T10:00:00.000Z",
      tokenUsage: { input: 3000, output: 500 },
    });
    writeRun("run-002", {
      id: "run-002",
      startedAt: "2026-01-20T10:00:00.000Z",
      tokenUsage: { input: 4000, output: 600 },
    });
    // SV manifest from Jan 10 — should be excluded by --since filter
    writeSvManifest({
      schemaVersion: "1.0.0",
      analyzedAt: "2026-01-10T10:00:00.000Z",
      tokenUsage: { calls: 1, inputTokens: 500, outputTokens: 100 },
    });

    const result = await aggregateTokenUsage(logEntries, tmp, {
      since: "2026-01-15T00:00:00.000Z",
    });

    // Only the Jan 20 entries should be included
    expect(result.packages.rex.inputTokens).toBe(2000);
    expect(result.packages.hench.inputTokens).toBe(4000);
    expect(result.packages.sv.inputTokens).toBe(0);
    expect(result.totalInputTokens).toBe(6000);
  });
});

// ---------------------------------------------------------------------------
// formatAggregateTokenUsage
// ---------------------------------------------------------------------------

describe("formatAggregateTokenUsage", () => {
  const EMPTY_PKG = { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 0 };

  it("formats zero usage as 'none recorded'", () => {
    const usage: AggregateTokenUsage = {
      packages: {
        rex: { ...EMPTY_PKG },
        hench: { ...EMPTY_PKG },
        sv: { ...EMPTY_PKG },
      },
      totalInputTokens: 0,
      totalOutputTokens: 0,
totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      totalCalls: 0,
    };

    const lines = formatAggregateTokenUsage(usage);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("none recorded");
  });

  it("formats total usage with input/output breakdown", () => {
    const usage: AggregateTokenUsage = {
      packages: {
        rex: { inputTokens: 3000, outputTokens: 500, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 2 },
        hench: { inputTokens: 5000, outputTokens: 1500, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
        sv: { ...EMPTY_PKG },
      },
      totalInputTokens: 8000,
      totalOutputTokens: 2000,
totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      totalCalls: 3,
    };

    const lines = formatAggregateTokenUsage(usage);

    expect(lines[0]).toContain("10,000 tokens");
    expect(lines[0]).toContain("8,000 in");
    expect(lines[0]).toContain("2,000 out");
  });

  it("shows per-package breakdown", () => {
    const usage: AggregateTokenUsage = {
      packages: {
        rex: { inputTokens: 3000, outputTokens: 500, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 2 },
        hench: { inputTokens: 5000, outputTokens: 1500, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
        sv: { ...EMPTY_PKG },
      },
      totalInputTokens: 8000,
      totalOutputTokens: 2000,
totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      totalCalls: 3,
    };

    const lines = formatAggregateTokenUsage(usage);

    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines[1]).toContain("rex:");
    expect(lines[1]).toContain("3,500");
    expect(lines[1]).toContain("2 calls");
    expect(lines[1]).toContain("hench:");
    expect(lines[1]).toContain("6,500");
    expect(lines[1]).toContain("1 runs");
  });

  it("shows all three packages when all have usage", () => {
    const usage: AggregateTokenUsage = {
      packages: {
        rex: { inputTokens: 3000, outputTokens: 500, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 2 },
        hench: { inputTokens: 5000, outputTokens: 1500, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
        sv: { inputTokens: 2000, outputTokens: 600, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 3 },
      },
      totalInputTokens: 10000,
      totalOutputTokens: 2600,
totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      totalCalls: 6,
    };

    const lines = formatAggregateTokenUsage(usage);

    expect(lines[0]).toContain("12,600 tokens");
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines[1]).toContain("sv:");
    expect(lines[1]).toContain("2,600");
    expect(lines[1]).toContain("3 calls");
    expect(lines[1]).toContain("rex:");
    expect(lines[1]).toContain("hench:");
  });

  it("omits packages with zero usage from breakdown", () => {
    const usage: AggregateTokenUsage = {
      packages: {
        rex: { inputTokens: 3000, outputTokens: 500, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 2 },
        hench: { ...EMPTY_PKG },
        sv: { ...EMPTY_PKG },
      },
      totalInputTokens: 3000,
      totalOutputTokens: 500,
totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      totalCalls: 2,
    };

    const lines = formatAggregateTokenUsage(usage);

    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines[1]).toContain("rex:");
    expect(lines[1]).not.toContain("hench:");
    expect(lines[1]).not.toContain("sv:");
  });

  it("shows only hench when rex and sv have no usage", () => {
    const usage: AggregateTokenUsage = {
      packages: {
        rex: { ...EMPTY_PKG },
        hench: { inputTokens: 10000, outputTokens: 3000, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 5 },
        sv: { ...EMPTY_PKG },
      },
      totalInputTokens: 10000,
      totalOutputTokens: 3000,
totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      totalCalls: 5,
    };

    const lines = formatAggregateTokenUsage(usage);

    expect(lines[1]).toContain("hench:");
    expect(lines[1]).not.toContain("rex:");
    expect(lines[1]).not.toContain("sv:");
  });

  it("shows only sv when rex and hench have no usage", () => {
    const usage: AggregateTokenUsage = {
      packages: {
        rex: { ...EMPTY_PKG },
        hench: { ...EMPTY_PKG },
        sv: { inputTokens: 4000, outputTokens: 1000, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 2 },
      },
      totalInputTokens: 4000,
      totalOutputTokens: 1000,
totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      totalCalls: 2,
    };

    const lines = formatAggregateTokenUsage(usage);

    expect(lines[1]).toContain("sv:");
    expect(lines[1]).not.toContain("rex:");
    expect(lines[1]).not.toContain("hench:");
  });
});

// ---------------------------------------------------------------------------
// estimateCost
// ---------------------------------------------------------------------------

describe("estimateCost", () => {
  const EMPTY_PKG = { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 0 };

  it("prices tokens that carry no model at the fallback rate", () => {
    const usage: AggregateTokenUsage = {
      packages: {
        rex: { ...EMPTY_PKG },
        hench: { inputTokens: 1000000, outputTokens: 1000000, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
        sv: { ...EMPTY_PKG },
      },
      totalInputTokens: 1000000,
      totalOutputTokens: 1000000,
totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      totalCalls: 1,
    };

    const cost = estimateCost(usage);

    // $2/1M input + $10/1M output = $12
    expect(cost.total).toBe("$12.00");
    expect(cost.inputCost).toBe(2);
    expect(cost.outputCost).toBe(10);
    expect(cost.totalRaw).toBe(12);
  });

  it("returns zero for empty usage", () => {
    const usage: AggregateTokenUsage = {
      packages: {
        rex: { ...EMPTY_PKG },
        hench: { ...EMPTY_PKG },
        sv: { ...EMPTY_PKG },
      },
      totalInputTokens: 0,
      totalOutputTokens: 0,
totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      totalCalls: 0,
    };

    const cost = estimateCost(usage);

    expect(cost.total).toBe("$0.00");
    expect(cost.totalRaw).toBe(0);
  });

  it("accepts custom pricing", () => {
    const usage: AggregateTokenUsage = {
      packages: {
        rex: { ...EMPTY_PKG },
        hench: { inputTokens: 1000000, outputTokens: 1000000, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
        sv: { ...EMPTY_PKG },
      },
      totalInputTokens: 1000000,
      totalOutputTokens: 1000000,
totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      totalCalls: 1,
    };

    // Opus pricing: $15/1M input, $75/1M output
    const cost = estimateCost(usage, {
      inputPerMillion: 15,
      outputPerMillion: 75,
      cacheWritePerMillion: 18.75,
      cacheReadPerMillion: 1.5,
    });

    expect(cost.total).toBe("$90.00");
    expect(cost.inputCost).toBe(15);
    expect(cost.outputCost).toBe(75);
  });

  it("handles fractional token counts", () => {
    const usage: AggregateTokenUsage = {
      packages: {
        rex: { inputTokens: 500, outputTokens: 100, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
        hench: { ...EMPTY_PKG },
        sv: { ...EMPTY_PKG },
      },
      totalInputTokens: 500,
      totalOutputTokens: 100,
totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      totalCalls: 1,
    };

    const cost = estimateCost(usage);

    // $2 * 500/1M = $0.001, $10 * 100/1M = $0.001
    expect(cost.total).toBe("$0.00");
    expect(cost.totalRaw).toBeCloseTo(0.002, 4);
  });
});

// ---------------------------------------------------------------------------
// estimateCost — per-model pricing
// ---------------------------------------------------------------------------

describe("estimateCost prices each model at its own rates", () => {
  const EMPTY_PKG = {
    inputTokens: 0,
    outputTokens: 0,
    cacheCreationTokens: 0,
    cacheReadTokens: 0,
    calls: 0,
  };

  /**
   * Build an aggregate whose totals are exactly the sum of its per-model
   * buckets — the fully-attributed case. Tests that need a residual perturb
   * the totals afterwards.
   */
  function usageForModels(
    byModel: Record<string, BillableTokens>,
  ): AggregateTokenUsage {
    const totals = { ...EMPTY_PKG };
    for (const counts of Object.values(byModel)) {
      totals.inputTokens += counts.inputTokens;
      totals.outputTokens += counts.outputTokens;
      totals.cacheCreationTokens += counts.cacheCreationTokens;
      totals.cacheReadTokens += counts.cacheReadTokens;
      totals.calls += 1;
    }
    return {
      packages: { rex: { ...EMPTY_PKG }, hench: { ...EMPTY_PKG }, sv: { ...EMPTY_PKG } },
      totalInputTokens: totals.inputTokens,
      totalOutputTokens: totals.outputTokens,
      totalCacheCreationTokens: totals.cacheCreationTokens,
      totalCacheReadTokens: totals.cacheReadTokens,
      totalCalls: totals.calls,
      byModel: structuredClone(byModel),
    };
  }

  const ONE_MILLION_EACH: BillableTokens = {
    inputTokens: 1_000_000,
    outputTokens: 1_000_000,
    cacheCreationTokens: 1_000_000,
    cacheReadTokens: 1_000_000,
  };

  it("prices an Opus run above the Sonnet-rate total for the same tokens", () => {
    // The regression this whole change exists for: `.n-dx.json` sets
    // llm.model=claude-opus-5, and every run was still quoted at Sonnet rates.
    const opus = estimateCost(usageForModels({ "claude-opus-5": ONE_MILLION_EACH }));
    const sonnet = estimateCost(usageForModels({ "claude-sonnet-5": ONE_MILLION_EACH }));

    expect(opus.totalRaw).toBeGreaterThan(sonnet.totalRaw);
    // Opus: 5 + 25 + 6.25 + 0.50 = $36.75. Sonnet: 2 + 10 + 2.50 + 0.20 = $14.70.
    expect(opus.total).toBe("$36.75");
    expect(sonnet.total).toBe("$14.70");
    expect(opus.byModel).toHaveLength(1);
    expect(opus.byModel[0]).toMatchObject({ model: "claude-opus-5", known: true });
    expect(opus.fullyAttributed).toBe(true);
  });

  it("prices a mixed-model history as the sum of its per-model parts", () => {
    const mixed = estimateCost(
      usageForModels({
        "claude-opus-5": ONE_MILLION_EACH,
        "claude-haiku-4-5": ONE_MILLION_EACH,
      }),
    );
    const opusOnly = estimateCost(usageForModels({ "claude-opus-5": ONE_MILLION_EACH }));
    const haikuOnly = estimateCost(usageForModels({ "claude-haiku-4-5": ONE_MILLION_EACH }));

    expect(mixed.totalRaw).toBeCloseTo(opusOnly.totalRaw + haikuOnly.totalRaw, 10);
    // Not the single-rate answer for either model.
    expect(mixed.totalRaw).not.toBeCloseTo(opusOnly.totalRaw * 2, 10);
    expect(mixed.byModel.map((l) => l.model)).toEqual(["claude-opus-5", "claude-haiku-4-5"]);
  });

  it("sorts the per-model lines most expensive first", () => {
    const cost = estimateCost(
      usageForModels({
        "claude-haiku-4-5": ONE_MILLION_EACH,
        "claude-opus-5": ONE_MILLION_EACH,
        "claude-sonnet-5": ONE_MILLION_EACH,
      }),
    );
    const totals = cost.byModel.map((l) => l.totalRaw);
    expect(totals).toEqual([...totals].sort((a, b) => b - a));
  });

  it("prices an unknown model id at a labelled fallback rather than zero", () => {
    const cost = estimateCost(usageForModels({ "some-unreleased-model": ONE_MILLION_EACH }));

    expect(cost.totalRaw).toBeGreaterThan(0);
    expect(cost.byModel).toHaveLength(1);
    expect(cost.byModel[0]).toMatchObject({
      model: "some-unreleased-model",
      pricedAs: "claude-sonnet-5-6",
      known: false,
    });
    // A guessed rate must never read as a measured one.
    expect(cost.fullyAttributed).toBe(false);
  });

  it("reports tokens with no model as a separate unattributed line", () => {
    // Sourcevision records no model, so its tokens reach the totals without
    // reaching any bucket. They must still be priced, and still be labelled.
    const usage = usageForModels({ "claude-opus-5": ONE_MILLION_EACH });
    usage.totalInputTokens += 1_000_000;

    const cost = estimateCost(usage);
    const residual = cost.byModel.find((l) => l.unattributed);

    expect(residual).toBeDefined();
    expect(residual!.tokens).toBe(1_000_000);
    expect(residual!.pricedAs).toBe("claude-sonnet-5-6");
    expect(residual!.totalRaw).toBeCloseTo(2, 10); // 1M input at Sonnet 5.6's $2
    expect(cost.fullyAttributed).toBe(false);
  });

  it("does not refund tokens when per-turn records overshoot the run total", () => {
    // Turn records can sum above the run-level total. A negative residual
    // would subtract cost for tokens that were genuinely billed.
    const usage = usageForModels({ "claude-opus-5": ONE_MILLION_EACH });
    usage.totalInputTokens = 0;

    const cost = estimateCost(usage);
    expect(cost.byModel.some((l) => l.unattributed)).toBe(false);
    expect(cost.totalRaw).toBeGreaterThan(0);
  });

  it("prices unattributed cache writes with their own 1-hour share only", () => {
    // Opus holds 600K of the 1M 1-hour writes; the residual holds the other
    // 400K among its 1M writes. Sonnet 5.6 input is $2: $2.50 and $4 per M.
    const usage = usageForModels({ "claude-opus-5": { ...ONE_MILLION_EACH, cacheCreation1hTokens: 600_000 } });
    usage.totalCacheCreationTokens += 1_000_000;
    usage.totalCacheCreation1hTokens = 1_000_000;

    const cost = estimateCost(usage);
    const residual = cost.byModel.find((l) => l.unattributed)!;
    const opus = cost.byModel.find((l) => l.model === "claude-opus-5")!;

    expect(residual.tokens).toBe(1_000_000);
    expect(residual.totalRaw).toBeCloseTo(0.6 * 2.5 + 0.4 * 4, 10);
    expect(opus.totalRaw).toBeCloseTo(5 + 25 + 0.4 * 6.25 + 0.6 * 10 + 0.5, 10);

    // All of the share attributed: the leftover writes keep the 5-minute price.
    usage.totalCacheCreation1hTokens = 600_000;
    expect(estimateCost(usage).byModel.find((l) => l.unattributed)!.totalRaw).toBeCloseTo(2.5, 10);
  });

  it("keeps the 1-hour share from the rex log and the sourcevision manifest", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rex-1h-share-"));
    try {
      mkdirSync(join(dir, ".sourcevision"));
      const tokens = { calls: 1, inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 1_000_000 };
      const read = async (share: object) => {
        const data = { ...tokens, vendor: "claude", model: "claude-opus-5", ...share };
        writeFileSync(join(dir, ".sourcevision", "manifest.json"), JSON.stringify({ analyzedAt: "2026-02-02T00:00:00.000Z", tokenUsage: data }));
        return aggregateTokenUsage(
          [{ timestamp: "2026-02-01T00:00:00.000Z", event: "analyze_token_usage", detail: JSON.stringify(data) }],
          dir,
        );
      };
      const split = await read({ cacheCreation1hInputTokens: 1_000_000 });
      const plain = await read({});

      expect(split.totalCacheCreation1hTokens).toBe(2_000_000);
      expect(estimateCost(split).totalRaw).toBeCloseTo(20, 10);
      expect(plain).not.toHaveProperty("totalCacheCreation1hTokens");
      expect(estimateCost(plain).totalRaw).toBeCloseTo(12.5, 10);
      expect(split.totalCacheCreationTokens).toBe(plain.totalCacheCreationTokens);
      expect(checkBudget(split, { tokens: 1_000_000 })).toEqual(checkBudget(plain, { tokens: 1_000_000 }));
      expect(formatAggregateTokenUsage(split)).toEqual(formatAggregateTokenUsage(plain));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("still honours an explicit single-rate override", () => {
    // The escape hatch for what-if comparisons: one rate over everything,
    // regardless of which models actually spent the tokens.
    const usage = usageForModels({ "claude-opus-5": ONE_MILLION_EACH });
    const cost = estimateCost(usage, {
      inputPerMillion: 1,
      outputPerMillion: 1,
      cacheWritePerMillion: 1,
      cacheReadPerMillion: 1,
    });

    expect(cost.totalRaw).toBe(4);
    expect(cost.byModel).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// extractRexTokenEvents
// ---------------------------------------------------------------------------

describe("extractRexTokenEvents", () => {
  it("counts malformed string token fields as zero in headline and command totals", () => {
    const entries = [{
      timestamp: "2026-01-15T10:00:00.000Z", event: "analyze_token_usage",
      detail: JSON.stringify({ inputTokens: "100", outputTokens: "20", cacheCreationInputTokens: "3", cacheReadInputTokens: "4", calls: "1" }),
    }];
    const events = extractRexTokenEvents(entries);
    expect(events[0]).toMatchObject({ inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 0 });
    expect(extractRexTokenUsage(entries)).toMatchObject({ inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 });
    expect(groupByCommand(events)[0]).toMatchObject({ inputTokens: 0, outputTokens: 0 });
  });

  it("returns token events from analyze_token_usage entries with vendor/model", () => {
    const entries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-15T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({
          calls: 2,
          inputTokens: 3000,
          outputTokens: 500,
          vendor: "claude",
          model: "claude-sonnet-4-6",
        }),
      },
    ];

    const events = extractRexTokenEvents(entries);

    expect(events).toHaveLength(1);
    expect(events[0].command).toBe("analyze");
    expect(events[0].package).toBe("rex");
    expect(events[0].inputTokens).toBe(3000);
    expect(events[0].outputTokens).toBe(500);
    expect(events[0].calls).toBe(2);
    expect(events[0].vendor).toBe("claude");
    expect(events[0].model).toBe("claude-sonnet-4-6");
  });

  it("maps smart_add_token_usage events to smart-add command", () => {
    const entries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-15T10:00:00.000Z",
        event: "smart_add_token_usage",
        detail: JSON.stringify({ calls: 1, inputTokens: 1000, outputTokens: 200 }),
      },
    ];

    const events = extractRexTokenEvents(entries);

    expect(events).toHaveLength(1);
    expect(events[0].command).toBe("smart-add");
    expect(events[0].package).toBe("rex");
    expect(events[0].vendor).toBe("unknown");
    expect(events[0].model).toBe("unknown");
  });

  it("uses unknown fallback when metadata is missing or empty", () => {
    const entries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-15T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({
          calls: 1,
          inputTokens: 500,
          outputTokens: 100,
          vendor: " ",
        }),
      },
    ];

    const events = extractRexTokenEvents(entries);

    expect(events).toHaveLength(1);
    expect(events[0].vendor).toBe("unknown");
    expect(events[0].model).toBe("unknown");
  });

  it("ignores non-token events", () => {
    const entries: TokenUsageLogEntry[] = [
      { timestamp: "2026-01-15T10:00:00.000Z", event: "task_completed", detail: "done" },
      {
        timestamp: "2026-01-15T11:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 1, inputTokens: 500, outputTokens: 100 }),
      },
    ];

    const events = extractRexTokenEvents(entries);

    expect(events).toHaveLength(1);
    expect(events[0].command).toBe("analyze");
  });

  it("applies time filter", () => {
    const entries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-10T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 1, inputTokens: 1000, outputTokens: 200 }),
      },
      {
        timestamp: "2026-01-20T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 1, inputTokens: 2000, outputTokens: 400 }),
      },
    ];

    const events = extractRexTokenEvents(entries, { since: "2026-01-15T00:00:00.000Z" });

    expect(events).toHaveLength(1);
    expect(events[0].inputTokens).toBe(2000);
  });

  it("returns empty array for empty log", () => {
    expect(extractRexTokenEvents([])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// extractHenchTokenEvents
// ---------------------------------------------------------------------------

describe("extractHenchTokenEvents", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "rex-hench-events-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true });
  });

  function writeRun(id: string, run: Record<string, unknown>): void {
    mkdirSync(join(tmp, ".hench", "runs"), { recursive: true });
    writeFileSync(join(tmp, ".hench", "runs", `${id}.json`), JSON.stringify(run));
  }

  it("returns token events from hench run files", async () => {
    writeRun("run-001", {
      id: "run-001",
      startedAt: "2026-01-15T10:00:00.000Z",
      tokenUsage: { input: 5000, output: 1500 },
    });

    const events = await extractHenchTokenEvents(tmp);

    expect(events).toHaveLength(1);
    expect(events[0].command).toBe("run");
    expect(events[0].package).toBe("hench");
    expect(events[0].inputTokens).toBe(5000);
    expect(events[0].outputTokens).toBe(1500);
    expect(events[0].calls).toBe(1);
  });

  it("returns multiple events from multiple run files", async () => {
    writeRun("run-001", {
      startedAt: "2026-01-15T10:00:00.000Z",
      tokenUsage: { input: 3000, output: 1000 },
    });
    writeRun("run-002", {
      startedAt: "2026-01-16T10:00:00.000Z",
      tokenUsage: { input: 4000, output: 1200 },
    });

    const events = await extractHenchTokenEvents(tmp);

    expect(events).toHaveLength(2);
  });

  it("emits per-turn events with vendor/model when available", async () => {
    writeRun("run-001", {
      startedAt: "2026-01-15T10:00:00.000Z",
      model: "fallback-model",
      tokenUsage: { input: 7000, output: 2200 },
      turnTokenUsage: [
        { turn: 1, input: 3000, output: 1000, vendor: "claude", model: "claude-sonnet-4-6" },
        { turn: 1, input: 4000, output: 1200, vendor: "codex" },
      ],
    });

    const events = await extractHenchTokenEvents(tmp);

    expect(events).toHaveLength(2);
    expect(events[0].inputTokens).toBe(3000);
    expect(events[0].vendor).toBe("claude");
    expect(events[0].model).toBe("claude-sonnet-4-6");
    expect(events[1].inputTokens).toBe(4000);
    expect(events[1].vendor).toBe("codex");
    expect(events[1].model).toBe("fallback-model");
  });

  it("returns empty array when no .hench/runs exists", async () => {
    const events = await extractHenchTokenEvents(tmp);
    expect(events).toEqual([]);
  });

  it("applies time filter", async () => {
    writeRun("run-001", {
      startedAt: "2026-01-10T10:00:00.000Z",
      tokenUsage: { input: 1000, output: 200 },
    });
    writeRun("run-002", {
      startedAt: "2026-01-20T10:00:00.000Z",
      tokenUsage: { input: 2000, output: 400 },
    });

    const events = await extractHenchTokenEvents(tmp, { since: "2026-01-15T00:00:00.000Z" });

    expect(events).toHaveLength(1);
    expect(events[0].inputTokens).toBe(2000);
  });
});

// ---------------------------------------------------------------------------
// extractSvTokenEvents
// ---------------------------------------------------------------------------

describe("extractSvTokenEvents", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "rex-sv-events-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true });
  });

  function writeManifest(manifest: Record<string, unknown>): void {
    mkdirSync(join(tmp, ".sourcevision"), { recursive: true });
    writeFileSync(join(tmp, ".sourcevision", "manifest.json"), JSON.stringify(manifest));
  }

  it("returns token event from sourcevision manifest", async () => {
    writeManifest({
      analyzedAt: "2026-01-15T10:00:00.000Z",
      tokenUsage: { calls: 3, inputTokens: 2000, outputTokens: 600 },
    });

    const events = await extractSvTokenEvents(tmp);

    expect(events).toHaveLength(1);
    expect(events[0].command).toBe("analyze");
    expect(events[0].package).toBe("sv");
    expect(events[0].inputTokens).toBe(2000);
    expect(events[0].calls).toBe(3);
  });

  it("returns empty array when no manifest exists", async () => {
    const events = await extractSvTokenEvents(tmp);
    expect(events).toEqual([]);
  });

  it("applies time filter", async () => {
    writeManifest({
      analyzedAt: "2026-01-10T10:00:00.000Z",
      tokenUsage: { calls: 2, inputTokens: 1000, outputTokens: 300 },
    });

    const events = await extractSvTokenEvents(tmp, { since: "2026-01-15T00:00:00.000Z" });
    expect(events).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// collectTokenEvents
// ---------------------------------------------------------------------------

describe("collectTokenEvents", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "rex-collect-events-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true });
  });

  function writeRun(id: string, run: Record<string, unknown>): void {
    mkdirSync(join(tmp, ".hench", "runs"), { recursive: true });
    writeFileSync(join(tmp, ".hench", "runs", `${id}.json`), JSON.stringify(run));
  }

  function writeSvManifest(manifest: Record<string, unknown>): void {
    mkdirSync(join(tmp, ".sourcevision"), { recursive: true });
    writeFileSync(join(tmp, ".sourcevision", "manifest.json"), JSON.stringify(manifest));
  }

  it("collects events from all packages sorted by timestamp", async () => {
    const logEntries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-15T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 2, inputTokens: 3000, outputTokens: 500 }),
      },
    ];
    writeRun("run-001", {
      startedAt: "2026-01-14T10:00:00.000Z",
      tokenUsage: { input: 5000, output: 1500 },
    });
    writeSvManifest({
      analyzedAt: "2026-01-16T10:00:00.000Z",
      tokenUsage: { calls: 1, inputTokens: 2000, outputTokens: 600 },
    });

    const events = await collectTokenEvents(logEntries, tmp);

    expect(events).toHaveLength(3);
    // Should be sorted by timestamp
    expect(events[0].package).toBe("hench");
    expect(events[1].package).toBe("rex");
    expect(events[2].package).toBe("sv");
  });

  it("returns empty array when no data exists", async () => {
    const events = await collectTokenEvents([], tmp);
    expect(events).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// groupByCommand
// ---------------------------------------------------------------------------

describe("groupByCommand", () => {
  it("groups events by package:command", () => {
    const events: TokenEvent[] = [
      { timestamp: "2026-01-15T10:00:00.000Z", command: "analyze", package: "rex", inputTokens: 3000, outputTokens: 500, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 2 },
      { timestamp: "2026-01-16T10:00:00.000Z", command: "run", package: "hench", inputTokens: 5000, outputTokens: 1500, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
      { timestamp: "2026-01-17T10:00:00.000Z", command: "analyze", package: "rex", inputTokens: 2000, outputTokens: 300, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
    ];

    const commands = groupByCommand(events);

    expect(commands).toHaveLength(2);
    // Sorted by total tokens descending
    const hench = commands.find((c) => c.package === "hench");
    const rex = commands.find((c) => c.package === "rex");
    expect(hench?.inputTokens).toBe(5000);
    expect(hench?.outputTokens).toBe(1500);
    expect(hench?.calls).toBe(1);
    expect(rex?.inputTokens).toBe(5000);
    expect(rex?.outputTokens).toBe(800);
    expect(rex?.calls).toBe(3);
  });

  it("returns empty array for no events", () => {
    expect(groupByCommand([])).toEqual([]);
  });

  it("sorts by total tokens descending", () => {
    const events: TokenEvent[] = [
      { timestamp: "2026-01-15T10:00:00.000Z", command: "analyze", package: "sv", inputTokens: 100, outputTokens: 50, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
      { timestamp: "2026-01-16T10:00:00.000Z", command: "run", package: "hench", inputTokens: 50000, outputTokens: 10000, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 5 },
      { timestamp: "2026-01-17T10:00:00.000Z", command: "analyze", package: "rex", inputTokens: 500, outputTokens: 200, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 2 },
    ];

    const commands = groupByCommand(events);

    expect(commands[0].package).toBe("hench");
    expect(commands[1].package).toBe("rex");
    expect(commands[2].package).toBe("sv");
  });
});

// ---------------------------------------------------------------------------
// Hench run counting across surfaces (WM2052)
// ---------------------------------------------------------------------------

describe("hench run counting stays consistent across surfaces", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "rex-run-count-"));
    mkdirSync(join(tmp, ".hench", "runs"), { recursive: true });
    // 10 runs of 20 turns each — the shape that used to print "200 runs" in
    // the By-command breakdown against "10 runs" on the By-package line.
    for (let i = 0; i < 10; i++) {
      const turns = Array.from({ length: 20 }, (_, t) => ({
        turn: t + 1,
        input: 100,
        output: 10,
        model: "claude-sonnet-5",
      }));
      const id = `run-${String(i).padStart(3, "0")}`;
      writeFileSync(
        join(tmp, ".hench", "runs", `${id}.json`),
        JSON.stringify({
          id,
          startedAt: `2026-01-${String(10 + i).padStart(2, "0")}T10:00:00.000Z`,
          tokenUsage: { input: 2000, output: 200 },
          turnTokenUsage: turns,
        }),
      );
    }
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true });
  });

  it("reports 10 runs and 200 calls on the package rollup", async () => {
    const usage = await extractHenchTokenUsage(tmp);

    expect(usage.runs).toBe(10);
    expect(usage.calls).toBe(200);
  });

  it("reports the same 10 runs per hench command", async () => {
    const events = await extractHenchTokenEvents(tmp);
    const commands = groupByCommand(events);
    const henchRun = commands.find((c) => c.package === "hench" && c.command === "run");

    expect(henchRun?.runs).toBe(10);
    expect(henchRun?.calls).toBe(200);
  });

  it("period buckets agree with the package rollup on both counts", async () => {
    const events = await extractHenchTokenEvents(tmp);
    // All ten runs fall in January, so one month bucket must hold them all.
    const buckets = groupByTimePeriod(events, "month");

    expect(buckets).toHaveLength(1);
    const hench = buckets[0].usage.packages.hench;
    expect(hench.runs).toBe(10);
    expect(hench.calls).toBe(200);
  });

  it("counts a run once even when its turns split across groupers", async () => {
    const events = await extractHenchTokenEvents(tmp);

    // Every event from the same file carries the same runId.
    const ids = new Set(events.map((e) => e.runId));
    expect(events).toHaveLength(200);
    expect(ids.size).toBe(10);
  });

  it("rex and sv usage carries no run count", async () => {
    const logEntries: TokenUsageLogEntry[] = [
      {
        timestamp: "2026-01-15T10:00:00.000Z",
        event: "analyze_token_usage",
        detail: JSON.stringify({ calls: 2, inputTokens: 100, outputTokens: 10 }),
      },
    ];

    expect(extractRexTokenUsage(logEntries).runs).toBeUndefined();
    const commands = groupByCommand(extractRexTokenEvents(logEntries));
    expect(commands[0].runs).toBeUndefined();
  });

  it("formats the hench package line with the run count, not the turn count", async () => {
    const usage = await aggregateTokenUsage([], tmp);
    const lines = formatAggregateTokenUsage(usage);

    expect(lines[1]).toContain("10 runs");
    expect(lines[1]).not.toContain("200 runs");
  });
});

// ---------------------------------------------------------------------------
// periodKey
// ---------------------------------------------------------------------------

describe("periodKey", () => {
  it("returns date for day period", () => {
    expect(periodKey("2026-01-15T10:00:00.000Z", "day")).toBe("2026-01-15");
  });

  it("returns year-month for month period", () => {
    expect(periodKey("2026-01-15T10:00:00.000Z", "month")).toBe("2026-01");
  });

  it("returns ISO week for week period", () => {
    // 2026-01-15 is a Thursday in ISO week 3
    expect(periodKey("2026-01-15T10:00:00.000Z", "week")).toBe("2026-W03");
  });

  it("handles year boundaries for week period", () => {
    // 2026-01-01 is a Thursday in ISO week 1
    expect(periodKey("2026-01-01T10:00:00.000Z", "week")).toBe("2026-W01");
  });

  it("handles different months for day period", () => {
    expect(periodKey("2026-12-31T23:59:59.000Z", "day")).toBe("2026-12-31");
  });
});

// ---------------------------------------------------------------------------
// groupByTimePeriod
// ---------------------------------------------------------------------------

describe("groupByTimePeriod", () => {
  it("groups events by day", () => {
    const events: TokenEvent[] = [
      { timestamp: "2026-01-15T08:00:00.000Z", command: "analyze", package: "rex", inputTokens: 1000, outputTokens: 200, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
      { timestamp: "2026-01-15T14:00:00.000Z", command: "run", package: "hench", inputTokens: 3000, outputTokens: 500, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
      { timestamp: "2026-01-16T10:00:00.000Z", command: "analyze", package: "rex", inputTokens: 2000, outputTokens: 400, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
    ];

    const buckets = groupByTimePeriod(events, "day");

    expect(buckets).toHaveLength(2);
    expect(buckets[0].period).toBe("2026-01-15");
    expect(buckets[0].usage.totalInputTokens).toBe(4000);
    expect(buckets[0].usage.totalOutputTokens).toBe(700);
    expect(buckets[1].period).toBe("2026-01-16");
    expect(buckets[1].usage.totalInputTokens).toBe(2000);
  });

  it("groups events by month", () => {
    const events: TokenEvent[] = [
      { timestamp: "2026-01-15T10:00:00.000Z", command: "analyze", package: "rex", inputTokens: 1000, outputTokens: 200, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
      { timestamp: "2026-02-10T10:00:00.000Z", command: "run", package: "hench", inputTokens: 5000, outputTokens: 1000, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
      { timestamp: "2026-02-20T10:00:00.000Z", command: "analyze", package: "rex", inputTokens: 2000, outputTokens: 400, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
    ];

    const buckets = groupByTimePeriod(events, "month");

    expect(buckets).toHaveLength(2);
    expect(buckets[0].period).toBe("2026-01");
    expect(buckets[0].usage.totalInputTokens).toBe(1000);
    expect(buckets[1].period).toBe("2026-02");
    expect(buckets[1].usage.totalInputTokens).toBe(7000);
  });

  it("groups events by week", () => {
    const events: TokenEvent[] = [
      { timestamp: "2026-01-12T10:00:00.000Z", command: "analyze", package: "rex", inputTokens: 1000, outputTokens: 200, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
      { timestamp: "2026-01-14T10:00:00.000Z", command: "run", package: "hench", inputTokens: 3000, outputTokens: 500, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
      { timestamp: "2026-01-20T10:00:00.000Z", command: "analyze", package: "rex", inputTokens: 2000, outputTokens: 400, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
    ];

    const buckets = groupByTimePeriod(events, "week");

    expect(buckets).toHaveLength(2);
    // Jan 12 and Jan 14 should be in the same week
    expect(buckets[0].usage.totalInputTokens).toBe(4000);
    // Jan 20 is a different week
    expect(buckets[1].usage.totalInputTokens).toBe(2000);
  });

  it("sorts buckets by period ascending", () => {
    const events: TokenEvent[] = [
      { timestamp: "2026-03-01T10:00:00.000Z", command: "run", package: "hench", inputTokens: 3000, outputTokens: 500, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
      { timestamp: "2026-01-01T10:00:00.000Z", command: "analyze", package: "rex", inputTokens: 1000, outputTokens: 200, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
    ];

    const buckets = groupByTimePeriod(events, "month");

    expect(buckets[0].period).toBe("2026-01");
    expect(buckets[1].period).toBe("2026-03");
  });

  it("includes cost estimation per bucket", () => {
    const events: TokenEvent[] = [
      { timestamp: "2026-01-15T10:00:00.000Z", command: "run", package: "hench", inputTokens: 1000000, outputTokens: 1000000, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
    ];

    const buckets = groupByTimePeriod(events, "day");

    expect(buckets).toHaveLength(1);
    expect(buckets[0].estimatedCost.total).toBe("$12.00");
  });

  it("preserves per-package breakdown in buckets", () => {
    const events: TokenEvent[] = [
      { timestamp: "2026-01-15T10:00:00.000Z", command: "analyze", package: "rex", inputTokens: 1000, outputTokens: 200, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
      { timestamp: "2026-01-15T14:00:00.000Z", command: "run", package: "hench", inputTokens: 3000, outputTokens: 500, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 1 },
    ];

    const buckets = groupByTimePeriod(events, "day");

    expect(buckets).toHaveLength(1);
    expect(buckets[0].usage.packages.rex.inputTokens).toBe(1000);
    expect(buckets[0].usage.packages.hench.inputTokens).toBe(3000);
    expect(buckets[0].usage.packages.sv.inputTokens).toBe(0);
  });

  it("returns empty array for no events", () => {
    expect(groupByTimePeriod([], "day")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// checkBudget
// ---------------------------------------------------------------------------

describe("checkBudget", () => {
  const EMPTY_PKG = { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 0 };

  function makeUsage(input: number, output: number): AggregateTokenUsage {
    return {
      packages: {
        rex: { ...EMPTY_PKG },
        hench: {
          inputTokens: input,
          outputTokens: output,
          cacheCreationTokens: 0,
          cacheReadTokens: 0,
          calls: 1,
        },
        sv: { ...EMPTY_PKG },
      },
      totalInputTokens: input,
      totalOutputTokens: output,
      totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      totalCalls: 1,
    };
  }

  it("returns ok when no budget is configured", () => {
    const result = checkBudget(makeUsage(10000, 5000), {});

    expect(result.severity).toBe("ok");
    expect(result.warnings).toHaveLength(0);
    expect(result.tokens).toBeUndefined();
    expect(result.cost).toBeUndefined();
  });

  it("returns ok when usage is below token budget", () => {
    const result = checkBudget(makeUsage(5000, 2000), { tokens: 100000 });

    expect(result.severity).toBe("ok");
    expect(result.warnings).toHaveLength(0);
    expect(result.tokens).toBeDefined();
    expect(result.tokens!.used).toBe(7000);
    expect(result.tokens!.budget).toBe(100000);
    expect(result.tokens!.percent).toBeCloseTo(7, 1);
    expect(result.tokens!.severity).toBe("ok");
  });

  it("returns warning when usage exceeds warnAt threshold", () => {
    // 85000 tokens used of 100000 = 85%, default warnAt = 80
    const result = checkBudget(makeUsage(60000, 25000), { tokens: 100000 });

    expect(result.severity).toBe("warning");
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("Approaching token budget");
    expect(result.warnings[0]).toContain("85%");
    expect(result.tokens!.severity).toBe("warning");
  });

  it("returns exceeded when usage meets or exceeds token budget", () => {
    // 100000 tokens used of 100000 = 100%
    const result = checkBudget(makeUsage(70000, 30000), { tokens: 100000 });

    expect(result.severity).toBe("exceeded");
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("Token budget exceeded");
    expect(result.warnings[0]).toContain("100%");
    expect(result.tokens!.severity).toBe("exceeded");
  });

  it("returns exceeded when usage is over token budget", () => {
    const result = checkBudget(makeUsage(80000, 40000), { tokens: 100000 });

    expect(result.severity).toBe("exceeded");
    expect(result.tokens!.used).toBe(120000);
    expect(result.tokens!.percent).toBe(120);
  });

  it("respects custom warnAt threshold", () => {
    // 50000 tokens of 100000 = 50%, warnAt = 50 means this IS a warning
    const result = checkBudget(makeUsage(30000, 20000), { tokens: 100000, warnAt: 50 });

    expect(result.severity).toBe("warning");
    expect(result.warnings).toHaveLength(1);
  });

  it("checks cost budget", () => {
    // 1M input + 1M output @ Sonnet 5.5 pricing = $2 + $10 = $12
    const result = checkBudget(makeUsage(1000000, 1000000), { cost: 12.5 });

    expect(result.severity).toBe("warning"); // $12 of $12.50 = 96%
    expect(result.cost).toBeDefined();
    expect(result.cost!.used).toBe(12);
    expect(result.cost!.budget).toBe(12.5);
    expect(result.cost!.percent).toBe(96);
    expect(result.cost!.severity).toBe("warning");
    expect(result.warnings[0]).toContain("Approaching cost budget");
  });

  it("returns exceeded when cost exceeds budget", () => {
    // 1M input + 1M output = $12, budget $10
    const result = checkBudget(makeUsage(1000000, 1000000), { cost: 10 });

    expect(result.severity).toBe("exceeded");
    expect(result.cost!.severity).toBe("exceeded");
    expect(result.warnings[0]).toContain("Cost budget exceeded");
  });

  it("returns ok when cost is below budget", () => {
    // 500 input + 100 output = $0.002, budget $10
    const result = checkBudget(makeUsage(500, 100), { cost: 10 });

    expect(result.severity).toBe("ok");
    expect(result.cost!.severity).toBe("ok");
    expect(result.warnings).toHaveLength(0);
  });

  it("checks both token and cost budgets simultaneously", () => {
    // 90000 tokens used of 100000 = 90% (warning)
    // $0.42 of $10 cost (ok)
    const result = checkBudget(makeUsage(60000, 30000), {
      tokens: 100000,
      cost: 10,
    });

    expect(result.severity).toBe("warning");
    expect(result.tokens!.severity).toBe("warning");
    expect(result.cost!.severity).toBe("ok");
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("token budget");
  });

  it("exceeded takes precedence over warning", () => {
    // Token: 120% (exceeded), Cost: 90% (warning)
    const result = checkBudget(makeUsage(80000, 40000), {
      tokens: 100000,
      cost: 100, // large cost budget so it's only warning/ok
    });

    expect(result.severity).toBe("exceeded");
  });

  it("treats zero token budget as unlimited", () => {
    const result = checkBudget(makeUsage(1000000, 1000000), { tokens: 0 });

    expect(result.severity).toBe("ok");
    expect(result.tokens).toBeUndefined();
  });

  it("treats zero cost budget as unlimited", () => {
    const result = checkBudget(makeUsage(1000000, 1000000), { cost: 0 });

    expect(result.severity).toBe("ok");
    expect(result.cost).toBeUndefined();
  });

  it("treats negative budgets as unlimited", () => {
    const result = checkBudget(makeUsage(1000000, 1000000), {
      tokens: -1,
      cost: -5,
    });

    expect(result.severity).toBe("ok");
    expect(result.tokens).toBeUndefined();
    expect(result.cost).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// formatBudgetWarnings
// ---------------------------------------------------------------------------

describe("formatBudgetWarnings", () => {
  it("returns empty array for ok severity", () => {
    const lines = formatBudgetWarnings({
      severity: "ok",
      warnings: [],
    });

    expect(lines).toEqual([]);
  });

  it("formats warning severity with header", () => {
    const lines = formatBudgetWarnings({
      severity: "warning",
      warnings: ["Approaching token budget: 85,000 of 100,000 tokens used (85%)"],
    });

    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("Budget warning");
    expect(lines[1]).toContain("Approaching token budget");
  });

  it("formats exceeded severity with header", () => {
    const lines = formatBudgetWarnings({
      severity: "exceeded",
      warnings: ["Token budget exceeded: 120,000 of 100,000 tokens used (120%)"],
    });

    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("BUDGET EXCEEDED");
    expect(lines[1]).toContain("Token budget exceeded");
  });

  it("formats multiple warnings", () => {
    const lines = formatBudgetWarnings({
      severity: "exceeded",
      warnings: [
        "Token budget exceeded: 120,000 of 100,000 tokens used (120%)",
        "Cost budget exceeded: $25.00 of $20.00 used (125%)",
      ],
    });

    expect(lines).toHaveLength(3); // header + 2 warnings
    expect(lines[0]).toContain("BUDGET EXCEEDED");
    expect(lines[1]).toContain("Token budget exceeded");
    expect(lines[2]).toContain("Cost budget exceeded");
  });
});
