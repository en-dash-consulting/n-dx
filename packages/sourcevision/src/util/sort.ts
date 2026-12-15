/**
 * Canonical sorting for deterministic, git-friendly output.
 * All arrays are sorted by deterministic keys so re-runs produce stable diffs.
 */

import type {
  FileEntry,
  ImportEdge,
  ExternalImport,
  Zone,
  ZoneCrossing,
  Inventory,
  Imports,
  Classifications,
  FileClassification,
  Zones,
  Finding,
  ComponentDefinition,
  ComponentUsageEdge,
  RouteModule,
  Components,
  FunctionNode,
  CallEdge,
  CallGraph,
  OutboundDependency,
  DeclaredContract,
  OutboundData,
  FactFile,
  WrittenFactFile,
} from "../schema/index.js";
import { SCHEMA_VERSION } from "../schema/index.js";
import { toCanonicalJSON as canonicalJSON } from "@n-dx/llm-client";
import { redactLiteralsDeep } from "./redact-literals.js";

/**
 * Codepoint string order — the one comparator every canonical sort uses.
 * Exported so other writers of deterministic artifacts (the SDLC profile)
 * order by the same rule rather than by `localeCompare`, which depends on
 * the ICU locale of the machine running the analysis.
 */
export function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortFiles(files: FileEntry[]): FileEntry[] {
  return [...files].sort((a, b) => cmp(a.path, b.path));
}

export function sortEdges(edges: ImportEdge[]): ImportEdge[] {
  return [...edges].sort(
    (a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.type, b.type)
  );
}

export function sortExternals(externals: ExternalImport[]): ExternalImport[] {
  return externals
    .map((ext) => ({
      ...ext,
      importedBy: [...ext.importedBy].sort(cmp),
      symbols: [...ext.symbols].sort(cmp),
    }))
    .sort((a, b) => cmp(a.package, b.package));
}

export function sortZones(zones: Zone[]): Zone[] {
  return zones
    .map((z) => ({
      ...z,
      files: [...z.files].sort(cmp),
      entryPoints: [...z.entryPoints].sort(cmp),
      // insights: order is meaningful (structural first, then by pass) — don't sort
      ...(z.subZones ? { subZones: sortZones(z.subZones) } : {}),
      ...(z.subCrossings ? { subCrossings: sortCrossings(z.subCrossings) } : {}),
    }))
    .sort((a, b) => cmp(a.id, b.id));
}

export function sortCrossings(crossings: ZoneCrossing[]): ZoneCrossing[] {
  return [...crossings].sort(
    (a, b) =>
      cmp(a.fromZone, b.fromZone) ||
      cmp(a.toZone, b.toZone) ||
      cmp(a.from, b.from) ||
      cmp(a.to, b.to) ||
      // Two sources can draw the same file pair — an npm import between repos
      // that also talk over HTTP. Without this the pair's order depends on
      // which computation ran first, and zones.json stops being byte-stable.
      cmp(a.source ?? "", b.source ?? "")
  );
}

/** Sort findings by pass, then type, then scope, then text */
export function sortFindings(findings: Finding[]): Finding[] {
  const typeOrder: Record<string, number> = {
    observation: 0,
    pattern: 1,
    relationship: 2,
    "anti-pattern": 3,
    suggestion: 4,
  };
  return [...findings].sort(
    (a, b) =>
      a.pass - b.pass ||
      (typeOrder[a.type] ?? 99) - (typeOrder[b.type] ?? 99) ||
      cmp(a.scope, b.scope) ||
      cmp(a.text, b.text)
  );
}

/** Sort all arrays in an Inventory for canonical output */
export function sortInventory(inv: Inventory): Inventory {
  return {
    files: sortFiles(inv.files),
    summary: inv.summary,
  };
}

/** Sort all arrays in an Imports for canonical output */
export function sortImports(imp: Imports): Imports {
  return {
    edges: sortEdges(imp.edges),
    external: sortExternals(imp.external),
    summary: {
      ...imp.summary,
      circulars: imp.summary.circulars
        .map((c) => ({ cycle: [...c.cycle] }))
        .sort((a, b) => cmp(a.cycle.join(","), b.cycle.join(","))),
      mostImported: [...imp.summary.mostImported].sort(
        (a, b) => b.count - a.count || cmp(a.path, b.path)
      ),
    },
  };
}

/** Sort all arrays in a Zones for canonical output */
export function sortZonesData(zones: Zones): Zones {
  return {
    zones: sortZones(zones.zones),
    crossings: sortCrossings(zones.crossings),
    unzoned: [...zones.unzoned].sort(cmp),
    ...(zones.insights ? { insights: zones.insights } : {}),
    ...(zones.findings?.length ? { findings: sortFindings(zones.findings) } : {}),
    ...(zones.enrichmentPass != null ? { enrichmentPass: zones.enrichmentPass } : {}),
    ...(zones.enrichmentMode ? { enrichmentMode: zones.enrichmentMode } : {}),
    ...(zones.metaEvaluationCount != null ? { metaEvaluationCount: zones.metaEvaluationCount } : {}),
    ...(zones.structureHash ? { structureHash: zones.structureHash } : {}),
    ...(zones.inputFingerprint ? { inputFingerprint: zones.inputFingerprint } : {}),
    ...(zones.zoneContentHashes ? { zoneContentHashes: zones.zoneContentHashes } : {}),
    ...(zones.lastReset ? { lastReset: zones.lastReset } : {}),
    ...(zones.stability ? { stability: zones.stability } : {}),
    ...(zones.partitionReview ? { partitionReview: zones.partitionReview } : {}),
    ...(zones.algorithmVersion != null ? { algorithmVersion: zones.algorithmVersion } : {}),
    ...(zones.areas?.length ? { areas: zones.areas } : {}),
  };
}

// ── Classifications sorting ──────────────────────────────────────────────────

export function sortFileClassifications(
  files: FileClassification[]
): FileClassification[] {
  return [...files].sort((a, b) => cmp(a.path, b.path));
}

/** Sort all arrays in a Classifications for canonical output */
export function sortClassifications(data: Classifications): Classifications {
  return {
    archetypes: [...data.archetypes].sort((a, b) => cmp(a.id, b.id)),
    files: sortFileClassifications(data.files),
    summary: data.summary,
  };
}

// ── Components sorting ──────────────────────────────────────────────────────

export function sortComponentDefinitions(
  components: ComponentDefinition[]
): ComponentDefinition[] {
  return [...components].sort(
    (a, b) => cmp(a.file, b.file) || cmp(a.name, b.name)
  );
}

export function sortUsageEdges(
  edges: ComponentUsageEdge[]
): ComponentUsageEdge[] {
  return [...edges].sort(
    (a, b) =>
      cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.componentName, b.componentName)
  );
}

export function sortRouteModules(modules: RouteModule[]): RouteModule[] {
  return [...modules].sort((a, b) => cmp(a.file, b.file));
}

/** Sort all arrays in a Components for canonical output */
export function sortComponents(data: Components): Components {
  return {
    components: sortComponentDefinitions(data.components),
    usageEdges: sortUsageEdges(data.usageEdges),
    routeModules: sortRouteModules(data.routeModules),
    routeTree: data.routeTree,
    serverRoutes: data.serverRoutes,
    summary: data.summary,
  };
}

// ── Call graph sorting ───────────────────────────────────────────────────────

export function sortFunctionNodes(
  functions: FunctionNode[]
): FunctionNode[] {
  return [...functions].sort(
    (a, b) => cmp(a.file, b.file) || a.line - b.line || a.column - b.column
  );
}

export function sortCallEdges(edges: CallEdge[]): CallEdge[] {
  return [...edges].sort(
    (a, b) =>
      cmp(a.callerFile, b.callerFile) ||
      cmp(a.caller, b.caller) ||
      a.line - b.line ||
      a.column - b.column ||
      cmp(a.callee, b.callee)
  );
}

/** Sort all arrays in a CallGraph for canonical output */
export function sortCallGraph(data: CallGraph): CallGraph {
  return {
    functions: sortFunctionNodes(data.functions),
    edges: sortCallEdges(data.edges),
    summary: {
      ...data.summary,
      mostCalled: [...data.summary.mostCalled].sort(
        (a, b) => b.callerCount - a.callerCount || cmp(a.qualifiedName, b.qualifiedName)
      ),
      mostCalling: [...data.summary.mostCalling].sort(
        (a, b) => b.calleeCount - a.calleeCount || cmp(a.qualifiedName, b.qualifiedName)
      ),
    },
  };
}

// ── Outbound sorting ─────────────────────────────────────────────────────────

/**
 * Sort by call site first, then by what the call says.
 *
 * `file` then `line` puts a file's calls in source order, which is how anyone
 * reading the file will look for them. The remaining keys only break ties
 * between two detections on one line — two clients on a chained expression —
 * and exist so the order is total, not because it carries meaning.
 */
export function sortOutboundDependencies(
  dependencies: OutboundDependency[],
): OutboundDependency[] {
  return [...dependencies].sort(
    (a, b) =>
      cmp(a.file, b.file) ||
      a.line - b.line ||
      cmp(a.kind, b.kind) ||
      cmp(a.client, b.client) ||
      cmp(a.target, b.target)
  );
}

export function sortDeclaredContracts(
  contracts: DeclaredContract[],
): DeclaredContract[] {
  return [...contracts].sort((a, b) => cmp(a.file, b.file) || cmp(a.kind, b.kind));
}

/** Sort all arrays in an OutboundData for canonical output */
export function sortOutbound(data: OutboundData): OutboundData {
  return {
    dependencies: sortOutboundDependencies(data.dependencies),
    contracts: sortDeclaredContracts(data.contracts),
  };
}

export interface CanonicalJSONOptions {
  /**
   * Dotted key paths from the root (`"tests"`, `"a.b"`) of arrays whose
   * entries each print as one compact JSON line, keys in the order the
   * default form has them. Everything else prints as the default form. A path
   * that does not lead through plain objects to an array compacts nothing.
   */
  readonly compactArrays?: readonly string[];
}

/**
 * Canonical JSON for a sourcevision artifact: llm-client's 2-space form,
 * after URL userinfo and secret-shaped parameter values are removed from
 * every string (`redact-literals.ts`). Every `.sourcevision/*.json` artifact
 * is written through here, so no literal credential from source reaches one.
 * Without `compactArrays` the output is exactly llm-client's.
 */
export function toCanonicalJSON(value: unknown, options: CanonicalJSONOptions = {}): string {
  const redacted = redactLiteralsDeep(value);
  const paths = options.compactArrays ?? [];
  if (paths.length === 0) return canonicalJSON(redacted);
  return (printCompacting(redacted, paths.map((p) => p.split(".")), "") ?? "null") + "\n";
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) &&
  typeof (v as { toJSON?: unknown }).toJSON !== "function";

/** `JSON.stringify(v, null, 2)` with every line after the first indented by `indent`. */
const pretty = (v: unknown, indent: string): string | undefined =>
  JSON.stringify(v, null, 2)?.replace(/\n/g, `\n${indent}`);

/**
 * `value` printed as `JSON.stringify(value, null, 2)` would, at `indent`,
 * except that an array a remaining path ends on prints one compact entry per
 * line. Undefined where JSON.stringify would drop the value.
 */
function printCompacting(value: unknown, paths: readonly string[][], indent: string): string | undefined {
  const inner = `${indent}  `;
  if (Array.isArray(value) && paths.some((p) => p.length === 0)) {
    if (value.length === 0) return "[]";
    const lines = value.map((entry) => inner + (JSON.stringify(entry) ?? "null"));
    return `[\n${lines.join(",\n")}\n${indent}]`;
  }
  if (!isPlainObject(value)) return pretty(value, indent);
  const members: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    const below = paths.filter((p) => p[0] === key).map((p) => p.slice(1));
    const text = below.length > 0 ? printCompacting(item, below, inner) : pretty(item, inner);
    if (text !== undefined) members.push(`${inner}${JSON.stringify(key)}: ${text}`);
  }
  return members.length === 0 ? "{}" : `{\n${members.join(",\n")}\n${indent}}`;
}

/**
 * A fact file as written: `schemaVersion` set to {@link SCHEMA_VERSION},
 * replacing any version the input was read with.
 */
export function stampSchemaVersion<T extends FactFile>(data: T): WrittenFactFile<T> {
  return { ...data, schemaVersion: SCHEMA_VERSION };
}

/**
 * Canonical JSON for a fact file in `DATA_FILES` that has no version of its
 * own. Keys are sorted, so `schemaVersion` always lands in the same place and
 * the output stays byte-stable. `options` go to {@link toCanonicalJSON}.
 */
export function toFactFileJSON<T extends FactFile>(data: T, options: CanonicalJSONOptions = {}): string {
  return toCanonicalJSON(stampSchemaVersion(data), options);
}
