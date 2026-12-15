/**
 * File classification engine.
 *
 * Classifies each source file against the archetype catalog by matching
 * weighted signals (path patterns, directory patterns, filename patterns,
 * export patterns) and accumulating evidence scores.
 *
 * The highest-scoring archetype above the confidence threshold becomes
 * the primary classification. Additional archetypes above a secondary
 * threshold are recorded as secondaryArchetypes.
 */

import { basename } from "node:path";
import type {
  Inventory,
  Imports,
  ImportEdge,
  ArchetypeDefinition,
  ArchetypeSignal,
  FileClassification,
  ClassificationEvidence,
  CronSchedule,
  Classifications,
  ClassificationsSummary,
  AnalyzeTokenUsage,
} from "../schema/index.js";
import { isOutsideStructure } from "./third-party.js";
import { BUILTIN_ARCHETYPES } from "./archetypes.js";
import { sortClassifications } from "../util/sort.js";
import { callClaude, ClaudeClientError, getJudgmentRoute } from "./claude-client.js";
import { askJev, choice } from "@n-dx/llm-client";
import type { ChoiceQuestion, JsonValue } from "@n-dx/llm-client";
import { emptyAnalyzeTokenUsage, accumulateTokenUsage } from "./token-usage.js";
import { startSpinner } from "../cli/output.js";
import type { PromptEnvelope } from "@n-dx/llm-client";
import { section, svPromptEnvelope, svPrompt } from "./prompt-envelope.js";
import { collectFileHeaders } from "./file-headers.js";
import { markBatch } from "./analyze-progress.js";
import { askSplittingWhenTooLarge, jevRequestByteCeiling, jsonBytes, logJevRequest, packBySize } from "./jev-split.js";

/** Minimum accumulated score for a primary classification. */
const PRIMARY_THRESHOLD = 0.4;

/** Minimum accumulated score for a secondary classification. */
const SECONDARY_THRESHOLD = 0.3;

export interface ClassifyOptions {
  /** Previous classifications for incremental mode. */
  previousClassifications?: Classifications;
  /** Changed files (from inventory diff) — only reclassify these. */
  changedFiles?: Set<string>;
  /** Custom archetypes to merge with built-ins. */
  customArchetypes?: ArchetypeDefinition[];
  /** Per-file overrides: path → archetype ID. */
  overrides?: Record<string, string>;
  /** Detected project language (e.g. "go", "typescript"). Signals with a `languages` filter only fire when the project language matches. */
  projectLanguage?: string;
  /**
   * All detected project languages, ordered primary-first (e.g. `["go", "typescript"]`).
   * When provided, archetype signals with a `languages` filter fire if ANY of these
   * languages match. Falls back to `[projectLanguage]` when omitted.
   */
  projectLanguages?: string[];
  /**
   * Path → what a language pack read in the file's content that points to an
   * archetype (a PHP script cron runs is an entry point). Scored like any
   * signal, recorded with `signalKind` `pack`, except that the primary
   * archetype is chosen among those a pack signal supports, whatever the
   * path scores of the others. A file with pack signals, or
   * whose previous classification had any, is always reclassified: the
   * facts can change without the file changing (an edited crontab).
   */
  packSignals?: ReadonlyMap<string, readonly PackSignal[]>;
}

/** A language pack's evidence for an archetype, read from file content rather than its path. */
export interface PackSignal {
  archetypeId: string;
  detail: string;
  weight: number;
  /** A cron job's schedule, recorded on the evidence as written. */
  schedule?: CronSchedule;
}

/**
 * Classify all source files against the archetype catalog.
 */
export function analyzeClassifications(
  inventory: Inventory,
  imports: Imports,
  options?: ClassifyOptions,
): Classifications {
  const archetypes = mergeArchetypes(
    BUILTIN_ARCHETYPES,
    options?.customArchetypes,
  );

  // Build export map: file → exported symbol names
  const exportMap = buildExportMap(imports.edges);

  // Determine which files need reclassification
  const previousMap = new Map<string, FileClassification>();
  if (options?.previousClassifications) {
    for (const fc of options.previousClassifications.files) {
      previousMap.set(fc.path, fc);
    }
  }

  // Third-party and mirror-copy files get no archetype, and so never reach the model escalation pass.
  const sourceFiles = inventory.files.filter((f) => f.role === "source" && !isOutsideStructure(f));
  const classifications: FileClassification[] = [];

  for (const file of sourceFiles) {
    // User override takes highest priority
    if (options?.overrides?.[file.path]) {
      const archetypeId = options.overrides[file.path];
      const valid = archetypes.some((a) => a.id === archetypeId);
      classifications.push({
        path: file.path,
        archetype: valid ? archetypeId : null,
        confidence: valid ? 1.0 : 0,
        source: "user-override",
      });
      continue;
    }

    // Incremental: reuse cached classification for unchanged files
    const packSignals = options?.packSignals?.get(file.path);
    if (
      options?.changedFiles &&
      !options.changedFiles.has(file.path) &&
      previousMap.has(file.path) &&
      !packSignals?.length &&
      !previousMap.get(file.path)!.evidence?.some((e) => e.signalKind === "pack")
    ) {
      const prev = previousMap.get(file.path)!;
      // Don't reuse user overrides that were removed
      if (prev.source !== "user-override" || options?.overrides?.[file.path]) {
        classifications.push(prev);
        continue;
      }
    }

    // Classify the file — prefer projectLanguages array over single projectLanguage
    const result = classifyFile(
      file.path,
      archetypes,
      exportMap.get(file.path),
      options?.projectLanguages
        ?? (options?.projectLanguage ? [options.projectLanguage] : undefined),
      packSignals,
    );
    classifications.push(result);
  }

  const summary = computeSummary(classifications);

  return sortClassifications({
    archetypes,
    files: classifications,
    summary,
  });
}

/**
 * Classify a single file against all archetypes.
 */
function classifyFile(
  filePath: string,
  archetypes: ArchetypeDefinition[],
  exports?: string[],
  projectLanguages?: string[],
  packSignals: readonly PackSignal[] = [],
): FileClassification {
  const fileName = basename(filePath);
  const evidence: ClassificationEvidence[] = [];

  // Accumulate scores per archetype
  const scores = new Map<string, number>();

  for (const archetype of archetypes) {
    let archetypeScore = 0;

    for (const signal of packSignals) {
      if (signal.archetypeId !== archetype.id) continue;
      archetypeScore += signal.weight;
      evidence.push({
        archetypeId: archetype.id,
        signalKind: "pack",
        detail: signal.detail,
        weight: signal.weight,
        ...(signal.schedule ? { schedule: signal.schedule } : {}),
      });
    }

    for (const signal of archetype.signals) {
      // Skip signals scoped to languages that don't match any project language
      if (signal.languages && signal.languages.length > 0 && projectLanguages && projectLanguages.length > 0) {
        if (!projectLanguages.some((lang) => signal.languages!.includes(lang))) continue;
      }

      const match = matchSignal(signal, filePath, fileName, exports);
      if (match) {
        archetypeScore += signal.weight;
        evidence.push({
          archetypeId: archetype.id,
          signalKind: signal.kind,
          detail: match,
          weight: signal.weight,
        });
      }
    }

    if (archetypeScore > 0) {
      scores.set(archetype.id, archetypeScore);
    }
  }

  // Find primary archetype (highest score above threshold). A pack signal is
  // read from the file's content, so an archetype it supports outranks any
  // path score: a cron script under app/lib/core/ is an entry point.
  const packArchetypes = new Set(packSignals.filter((s) => scores.has(s.archetypeId)).map((s) => s.archetypeId));
  let primaryId: string | null = null;
  let primaryScore = 0;
  for (const [id, score] of scores) {
    if (packArchetypes.size > 0 && !packArchetypes.has(id)) continue;
    if (score > primaryScore) {
      primaryScore = score;
      primaryId = id;
    }
  }

  if (primaryScore < PRIMARY_THRESHOLD) {
    primaryId = null;
    primaryScore = 0;
  }

  // Find secondary archetypes (above secondary threshold, not primary)
  const secondaryArchetypes: string[] = [];
  for (const [id, score] of scores) {
    if (id !== primaryId && score >= SECONDARY_THRESHOLD) {
      secondaryArchetypes.push(id);
    }
  }
  secondaryArchetypes.sort();

  // Normalize confidence to 0-1 range (cap at 1.0)
  const confidence = Math.min(primaryScore, 1.0);

  return {
    path: filePath,
    archetype: primaryId,
    ...(secondaryArchetypes.length > 0 ? { secondaryArchetypes } : {}),
    confidence: Math.round(confidence * 100) / 100,
    source: "algorithmic" as const,
    ...(evidence.length > 0 ? { evidence } : {}),
  };
}

/**
 * Match a single signal against a file. Returns a description string if matched.
 */
function matchSignal(
  signal: ArchetypeSignal,
  filePath: string,
  fileName: string,
  exports?: string[],
): string | null {
  const re = new RegExp(signal.pattern);

  switch (signal.kind) {
    case "path":
      if (re.test(filePath)) return `path matches ${signal.pattern}`;
      return null;

    case "filename":
      if (re.test(fileName)) return `filename "${fileName}" matches ${signal.pattern}`;
      return null;

    case "directory":
      // Directory signals use string containment for simple patterns
      if (filePath.includes(signal.pattern)) return `path contains "${signal.pattern}"`;
      return null;

    case "export":
      if (!exports) return null;
      for (const sym of exports) {
        if (re.test(sym)) return `exports "${sym}" matching ${signal.pattern}`;
      }
      return null;

    case "import":
      // Import signal matching would require the full import graph
      // For now, handle via evidence from the import data
      return null;

    default:
      return null;
  }
}

/**
 * Build a map of file → exported symbol names from re-export edges.
 * This captures symbols available for export-based classification.
 */
function buildExportMap(edges: ImportEdge[]): Map<string, string[]> {
  const result = new Map<string, string[]>();

  for (const edge of edges) {
    if (edge.type === "reexport") {
      // The source file exports these symbols
      let list = result.get(edge.to);
      if (!list) {
        list = [];
        result.set(edge.to, list);
      }
      for (const sym of edge.symbols) {
        if (!list.includes(sym)) list.push(sym);
      }
    }
  }

  return result;
}

/**
 * Merge custom archetypes with built-ins. Custom archetypes with the same ID
 * override the built-in definition.
 */
function mergeArchetypes(
  builtins: ArchetypeDefinition[],
  custom?: ArchetypeDefinition[],
): ArchetypeDefinition[] {
  if (!custom || custom.length === 0) return [...builtins];

  const merged = new Map<string, ArchetypeDefinition>();
  for (const a of builtins) merged.set(a.id, a);
  for (const a of custom) merged.set(a.id, a);
  return [...merged.values()];
}

/**
 * Compute summary statistics from classifications.
 */
function computeSummary(files: FileClassification[]): ClassificationsSummary {
  const byArchetype: Record<string, number> = {};
  const bySource: Record<string, number> = {};
  let totalClassified = 0;
  let totalUnclassified = 0;

  for (const fc of files) {
    if (fc.archetype) {
      totalClassified++;
      byArchetype[fc.archetype] = (byArchetype[fc.archetype] ?? 0) + 1;
    } else {
      totalUnclassified++;
    }
    bySource[fc.source] = (bySource[fc.source] ?? 0) + 1;
  }

  return { totalClassified, totalUnclassified, byArchetype, bySource };
}

// ── LLM-assisted classification ─────────────────────────────────────────────

export interface LLMClassifyResult {
  updatedFiles: FileClassification[];
  tokenUsage: AnalyzeTokenUsage;
}

/** Maximum files per LLM batch. */
const LLM_BATCH_SIZE = 30;

/**
 * Files per escalation call. Escalations are queued across Jev batches and
 * sent this many at a time: one text-model call per batch that had any
 * ambiguous file used to make the pass ~30× slower than Jev on a large
 * legacy repository, for calls of one to a few files each.
 */
export const ESCALATION_BATCH_SIZE = 40;

/**
 * Enrich unclassified files by asking the LLM to assign archetypes.
 * Runs after the algorithmic pass. Files the LLM can't classify stay null.
 */
export async function enrichClassificationsWithLLM(
  classifications: Classifications,
  inventory: Inventory,
  imports: Imports,
  opts?: {
    /** Enables file headers in the text prompt for files Jev could not place confidently. */
    projectDir?: string;
  },
): Promise<LLMClassifyResult> {
  const tokenUsage = emptyAnalyzeTokenUsage();
  const updatedFiles: FileClassification[] = [];

  // Collect unclassified files (null archetype, algorithmic source)
  const unclassified = classifications.files.filter(
    (f) => f.archetype === null && f.source === "algorithmic",
  );

  if (unclassified.length === 0) {
    return { updatedFiles, tokenUsage };
  }

  // The full definitions: the text prompt reads id/name/description, the Jev
  // criteria also cite each archetype's signal patterns as examples.
  const archetypeCatalog = classifications.archetypes;

  // Judgment route decided once per pass, not per batch, so the notice below
  // prints once and every batch takes the same path.
  const judgmentRoute = getJudgmentRoute("code.classify");
  if (judgmentRoute === "typesafe") {
    console.log(`  [classify] code.classify routed to TypeSafe Jev (${JEV_MODEL})`);
  }
  const projectLanguages = Object.entries(inventory.summary.byLanguage)
    .sort((a, b) => b[1] - a[1])
    .map(([lang]) => lang);

  // Batch unclassified files: by count for the text model, and for Jev also
  // under the request byte ceiling.
  const batches = judgmentRoute === "typesafe"
    ? packBySize(unclassified, (f) => jevClassifyFileBytes(f, archetypeCatalog, projectLanguages), jevRequestByteCeiling(), { maxCount: LLM_BATCH_SIZE })
    : packBySize(unclassified, () => 0, Infinity, { maxCount: LLM_BATCH_SIZE });

  // Valid archetype IDs for validation
  const validIds = new Set(classifications.archetypes.map((a) => a.id));

  // Escalation: a file Jev leaned on but not confidently goes to the text
  // model with more evidence than Jev was given — its leading doc comment.
  // A confident `none` is a real answer and stays unclassified. Queued across
  // batches and sent ESCALATION_BATCH_SIZE at a time.
  const pending: FileClassification[] = [];
  let escalated = 0;
  let escalationCalls = 0;
  const escalate = async (all: boolean): Promise<"auth-error" | void> => {
    while (pending.length >= ESCALATION_BATCH_SIZE || (all && pending.length > 0)) {
      const chunk = pending.splice(0, ESCALATION_BATCH_SIZE);
      escalationCalls++;
      const label = ` escalation ${escalationCalls}`;
      console.log(`  [classify]${label} ${chunk.length} ambiguous file(s) escalated to the text model with headers`);
      const headers = collectFileHeaders(chunk.map((f) => f.path), opts?.projectDir);
      const result = await classifyBatchWithLLM(chunk, archetypeCatalog, validIds, label, tokenUsage, headers);
      if (result === "auth-error") return "auth-error";
      if (result) updatedFiles.push(...result);
    }
  };

  let stopped = false;
  for (let batchIdx = 0; batchIdx < batches.length; batchIdx++) {
    const batch = batches[batchIdx];
    const batchLabel = batches.length > 1 ? ` batch ${batchIdx + 1}/${batches.length}` : "";
    markBatch("classification", batchIdx, batches.length);

    if (judgmentRoute !== "typesafe") {
      const result = await classifyBatchWithLLM(batch, archetypeCatalog, validIds, batchLabel, tokenUsage);
      if (result === "auth-error") break;
      if (result) updatedFiles.push(...result);
      continue;
    }

    const judged = await classifyBatchWithJev(batch, archetypeCatalog, batchLabel, tokenUsage, projectLanguages);
    if (judged === "auth-error") {
      stopped = true;
      break;
    }
    if (!judged) continue;
    updatedFiles.push(...judged.results);
    pending.push(...judged.escalate);
    escalated += judged.escalate.length;
    if ((await escalate(false)) === "auth-error") {
      stopped = true;
      break;
    }
  }
  if (!stopped) await escalate(true);
  if (escalated > 0) {
    console.log(`  [classify] ${escalated} ambiguous file(s) escalated in ${escalationCalls} text-model call(s)`);
  }
  markBatch("classification", batches.length, batches.length);

  return { updatedFiles, tokenUsage };
}

/** Attempt configs for retry degradation. */
interface LLMClassifyAttemptConfig {
  includeDescriptions: boolean;
  maxFiles: number;
}

function computeLLMClassifyAttempts(batchSize: number): LLMClassifyAttemptConfig[] {
  return [
    { includeDescriptions: true, maxFiles: batchSize },
    { includeDescriptions: false, maxFiles: batchSize },
    { includeDescriptions: false, maxFiles: Math.min(15, batchSize) },
  ];
}

/**
 * Classify a single batch of files via Claude with retry.
 * Returns classified files, null on total failure, or "auth-error" to signal stop.
 */
async function classifyBatchWithLLM(
  batch: FileClassification[],
  archetypeCatalog: ArchetypeDefinition[],
  validIds: Set<string>,
  batchLabel: string,
  tokenUsage: AnalyzeTokenUsage,
  headers?: Record<string, string>,
): Promise<FileClassification[] | null | "auth-error"> {
  const attempts = computeLLMClassifyAttempts(batch.length);

  for (let attempt = 0; attempt < attempts.length; attempt++) {
    const config = attempts[attempt];
    const filesToClassify = batch.slice(0, config.maxFiles);

    const prompt = buildLLMClassifyPrompt(filesToClassify, archetypeCatalog, config.includeDescriptions, headers);
    const promptLevel = config.includeDescriptions ? "full" : "compact";
    const spinner = startSpinner(
      `  [classify]${batchLabel} Calling LLM (attempt ${attempt + 1}/${attempts.length}, ${promptLevel} prompt, ${filesToClassify.length} files)...`,
    );

    let callText: string;
    try {
      // Light tier via the routing registry. This is the textbook cheap-tier
      // call: a fixed-size batch in, an enum-constrained list out, with the
      // contract enforced below — unknown paths and unknown archetype ids are
      // dropped per item, and the attempt ladder degrades the prompt on a
      // parse failure. A wrong answer costs one dropped classification.
      const callResult = await callClaude(prompt, undefined, { taskClass: "code.classify" });
      accumulateTokenUsage(tokenUsage, callResult.tokenUsage);
      callText = callResult.text;
    } catch (err) {
      spinner.stop();
      if (err instanceof ClaudeClientError) {
        if (err.reason === "auth" || err.reason === "not-found") {
          console.warn(`  [classify] ${err.reason === "auth" ? "Authentication error — run 'ndx config' and verify vendor credentials" : "LLM CLI not found"}`);
          console.warn(`  [classify]   ${err.message.slice(0, 200)}`);
          return "auth-error";
        }
        accumulateTokenUsage(tokenUsage, undefined);
        const label = attempt < attempts.length - 1 ? "retrying with simpler prompt" : "giving up on this batch";
        console.warn(`  [classify]${batchLabel} Attempt ${attempt + 1}/${attempts.length} failed (${err.reason}) — ${label}`);
        continue;
      }
      throw err;
    }
    spinner.stop();

    // Parse JSON array response
    const parsed = tryParseClassifyResponse(callText);
    if (!parsed || parsed.length === 0) {
      const label = attempt < attempts.length - 1 ? "retrying with simpler prompt" : "giving up on this batch";
      console.warn(`  [classify]${batchLabel} Attempt ${attempt + 1}/${attempts.length}: invalid response — ${label}`);
      continue;
    }

    // Map results back to FileClassification objects
    const pathSet = new Set(filesToClassify.map((f) => f.path));
    const results: FileClassification[] = [];

    for (const item of parsed) {
      if (!item.path || !pathSet.has(item.path)) continue;
      if (!item.archetype || !validIds.has(item.archetype)) continue;

      results.push({
        path: item.path,
        archetype: item.archetype,
        confidence: 0.7,
        source: "llm" as const,
        evidence: item.reason
          ? [{ archetypeId: item.archetype, signalKind: "path" as const, detail: item.reason, weight: 0.7 }]
          : undefined,
      });
    }

    if (attempt > 0 && results.length > 0) {
      console.log(`  [classify]${batchLabel} Succeeded on attempt ${attempt + 1}`);
    }

    return results;
  }

  console.warn(`  [classify]${batchLabel} All attempts exhausted — leaving files unclassified`);
  return null;
}

// ── Jev (judgment) classification ────────────────────────────────────────────

/** Model tag reported in the notice and in `AnalyzeTokenUsage.model`. */
const JEV_MODEL = "jev-latest";

/**
 * Minimum probability Jev must place on its chosen archetype. Deliberately the
 * same bar as the heuristic pass's `PRIMARY_THRESHOLD`: a file the signals
 * could not classify at 0.4 should not be classified by a judgment the model
 * holds at less than 0.4 either.
 */
const JEV_MIN_PROBABILITY = PRIMARY_THRESHOLD;

/** The no-match option; every Choice needs one because the catalog is not exhaustive. */
const JEV_NONE = "none";

/**
 * Probability on `none` at which "no archetype fits" is taken as the answer
 * rather than as uncertainty. Below it, and below {@link JEV_MIN_PROBABILITY}
 * for any other option, the file is escalated to the text model. 0.45, not
 * the earlier 0.6: on a real legacy repository nearly every batch escalated,
 * yet most files still ended with no archetype, so the text model added
 * little for most of the run's model time.
 */
const JEV_CONFIDENT_NONE = 0.45;

/** Outcome of one Jev classification batch. */
export interface JevClassifyBatch {
  results: FileClassification[];
  /** Files Jev leaned on but not confidently — worth a second look with more evidence. */
  escalate: FileClassification[];
}

export interface JevClassifyRequest {
  state: JsonValue;
  questions: Record<string, ChoiceQuestion>;
  /** question id → the file it asks about. */
  ids: Map<string, FileClassification>;
}

/**
 * One Choice per file over the archetype catalog, all asked over one state
 * object so a batch is a single request. Question ids are never shown to the
 * model, so each instruction names its file by state path (`files.f3`).
 */
export function buildJevClassifyRequest(
  files: FileClassification[],
  archetypes: ArchetypeDefinition[],
  projectLanguages: string[],
): JevClassifyRequest {
  const criteria: Record<string, JsonValue> = {};
  for (const a of archetypes) {
    criteria[a.id] = {
      what: a.description,
      examples: a.signals.slice(0, 4).map((sig) => `${sig.kind} matches ${sig.pattern}`),
    };
  }
  criteria[JEV_NONE] = "No archetype in this catalog describes the file's role.";

  const fileState: Record<string, JsonValue> = {};
  const questions: Record<string, ChoiceQuestion> = {};
  const ids = new Map<string, FileClassification>();
  files.forEach((f, i) => {
    const id = `f${i}`;
    ids.set(id, f);
    fileState[id] = {
      path: f.path,
      partialSignals: (f.evidence ?? []).slice(0, 3).map((e) => `${e.archetypeId} (${e.weight})`),
    };
    questions[id] = choice(
      `Which archetype best describes the source file at \`files.${id}\`? Judge by its path, name, and any partial signals; choose ${JEV_NONE} when no archetype fits.`,
      criteria,
    );
  });

  return {
    state: { project: { languages: projectLanguages }, files: fileState },
    questions,
    ids,
  };
}

/**
 * What one file adds to a Jev classification request, in UTF-8 bytes: its
 * state entry and its question, which carries the whole archetype catalog.
 */
export function jevClassifyFileBytes(
  file: FileClassification,
  archetypes: ArchetypeDefinition[],
  projectLanguages: string[],
): number {
  const { state, questions } = buildJevClassifyRequest([file], archetypes, projectLanguages);
  return jsonBytes((state as { files: Record<string, JsonValue> }).files.f0) + jsonBytes(questions.f0);
}

/**
 * Classify a batch by asking Jev. No attempt ladder: the answer is an option
 * id with a probability, so there is no free text to fail to parse. Three
 * outcomes per file: a probability at or above {@link JEV_MIN_PROBABILITY}
 * classifies it; a confident `none` leaves it unclassified; anything else is
 * returned for escalation.
 */
async function classifyBatchWithJev(
  batch: FileClassification[],
  archetypes: ArchetypeDefinition[],
  batchLabel: string,
  tokenUsage: AnalyzeTokenUsage,
  projectLanguages: string[],
): Promise<JevClassifyBatch | null | "auth-error"> {
  // A request refused as too large is asked again as halves; what each slice
  // answers is merged, so the batch reads as one.
  let merged: JevClassifyBatch | null = null;
  try {
    const alone = await askSplittingWhenTooLarge(batch, async (files) => {
      const judged = await askJevForFiles(files, archetypes, projectLanguages, tokenUsage, batchLabel);
      merged ??= { results: [], escalate: [] };
      merged.results.push(...judged.results);
      merged.escalate.push(...judged.escalate);
    });
    if (alone.length > 0) {
      console.warn(`  [classify]${batchLabel} ${alone.length} file(s) too large for one Jev request — leaving them unclassified`);
    }
  } catch (err) {
    if (!(err instanceof ClaudeClientError)) throw err;
    if (err.reason === "auth") {
      console.warn("  [classify] TypeSafe authentication error — check the key (`ndx config credentials.typesafe`, or an exported TYPESAFE_API_KEY)");
      console.warn(`  [classify]   ${err.message.slice(0, 200)}`);
      return "auth-error";
    }
    console.warn(`  [classify]${batchLabel} Jev request failed (${err.reason}) — leaving files unclassified`);
  }
  return merged;
}

/**
 * One Jev request for `files`. Throws what `askJev` throws; a failed request
 * still counts as a call.
 */
async function askJevForFiles(
  files: FileClassification[],
  archetypes: ArchetypeDefinition[],
  projectLanguages: string[],
  tokenUsage: AnalyzeTokenUsage,
  batchLabel: string,
): Promise<JevClassifyBatch> {
  const { state, questions, ids } = buildJevClassifyRequest(files, archetypes, projectLanguages);
  const spinner = startSpinner(`  [classify]${batchLabel} Asking Jev (${files.length} files)...`);

  const bytes = jsonBytes({ state, questions });
  let response;
  try {
    response = await askJev({ state, questions }, { taskClass: "code.classify" });
  } catch (err) {
    logJevRequest("code.classify", bytes, err);
    spinner.stop();
    if (err instanceof ClaudeClientError) accumulateTokenUsage(tokenUsage, undefined);
    throw err;
  }
  logJevRequest("code.classify", bytes);
  spinner.stop();
  accumulateTokenUsage(tokenUsage, response.tokenUsage);
  tokenUsage.model = response.model;

  const validIds = new Set(archetypes.map((a) => a.id));
  const results: FileClassification[] = [];
  const escalate: FileClassification[] = [];
  for (const [id, file] of ids) {
    const answer = response.answers[id];
    if (answer.type !== "choice") continue;
    const p = answer.probabilities[answer.choice] ?? 0;
    if (answer.choice === JEV_NONE) {
      if (p < JEV_CONFIDENT_NONE) escalate.push(file);
      continue;
    }
    if (!validIds.has(answer.choice)) continue;
    if (p < JEV_MIN_PROBABILITY) {
      escalate.push(file);
      continue;
    }
    const confidence = Math.round(p * 100) / 100;
    results.push({
      path: file.path,
      archetype: answer.choice,
      confidence,
      source: "llm" as const,
      evidence: [{
        archetypeId: answer.choice,
        signalKind: "path" as const,
        detail: `Jev ${response.model} chose with probability ${confidence}`,
        weight: confidence,
      }],
    });
  }
  return { results, escalate };
}

/**
 * Build the LLM prompt for file classification.
 */
export function buildLLMClassifyEnvelope(
  files: FileClassification[],
  archetypes: { id: string; name: string; description: string }[],
  includeDescriptions: boolean,
  /** Leading doc comments by path — present only for files escalated from a Jev judgment. */
  headers?: Record<string, string>,
): PromptEnvelope {
  const archetypeLines = archetypes.map((a) =>
    includeDescriptions
      ? `- ${a.id}: ${a.name} — ${a.description}`
      : `- ${a.id}: ${a.name}`,
  ).join("\n");

  const fileLines = files.map((f, i) => {
    const parts = [`${i + 1}. ${f.path}`];
    // Include partial evidence from algorithmic pass if available
    if (f.evidence && f.evidence.length > 0) {
      const hints = f.evidence
        .slice(0, 3)
        .map((e) => `${e.archetypeId}(${e.weight})`)
        .join(", ");
      parts.push(`  [partial signals: ${hints}]`);
    }
    return parts.join("");
  }).join("\n");

  return svPromptEnvelope([
    section(
      "role",
      "Classify these source files. Assign each the best-fit archetype by path and likely purpose. Omit files with no clear fit.",
    ),
    // The catalog is the reason this prompt has a compact mode at all: with
    // descriptions on it dominates the token cost, which is now a number the
    // report states rather than an assumption behind `includeDescriptions`.
    section("catalog", `Archetypes:\n${archetypeLines}`),
    section("input", `Files:\n${fileLines}`),
    section(
      "file-headers",
      headers && Object.keys(headers).length > 0
        ? `File headers (leading doc comments — authoritative about each file's purpose):\n${Object.entries(headers)
            .map(([path, h]) => `  - ${path}:\n${h.split("\n").map((l) => `      ${l}`).join("\n")}`)
            .join("\n")}`
        : "",
    ),
    section(
      "output",
      [
        "Respond with ONLY a JSON array (no markdown, no explanation):",
        '[{"path":"<file path>","archetype":"<archetype id>","reason":"<brief reason>"}]',
      ].join("\n"),
    ),
  ]);
}

/** Assembled form of {@link buildLLMClassifyEnvelope}. */
export function buildLLMClassifyPrompt(
  files: FileClassification[],
  archetypes: { id: string; name: string; description: string }[],
  includeDescriptions: boolean,
  headers?: Record<string, string>,
): string {
  return svPrompt(buildLLMClassifyEnvelope(files, archetypes, includeDescriptions, headers));
}

/**
 * Parse the LLM response as a JSON array of classification results.
 */
function tryParseClassifyResponse(
  response: string,
): Array<{ path: string; archetype: string; reason?: string }> | null {
  // Direct parse
  try {
    const parsed = JSON.parse(response);
    if (Array.isArray(parsed)) return parsed;
  } catch {}

  // Extract from markdown fences
  const fenceMatch = response.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
  if (fenceMatch) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim());
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }

  // Find JSON array in response
  const arrayMatch = response.match(/\[[\s\S]*\]/);
  if (arrayMatch) {
    try {
      const parsed = JSON.parse(arrayMatch[0]);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }

  return null;
}

/**
 * Merge LLM classification results into existing classifications.
 * Replaces null-archetype entries with LLM results and recomputes summary.
 */
export function mergeClassificationResults(
  base: Classifications,
  llmFiles: FileClassification[],
): Classifications {
  if (llmFiles.length === 0) return base;

  const llmMap = new Map(llmFiles.map((f) => [f.path, f]));
  const mergedFiles = base.files.map((f) => llmMap.get(f.path) ?? f);
  const summary = computeSummary(mergedFiles);

  return sortClassifications({
    archetypes: base.archetypes,
    files: mergedFiles,
    summary,
  });
}

/**
 * Build a lookup map from file path to archetype ID.
 * Returns null for unclassified files.
 */
export function buildClassificationMap(
  classifications: Classifications | null | undefined,
): Map<string, string | null> {
  const map = new Map<string, string | null>();
  if (!classifications) return map;
  for (const fc of classifications.files) {
    map.set(fc.path, fc.archetype);
  }
  return map;
}
