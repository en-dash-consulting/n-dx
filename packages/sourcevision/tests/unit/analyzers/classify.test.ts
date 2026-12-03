import { describe, it, expect, vi, beforeEach } from "vitest";
import { analyzeClassifications, buildClassificationMap, enrichClassificationsWithLLM, mergeClassificationResults } from "../../../src/analyzers/classify.js";
import { callClaude, getJudgmentRoute } from "../../../src/analyzers/claude-client.js";
import { askJev } from "@n-dx/llm-client";
import type { Inventory, Imports, Classifications, ArchetypeDefinition } from "../../../src/schema/index.js";

vi.mock("../../../src/analyzers/claude-client.js", async () => {
  const actual = await import("@n-dx/llm-client");
  return {
    callClaude: vi.fn(),
    getJudgmentRoute: vi.fn(() => undefined),
    ClaudeClientError: actual.ClaudeClientError,
    setClaudeConfig: vi.fn(),
    setClaudeClient: vi.fn(),
    getAuthMode: vi.fn(() => "cli"),
  };
});

vi.mock("@n-dx/llm-client", async () => {
  const actual = await import("@n-dx/llm-client");
  return { ...actual, askJev: vi.fn() };
});

const mockedCallClaude = vi.mocked(callClaude);
const mockedGetJudgmentRoute = vi.mocked(getJudgmentRoute);
const mockedAskJev = vi.mocked(askJev);

// ── Helpers ────────────────────────────────────────────────────────────────

function makeInventory(paths: string[]): Inventory {
  return {
    files: paths.map((path) => ({
      path,
      size: 100,
      language: "TypeScript",
      lineCount: 10,
      hash: "abc",
      role: "source" as const,
      category: "code",
    })),
    summary: {
      totalFiles: paths.length,
      totalLines: paths.length * 10,
      byLanguage: { TypeScript: paths.length },
      byRole: { source: paths.length },
      byCategory: { code: paths.length },
    },
  };
}

function makeImports(edges: Array<{ from: string; to: string; type?: string; symbols?: string[] }>): Imports {
  return {
    edges: edges.map((e) => ({
      from: e.from,
      to: e.to,
      type: (e.type ?? "static") as any,
      symbols: e.symbols ?? ["default"],
    })),
    external: [],
    summary: {
      totalEdges: edges.length,
      totalExternal: 0,
      circularCount: 0,
      circulars: [],
      mostImported: [],
      avgImportsPerFile: 0,
    },
  };
}

const emptyImports = makeImports([]);

// ── Classification basics ──────────────────────────────────────────────────

describe("analyzeClassifications", () => {
  it("classifies entry point files", () => {
    const inv = makeInventory(["src/index.ts", "src/main.ts", "src/app.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    const index = result.files.find((f) => f.path === "src/index.ts")!;
    expect(index.archetype).toBe("entrypoint");
    expect(index.confidence).toBeGreaterThanOrEqual(0.4);
    expect(index.source).toBe("algorithmic");

    const main = result.files.find((f) => f.path === "src/main.ts")!;
    expect(main.archetype).toBe("entrypoint");
  });

  it("classifies utility files", () => {
    const inv = makeInventory(["src/utils/format.ts", "src/helpers/log.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    const format = result.files.find((f) => f.path === "src/utils/format.ts")!;
    expect(format.archetype).toBe("utility");

    const log = result.files.find((f) => f.path === "src/helpers/log.ts")!;
    expect(log.archetype).toBe("utility");
  });

  it("classifies types files", () => {
    const inv = makeInventory(["src/types.ts", "src/constants.ts", "src/globals.d.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    expect(result.files.find((f) => f.path === "src/types.ts")!.archetype).toBe("types");
    expect(result.files.find((f) => f.path === "src/constants.ts")!.archetype).toBe("types");
    expect(result.files.find((f) => f.path === "src/globals.d.ts")!.archetype).toBe("types");
  });

  it("classifies route handler files", () => {
    const inv = makeInventory(["src/routes/users.ts", "src/api/health.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    const routes = result.files.find((f) => f.path === "src/routes/users.ts")!;
    expect(routes.archetype).toBe("route-handler");
  });

  it("classifies store files", () => {
    const inv = makeInventory(["src/store/auth.ts", "src/features/counter.store.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    expect(result.files.find((f) => f.path === "src/store/auth.ts")!.archetype).toBe("store");
    expect(result.files.find((f) => f.path === "src/features/counter.store.ts")!.archetype).toBe("store");
  });

  it("classifies middleware files", () => {
    const inv = makeInventory(["src/middleware/auth.ts", "src/cors.middleware.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    expect(result.files.find((f) => f.path === "src/middleware/auth.ts")!.archetype).toBe("middleware");
    expect(result.files.find((f) => f.path === "src/cors.middleware.ts")!.archetype).toBe("middleware");
  });

  it("classifies model files", () => {
    const inv = makeInventory(["src/models/user.ts", "src/user.model.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    expect(result.files.find((f) => f.path === "src/models/user.ts")!.archetype).toBe("model");
    expect(result.files.find((f) => f.path === "src/user.model.ts")!.archetype).toBe("model");
  });

  it("classifies config files", () => {
    const inv = makeInventory(["src/config.ts", "src/db.config.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    expect(result.files.find((f) => f.path === "src/config.ts")!.archetype).toBe("config");
    expect(result.files.find((f) => f.path === "src/db.config.ts")!.archetype).toBe("config");
  });

  it("classifies test helper files", () => {
    const inv = makeInventory(["tests/fixtures/data.ts", "tests/__mocks__/api.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    expect(result.files.find((f) => f.path === "tests/fixtures/data.ts")!.archetype).toBe("test-helper");
    expect(result.files.find((f) => f.path === "tests/__mocks__/api.ts")!.archetype).toBe("test-helper");
  });

  it("leaves unclassifiable files as null", () => {
    const inv = makeInventory(["src/something-random.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    const file = result.files.find((f) => f.path === "src/something-random.ts")!;
    expect(file.archetype).toBeNull();
    expect(file.confidence).toBe(0);
  });

  it("skips non-source files", () => {
    const inv: Inventory = {
      files: [
        { path: "src/index.ts", size: 100, language: "TypeScript", lineCount: 10, hash: "a", role: "source", category: "root" },
        { path: "tests/index.test.ts", size: 100, language: "TypeScript", lineCount: 10, hash: "b", role: "test", category: "test" },
      ],
      summary: { totalFiles: 2, totalLines: 20, byLanguage: { TypeScript: 2 }, byRole: { source: 1, test: 1 }, byCategory: {} },
    };
    const result = analyzeClassifications(inv, emptyImports);

    expect(result.files).toHaveLength(1);
    expect(result.files[0].path).toBe("src/index.ts");
  });
});

// ── Summary statistics ─────────────────────────────────────────────────────

describe("classification summary", () => {
  it("computes correct counts", () => {
    const inv = makeInventory(["src/index.ts", "src/utils/a.ts", "src/random.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    expect(result.summary.totalClassified + result.summary.totalUnclassified).toBe(3);
    expect(result.summary.bySource.algorithmic).toBe(3);
  });

  it("tracks archetypes in byArchetype", () => {
    const inv = makeInventory(["src/types.ts", "src/constants.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    expect(result.summary.byArchetype["types"]).toBe(2);
  });
});

// ── Evidence ───────────────────────────────────────────────────────────────

describe("classification evidence", () => {
  it("includes evidence for classified files", () => {
    const inv = makeInventory(["src/utils/format.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    const file = result.files[0];
    expect(file.evidence).toBeDefined();
    expect(file.evidence!.length).toBeGreaterThan(0);
    expect(file.evidence![0].archetypeId).toBe("utility");
    expect(file.evidence![0].signalKind).toBe("directory");
  });

  it("does not include evidence for unclassified files", () => {
    const inv = makeInventory(["src/random-thing.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    const file = result.files[0];
    expect(file.evidence).toBeUndefined();
  });
});

// ── Secondary archetypes ───────────────────────────────────────────────────

describe("secondary archetypes", () => {
  it("detects secondary archetypes when multiple signals match", () => {
    // src/config/index.ts matches both "config" (directory) and "entrypoint" (filename)
    const inv = makeInventory(["src/config/index.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    const file = result.files[0];
    // Primary should be one of them, secondary the other
    expect(file.archetype).toBeDefined();
    if (file.secondaryArchetypes) {
      expect(file.secondaryArchetypes.length).toBeGreaterThan(0);
    }
  });
});

// ── Pack signals ────────────────────────────────────────────────────────────

describe("pack signals", () => {
  // /lib/ 0.6 + /core/ 0.7 scores utility 1.3, above the entry point signal's 1.
  it("make a pack-signalled archetype primary over a higher path score", () => {
    const path = "app/lib/core/x.php";
    const packSignals = new Map([[path, [{ archetypeId: "entrypoint", detail: "run by crontab", weight: 1 }]]]);
    const result = analyzeClassifications(makeInventory([path]), emptyImports, { packSignals });

    const file = result.files[0];
    expect(file.archetype).toBe("entrypoint");
    expect(file.secondaryArchetypes).toContain("utility");
  });

  it("leave a file without pack signals to its path scores", () => {
    const result = analyzeClassifications(makeInventory(["app/lib/core/x.php"]), emptyImports);
    expect(result.files[0].archetype).toBe("utility");
  });
});

// ── Export-based classification ─────────────────────────────────────────────

describe("export-based classification", () => {
  it("classifies route modules by convention exports", () => {
    const inv = makeInventory(["app/routes/home.tsx"]);
    const imports = makeImports([
      { from: "app/root.tsx", to: "app/routes/home.tsx", type: "reexport", symbols: ["loader", "default"] },
    ]);
    const result = analyzeClassifications(inv, imports);

    const file = result.files.find((f) => f.path === "app/routes/home.tsx")!;
    // Should pick up route-module from export signals
    const hasRouteModule = file.archetype === "route-module" ||
      file.secondaryArchetypes?.includes("route-module");
    expect(hasRouteModule).toBe(true);
  });
});

// ── User overrides ─────────────────────────────────────────────────────────

describe("user overrides", () => {
  it("applies user overrides at highest priority", () => {
    const inv = makeInventory(["src/utils/adapter.ts"]);
    const result = analyzeClassifications(inv, emptyImports, {
      overrides: { "src/utils/adapter.ts": "route-handler" },
    });

    const file = result.files[0];
    expect(file.archetype).toBe("route-handler");
    expect(file.source).toBe("user-override");
    expect(file.confidence).toBe(1.0);
  });

  it("sets null archetype for invalid override IDs", () => {
    const inv = makeInventory(["src/a.ts"]);
    const result = analyzeClassifications(inv, emptyImports, {
      overrides: { "src/a.ts": "nonexistent-archetype" },
    });

    const file = result.files[0];
    expect(file.archetype).toBeNull();
    expect(file.source).toBe("user-override");
  });
});

// ── Custom archetypes ──────────────────────────────────────────────────────

describe("custom archetypes", () => {
  it("merges custom archetypes with built-ins", () => {
    const custom: ArchetypeDefinition[] = [
      {
        id: "worker",
        name: "Background Worker",
        description: "Background jobs",
        signals: [{ kind: "directory", pattern: "/workers/", weight: 0.8 }],
      },
    ];

    const inv = makeInventory(["src/workers/email.ts"]);
    const result = analyzeClassifications(inv, emptyImports, { customArchetypes: custom });

    expect(result.files[0].archetype).toBe("worker");
    expect(result.archetypes.some((a) => a.id === "worker")).toBe(true);
    // Built-ins still present
    expect(result.archetypes.some((a) => a.id === "utility")).toBe(true);
  });

  it("custom archetypes override built-ins with same ID", () => {
    const custom: ArchetypeDefinition[] = [
      {
        id: "utility",
        name: "Custom Utility",
        description: "Overridden utility",
        signals: [{ kind: "directory", pattern: "/shared/", weight: 0.9 }],
      },
    ];

    const inv = makeInventory(["src/shared/helpers.ts"]);
    const result = analyzeClassifications(inv, emptyImports, { customArchetypes: custom });

    expect(result.files[0].archetype).toBe("utility");
    const utilDef = result.archetypes.find((a) => a.id === "utility")!;
    expect(utilDef.name).toBe("Custom Utility");
  });
});

// ── Incremental classification ─────────────────────────────────────────────

describe("incremental classification", () => {
  it("reuses cached classification for unchanged files", () => {
    const inv = makeInventory(["src/index.ts", "src/utils/a.ts"]);
    const previous: Classifications = {
      archetypes: [],
      files: [
        { path: "src/index.ts", archetype: "entrypoint", confidence: 0.8, source: "algorithmic" },
        { path: "src/utils/a.ts", archetype: "utility", confidence: 0.8, source: "algorithmic" },
      ],
      summary: { totalClassified: 2, totalUnclassified: 0, byArchetype: {}, bySource: {} },
    };

    const result = analyzeClassifications(inv, emptyImports, {
      previousClassifications: previous,
      changedFiles: new Set(["src/index.ts"]),
    });

    // src/index.ts should be reclassified (it changed)
    // src/utils/a.ts should be reused from cache
    const utilsFile = result.files.find((f) => f.path === "src/utils/a.ts")!;
    expect(utilsFile.archetype).toBe("utility");
    expect(utilsFile.confidence).toBe(0.8);
  });
});

// ── Confidence ─────────────────────────────────────────────────────────────

describe("confidence scores", () => {
  it("caps confidence at 1.0", () => {
    // A file matching multiple high-weight signals should still cap at 1.0
    const inv = makeInventory(["src/utils/helpers/format.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    for (const file of result.files) {
      expect(file.confidence).toBeLessThanOrEqual(1.0);
    }
  });

  it("rounds confidence to 2 decimal places", () => {
    const inv = makeInventory(["src/index.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    const file = result.files[0];
    const str = file.confidence.toString();
    const decimals = str.includes(".") ? str.split(".")[1].length : 0;
    expect(decimals).toBeLessThanOrEqual(2);
  });
});

// ── Output structure ───────────────────────────────────────────────────────

describe("output structure", () => {
  it("returns sorted files by path", () => {
    const inv = makeInventory(["src/z.ts", "src/a.ts", "src/m.ts"]);
    const result = analyzeClassifications(inv, emptyImports);

    const paths = result.files.map((f) => f.path);
    expect(paths).toEqual([...paths].sort());
  });

  it("returns sorted archetypes by ID", () => {
    const result = analyzeClassifications(makeInventory(["src/a.ts"]), emptyImports);

    const ids = result.archetypes.map((a) => a.id);
    expect(ids).toEqual([...ids].sort());
  });

  it("includes all built-in archetypes in output", () => {
    const result = analyzeClassifications(makeInventory(["src/a.ts"]), emptyImports);
    expect(result.archetypes.length).toBe(17);
  });
});

// ── LLM enrichment ──────────────────────────────────────────────────────────

describe("enrichClassificationsWithLLM", () => {
  beforeEach(() => {
    mockedCallClaude.mockReset();
  });

  function makeBaseClassifications(unclassifiedPaths: string[]): Classifications {
    const inv = makeInventory([...unclassifiedPaths, "src/index.ts"]);
    return analyzeClassifications(inv, emptyImports);
  }

  it("classifies unclassified files via LLM", async () => {
    const base = makeBaseClassifications(["src/analyzer.ts", "src/processor.ts"]);
    // Sanity: these files are unclassified
    expect(base.files.find((f) => f.path === "src/analyzer.ts")!.archetype).toBeNull();
    expect(base.files.find((f) => f.path === "src/processor.ts")!.archetype).toBeNull();

    mockedCallClaude.mockResolvedValueOnce({
      text: JSON.stringify([
        { path: "src/analyzer.ts", archetype: "service", reason: "Analysis engine module" },
        { path: "src/processor.ts", archetype: "utility", reason: "Data processing utility" },
      ]),
    });

    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/analyzer.ts", "src/processor.ts", "src/index.ts"]), emptyImports);

    expect(result.updatedFiles).toHaveLength(2);
    expect(result.updatedFiles.find((f) => f.path === "src/analyzer.ts")!.archetype).toBe("service");
    expect(result.updatedFiles.find((f) => f.path === "src/analyzer.ts")!.source).toBe("llm");
    expect(result.updatedFiles.find((f) => f.path === "src/processor.ts")!.archetype).toBe("utility");
    expect(result.tokenUsage.calls).toBe(1);
  });

  it("skips when no unclassified files", async () => {
    const inv = makeInventory(["src/index.ts", "src/utils/a.ts"]);
    const base = analyzeClassifications(inv, emptyImports);
    // Both should be classified
    expect(base.summary.totalUnclassified).toBe(0);

    const result = await enrichClassificationsWithLLM(base, inv, emptyImports);

    expect(result.updatedFiles).toHaveLength(0);
    expect(result.tokenUsage.calls).toBe(0);
    expect(mockedCallClaude).not.toHaveBeenCalled();
  });

  it("handles LLM returning invalid archetype IDs", async () => {
    const base = makeBaseClassifications(["src/analyzer.ts"]);

    mockedCallClaude.mockResolvedValueOnce({
      text: JSON.stringify([
        { path: "src/analyzer.ts", archetype: "nonexistent-type", reason: "Made up" },
      ]),
    });

    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/analyzer.ts", "src/index.ts"]), emptyImports);

    // Invalid archetype IDs should be filtered out
    expect(result.updatedFiles).toHaveLength(0);
  });

  it("handles LLM returning JSON in markdown fences", async () => {
    const base = makeBaseClassifications(["src/analyzer.ts"]);

    mockedCallClaude.mockResolvedValueOnce({
      text: '```json\n[{"path":"src/analyzer.ts","archetype":"service","reason":"Analysis module"}]\n```',
    });

    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/analyzer.ts", "src/index.ts"]), emptyImports);

    expect(result.updatedFiles).toHaveLength(1);
    expect(result.updatedFiles[0].archetype).toBe("service");
  });

  it("retries on invalid JSON then succeeds", async () => {
    const base = makeBaseClassifications(["src/analyzer.ts"]);

    // First call: garbage
    mockedCallClaude.mockResolvedValueOnce({ text: "not json at all" });
    // Second call: valid
    mockedCallClaude.mockResolvedValueOnce({
      text: JSON.stringify([
        { path: "src/analyzer.ts", archetype: "service", reason: "Analysis module" },
      ]),
    });

    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/analyzer.ts", "src/index.ts"]), emptyImports);

    expect(result.updatedFiles).toHaveLength(1);
    expect(mockedCallClaude).toHaveBeenCalledTimes(2);
  });

  it("stops on auth error", async () => {
    const { ClaudeClientError } = await import("@n-dx/llm-client");
    const base = makeBaseClassifications(["src/analyzer.ts"]);

    mockedCallClaude.mockRejectedValueOnce(
      new ClaudeClientError("Auth failed", "auth", false),
    );

    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/analyzer.ts", "src/index.ts"]), emptyImports);

    expect(result.updatedFiles).toHaveLength(0);
    expect(mockedCallClaude).toHaveBeenCalledTimes(1);
  });

  it("includes evidence with LLM reason", async () => {
    const base = makeBaseClassifications(["src/analyzer.ts"]);

    mockedCallClaude.mockResolvedValueOnce({
      text: JSON.stringify([
        { path: "src/analyzer.ts", archetype: "service", reason: "Core analysis engine" },
      ]),
    });

    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/analyzer.ts", "src/index.ts"]), emptyImports);

    expect(result.updatedFiles[0].evidence).toBeDefined();
    expect(result.updatedFiles[0].evidence![0].detail).toBe("Core analysis engine");
    expect(result.updatedFiles[0].evidence![0].archetypeId).toBe("service");
  });

  it("accumulates token usage across retries", async () => {
    const base = makeBaseClassifications(["src/analyzer.ts"]);

    // First call: garbage response with token usage
    mockedCallClaude.mockResolvedValueOnce({
      text: "not json",
      tokenUsage: { input: 100, output: 50 },
    });
    // Second call: valid response with token usage
    mockedCallClaude.mockResolvedValueOnce({
      text: JSON.stringify([
        { path: "src/analyzer.ts", archetype: "service", reason: "Analysis module" },
      ]),
      tokenUsage: { input: 200, output: 80 },
    });

    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/analyzer.ts", "src/index.ts"]), emptyImports);

    expect(result.tokenUsage.calls).toBe(2);
    expect(result.tokenUsage.inputTokens).toBe(300);
    expect(result.tokenUsage.outputTokens).toBe(130);
  });
});

// ── mergeClassificationResults ──────────────────────────────────────────────

describe("mergeClassificationResults", () => {
  it("replaces null-archetype entries with LLM results", () => {
    const base: Classifications = {
      archetypes: [{ id: "service", name: "Service", description: "Service layer", signals: [] }],
      files: [
        { path: "src/index.ts", archetype: "entrypoint", confidence: 0.8, source: "algorithmic" },
        { path: "src/analyzer.ts", archetype: null, confidence: 0, source: "algorithmic" },
      ],
      summary: { totalClassified: 1, totalUnclassified: 1, byArchetype: { entrypoint: 1 }, bySource: { algorithmic: 2 } },
    };

    const llmFiles = [
      { path: "src/analyzer.ts", archetype: "service" as string | null, confidence: 0.7, source: "llm" as const },
    ];

    const merged = mergeClassificationResults(base, llmFiles);

    expect(merged.files.find((f) => f.path === "src/analyzer.ts")!.archetype).toBe("service");
    expect(merged.files.find((f) => f.path === "src/analyzer.ts")!.source).toBe("llm");
    expect(merged.summary.totalClassified).toBe(2);
    expect(merged.summary.totalUnclassified).toBe(0);
    expect(merged.summary.bySource.llm).toBe(1);
    expect(merged.summary.bySource.algorithmic).toBe(1);
  });

  it("does not modify already-classified files", () => {
    const base: Classifications = {
      archetypes: [],
      files: [
        { path: "src/index.ts", archetype: "entrypoint", confidence: 0.8, source: "algorithmic" },
      ],
      summary: { totalClassified: 1, totalUnclassified: 0, byArchetype: { entrypoint: 1 }, bySource: { algorithmic: 1 } },
    };

    const merged = mergeClassificationResults(base, []);

    expect(merged.files[0].archetype).toBe("entrypoint");
    expect(merged.files[0].source).toBe("algorithmic");
  });

  it("recomputes summary after merge", () => {
    const base: Classifications = {
      archetypes: [],
      files: [
        { path: "src/a.ts", archetype: null, confidence: 0, source: "algorithmic" },
        { path: "src/b.ts", archetype: null, confidence: 0, source: "algorithmic" },
        { path: "src/c.ts", archetype: "utility", confidence: 0.8, source: "algorithmic" },
      ],
      summary: { totalClassified: 1, totalUnclassified: 2, byArchetype: { utility: 1 }, bySource: { algorithmic: 3 } },
    };

    const llmFiles = [
      { path: "src/a.ts", archetype: "service" as string | null, confidence: 0.7, source: "llm" as const },
    ];

    const merged = mergeClassificationResults(base, llmFiles);

    expect(merged.summary.totalClassified).toBe(2);
    expect(merged.summary.totalUnclassified).toBe(1);
    expect(merged.summary.byArchetype.service).toBe(1);
    expect(merged.summary.byArchetype.utility).toBe(1);
    expect(merged.summary.bySource.algorithmic).toBe(2);
    expect(merged.summary.bySource.llm).toBe(1);
  });
});

// ── buildClassificationMap ─────────────────────────────────────────────────

describe("buildClassificationMap", () => {
  it("builds a lookup map from file path to archetype", () => {
    const classifications: Classifications = {
      archetypes: [],
      files: [
        { path: "src/index.ts", archetype: "entrypoint", confidence: 0.8, source: "algorithmic" },
        { path: "src/utils.ts", archetype: "utility", confidence: 0.7, source: "algorithmic" },
        { path: "src/random.ts", archetype: null, confidence: 0, source: "algorithmic" },
      ],
      summary: { totalClassified: 2, totalUnclassified: 1, byArchetype: {}, bySource: {} },
    };

    const map = buildClassificationMap(classifications);
    expect(map.get("src/index.ts")).toBe("entrypoint");
    expect(map.get("src/utils.ts")).toBe("utility");
    expect(map.get("src/random.ts")).toBeNull();
    expect(map.has("nonexistent.ts")).toBe(false);
  });

  it("returns empty map for null input", () => {
    expect(buildClassificationMap(null).size).toBe(0);
  });

  it("returns empty map for undefined input", () => {
    expect(buildClassificationMap(undefined).size).toBe(0);
  });
});

// ── Jev (judgment) classification ────────────────────────────────────────────

import { buildJevClassifyRequest, jevClassifyFileBytes } from "../../../src/analyzers/classify.js";
import { setJevRequestByteCeiling } from "../../../src/analyzers/jev-split.js";

describe("enrichClassificationsWithLLM — Jev route", () => {
  beforeEach(() => {
    mockedCallClaude.mockReset();
    mockedAskJev.mockReset();
    mockedGetJudgmentRoute.mockReset();
    mockedGetJudgmentRoute.mockReturnValue("typesafe");
  });

  function makeBase(unclassifiedPaths: string[]): Classifications {
    return analyzeClassifications(makeInventory([...unclassifiedPaths, "src/index.ts"]), emptyImports);
  }

  function jevResponse(answers: Record<string, { choice: string; probabilities: Record<string, number> }>) {
    return {
      model: "jev-1.13.0",
      answers: Object.fromEntries(
        Object.entries(answers).map(([id, a]) => [id, { type: "choice" as const, confidence: 0.6, ...a }]),
      ),
      tokenUsage: { input: 300, output: 12 },
    };
  }

  it("uses Jev's probability for the chosen archetype as confidence, not 0.7", async () => {
    const base = makeBase(["src/analyzer.ts", "src/processor.ts"]);
    mockedAskJev.mockResolvedValueOnce(jevResponse({
      f0: { choice: "service", probabilities: { service: 0.82, utility: 0.1, none: 0.08 } },
      f1: { choice: "utility", probabilities: { utility: 0.55, service: 0.3, none: 0.15 } },
    }));

    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/analyzer.ts", "src/processor.ts", "src/index.ts"]), emptyImports);

    expect(mockedCallClaude).not.toHaveBeenCalled();
    expect(mockedAskJev).toHaveBeenCalledTimes(1);
    const analyzer = result.updatedFiles.find((f) => f.path === "src/analyzer.ts")!;
    expect(analyzer.archetype).toBe("service");
    expect(analyzer.confidence).toBe(0.82);
    expect(analyzer.source).toBe("llm");
    expect(analyzer.evidence?.[0].detail).toContain("jev-1.13.0");
    expect(result.updatedFiles.find((f) => f.path === "src/processor.ts")!.confidence).toBe(0.55);
    expect(result.tokenUsage).toMatchObject({ calls: 1, inputTokens: 300, outputTokens: 12, model: "jev-1.13.0" });
  });

  it("keeps a confident none unclassified and escalates an unsure answer to the text model", async () => {
    const base = makeBase(["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"]);
    mockedAskJev.mockResolvedValueOnce(jevResponse({
      f0: { choice: "none", probabilities: { none: 0.9, service: 0.1 } },
      f1: { choice: "service", probabilities: { service: 0.39, utility: 0.31, none: 0.3 } },
      f2: { choice: "service", probabilities: { service: 0.4, utility: 0.3, none: 0.3 } },
      f3: { choice: "none", probabilities: { none: 0.4, service: 0.35, utility: 0.25 } },
    }));
    // The text model, given headers, places the two escalated files.
    mockedCallClaude.mockResolvedValueOnce({
      text: JSON.stringify([{ path: "src/b.ts", archetype: "utility", reason: "helper" }]),
    });

    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/index.ts"]), emptyImports);

    expect(mockedCallClaude).toHaveBeenCalledTimes(1);
    const prompt = mockedCallClaude.mock.calls[0][0] as string;
    expect(prompt).toContain("src/b.ts");
    expect(prompt).toContain("src/d.ts");
    expect(prompt).not.toContain("src/a.ts");
    expect(prompt).not.toContain("src/c.ts");
    expect(result.updatedFiles.map((f) => [f.path, f.archetype, f.confidence])).toEqual([
      ["src/c.ts", "service", 0.4],
      ["src/b.ts", "utility", 0.7],
    ]);
    expect(result.tokenUsage.calls).toBe(2);
  });

  it("includes file headers in the escalation prompt when a project dir is given", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "sv-classify-esc-"));
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src/b.ts"), "/**\n * Formats durations for the CLI.\n * Pure helpers.\n */\nexport const f = 1;\n");
    try {
      const base = makeBase(["src/b.ts"]);
      mockedAskJev.mockResolvedValueOnce(jevResponse({ f0: { choice: "service", probabilities: { service: 0.3, utility: 0.3, none: 0.4 } } }));
      mockedCallClaude.mockResolvedValue({ text: '[{"path":"src/b.ts","archetype":"utility","reason":"helper"}]' });
      await enrichClassificationsWithLLM(base, makeInventory(["src/b.ts", "src/index.ts"]), emptyImports, { projectDir: dir });
      const prompt = mockedCallClaude.mock.calls[0][0] as string;
      expect(prompt).toContain("File headers");
      expect(prompt).toContain("Formats durations for the CLI.");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("drops an archetype id outside the catalog for that file only", async () => {
    const base = makeBase(["src/a.ts", "src/b.ts"]);
    mockedAskJev.mockResolvedValueOnce(jevResponse({
      f0: { choice: "made-up", probabilities: { "made-up": 0.9 } },
      f1: { choice: "service", probabilities: { service: 0.7 } },
    }));

    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/a.ts", "src/b.ts", "src/index.ts"]), emptyImports);

    expect(result.updatedFiles.map((f) => f.path)).toEqual(["src/b.ts"]);
  });

  it("stops the pass on an auth error, matching the text path", async () => {
    const { ClaudeClientError } = await import("@n-dx/llm-client");
    const base = makeBase(["src/a.ts"]);
    mockedAskJev.mockRejectedValueOnce(new ClaudeClientError("bad key", "auth", false));

    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/a.ts", "src/index.ts"]), emptyImports);

    expect(result.updatedFiles).toHaveLength(0);
    expect(mockedAskJev).toHaveBeenCalledTimes(1);
    expect(mockedCallClaude).not.toHaveBeenCalled();
  });

  it("leaves the batch unclassified on a transient failure without falling back to text", async () => {
    const { ClaudeClientError } = await import("@n-dx/llm-client");
    const base = makeBase(["src/a.ts"]);
    mockedAskJev.mockRejectedValueOnce(new ClaudeClientError("rate limited", "rate-limit", true));

    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/a.ts", "src/index.ts"]), emptyImports);

    expect(result.updatedFiles).toHaveLength(0);
    expect(result.tokenUsage.calls).toBe(1);
    expect(mockedCallClaude).not.toHaveBeenCalled();
  });

  describe("packing under the request byte ceiling", () => {
    const paths = Array.from({ length: 35 }, (_, i) => `src/mod${String(i).padStart(2, "0")}.ts`);
    const answerAll = (async (request: { state: { files: Record<string, unknown> } }) =>
      jevResponse(Object.fromEntries(Object.keys(request.state.files).map((id) => [id, { choice: "service", probabilities: { service: 0.9 } }])))) as never;
    const batchSizes = () => mockedAskJev.mock.calls.map(([r]) => Object.keys((r.state as { files: object }).files).length);
    const run = async () => {
      const result = await enrichClassificationsWithLLM(makeBase(paths), makeInventory([...paths, "src/index.ts"]), emptyImports);
      return result.updatedFiles.map((f) => [f.path, f.archetype, f.confidence]);
    };

    it("batches as count batching did when every batch fits, with the same results", async () => {
      mockedAskJev.mockImplementation(answerAll);
      const results = await run();
      expect(batchSizes()).toEqual([30, 5]);
      expect(results).toEqual(paths.map((p) => [p, "service", 0.9]));
    });

    it("packs smaller batches under a smaller ceiling, with the same results and no refusal", async () => {
      const base = makeBase(paths);
      const file = base.files.find((f) => f.path === paths[0])!;
      setJevRequestByteCeiling(10 * jevClassifyFileBytes(file, base.archetypes, ["typescript"]));
      try {
        mockedAskJev.mockImplementation(answerAll);
        const results = await run();
        expect(batchSizes()).toEqual([10, 10, 10, 5]);
        expect(results).toEqual(paths.map((p) => [p, "service", 0.9]));
      } finally {
        setJevRequestByteCeiling(undefined);
      }
    });
  });

  it("asks a batch refused as too large again in halves, answering every file", async () => {
    const { ClaudeClientError } = await import("@n-dx/llm-client");
    const paths = ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/e.ts"];
    const base = makeBase(paths);
    const asked: string[][] = [];
    mockedAskJev.mockImplementation((async (request: { state: { files: Record<string, { path: string }> } }) => {
      const files = Object.entries(request.state.files);
      asked.push(files.map(([, f]) => f.path));
      if (files.length > 2) {
        throw new ClaudeClientError('TypeSafe returned 400: {"detail":{"error_type":"max_tokens_exceeded"}}', "unknown", false);
      }
      return jevResponse(Object.fromEntries(files.map(([id]) => [id, { choice: "service", probabilities: { service: 0.9 } }])));
    }) as never);

    const result = await enrichClassificationsWithLLM(base, makeInventory([...paths, "src/index.ts"]), emptyImports);

    expect(asked.filter((a) => a.length <= 2).flat().sort()).toEqual(paths);
    expect(result.updatedFiles.map((f) => f.path).sort()).toEqual(paths);
    expect(result.updatedFiles.every((f) => f.archetype === "service")).toBe(true);
    expect(mockedCallClaude).not.toHaveBeenCalled();
  });

  it("leaves a file too large on its own unclassified with one warning, keeping the rest", async () => {
    const { ClaudeClientError } = await import("@n-dx/llm-client");
    const paths = ["src/a.ts", "src/big.ts", "src/c.ts"];
    const base = makeBase(paths);
    mockedAskJev.mockImplementation((async (request: { state: { files: Record<string, { path: string }> } }) => {
      const files = Object.entries(request.state.files);
      if (files.some(([, f]) => f.path === "src/big.ts")) {
        throw new ClaudeClientError('TypeSafe returned 400: {"detail":{"error_type":"max_tokens_exceeded"}}', "unknown", false);
      }
      return jevResponse(Object.fromEntries(files.map(([id]) => [id, { choice: "service", probabilities: { service: 0.9 } }])));
    }) as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const result = await enrichClassificationsWithLLM(base, makeInventory([...paths, "src/index.ts"]), emptyImports);
      expect(result.updatedFiles.map((f) => f.path).sort()).toEqual(["src/a.ts", "src/c.ts"]);
      expect(warn.mock.calls.map(([m]) => m)).toEqual([
        "  [classify] 1 file(s) too large for one Jev request — leaving them unclassified",
      ]);
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps the files earlier slices answered when a later slice fails with a transient error", async () => {
    const { ClaudeClientError } = await import("@n-dx/llm-client");
    const paths = ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"];
    const base = makeBase(paths);
    mockedAskJev.mockImplementation((async (request: { state: { files: Record<string, { path: string }> } }) => {
      const files = Object.entries(request.state.files);
      if (files.length > 2) {
        throw new ClaudeClientError('TypeSafe returned 400: {"detail":{"error_type":"max_tokens_exceeded"}}', "unknown", false);
      }
      if (files.some(([, f]) => f.path === "src/c.ts")) {
        throw new ClaudeClientError("rate limited", "rate-limit", true);
      }
      return jevResponse(Object.fromEntries(files.map(([id]) => [id, { choice: "service", probabilities: { service: 0.9 } }])));
    }) as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const result = await enrichClassificationsWithLLM(base, makeInventory([...paths, "src/index.ts"]), emptyImports);
      expect(result.updatedFiles.map((f) => f.path).sort()).toEqual(["src/a.ts", "src/b.ts"]);
      expect(mockedCallClaude).not.toHaveBeenCalled();
      const failures = warn.mock.calls.map(([m]) => String(m)).filter((m) => m.includes("Jev request failed (rate-limit)"));
      expect(failures).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("takes the text path untouched when no judgment route is resolved", async () => {
    mockedGetJudgmentRoute.mockReturnValue(undefined);
    const base = makeBase(["src/analyzer.ts"]);
    mockedCallClaude.mockResolvedValueOnce({
      text: JSON.stringify([{ path: "src/analyzer.ts", archetype: "service", reason: "x" }]),
    });

    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/analyzer.ts", "src/index.ts"]), emptyImports);

    expect(mockedAskJev).not.toHaveBeenCalled();
    expect(result.updatedFiles[0]).toMatchObject({ archetype: "service", confidence: 0.7, source: "llm" });
  });
});

describe("buildJevClassifyRequest", () => {
  const archetypes: ArchetypeDefinition[] = [
    { id: "service", name: "Service", description: "Domain logic", signals: [{ kind: "directory", pattern: "/services/", weight: 0.8 }] },
    { id: "utility", name: "Utility", description: "Helpers", signals: [] },
  ];

  it("asks one Choice per file over the same state with a none option and signal examples", () => {
    const files = [
      { path: "src/x.ts", archetype: null, confidence: 0, source: "algorithmic" as const, evidence: [{ archetypeId: "utility", signalKind: "path" as const, detail: "d", weight: 0.3 }] },
      { path: "src/y.ts", archetype: null, confidence: 0, source: "algorithmic" as const },
    ];
    const req = buildJevClassifyRequest(files, archetypes, ["TypeScript"]);

    expect(Object.keys(req.questions)).toEqual(["f0", "f1"]);
    expect(req.ids.get("f1")?.path).toBe("src/y.ts");
    expect(req.questions.f0.type).toBe("choice");
    expect(req.questions.f0.instructions).toContain("`files.f0`");
    expect(Object.keys(req.questions.f0.criteria)).toEqual(["service", "utility", "none"]);
    expect(req.questions.f0.criteria.service).toEqual({ what: "Domain logic", examples: ["directory matches /services/"] });
    expect(req.state).toEqual({
      project: { languages: ["TypeScript"] },
      files: {
        f0: { path: "src/x.ts", partialSignals: ["utility (0.3)"] },
        f1: { path: "src/y.ts", partialSignals: [] },
      },
    });
  });
});

describe("enrichClassificationsWithLLM — escalations across batches", () => {
  beforeEach(() => {
    mockedCallClaude.mockReset();
    mockedAskJev.mockReset();
    mockedGetJudgmentRoute.mockReset();
    mockedGetJudgmentRoute.mockReturnValue("typesafe");
  });

  it("queues ambiguous files from every Jev batch into as few text-model calls as fit", async () => {
    // 90 unclassified files: three Jev batches of 30, each answering every file unsure.
    const paths = Array.from({ length: 90 }, (_, i) => `src/file${String(i).padStart(2, "0")}.ts`);
    const base = analyzeClassifications(makeInventory([...paths, "src/index.ts"]), emptyImports);
    mockedAskJev.mockImplementation(async (request: { questions: Record<string, unknown> }) => ({
      model: "jev-1.13.0",
      answers: Object.fromEntries(
        Object.keys(request.questions).map((id) => [id, { type: "choice" as const, confidence: 0.5, choice: "service", probabilities: { service: 0.3, none: 0.3, utility: 0.4 } }]),
      ),
      tokenUsage: { input: 10, output: 1 },
    }));
    // A non-empty answer, so no attempt is retried; the file named need not be in the chunk.
    mockedCallClaude.mockResolvedValue({ text: '[{"path":"src/elsewhere.ts","archetype":"utility","reason":"x"}]' });

    await enrichClassificationsWithLLM(base, makeInventory([...paths, "src/index.ts"]), emptyImports);

    expect(mockedAskJev).toHaveBeenCalledTimes(3);
    // 90 escalations at ESCALATION_BATCH_SIZE (40): 40 + 40 + 10, not one call per Jev batch.
    expect(mockedCallClaude).toHaveBeenCalledTimes(3);
    const sizes = mockedCallClaude.mock.calls.map((c) => new Set(String(c[0]).match(/src\/file\d\d\.ts/g) ?? []).size);
    expect(sizes).toEqual([40, 40, 10]);
    expect(new Set(mockedCallClaude.mock.calls.flatMap((c) => String(c[0]).match(/src\/file\d\d\.ts/g) ?? [])).size).toBe(90);
  });

  it("takes a none at 0.45 as the answer, not an escalation", async () => {
    const base = analyzeClassifications(makeInventory(["src/a.ts", "src/index.ts"]), emptyImports);
    mockedAskJev.mockResolvedValueOnce({
      model: "jev-1.13.0",
      answers: { f0: { type: "choice", confidence: 0.5, choice: "none", probabilities: { none: 0.45, service: 0.3, utility: 0.25 } } },
      tokenUsage: { input: 10, output: 1 },
    });
    const result = await enrichClassificationsWithLLM(base, makeInventory(["src/a.ts", "src/index.ts"]), emptyImports);
    expect(mockedCallClaude).not.toHaveBeenCalled();
    expect(result.updatedFiles).toEqual([]);
  });
});
