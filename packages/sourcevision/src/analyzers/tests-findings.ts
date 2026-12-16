/**
 * Findings from the tests map (pass 0, deterministic): untested source,
 * source reached only indirectly, candidate redundant tests, a per-zone
 * tier summary, unit tests that spawn, bind, call the network or sleep for
 * real (tier mismatch), unit tests with such calls it cannot confirm, real
 * sleeps before an assertion and wall-clock values reaching one. The tests
 * phase merges them into zones.json `findings` ({@link mergeTestsFindings}),
 * replacing the previous run's.
 *
 * All of it is static. "Untested" can miss coverage through a spawned CLI.
 * Only `mocked === false` counts as real behaviour. The timing findings use
 * the JS/TS parse alone (`markTimingFacts` in tests-map.ts): they miss a
 * sleep in a hook or a helper function, an assertion inside a helper, a
 * value passed through a function or an object, and a comparison asserted by
 * hand, and they never count a pack's facts, which carry no assertion
 * information.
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
  TestBehavior,
  TestEntry,
  TestsMap,
  TestTier,
} from "../schema/index.js";
import { cmp } from "../util/sort.js";
import { deduplicateFindings, enforceSeverityRules } from "./enrich-parsing.js";
import { reportableSources, untestedSources } from "./tests-map.js";

/**
 * Every finding here has this category. `ndx self-heal` leaves it out
 * (`rex recommend --exclude-tests`) because a static "untested" can be wrong:
 * code covered only through spawned end-to-end runs reads as untested.
 */
const CATEGORY = "tests";

/** Most untested-file findings per run: most incoming calls first, then path. */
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

/** The text every finding of this module starts with, by kind. */
export const TESTS_FINDING_PREFIX = {
  untested: "Untested:",
  untestedSummary: "Untested summary:",
  indirect: "Reached only indirectly:",
  redundant: "Candidate redundant tests:",
  tiers: "Tier coverage:",
  tierMismatch: "Tier mismatch:",
  tierMismatchSummary: "Tier mismatch summary:",
  unconfirmed: "Unconfirmed behaviors:",
  sleepBeforeAssertion: "Real sleep before assertion:",
  wallClockAssertion: "Wall-clock assertion:",
} as const;

/** Most tier-mismatch findings per run: most real behaviours first, then path. */
export const TIER_MISMATCH_FINDINGS_CAP = 12;
/** Most behaviours one tier-mismatch finding lists; its text states the rest. */
export const TIER_MISMATCH_BEHAVIORS_CAP = 5;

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
  const reportable = reportableSources(input.testsMap.sources, input.classifications);
  // A sample test under a fixtures directory is no test of the project's own.
  const tests = input.testsMap.tests.filter((t) => t.fixture !== true);

  return [
    ...untestedFindings(untestedSources(reportable), input, zoneOf),
    ...indirectFindings(reportable.filter((s) => s.reach.total > 0 && !s.testedBy.some((t) => t.depth === 1)).map((s) => s.path), zoneOf),
    ...redundancyFindings(tests, zoneOf),
    ...tierFindings({ ...input.testsMap, tests }, zoneOf),
    ...tierMismatchFindings(tests, zoneOf),
    ...unconfirmedFindings(tests, zoneOf),
    ...timingFindings(tests, zoneOf),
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
    category: CATEGORY,
    related: [s.path],
    anchors: s.untestedExports.slice(0, FINDING_LIST_CAP).map((symbol) => ({ file: s.path, symbol })),
  }));
  const rest = ranked.slice(UNTESTED_FINDINGS_CAP).map((s) => s.path);
  if (rest.length > 0) {
    findings.push({
      type: "observation",
      pass: 0,
      scope: GLOBAL,
      text: `${TESTS_FINDING_PREFIX.untestedSummary} ${shown.length} of ${ranked.length} source files exporting functions no test reaches are shown, most incoming calls first; the other ${rest.length} are not (${capped(rest)})`,
      severity: "info",
      category: CATEGORY,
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
    category: CATEGORY,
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
          category: CATEGORY,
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
      category: CATEGORY,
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
    category: CATEGORY,
    related: files.slice(0, FINDING_LIST_CAP),
    anchors: files.slice(0, FINDING_LIST_CAP).map((file) => ({ file })),
  }));
}

// ── Tier mismatch ────────────────────────────────────────────────────────────

/** The behaviours a unit test should not have, in the order findings name them. */
const UNIT_TIER_KINDS: readonly TestBehavior["kind"][] = ["spawn", "bind", "network", "sleep"];

const BEHAVIOR_PHRASE: Readonly<Record<TestBehavior["kind"], string>> = {
  spawn: "spawns a process",
  bind: "binds a port",
  network: "calls the network",
  sleep: "awaits a real sleep",
  "wall-clock": "reads the wall clock",
};

/** The phrases a tier mismatch names, in order; rex reads these from the text. */
export const UNIT_TIER_BEHAVIOR_PHRASES: readonly string[] = UNIT_TIER_KINDS.map((k) => BEHAVIOR_PHRASE[k]);

const isUnitTierKind = (b: TestBehavior): boolean => UNIT_TIER_KINDS.includes(b.kind);

/** The end of every `Tier mismatch:` warning: the map does not see what product code a test runs. */
const ADVICE_ONLY = "; advice only: the map reads tests and their helpers, not the product code they run";

/**
 * One `warning` per unit-tier test with a spawn, bind, network or sleep the
 * analysis found real (`mocked === false`; never a truthiness check, as
 * absent means "cannot tell"): `Tier mismatch: <test> is a unit test but
 * <behavior> (<callee>, <file>:<line>); …`, `<file>` being the helper when
 * the call sits in one. A temp-directory write is no behaviour, so it never
 * shows. At most {@link TIER_MISMATCH_FINDINGS_CAP}, most real behaviours
 * first, then path, with a `Tier mismatch summary:` stating "12 of N shown";
 * tests.json is never capped. A network call to this machine (`loopback`) is
 * no mismatch, nor is a call the map cannot follow (`importOnly`). Each ends with {@link ADVICE_ONLY}: the map does not read
 * product code, so a finding is advice and its absence proves nothing.
 */
function tierMismatchFindings(tests: readonly TestEntry[], zoneOf: (path: string) => string): Finding[] {
  const offending = tests
    .filter((t) => t.tier === "unit")
    .map((t) => ({
      test: t.path,
      real: t.behaviors.filter((b) => isUnitTierKind(b) && b.mocked === false && b.importOnly !== true && b.loopback !== true),
    }))
    .filter((t) => t.real.length > 0)
    .sort((a, b) => b.real.length - a.real.length || cmp(a.test, b.test));
  const shown = offending.slice(0, TIER_MISMATCH_FINDINGS_CAP);
  const findings: Finding[] = shown.map(({ test, real }) => {
    const listed = real.slice(0, TIER_MISMATCH_BEHAVIORS_CAP);
    const sites = listed.map((b) => `${BEHAVIOR_PHRASE[b.kind]} (${b.callee}, ${b.file}:${b.line})`).join("; ");
    const more = real.length - listed.length;
    const tail = more > 0 ? `; ${more} more not listed, ${real.length} in all` : "";
    return {
      type: "anti-pattern",
      pass: 0,
      scope: zoneOf(test),
      text: `${TESTS_FINDING_PREFIX.tierMismatch} ${test} is a unit test but ${sites}${tail}${ADVICE_ONLY}`,
      severity: "warning",
      category: CATEGORY,
      related: [...new Set([test, ...listed.map((b) => b.file)])],
      // The test first: tests sharing one helper's call would otherwise share
      // every anchor, and de-duplication would merge their findings.
      anchors: [{ file: test }, ...listed.map((b) => ({ file: b.file, lineRange: [b.line, b.line] as [number, number] }))],
    };
  });
  const rest = offending.slice(TIER_MISMATCH_FINDINGS_CAP).map((t) => t.test);
  if (rest.length > 0) {
    findings.push({
      type: "observation",
      pass: 0,
      scope: GLOBAL,
      text: `${TESTS_FINDING_PREFIX.tierMismatchSummary} ${shown.length} of ${offending.length} shown, most real spawn, bind, network and sleep calls first; the other ${rest.length} unit tests are not (${capped(rest)}); the map reads tests and their helpers, not the product code they run, so no finding does not prove a test stays inside the unit tier`,
      severity: "info",
      category: CATEGORY,
      related: rest.slice(0, FINDING_LIST_CAP),
      anchors: rest.slice(0, FINDING_LIST_CAP).map((file) => ({ file })),
    });
  }
  return findings;
}

/** `a`, `a or b`, `a, b or c`. */
const orList = (items: readonly string[]): string =>
  items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;

/**
 * Unit-tier tests with a spawn, bind, network or sleep the analysis could not
 * confirm as real (no `mocked` field): real but perhaps mocked (a pack's
 * facts), or perhaps not this behaviour at all (`history.listen(cb)`). No
 * per-test finding and no warning, one `info` per zone counting the test
 * files and naming the kinds present. A test that also has a
 * `mocked === false` behaviour still gets its warning, for those alone. A
 * call in a helper the test uses in a way the map cannot follow
 * (`importOnly`) or a network call to this machine (`loopback`) is not counted.
 */
function unconfirmedFindings(tests: readonly TestEntry[], zoneOf: (path: string) => string): Finding[] {
  const unconfirmed = (b: TestBehavior): boolean =>
    isUnitTierKind(b) && b.mocked === undefined && b.importOnly !== true && b.loopback !== true;
  const unknown = tests
    .filter((t) => t.tier === "unit")
    .map((t) => ({ test: t.path, kinds: new Set(t.behaviors.filter(unconfirmed).map((b) => b.kind)) }))
    .filter((t) => t.kinds.size > 0);
  return byZone(unknown, (t) => zoneOf(t.test)).map(([zone, list]) => {
    const present = new Set(list.flatMap((t) => [...t.kinds]));
    const kinds = UNIT_TIER_KINDS.filter((k) => present.has(k));
    const paths = list.map((t) => t.test);
    return {
      type: "observation",
      pass: 0,
      scope: zone,
      text: `${TESTS_FINDING_PREFIX.unconfirmed} ${plural(list.length, "unit-tier test")} ${list.length === 1 ? "has" : "have"} ${orList(kinds)} calls that could not be confirmed as real: they may be mocked, or not that behaviour at all (${capped(paths)})`,
      severity: "info",
      category: CATEGORY,
      related: paths.slice(0, FINDING_LIST_CAP),
      anchors: paths.slice(0, FINDING_LIST_CAP).map((file) => ({ file })),
    };
  });
}

/**
 * Real sleeps followed by an assertion in the same test body, and real
 * wall-clock values reaching an assertion, in any tier: `info`, one per zone
 * with a count and a capped list of `file:line` sites. The flags come from
 * the built-in JS/TS detection (`markTimingFacts` in tests-map.ts, where its
 * limits are stated); pack facts carry no assertion information, so other
 * languages' tests are never counted here.
 */
function timingFindings(tests: readonly TestEntry[], zoneOf: (path: string) => string): Finding[] {
  const kinds = [
    { prefix: TESTS_FINDING_PREFIX.sleepBeforeAssertion, pick: (b: TestBehavior) => b.kind === "sleep" && b.beforeAssertion === true, what: (n: number) => `${plural(n, "real sleep")} ${n === 1 ? "is" : "are"} awaited before an assertion in the same test` },
    { prefix: TESTS_FINDING_PREFIX.wallClockAssertion, pick: (b: TestBehavior) => b.kind === "wall-clock" && b.asserted === true, what: (n: number) => `${plural(n, "real wall-clock read")} ${n === 1 ? "reaches" : "reach"} an assertion` },
  ];
  return kinds.flatMap(({ prefix, pick, what }) => {
    // A helper's call reached by several tests is one site, zoned by its first test.
    const sites = new Map<string, { test: string; file: string; line: number }>();
    for (const t of tests) {
      for (const b of t.behaviors) {
        const key = `${b.file}:${b.line}`;
        if (b.mocked === false && pick(b) && !sites.has(key)) sites.set(key, { test: t.path, file: b.file, line: b.line });
      }
    }
    return byZone([...sites.values()], (s) => zoneOf(s.test)).map(([zone, list]) => {
      const files = [...new Set(list.map((s) => s.file))];
      return {
        type: "observation" as const,
        pass: 0,
        scope: zone,
        text: `${prefix} ${what(list.length)} (${capped(list.map((s) => `${s.file}:${s.line}`))})`,
        severity: "info" as const,
        category: CATEGORY,
        related: files.slice(0, FINDING_LIST_CAP),
        anchors: list.slice(0, FINDING_LIST_CAP).map((s) => ({ file: s.file, lineRange: [s.line, s.line] as [number, number] })),
      };
    });
  });
}

// ── Merge ────────────────────────────────────────────────────────────────────

/**
 * `existing` zones.json findings with this module's previous ones replaced by
 * `fresh`. Replaces even when `fresh` is empty, so fixed gaps disappear.
 */
export function mergeTestsFindings(existing: readonly Finding[], fresh: readonly Finding[]): Finding[] {
  return enforceSeverityRules(deduplicateFindings([...existing.filter((f) => !isTestsFinding(f)), ...fresh]));
}
