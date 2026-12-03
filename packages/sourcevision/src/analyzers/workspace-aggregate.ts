/**
 * Workspace aggregation engine — merges pre-analyzed repos into a unified
 * .sourcevision/ output.
 *
 * Input: List of SubAnalysis objects (from config or auto-detection).
 * Output: Aggregated zones.json, inventory.json, imports.json, updated manifest.
 *
 * The key design decision: workspace output is indistinguishable from
 * single-repo output. Consumers (rex, MCP, web dashboard) don't need
 * workspace-specific code paths.
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve, relative, basename } from "node:path";
import { TOOL_VERSION } from "../constants.js";
import { SCHEMA_VERSION } from "../schema/v1.js";
import { DATA_FILES, SUPPLEMENTARY_FILES } from "../schema/data-files.js";
import { toPosix } from "../util/paths.js";
import {
  sortInventory,
  sortImports,
  sortZonesData,
  toCanonicalJSON,
} from "../util/sort.js";
import { computeInventorySummary } from "../util/merge.js";
import {
  promoteZones,
  promoteCrossings,
  buildSubAnalysisRefs,
  detectSubAnalyses,
  isWithin,
  loadMemberArtifacts,
  realpathOrResolve,
  readMemberFile,
} from "./workspace.js";
import type { SubAnalysis } from "./workspace.js";
import {
  buildPackageMap,
  computeCrossRepoEdges,
  countCrossingsBySource,
} from "./workspace-crossings.js";
import type { WithheldCrossing } from "./workspace-crossings.js";
import { generateLlmsTxt } from "./llms-txt.js";
import { generateContext } from "./context.js";
import type {
  WorkspaceConfig,
  WorkspaceMember,
  Manifest,
  Inventory,
  FileEntry,
  Imports,
  ImportEdge,
  ExternalImport,
  ImportsSummary,
  Zones,
  Zone,
  ZoneCrossing,
} from "../schema/index.js";
import { resolveLayout } from "@n-dx/llm-client";
import { resolveSourcevisionPaths } from "../paths.js";

// ── Config loading ──────────────────────────────────────────────────────────

/**
 * Load workspace configuration from the project config file.
 *
 * The path comes from the layout resolver rather than a `.n-dx.json` literal:
 * on a project with `.ndx/` the config lives at `.ndx/config.json`, and a
 * hard-coded legacy name reads a file that is not there — which returns `null`
 * and silently drops the workspace members instead of failing.
 *
 * Returns the workspace config or null if not configured.
 */
export function loadWorkspaceConfig(rootDir: string): WorkspaceConfig | null {
  const configPath = resolveLayout(rootDir).configFile;

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(readFileSync(configPath, "utf-8"));
  } catch {
    return null;
  }

  const svConfig = data.sourcevision as Record<string, unknown> | undefined;
  if (!svConfig) return null;

  const workspace = svConfig.workspace as WorkspaceConfig | undefined;
  if (!workspace?.members || !Array.isArray(workspace.members)) return null;

  return workspace;
}

/**
 * Save workspace configuration to the project config file.
 * Preserves existing config keys, only updates sourcevision.workspace.
 */
export function saveWorkspaceConfig(
  rootDir: string,
  config: WorkspaceConfig,
): void {
  const configPath = resolveLayout(rootDir).configFile;

  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(readFileSync(configPath, "utf-8"));
  } catch {
    // File doesn't exist or is invalid — start fresh
  }

  const svConfig = (data.sourcevision ?? {}) as Record<string, unknown>;
  svConfig.workspace = config;
  data.sourcevision = svConfig;

  writeFileSync(configPath, JSON.stringify(data, null, 2) + "\n");
}

// ── Member resolution ───────────────────────────────────────────────────────

/**
 * Convert a workspace member config into an ID (kebab-case from path).
 */
function memberToId(member: WorkspaceMember): string {
  return (member.name ?? basename(member.path))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Why a configured member cannot be read: the member directory, its analysis
 * directory (`.sourcevision`, or one inside a `.ndx` container), or that
 * directory's manifest resolves through `..` or a symlink outside the project
 * root. The config is repository content, so it must not widen what is read.
 * Undefined when all are inside. The other analysis files are checked one by
 * one as they are read ({@link readMemberFile}).
 */
function memberOutsideRoot(rootReal: string, memberDir: string, svDir: string): string | undefined {
  if (!isWithin(realpathOrResolve(memberDir), rootReal)) return "resolves outside the project root";
  if (!isWithin(realpathOrResolve(svDir), rootReal)) return "has its analysis directory outside the project root";
  if (!isWithin(realpathOrResolve(join(svDir, DATA_FILES.manifest)), rootReal)) {
    return "has its analysis manifest outside the project root";
  }
  return undefined;
}

/**
 * Why `memberPath` (relative to `rootDir`) cannot be a workspace member, or
 * undefined when it can. The same rule aggregation applies, so `--add` never
 * saves a member that `sv workspace` would then refuse.
 */
export function workspaceMemberRefusal(rootDir: string, memberPath: string): string | undefined {
  const absRoot = resolve(rootDir);
  const memberDir = resolve(absRoot, memberPath);
  return memberOutsideRoot(realpathOrResolve(absRoot), memberDir, resolveSourcevisionPaths(memberDir).svDir);
}

/**
 * Resolve workspace members from config into SubAnalysis objects.
 * Validates that each member is inside the project root and has a
 * .sourcevision/ with a manifest.
 *
 * @returns Array of loaded SubAnalysis objects.
 * @throws Error if a member resolves outside the root or is missing its .sourcevision/ analysis.
 */
export function resolveWorkspaceMembers(
  rootDir: string,
  config: WorkspaceConfig,
): SubAnalysis[] {
  const absRoot = resolve(rootDir);
  const rootReal = realpathOrResolve(absRoot);
  const results: SubAnalysis[] = [];

  for (const member of config.members) {
    const memberDir = resolve(absRoot, member.path);
    const svDir = resolveSourcevisionPaths(memberDir).svDir;
    const manifestPath = join(svDir, DATA_FILES.manifest);

    const outside = memberOutsideRoot(rootReal, memberDir, svDir);
    if (outside) {
      throw new Error(
        `Member "${member.path}" ${outside}. ` +
        `Workspace members must be inside the project; remove it from sourcevision.workspace.members.`,
      );
    }

    if (!existsSync(manifestPath)) {
      throw new Error(
        `Member "${member.path}" has not been analyzed. ` +
        `Run 'sourcevision analyze ${member.path}' first.`,
      );
    }

    let manifest: Manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    } catch {
      throw new Error(
        `Member "${member.path}" has an invalid manifest. ` +
        `Run 'sourcevision analyze ${member.path}' to regenerate.`,
      );
    }

    const prefix = toPosix(relative(absRoot, memberDir));
    const id = memberToId(member);

    const sub: SubAnalysis = {
      id,
      prefix,
      svDir,
      manifest,
      ...loadMemberArtifacts(svDir, rootReal),
    };

    // The address a member serves on is declared, never discovered — carry it
    // from the config entry so the crossing computation does not have to read
    // the config a second time.
    if (member.baseUrl) sub.baseUrl = member.baseUrl;

    results.push(sub);
  }

  return results.sort((a, b) => a.prefix.localeCompare(b.prefix));
}

// ── Aggregation ─────────────────────────────────────────────────────────────

/**
 * Merge inventories from all members with path prefixing.
 */
export function aggregateInventory(members: SubAnalysis[]): Inventory {
  const allFiles: FileEntry[] = [];

  for (const member of members) {
    if (!member.inventory?.files) continue;

    for (const file of member.inventory.files) {
      allFiles.push({
        ...file,
        path: toPosix(join(member.prefix, file.path)),
      });
    }
  }

  const summary = computeInventorySummary(allFiles);
  return sortInventory({ files: allFiles, summary });
}

/**
 * Merge import graphs from all members with path prefixing.
 * Internal edges get prefixed paths. External imports are preserved.
 */
export function aggregateImports(members: SubAnalysis[]): Imports {
  const allEdges: ImportEdge[] = [];
  const externalMap = new Map<string, { importedBy: Set<string>; symbols: Set<string> }>();

  for (const member of members) {
    if (!member.imports) continue;

    // Prefix internal edges
    for (const edge of member.imports.edges) {
      allEdges.push({
        ...edge,
        from: toPosix(join(member.prefix, edge.from)),
        to: toPosix(join(member.prefix, edge.to)),
      });
    }

    // Merge external imports (same package across members gets merged)
    for (const ext of member.imports.external) {
      let entry = externalMap.get(ext.package);
      if (!entry) {
        entry = { importedBy: new Set(), symbols: new Set() };
        externalMap.set(ext.package, entry);
      }
      for (const f of ext.importedBy) entry.importedBy.add(toPosix(join(member.prefix, f)));
      for (const s of ext.symbols) entry.symbols.add(s);
    }
  }

  const external: ExternalImport[] = [];
  for (const [pkg, entry] of externalMap) {
    external.push({
      package: pkg,
      importedBy: [...entry.importedBy].sort(),
      symbols: [...entry.symbols].sort(),
    });
  }

  const summary = computeImportsSummary(allEdges, external);
  return sortImports({ edges: allEdges, external, summary });
}

function computeImportsSummary(
  edges: ImportEdge[],
  external: ExternalImport[],
): ImportsSummary {
  // Count how many times each file is imported
  const importCounts = new Map<string, number>();
  for (const e of edges) {
    importCounts.set(e.to, (importCounts.get(e.to) ?? 0) + 1);
  }

  const mostImported = [...importCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([path, count]) => ({ path, count }));

  const filesWithImports = new Set(edges.map((e) => e.from));

  return {
    totalEdges: edges.length,
    totalExternal: external.length,
    circularCount: 0,
    circulars: [],
    mostImported,
    avgImportsPerFile: filesWithImports.size > 0
      ? Math.round((edges.length / filesWithImports.size) * 100) / 100
      : 0,
  };
}

/**
 * Aggregated zones plus the cross-repo edges that were not drawn.
 *
 * `withheld` is carried beside the data rather than inside it: `zones.json` is
 * the graph, and a near-miss is not part of the graph. It is reported to the
 * operator and then dropped.
 */
export interface AggregatedZones extends Zones {
  withheld: WithheldCrossing[];
}

/**
 * Aggregate zones from all members.
 * Promotes all member zones via promoteZones(), merges intra-member crossings
 * via promoteCrossings(), and computes cross-repo crossings.
 */
export function aggregateZones(members: SubAnalysis[]): AggregatedZones {
  const allZones: Zone[] = [];
  const allCrossings: ZoneCrossing[] = [];
  const allUnzoned: string[] = [];

  for (const member of members) {
    // Promote zones with prefixed IDs and paths
    const promoted = promoteZones(member);
    allZones.push(...promoted);

    // Promote intra-member crossings
    const crossings = promoteCrossings(member);
    allCrossings.push(...crossings);

    // Prefix unzoned files
    if (member.zones?.unzoned) {
      for (const f of member.zones.unzoned) {
        allUnzoned.push(toPosix(join(member.prefix, f)));
      }
    }
  }

  // Cross-repo edges from all three sources (npm imports, outbound http/grpc
  // calls, shared infrastructure), plus the candidates that did not clear the
  // confidence threshold.
  const packageMap = buildPackageMap(members);
  const edges = computeCrossRepoEdges(members, allZones, packageMap);
  allCrossings.push(...edges.crossings);

  return {
    ...sortZonesData({
      zones: allZones,
      crossings: allCrossings,
      unzoned: allUnzoned,
    }),
    withheld: edges.withheld,
  };
}

// ── Output writing ──────────────────────────────────────────────────────────

/**
 * Orchestrate the full workspace aggregation pipeline and write output.
 *
 * @param rootDir - The workspace root directory.
 * @param members - Loaded SubAnalysis objects for all members.
 * @returns Summary of what was aggregated.
 */
export function writeWorkspaceOutput(
  rootDir: string,
  members: SubAnalysis[],
): {
  zoneCount: number;
  fileCount: number;
  crossingCount: number;
  bySource: ReturnType<typeof countCrossingsBySource>;
  withheld: WithheldCrossing[];
} {
  const absRoot = resolve(rootDir);
  const svDir = resolveSourcevisionPaths(absRoot).svDir;
  mkdirSync(svDir, { recursive: true });

  // Aggregate data
  const inventory = aggregateInventory(members);
  const imports = aggregateImports(members);
  const { withheld, ...zones } = aggregateZones(members);

  // Write data files. `withheld` is destructured off above rather than written:
  // zones.json must stay indistinguishable from single-repo output, and a
  // near-miss is a report to the operator, not part of the graph.
  writeFileSync(join(svDir, DATA_FILES.inventory), toCanonicalJSON(inventory));
  writeFileSync(join(svDir, DATA_FILES.imports), toCanonicalJSON(imports));
  writeFileSync(join(svDir, DATA_FILES.zones), toCanonicalJSON(zones));

  // Build and write manifest
  const manifest: Manifest = {
    schemaVersion: SCHEMA_VERSION,
    toolVersion: TOOL_VERSION,
    analyzedAt: new Date().toISOString(),
    targetPath: absRoot,
    modules: {
      inventory: { status: "complete", completedAt: new Date().toISOString() },
      imports: { status: "complete", completedAt: new Date().toISOString() },
      zones: { status: "complete", completedAt: new Date().toISOString() },
    },
    children: buildSubAnalysisRefs(members, absRoot),
    workspace: true,
  };
  writeFileSync(join(svDir, DATA_FILES.manifest), JSON.stringify(manifest, null, 2) + "\n");

  // Generate supplementary output (llms.txt + CONTEXT.md)
  try {
    const llmsTxt = generateLlmsTxt(manifest, inventory, imports, zones, null, null);
    writeFileSync(join(svDir, SUPPLEMENTARY_FILES[0]), llmsTxt);

    const contextMd = generateContext(manifest, inventory, imports, zones, null, null);
    writeFileSync(join(svDir, SUPPLEMENTARY_FILES[1]), contextMd);
  } catch {
    // Non-critical — don't fail aggregation
  }

  return {
    zoneCount: zones.zones.length,
    fileCount: inventory.files.length,
    crossingCount: zones.crossings.length,
    bySource: countCrossingsBySource(zones.crossings),
    withheld,
  };
}

/**
 * Edge counts by source for the last aggregation, read from the workspace
 * root's `zones.json`.
 *
 * Reads the written graph rather than recomputing it: `--status` is a cheap
 * read-only command, and re-aggregating would load every member's analysis to
 * answer a question about the output of the last run. `null` when the
 * workspace has not been aggregated yet, which is a different answer from
 * "zero edges" and is reported as one.
 */
export function getWorkspaceEdgeCounts(
  rootDir: string,
): ReturnType<typeof countCrossingsBySource> | null {
  const zonesPath = join(resolveSourcevisionPaths(resolve(rootDir)).svDir, DATA_FILES.zones);
  if (!existsSync(zonesPath)) return null;

  try {
    const zones: Zones = JSON.parse(readFileSync(zonesPath, "utf-8"));
    if (!Array.isArray(zones.crossings)) return null;
    return countCrossingsBySource(zones.crossings);
  } catch {
    return null;
  }
}

/** One member's line in `sourcevision workspace --status`. */
export interface WorkspaceMemberStatus {
  name: string;
  path: string;
  analyzed: boolean;
  analyzedAt?: string;
  zoneCount?: number;
  fileCount?: number;
  /** Why the member is not read: it, or its analysis, resolves outside the project root. */
  refused?: string;
}

/**
 * Get the status of workspace members.
 * For each member, reports whether it has been analyzed and when.
 */
export function getWorkspaceStatus(
  rootDir: string,
  config: WorkspaceConfig,
): WorkspaceMemberStatus[] {
  const absRoot = resolve(rootDir);
  const rootReal = realpathOrResolve(absRoot);
  const results: WorkspaceMemberStatus[] = [];

  for (const member of config.members) {
    const memberDir = resolve(absRoot, member.path);
    const svDir = resolveSourcevisionPaths(memberDir).svDir;
    const manifestPath = join(svDir, DATA_FILES.manifest);
    const name = member.name ?? basename(member.path);

    const outside = memberOutsideRoot(rootReal, memberDir, svDir);
    if (outside) {
      results.push({ name, path: member.path, analyzed: false, refused: outside });
      continue;
    }

    if (!existsSync(manifestPath)) {
      results.push({ name, path: member.path, analyzed: false });
      continue;
    }

    try {
      const manifest: Manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
      // Counts are optional: a missing or unreadable file leaves its count out.
      const zoneCount = readMemberFile<{ zones?: unknown[] }>(svDir, DATA_FILES.zones, rootReal)?.zones?.length;
      const fileCount = readMemberFile<{ files?: unknown[] }>(svDir, DATA_FILES.inventory, rootReal)?.files?.length;

      results.push({
        name,
        path: member.path,
        analyzed: true,
        analyzedAt: manifest.analyzedAt,
        zoneCount,
        fileCount,
      });
    } catch {
      results.push({ name, path: member.path, analyzed: false });
    }
  }

  return results;
}

/**
 * Resolve members for workspace aggregation.
 *
 * Priority: explicit config > auto-detection.
 * Returns null if no members can be resolved (no config and no sub-analyses).
 */
export function resolveMembers(
  rootDir: string,
): { members: SubAnalysis[]; source: "config" | "auto-detect" } | null {
  // Try explicit config first
  const config = loadWorkspaceConfig(rootDir);
  if (config && config.members.length > 0) {
    const members = resolveWorkspaceMembers(rootDir, config);
    return { members, source: "config" };
  }

  // Fall back to auto-detection
  const detected = detectSubAnalyses(rootDir);
  if (detected.length > 0) {
    return { members: detected, source: "auto-detect" };
  }

  return null;
}
