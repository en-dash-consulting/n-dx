/**
 * Acceptance criteria that name the subject of a sourcevision tests-map
 * finding, read from zones.json as plain data (rex never imports
 * sourcevision).
 *
 * Two kinds become criteria:
 * - `Untested: <file> exports N functions no test reaches (a, b, …)` → first
 *   a check, since the finding is static and misses coverage through a
 *   spawned CLI: `An existing test that already covers <file>, including
 *   through a spawned CLI, is named; if none does, a test reaches it`; then
 *   `A named existing test or a new one exercises <fn>` per named export (the
 *   first {@link SHOWN_EXPORTS}) and one line counting the rest.
 * - `Tier mismatch: <test> is a unit test but <behavior> (<callee>, <file>:<line>)…` →
 *   `<test> no longer <behavior> at the unit tier, or moves to tests/integration`
 *   per distinct behavior in {@link UNIT_TIER_BEHAVIORS}.
 *
 * The anchors and `related` fields are read first; the text is the fallback.
 *
 * @module rex/analyze/test-finding-criteria
 */

/** The fields of a zones.json finding this module reads. */
export interface TestFindingLike {
  text?: string;
  related?: readonly string[];
  anchors?: ReadonlyArray<{ file?: string; symbol?: string }>;
}

export const UNTESTED_PREFIX = "Untested:";
export const TIER_MISMATCH_PREFIX = "Tier mismatch:";

/** Exports named one per criterion; the rest are counted in one more. */
export const SHOWN_EXPORTS = 5;

const UNTESTED_TEXT = /^Untested:\s+(\S+)\s+exports\s+(\d+)\s+functions?\b[^(]*(?:\(([^)]*)\))?/;
const TIER_TEXT = /^Tier mismatch:\s+(\S+)\s+is a unit test but\s+(.+)$/s;

/**
 * The behavior phrases sourcevision writes in a tier mismatch, in its order.
 * `tests/integration/tests-findings-rex-criteria.test.js` fails when
 * sourcevision's list differs.
 */
export const UNIT_TIER_BEHAVIORS: readonly string[] = ["spawns a process", "binds a port", "calls the network", "awaits a real sleep"];

/** A site: a behavior phrase at the start or after `; ` (or `, `), then ` (`. */
const BEHAVIOR_SITE = new RegExp(`(?:^|[;,] )(${UNIT_TIER_BEHAVIORS.join("|")}) \\(`, "g");

/** The kind and subject file of a tests-map finding's text. */
export interface TestFindingSubject {
  kind: "untested" | "tier-mismatch";
  file: string;
}

/**
 * The kind and subject file `text` names: the untested file, or the unit test
 * of a tier mismatch; `undefined` for any other text. Reads text only,
 * because a stored acknowledgement keeps only the text.
 */
export function testFindingSubject(text: string): TestFindingSubject | undefined {
  const t = text.trim();
  const untested = UNTESTED_TEXT.exec(t);
  if (untested) return { kind: "untested", file: untested[1] };
  const tier = TIER_TEXT.exec(t);
  if (tier) return { kind: "tier-mismatch", file: tier[1] };
  return undefined;
}

/** Criteria naming what `finding` is about, or `[]` when it is neither kind. */
export function testFindingCriteria(finding: TestFindingLike): string[] {
  const text = finding.text?.trim() ?? "";
  if (text.startsWith(UNTESTED_PREFIX)) return untestedCriteria(finding, text);
  if (text.startsWith(TIER_MISMATCH_PREFIX)) return tierMismatchCriteria(finding, text);
  return [];
}

function untestedCriteria(finding: TestFindingLike, text: string): string[] {
  const parsed = UNTESTED_TEXT.exec(text);
  const file = finding.related?.[0] ?? finding.anchors?.find((a) => a.file)?.file ?? parsed?.[1];
  if (!file) return [];

  const fromAnchors = (finding.anchors ?? [])
    .filter((a) => a.file === file && a.symbol)
    .map((a) => a.symbol!);
  const fromText = (parsed?.[3] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "" && s !== "…");
  const names = [...new Set(fromAnchors.length > 0 ? fromAnchors : fromText)];
  const total = Math.max(parsed ? Number(parsed[2]) : 0, names.length);

  const shown = names.slice(0, SHOWN_EXPORTS);
  // The finding is static: coverage through a spawned CLI reads as untested,
  // so the first criterion asks for an existing test before a new one.
  const criteria = [
    `An existing test that already covers ${file}, including through a spawned CLI, is named; if none does, a test reaches it`,
    ...shown.map((fn) => `A named existing test or a new one exercises ${fn}`),
  ];
  const more = total - shown.length;
  if (more > 0 && shown.length > 0) {
    criteria.push(`A named existing test or a new one exercises ${more} more untested export${more === 1 ? "" : "s"} of ${file}`);
  }
  return criteria;
}

/** The lines {@link testFindingCriteria} writes, each matched whole. */
const GENERATED_CRITERIA: readonly RegExp[] = [
  /^An existing test that already covers \S+, including through a spawned CLI, is named; if none does, a test reaches it$/,
  /^A named existing test or a new one exercises (?:\S+|\d+ more untested exports? of \S+)$/,
  /^\S+ no longer .+ at the unit tier, or moves to tests\/integration$/,
];

/** True when `line` is one this module generates. */
export const isGeneratedCriterion = (line: string): boolean => GENERATED_CRITERIA.some((re) => re.test(line.trim()));

/**
 * The criteria a pending item keeps when `createItemsFromRecommendations`,
 * called with its `skip` strategy, refreshes it from the same recommendation.
 * `rex recommend --accept` never reaches this: on v2 it adds new changes, and
 * on v1 its recommendations form an epic hierarchy, which uses `force`.
 * Returns `generated` when the item has none or only generated lines; otherwise all
 * of `existing`, a person's lines included, plus the generated lines missing
 * from it.
 */
export function mergeGeneratedCriteria(existing: readonly string[] | undefined, generated: readonly string[]): string[] {
  if (existing === undefined || existing.every(isGeneratedCriterion)) return [...generated];
  const have = new Set(existing.map((l) => l.trim()));
  return [...existing, ...generated.filter((l) => !have.has(l.trim()))];
}

function tierMismatchCriteria(finding: TestFindingLike, text: string): string[] {
  const parsed = TIER_TEXT.exec(text);
  const test = finding.related?.[0] ?? finding.anchors?.find((a) => a.file)?.file ?? parsed?.[1];
  if (!test || !parsed) return [];

  // A behavior is a known phrase opening a `(<callee>, <file>:<line>)` site;
  // the parentheses inside a callee (`express().use(x).listen`) open none.
  const behaviors = new Set([...parsed[2].matchAll(BEHAVIOR_SITE)].map((m) => m[1]));

  return [...behaviors].map(
    (behavior) => `${test} no longer ${behavior} at the unit tier, or moves to tests/integration`,
  );
}
