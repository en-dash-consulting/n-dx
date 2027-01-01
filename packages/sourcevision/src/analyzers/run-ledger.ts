/**
 * Per-run ledger for `sv analyze`: what each phase cost in wall-clock, and
 * what each LLM task class cost in calls, tokens and time.
 *
 * The manifest already records one aggregate `tokenUsage` bucket per run.
 * That bucket cannot say which model answered — after the 2026-09-21 live
 * runs it reported seven calls to the Claude vendor when three of them went
 * to Jev — and it says nothing about speed. Both numbers are what decides
 * whether a judgment path is worth flipping to by default, so this module
 * records them per task class and per phase, and `analyze` writes the
 * snapshot to `manifest.lastAnalysis` and appends it to
 * `.sourcevision/.cache/analyses.jsonl`.
 *
 * Module-level state, reset by {@link startRunLedger} at the top of each
 * analyze command. It imports nothing from sourcevision's own LLM clients so
 * both of them can record into it without a cycle — only the foundation-tier
 * price table from `@n-dx/llm-client`, which imports nothing from here.
 *
 * @module sourcevision/analyzers/run-ledger
 */

import { addCacheWrite1h, cacheWrite1hShare, priceTokens, resolveModelPricing } from "@n-dx/llm-client";
import type { AnalysisRun, LLMClassUsage, RerunSummary, TokenUsage } from "../schema/index.js";

/** The run history in the analysis cache directory: one snapshot per line. */
export const ANALYSIS_HISTORY_FILE = "analyses.jsonl";

/** One LLM call, as the client that made it saw it. */
export interface LLMCallRecord {
  /** Task class the call site declared; `unclassed` when it declared none. */
  taskClass: string;
  vendor: string;
  model: string;
  tokenUsage?: TokenUsage;
  usageStatus?: "measured" | "unavailable" | "malformed" | "partial";
  durationMs: number;
}

let _startedAt = 0;
let _mode: AnalysisRun["mode"] = "generative";
let _phases: Record<string, number> = {};
let _byTaskClass: Record<string, LLMClassUsage> = {};
let _cacheHits = 0;
let _cacheMisses = 0;
let _partition: AnalysisRun["partition"];
let _rerun: RerunSummary | undefined;
let _listener: (() => void) | null = null;

/**
 * Be told whenever the ledger changes, or stop being told (`null`).
 *
 * One listener: the live progress file (analyze-progress.ts), which
 * republishes the ledger while the run is still going. A listener rather than
 * an import keeps this module free of file I/O and of any import back from
 * the progress writer.
 */
export function setRunLedgerListener(listener: (() => void) | null): void {
  _listener = listener;
}

function changed(): void {
  _listener?.();
}

/** Reset the ledger and start the run clock. */
export function startRunLedger(mode: AnalysisRun["mode"] = "generative"): void {
  _startedAt = Date.now();
  _mode = mode;
  _phases = {};
  _byTaskClass = {};
  _cacheHits = 0;
  _cacheMisses = 0;
  _partition = undefined;
  _rerun = undefined;
  changed();
}

/**
 * Set the enrichment mode once it is known. `fast` and `narrate` are decided
 * by flags at the CLI entry; `cascade` versus `generative` is decided where
 * the judgment route is resolved, so the zone pipeline sets it.
 */
export function setRunMode(mode: AnalysisRun["mode"]): void {
  _mode = mode;
  changed();
}

export function recordPhaseDuration(phase: string, durationMs: number): void {
  _phases[phase] = (_phases[phase] ?? 0) + durationMs;
  changed();
}

export function recordLLMCall(rec: LLMCallRecord): void {
  // One bucket per class and vendor. A class can be served by two vendors in
  // one run — Jev classifies, the text model takes the escalations — and
  // folding them together attributed Jev's tokens to the vendor that
  // happened to answer last. The first vendor keeps the bare class name;
  // another gets `class/vendor`.
  let key = rec.taskClass;
  const existing = _byTaskClass[key];
  if (existing && existing.vendor !== rec.vendor) key = `${rec.taskClass}/${rec.vendor}`;
  const bucket = (_byTaskClass[key] ??= {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    durationMs: 0,
    vendor: rec.vendor,
    model: rec.model,
  });
  bucket.calls++;
  if (!rec.tokenUsage || (rec.usageStatus && rec.usageStatus !== "measured")) {
    bucket.unmeasuredCalls = (bucket.unmeasuredCalls ?? 0) + 1;
  } else {
    bucket.measuredCalls = (bucket.measuredCalls ?? 0) + 1;
  }
  bucket.inputTokens += rec.tokenUsage?.input ?? 0;
  bucket.outputTokens += rec.tokenUsage?.output ?? 0;
  const cacheCreation = rec.tokenUsage?.cacheCreationInput ?? 0;
  const cacheRead = rec.tokenUsage?.cacheReadInput ?? 0;
  if (cacheCreation > 0) bucket.cacheCreationTokens = (bucket.cacheCreationTokens ?? 0) + cacheCreation;
  addCacheWrite1h(bucket, cacheWrite1hShare(cacheCreation, rec.tokenUsage?.cacheCreation1hInput));
  if (cacheRead > 0) bucket.cacheReadTokens = (bucket.cacheReadTokens ?? 0) + cacheRead;
  bucket.durationMs += rec.durationMs;
  // Within a vendor the last model to answer names the bucket (a mid-run
  // model failover is the only way it changes).
  bucket.model = rec.model;
  changed();
}

/** The zone phase's partition review; the last one recorded wins. */
export function recordPartitionReview(partition: NonNullable<AnalysisRun["partition"]>): void {
  _partition = partition;
}

/** What the re-run judgments decided (`analyzers/rerun-judge.ts`); the last one wins. */
export function recordRerun(summary: RerunSummary): void {
  _rerun = summary;
  changed();
}

export function recordJudgmentCache(hits: number, misses: number): void {
  _cacheHits += hits;
  _cacheMisses += misses;
  changed();
}

/** The run so far, as it will be written to the manifest. */
export function snapshotRunLedger(): AnalysisRun {
  const run: AnalysisRun = {
    at: new Date(_startedAt || Date.now()).toISOString(),
    mode: _mode,
    durationMs: _startedAt ? Date.now() - _startedAt : 0,
    phases: { ..._phases },
    llm: { byTaskClass: structuredClone(_byTaskClass) },
  };
  if (_cacheHits + _cacheMisses > 0) {
    run.llm.judgmentCache = { hits: _cacheHits, misses: _cacheMisses };
  }
  if (_partition) run.partition = structuredClone(_partition);
  if (_rerun) run.rerun = structuredClone(_rerun);
  const costUsd = priceRunLedger(run);
  if (costUsd !== undefined) run.llm.costUsd = costUsd;
  return run;
}

/**
 * Total USD cost of a run's LLM calls, priced per task class at the model that
 * answered that class — not at one run-wide model. A cascade run routes cheap
 * judgments to Jev and escalations to the text model, so a single-model price
 * is wrong by whatever the split happens to be that day.
 *
 * Returns `undefined` whenever the total cannot be known, so the manifest
 * carries no field rather than a misleading `0`. Three ways that happens:
 *
 * - **No call was made.** There is nothing to price.
 * - **A model is not in the price table.** `resolveModelPricing` answers with
 *   fallback rates and `known: false` rather than throwing, so pricing off its
 *   `pricing` field alone turns a guess into dollars. Local and unknown models
 *   land here.
 * - **A bucket has unmeasured calls.** Missing or partial accounting makes
 *   the total unknown. Explicitly measured zero remains a known zero;
 *   legacy buckets with zero tokens and no provenance remain unknown.
 *
 * One unknowable bucket makes the *run* total unknowable, so any of them ends
 * the walk. `costUsd` is a single number with no room to say "partly", and a
 * total quietly missing one class reads as measurement just as much as a
 * guessed one does. Absence is the whole signal: `formatCost` renders it as
 * "not recorded", which sends an operator to look where "$0.00" closes the
 * question.
 *
 * Cache tokens are priced at the model's cache rates. The Claude CLI caches its
 * own system prompt on every call, so a CLI-served class carries them even
 * though no sourcevision call site asks for caching.
 */
export function priceRunLedger(run: AnalysisRun): number | undefined {
  const buckets = Object.values(run.llm.byTaskClass);
  if (buckets.length === 0) return undefined;

  let total = 0;
  for (const bucket of buckets) {
    const { pricing, known } = resolveModelPricing(bucket.model);
    if (!known) return undefined;
    const cacheCreationTokens = bucket.cacheCreationTokens ?? bucket.cacheCreationInputTokens ?? 0;
    const cacheReadTokens = bucket.cacheReadTokens ?? bucket.cacheReadInputTokens ?? 0;
    if (bucket.unmeasuredCalls) return undefined;
    if (
      bucket.measuredCalls === undefined && bucket.calls > 0 &&
      bucket.inputTokens + bucket.outputTokens + cacheCreationTokens + cacheReadTokens === 0
    ) {
      return undefined;
    }

    total += priceTokens(
      {
        inputTokens: bucket.inputTokens,
        outputTokens: bucket.outputTokens,
        cacheCreationTokens,
        ...cacheWrite1hShare(cacheCreationTokens, bucket.cacheCreation1hTokens),
        cacheReadTokens,
      },
      pricing,
    ).totalRaw;
  }
  return total;
}

/** One line per task class for the CLI's token report; empty when nothing ran. */
export function formatRunLedger(run: AnalysisRun): string[] {
  const lines: string[] = [];
  const classes = Object.entries(run.llm.byTaskClass).sort(([a], [b]) => a.localeCompare(b));
  for (const [cls, u] of classes) {
    const tokens = u.inputTokens + u.outputTokens;
    const cached = (u.cacheCreationTokens ?? u.cacheCreationInputTokens ?? 0) + (u.cacheReadTokens ?? u.cacheReadInputTokens ?? 0);
    const cachedPart = cached > 0 ? ` + ${cached.toLocaleString()} cached` : "";
    lines.push(
      `  ${cls}: ${u.calls} call${u.calls === 1 ? "" : "s"}, ${tokens.toLocaleString()} tokens${cachedPart}, ` +
        `${(u.durationMs / 1000).toFixed(1)}s (${u.vendor} ${u.model})`,
    );
  }
  if (run.llm.judgmentCache) {
    const { hits, misses } = run.llm.judgmentCache;
    lines.push(`  judgment cache: ${hits} hit${hits === 1 ? "" : "s"}, ${misses} miss${misses === 1 ? "" : "es"}`);
  }
  const rerunLine = formatRerun(run.rerun);
  if (rerunLine) lines.push(rerunLine);
  return lines;
}

/**
 * The one `[rerun]` line: what the re-run judgments decided. Empty when the
 * run made none (a first analysis, or no judgment route), so a reader never
 * sees a row of zeroes that means "never asked".
 */
export function formatRerun(rerun: AnalysisRun["rerun"]): string {
  if (!rerun) return "";
  const uncertainZones = rerun.uncertainZones ?? [];
  const zonePart = `${rerun.zonesJudged} changed zone${rerun.zonesJudged === 1 ? "" : "s"} judged, ` +
    `${rerun.refreshed} re-narrated` +
    (uncertainZones.length > 0 ? `, ${uncertainZones.length} kept unconfirmed (${uncertainZones.join(", ")})` : "");
  const findingPart = `${rerun.findingsJudged} previous finding${rerun.findingsJudged === 1 ? "" : "s"} judged, ` +
    `${rerun.carried} carried (${rerun.uncertain} with lowered confidence), ${rerun.resolved} resolved`;
  return `  [rerun] ${zonePart}; ${findingPart}`;
}
