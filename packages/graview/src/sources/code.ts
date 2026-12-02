/**
 * The code half: sourcevision's zones, crossings and components, read off
 * disk against the schema types sourcevision publishes. Absent output is not
 * an error: a project that has not been analysed projects its requirements
 * and runs with no code behind them.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_FILES, deriveNeedsWork, type Components, type Inventory, type NeedsWork, type NeedsWorkManifest, type Zone, type Zones } from "../sourcevision-gateway.js";
import { errorMessage } from "../error-message.js";
import type { SnapshotEdge, SnapshotNode, SourceSlice, Warn } from "../types.js";

export interface CodeSlice extends SourceSlice {
  /** A repository-relative file's deepest zone, for `computeRealizedBy`. */
  zoneOf: (file: string) => string | undefined;
  /** Whether any sourcevision output was found. */
  analysed: boolean;
}

export interface ReadCodeOptions {
  /** Project every file in the inventory as a node. */
  files?: boolean;
}

export const COMPONENT_PREFIX = "component:";
export const FILE_PREFIX = "file:";

/**
 * The zones the Analysis page marks "!", from sourcevision's one needs-work
 * rule (`deriveNeedsWork`): a zone a recommended item touches needs work, one
 * only its metrics flag is highlighted. Sub-zones are never marked, and a
 * finding behind an enrichment gate the analysis has not reached marks
 * nothing, as the page does not list it. `manifest` gives an older
 * zones.json's run mode to those gates.
 */
export function markedZones(zones: Zones, manifest: NeedsWorkManifest | undefined, warn: Warn): NeedsWork["zones"] {
  try {
    return deriveNeedsWork(zones, { manifest }).zones;
  } catch (error) {
    warn(`Could not derive sourcevision's needs-work set: ${errorMessage(error)}`);
    return {};
  }
}

function readJson<T>(path: string, warn: Warn): T | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as T;
  } catch (error) {
    warn(`Could not read ${path}: ${errorMessage(error)}`);
    return undefined;
  }
}

export function readCode(sourcevisionDir: string, options: ReadCodeOptions, warn: Warn): CodeSlice {
  const nodes: SnapshotNode[] = [];
  const edges: SnapshotEdge[] = [];
  const fileZone = new Map<string, string>();
  const zoneIds = new Set<string>();

  const zones = readJson<Zones>(join(sourcevisionDir, DATA_FILES.zones), warn);
  const components = readJson<Components>(join(sourcevisionDir, DATA_FILES.components), warn);
  const inventory = options.files ? readJson<Inventory>(join(sourcevisionDir, DATA_FILES.inventory), warn) : undefined;

  const manifest = zones ? readJson<NeedsWorkManifest>(join(sourcevisionDir, DATA_FILES.manifest), warn) : undefined;
  const marked = zones ? markedZones(zones, manifest, warn) : {};

  const walkZones = (list: readonly Zone[], parent?: Zone, depth = 0): void => {
    for (const zone of list) {
      if (zoneIds.has(zone.id)) continue;
      zoneIds.add(zone.id);
      // Only top-level zones are marked; a sub-zone sharing a top-level id would not be.
      const mark = parent ? undefined : marked[zone.id];
      nodes.push({
        id: zone.id,
        kind: "zone",
        name: zone.name,
        description: zone.description || undefined,
        cohesion: zone.cohesion,
        coupling: zone.coupling,
        fileCount: zone.files.length,
        depth: zone.depth ?? depth,
        // Sorted, so past Graview's 200 (the snapshot builder cuts to its caps) the first in path order stay.
        entryPoints: zone.entryPoints.length > 0 ? [...zone.entryPoints].sort() : undefined,
        // The Analysis page's two treatments: recommended work, else flagged for attention.
        needsWork: mark?.needsWork ?? false,
        highlighted: mark ? !mark.needsWork : false,
        recommendation: mark?.recommendation,
      });
      if (parent) edges.push({ kind: "under", from: zone.id, to: parent.id });
      // Parents first, children after: the deepest zone a file is listed in wins.
      for (const file of zone.files) fileZone.set(file, zone.id);
      walkZones(zone.subZones ?? [], zone, depth + 1);
    }
  };

  if (zones) {
    walkZones(zones.zones);
    const seen = new Set<string>();
    const crossings = [...zones.crossings, ...zones.zones.flatMap((z) => z.subCrossings ?? [])];
    for (const crossing of crossings) {
      if (crossing.fromZone === crossing.toZone) continue;
      const key = `${crossing.fromZone}\u0000${crossing.toZone}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ kind: "crosses", from: crossing.fromZone, to: crossing.toZone });
    }
  }

  if (components) {
    for (const component of components.components) {
      const id = `${COMPONENT_PREFIX}${component.file}#${component.name}`;
      nodes.push({
        id,
        kind: "component",
        name: component.name,
        file: component.file,
        role: component.kind,
        line: component.line,
      });
      const zone = fileZone.get(component.file);
      if (zone) edges.push({ kind: "inZone", from: id, to: zone });
    }
  }

  if (inventory) {
    for (const file of inventory.files) {
      const id = `${FILE_PREFIX}${file.path}`;
      nodes.push({
        id,
        kind: "file",
        path: file.path,
        language: file.language,
        role: file.role,
        lineCount: file.lineCount,
      });
      const zone = fileZone.get(file.path);
      if (zone) edges.push({ kind: "inZone", from: id, to: zone });
    }
  }

  return {
    nodes,
    edges,
    analysed: zones !== undefined,
    zoneOf: (file) => fileZone.get(file),
  };
}
