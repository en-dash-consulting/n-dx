/**
 * Which analysis items need work, and which zones that marks: one rule for
 * every surface that shows the needs-work set. The web dashboard's
 * Recommended fixes tile and its "!" zones, and the Graview projection's
 * `needsWork` and `highlighted` zones, all read {@link deriveNeedsWork}, so
 * they cannot disagree about a project.
 *
 * Pure: the same zones.json (and manifest, for an analysis older than
 * `enrichmentMode`) gives the same answer. The enrichment gates are part of
 * the rule: a kind of finding the analysis has not reached the pass for is
 * neither listed nor marks a zone, so no surface shows a "!" it cannot
 * explain. What a surface adds on top (readiness gaps, the words on a chip)
 * is presentation and stays with it.
 */

import type { Finding, NextStep, Zone, Zones } from "../schema/index.js";
import { deriveNextSteps } from "./next-steps.js";

/** How many of {@link deriveNextSteps}'s steps are recommended. */
export const RECOMMENDED_STEP_LIMIT = 5;

/**
 * A zone needs attention when its files barely hold together (cohesion
 * below `cohesion`) or it leans hard on other zones (coupling above
 * `coupling`).
 */
export const ZONE_ATTENTION = { cohesion: 0.4, coupling: 0.5 } as const;

/** The zone metric that flags a zone. */
export type ZoneConcern = "cohesion" | "coupling";

/** Which of a zone's metrics flag it, cohesion first. */
export function zoneConcerns(zone: Pick<Zone, "cohesion" | "coupling">): ZoneConcern[] {
  const concerns: ZoneConcern[] = [];
  if (zone.cohesion < ZONE_ATTENTION.cohesion) concerns.push("cohesion");
  if (zone.coupling > ZONE_ATTENTION.coupling) concerns.push("coupling");
  return concerns;
}

/** Whether a zone's metrics flag it. */
export function zoneNeedsAttention(zone: Pick<Zone, "cohesion" | "coupling">): boolean {
  return zoneConcerns(zone).length > 0;
}

/**
 * The enrichment pass each gated kind of finding needs before it is listed:
 * architecture findings (relationships and patterns) from pass 2, problems
 * from 3, suggestions from 4. Next steps and files to move are never gated.
 * The web dashboard's Architecture, Problems and Suggestions views unlock at
 * the same passes; `tests/integration/needs-work-agreement.test.js` holds the
 * two copies equal.
 */
export const ENRICHMENT_THRESHOLDS = { architecture: 2, problems: 3, suggestions: 4 } as const;

/** A gated group of finding kinds. */
export type EnrichmentGate = keyof typeof ENRICHMENT_THRESHOLDS;

/** The last pass any gate needs; a cascade analysis counts as this. */
export const FULL_ENRICHMENT_PASS = 4;

/** What the rule reads from manifest.json: the last run's mode, for a zones.json without `enrichmentMode`. */
export interface NeedsWorkManifest {
  lastAnalysis?: { mode?: string };
}

/**
 * The enrichment pass the gates read. A cascade analysis produces, in one
 * judged pass, every finding kind the generative passes 2-4 add one at a
 * time — and never runs those passes — so it counts as
 * {@link FULL_ENRICHMENT_PASS}. Older zones.json files predate
 * `enrichmentMode`; the manifest's last run mode covers them. A `--fast`
 * analysis is pass 0.
 */
export function effectiveEnrichmentPass(
  zones: Pick<Zones, "enrichmentPass" | "enrichmentMode"> | null | undefined,
  manifest?: NeedsWorkManifest | null,
): number {
  const pass = zones?.enrichmentPass ?? 0;
  if (pass < 1) return pass;
  const cascade = zones?.enrichmentMode === "cascade"
    || (zones?.enrichmentMode === undefined && manifest?.lastAnalysis?.mode === "cascade");
  return cascade ? Math.max(pass, FULL_ENRICHMENT_PASS) : pass;
}

/** What an item is: a next step, or the kind of finding no listed step covers. */
export type NeedsWorkKind = "step" | "problem" | "suggestion" | "relationship" | "pattern" | "move";

/** A zone's mark: "crit" for a critical or high item, "warn" for the rest. */
export type ZoneMark = "warn" | "crit";

export interface NeedsWorkItem {
  /** Stable within one analysis: `step-<i>`, or `<kind>-<finding index>`. */
  key: string;
  kind: NeedsWorkKind;
  /** A step's priority (high/medium/low), a finding's severity (critical/warning/info). */
  level: string;
  title: string;
  /** A step's description; a finding's text is its title. */
  detail?: string;
  /** The zones it touches: its scope, the zones its text names, and the zones of the files its text names. */
  zones: string[];
  /** The findings it stands for, as indices into `zones.findings`: a step's related findings, a finding's own. */
  findings: number[];
}

export interface ZoneNeed {
  mark: ZoneMark;
  /** An item at warning or medium and above touches the zone; otherwise only its metrics mark it. */
  needsWork: boolean;
  /** The title of the first item that marks it. */
  recommendation?: string;
  /** Its metrics that flag it; empty when an item alone marks it. */
  concerns: ZoneConcern[];
}

export interface NeedsWork {
  /** The recommended next steps: the first {@link RECOMMENDED_STEP_LIMIT}. */
  steps: NextStep[];
  /**
   * The items needing work: the recommended steps, then the problems,
   * suggestions, architecture findings (relationships and patterns
   * together) and files to move that no step covers, each kind most severe
   * first. Observations are context, not work. A kind in `gated` is left out.
   */
  items: NeedsWorkItem[];
  /** The enrichment pass the gates read ({@link effectiveEnrichmentPass}). */
  enrichmentPass: number;
  /**
   * The gated kinds this analysis has not reached the pass for, in list
   * order, each with the pass that unlocks it. Their findings are neither
   * listed in `items` nor mark a zone.
   */
  gated: Array<{ gate: EnrichmentGate; kinds: NeedsWorkKind[]; pass: number }>;
  /** The zones each finding touches, by finding index, covered findings included. */
  findingZones: string[][];
  /**
   * The top-level zones marked, by id: every zone whose metrics flag it, and
   * every zone an item at warning or medium and above touches. Sub-zones are
   * never marked.
   */
  zones: Record<string, ZoneNeed>;
}

const SEVERITY_ORDER: Record<string, number> = { critical: 0, warning: 1, info: 2 };

/** The finding kinds listed when no step covers them, in list order, with the gate each sits behind. */
const FINDING_KINDS: ReadonlyArray<{
  kind: NeedsWorkKind;
  types: ReadonlyArray<Finding["type"]>;
  /** Every item kind it lists as: a pattern is listed as itself. */
  kinds: NeedsWorkKind[];
  gate?: EnrichmentGate;
}> = [
  { kind: "problem", types: ["anti-pattern"], kinds: ["problem"], gate: "problems" },
  { kind: "suggestion", types: ["suggestion"], kinds: ["suggestion"], gate: "suggestions" },
  // Relationships and patterns are the architecture findings, sorted together.
  { kind: "relationship", types: ["relationship", "pattern"], kinds: ["relationship", "pattern"], gate: "architecture" },
  { kind: "move", types: ["move-file"], kinds: ["move"] },
];

/** A run of the characters a path in text is made of: word characters, `@`, `.`, `-` and `/`. */
const PATH_RUN = /[\w@./-]+/g;

/** An extension character: `[A-Za-z0-9]`. */
function isExtChar(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/**
 * Where a part ends as a path's last segment — after the extension of its
 * last `.` with a segment before it and an extension character after — or -1.
 */
function lastSegmentEnd(part: string): number {
  for (let q = part.length - 2; q >= 1; q--) {
    if (part.charCodeAt(q) === 46 && isExtChar(part.charCodeAt(q + 1))) {
      let end = q + 2;
      while (end < part.length && isExtChar(part.charCodeAt(end))) end++;
      return end;
    }
  }
  return -1;
}

/**
 * The repository-relative file paths in an item's text: two or more
 * `/`-separated segments of `[\w@.-]`, the last ending in `.` and an
 * extension. Exactly what `/[\w@.-]+(?:\/[\w@.-]+)+\.[A-Za-z0-9]+/g`
 * matches, in linear time: that pattern rescans a run from every position it
 * can start at, so a long run of `-` or `-/` in finding text took quadratic
 * time (CodeQL js/polynomial-redos).
 *
 * Every match lies inside one run of path characters. Split on `/`, a match
 * starts at a non-empty part and takes every non-empty part after it up to
 * the furthest one holding an extension, as the pattern's greedy segments
 * do, ending at that part's last extension. No other match can start in the
 * same chain of non-empty parts, so the scan resumes past it.
 */
export function pathsInText(text: string): string[] {
  const paths: string[] = [];
  for (const run of text.match(PATH_RUN) ?? []) {
    if (!run.includes("/")) continue;
    const parts = run.split("/");
    let i = 0;
    while (i < parts.length) {
      if (parts[i] === "") { i++; continue; }
      let chainEnd = i;
      while (chainEnd + 1 < parts.length && parts[chainEnd + 1] !== "") chainEnd++;
      for (let j = chainEnd; j > i; j--) {
        const end = lastSegmentEnd(parts[j]!);
        if (end < 0) continue;
        paths.push([...parts.slice(i, j), parts[j]!.slice(0, end)].join("/"));
        break;
      }
      i = chainEnd + 1;
    }
  }
  return paths;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface ZoneIndex {
  ids: ReadonlySet<string>;
  byFile: ReadonlyMap<string, string>;
  /** How each zone is recognised by name: quoted, or bare when hyphenated enough not to be a plain word. */
  named: ReadonlyArray<{ id: string; pattern: RegExp }>;
}

function zoneIndex(zones: readonly Zone[]): ZoneIndex {
  const byFile = new Map<string, string>();
  for (const z of zones) for (const f of z.files) byFile.set(f, z.id);
  return {
    ids: new Set(zones.map((z) => z.id)),
    byFile,
    named: zones.map((z) => ({
      id: z.id,
      pattern: z.id.includes("-")
        ? new RegExp(`(^|[^\\w-])${escapeRegExp(z.id)}($|[^\\w-])`)
        : new RegExp(`"${escapeRegExp(z.id)}"`),
    })),
  };
}

function zonesTouched(text: string, scope: string | undefined, index: ZoneIndex): string[] {
  const found = new Set<string>();
  if (scope && scope !== "global" && index.ids.has(scope)) found.add(scope);
  for (const { id, pattern } of index.named) if (pattern.test(text)) found.add(id);
  for (const path of pathsInText(text)) {
    const zone = index.byFile.get(path);
    if (zone) found.add(zone);
  }
  return [...found];
}

function itemMark(level: string): ZoneMark | null {
  if (level === "critical" || level === "high") return "crit";
  if (level === "warning" || level === "medium") return "warn";
  return null;
}

/**
 * The needs-work set of one analysis: the recommended steps, the items
 * needing work and the zones they mark. Only top-level zones are matched and
 * marked, as the dashboard counts them, and a finding behind an enrichment
 * gate the analysis has not reached is neither listed nor marks a zone.
 * `manifest` supplies the last run's mode for a zones.json older than
 * `enrichmentMode`. `steps` are the steps to recommend; every surface leaves
 * it to the default, the first {@link RECOMMENDED_STEP_LIMIT} of
 * {@link deriveNextSteps} — a test passes its own to pin the rest of the rule
 * to known steps.
 */
export function deriveNeedsWork(
  zones: Zones,
  options: { manifest?: NeedsWorkManifest | null; steps?: readonly NextStep[] } = {},
): NeedsWork {
  const steps = options.steps ?? deriveNextSteps(zones).slice(0, RECOMMENDED_STEP_LIMIT);
  const enrichmentPass = effectiveEnrichmentPass(zones, options.manifest);
  const gated: NeedsWork["gated"] = [];
  const topLevel = zones.zones ?? [];
  const findings = zones.findings ?? [];
  const index = zoneIndex(topLevel);
  const findingZones = findings.map((f) => zonesTouched(f.text, f.scope, index));
  const covered = new Set(steps.flatMap((s) => s.relatedFindings ?? []));

  const items: NeedsWorkItem[] = steps.map((s, i) => ({
    key: `step-${i}`,
    kind: "step",
    level: s.priority,
    title: s.title,
    detail: s.description,
    zones: zonesTouched(`${s.title} ${s.description}`, s.scope, index),
    findings: [...(s.relatedFindings ?? [])],
  }));
  for (const { kind, types, kinds, gate } of FINDING_KINDS) {
    if (gate && enrichmentPass < ENRICHMENT_THRESHOLDS[gate]) {
      gated.push({ gate, kinds: [...kinds], pass: ENRICHMENT_THRESHOLDS[gate] });
      continue;
    }
    findings
      .map((f, i) => ({ f, i }))
      .filter(({ f, i }) => types.includes(f.type) && !covered.has(i))
      .sort((a, b) => (SEVERITY_ORDER[a.f.severity ?? "info"] ?? 2) - (SEVERITY_ORDER[b.f.severity ?? "info"] ?? 2))
      .forEach(({ f, i }) => {
        const itemKind: NeedsWorkKind = f.type === "pattern" ? "pattern" : kind;
        items.push({ key: `${itemKind}-${i}`, kind: itemKind, level: f.severity ?? "info", title: f.text, zones: findingZones[i]!, findings: [i] });
      });
  }

  const marked: Record<string, ZoneNeed> = {};
  for (const z of topLevel) {
    const concerns = zoneConcerns(z);
    if (concerns.length > 0) marked[z.id] = { mark: "warn", needsWork: false, concerns };
  }
  for (const item of items) {
    const mark = itemMark(item.level);
    if (!mark) continue;
    for (const id of item.zones) {
      const need = marked[id] ?? (marked[id] = { mark, needsWork: false, concerns: [] });
      if (mark === "crit") need.mark = "crit";
      if (!need.needsWork) {
        need.needsWork = true;
        need.recommendation = item.title;
      }
    }
  }

  return { steps: [...steps], items, enrichmentPass, gated, findingZones, zones: marked };
}
