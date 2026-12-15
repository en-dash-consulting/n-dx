import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { testFindingSubject } from "./test-finding-criteria.js";

// ── Types ────────────────────────────────────────────────────────────

export interface AcknowledgedFinding {
  hash: string;
  reason: string;
  text: string;
  type?: string;
  scope?: string;
  acknowledgedAt: string;
  acknowledgedBy: string;
}

export interface AcknowledgedStore {
  version: 1;
  findings: AcknowledgedFinding[];
}

// ── Constants ────────────────────────────────────────────────────────

const STORE_FILE = "acknowledged-findings.json";

// ── Hash computation ─────────────────────────────────────────────────

/**
 * Compute a stable content hash for a finding.
 *
 * Normalizes volatile numbers (call counts, file counts) and lowercases
 * so that the same conceptual finding produces the same hash even when
 * thresholds shift counts between analysis runs.
 */
export function computeFindingHash(finding: { type: string; scope: string; text: string }): string {
  const normalized = finding.text.replace(/\d+/g, "N").toLowerCase().trim();
  const input = `${finding.type}:${finding.scope}:${normalized}`;
  return createHash("sha256").update(input).digest("hex").slice(0, 12);
}

// ── Store I/O ────────────────────────────────────────────────────────

function emptyStore(): AcknowledgedStore {
  return { version: 1, findings: [] };
}

/** Load acknowledged findings store. Returns empty store if file missing. */
export async function loadAcknowledged(rexDir: string): Promise<AcknowledgedStore> {
  try {
    const raw = await readFile(join(rexDir, STORE_FILE), "utf-8");
    const data = JSON.parse(raw) as AcknowledgedStore;
    if (data.version !== 1 || !Array.isArray(data.findings)) return emptyStore();
    return data;
  } catch {
    return emptyStore();
  }
}

/** Save acknowledged findings store to disk. */
export async function saveAcknowledged(rexDir: string, store: AcknowledgedStore): Promise<void> {
  await writeFile(join(rexDir, STORE_FILE), JSON.stringify(store, null, 2) + "\n");
}

// ── Pure operations ──────────────────────────────────────────────────

/** Add or update an acknowledged finding. Pure — returns new store, caller saves. */
export function acknowledgeFinding(
  store: AcknowledgedStore,
  hash: string,
  text: string,
  reason: string,
  by: string,
  type?: string,
  scope?: string,
): AcknowledgedStore {
  const existing = store.findings.filter((f) => f.hash !== hash);
  return {
    ...store,
    findings: [
      ...existing,
      { hash, reason, text, type, scope, acknowledgedAt: new Date().toISOString(), acknowledgedBy: by },
    ],
  };
}

/** Check if a finding hash is acknowledged. */
export function isAcknowledged(store: AcknowledgedStore, hash: string): boolean {
  return store.findings.some((f) => f.hash === hash);
}

/**
 * Remove an acknowledgement by hash. Pure — returns a new store. If no
 * acknowledgement matched the hash the returned store is unchanged.
 */
export function unacknowledgeFinding(
  store: AcknowledgedStore,
  hash: string,
): AcknowledgedStore {
  return {
    ...store,
    findings: store.findings.filter((f) => f.hash !== hash),
  };
}

/**
 * Resolve a user-supplied token to a full acknowledged-finding hash. Accepts
 * the full 12-char hash or any unique 4+ character prefix. Returns `null` if
 * no match exists; throws if the prefix is ambiguous.
 */
export function resolveAckHash(store: AcknowledgedStore, token: string): string | null {
  const t = token.trim().toLowerCase();
  if (!t) return null;
  const matches = store.findings.filter((f) => f.hash.startsWith(t));
  if (matches.length === 0) return null;
  if (matches.length > 1) {
    throw new Error(
      `Ambiguous ack hash "${token}" — matches ${matches.length} acknowledgements. Provide more characters.`,
    );
  }
  return matches[0].hash;
}

/**
 * Canonical acknowledgement-reason categories. Free-form values are also
 * accepted; the canonical set just gives the CLI a discoverable vocabulary
 * the analyzer can mine later to tune output.
 */
export const ACK_REASON_CATEGORIES = [
  "tool-artifact",
  "already-done",
  "doesnt-apply",
  "over-engineered",
  "speculative",
] as const;

// ── Fuzzy matching ────────────────────────────────────────────────────

function normalizeText(text: string): string {
  return text.toLowerCase().trim().replace(/\s+/g, " ");
}

function bigramSimilarity(a: string, b: string): number {
  if (a === b) return 1.0;
  if (a.length < 2 || b.length < 2) return a === b ? 1.0 : 0;

  const bigramsA = new Set<string>();
  for (let i = 0; i < a.length - 1; i++) bigramsA.add(a.slice(i, i + 2));

  const bigramsB = new Set<string>();
  for (let i = 0; i < b.length - 1; i++) bigramsB.add(b.slice(i, i + 2));

  let intersection = 0;
  for (const gram of bigramsA) {
    if (bigramsB.has(gram)) intersection++;
  }

  return (2 * intersection) / (bigramsA.size + bigramsB.size);
}

/** Similarity threshold for fuzzy cross-run finding matching. */
const FUZZY_SIMILARITY_THRESHOLD = 0.65;

/** `kind file` of a tests-map finding's text, or `undefined` for any other. */
function subjectKey(text: string | undefined): string | undefined {
  const subject = testFindingSubject(text ?? "");
  return subject && `${subject.kind} ${subject.file}`;
}

/**
 * How `acked` decides `finding` when both are tests-map findings: the same
 * kind and subject file, whatever their counts, names or call sites. The
 * shared sentence template defeats fuzzy matching and the digit-blind hash
 * (`v1.ts` and `v2.ts`). `undefined` when either is another finding.
 */
function subjectMatch(acked: AcknowledgedFinding, findingKey: string | undefined): boolean | undefined {
  if (findingKey === undefined) return undefined;
  const ackedKey = subjectKey(acked.text);
  return ackedKey === undefined ? undefined : ackedKey === findingKey;
}

/**
 * Check if a finding is acknowledged by exact hash, or for two tests-map
 * findings by kind and subject file.
 */
export function isAcknowledgedExact(
  store: AcknowledgedStore,
  finding: { hash: string; text: string },
): boolean {
  const key = subjectKey(finding.text);
  return store.findings.some((acked) => subjectMatch(acked, key) ?? acked.hash === finding.hash);
}

/**
 * Check if a finding is acknowledged, using fuzzy text matching as a fallback
 * when exact hash match fails. Finds matches among acknowledged findings with
 * the same type+scope, then compares normalized text via bigram Dice similarity.
 * Two tests-map findings match by kind and subject file only.
 */
export function isAcknowledgedFuzzy(
  store: AcknowledgedStore,
  finding: { hash: string; type: string; scope: string; text: string },
): boolean {
  if (isAcknowledgedExact(store, finding)) return true;

  const key = subjectKey(finding.text);
  const normalizedText = normalizeText(finding.text);
  for (const acked of store.findings) {
    if (subjectMatch(acked, key) !== undefined) continue;
    if (acked.type !== finding.type || acked.scope !== finding.scope) continue;
    const similarity = bigramSimilarity(normalizedText, normalizeText(acked.text));
    if (similarity >= FUZZY_SIMILARITY_THRESHOLD) return true;
  }

  return false;
}
