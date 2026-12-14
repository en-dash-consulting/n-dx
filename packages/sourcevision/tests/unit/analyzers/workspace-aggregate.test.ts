import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdirSync, writeFileSync, rmSync, mkdtempSync, readFileSync, existsSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  loadWorkspaceConfig,
  saveWorkspaceConfig,
  resolveWorkspaceMembers,
  aggregateInventory,
  aggregateImports,
  aggregateZones,
  writeWorkspaceOutput,
  getWorkspaceStatus,
  getWorkspaceEdgeCounts,
  resolveMembers,
} from "../../../src/analyzers/workspace-aggregate.js";
import { cmdWorkspace } from "../../../src/cli/commands/workspace.js";
import { detectSubAnalyses, type SubAnalysis } from "../../../src/analyzers/workspace.js";
import type {
  Zone,
  ZoneCrossing,
  Zones,
  Inventory,
  FileEntry,
  Imports,
  ExternalImport,
  ImportEdge,
  Manifest,
  WorkspaceConfig,
} from "../../../src/schema/index.js";

// ── Helpers ─────────────────────────────────────────────────────────────────

function makeManifest(overrides?: Partial<Manifest>): Manifest {
  return {
    schemaVersion: "1.0.0",
    toolVersion: "0.1.0",
    analyzedAt: "2024-01-01T00:00:00Z",
    targetPath: "/test",
    modules: {},
    ...overrides,
  };
}

function makeZone(id: string, files: string[], overrides?: Partial<Zone>): Zone {
  return {
    id,
    name: id.charAt(0).toUpperCase() + id.slice(1),
    description: `${files.length} files`,
    files,
    entryPoints: files.length > 0 ? [files[0]] : [],
    cohesion: 0.8,
    coupling: 0.2,
    ...overrides,
  };
}

function makeZones(zones: Zone[], crossings: ZoneCrossing[] = []): Zones {
  return { zones, crossings, unzoned: [] };
}

function makeFileEntry(filePath: string): FileEntry {
  return {
    path: filePath,
    size: 100,
    language: "TypeScript",
    lineCount: 10,
    hash: "abc123",
    role: "source",
    category: "misc",
  };
}

function makeInventory(files: string[]): Inventory {
  return {
    files: files.map(makeFileEntry),
    summary: {
      totalFiles: files.length,
      totalLines: files.length * 10,
      byLanguage: {},
      byRole: {},
      byCategory: {},
    },
  };
}

function makeImports(
  edges: ImportEdge[] = [],
  externals: ExternalImport[] = [],
): Imports {
  return {
    edges,
    external: externals,
    summary: {
      totalEdges: edges.length,
      totalExternal: externals.length,
      circularCount: 0,
      circulars: [],
      mostImported: [],
      avgImportsPerFile: 0,
    },
  };
}

function makeSubAnalysis(
  id: string,
  prefix: string,
  zones: Zone[],
  opts?: {
    externals?: ExternalImport[];
    crossings?: ZoneCrossing[];
    edges?: ImportEdge[];
    inventoryFiles?: string[];
    unzoned?: string[];
  },
): SubAnalysis {
  const allFiles = opts?.inventoryFiles ?? zones.flatMap((z) => z.files);
  return {
    id,
    prefix,
    svDir: `/workspace/${prefix}/.sourcevision`,
    manifest: makeManifest({ targetPath: `/workspace/${prefix}` }),
    zones: {
      ...makeZones(zones, opts?.crossings),
      unzoned: opts?.unzoned ?? [],
    },
    inventory: makeInventory(allFiles),
    imports: makeImports(opts?.edges, opts?.externals),
  };
}

// ── Temp dir management ─────────────────────────────────────────────────────

let tmpDir: string;

function createTmpDir(): string {
  return mkdtempSync(join(tmpdir(), "sv-ws-test-"));
}

function setupMemberDir(
  rootDir: string,
  memberPath: string,
  manifest?: Manifest,
  zones?: Zones,
  inventory?: Inventory,
): void {
  const memberDir = join(rootDir, memberPath);
  const svDir = join(memberDir, ".sourcevision");
  mkdirSync(svDir, { recursive: true });

  writeFileSync(
    join(svDir, "manifest.json"),
    JSON.stringify(manifest ?? makeManifest({ targetPath: memberDir }), null, 2),
  );

  if (zones) {
    writeFileSync(join(svDir, "zones.json"), JSON.stringify(zones, null, 2));
  }
  if (inventory) {
    writeFileSync(join(svDir, "inventory.json"), JSON.stringify(inventory, null, 2));
  }
}

// ── loadWorkspaceConfig ─────────────────────────────────────────────────────

describe("loadWorkspaceConfig", () => {
  beforeEach(() => { tmpDir = createTmpDir(); });
  afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });

  it("returns null when .n-dx.json does not exist", () => {
    expect(loadWorkspaceConfig(tmpDir)).toBeNull();
  });

  it("returns null when .n-dx.json has no sourcevision key", () => {
    writeFileSync(join(tmpDir, ".n-dx.json"), JSON.stringify({ rex: {} }));
    expect(loadWorkspaceConfig(tmpDir)).toBeNull();
  });

  it("returns null when sourcevision has no workspace key", () => {
    writeFileSync(join(tmpDir, ".n-dx.json"), JSON.stringify({
      sourcevision: { archetypes: {} },
    }));
    expect(loadWorkspaceConfig(tmpDir)).toBeNull();
  });

  it("returns null when workspace has no members array", () => {
    writeFileSync(join(tmpDir, ".n-dx.json"), JSON.stringify({
      sourcevision: { workspace: {} },
    }));
    expect(loadWorkspaceConfig(tmpDir)).toBeNull();
  });

  it("loads workspace config with members", () => {
    const config: WorkspaceConfig = {
      members: [
        { path: "packages/api", name: "api" },
        { path: "packages/web" },
      ],
    };
    writeFileSync(join(tmpDir, ".n-dx.json"), JSON.stringify({
      sourcevision: { workspace: config },
    }));

    const result = loadWorkspaceConfig(tmpDir);
    expect(result).toEqual(config);
  });

  it("returns config with empty members array", () => {
    writeFileSync(join(tmpDir, ".n-dx.json"), JSON.stringify({
      sourcevision: { workspace: { members: [] } },
    }));

    const result = loadWorkspaceConfig(tmpDir);
    expect(result).toEqual({ members: [] });
  });
});

// ── saveWorkspaceConfig ─────────────────────────────────────────────────────

describe("saveWorkspaceConfig", () => {
  beforeEach(() => { tmpDir = createTmpDir(); });
  afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });

  it("creates .n-dx.json when it does not exist", () => {
    saveWorkspaceConfig(tmpDir, { members: [{ path: "packages/api" }] });

    const result = loadWorkspaceConfig(tmpDir);
    expect(result).toEqual({ members: [{ path: "packages/api" }] });
  });

  it("preserves existing config keys", () => {
    writeFileSync(join(tmpDir, ".n-dx.json"), JSON.stringify({
      rex: { someKey: "value" },
      sourcevision: { archetypes: { custom: [] } },
    }));

    saveWorkspaceConfig(tmpDir, { members: [{ path: "packages/web" }] });

    const raw = JSON.parse(
      readFileSync(join(tmpDir, ".n-dx.json"), "utf-8"),
    );
    expect(raw.rex).toEqual({ someKey: "value" });
    expect(raw.sourcevision.archetypes).toEqual({ custom: [] });
    expect(raw.sourcevision.workspace.members).toEqual([{ path: "packages/web" }]);
  });
});

// ── resolveWorkspaceMembers ─────────────────────────────────────────────────

describe("resolveWorkspaceMembers", () => {
  beforeEach(() => { tmpDir = createTmpDir(); });
  afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });

  it("loads members with manifest, zones, inventory", () => {
    const zones = makeZones([makeZone("core", ["src/index.ts"])]);
    const inventory = makeInventory(["src/index.ts"]);
    setupMemberDir(tmpDir, "packages/api", undefined, zones, inventory);

    const members = resolveWorkspaceMembers(tmpDir, {
      members: [{ path: "packages/api", name: "api" }],
    });

    expect(members).toHaveLength(1);
    expect(members[0].id).toBe("api");
    expect(members[0].prefix).toBe("packages/api");
    expect(members[0].zones).toBeDefined();
    expect(members[0].inventory).toBeDefined();
  });

  it("throws when member has no .sourcevision/manifest.json", () => {
    mkdirSync(join(tmpDir, "packages/api"), { recursive: true });

    expect(() =>
      resolveWorkspaceMembers(tmpDir, {
        members: [{ path: "packages/api" }],
      }),
    ).toThrow(/has not been analyzed/);
  });

  it("uses directory basename as name when not specified", () => {
    setupMemberDir(tmpDir, "packages/my-api");

    const members = resolveWorkspaceMembers(tmpDir, {
      members: [{ path: "packages/my-api" }],
    });

    expect(members[0].id).toBe("my-api");
  });

  it("sorts members by prefix", () => {
    setupMemberDir(tmpDir, "packages/web");
    setupMemberDir(tmpDir, "packages/api");

    const members = resolveWorkspaceMembers(tmpDir, {
      members: [
        { path: "packages/web" },
        { path: "packages/api" },
      ],
    });

    expect(members[0].prefix).toBe("packages/api");
    expect(members[1].prefix).toBe("packages/web");
  });
});

// ── members outside the project root ────────────────────────────────────────

describe("workspace members outside the project root", () => {
  // Links are junctions, so Windows needs no privilege.
  const link = (target: string, path: string) => {
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(target, path, "junction");
  };
  let proj: string;
  let outside: string;

  beforeEach(() => {
    tmpDir = createTmpDir();
    proj = join(tmpDir, "proj");
    outside = join(tmpDir, "other-project");
    setupMemberDir(proj, "packages/api", undefined, makeZones([makeZone("core", ["src/index.ts"])]), makeInventory(["src/index.ts"]));
    setupMemberDir(tmpDir, "other-project", undefined, makeZones([makeZone("secretzone", ["lib/x.ts"])]), makeInventory(["lib/x.ts"]));
  });
  afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });

  /** Runs `sv workspace` on `proj` with `api` plus `member`; returns the error it throws. */
  async function aggregateWith(member: string): Promise<Error> {
    saveWorkspaceConfig(proj, { members: [{ path: "packages/api" }, { path: member }] });
    let error: unknown;
    try {
      await cmdWorkspace([proj]);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(Error);
    // Nothing was aggregated, so nothing from the outside member reached the output.
    expect(existsSync(join(proj, ".sourcevision", "zones.json"))).toBe(false);
    expect(existsSync(join(proj, ".sourcevision", "inventory.json"))).toBe(false);
    return error as Error;
  }

  it("refuses a member listed by a relative path that leaves the root", async () => {
    expect((await aggregateWith("../other-project")).message).toMatch(/Member "\.\.\/other-project" resolves outside the project root/);
  });

  it("refuses a member that is a symlink inside the root pointing out", async () => {
    link(outside, join(proj, "vendor", "other"));
    expect((await aggregateWith("vendor/other")).message).toMatch(/Member "vendor\/other" resolves outside the project root/);
  });

  it("refuses a member whose analysis directory is a symlink pointing out", async () => {
    mkdirSync(join(proj, "packages", "inner"), { recursive: true });
    link(join(outside, ".sourcevision"), join(proj, "packages", "inner", ".sourcevision"));
    expect((await aggregateWith("packages/inner")).message).toMatch(/Member "packages\/inner" has its analysis directory outside the project root/);
  });

  it("reports a refused member in the status without reading its analysis", () => {
    link(outside, join(proj, "vendor", "other"));
    const statuses = getWorkspaceStatus(proj, { members: [{ path: "packages/api" }, { path: "vendor/other" }] });
    expect(statuses[0]).toMatchObject({ path: "packages/api", analyzed: true, zoneCount: 1 });
    expect(statuses[1]).toEqual({ name: "other", path: "vendor/other", analyzed: false, refused: "resolves outside the project root" });
  });

  it("refuses to add an outside member with --add, and saves nothing", async () => {
    saveWorkspaceConfig(proj, { members: [{ path: "packages/api" }] });
    link(outside, join(proj, "vendor", "other"));
    for (const member of ["../other-project", "vendor/other"]) {
      await expect(cmdWorkspace(["--add", "packages/web", "--add", member, proj]))
        .rejects.toThrow(`Member "${member}" resolves outside the project root`);
      expect(loadWorkspaceConfig(proj)).toEqual({ members: [{ path: "packages/api" }] });
    }
    await cmdWorkspace(["--add", "packages/web", proj]);
    expect(loadWorkspaceConfig(proj)?.members.map((m) => m.path)).toEqual(["packages/api", "packages/web"]);
  });

  it("adds a member that does not exist yet when the project is reached through a symlinked parent", async () => {
    // macOS's temp directory is /var/folders/…, really /private/var/folders/…:
    // the root resolves through the link while a missing member cannot.
    const viaLink = join(tmpDir, "via-link");
    link(tmpDir, viaLink);
    const linkedProj = join(viaLink, "proj");
    saveWorkspaceConfig(linkedProj, { members: [{ path: "packages/api" }] });
    await cmdWorkspace(["--add", "packages/not-yet", linkedProj]);
    expect(loadWorkspaceConfig(linkedProj)?.members.map((m) => m.path)).toEqual(["packages/api", "packages/not-yet"]);
    await expect(cmdWorkspace(["--add", "../other-project", linkedProj])).rejects.toThrow(/resolves outside the project root/);
  });

  it("still aggregates members inside the root", async () => {
    saveWorkspaceConfig(proj, { members: [{ path: "packages/api" }] });
    await cmdWorkspace([proj]);
    expect(readFileSync(join(proj, ".sourcevision", "zones.json"), "utf-8")).toContain("packages/api");
  });

  // ── a single analysis file symlinked out of a real .sourcevision/ ──────────

  /**
   * Symlink one file. Windows needs Developer Mode or admin for a file link
   * (a junction is directories only), so the test skips where it cannot.
   */
  function fileLink(target: string, path: string, skip: () => void): void {
    try {
      symlinkSync(target, path, "file");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EPERM") skip();
      throw err;
    }
  }

  it("does not read an analysis file that is a symlink pointing out of the root", async (ctx) => {
    setupMemberDir(proj, "packages/inner", undefined, undefined, makeInventory(["src/inner.ts"]));
    fileLink(join(outside, ".sourcevision", "zones.json"), join(proj, "packages", "inner", ".sourcevision", "zones.json"), () => ctx.skip());
    saveWorkspaceConfig(proj, { members: [{ path: "packages/api" }, { path: "packages/inner" }] });

    await cmdWorkspace([proj]);

    const zones = readFileSync(join(proj, ".sourcevision", "zones.json"), "utf-8");
    expect(zones).toContain("packages/api");
    expect(zones).not.toContain("secretzone");
    expect(readFileSync(join(proj, ".sourcevision", "inventory.json"), "utf-8")).toContain("packages/inner/src/inner.ts");
    expect(getWorkspaceStatus(proj, { members: [{ path: "packages/inner" }] })[0].zoneCount).toBeUndefined();
  });

  it("refuses a member whose manifest is a symlink pointing out of the root", async (ctx) => {
    mkdirSync(join(proj, "packages", "inner", ".sourcevision"), { recursive: true });
    fileLink(join(outside, ".sourcevision", "manifest.json"), join(proj, "packages", "inner", ".sourcevision", "manifest.json"), () => ctx.skip());
    expect((await aggregateWith("packages/inner")).message).toMatch(/Member "packages\/inner" has its analysis manifest outside the project root/);
  });

  it("leaves a symlinked analysis file out of an auto-detected sub-analysis", (ctx) => {
    setupMemberDir(proj, "packages/inner", undefined, undefined, makeInventory(["src/inner.ts"]));
    fileLink(join(outside, ".sourcevision", "zones.json"), join(proj, "packages", "inner", ".sourcevision", "zones.json"), () => ctx.skip());
    const inner = detectSubAnalyses(proj).find((sub) => sub.prefix === "packages/inner");
    expect(inner?.inventory?.files.map((f) => f.path)).toEqual(["src/inner.ts"]);
    expect(inner?.zones).toBeUndefined();
  });
});

// ── aggregateInventory ──────────────────────────────────────────────────────

describe("aggregateInventory", () => {
  it("prefixes file paths with member prefix", () => {
    const api = makeSubAnalysis("api", "packages/api", [
      makeZone("core", ["src/index.ts", "src/utils.ts"]),
    ]);

    const result = aggregateInventory([api]);

    expect(result.files.map((f) => f.path)).toEqual([
      "packages/api/src/index.ts",
      "packages/api/src/utils.ts",
    ]);
  });

  it("merges inventories from multiple members", () => {
    const api = makeSubAnalysis("api", "packages/api", [
      makeZone("core", ["src/index.ts"]),
    ]);
    const web = makeSubAnalysis("web", "packages/web", [
      makeZone("ui", ["src/app.tsx"]),
    ]);

    const result = aggregateInventory([api, web]);

    expect(result.files).toHaveLength(2);
    expect(result.summary.totalFiles).toBe(2);
  });

  it("computes correct summary", () => {
    const api = makeSubAnalysis("api", "packages/api", [
      makeZone("core", ["src/index.ts", "src/utils.ts"]),
    ]);

    const result = aggregateInventory([api]);

    expect(result.summary.totalFiles).toBe(2);
    expect(result.summary.totalLines).toBe(20); // 10 lines per file
    expect(result.summary.byLanguage.TypeScript).toBe(2);
  });

  it("sorts files by path", () => {
    const api = makeSubAnalysis("api", "packages/api", [
      makeZone("core", ["src/z.ts", "src/a.ts"]),
    ]);

    const result = aggregateInventory([api]);

    expect(result.files[0].path).toBe("packages/api/src/a.ts");
    expect(result.files[1].path).toBe("packages/api/src/z.ts");
  });

  it("handles members with no inventory", () => {
    const api: SubAnalysis = {
      id: "api",
      prefix: "packages/api",
      svDir: "/test/.sourcevision",
      manifest: makeManifest(),
    };

    const result = aggregateInventory([api]);
    expect(result.files).toHaveLength(0);
  });
});

// ── aggregateImports ────────────────────────────────────────────────────────

describe("aggregateImports", () => {
  it("prefixes internal edge paths", () => {
    const api = makeSubAnalysis("api", "packages/api", [], {
      edges: [
        { from: "src/index.ts", to: "src/utils.ts", type: "static", symbols: [] },
      ],
    });

    const result = aggregateImports([api]);

    expect(result.edges).toHaveLength(1);
    expect(result.edges[0].from).toBe("packages/api/src/index.ts");
    expect(result.edges[0].to).toBe("packages/api/src/utils.ts");
  });

  it("merges external imports with prefixed importedBy", () => {
    const api = makeSubAnalysis("api", "packages/api", [], {
      externals: [
        { package: "lodash", importedBy: ["src/utils.ts"], symbols: ["get"] },
      ],
    });
    const web = makeSubAnalysis("web", "packages/web", [], {
      externals: [
        { package: "lodash", importedBy: ["src/app.tsx"], symbols: ["map"] },
      ],
    });

    const result = aggregateImports([api, web]);

    expect(result.external).toHaveLength(1);
    expect(result.external[0].package).toBe("lodash");
    expect(result.external[0].importedBy).toContain("packages/api/src/utils.ts");
    expect(result.external[0].importedBy).toContain("packages/web/src/app.tsx");
    expect(result.external[0].symbols).toContain("get");
    expect(result.external[0].symbols).toContain("map");
  });

  it("handles members with no imports", () => {
    const api: SubAnalysis = {
      id: "api",
      prefix: "packages/api",
      svDir: "/test/.sourcevision",
      manifest: makeManifest(),
    };

    const result = aggregateImports([api]);
    expect(result.edges).toHaveLength(0);
    expect(result.external).toHaveLength(0);
  });

  it("computes summary with most imported files", () => {
    const api = makeSubAnalysis("api", "packages/api", [], {
      edges: [
        { from: "src/a.ts", to: "src/utils.ts", type: "static", symbols: [] },
        { from: "src/b.ts", to: "src/utils.ts", type: "static", symbols: [] },
      ],
    });

    const result = aggregateImports([api]);

    expect(result.summary.totalEdges).toBe(2);
    expect(result.summary.mostImported[0].path).toBe("packages/api/src/utils.ts");
    expect(result.summary.mostImported[0].count).toBe(2);
  });
});

// ── aggregateZones ──────────────────────────────────────────────────────────

describe("aggregateZones", () => {
  it("promotes zones with prefixed IDs", () => {
    const api = makeSubAnalysis("api", "packages/api", [
      makeZone("core", ["src/index.ts"]),
    ]);

    const result = aggregateZones([api]);

    expect(result.zones).toHaveLength(1);
    expect(result.zones[0].id).toBe("api:core");
  });

  it("prefixes zone file paths", () => {
    const api = makeSubAnalysis("api", "packages/api", [
      makeZone("core", ["src/index.ts", "src/utils.ts"]),
    ]);

    const result = aggregateZones([api]);

    expect(result.zones[0].files).toContain("packages/api/src/index.ts");
    expect(result.zones[0].files).toContain("packages/api/src/utils.ts");
  });

  it("promotes intra-member crossings", () => {
    const api = makeSubAnalysis("api", "packages/api", [
      makeZone("auth", ["src/auth.ts"]),
      makeZone("routes", ["src/routes.ts"]),
    ], {
      crossings: [
        { from: "src/routes.ts", to: "src/auth.ts", fromZone: "routes", toZone: "auth" },
      ],
    });

    const result = aggregateZones([api]);

    expect(result.crossings.length).toBeGreaterThanOrEqual(1);
    const crossing = result.crossings.find(
      (c) => c.fromZone === "api:routes" && c.toZone === "api:auth",
    );
    expect(crossing).toBeDefined();
    expect(crossing!.from).toBe("packages/api/src/routes.ts");
  });

  it("prefixes unzoned files", () => {
    const api = makeSubAnalysis("api", "packages/api", [
      makeZone("core", ["src/index.ts"]),
    ], { unzoned: ["README.md"] });

    const result = aggregateZones([api]);

    expect(result.unzoned).toContain("packages/api/README.md");
  });

  it("merges zones from multiple members", () => {
    const api = makeSubAnalysis("api", "packages/api", [
      makeZone("core", ["src/index.ts"]),
    ]);
    const web = makeSubAnalysis("web", "packages/web", [
      makeZone("ui", ["src/app.tsx"]),
    ]);

    const result = aggregateZones([api, web]);

    expect(result.zones).toHaveLength(2);
    expect(result.zones.map((z) => z.id).sort()).toEqual(["api:core", "web:ui"]);
  });

  it("handles members with no zones", () => {
    const api: SubAnalysis = {
      id: "api",
      prefix: "packages/api",
      svDir: "/test/.sourcevision",
      manifest: makeManifest(),
    };

    const result = aggregateZones([api]);
    expect(result.zones).toHaveLength(0);
  });
});

// ── writeWorkspaceOutput ────────────────────────────────────────────────────

describe("writeWorkspaceOutput", () => {
  beforeEach(() => { tmpDir = createTmpDir(); });
  afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });

  it("writes all output files", () => {
    const api = makeSubAnalysis("api", "packages/api", [
      makeZone("core", ["src/index.ts"]),
    ]);

    const result = writeWorkspaceOutput(tmpDir, [api]);

    const svDir = join(tmpDir, ".sourcevision");
    expect(existsSync(join(svDir, "manifest.json"))).toBe(true);
    expect(existsSync(join(svDir, "inventory.json"))).toBe(true);
    expect(existsSync(join(svDir, "imports.json"))).toBe(true);
    expect(existsSync(join(svDir, "zones.json"))).toBe(true);

    expect(result.zoneCount).toBe(1);
    expect(result.fileCount).toBe(1);
  });

  it("sets workspace: true in manifest", () => {
    const api = makeSubAnalysis("api", "packages/api", [
      makeZone("core", ["src/index.ts"]),
    ]);

    writeWorkspaceOutput(tmpDir, [api]);

    const manifest = JSON.parse(
      readFileSync(join(tmpDir, ".sourcevision/manifest.json"), "utf-8"),
    );
    expect(manifest.workspace).toBe(true);
  });

  it("includes children refs in manifest", () => {
    const api = makeSubAnalysis("api", "packages/api", [
      makeZone("core", ["src/index.ts"]),
    ]);
    const web = makeSubAnalysis("web", "packages/web", [
      makeZone("ui", ["src/app.tsx"]),
    ]);

    writeWorkspaceOutput(tmpDir, [api, web]);

    const manifest = JSON.parse(
      readFileSync(join(tmpDir, ".sourcevision/manifest.json"), "utf-8"),
    );
    expect(manifest.children).toHaveLength(2);
    expect(manifest.children[0].id).toBe("api");
    expect(manifest.children[1].id).toBe("web");
  });

  it("generates llms.txt and CONTEXT.md", () => {
    const api = makeSubAnalysis("api", "packages/api", [
      makeZone("core", ["src/index.ts"]),
    ]);

    writeWorkspaceOutput(tmpDir, [api]);

    const svDir = join(tmpDir, ".sourcevision");
    expect(existsSync(join(svDir, "llms.txt"))).toBe(true);
    expect(existsSync(join(svDir, "CONTEXT.md"))).toBe(true);
  });
});

// ── getWorkspaceStatus ──────────────────────────────────────────────────────

describe("getWorkspaceStatus", () => {
  beforeEach(() => { tmpDir = createTmpDir(); });
  afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });

  it("reports analyzed members", () => {
    setupMemberDir(tmpDir, "packages/api", makeManifest({
      analyzedAt: "2024-06-01T00:00:00Z",
    }));

    const status = getWorkspaceStatus(tmpDir, {
      members: [{ path: "packages/api", name: "api" }],
    });

    expect(status).toHaveLength(1);
    expect(status[0].analyzed).toBe(true);
    expect(status[0].analyzedAt).toBe("2024-06-01T00:00:00Z");
  });

  it("reports unanalyzed members", () => {
    mkdirSync(join(tmpDir, "packages/api"), { recursive: true });

    const status = getWorkspaceStatus(tmpDir, {
      members: [{ path: "packages/api", name: "api" }],
    });

    expect(status).toHaveLength(1);
    expect(status[0].analyzed).toBe(false);
  });

  it("reports zone and file counts", () => {
    const zones = makeZones([
      makeZone("core", ["src/a.ts", "src/b.ts"]),
      makeZone("utils", ["src/c.ts"]),
    ]);
    const inventory = makeInventory(["src/a.ts", "src/b.ts", "src/c.ts"]);
    setupMemberDir(tmpDir, "packages/api", undefined, zones, inventory);

    const status = getWorkspaceStatus(tmpDir, {
      members: [{ path: "packages/api", name: "api" }],
    });

    expect(status[0].zoneCount).toBe(2);
    expect(status[0].fileCount).toBe(3);
  });

  it("uses directory basename when name not specified", () => {
    setupMemberDir(tmpDir, "packages/my-api");

    const status = getWorkspaceStatus(tmpDir, {
      members: [{ path: "packages/my-api" }],
    });

    expect(status[0].name).toBe("my-api");
  });
});

// ── resolveMembers ──────────────────────────────────────────────────────────

describe("resolveMembers", () => {
  beforeEach(() => { tmpDir = createTmpDir(); });
  afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });

  it("returns null when no config and no sub-analyses", () => {
    expect(resolveMembers(tmpDir)).toBeNull();
  });

  it("uses config when available", () => {
    setupMemberDir(tmpDir, "packages/api");
    writeFileSync(join(tmpDir, ".n-dx.json"), JSON.stringify({
      sourcevision: {
        workspace: {
          members: [{ path: "packages/api", name: "api" }],
        },
      },
    }));

    const result = resolveMembers(tmpDir);
    expect(result).not.toBeNull();
    expect(result!.source).toBe("config");
    expect(result!.members).toHaveLength(1);
  });

  it("falls back to auto-detection when no config", () => {
    // Set up a nested .sourcevision dir
    setupMemberDir(tmpDir, "packages/api");

    const result = resolveMembers(tmpDir);
    expect(result).not.toBeNull();
    expect(result!.source).toBe("auto-detect");
  });

  it("prefers config over auto-detection", () => {
    // Both exist: config and auto-detected sub-analysis
    setupMemberDir(tmpDir, "packages/api");
    setupMemberDir(tmpDir, "packages/web");
    writeFileSync(join(tmpDir, ".n-dx.json"), JSON.stringify({
      sourcevision: {
        workspace: {
          members: [{ path: "packages/api", name: "api" }],
        },
      },
    }));

    const result = resolveMembers(tmpDir);
    expect(result!.source).toBe("config");
    // Only the config member, not auto-detected
    expect(result!.members).toHaveLength(1);
    expect(result!.members[0].id).toBe("api");
  });
});

// ── getWorkspaceEdgeCounts ──────────────────────────────────────────────────

describe("getWorkspaceEdgeCounts", () => {
  beforeEach(() => { tmpDir = createTmpDir(); });
  afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }); });

  function writeRootZones(crossings: unknown[]): void {
    mkdirSync(join(tmpDir, ".sourcevision"), { recursive: true });
    writeFileSync(
      join(tmpDir, ".sourcevision", "zones.json"),
      JSON.stringify({ zones: [], crossings, unzoned: [] }),
    );
  }

  it("breaks the last aggregation's edges down by source", () => {
    writeRootZones([
      { from: "a", to: "b", fromZone: "x", toZone: "y" },
      { from: "a", to: "b", fromZone: "x", toZone: "y", source: "npm" },
      { from: "a", to: "b", fromZone: "x", toZone: "y", source: "http" },
      { from: "a", to: "b", fromZone: "x", toZone: "y", source: "http" },
      { from: "a", to: "b", fromZone: "x", toZone: "y", source: "infra" },
    ]);

    expect(getWorkspaceEdgeCounts(tmpDir)).toEqual({ none: 1, npm: 1, http: 2, infra: 1 });
  });

  it("reports zero for every source when the graph has no edges", () => {
    writeRootZones([]);
    expect(getWorkspaceEdgeCounts(tmpDir)).toEqual({ none: 0, npm: 0, http: 0, infra: 0 });
  });

  it("is null before the workspace has been aggregated", () => {
    expect(getWorkspaceEdgeCounts(tmpDir)).toBeNull();
  });

  it("is null for a malformed zones.json rather than throwing", () => {
    mkdirSync(join(tmpDir, ".sourcevision"), { recursive: true });
    writeFileSync(join(tmpDir, ".sourcevision", "zones.json"), "{ not json");
    expect(getWorkspaceEdgeCounts(tmpDir)).toBeNull();
  });
});
