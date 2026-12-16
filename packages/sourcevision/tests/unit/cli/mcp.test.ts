import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createSourcevisionMcpServer, startMcpServer, TESTS_MAP_ZONE_CAP } from "../../../src/cli/mcp.js";
import { computeReadinessForProject, READINESS_CAVEAT } from "../../../src/cli/commands/readiness.js";
import { DATA_FILES } from "../../../src/schema/data-files.js";
import type { SdlcProfile, TestsMap } from "../../../src/schema/v1.js";

const EXPECTED_TOOLS = [
  "get_overview",
  "get_zone",
  "get_file_info",
  "get_imports",
  "get_route_tree",
  "search_files",
  "get_findings",
  "get_next_steps",
  "get_classifications",
  "set_file_archetype",
  "get_readiness",
  "get_tests_map",
];

const EXPECTED_RESOURCES = ["summary", "zones", "routes"];

/** Minimal manifest for testing. */
function minimalManifest() {
  return {
    version: "0.1.0",
    timestamp: new Date().toISOString(),
    targetPath: "/tmp/test-project",
    svDir: "/tmp/test-project/.sourcevision",
    gitBranch: "main",
    gitSha: "abc1234567890",
    phases: [],
    enrichment: {},
    tokenUsage: {},
  };
}

/** An SDLC profile that found nothing — every section present and empty. */
function emptySdlcProfile(): SdlcProfile {
  return {
    schemaVersion: "1.0.0",
    commands: [],
    tests: { frameworks: [], suites: [] },
    ci: [],
    cd: [],
    rollback: [],
    migrations: [],
    featureFlags: [],
    qualityGates: [],
    observability: [],
    containers: [],
    iac: [],
    parseFailures: [],
  };
}

/** Minimal inventory for testing. */
function minimalInventory() {
  return {
    version: "0.1.0",
    summary: {
      totalFiles: 2,
      totalLines: 100,
      byLanguage: { TypeScript: 2 },
      byRole: { source: 2 },
    },
    files: [
      { path: "src/index.ts", language: "TypeScript", role: "source", lines: 50 },
      { path: "src/utils.ts", language: "TypeScript", role: "source", lines: 50 },
    ],
  };
}

describe("Sourcevision MCP server factory", () => {
  let tmpDir: string;
  let svDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "sv-mcp-test-"));
    svDir = join(tmpDir, ".sourcevision");
    await mkdir(svDir, { recursive: true });

    // Write minimal analysis data
    await writeFile(join(svDir, DATA_FILES.manifest), JSON.stringify(minimalManifest()), "utf-8");
    await writeFile(join(svDir, DATA_FILES.inventory), JSON.stringify(minimalInventory()), "utf-8");
    await writeFile(join(svDir, DATA_FILES.imports), JSON.stringify({
      version: "0.1.0",
      summary: { totalEdges: 1, totalExternal: 0, circularCount: 0, circulars: [] },
      edges: [{ from: "src/index.ts", to: "src/utils.ts", specifiers: ["*"] }],
    }), "utf-8");
    await writeFile(join(svDir, DATA_FILES.zones), JSON.stringify({
      version: "0.1.0",
      zones: [],
      crossings: [],
      unzoned: [],
      findings: [],
    }), "utf-8");
    await writeFile(join(svDir, DATA_FILES.components), JSON.stringify({
      version: "0.1.0",
      summary: { totalComponents: 0, totalRouteModules: 0, totalServerRoutes: 0, routeConventions: [] },
      components: [],
      routeModules: [],
      routeTree: [],
      serverRoutes: [],
    }), "utf-8");
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("createSourcevisionMcpServer returns an McpServer without connecting a transport", () => {
    const server = createSourcevisionMcpServer(tmpDir);
    expect(server).toBeDefined();
    expect(server.isConnected()).toBe(false);
  });

  it("registers all expected tools", async () => {
    const server = createSourcevisionMcpServer(tmpDir);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    const client = new Client({ name: "test-client", version: "1.0.0" });
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    const { tools } = await client.listTools();
    const toolNames = tools.map((t) => t.name).sort();

    expect(toolNames).toEqual([...EXPECTED_TOOLS].sort());

    await client.close();
    await server.close();
  });

  it("registers all expected resources", async () => {
    const server = createSourcevisionMcpServer(tmpDir);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    const client = new Client({ name: "test-client", version: "1.0.0" });
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    const { resources } = await client.listResources();
    const resourceNames = resources.map((r) => r.name).sort();

    expect(resourceNames).toEqual([...EXPECTED_RESOURCES].sort());

    await client.close();
    await server.close();
  });

  it("tools work identically regardless of transport (via InMemoryTransport)", async () => {
    const server = createSourcevisionMcpServer(tmpDir);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    const client = new Client({ name: "test-client", version: "1.0.0" });
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    // Call get_overview — should return project summary
    const result = await client.callTool({ name: "get_overview", arguments: {} });
    expect(result.isError).toBeFalsy();

    const content = result.content as Array<{ type: string; text: string }>;
    expect(content).toHaveLength(1);
    expect(content[0].type).toBe("text");

    const parsed = JSON.parse(content[0].text);
    expect(parsed.project).toBe("test-project");
    expect(parsed.files).toBe(2);
    expect(parsed.lines).toBe(100);

    await client.close();
    await server.close();
  });

  it.each([
    ["/a/b", "b"],
    ["C:\\Users\\runner\\Temp\\b", "b"],
    ["C:\\x\\b\\", "b"],
  ])("get_overview project is the last segment of targetPath %s", async (targetPath, expected) => {
    await writeFile(
      join(svDir, DATA_FILES.manifest),
      JSON.stringify({ ...minimalManifest(), targetPath }),
      "utf-8",
    );
    const server = createSourcevisionMcpServer(tmpDir);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    const result = await client.callTool({ name: "get_overview", arguments: {} });
    const content = result.content as Array<{ type: string; text: string }>;
    expect(JSON.parse(content[0].text).project).toBe(expected);

    await client.close();
    await server.close();
  });

  it("can connect multiple transports sequentially (stdio then HTTP pattern)", async () => {
    // First connection (simulating stdio)
    const server1 = createSourcevisionMcpServer(tmpDir);
    const [ct1, st1] = InMemoryTransport.createLinkedPair();
    const client1 = new Client({ name: "stdio-client", version: "1.0.0" });
    await server1.connect(st1);
    await client1.connect(ct1);

    const result1 = await client1.callTool({ name: "get_overview", arguments: {} });
    const content1 = result1.content as Array<{ type: string; text: string }>;
    const parsed1 = JSON.parse(content1[0].text);

    await client1.close();
    await server1.close();

    // Second connection (simulating HTTP)
    const server2 = createSourcevisionMcpServer(tmpDir);
    const [ct2, st2] = InMemoryTransport.createLinkedPair();
    const client2 = new Client({ name: "http-client", version: "1.0.0" });
    await server2.connect(st2);
    await client2.connect(ct2);

    const result2 = await client2.callTool({ name: "get_overview", arguments: {} });
    const content2 = result2.content as Array<{ type: string; text: string }>;
    const parsed2 = JSON.parse(content2[0].text);

    // Same data regardless of transport
    expect(parsed2.project).toBe(parsed1.project);
    expect(parsed2.files).toBe(parsed1.files);

    await client2.close();
    await server2.close();
  });

  it("startMcpServer is exported for backward compatibility", () => {
    expect(typeof startMcpServer).toBe("function");
  });

  it("returns fresh data after analysis files are updated", async () => {
    const server = createSourcevisionMcpServer(tmpDir);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    // Initial call — totalFiles should be 2
    const result1 = await client.callTool({ name: "get_overview", arguments: {} });
    const content1 = result1.content as Array<{ type: string; text: string }>;
    expect(JSON.parse(content1[0].text).files).toBe(2);

    // Update inventory with different totalFiles and touch manifest to bump mtime
    const updatedInventory = { ...minimalInventory(), summary: { ...minimalInventory().summary, totalFiles: 5 } };
    await writeFile(join(svDir, DATA_FILES.inventory), JSON.stringify(updatedInventory), "utf-8");
    // Ensure mtime changes (filesystem granularity)
    await new Promise((r) => setTimeout(r, 50));
    await writeFile(join(svDir, DATA_FILES.manifest), JSON.stringify(minimalManifest()), "utf-8");

    // Second call — should pick up updated data
    const result2 = await client.callTool({ name: "get_overview", arguments: {} });
    const content2 = result2.content as Array<{ type: string; text: string }>;
    expect(JSON.parse(content2[0].text).files).toBe(5);

    await client.close();
    await server.close();
  });

  it("factory is re-exported from public API", async () => {
    const publicApi = await import("../../../src/public.js");
    expect(typeof publicApi.createSourcevisionMcpServer).toBe("function");
  });

  /**
   * `get_readiness` must answer exactly what `sourcevision readiness` prints,
   * because the two are the same question asked over different transports. The
   * tool scores on demand rather than serving `readiness.json`, so the
   * agreement holds even when that file is stale or missing.
   */
  describe("get_readiness", () => {
    async function connect() {
      const server = createSourcevisionMcpServer(tmpDir);
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "test-client", version: "1.0.0" });
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      return { server, client };
    }

    it("explains how to get a profile when none has been analyzed, as an error", async () => {
      const { server, client } = await connect();

      const result = await client.callTool({ name: "get_readiness", arguments: {} });
      const content = result.content as Array<{ type: string; text: string }>;
      expect(content[0].text).toContain("No SDLC profile found");
      expect(content[0].text).toContain("sourcevision analyze");
      // A client that branches on isError must not read the explanation as a
      // scorecard.
      expect(result.isError).toBe(true);

      await client.close();
      await server.close();
    });

    it("reports a profile that is not a profile as an error, not a crash", async () => {
      await writeFile(join(svDir, DATA_FILES.sdlcProfile), JSON.stringify({ schemaVersion: "1.0.0" }), "utf-8");
      const { server, client } = await connect();

      const result = await client.callTool({ name: "get_readiness", arguments: {} });
      const content = result.content as Array<{ type: string; text: string }>;
      expect(result.isError).toBe(true);
      expect(content[0].text).toMatch(/does not match the schema/);
      expect(content[0].text).toContain("sourcevision analyze");
      // zod 4 words a missing field as "expected array, received undefined",
      // so match the crash itself rather than the bare word "undefined".
      expect(content[0].text).not.toMatch(/TypeError|Cannot read propert/);

      await client.close();
      await server.close();
    });

    it("returns the same score the CLI computes, plus the heuristic caveat", async () => {
      await writeFile(
        join(svDir, DATA_FILES.sdlcProfile),
        JSON.stringify(emptySdlcProfile()),
        "utf-8",
      );
      const { server, client } = await connect();

      const result = await client.callTool({ name: "get_readiness", arguments: {} });
      expect(result.isError).toBeFalsy();

      const content = result.content as Array<{ type: string; text: string }>;
      const payload = JSON.parse(content[0].text);
      const fromCli = computeReadinessForProject(tmpDir);

      expect(payload.overall).toBe(fromCli.overall);
      expect(payload.dimensions).toEqual(fromCli.dimensions);
      expect(payload.suggestions).toEqual(fromCli.suggestions);
      expect(payload.caveat).toBe(READINESS_CAVEAT);

      await client.close();
      await server.close();
    });

    it("scores the profile on disk rather than serving a stale readiness.json", async () => {
      await writeFile(
        join(svDir, DATA_FILES.sdlcProfile),
        JSON.stringify(emptySdlcProfile()),
        "utf-8",
      );
      // A readiness.json left over from an earlier run, claiming a score the
      // profile beside it cannot support. The tool must ignore it.
      await writeFile(
        join(svDir, DATA_FILES.readiness),
        JSON.stringify({ overall: 99, dimensions: {}, suggestions: [] }),
        "utf-8",
      );
      const { server, client } = await connect();

      const result = await client.callTool({ name: "get_readiness", arguments: {} });
      const content = result.content as Array<{ type: string; text: string }>;
      expect(JSON.parse(content[0].text).overall).not.toBe(99);

      await client.close();
      await server.close();
    });
  });

  describe("get_file_info tests map", () => {
    const reach = { byDepth: { "1": 1 }, byTier: { unit: 1, integration: 0, e2e: 0, unknown: 0 }, total: 1 };
    const behavior = {
      kind: "spawn", file: "tests/unit/utils.test.ts", line: 3, callee: "spawn", source: "builtin", mocked: false,
    };
    const testsMap: TestsMap = {
      schemaVersion: "1.0.0",
      summary: {
        testFiles: 1, sourceFiles: 2, sourceFilesReached: 1,
        byTier: { unit: 1, integration: 0, e2e: 0, unknown: 0 }, pairsByDepth: { "1": 1 },
      },
      tests: [{
        path: "tests/unit/utils.test.ts",
        tier: "unit",
        tierSource: "path",
        reaches: { files: [{ path: "src/utils.ts", depth: 1 }], byDepth: { "1": 1 }, functions: [] },
        behaviors: [behavior as TestsMap["tests"][number]["behaviors"][number]],
      }],
      sources: [
        {
          path: "src/index.ts", testedBy: [],
          reach: { byDepth: {}, byTier: { unit: 0, integration: 0, e2e: 0, unknown: 0 }, total: 0 },
          exportedFunctions: 1, untestedExports: ["main"],
        },
        {
          path: "src/utils.ts", testedBy: [{ test: "tests/unit/utils.test.ts", tier: "unit", depth: 1 }],
          reach, exportedFunctions: 0, untestedExports: [],
        },
      ],
    };

    async function fileInfo(path: string) {
      const server = createSourcevisionMcpServer(tmpDir);
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "test-client", version: "1.0.0" });
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const result = await client.callTool({ name: "get_file_info", arguments: { path } });
      await client.close();
      await server.close();
      expect(result.isError).toBeFalsy();
      return JSON.parse((result.content as Array<{ text: string }>)[0].text);
    }

    async function withTestFileInInventory() {
      const inventory = minimalInventory();
      inventory.files.push({ path: "tests/unit/utils.test.ts", language: "TypeScript", role: "test", lines: 10 });
      await writeFile(join(svDir, DATA_FILES.inventory), JSON.stringify(inventory), "utf-8");
      await writeFile(join(svDir, DATA_FILES.tests), JSON.stringify(testsMap), "utf-8");
    }

    it("gives a source file its nearest tests (test, tier, depth) and reach", async () => {
      await withTestFileInInventory();
      const info = await fileInfo("src/utils.ts");
      expect(info.testedBy).toEqual([{ test: "tests/unit/utils.test.ts", tier: "unit", depth: 1 }]);
      expect(info.reach).toEqual(reach);
      expect(info.testsMapNote).toBeUndefined();
    });

    it("gives an unreached source file an empty testedBy", async () => {
      await withTestFileInInventory();
      const info = await fileInfo("src/index.ts");
      expect(info.testedBy).toEqual([]);
      expect(info.reach.total).toBe(0);
    });

    it("gives a test file its tier, reach and behaviors", async () => {
      await withTestFileInInventory();
      const info = await fileInfo("tests/unit/utils.test.ts");
      expect(info.test).toEqual({
        tier: "unit",
        reaches: testsMap.tests[0].reaches,
        behaviors: [behavior],
      });
      expect(info.testedBy).toBeUndefined();
    });

    it("answers without testedBy and with a note to run analyze when tests.json is absent", async () => {
      const info = await fileInfo("src/utils.ts");
      expect(info.file.path).toBe("src/utils.ts");
      expect(info.testedBy).toBeUndefined();
      expect(info.testsMapNote).toMatch(/tests\.json.*analyze/);
    });

    it("says testedBy is the nearest tests in its description", async () => {
      const server = createSourcevisionMcpServer(tmpDir);
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "test-client", version: "1.0.0" });
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const { tools } = await client.listTools();
      await client.close();
      await server.close();
      const description = tools.find((t) => t.name === "get_file_info")?.description ?? "";
      expect(description).toMatch(/nearest tests/);
      expect(description).toMatch(/depth above 1/);
      expect(description).toMatch(/Experimental: only the fields from tests\.json/);
      expect(description).toMatch(/does not read product code, so no behavior listed does not prove a test stays inside the unit tier/);
    });
  });

  describe("get_tests_map", () => {
    const noReach = { byDepth: {}, byTier: { unit: 0, integration: 0, e2e: 0, unknown: 0 }, total: 0 };

    function source(path: string, untested: string[] = []): TestsMap["sources"][number] {
      return { path, testedBy: [], reach: noReach, exportedFunctions: untested.length, untestedExports: untested };
    }

    function test(path: string): TestsMap["tests"][number] {
      return {
        path, tier: "unit", tierSource: "path",
        reaches: { files: [{ path: "src/a.ts", depth: 1 }], byDepth: { "1": 1 }, functions: [] },
        behaviors: [],
      };
    }

    /** Zone "core" holds src/a.ts, src/b.ts and tests/unit/a.test.ts; "other" holds src/c.ts. */
    function testsMap(): TestsMap {
      const reached = {
        ...source("src/a.ts"),
        testedBy: [{ test: "tests/unit/a.test.ts", tier: "unit" as const, depth: 1 }],
        reach: { byDepth: { "1": 1 }, byTier: { unit: 1, integration: 0, e2e: 0, unknown: 0 }, total: 1 },
      };
      return {
        schemaVersion: "1.0.0",
        summary: {
          testFiles: 1, sourceFiles: 3, sourceFilesReached: 1,
          byTier: { unit: 1, integration: 0, e2e: 0, unknown: 0 }, pairsByDepth: { "1": 1 },
        },
        tests: [test("tests/unit/a.test.ts")],
        sources: [reached, source("src/b.ts", ["parse"]), source("src/c.ts", ["run"])],
      };
    }

    async function writeZones(zones: Array<{ id: string; files: string[] }>) {
      await writeFile(join(svDir, DATA_FILES.zones), JSON.stringify({
        version: "0.1.0",
        zones: zones.map((z) => ({
          id: z.id, name: z.id, description: "", files: z.files, entryPoints: [], cohesion: 1, coupling: 0,
        })),
        crossings: [], unzoned: [], findings: [],
      }), "utf-8");
    }

    async function call(args: Record<string, unknown>) {
      const server = createSourcevisionMcpServer(tmpDir);
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "test-client", version: "1.0.0" });
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const result = await client.callTool({ name: "get_tests_map", arguments: args });
      await client.close();
      await server.close();
      return { isError: result.isError, text: (result.content as Array<{ text: string }>)[0].text };
    }

    beforeEach(async () => {
      await writeFile(join(svDir, DATA_FILES.tests), JSON.stringify(testsMap()), "utf-8");
      await writeZones([
        { id: "core", files: ["src/a.ts", "src/b.ts", "tests/unit/a.test.ts"] },
        { id: "other", files: ["src/c.ts"] },
      ]);
    });

    it.each([[{}], [{ path: "src/a.ts", zone: "core" }]])("refuses %j: exactly one of path or zone", async (args) => {
      const { isError, text } = await call(args);
      expect(isError).toBe(true);
      expect(text).toMatch(/exactly one of path or zone/);
    });

    it("returns a source file's entry and nothing else", async () => {
      const { isError, text } = await call({ path: "src/b.ts" });
      expect(isError).toBeFalsy();
      expect(JSON.parse(text)).toEqual({ source: testsMap().sources[1] });
    });

    it("returns a test file's entry", async () => {
      const { text } = await call({ path: "tests/unit/a.test.ts" });
      expect(JSON.parse(text)).toEqual({ test: testsMap().tests[0] });
    });

    it("returns a zone's files only, with counts", async () => {
      const result = JSON.parse((await call({ zone: "core" })).text);
      expect(result.sources.map((s: { path: string }) => s.path)).toEqual(["src/a.ts", "src/b.ts"]);
      expect(result.sources[1]).toEqual({ path: "src/b.ts", testedBy: [], reach: noReach, untestedExports: ["parse"] });
      expect(result.tests).toEqual([{ path: "tests/unit/a.test.ts", tier: "unit", directlyReachedFiles: 1 }]);
      expect(result.counts).toEqual({
        sourceFiles: 2, sourceFilesReached: 1, sourceFilesWithUntestedExports: 1,
        testFiles: 1, testFilesByTier: { unit: 1, integration: 0, e2e: 0, unknown: 0 },
      });
      expect(result.capped).toBe(false);
    });

    it("leaves a fixture test out of a zone's counts and lists it with fixture: true; get_file_info keeps the flag", async () => {
      const fixturePath = "tests/fixtures/app/tests/unit/s.test.ts";
      await writeFile(join(svDir, DATA_FILES.tests), JSON.stringify({
        ...testsMap(), tests: [test("tests/unit/a.test.ts"), { ...test(fixturePath), fixture: true }],
      }), "utf-8");
      await writeZones([{ id: "core", files: ["src/a.ts", "src/b.ts", "tests/unit/a.test.ts", fixturePath] }]);
      const inventory = minimalInventory();
      inventory.files.push({ path: fixturePath, language: "TypeScript", role: "test", lines: 5 });
      await writeFile(join(svDir, DATA_FILES.inventory), JSON.stringify(inventory), "utf-8");

      const result = JSON.parse((await call({ zone: "core" })).text);
      expect(result.counts.testFiles).toBe(1);
      expect(result.counts.testFilesByTier.unit).toBe(1);
      expect(result.tests).toEqual([
        { path: "tests/unit/a.test.ts", tier: "unit", directlyReachedFiles: 1 },
        { path: fixturePath, tier: "unit", directlyReachedFiles: 1, fixture: true },
      ]);

      const server = createSourcevisionMcpServer(tmpDir);
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "test-client", version: "1.0.0" });
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const info = await client.callTool({ name: "get_file_info", arguments: { path: fixturePath } });
      const { tools } = await client.listTools();
      await client.close();
      await server.close();
      expect(JSON.parse((info.content as Array<{ text: string }>)[0].text).test.fixture).toBe(true);
      for (const name of ["get_tests_map", "get_file_info"]) {
        const description = tools.find((t) => t.name === name)?.description ?? "";
        expect(description).toMatch(/importOnly/);
        expect(description).toMatch(/loopback/);
        expect(description).toMatch(/fixture/);
      }
    });

    it("caps a zone's entries and states the uncapped counts", async () => {
      const total = TESTS_MAP_ZONE_CAP + 7;
      const paths = Array.from({ length: total }, (_, i) => `src/m${String(i).padStart(3, "0")}.ts`);
      await writeFile(join(svDir, DATA_FILES.tests), JSON.stringify({
        ...testsMap(), sources: paths.map((p) => source(p, ["f"])),
      }), "utf-8");
      await writeZones([{ id: "big", files: paths }]);
      const result = JSON.parse((await call({ zone: "big" })).text);
      expect(result.sources).toHaveLength(TESTS_MAP_ZONE_CAP);
      expect(result.counts.sourceFiles).toBe(total);
      expect(result.counts.sourceFilesWithUntestedExports).toBe(total);
      expect(result.capped).toBe(true);
    });

    it("answers an unknown path or zone with the not-found text", async () => {
      expect((await call({ path: "src/nope.ts" })).text).toBe('File "src/nope.ts" not found in the tests map.');
      expect((await call({ zone: "nope" })).text).toBe('Zone "nope" not found. Available: core, other');
    });

    it("answers with a note to run analyze when tests.json is absent", async () => {
      await rm(join(svDir, DATA_FILES.tests));
      for (const args of [{ path: "src/a.ts" }, { zone: "core" }]) {
        const { isError, text } = await call(args);
        expect(isError).toBeFalsy();
        expect(text).toMatch(/No tests\.json yet.*analyze/);
      }
    });

    it("states the map's limits and that its result is experimental", async () => {
      const server = createSourcevisionMcpServer(tmpDir);
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "test-client", version: "1.0.0" });
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const { tools } = await client.listTools();
      await client.close();
      await server.close();
      const description = tools.find((t) => t.name === "get_tests_map")?.description ?? "";
      expect(description).toMatch(/Experimental: the result/);
      expect(description).toMatch(/static and can miss coverage through a spawned CLI/);
      expect(description).toMatch(/Only a behavior with mocked === false is known to be real/);
      expect(description).toMatch(/absent mocked means the analysis cannot tell/);
      expect(description).toMatch(/untestedExports can include functions that tests do call/);
      expect(description).toMatch(/does not read product code, so no behavior listed does not prove a test stays inside the unit tier/);
    });
  });
});
