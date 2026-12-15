/**
 * Findings from the tests map (pass 0, deterministic): untested source,
 * source reached only indirectly, candidate redundant tests and a per-zone
 * tier summary. The tests phase merges them into zones.json `findings`
 * ({@link mergeTestsFindings}), replacing the previous run's.
 *
 * Every finding is anchored and scoped to a zone (or `global` for a file no
 * zone holds), and starts with one of {@link TESTS_FINDING_PREFIXES}, which
 * rex recommend can recognise. `info` kinds are aggregated per zone with a
 * count and a capped list, never one finding per site.
 *
 * @module sourcevision/analyzers/tests-findings
 */

import type {
  CallGraph,
  Classifications,
  Finding,
  FindingAnchor,
  TestEntry,
  TestsMap,
  TestTier,
} from "../schema/index.js";
import { cmp } from "../util/sort.js";
import { deduplicateFindings, enforceSeverityRules } from "./enrich-parsing.js";

/** Most untested-file findings per run, chosen by call-graph fan-in. */
export const UNTESTED_FINDINGS_CAP = 12;
/** Most files, tests or names an aggregated finding lists; its count covers all. */
export const FINDING_LIST_CAP = 10;
/** Most redundancy clusters reported one by one in a zone; above it, one aggregate. */
export const REDUNDANT_CLUSTERS_PER_ZONE_CAP = 5;
/**
 * Jaccard similarity of two tests' depth-1 files plus reached functions at
 * or above which they are candidate duplicates. Several test files for one
 * module share its file but call different functions, which keeps them below
 * 0.9; near-identical reach (every function shared, at most one in ten
 * different) is what is left. Full transitive reach is not used: tests of
 * one entry point share almost all of it whatever they assert.
 */
export const REDUNDANT_TEST_SIMILARITY = 0.9;

/** Archetypes whose files are not expected to have unit tests of their own. */
const UNTESTED_SKIP_ARCHETYPES: ReadonlySet<string> = new Set(["entrypoint", "config", "types"]);

/** The text every finding of this module starts with, by kind. */
export const TESTS_FINDING_PREFIX = {
  untested: "Untested:",
  untestedSummary: "Untested summary:",
  indirect: "Reached only indirectly:",
  redundant: "Candidate redundant tests:",
  tiers: "Tier coverage:",
} as const;

export const TESTS_FINDING_PREFIXES: readonly string[] = Object.values(TESTS_FINDING_PREFIX);

/** True for a finding this module wrote. */
export const isTestsFinding = (f: Pick<Finding, "pass" | "text">): boolean =>
  f.pass === 0 && TESTS_FINDING_PREFIXES.some((p) => f.text.startsWith(p));

export interface TestsFindingsInput {
  readonly testsMap: TestsMap;
  /** File path → zone id, from zones.json. */
  readonly fileToZone: ReadonlyMap<string, string>;
  /** For fan-in when the untested cap applies. */
  readonly callGraph?: CallGraph;
  /** Entrypoint, config and types archetypes are not reported untested. */
  readonly classifications?: Classifications;
}

const GLOBAL = "global";

/** `items` joined, at most `cap` of them, with `, …` when some were left out. */
function capped(items: readonly string[], cap = FINDING_LIST_CAP): string {
  return items.length > cap ? `${items.slice(0, cap).join(", ")}, …` : items.join(", ");
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Group `items` by zone, zones in id order with `global` last. */
function byZone<T>(items: readonly T[], zoneOf: (item: T) => string): Array<[string, T[]]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const zone = zoneOf(item);
    let list = groups.get(zone);
    if (list === undefined) groups.set(zone, (list = []));
    list.push(item);
  }
  return [...groups].sort(([a], [b]) => Number(a === GLOBAL) - Number(b === GLOBAL) || cmp(a, b));
}

/** Pass-0 findings for `input`. Pure and sorted: the same input gives the same output. */
export function generateTestsFindings(input: TestsFindingsInput): Finding[] {
  const zoneOf = (path: string): string => input.fileToZone.get(path) ?? GLOBAL;
  const archetype = new Map((input.classifications?.files ?? []).map((f) => [f.path, f.archetype]));
  const reportable = input.testsMap.sources.filter((s) => {
    const a = archetype.get(s.path);
    return s.exportedFunctions > 0 && !(a != null && UNTESTED_SKIP_ARCHETYPES.has(a));
  });

  return [
    ...untestedFindings(reportable.filter((s) => s.reach.total === 0 && s.untestedExports.length > 0), input, zoneOf),
    ...indirectFindings(reportable.filter((s) => s.reach.total > 0 && !s.testedBy.some((t) => t.depth === 1)).map((s) => s.path), zoneOf),
    ...redundancyFindings(input.testsMap.tests, zoneOf),
    ...tierFindings(input.testsMap, zoneOf),
  ];
}

// ── Untested ─────────────────────────────────────────────────────────────────

function untestedFindings(
  untested: TestsMap["sources"],
  input: TestsFindingsInput,
  zoneOf: (path: string) => string,
): Finding[] {
  const fanIn = new Map<string, number>();
  for (const e of input.callGraph?.edges ?? []) {
    if (e.calleeFile !== null && e.calleeFile !== e.callerFile) fanIn.set(e.calleeFile, (fanIn.get(e.calleeFile) ?? 0) + 1);
  }
  const ranked = [...untested].sort((a, b) => (fanIn.get(b.path) ?? 0) - (fanIn.get(a.path) ?? 0) || cmp(a.path, b.path));
  const shown = ranked.slice(0, UNTESTED_FINDINGS_CAP);
  const findings: Finding[] = shown.map((s) => ({
    type: "anti-pattern",
    pass: 0,
    scope: zoneOf(s.path),
    text: `${TESTS_FINDING_PREFIX.untested} ${s.path} exports ${plural(s.untestedExports.length, "function")} no test reaches (${capped(s.untestedExports)})`,
    severity: "warning",
    category: "code",
    related: [s.path],
    anchors: s.untestedExports.slice(0, FINDING_LIST_CAP).map((symbol) => ({ file: s.path, symbol })),
  }));
  const rest = ranked.slice(UNTESTED_FINDINGS_CAP).map((s) => s.path);
  if (rest.length > 0) {
    findings.push({
      type: "observation",
      pass: 0,
      scope: GLOBAL,
      text: `${TESTS_FINDING_PREFIX.untestedSummary} ${plural(ranked.length, "source file")} export functions no test reaches; the ${shown.length} with the most incoming calls are listed, ${rest.length} more are not (${capped(rest)})`,
      severity: "info",
      category: "code",
      related: rest.slice(0, FINDING_LIST_CAP),
      anchors: rest.slice(0, FINDING_LIST_CAP).map((file) => ({ file })),
    });
  }
  return findings;
}

// ── Reached only indirectly ──────────────────────────────────────────────────

function indirectFindings(paths: readonly string[], zoneOf: (path: string) => string): Finding[] {
  return byZone(paths, zoneOf).map(([zone, files]) => ({
    type: "observation",
    pass: 0,
    scope: zone,
    text: `${TESTS_FINDING_PREFIX.indirect} ${plural(files.length, "source file")} with exported functions ${files.length === 1 ? "is" : "are"} reached by tests only through other files, with no test importing ${files.length === 1 ? "it" : "them"} directly (${capped(files)})`,
    severity: "info",
    category: "code",
    related: files.slice(0, FINDING_LIST_CAP),
    anchors: files.slice(0, FINDING_LIST_CAP).map((file) => ({ file })),
  }));
}

// ── Candidate redundant tests ────────────────────────────────────────────────

/** A test's depth-1 files and reached functions as comparable keys. */
function reachKeys(test: TestEntry): Set<string> {
  return new Set([
    ...test.reaches.files.map((f) => `file:${f.path}`),
    ...test.reaches.functions.map((f) => `fn:${f.file}#${f.name}`),
  ]);
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let shared = 0;
  for (const k of a) if (b.has(k)) shared++;
  return shared / (a.size + b.size - shared);
}

/**
 * Clusters of tests whose reach similarity is at least
 * {@link REDUNDANT_TEST_SIMILARITY}, each sorted, clusters by first test.
 * A test that reaches no function is left out: with only files to compare,
 * every split of one module's tests would look identical.
 */
export function redundantTestClusters(tests: readonly TestEntry[]): string[][] {
  const candidates = tests.filter((t) => t.reaches.functions.length > 0);
  const keys = candidates.map(reachKeys);
  const parent = candidates.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  // Only tests that share a depth-1 file or a function can be similar.
  const byKey = new Map<string, number[]>();
  keys.forEach((set, i) => {
    for (const k of set) {
      let list = byKey.get(k);
      if (list === undefined) byKey.set(k, (list = []));
      list.push(i);
    }
  });
  keys.forEach((set, i) => {
    const neighbours = new Set<number>();
    for (const k of set) for (const j of byKey.get(k)!) if (j > i) neighbours.add(j);
    for (const j of neighbours) {
      if (jaccard(set, keys[j]) >= REDUNDANT_TEST_SIMILARITY) parent[find(i)] = find(j);
    }
  });
  const clusters = new Map<number, string[]>();
  candidates.forEach((t, i) => {
    const root = find(i);
    let cluster = clusters.get(root);
    if (cluster === undefined) clusters.set(root, (cluster = []));
    cluster.push(t.path);
  });
  return [...clusters.values()]
    .filter((c) => c.length > 1)
    .map((c) => c.sort(cmp))
    .sort((a, b) => cmp(a[0], b[0]));
}

/** The zone most of `paths` sit in; ties to the lower id, `global` only when none is zoned. */
function majorityZone(paths: readonly string[], zoneOf: (path: string) => string): string {
  const counts = new Map<string, number>();
  for (const p of paths) {
    const z = zoneOf(p);
    if (z !== GLOBAL) counts.set(z, (counts.get(z) ?? 0) + 1);
  }
  return [...counts].sort(([a, x], [b, y]) => y - x || cmp(a, b))[0]?.[0] ?? GLOBAL;
}

function redundancyFindings(tests: readonly TestEntry[], zoneOf: (path: string) => string): Finding[] {
  const clusters = redundantTestClusters(tests);
  const findings: Finding[] = [];
  for (const [zone, list] of byZone(clusters, (c) => majorityZone(c, zoneOf))) {
    const anchorsOf = (paths: readonly string[]): FindingAnchor[] => paths.map((file) => ({ file }));
    if (list.length <= REDUNDANT_CLUSTERS_PER_ZONE_CAP) {
      for (const cluster of list) {
        findings.push({
          type: "observation",
          pass: 0,
          scope: zone,
          text: `${TESTS_FINDING_PREFIX.redundant} ${capped(cluster)} reach near-identical code; check whether they assert different things`,
          severity: "info",
          category: "code",
          related: cluster,
          anchors: anchorsOf(cluster),
        });
      }
      continue;
    }
    const listed = list.slice(0, FINDING_LIST_CAP).map((c) => c.join(" + "));
    const tests = list.flat().slice(0, FINDING_LIST_CAP);
    findings.push({
      type: "observation",
      pass: 0,
      scope: zone,
      text: `${TESTS_FINDING_PREFIX.redundant} ${list.length} clusters of tests in this zone reach near-identical code (${capped(listed)}); check whether they assert different things`,
      severity: "info",
      category: "code",
      related: tests,
      anchors: anchorsOf(tests),
    });
  }
  return findings;
}

// ── Tier summary ─────────────────────────────────────────────────────────────

const EVERY_TIER: readonly TestTier[] = ["unit", "integration", "e2e"];

function tierFindings(testsMap: TestsMap, zoneOf: (path: string) => string): Finding[] {
  const atEveryTier = testsMap.sources
    .filter((s) => {
      const direct = new Set(s.testedBy.filter((t) => t.depth === 1).map((t) => t.tier));
      return EVERY_TIER.every((tier) => direct.has(tier));
    })
    .map((s) => s.path);
  return byZone(atEveryTier, zoneOf).map(([zone, files]) => ({
    type: "observation",
    pass: 0,
    scope: zone,
    text: `${TESTS_FINDING_PREFIX.tiers} ${plural(files.length, "source file")} ${files.length === 1 ? "is" : "are"} imported directly by unit, integration and e2e tests (${capped(files)})`,
    severity: "info",
    category: "code",
    related: files.slice(0, FINDING_LIST_CAP),
    anchors: files.slice(0, FINDING_LIST_CAP).map((file) => ({ file })),
  }));
}

// ── Merge ────────────────────────────────────────────────────────────────────

/**
 * `existing` zones.json findings with this module's previous ones replaced by
 * `fresh`. Replaces even when `fresh` is empty, so fixed gaps disappear.
 */
export function mergeTestsFindings(existing: readonly Finding[], fresh: readonly Finding[]): Finding[] {
  return enforceSeverityRules(deduplicateFindings([...existing.filter((f) => !isTestsFinding(f)), ...fresh]));
}
