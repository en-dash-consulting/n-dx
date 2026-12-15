/**
 * Language packs' framework facts in the artifacts sourcevision already
 * writes: `routes` facts become `serverRoutes` groups in components.json,
 * `outboundCalls` facts become `outbound.json` dependencies, `entryPoints`
 * facts become `entrypoint` evidence in classifications.json.
 *
 * The imports phase collects these facts in the same pack call that reads
 * imports (`PackImportsOptions.framework`), so no file is parsed twice; a
 * phase run on its own reads them with `readImportsPackFrameworkFacts`. The
 * facts pass the role filters the existing detectors apply
 * ({@link ROUTE_SKIP_ROLES}, outbound's {@link SKIP_ROLES}). With no facts,
 * each merge returns its input unchanged.
 *
 * @module sourcevision/analyzers/pack-framework-facts
 */

import type { FactKind, FileFacts, OutboundCallFact } from "@n-dx/lang-kit";
import type { HttpMethod, Inventory, OutboundData, OutboundDependency, ServerRoute, ServerRouteGroup } from "../schema/index.js";
import { sortOutbound } from "../util/sort.js";
import type { PackSignal } from "./classify.js";
import { inferPrefix } from "./go-route-detection.js";
import { SKIP_ROLES } from "./outbound-detection.js";
import { ROUTE_SKIP_ROLES } from "./server-route-detection.js";

/**
 * The routes, outbound-call, entry-point, config-read, flag-check,
 * version-floor, legacy-construct and dynamic-code facts packs returned for
 * one analysis. Config reads and flag checks become config.json
 * (`pack-config-facts.ts`); version floors, legacy constructs and dynamic
 * code become the SDLC profile's `ecosystem`
 * (`pack-ecosystem.ts`); declarations become declarations.json
 * (`pack-declarations-files.ts`); test behaviours become tests.json's `behaviors`
 * (`tests-map.ts`).
 */
export type PackFrameworkFacts = readonly PackFrameworkFact[];

/** One file's framework facts, as its pack returned them (`packFrameworkFactsOf` in `pack-imports.ts`). */
export type PackFrameworkFact = Pick<
  FileFacts,
  "path" | "routes" | "outboundCalls" | "entryPoints" | "configReads" | "flagChecks" | "versionFloor" | "legacyConstructs" | "dynamicCode" | "declarations" | "testBehaviors"
> & {
  /**
   * The framework fact kinds the file's pack was asked for, which tells a
   * kind it found nothing of from one it was never asked for: a pack asked
   * for `versionFloor` gets the histogram even when no file has a floor.
   */
  readonly asked?: readonly FactKind[];
};

const HTTP_METHODS: ReadonlySet<string> = new Set<HttpMethod>(["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"]);

/** Path → role, for the files `facts` name. */
function rolesOf(inventory: Inventory): Map<string, string> {
  return new Map(inventory.files.map((f) => [f.path, f.role]));
}

/**
 * One group per file with routes. A route without a method accepts any
 * method; like `http.HandleFunc` in the Go detector, it is recorded as GET
 * since that's the most common use, but the handler accepts any method. A
 * method outside {@link HttpMethod} (TRACE) is dropped, and a repeated
 * method and path keeps its first handler, as in the other detectors.
 */
export function packRouteGroups(facts: PackFrameworkFacts, inventory: Inventory): ServerRouteGroup[] {
  const roles = rolesOf(inventory);
  // A mirror copy's routes are its source file's, already listed (mirrors.ts).
  const mirrored = new Set(inventory.files.filter((f) => f.mirrorOf !== undefined).map((f) => f.path));
  const groups: ServerRouteGroup[] = [];
  for (const { path: file, routes: found } of facts) {
    const role = roles.get(file);
    if (!found?.length || role === undefined || ROUTE_SKIP_ROLES.has(role) || mirrored.has(file)) continue;
    const routes: ServerRoute[] = [];
    const seen = new Set<string>();
    for (const fact of found) {
      const method = fact.method ?? "GET";
      if (!HTTP_METHODS.has(method)) continue;
      const key = `${method} ${fact.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      routes.push({
        file,
        method: method as HttpMethod,
        path: fact.path,
        ...(fact.handler === undefined ? {} : { handler: fact.handler }),
        ...(typeof fact.source === "string" ? { source: fact.source } : {}),
      });
    }
    if (routes.length === 0) continue;
    routes.sort((a, b) => a.method.localeCompare(b.method) || a.path.localeCompare(b.path));
    groups.push({ file, prefix: inferPrefix(routes), routes });
  }
  return groups;
}

/**
 * `groups` with the packs' route groups added, in the detectors' file
 * order. Without pack routes, `groups` itself.
 */
export function withPackRouteGroups(
  groups: ServerRouteGroup[],
  inventory: Inventory,
  facts: PackFrameworkFacts | undefined,
): ServerRouteGroup[] {
  const added = facts ? packRouteGroups(facts, inventory) : [];
  if (added.length === 0) return groups;
  // Stable: the detectors' groups keep their order among themselves.
  return [...groups, ...added].sort((a, b) => a.file.localeCompare(b.file));
}

const TARGET_SOURCES: ReadonlySet<string> = new Set<OutboundDependency["targetSource"]>(["literal", "env", "config", "unknown"]);

/** Whether a pack's fact has the target and client outbound.json requires; a pack is loaded code, so this is checked, not assumed. */
const writable = (call: OutboundCallFact): boolean =>
  typeof call.target === "string" && TARGET_SOURCES.has(call.targetSource) && typeof call.client === "string" && call.client !== "";

/**
 * One dependency per outbound-call fact, deduplicated per file on line,
 * kind, client and target as the detectors do. A fact without a confidence
 * is `inferred`; one without a target, target source or client is dropped
 * rather than written as a row outbound.json's schema rejects.
 */
export function packOutboundDependencies(facts: PackFrameworkFacts, inventory: Inventory): OutboundDependency[] {
  const roles = rolesOf(inventory);
  const dependencies: OutboundDependency[] = [];
  for (const { path: file, outboundCalls } of facts) {
    const role = roles.get(file);
    if (!outboundCalls?.length || role === undefined || SKIP_ROLES.has(role)) continue;
    const seen = new Set<string>();
    for (const call of outboundCalls) {
      if (!writable(call)) continue;
      const line = call.position.line;
      const key = `${line}|${call.kind}|${call.client}|${call.target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      dependencies.push({
        file,
        line,
        kind: call.kind,
        target: call.target,
        targetSource: call.targetSource,
        client: call.client,
        confidence: call.confidence ?? "inferred",
      });
    }
  }
  return dependencies;
}

/** A pack's entry-point fact is decisive on its own: the pack read the file's content, not its name. */
const ENTRY_POINT_WEIGHT = 1;

/**
 * The packs' entry-point facts as classification signals for the
 * `entrypoint` archetype, by file: `cli entry point: shebang (line 1)`,
 * `cron entry point: 0 3 * * * (crontab:4)`. A cron fact that names its
 * crontab line also gives the signal a structured `schedule`; a CLI one never.
 */
export function packEntryPointSignals(facts: PackFrameworkFacts | undefined): Map<string, PackSignal[]> {
  const signals = new Map<string, PackSignal[]>();
  for (const { path, entryPoints } of facts ?? []) {
    if (!entryPoints?.length) continue;
    signals.set(
      path,
      entryPoints.map((e) => ({
        archetypeId: "entrypoint",
        detail: e.kind === "cron" && e.schedule !== undefined
          ? `cron entry point: ${e.schedule} (${e.source})`
          : `${e.kind} entry point: ${e.source} (line ${e.position.line})`,
        weight: ENTRY_POINT_WEIGHT,
        ...(e.kind === "cron" && e.schedule !== undefined && e.crontab !== undefined
          ? { schedule: { expression: e.schedule, file: e.crontab.file, line: e.crontab.line } }
          : {}),
      })),
    );
  }
  return signals;
}

/** `data` with the packs' outbound calls added and sorted canonically. Without any, `data` itself. */
export function withPackOutbound(data: OutboundData, inventory: Inventory, facts: PackFrameworkFacts | undefined): OutboundData {
  const added = facts ? packOutboundDependencies(facts, inventory) : [];
  if (added.length === 0) return data;
  return sortOutbound({ dependencies: [...data.dependencies, ...added], contracts: data.contracts });
}
