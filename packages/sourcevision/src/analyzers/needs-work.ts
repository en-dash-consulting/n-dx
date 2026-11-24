/**
 * Which analysis items need work, and which zones that marks: one rule for
 * every surface that shows the needs-work set. The web dashboard's
 * Recommended fixes tile and its "!" zones, and the Graview projection's
 * `needsWork` and `highlighted` zones, all read {@link deriveNeedsWork}, so
 * they cannot disagree about a project.
 *
 * Pure: the same zones.json gives the same answer. What a surface adds on top
 * (readiness gaps, which enrichment pass unlocks a view, the words on a chip)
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
   * first. Observations are context, not work.
   */
  items: NeedsWorkItem[];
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

/** The finding kinds listed when no step covers them, in list order. */
const FINDING_KINDS: ReadonlyArray<readonly [NeedsWorkKind, ReadonlyArray<Finding["type"]>]> = [
  ["problem", ["anti-pattern"]],
  ["suggestion", ["suggestion"]],
  // Relationships and patterns are the architecture findings, sorted together.
  ["relationship", ["relationship", "pattern"]],
  ["move", ["move-file"]],
];

/** A repository-relative file path in an item's text. */
const PATH_IN_TEXT = /[\w@.-]+(?:\/[\w@.-]+)+\.[A-Za-z0-9]+/g;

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
  for (const path of text.match(PATH_IN_TEXT) ?? []) {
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
 * marked, as the dashboard counts them. `steps` are the steps to recommend;
 * every surface leaves it to the default, the first
 * {@link RECOMMENDED_STEP_LIMIT} of {@link deriveNextSteps} — a test passes
 * its own to pin the rest of the rule to known steps.
 */
export function deriveNeedsWork(
  zones: Zones,
  steps: readonly NextStep[] = deriveNextSteps(zones).slice(0, RECOMMENDED_STEP_LIMIT),
): NeedsWork {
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
  for (const [kind, types] of FINDING_KINDS) {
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

  return { steps: [...steps], items, findingZones, zones: marked };
}
