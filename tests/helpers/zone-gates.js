/**
 * The zone gates of tests/e2e/architecture-policy.test.js as plain functions.
 *
 * Each takes the zones data (`.sourcevision/zones.json`), the zone types and
 * pins from `.n-dx.json`, and anything else it judges, as arguments, so a test
 * can plant a violation in small data and see the gate catch it. The policy
 * test feeds them the committed baseline.
 */

import { zoneType } from "./zone-type.js";

/** Zone types the cycle, coupling and cohesion gates leave out. */
export const GATE_EXEMPT_ZONE_TYPES = new Set(["test", "infrastructure"]);

/** Package families that must not import each other. */
export const COUPLING_FREE_FAMILIES = new Set(["hench", "rex", "sourcevision"]);

/** Foundation families: an import *to* one is always allowed. */
export const FOUNDATION_FAMILIES = new Set(["llm-client", "lang-kit"]);

export const COHESION_THRESHOLD = 0.5;

/**
 * Minimum file count for the cohesion gate to apply. Below it one edge swings
 * cohesion by 0.2+, so small zones are governed by structural rules instead.
 */
export const MIN_FILES_FOR_COHESION_GATE = 5;

/**
 * The folder a zone writes to under its parent's zones/: the last segment of
 * its id with ":" → "-" (`zoneFolderName` in
 * packages/sourcevision/src/analyzers/zone-output.ts).
 */
export function zoneFolderName(zoneId) {
  return zoneId.split("/").pop().replace(/:/g, "-");
}

/** Ids of the zones a gate judges: not test or infrastructure, not in `exclude`. */
export function productionZoneIds(zones, types, exclude = new Set()) {
  const ids = new Set();
  for (const zone of zones) {
    const type = zoneType(zone, types);
    if ((!type || !GATE_EXEMPT_ZONE_TYPES.has(type)) && !exclude.has(zone.id)) ids.add(zone.id);
  }
  return ids;
}

/**
 * A zone's package family: the `packages/<family>/` folder of its first file,
 * else the zone id. Zone ids are Louvain names, so the files decide.
 */
export function packageFamilies(zones) {
  const families = new Map();
  for (const zone of zones) {
    const first = (zone.files ?? [])[0];
    if (first?.startsWith("packages/")) families.set(zone.id, first.split("/")[1]);
  }
  return (zoneId) => families.get(zoneId) ?? zoneId;
}

/** Crossings with each end's zone taken from the pins when a pin names the file. */
function pinnedCrossings(crossings, pins) {
  return crossings.map((c) => ({
    ...c,
    fromZone: pins[c.from] ?? c.fromZone,
    toZone: pins[c.to] ?? c.toZone,
  }));
}

/** Pins (`file → zone`) whose zone is not a top-level zone in `zones`. */
export function pinsToMissingZones(zones, pins) {
  const ids = new Set(zones.map((z) => z.id));
  return Object.entries(pins)
    .filter(([, zoneId]) => !ids.has(zoneId))
    .map(([file, zoneId]) => `${file} → ${zoneId}`);
}

/**
 * Cycles among production zones in the zone-level import graph, each as a
 * path that ends where it starts. Intra-package edges are skipped (sub-zones
 * of one package may depend both ways); `isLiveCrossing` drops crossings
 * whose import no longer exists in the source.
 */
export function findZoneCycles(data, { types = {}, pins = {}, exceptions = new Map(), isLiveCrossing = () => true } = {}) {
  const zones = data.zones ?? [];
  const production = productionZoneIds(zones, types, new Set(exceptions.keys()));
  const family = packageFamilies(zones);

  const graph = new Map();
  for (const c of pinnedCrossings((data.crossings ?? []).filter(isLiveCrossing), pins)) {
    if (c.fromZone === c.toZone) continue;
    if (!production.has(c.fromZone) || !production.has(c.toZone)) continue;
    if (family(c.fromZone) === family(c.toZone)) continue;
    if (!graph.has(c.fromZone)) graph.set(c.fromZone, new Set());
    graph.get(c.fromZone).add(c.toZone);
  }

  const WHITE = 0, GRAY = 1, BLACK = 2;
  const color = new Map();
  for (const [node, targets] of graph) {
    color.set(node, WHITE);
    for (const t of targets) color.set(t, WHITE);
  }
  const cycles = [];
  function dfs(node, path) {
    color.set(node, GRAY);
    path.push(node);
    for (const next of graph.get(node) ?? []) {
      if (color.get(next) === GRAY) cycles.push(path.slice(path.indexOf(next)).concat(next));
      else if (color.get(next) === WHITE) dfs(next, path);
    }
    path.pop();
    color.set(node, BLACK);
  }
  for (const [node, c] of color) if (c === WHITE) dfs(node, []);
  return cycles;
}

/**
 * Cycle exceptions no longer needed: the zone is gone, or without the entry
 * the gate finds no cycle through that zone.
 */
export function staleCycleExceptions(data, opts = {}) {
  const exceptions = opts.exceptions ?? new Map();
  const ids = new Set((data.zones ?? []).map((z) => z.id));
  const stale = [];
  for (const [zoneId] of exceptions) {
    if (!ids.has(zoneId)) {
      stale.push(`${zoneId} (zone no longer exists)`);
      continue;
    }
    const without = new Map([...exceptions].filter(([id]) => id !== zoneId));
    const cycles = findZoneCycles(data, { ...opts, exceptions: without });
    if (!cycles.some((cycle) => cycle.includes(zoneId))) {
      stale.push(`${zoneId} (no cycle passes through it)`);
    }
  }
  return stale;
}

/**
 * Crossings between two coupling-free families (hench, rex, sourcevision) in
 * production zones, as `fromZone → toZone (from → to)`. Imports into a
 * foundation family are allowed.
 *
 * Each end's family is its own file's package: a zone can mix packages, so
 * its first file says nothing about the others. The zone's family is the
 * fallback for a file outside packages/. There is no same-zone skip: a pin
 * can move both ends into one zone, and same-package pairs are skipped anyway.
 */
export function findCouplingViolations(data, { types = {}, pins = {} } = {}) {
  const zones = data.zones ?? [];
  const production = productionZoneIds(zones, types);
  const family = packageFamilies(zones);
  const fileFamily = (file, zoneId) =>
    file?.startsWith("packages/") ? file.split("/")[1] : family(zoneId);
  const violations = [];
  for (const c of pinnedCrossings(data.crossings ?? [], pins)) {
    if (!production.has(c.fromZone) || !production.has(c.toZone)) continue;
    const fromFamily = fileFamily(c.from, c.fromZone);
    const toFamily = fileFamily(c.to, c.toZone);
    if (fromFamily === toFamily) continue;
    if (FOUNDATION_FAMILIES.has(toFamily)) continue;
    if (COUPLING_FREE_FAMILIES.has(fromFamily) && COUPLING_FREE_FAMILIES.has(toFamily)) {
      violations.push(`${c.fromZone} → ${c.toZone} (${c.from} → ${c.to})`);
    }
  }
  return violations;
}

/**
 * Judge the top-level `zones` against the cohesion floor. `readSummary(zone)`
 * returns the zone's summary.json, or undefined when it has none. Returns the
 * production zones below the floor and every zone without a summary.
 */
export function findCohesionViolations(zones, readSummary, { types = {}, exceptions = new Map() } = {}) {
  const violations = [];
  const missing = [];
  for (const zone of zones) {
    const summary = readSummary(zone);
    if (!summary) {
      missing.push(`${zone.id} (no ${zoneFolderName(zone.id)}/summary.json)`);
      continue;
    }
    const cohesion = summary.riskMetrics?.cohesion;
    if (cohesion === undefined || cohesion === null) continue;
    const fileCount = summary.fileCount ?? summary.files?.length ?? 0;
    if (fileCount < MIN_FILES_FOR_COHESION_GATE) continue;
    const type = zoneType(zone, types);
    if (type && GATE_EXEMPT_ZONE_TYPES.has(type)) continue;
    if (exceptions.has(zone.id)) continue;
    if (cohesion < COHESION_THRESHOLD) {
      violations.push(`${zone.id}: cohesion ${cohesion} < ${COHESION_THRESHOLD}`);
    }
  }
  return { violations, missing };
}

/**
 * Cohesion exceptions no longer needed: the zone is not in `zones` or has no
 * summary, is under the size floor, or now meets the threshold.
 */
export function staleCohesionExceptions(zones, readSummary, exceptions) {
  const byId = new Map(zones.map((z) => [z.id, z]));
  const stale = [];
  for (const [zoneId] of exceptions) {
    const zone = byId.get(zoneId);
    const summary = zone && readSummary(zone);
    if (!summary) {
      stale.push(zoneId);
      continue;
    }
    const cohesion = summary.riskMetrics?.cohesion;
    const fileCount = summary.fileCount ?? summary.files?.length ?? 0;
    if (fileCount < MIN_FILES_FOR_COHESION_GATE) {
      stale.push(`${zoneId} (zone has ${fileCount} files; auto-skipped by size threshold)`);
      continue;
    }
    if (cohesion !== undefined && cohesion >= COHESION_THRESHOLD) {
      stale.push(`${zoneId} (cohesion ${cohesion} now meets threshold)`);
    }
  }
  return stale;
}
