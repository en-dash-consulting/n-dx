/**
 * GET /api/live/analyze and POST /api/live/analyze/stop.
 *
 * The progress file is written by hand, the way the analyzing process writes
 * it, so the route is exercised for a run this server never started — the
 * terminal case, which has no slot, no stdout and only a pid to stop by.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { ServerContext } from "../../src/server/types.js";
import {
  buildLiveAnalyzeSnapshot,
  clearLiveAnalyzeCaches,
  handleLiveAnalyzeRoute,
  priceAnalyzeUsage,
  slotOutputIsCurrent,
  type LiveAnalyzeSnapshot,
} from "../../src/server/routes-live-analyze.js";
import { readAnalyzeProgress, analyzeProgressPath } from "../../src/server/domain-gateway.js";
import type { LiveSources } from "../../src/server/routes-live.js";
import { startRouteTestServer, type RouteTestServer } from "../helpers/server-route-test-support.js";
import { removeTempDir } from "../helpers/temp-dir.js";

// Early enough that files the test writes "now" count as written by this run,
// whatever the clock says: derived from it, not a fixed date.
const START_MS = Date.now() - 600_000;
const at = (offsetMs: number): string => new Date(START_MS + offsetMs).toISOString();
const STARTED = at(0);
const ANALYZE_COMMAND = "node /repo/packages/sourcevision/dist/cli/index.js analyze --full .";

let root: string;
let svDir: string;
let ctx: ServerContext;
let sources: LiveSources;
let server: RouteTestServer | null = null;
let child: ChildProcess | null = null;

function writeJson(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
}

function writeProgress(over: Record<string, unknown> = {}): void {
  writeJson(analyzeProgressPath(svDir), {
    version: 1,
    pid: process.pid,
    status: "running",
    mode: "generative",
    scope: null,
    startedAt: STARTED,
    updatedAt: new Date().toISOString(),
    command: "sv analyze --full",
    phase: { index: 2, name: "imports", total: 6 },
    phases: [
      { index: 1, name: "inventory", startedAt: STARTED, endedAt: at(20_000), durationMs: 20_000, outcome: "ok" },
      { index: 2, name: "imports", startedAt: at(20_000) },
    ],
    pass: null,
    batch: null,
    judgmentCache: { hits: 0, misses: 0 },
    llm: { calls: 0, inputTokens: 0, outputTokens: 0, durationMs: 0, byTaskClass: {} },
    ...over,
  });
}

/** What `priceAnalyzeUsage` charges for one claude-opus-5 task class that used only the cache. */
function priceOpus5Cache(cache: object): number {
  const none = { calls: 1, inputTokens: 0, outputTokens: 0, durationMs: 1 };
  writeProgress({ llm: { ...none, byTaskClass: { enrich: { ...none, vendor: "claude", model: "claude-opus-5", ...cache } } } });
  return priceAnalyzeUsage(readAnalyzeProgress(svDir));
}

beforeEach(() => {
  root =realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-live-analyze-")));
  svDir = join(root, ".sourcevision");
  mkdirSync(svDir, { recursive: true });
  ctx = { projectDir: root, svDir, rexDir: join(root, ".rex"), dev: false, workspace: "main" };
  sources = {
    listWorkspaces: () => [{ key: "main", path: root, branch: "feat/x", isAnchor: true }],
    memoryFloorBytes: () => 1,
    // Progress files here record this test process's pid; stand it in for an analyze.
    processCommandLine: () => ANALYZE_COMMAND,
  };
  clearLiveAnalyzeCaches();
});

afterEach(async () => {
  child?.kill("SIGKILL");
  child = null;
  await server?.close();
  server = null;
  await removeTempDir(root);
});

describe("GET /api/live/analyze", () => {
  it("answers an empty worktree with no progress and no history", () => {
    const snapshot = buildLiveAnalyzeSnapshot(ctx, sources);
    expect(snapshot.progress).toBeNull();
    expect(snapshot.startedFrom).toBeNull();
    expect(snapshot.output).toEqual({ available: false, lines: [] });
    expect(snapshot.modules).toEqual([]);
    expect(snapshot.recent).toEqual([]);
    expect(snapshot.worktree).toMatchObject({ key: "main", branch: "feat/x", isAnchor: true, isServed: true });
  });

  it("reports a terminal-started run from its progress file, with the previous same-mode run's timings", () => {
    writeProgress();
    // The history file is appended to: oldest first, newest last.
    mkdirSync(join(svDir, ".cache"), { recursive: true });
    writeFileSync(join(svDir, ".cache", "analyses.jsonl"), [
      JSON.stringify({ at: "2026-09-29T10:00:00.000Z", mode: "fast", durationMs: 9_000, phases: {}, llm: { byTaskClass: {} } }),
      "not json",
      JSON.stringify({ at: "2026-09-30T10:00:00.000Z", mode: "generative", durationMs: 250_000, phases: { inventory: 25_000 }, llm: { byTaskClass: { enrich: { calls: 4 } }, costUsd: 0.5 } }),
    ].join("\n") + "\n");
    const snapshot = buildLiveAnalyzeSnapshot(ctx, sources);
    expect(snapshot.progress).toMatchObject({ running: true, command: "sv analyze --full", previous: { durationMs: 250_000, phases: { inventory: 25_000 } } });
    expect(snapshot.startedFrom).toBe("terminal");
    // A terminal run's stdout is not ours to show.
    expect(snapshot.output.available).toBe(false);
    expect(snapshot.recent.map((r) => [r.mode, r.calls, r.costUsd])).toEqual([["generative", 4, 0.5], ["fast", 0, null]]);
  });

  it("does not show an earlier dashboard run's output for a terminal run started after it", () => {
    const earlier = { running: false, startedAt: "2026-09-30T09:00:00.000Z", finishedAt: "2026-09-30T09:05:00.000Z" };
    expect(slotOutputIsCurrent(earlier, { startedAt: STARTED })).toBe(false);
  });

  it("shows the dashboard run's own output, finished or running", () => {
    expect(slotOutputIsCurrent({ running: true, finishedAt: null }, { startedAt: STARTED })).toBe(true);
    expect(slotOutputIsCurrent({ running: false, finishedAt: at(300_000) }, { startedAt: STARTED })).toBe(true);
    // Died before writing progress: the file is an older run's, the slot is the latest.
    expect(slotOutputIsCurrent({ running: false, finishedAt: at(300_000) }, { startedAt: "2026-09-01T00:00:00.000Z" })).toBe(true);
    expect(slotOutputIsCurrent({ running: false, finishedAt: at(300_000) }, null)).toBe(true);
  });

  it("describes a phase from the file this run wrote, and not from the previous run's", () => {
    writeProgress();
    const inventory = join(svDir, "inventory.json");
    writeJson(inventory, { files: [], summary: { totalFiles: 1204, byLanguage: { TypeScript: 812, JavaScript: 201, Markdown: 5, YAML: 1 } } });
    expect(buildLiveAnalyzeSnapshot(ctx, sources).results.inventory).toBe("1,204 files · TypeScript 812, JavaScript 201, Markdown 5");

    clearLiveAnalyzeCaches();
    const before = new Date("2026-09-30T09:00:00.000Z");
    utimesSync(inventory, before, before);
    expect(buildLiveAnalyzeSnapshot(ctx, sources).results).toEqual({});
  });

  describe("what the finished run changed", () => {
    const PREVIOUS_AT = "2026-09-30T10:00:00.000Z";

    /** A finished run, its manifest record, and one previous run to measure against. */
    function writeFinishedRun(opts: { lastAnalysisAt?: string; previousOutcome?: unknown; costUsd?: number } = {}): void {
      writeProgress({
        status: "complete",
        pid: 1,
        endedAt: at(120_000),
        phase: null,
        phases: [{ index: 1, name: "zones", startedAt: STARTED, endedAt: at(120_000), durationMs: 120_000, outcome: "ok" }],
      });
      mkdirSync(join(svDir, ".cache"), { recursive: true });
      writeFileSync(join(svDir, ".cache", "analyses.jsonl"), JSON.stringify({
        at: PREVIOUS_AT,
        mode: "generative",
        durationMs: 250_000,
        phases: { zones: 150_000 },
        llm: { byTaskClass: {} },
        ...(opts.previousOutcome === undefined ? {} : { outcome: opts.previousOutcome }),
      }) + "\n");
      writeJson(join(svDir, "zones.json"), {
        zones: [{ id: "core", name: "Core" }, { id: "viewer-hub", name: "Viewer Hub", previousIds: ["zone-7"] }],
        stability: { reassignedFiles: [["a.js", "cli-orchestration", "core"], ["b.js", "cli-orchestration", "core"]] },
      });
      writeJson(join(svDir, "manifest.json"), {
        modules: {},
        lastAnalysis: {
          at: opts.lastAnalysisAt ?? STARTED,
          mode: "generative",
          durationMs: 120_000,
          phases: { zones: 120_000 },
          llm: { byTaskClass: {}, ...(opts.costUsd === undefined ? {} : { costUsd: opts.costUsd }) },
          outcome: { files: 412, importEdges: 1150, zoneIds: ["core", "viewer-hub"], findings: { critical: ["k1"], info: ["k2"] } },
        },
      });
    }

    it("diffs zones, findings and counts against the previous run, with the spend it recorded", () => {
      writeFinishedRun({
        costUsd: 0.4123,
        previousOutcome: { files: 400, importEdges: 1200, zoneIds: ["core", "zone-7", "cli-orchestration"], findings: { critical: ["k1"], warning: ["gone"] } },
      });
      const { changes, spendUsd } = buildLiveAnalyzeSnapshot(ctx, sources);
      expect(spendUsd).toBe(0.4123);
      expect(changes?.previousAt).toBe(PREVIOUS_AT);
      expect(changes?.files).toEqual({ now: 412, was: 400 });
      expect(changes?.importEdges).toEqual({ now: 1150, was: 1200 });
      expect(changes?.zones.renamed).toEqual([{ id: "viewer-hub", name: "Viewer Hub", related: "zone-7" }]);
      expect(changes?.zones.merged).toEqual([{ id: "cli-orchestration", name: null, related: "core" }]);
      expect(changes?.zones.added).toEqual([]);
      expect(changes?.findings).toEqual({ now: { critical: 1, info: 1 }, added: { info: 1 }, resolved: { warning: 1 } });
    });

    it("reports the run's own result when the previous run recorded no outcome", () => {
      writeFinishedRun();
      const { changes, spendUsd } = buildLiveAnalyzeSnapshot(ctx, sources);
      expect(spendUsd).toBeNull();
      // The previous run exists and is found, but said nothing about its result.
      expect(changes?.previousAt).toBeNull();
      expect(changes?.files).toEqual({ now: 412, was: null });
      expect(changes?.zones).toEqual({ total: 2, added: [], removed: [], merged: [], renamed: [] });
      expect(changes?.findings).toEqual({ now: { critical: 1, info: 1 }, added: {}, resolved: {} });
    });

    it("has no summary while the analysis is still running", () => {
      writeFinishedRun();
      writeProgress();
      expect(buildLiveAnalyzeSnapshot(ctx, sources).changes).toBeNull();
    });

    it("refuses a manifest record that belongs to a different run", () => {
      // A run that died before writing the manifest leaves lastAnalysis naming
      // its predecessor; diffing that would credit this run with its work.
      writeFinishedRun({ lastAnalysisAt: "2026-01-01T00:00:00.000Z" });
      const snapshot = buildLiveAnalyzeSnapshot(ctx, sources);
      expect(snapshot.changes).toBeNull();
      expect(snapshot.spendUsd).toBeNull();
    });
  });

  it("carries the enrichment pass zones.json records once the zones phase has ended", () => {
    writeProgress({
      phase: null,
      phases: [{ index: 4, name: "zones", startedAt: STARTED, endedAt: at(60_000), durationMs: 60_000, outcome: "ok" }],
    });
    writeJson(join(svDir, "zones.json"), { zones: [{ id: "a" }, { id: "b" }], enrichmentPass: 3 });
    const snapshot = buildLiveAnalyzeSnapshot(ctx, sources);
    expect(snapshot.results.zones).toBe("2 zones");
    expect(snapshot.enrichmentPass).toBe(3);
  });

  it("lists manifest modules and background narration", () => {
    writeJson(join(svDir, "manifest.json"), {
      modules: { inventory: { status: "complete", completedAt: at(20_000) }, zones: { status: "error", error: "boom" } },
      narration: { status: "pending", zones: ["a", "b"], names: ["c"] },
    });
    const snapshot = buildLiveAnalyzeSnapshot(ctx, sources);
    expect(snapshot.modules).toEqual([
      { name: "inventory", status: "complete", startedAt: null, completedAt: at(20_000), error: null },
      { name: "zones", status: "error", startedAt: null, completedAt: null, error: "boom" },
    ]);
    expect(snapshot.narration).toEqual({ status: "pending", zones: 3, reason: null });
  });

  it("prices the run's model use per task class", () => {
    expect(priceAnalyzeUsage(null)).toBe(0);
    writeProgress({
      llm: {
        calls: 1, inputTokens: 1_000_000, outputTokens: 0, durationMs: 1,
        byTaskClass: { enrich: { calls: 1, inputTokens: 1_000_000, outputTokens: 0, durationMs: 1, vendor: "claude", model: "claude-sonnet-4-5" } },
      },
    });
    expect(buildLiveAnalyzeSnapshot(ctx, sources).costUsd).toBeGreaterThan(0);
  });

  it("prices cache reads and writes, the 1-hour share at its own rate", () => {
    const current = { cacheCreationTokens: 1_000_000, cacheReadTokens: 1_000_000 };
    expect(priceOpus5Cache(current)).toBeCloseTo(6.25 + 0.5, 10);
    expect(priceOpus5Cache({ ...current, cacheCreation1hTokens: 400_000 })).toBeCloseTo(0.6 * 6.25 + 0.4 * 10 + 0.5, 10);
  });

  it("prices the older cache names, and prefers the current ones when a class has both", () => {
    const older = { cacheCreationInputTokens: 1_000_000, cacheReadInputTokens: 1_000_000 };
    expect(priceOpus5Cache(older)).toBeCloseTo(6.75, 10);
    expect(priceOpus5Cache({ ...older, cacheCreationTokens: 2_000_000, cacheReadTokens: 0 })).toBeCloseTo(12.5, 10);
  });

  it("is served as JSON on its path only", async () => {
    writeProgress();
    server = await startRouteTestServer(async (req, res) => handleLiveAnalyzeRoute(req, res, ctx, sources));
    const res = await fetch(`${server.baseUrl}/api/live/analyze`);
    expect(res.status).toBe(200);
    const body = await res.json() as LiveAnalyzeSnapshot;
    expect(body.progress?.running).toBe(true);
    expect((await fetch(`${server.baseUrl}/api/live/other`)).status).toBe(404);
  });
});

describe("POST /api/live/analyze/stop", () => {
  async function post(): Promise<Response> {
    server ??= await startRouteTestServer(async (req, res) => handleLiveAnalyzeRoute(req, res, ctx, sources));
    return fetch(`${server.baseUrl}/api/live/analyze/stop`, { method: "POST" });
  }

  it("refuses when nothing is running", async () => {
    expect((await post()).status).toBe(409);
    writeProgress({ status: "complete" });
    expect((await post()).status).toBe(409);
  });

  it("refuses a progress file whose process is gone", async () => {
    writeProgress({ pid: 2_147_483_000 });
    expect(readAnalyzeProgress(svDir)?.status).toBe("interrupted");
    expect((await post()).status).toBe(409);
  });

  it("refuses a heartbeat-expired file whose pid is alive and whose command line is unknown", async () => {
    child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
    sources.processCommandLine = () => null;
    writeProgress({ pid: child.pid, updatedAt: new Date(Date.now() - 10 * 60_000).toISOString() });
    expect(readAnalyzeProgress(svDir, { processCommandLine: sources.processCommandLine })).toMatchObject({
      status: "interrupted", running: false, stale: true,
    });
    expect((await post()).status).toBe(409);
    expect(child.signalCode).toBeNull();
  });

  it("signals the process the progress file names when its command line is an analyze", async () => {
    // Real command-line reader: the child's argv carries `sv analyze`, as the analyzer's does.
    delete sources.processCommandLine;
    child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)", "sv", "analyze"], { stdio: "ignore" });
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
      child!.once("exit", (code, signal) => resolve({ code, signal })));
    writeProgress({ pid: child.pid });
    const res = await post();
    expect(res.status).toBe(200);
    const { code, signal } = await exited;
    if (process.platform === "win32") {
      // Windows reports an externally terminated process as a non-zero exit code, not a signal.
      expect(signal !== null || (code !== null && code !== 0)).toBe(true);
    } else {
      expect(signal).toBe("SIGTERM");
    }
  });

  it("refuses to signal a pid another program now holds, and says so", async () => {
    child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
    writeProgress({ pid: child.pid });
    sources.processCommandLine = () => "/usr/bin/vim notes.txt";
    expect(readAnalyzeProgress(svDir, { processCommandLine: sources.processCommandLine })).toMatchObject({
      status: "interrupted", running: false, pidReusedBy: "/usr/bin/vim notes.txt",
    });
    const res = await post();
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe(
      `Process ${child.pid} is no longer the analysis (it is now "/usr/bin/vim notes.txt"); not signalling it`,
    );
    expect(child.signalCode).toBeNull();
  });

  it("does not show a reused pid as a running analysis", () => {
    writeProgress();
    sources.processCommandLine = () => "/usr/bin/vim notes.txt";
    const snapshot = buildLiveAnalyzeSnapshot(ctx, sources);
    expect(snapshot.progress).toMatchObject({ status: "interrupted", running: false, stale: true });
    expect(snapshot.startedFrom).toBeNull();
  });

  it.skipIf(process.platform === "win32")("refuses to signal when the command line cannot be read", async () => {
    child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
    writeProgress({ pid: child.pid });
    // The reader trusts liveness when it cannot tell; Stop does not.
    let calls = 0;
    sources.processCommandLine = () => (calls++ === 0 ? ANALYZE_COMMAND : null);
    const res = await post();
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe(`Could not confirm process ${child.pid} is the analysis; not signalling it`);
  });

  it("never signals the server's own process", async () => {
    writeProgress({ pid: process.pid });
    const res = await post();
    expect(res.status).toBe(409);
  });
});
