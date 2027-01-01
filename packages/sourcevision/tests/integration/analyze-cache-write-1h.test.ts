/** The 1-hour share of cache writes survives the manifest's write and read, and is absent when zero. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { finalizeTokenUsage } from "../../src/cli/commands/analyze.js";
import type { AnalyzeContext } from "../../src/cli/commands/analyze-phases.js";
import { readManifest } from "../../src/analyzers/manifest.js";
import { priceRunLedger, recordLLMCall, startRunLedger } from "../../src/analyzers/run-ledger.js";

let project: string;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sv-cache-1h-"));
  startRunLedger("fast");
});

afterEach(() => rmSync(project, { recursive: true, force: true }));

function analyzeWith(share: object): ReturnType<typeof readManifest> {
  recordLLMCall({ taskClass: "a", vendor: "claude", model: "claude-haiku-4-5",
    tokenUsage: { input: 10, output: 5, cacheCreationInput: 1_000_000, ...share }, durationMs: 1 });
  const ctx = {
    absDir: project,
    svDir: join(project, ".sourcevision"),
    tokenUsage: { calls: 0, inputTokens: 0, outputTokens: 0 },
  } as AnalyzeContext;
  finalizeTokenUsage(ctx, {});
  return readManifest(project);
}

describe("a manifest's 1-hour cache writes", () => {
  it("keeps the share and is priced with it", () => {
    const manifest = analyzeWith({ cacheCreation1hInput: 1_000_000 });
    expect(manifest.tokenUsage).toMatchObject({ cacheCreationInputTokens: 1_000_000, cacheCreation1hInputTokens: 1_000_000 });
    expect(manifest.lastAnalysis?.llm.costUsd).toBeCloseTo(2 + 0.00001 + 0.000025, 8);
    expect(priceRunLedger(manifest.lastAnalysis!)).toBe(manifest.lastAnalysis?.llm.costUsd);
  });

  it("omits it when no call reported one", () => {
    const manifest = analyzeWith({});
    expect(manifest.tokenUsage).not.toHaveProperty("cacheCreation1hInputTokens");
    expect(manifest.lastAnalysis?.llm.costUsd).toBeCloseTo(1.25 + 0.00001 + 0.000025, 8);
  });
});
