import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { constants as osConstants } from "node:os";
import { isAbsolute, resolve, join, relative } from "node:path";
import {
  DATA_FILES,
  SUPPLEMENTARY_FILES,
  readManifest,
  writeManifest,
  updateManifestError,
  generateLlmsTxt,
  generateContext,
  emitZoneOutputs,
  assessAllZoneRisks,
  deduplicateFindings,
  enforceSeverityRules,
  toCanonicalJSON,
  toFactFileJSON,
  emptyAnalyzeTokenUsage,
  formatTokenUsage,
  detectSubAnalyses,
  setLLMConfig,
  setProjectDir,
  setStaticOnly,
  getAuthMode,
  getLLMVendor,
} from "../sourcevision-core.js";
import { CLIError } from "../errors.js";
import { cmdInit } from "./init.js";
import { info } from "../output.js";
import { DEFAULT_LLM_VENDOR, loadLLMConfig, resolveLayout, printVendorModelHeader, resolveVendorModel, bold, dim, green, cyan, classifyLLMError, warn, spawnTool, createProgressReporter, setActiveProgressReporter, getActiveProgressReporter, configureJudgmentCache, jevAvailability, setJevObserver, JEV_VENDOR } from "@n-dx/llm-client";
import type { Inventory, RiskAssessmentOptions, RiskJustificationEntry, ZoneType, Zones } from "../sourcevision-core.js";
import {
  runInventoryPhase,
  runImportsPhase,
  runClassificationsPhase,
  runZonesPhase,
  runComponentsPhase,
  runCallGraphPhase,
  packFrameworkFacts,
  suggestPack,
  optionalPacksLine,
  PhasePrerequsiteError,
  PhaseError,
  MAX_ENRICHMENT_PASS,
} from "./analyze-phases.js";
import type { AnalyzeContext } from "./analyze-phases.js";
import { generatePrMarkdownFile } from "./pr-markdown.js";
import { markOutboundThirdParty, outsideStructurePredicate, parseThirdPartyGlobFile } from "../../analyzers/third-party.js";
import { buildProjectProfile, stripProjectProfileForDisk } from "../../analyzers/project-profile.js";
import { computeInfrastructure, toInfrastructureData } from "../../analyzers/infrastructure.js";
import { enrichTerraformInfrastructure } from "../../analyzers/terraform-infrastructure.js";
import { withPackRun } from "../../analyzers/manifest.js";
import { setJevRequestByteCeiling } from "../../analyzers/jev-split.js";
import { terraformConfig } from "@n-dx/lang-kit";
import { loadInventoryConfig } from "../../language/detect.js";
import { buildSdlcProfile, stripSdlcProfileForDisk } from "../../analyzers/sdlc-profile.js";
import { computeReadinessScore } from "../../analyzers/readiness-score.js";
import { detectOutbound } from "../../analyzers/outbound-detection.js";
import { withPackOutbound } from "../../analyzers/pack-framework-facts.js";
import { packConfigData, writeConfigData } from "../../analyzers/pack-config-facts.js";
import { packLegacyData, writeLegacyData } from "../../analyzers/pack-legacy-files.js";
import { packSitesData, writeSitesData } from "../../analyzers/pack-sites-files.js";
import { packDeclarationsData, writeDeclarationsData } from "../../analyzers/pack-declarations-files.js";
import { packEcosystem, withEcosystem } from "../../analyzers/pack-ecosystem.js";
import { computeAnalysisFingerprint, generatePrimer, PRIMER_FILE } from "../../analyzers/primer.js";
import { callClaude } from "../../analyzers/claude-client.js";
import { ANALYSIS_HISTORY_FILE, startRunLedger, recordPhaseDuration, snapshotRunLedger, formatRunLedger, recordLLMCall, recordJudgmentCache } from "../../analyzers/run-ledger.js";
import { readAnalysisOutcome } from "../../analyzers/analysis-outcome.js";
import { configureRerunLog } from "../../analyzers/rerun-judge.js";
import { configureRuleCache } from "../../analyzers/declared-rules.js";
import {
  isAnalyzeProgressActive,
  startAnalyzeProgress,
  finishAnalyzeProgress,
  markPhaseStarted,
  markPhaseEnded,
  markScope,
  noteAnalyzeError,
  openRootPhase,
} from "../../analyzers/analyze-progress.js";
import { carryNarration, cmdNarrate, narrationLogPath, takeOverNarration } from "./narrate.js";
import type { NarrateDeps } from "./narrate.js";
import type { Manifest } from "../sourcevision-core.js";
import { resolveSourcevisionPaths, SV_CACHE_DIRNAME } from "../../paths.js";
import { setExcludedDirs } from "../../util/project-walk.js";

type PhaseFilter =
  | { type: "all" }
  | { type: "phase"; phase: number }
  | { type: "only"; module: string };

/**
 * Parse `--target-pass=<N>` from CLI args. Returns undefined when absent.
 * A plain analyze run already reaches pass 1 and `--full` runs to pass
 * MAX_ENRICHMENT_PASS, so only 2–MAX_ENRICHMENT_PASS are meaningful targets.
 */
export function parseTargetPass(extraArgs: string[]): number | undefined {
  const arg = extraArgs.find((a) => a.startsWith("--target-pass="));
  if (!arg) return undefined;
  const raw = arg.slice("--target-pass=".length);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 2 || value > MAX_ENRICHMENT_PASS) {
    throw new CLIError(
      `Invalid --target-pass value: ${raw}`,
      `Use an integer between 2 and ${MAX_ENRICHMENT_PASS} (a plain analyze run reaches pass 1; --full runs to pass ${MAX_ENRICHMENT_PASS}).`,
    );
  }
  return value;
}

const UNKNOWN_PROVIDER_METADATA = "unknown";

function normalizeProviderMetadata(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function resolveAnalyzeTokenEventMetadata(
  llmConfig: Awaited<ReturnType<typeof loadLLMConfig>>,
): { vendor: string; model: string } {
  const rawVendor = getLLMVendor();
  const vendor = normalizeProviderMetadata(rawVendor) ?? UNKNOWN_PROVIDER_METADATA;

  if (rawVendor) {
    return {
      vendor,
      model: resolveVendorModel(rawVendor, llmConfig),
    };
  }

  return {
    vendor,
    model: UNKNOWN_PROVIDER_METADATA,
  };
}

/**
 * Third-party globs from the command line, in order: each `--third-party=<glob>`
 * as written, and the globs in each `--third-party-file=<path>` (one per line,
 * or a JSON array; relative to the project). A file that cannot be read is an
 * error: a catalogue that silently did not apply would put the libraries back
 * into the map.
 */
export function parseThirdPartyGlobs(extraArgs: string[], absDir: string): string[] {
  const globs: string[] = [];
  for (const a of extraArgs) {
    if (a.startsWith("--third-party=")) {
      const glob = a.slice("--third-party=".length).trim();
      if (glob !== "") globs.push(glob);
    } else if (a.startsWith("--third-party-file=")) {
      const path = resolve(absDir, a.slice("--third-party-file=".length));
      let text: string;
      try {
        text = readFileSync(path, "utf-8");
      } catch (err) {
        throw new Error(`--third-party-file: cannot read ${path} (${err instanceof Error ? err.message : String(err)})`);
      }
      globs.push(...parseThirdPartyGlobFile(text));
    }
  }
  return globs;
}

const EXCLUDE_DIR_FLAG = "--exclude-dir=";

/**
 * The directories each `--exclude-dir=<dir>` names, as absolute paths under
 * `absDir`. A value must be a directory inside the project, relative to its
 * root: an absolute path, a drive letter, a `..` segment, or the root itself
 * is rejected, never resolved somewhere else.
 */
export function parseExcludeDirs(extraArgs: string[], absDir: string): string[] {
  const dirs: string[] = [];
  for (const a of extraArgs) {
    if (!a.startsWith(EXCLUDE_DIR_FLAG)) continue;
    const raw = a.slice(EXCLUDE_DIR_FLAG.length).trim();
    let rel = raw.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
    while (rel.endsWith("/")) rel = rel.slice(0, -1);
    if (rel === "" || rel === "." || isAbsolute(raw) || rel.startsWith("/") || /^[A-Za-z]:/.test(rel) || rel.split("/").includes("..")) {
      throw new CLIError(
        `Invalid --exclude-dir value: ${raw === "" ? "(empty)" : raw}`,
        "Name a directory inside the project, relative to its root, with no '..' (e.g. --exclude-dir=scripts).",
      );
    }
    dirs.push(resolve(absDir, rel));
  }
  return dirs;
}

/** `--exclude-dir` flags for a sub-analysis rooted at `subDir`: the excluded directories under it, relative to it. */
export function excludeDirArgsFor(subDir: string, excluded: readonly string[]): string[] {
  return excluded.flatMap((abs) => {
    const rel = relative(subDir, abs).replace(/\\/g, "/");
    return rel === "" || rel === ".." || rel.startsWith("../") || isAbsolute(rel) ? [] : [`${EXCLUDE_DIR_FLAG}${rel}`];
  });
}

/** outbound.json's dependencies with third-party calls marked and mirror-copy calls dropped (third-party.ts). */
function applicationOutbound<D extends { dependencies: { file: string; thirdParty?: string }[] }>(data: D, inventory: Inventory): D {
  const dependencies = markOutboundThirdParty(data.dependencies, inventory.files);
  return dependencies === data.dependencies ? data : { ...data, dependencies };
}

/**
 * One line counting outbound targets by how they were found: resolved
 * (`literal`), named (`env`, `config`, or `unknown` with the expression as
 * written) and blank, e.g. `  outbound targets: 13 literal, 6 env, 2 config,
 * 58 unknown (4 blank)`; undefined with no dependency.
 */
export function describeOutboundTargets(deps: readonly { target: string; targetSource: string }[]): string | undefined {
  if (deps.length === 0) return undefined;
  const counts: Record<string, number> = { literal: 0, env: 0, config: 0, unknown: 0 };
  let blank = 0;
  for (const d of deps) {
    counts[d.targetSource] = (counts[d.targetSource] ?? 0) + 1;
    if (d.target === "") blank++;
  }
  const parts = Object.entries(counts).filter(([, n]) => n > 0).map(([source, n]) => `${n} ${source}`);
  return `  outbound targets: ${parts.join(", ")}${blank > 0 ? ` (${blank} blank)` : ""}`;
}

function parsePhaseFilter(extraArgs: string[]): PhaseFilter {
  for (const a of extraArgs) {
    if (a.startsWith("--phase=")) {
      return { type: "phase", phase: parseInt(a.split("=")[1], 10) };
    }
    if (a.startsWith("--only=")) {
      return { type: "only", module: a.split("=")[1] };
    }
  }
  return { type: "all" };
}

function shouldRunPhase(filter: PhaseFilter, phase: number, moduleName: string): boolean {
  if (filter.type === "all") return true;
  if (filter.type === "phase") return filter.phase === phase;
  if (filter.type === "only") return filter.module === moduleName;
  return false;
}

/**
 * Exit after a phase failed, when the failure decides the run: a critical
 * phase stops a full run, and a non-critical one fails a run that asked for
 * it alone. Otherwise the run continues.
 */
function exitIfPhaseFailureIsFatal(filter: PhaseFilter, critical: boolean): void {
  if (critical && filter.type === "all") process.exit(1);
  if (!critical && filter.type !== "all") process.exit(1);
}

/**
 * Point the process-wide analysis settings at `absDir`: LLM config, project
 * dir, the judgment, rerun and rule caches, and the Jev request byte ceiling.
 * A `--deep` sub-analysis re-points them, so the root calls this again after.
 */
function applyProjectSettings(absDir: string, llmConfig: Awaited<ReturnType<typeof loadLLMConfig>>): void {
  setLLMConfig(llmConfig);
  setProjectDir(absDir);
  const cacheOwner = { svDir: resolveSourcevisionPaths(absDir).svDir };
  configureJudgmentCache(cacheOwner);
  configureRerunLog(cacheOwner);
  configureRuleCache(cacheOwner);
  setJevRequestByteCeiling(loadJevRequestByteCeiling(resolveLayout(absDir).configFile));
}

/**
 * Ensure the .sourcevision directory exists and load LLM configuration.
 *
 * Returns the loaded LLM config and the resolved svDir path.
 */
export async function initAndLoadLLMConfig(absDir: string): Promise<{
  svDir: string;
  llmConfig: Awaited<ReturnType<typeof loadLLMConfig>>;
}> {
  const svDir = resolveSourcevisionPaths(absDir).svDir;
  if (!existsSync(join(svDir, DATA_FILES.manifest))) {
    info("No .sourcevision/ found — initializing...");
    cmdInit(absDir);
    info("");
  }

  const llmConfig = await loadLLMConfig(absDir);
  applyProjectSettings(absDir, llmConfig);
  // The Jev client is foundation-tier and cannot import the run ledger, so the
  // accounting is handed to it here — once, beside the cache it also owns.
  setJevObserver({ onCall: recordLLMCall, onCacheStats: recordJudgmentCache });
  const vendor = getLLMVendor();
  if (vendor) {
    printVendorModelHeader(vendor, llmConfig);
  }
  if (getAuthMode() === "api") info("Using direct API authentication.");

  return { svDir, llmConfig };
}

/**
 * Run deep-mode sub-package analyses before the root analysis.
 */
async function runDeepSubAnalyses(absDir: string, extraArgs: string[], excludedDirs: readonly string[]): Promise<void> {
  if (!extraArgs.includes("--deep")) return;

  const subAnalyses = detectSubAnalyses(absDir);
  if (subAnalyses.length === 0) return;

  info(`${dim("[deep]")} Found ${subAnalyses.length} sub-package${subAnalyses.length > 1 ? "s" : ""}: ${subAnalyses.map((s) => s.prefix).join(", ")}`);
  // --exclude-dir is relative to the root it was given for, so each
  // sub-analysis gets the excluded directories under it, relative to it.
  const childArgs = extraArgs.filter((a) => a !== "--deep" && !a.startsWith(EXCLUDE_DIR_FLAG));
  for (const sub of subAnalyses) {
    const subDir = join(absDir, sub.prefix);
    info(`\n${dim("[deep]")} Analyzing ${sub.prefix}...`);
    markScope(sub.prefix);
    await cmdAnalyze(subDir, [...childArgs, ...excludeDirArgsFor(subDir, excludedDirs)]);
    info("");
  }
  markScope(null);
  info(`${dim("[deep]")} Sub-package analysis complete, proceeding with root.\n`);
}

/**
 * Execute filtered analysis phases, handling phase-specific errors.
 */
async function executePhases(ctx: AnalyzeContext, filter: PhaseFilter, extraArgs: string[]): Promise<void> {
  const phases: Array<{ phase: number; module: string; run: () => Promise<void>; critical: boolean }> = [
    { phase: 1, module: "inventory",       run: () => runInventoryPhase(ctx),               critical: true },
    { phase: 2, module: "imports",         run: () => runImportsPhase(ctx),                 critical: true },
    { phase: 3, module: "classifications", run: () => runClassificationsPhase(ctx),         critical: true },
    { phase: 4, module: "zones",           run: () => runZonesPhase(ctx, extraArgs),        critical: true },
    { phase: 5, module: "components",      run: () => runComponentsPhase(ctx),              critical: true },
    { phase: 6, module: "callgraph",       run: () => runCallGraphPhase(ctx),               critical: false },
  ];

  for (const { phase, module, run, critical } of phases) {
    if (!shouldRunPhase(filter, phase, module)) continue;

    const phaseStartedAt = Date.now();
    let succeeded = false;
    markPhaseStarted(phase, module);
    try {
      await run();
      succeeded = true;
    } catch (err) {
      if (err instanceof PhasePrerequsiteError) {
        noteAnalyzeError(`Phase ${err.phase} requires ${err.requirement}.`);
        console.error(`  Phase ${err.phase} requires ${err.requirement}.`);
        if (filter.type === "all") process.exit(1);
      } else if (err instanceof PhaseError) {
        // Classify the underlying error for LLM-specific guidance
        const vendor = getLLMVendor() ?? DEFAULT_LLM_VENDOR;
        const classified = classifyLLMError(
          new Error(err.reason),
          vendor,
          `run phase ${err.phase} (${err.module})`,
        );
        const reason = classified.category !== "unknown" ? classified.message : err.reason;
        noteAnalyzeError(`Phase ${err.phase} failed: ${reason}`);
        if (classified.category !== "unknown") {
          console.error(`  Phase ${err.phase} failed: ${classified.message}`);
          warn(`  Hint: ${classified.suggestion}`);
        } else {
          console.error(`  Phase ${err.phase} failed: ${err.reason}`);
        }
        exitIfPhaseFailureIsFatal(filter, critical);
      } else {
        // Unrecognized error — try LLM classification before rethrowing
        const errObj = err instanceof Error ? err : new Error(String(err));
        const vendor = getLLMVendor() ?? DEFAULT_LLM_VENDOR;
        const classified = classifyLLMError(errObj, vendor);
        noteAnalyzeError(`Phase ${phase} failed: ${classified.category !== "unknown" ? classified.message : errObj.message}`);
        if (classified.category !== "unknown") {
          console.error(`  Phase ${phase} failed: ${classified.message}`);
          warn(`  Hint: ${classified.suggestion}`);
          exitIfPhaseFailureIsFatal(filter, critical);
        } else {
          throw err;
        }
      }
    } finally {
      recordPhaseDuration(module, Date.now() - phaseStartedAt);
      markPhaseEnded(module, succeeded ? "ok" : "failed");
    }
  }
}

/** The analyze helpers `sv narrate` reuses (see NarrateDeps for why they are injected). */
export function narrateDeps(): NarrateDeps {
  return {
    bootstrap: initAndLoadLLMConfig,
    generateOutputs: generateOutputFiles,
    appendHistory: appendAnalysisHistory,
  };
}

/**
 * Spawn `sv narrate <dir>` detached, log to `.sourcevision/.cache/narration.log`,
 * and record the pending state on the manifest so the dashboard and the
 * next `analyze` can see it. The child regenerates the outputs when done.
 */
async function scheduleDetachedNarration(absDir: string, svDir: string, zoneIds: string[], nameZoneIds: string[]): Promise<void> {
  const narrationLog = narrationLogPath(absDir);
  const logPath = join(absDir, narrationLog);
  const startedAt = new Date().toISOString();
  try {
    mkdirSync(join(svDir, SV_CACHE_DIRNAME), { recursive: true });
    const cli = fileURLToPath(new URL("../index.js", import.meta.url));
    const child = await spawnTool(process.execPath, [cli, "narrate", absDir], {
      detached: true,
      detachedLogFile: logPath,
      env: process.env,
    });
    const manifest = readManifest(absDir);
    manifest.narration = { status: "pending", zones: zoneIds, ...(nameZoneIds.length > 0 ? { names: nameZoneIds } : {}), startedAt, pid: child.pid, log: narrationLog };
    writeManifest(absDir, manifest);
    info("");
    const parts = [
      ...(zoneIds.length > 0 ? [`narrating ${bold(String(zoneIds.length))} zone${zoneIds.length === 1 ? "" : "s"}`] : []),
      ...(nameZoneIds.length > 0 ? [`naming ${bold(String(nameZoneIds.length))} zone${nameZoneIds.length === 1 ? "" : "s"}`] : []),
    ];
    info(`${cyan("Background:")} ${parts.join(", ")} — results above are complete; names and insights land in zones.json when it finishes.`);
    // A batch script (no TTY, often --quiet) must still learn that model work outlives the command, so this one line ignores --quiet.
    if (process.stdout.isTTY) info(`  ${dim(`log: ${narrationLog} · pass --wait to block instead`)}`);
    else process.stderr.write(`  background zone narration continues after analyze exits; log: ${narrationLog}. Pass --wait to keep it in the run.\n`);
  } catch (err) {
    const manifest = readManifest(absDir);
    manifest.narration = { status: "failed", zones: zoneIds, ...(nameZoneIds.length > 0 ? { names: nameZoneIds } : {}), startedAt, reason: `could not spawn narrator: ${err instanceof Error ? err.message : String(err)}` };
    writeManifest(absDir, manifest);
    warn(`  could not start background narration (${err instanceof Error ? err.message : String(err)}); run 'sv narrate .' or 'sv analyze --wait .'`);
  }
}

/** Whether any zone still waits to be narrated or named. */
function hasPendingNarration(ctx: AnalyzeContext): boolean {
  return (ctx.pendingNarration?.length ?? 0) + (ctx.pendingNames?.length ?? 0) > 0;
}

function currentZoneIds(svDir: string): Set<string> {
  try {
    type Z = { id: string; subZones?: Z[] };
    const zones = JSON.parse(readFileSync(join(svDir, DATA_FILES.zones), "utf-8")) as { zones?: Z[]; areas?: { id: string }[] };
    const ids: string[] = [];
    const walk = (z: Z) => { ids.push(z.id); (z.subZones ?? []).forEach(walk); };
    (zones.zones ?? []).forEach(walk);
    // Sub-zone ids and `area:<id>` names are queued alongside zone ids.
    return new Set([...ids, ...(zones.areas ?? []).map((a) => `area:${a.id}`)]);
  } catch {
    return new Set();
  }
}

/** Runs kept in `.sourcevision/.cache/analyses.jsonl`; older lines are dropped. */
const ANALYSIS_HISTORY_MAX = 200;

/**
 * Report and persist token usage to manifest for cross-package aggregation,
 * and record the run — per phase and per task class — on the manifest and
 * in the machine-local history.
 */
export function finalizeTokenUsage(
  ctx: AnalyzeContext,
  llmConfig: Awaited<ReturnType<typeof loadLLMConfig>>,
): void {
  const run = snapshotRunLedger();
  const buckets = Object.values(run.llm.byTaskClass);
  if (buckets.length) {
    ctx.tokenUsage = buckets.reduce((sum, bucket) => ({
      calls: sum.calls + bucket.calls,
      inputTokens: sum.inputTokens + bucket.inputTokens,
      outputTokens: sum.outputTokens + bucket.outputTokens,
      cacheCreationInputTokens: (sum.cacheCreationInputTokens ?? 0) + (bucket.cacheCreationTokens ?? bucket.cacheCreationInputTokens ?? 0),
      cacheReadInputTokens: (sum.cacheReadInputTokens ?? 0) + (bucket.cacheReadTokens ?? bucket.cacheReadInputTokens ?? 0),
    }), emptyAnalyzeTokenUsage());
    const cacheWrites1h = buckets.reduce((sum, bucket) => sum + (bucket.cacheCreation1hTokens ?? 0), 0);
    if (cacheWrites1h > 0) ctx.tokenUsage.cacheCreation1hInputTokens = cacheWrites1h;
    const unmeasured = buckets.some(bucket => (bucket.unmeasuredCalls ?? 0) > 0);
    const hasMeasurement = buckets.some(bucket => (bucket.measuredCalls ?? 0) > 0)
      || ctx.tokenUsage.inputTokens + ctx.tokenUsage.outputTokens
        + (ctx.tokenUsage.cacheCreationInputTokens ?? 0) + (ctx.tokenUsage.cacheReadInputTokens ?? 0) > 0;
    ctx.tokenUsage.diagnosticStatus = unmeasured
      ? (hasMeasurement ? "partial" : "unavailable") : "complete";
  }
  const usageLine = formatTokenUsage(ctx.tokenUsage);
  if (usageLine) {
    info(`${dim("Token usage:")} ${usageLine}`);
  }
  for (const line of formatRunLedger(run)) info(dim(line));

  // Read after the phases have written: this is the state the next run will be
  // compared against, and the only moment it is both complete and still known.
  const outcome = readAnalysisOutcome(ctx.svDir);
  if (outcome) run.outcome = outcome;
  // What this run's own helper call gave, if it made one. A helper is never
  // run here, so a run that did not ask Jev records it unknown.
  run.jev = jevAvailability({ check: "cached" });

  const manifest = readManifest(ctx.absDir);
  if (ctx.tokenUsage.calls > 0) {
    const metadata = resolveAnalyzeTokenEventMetadata(llmConfig);
    manifest.tokenUsage = {
      ...ctx.tokenUsage,
      vendor: metadata.vendor,
      model: metadata.model,
    };
  }
  manifest.lastAnalysis = run;
  writeManifest(ctx.absDir, manifest);
  appendAnalysisHistory(ctx.svDir, JSON.stringify(run));
}

/** Append one run to the history file, trimming it to {@link ANALYSIS_HISTORY_MAX} lines. */
export function appendAnalysisHistory(svDir: string, line: string): void {
  try {
    const dir = join(svDir, SV_CACHE_DIRNAME);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, ANALYSIS_HISTORY_FILE);
    appendFileSync(path, line + "\n");
    const lines = readFileSync(path, "utf-8").split("\n").filter(Boolean);
    if (lines.length > ANALYSIS_HISTORY_MAX) {
      writeFileSync(path, lines.slice(-ANALYSIS_HISTORY_MAX).join("\n") + "\n");
    }
  } catch {
    // History is a convenience; never fail an analysis for it.
  }
}

const STOP_SIGNALS = ["SIGTERM", "SIGINT"] as const;

/**
 * Turn a stop signal into an orderly failure. Without this the process dies
 * with the manifest's open phase still `running` and the progress file still
 * `running`; with it, the phase is recorded as an error the next analyze
 * overwrites, the progress file says `failed` (its exit listener) and names
 * the signal, and the exit code is the conventional 128 + signal. Installed
 * before the progress file exists, so a signal landing first still exits with
 * 128 + signal (noteAnalyzeError and openRootPhase are no-ops then). Returns
 * the function that removes the handlers.
 */
function installStopHandlers(absDir: string): () => void {
  const installed = STOP_SIGNALS.map((signal) => {
    const handler = (): void => {
      const message = `Stopped (${signal})`;
      noteAnalyzeError(message);
      const open = openRootPhase();
      if (open) updateManifestError(absDir, open, message);
      process.exit(128 + osConstants.signals[signal]);
    };
    process.once(signal, handler);
    return { signal, handler };
  });
  return () => {
    for (const { signal, handler } of installed) process.off(signal, handler);
  };
}

export async function cmdAnalyze(targetDir: string, extraArgs: string[]): Promise<void> {
  const absDir = resolve(targetDir);
  if (!existsSync(absDir)) {
    throw new CLIError(
      `Directory not found: ${absDir}`,
      "Check the path and try again.",
    );
  }

  // Validated before anything is written: a bad value fails the run up front.
  const excludedDirs = parseExcludeDirs(extraArgs, absDir);

  const fastMode = extraArgs.includes("--fast");
  // --fast is static-only: no judgment route and no model call in any phase,
  // whatever keys or config exist. One switch in the LLM bridge, not a check
  // at each call site, so a phase added later cannot forget it.
  setStaticOnly(fastMode);
  const { svDir, llmConfig } = await initAndLoadLLMConfig(absDir);
  const filter = parsePhaseFilter(extraArgs);

  const ledgerMode = fastMode ? "fast" : extraArgs.includes("--narrate") ? "narrate" : "generative";
  startRunLedger(ledgerMode);
  const ctx: AnalyzeContext = {
    absDir,
    svDir,
    fullMode: extraArgs.includes("--full"),
    fastMode,
    narrate: extraArgs.includes("--narrate"),
    wait: extraArgs.includes("--wait"),
    includeMinified: extraArgs.includes("--include-minified"),
    includeThirdParty: extraArgs.includes("--include-third-party"),
    thirdPartyGlobs: parseThirdPartyGlobs(extraArgs, absDir),
    targetPass: parseTargetPass(extraArgs),
    tokenUsage: emptyAnalyzeTokenUsage(),
    inventoryResult: null,
  };

  // Register a monotonic progress reporter for the life of this command.
  // Spinners started under it delegate `advance()` here, so a progress tick
  // routed through the reporter keeps one running maximum across spinners
  // and across the recursive `--deep` sub-analysis calls below. Identifiers
  // such as the zone enrichment pass number are not progress ticks and are
  // never routed through it (see runZonesPhase). Guarded so a nested
  // `cmdAnalyze` call (sub-analysis) reuses the outermost call's reporter
  // instead of replacing it.
  const ownsProgressReporter = getActiveProgressReporter() === null;
  if (ownsProgressReporter) setActiveProgressReporter(createProgressReporter());

  // Publish live progress to .sourcevision/.cache/analyze-progress.json for
  // the dashboard. Same ownership rule as the reporter above: a --deep
  // sub-analysis reports into the outermost run's file (under markScope) and
  // leaves finishing it to that run. The stop handlers go in before the file
  // first says `running` and come out after it stops saying it: a signal sent
  // on seeing `running` must reach them at either end of the run, not the
  // default disposition (#562, and its end-of-run mirror in the finally below).
  const ownsProgressFile = !isAnalyzeProgressActive();
  const removeStopHandlers = ownsProgressFile ? installStopHandlers(absDir) : null;
  if (ownsProgressFile) startAnalyzeProgress(svDir, ["sv analyze", ...extraArgs].join(" "));
  let completed = false;
  let phasesDone = false;
  let usageFinalized = false;
  // Every walk in this run skips them; a --deep sub-analysis sets its own
  // share and restores this set when it returns.
  const outerExcludedDirs = setExcludedDirs(excludedDirs);

  try {
    // Stop a narrator still working on the previous analysis before this one
    // rewrites zones.json; whatever it had not finished is queued again below.
    const takenOver = takeOverNarration(absDir);
    if (takenOver.stopped !== undefined) {
      info(dim(`  [narrate] stopped the previous background narrator (pid ${takenOver.stopped}); its unfinished work is carried into this run`));
    }

    await runDeepSubAnalyses(absDir, extraArgs, excludedDirs);
    // Each nested cmdAnalyze re-pointed the process-wide settings at its sub-package.
    applyProjectSettings(absDir, llmConfig);
    // ...and reset the run ledger for its own run, so it now holds the last
    // sub-package's start time, phases and tokens. The root records its own
    // run only: each sub-package's manifest already carries its share, and
    // `tokenUsage` is summed across packages.
    startRunLedger(ledgerMode);

    info(`${bold("Analyzing:")} ${dim(absDir)}`);
    info("");

    await executePhases(ctx, filter, extraArgs);
    phasesDone = true;

    // A --fast run makes no LLM calls, so it leaves the carried work recorded
    // (as a retryable failure) for the next full run instead of spawning for it.
    if (!ctx.fastMode && takenOver.zones.length + takenOver.names.length > 0) {
      const merged = carryNarration(
        takenOver,
        { zones: ctx.pendingNarration, names: ctx.pendingNames },
        currentZoneIds(svDir),
      );
      ctx.pendingNarration = merged.zones;
      ctx.pendingNames = merged.names;
      if (merged.carried + merged.dropped > 0) {
        info(dim(`  [narrate] ${merged.carried} unfinished item(s) from the previous narration carried forward${merged.dropped > 0 ? `, ${merged.dropped} dropped (zone no longer exists)` : ""}`));
      }
    }

    // --wait: narrate the escalated zones (and generate pending names) now,
    // before the outputs are written.
    if (hasPendingNarration(ctx) && ctx.wait) {
      await cmdNarrate(absDir, { inline: true, zoneIds: ctx.pendingNarration ?? [], nameZoneIds: ctx.pendingNames ?? [], deps: narrateDeps() });
      ctx.pendingNarration = undefined;
      ctx.pendingNames = undefined;
    }

    if (filter.type === "all") {
      await generateOutputFiles(ctx);
      await generatePrMarkdownStep(ctx);
    }

    finalizeTokenUsage(ctx, llmConfig);
    usageFinalized = true;

    // Otherwise the results are on disk already; narration continues in a
    // detached child so this command can return.
    if (hasPendingNarration(ctx)) {
      await scheduleDetachedNarration(ctx.absDir, ctx.svDir, ctx.pendingNarration ?? [], ctx.pendingNames ?? []);
    }

    // Hint about zone pins when move-file or structural findings exist
    try {
      const zonesPath = join(ctx.svDir, DATA_FILES.zones);
      const zonesRaw = readFileSync(zonesPath, "utf-8");
      const zonesData = JSON.parse(zonesRaw);
      const findings = zonesData.findings ?? [];
      const moveCount = findings.filter((f: { type: string }) => f.type === "move-file").length;
      const structuralCount = findings.filter((f: { category?: string }) => f.category === "structural").length;
      if (moveCount > 0 || structuralCount > 0) {
        info("");
        info(`${cyan("Tip:")} ${moveCount > 0 ? `${bold(String(moveCount))} file-move suggestion${moveCount === 1 ? "" : "s"} detected. ` : ""}If zone assignments look wrong, you can override them with zone pins:`);
        info(`  ${dim("ndx config sourcevision.zones.pins '{\"path/to/file.ts\": \"target-zone-id\"}'")}`);
      }
    } catch {
      // Non-critical — don't fail the analysis
    }

    const optionalPacks = optionalPacksLine(ctx);
    if (optionalPacks !== undefined) {
      info("");
      info(optionalPacks);
    }

    info("");
    info(green("Done."));
    completed = true;
  } catch (err) {
    if (!usageFinalized && Object.keys(snapshotRunLedger().llm.byTaskClass).length > 0) {
      finalizeTokenUsage(ctx, llmConfig);
    }
    // Phase failures were noted where they happened; this covers everything
    // after the last phase (outputs, PR markdown, narration scheduling), which
    // would otherwise leave the progress file failed with no reason.
    if (phasesDone) {
      noteAnalyzeError(`Analysis failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    throw err;
  } finally {
    setExcludedDirs(outerExcludedDirs);
    if (ownsProgressReporter) setActiveProgressReporter(null);
    // Finish the progress file before dropping the handlers, the mirror of the
    // ordering at the start of the run. Reversed, a stop arriving as the run
    // ends finds the file still `running` and no handler: the process dies with
    // the default disposition and the file is left `running` with a dead pid,
    // so readAnalyzeProgress calls a finished run `interrupted`. This way the
    // same stop reaches a handler that finds no active run — noteAnalyzeError
    // and openRootPhase are no-ops then — and exits 128 + signal.
    if (ownsProgressFile) finishAnalyzeProgress(completed ? "complete" : "failed");
    removeStopHandlers?.();
  }
}

// ── PR markdown generation ───────────────────────────────────────────

/**
 * Classify a PR markdown generation error into an actionable guidance message.
 *
 * Inspects the error message for common filesystem and configuration patterns
 * and returns a human-readable suggestion for resolution.
 */
export function classifyPrMarkdownError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);

  if (/EACCES|EPERM/i.test(message)) {
    return "Permission denied writing to .sourcevision/. Check directory permissions and try again.";
  }
  if (/ENOSPC/i.test(message)) {
    return "Disk full. Free up space and re-run the analysis.";
  }
  if (/ENOENT/i.test(message) && /\.sourcevision/i.test(message)) {
    return "The .sourcevision/ directory is missing. Run 'sourcevision init' first.";
  }
  if (/ENOENT/i.test(message)) {
    return "A required file or directory was not found. Run 'sourcevision init' to ensure the project is set up.";
  }

  return `${message}. Re-run 'sourcevision analyze' or check .rex/prd.json integrity.`;
}

async function generatePrMarkdownStep(ctx: AnalyzeContext): Promise<void> {
  try {
    const { outputPath, itemCount, warnings } = await generatePrMarkdownFile(
      ctx.absDir,
      ctx.svDir,
    );

    for (const warning of warnings) {
      info(`  Warning: ${warning}`);
    }

    info(`${dim("[output]")} pr-markdown.md (${bold(String(itemCount))} item${itemCount !== 1 ? "s" : ""}) → ${dim(outputPath)}`);
  } catch (err) {
    const guidance = classifyPrMarkdownError(err);
    info(`${dim("[output]")} pr-markdown.md — generation failed`);
    info(`  ${guidance}`);
  }
}

// ── Output generation ────────────────────────────────────────────────

/** Successful calls this run made to a text model (any vendor but TypeSafe's judgment service). */
export function textModelCalls(run: { llm: { byTaskClass: Record<string, { calls: number; vendor?: string }> } }): number {
  return Object.values(run.llm.byTaskClass).reduce((n, b) => n + (b.vendor !== undefined && b.vendor !== JEV_VENDOR ? b.calls : 0), 0);
}

/**
 * Distil and persist the startup primer, best-effort.
 *
 * Consumers (the `ndx work` context pipe) fall back to CONTEXT.md when no
 * primer exists, so every failure path here is a silent skip: no LLM
 * configured, a refusal, or output that breaks the primer contract. The only
 * visible outcome is a one-line note when a primer is written or reused.
 */
async function writePrimerIfPossible(
  ctx: AnalyzeContext,
  manifest: Manifest,
  contextMd: string,
): Promise<void> {
  try {
    const primerPath = join(ctx.svDir, PRIMER_FILE);
    const cachedPrimer = existsSync(primerPath) ? readFileSync(primerPath, "utf-8") : null;

    // Only distil when this analysis already made successful LLM calls.
    //
    // That is the one reliable signal that a working, authenticated model is
    // reachable: the vendor and auth-mode getters both fall back to defaults
    // when nothing is configured, so consulting them would have this attempt
    // a spawn in every environment without one — including `ndx ci` and the
    // test suite, where it costs a timeout rather than a primer.
    //
    // Only generation is gated. A cached primer keeps whatever stamp it was
    // written with, and that stamp still matches when this analysis produced
    // the same CONTEXT.md — which is why the stamp is a content fingerprint
    // and not a timestamp. Returning here therefore leaves a still-valid
    // primer valid, rather than orphaning it until the next LLM-enabled run.
    if (ctx.tokenUsage.calls === 0) {
      if (!cachedPrimer) {
        info(`${dim("[primer]")} skipped — no LLM calls in this analysis`);
      }
      return;
    }
    // The cascade's own calls are judgments, not generation: they prove a
    // Jev key works, not that a text model is reachable. The primer is prose,
    // so a cascade run generates it only when the run also reached a text
    // model (its escalations and enrichment scans are recorded on the ledger
    // under a vendor other than TypeSafe); a cached primer is still served.
    const ledger = snapshotRunLedger();
    if (ledger.mode === "cascade" && textModelCalls(ledger) === 0) {
      if (!cachedPrimer) {
        info(`${dim("[primer]")} skipped — cascade mode made no text-model calls; run with --narrate to generate it`);
      }
      return;
    }

    const result = await generatePrimer({
      contextMd,
      manifest,
      cachedPrimer,
      call: (prompt) => callClaude(prompt, undefined, { taskClass: "context.distill" }),
    });

    if (result.status === "generated") {
      writeFileSync(primerPath, result.primer);
      info(`${dim("[output]")} ${PRIMER_FILE} (distilled startup context) → ${dim(ctx.svDir)}`);
    } else if (result.status === "skipped") {
      info(`${dim("[primer]")} skipped — ${result.reason}`);
    }
  } catch {
    // Never fail an analysis for a primer.
  }
}

/**
 * Attach each zone's architectural risk metrics to it and replace the
 * previous run's risk findings (pass 0: a zone's risk score, or the
 * fragile-zones summary) with this run's. Mutates `zonesData`; when this run
 * found no risk, the existing findings are left as they are.
 */
function applyZoneRisks(zonesData: Zones, options: RiskAssessmentOptions): void {
  const riskResult = assessAllZoneRisks(zonesData, options);

  for (const zone of zonesData.zones) {
    const metrics = riskResult.metrics[zone.id];
    if (metrics) {
      zone.riskMetrics = metrics;
    }
  }

  if (riskResult.findings.length > 0) {
    const existingFindings = (zonesData.findings ?? []).filter(
      (f: { pass: number; text: string }) =>
        !(f.pass === 0 && (
          f.text.includes("(risk score:") ||
          f.text.includes("zones are fragile")
        )),
    );
    zonesData.findings = enforceSeverityRules(
      deduplicateFindings([...existingFindings, ...riskResult.findings]),
    );
  }
}

export async function generateOutputFiles(ctx: AnalyzeContext): Promise<void> {
  try {
    const manifestPath = join(ctx.svDir, DATA_FILES.manifest);
    const inventoryPath = join(ctx.svDir, DATA_FILES.inventory);
    const importsPath = join(ctx.svDir, DATA_FILES.imports);
    const zonesPath = join(ctx.svDir, DATA_FILES.zones);
    const componentsPath = join(ctx.svDir, DATA_FILES.components);
    const classificationsPath = join(ctx.svDir, DATA_FILES.classifications);

    if (!existsSync(manifestPath) || !existsSync(inventoryPath) || !existsSync(importsPath) || !existsSync(zonesPath)) {
      return;
    }

    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    const inventory = JSON.parse(readFileSync(inventoryPath, "utf-8"));
    const importsData = JSON.parse(readFileSync(importsPath, "utf-8"));
    const zonesData = JSON.parse(readFileSync(zonesPath, "utf-8"));
    const componentsData = existsSync(componentsPath)
      ? JSON.parse(readFileSync(componentsPath, "utf-8"))
      : null;
    const classData = existsSync(classificationsPath)
      ? JSON.parse(readFileSync(classificationsPath, "utf-8"))
      : null;

    // Load risk justifications and zone types from the project config.
    // Resolved from the project root, not derived from svDir — see the loaders.
    const configFile = resolveLayout(ctx.absDir).configFile;
    const riskJustifications = loadRiskJustifications(configFile);
    const zoneTypes = loadZoneTypes(configFile);

    // Compute architectural risk scoring and attach metrics to zones
    if (zonesData.zones.length > 0) {
      applyZoneRisks(zonesData, { justifications: riskJustifications, zoneTypes });
      writeFileSync(zonesPath, toFactFileJSON(zonesData));
    }

    // Project profile — primary language, frameworks, release/build/CI surfaces
    // and import-graph quality. Written before CONTEXT.md / llms.txt so they
    // can reference it on a future pass; consumed by the finding LLM prompt
    // to suppress recommendations that contradict the detected project shape.
    const projectProfile = buildProjectProfile(ctx.absDir, inventory, importsData);
    writeFileSync(
      join(ctx.svDir, DATA_FILES.projectProfile),
      toCanonicalJSON(stripProjectProfileForDisk(projectProfile)),
    );

    // Runtime infrastructure and injection seams — the two things the import
    // graph structurally cannot show. Discovered here rather than inside the
    // iso export so anything can read it, and written canonically so repeated
    // runs over an unchanged tree produce a byte-identical file.
    // With the Terraform pack, Terraform resources gain the model's optional
    // fields; without it the file is exactly what the scan found.
    const inventoryPaths = (inventory.files as Array<{ path: string }>).map((f) => f.path);
    let terraformVersion: string | undefined;
    const infrastructure = await enrichTerraformInfrastructure(
      toInfrastructureData(computeInfrastructure(ctx.absDir, inventoryPaths)),
      ctx.absDir,
      inventoryPaths,
      {
        listed: ((await loadInventoryConfig(ctx.absDir)).packs ?? []).includes(terraformConfig.id),
        suggest: (id) => suggestPack(ctx, id),
        analysed: (_id, version) => { terraformVersion = version; },
      },
    );
    writeFileSync(join(ctx.svDir, DATA_FILES.infrastructure), toFactFileJSON(infrastructure));
    // The imports phase listed the packs it ran; Terraform runs here, so its entry is set here.
    const packs = withPackRun(manifest.packs, terraformConfig.id, terraformVersion);
    if (packs === undefined) delete manifest.packs;
    else manifest.packs = packs;

    // SDLC readiness — commands, CI, deployment, quality gates and the rest,
    // each claim carrying the file that proves it. Its own bounded walk,
    // because the inventory's codeOnly filter drops the YAML, TOML and
    // Dockerfiles this reads. Deterministic: no LLM call and no network.
    // Language packs' version floors and legacy constructs join it as
    // `ecosystem`, only when a pack that produces them ran over files of its language.
    const packFacts = await packFrameworkFacts(ctx, inventory);
    const sdlcProfile = withEcosystem(
      await buildSdlcProfile(ctx.absDir, { exclude: outsideStructurePredicate(inventory.files) }),
      packEcosystem(packFacts, inventory),
    );
    writeFileSync(
      join(ctx.svDir, DATA_FILES.sdlcProfile),
      toCanonicalJSON(stripSdlcProfileForDisk(sdlcProfile)),
    );
    // The same facts per file: each file's floor and legacy-construct uses,
    // only when a pack found any; otherwise a stale legacy.json is removed.
    writeLegacyData(ctx.svDir, packLegacyData(packFacts, inventory));
    // Each dynamic-code site behind `ecosystem.<lang>.dynamicCode`, likewise.
    writeSitesData(ctx.svDir, packSitesData(packFacts, inventory));
    // Each file's namespaces and named types, likewise.
    writeDeclarationsData(ctx.svDir, packDeclarationsData(packFacts, inventory));

    // The judgement computed from that profile, persisted so a reader that
    // only wants the headline — the dashboard's status poll, the hub card —
    // does not have to re-score. Computed from the unstripped profile, which
    // still carries `projectDir`, so the agent-safety dimension reads this
    // checkout's execution config rather than scoring zero for want of a root.
    // `sourcevision readiness` recomputes instead of reading this file, so a
    // weight change shows up without a re-analysis.
    writeFileSync(
      join(ctx.svDir, DATA_FILES.readiness),
      toFactFileJSON(computeReadinessScore(sdlcProfile)),
    );

    // Outbound dependencies and declared contracts — the consumer half of the
    // HTTP picture, mirroring the server routes the components phase records.
    // Deterministic and LLM-free, so it runs on every analysis including
    // `--fast`, and is written canonically for the same reason as the file
    // above it. Language packs' outbound calls join the detectors' entries.
    const outbound = applicationOutbound(withPackOutbound(await detectOutbound(ctx.absDir, inventory), inventory, packFacts), inventory);
    writeFileSync(join(ctx.svDir, DATA_FILES.outbound), toFactFileJSON(outbound));
    const targetsLine = describeOutboundTargets(outbound.dependencies);
    if (targetsLine) info(targetsLine);

    // Config reads and flag checks, only when a language pack produced them:
    // without one there is no config.json, and a stale one from a run that
    // had a producing pack is removed rather than left to mislead.
    writeConfigData(ctx.svDir, packConfigData(packFacts, inventory));

    const llmsTxt = generateLlmsTxt(manifest, inventory, importsData, zonesData, componentsData, classData);
    writeFileSync(join(ctx.svDir, SUPPLEMENTARY_FILES[0]), llmsTxt);

    const contextMd = generateContext(manifest, inventory, importsData, zonesData, componentsData, classData);
    writeFileSync(join(ctx.svDir, SUPPLEMENTARY_FILES[1]), contextMd);

    // Record what this analysis found, as a value that is equal whenever the
    // finding is equal. Persisted before the primer step so the stamp and the
    // manifest field are written from the same computation, and so a run that
    // distils nothing still republishes the fingerprint its CONTEXT.md implies.
    manifest.analysisFingerprint = computeAnalysisFingerprint({
      gitSha: manifest.gitSha,
      contextMd,
    });
    writeManifest(ctx.absDir, manifest);

    // Distil a short primer for agent startup context. Best-effort by design:
    // consumers fall back to CONTEXT.md, so no primer is a known-good state
    // and this must never fail an analysis. Skipped entirely when the run made
    // no LLM calls (`--fast`), since there is no configured model to ask.
    await writePrimerIfPossible(ctx, manifest, contextMd);

    // Emit per-zone output files
    if (zonesData.zones.length > 0) {
      for (const link of emitZoneOutputs(ctx.svDir, inventory, importsData, zonesData)) {
        warn(`${dim("[output]")} skipped linked folder ${link}: zone output is not read, removed or written through a link`);
      }
      manifest.zoneOutputs = true;
      writeManifest(ctx.absDir, manifest);
      info(`${dim("[output]")} llms.txt + CONTEXT.md + zones/ → ${dim(ctx.svDir)}`);
    } else {
      info(`${dim("[output]")} llms.txt + CONTEXT.md → ${dim(ctx.svDir)}`);
    }
  } catch {
    // Non-critical — don't fail the analysis
  }
}

/**
 * Load risk justifications from the project config (synchronous).
 *
 * Takes the resolved config path rather than deriving one from `svDir`. The
 * old form was `resolve(svDir, "..")` joined to `.n-dx.json`, which holds only
 * on the legacy layout: with `.ndx/` in force `svDir` is `.ndx/sourcevision`,
 * so its parent is `.ndx/` and the guess became `.ndx/.n-dx.json` — a file the
 * resolver never names. `sourcevision.riskJustifications` was therefore
 * ignored on every new-layout project, with no error to say so.
 *
 * Returns the array from `sourcevision.riskJustifications` or undefined.
 */
export function loadRiskJustifications(configPath: string): RiskJustificationEntry[] | undefined {
  try {
    if (!existsSync(configPath)) return undefined;
    const data = JSON.parse(readFileSync(configPath, "utf-8"));
    const justifications = data?.sourcevision?.riskJustifications;
    if (Array.isArray(justifications) && justifications.length > 0) {
      return justifications as RiskJustificationEntry[];
    }
  } catch {
    // Invalid config — no justifications
  }
  return undefined;
}

/**
 * Load zone type annotations from the project config (synchronous).
 *
 * Takes the resolved config path, for the reason given on
 * {@link loadRiskJustifications}.
 *
 * Returns the map from `sourcevision.zones.types` or undefined.
 */
export function loadZoneTypes(configPath: string): Record<string, ZoneType> | undefined {
  try {
    if (!existsSync(configPath)) return undefined;
    const data = JSON.parse(readFileSync(configPath, "utf-8"));
    const types = data?.sourcevision?.zones?.types;
    if (types && typeof types === "object" && Object.keys(types).length > 0) {
      return types as Record<string, ZoneType>;
    }
  } catch {
    // Invalid config — no zone types
  }
  return undefined;
}

/**
 * Load the Jev request byte ceiling from the project config (synchronous).
 *
 * Takes the resolved config path, for the reason given on
 * {@link loadRiskJustifications}.
 *
 * Returns `sourcevision.jev.requestByteCeiling` when it is a positive integer,
 * else undefined (the default ceiling applies).
 */
export function loadJevRequestByteCeiling(configPath: string): number | undefined {
  try {
    if (!existsSync(configPath)) return undefined;
    const data = JSON.parse(readFileSync(configPath, "utf-8"));
    const ceiling = data?.sourcevision?.jev?.requestByteCeiling;
    if (Number.isInteger(ceiling) && ceiling > 0) return ceiling as number;
  } catch {
    // Invalid config — default ceiling
  }
  return undefined;
}
