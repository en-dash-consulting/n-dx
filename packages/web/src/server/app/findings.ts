/**
 * One problem, sent once. Several quick reviewers read the same change without
 * seeing each other, so the same problem can be recorded once for each. Pure.
 *
 * @module web/server/app/findings
 */

/** A finding as a run record holds it (hench's `RunQuickReviewFinding`). */
export interface RecordedFinding {
  id: string;
  /** Which reviewer raised it, from 1. Absent on a finding of the check of the fix. */
  reviewer?: number;
  /** Which check of the fix raised it, from 1. */
  check?: number;
  title: string;
  location?: string;
  verdict?: string;
  outcome: "fixed" | "deferred" | "dropped";
  reason?: string;
  /** The id of the finding this one repeats. Only later quick reviews write it. */
  sameAs?: string;
}

/**
 * The findings with repeats folded into the first that said it, in record
 * order. What is recorded decides; without it, only the location does. The
 * words of a finding are never compared, and a doubt keeps both.
 */
export function withoutRepeats(findings: readonly RecordedFinding[]): RecordedFinding[] {
  return findings.some((f) => f.sameAs !== undefined) ? foldNamed(findings) : foldByPlace(findings);
}

function foldNamed(findings: readonly RecordedFinding[]): RecordedFinding[] {
  const byId = new Map(findings.map((f) => [f.id, f]));
  return findings.filter((f) => {
    const first = f.sameAs === undefined || f.reviewer === undefined ? undefined : byId.get(f.sameAs);
    // A finding that is itself folded cannot hold another: the record never writes a chain.
    return !first || first === f || first.sameAs !== undefined || first.outcome !== f.outcome;
  });
}

function foldByPlace(findings: readonly RecordedFinding[]): RecordedFinding[] {
  const kept: Array<{ finding: RecordedFinding; place: Place | null; reviewers: Set<number> }> = [];
  for (const finding of findings) {
    const place = placeOf(finding.location);
    const { reviewer } = finding;
    const first = reviewer === undefined || !place ? undefined : kept.find((k) =>
      k.reviewers.size > 0 && !k.reviewers.has(reviewer)
      && k.finding.outcome === finding.outcome && samePlace(k.place, place));
    if (first) first.reviewers.add(reviewer!);
    else kept.push({ finding, place, reviewers: new Set(reviewer === undefined ? [] : [reviewer]) });
  }
  return kept.map((k) => k.finding);
}

interface Place {
  file: string;
  symbols: string[];
}

/** `L12`, `12-30`, `line 12`, `12:5`: where in the file, but not what. */
const LINE_NUMBER = /^(?:lines?\s*)?L?\d+(?::\d+)?(?:\s*[-–]\s*L?\d+(?::\d+)?)?$/i;

/** A location is a path, a colon, then symbols separated by commas or slashes. Null when it names no symbol. */
function placeOf(location: string | undefined): Place | null {
  const colon = location?.indexOf(":") ?? -1;
  if (!location || colon < 1) return null;
  const symbols = location.slice(colon + 1).split(/[,/]/).map((s) => s.trim().replace(/\(\)$/, ""))
    .filter((s) => s !== "" && !LINE_NUMBER.test(s));
  return symbols.length > 0 ? { file: location.slice(0, colon).trim().replace(/^\.\//, ""), symbols } : null;
}

function samePlace(a: Place | null, b: Place): boolean {
  return a !== null && a.file === b.file && a.symbols.some((s) => b.symbols.includes(s));
}

/** The file a finding is in, by name alone. */
export function fileNameOf(location: string | undefined): string | undefined {
  const path = location?.split(":")[0]!.trim();
  return path?.split(/[\\/]/).pop() || undefined;
}
