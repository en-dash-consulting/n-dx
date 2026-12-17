/**
 * Individual analysis phases extracted from cmdAnalyze.
 *
 * Each phase function follows a common pattern:
 * 1. Check prerequisites (required data files exist)
 * 2. Load previous data for incremental analysis
 * 3. Run the analyzer
 * 4. Write results
 * 5. Report progress
 *
 * Returns false if prerequisites are missing, true on success, throws on error.
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DATA_FILES,
  toCanonicalJSON,
  toFactFileJSON,
  analyzeInventory,
  detectLanguages,
  mergeLanguageConfigs,
  analyzeImports,
  analyzeClassifications,
  enrichClassificationsWithLLM,
  mergeClassificationResults,
  analyzeZones,
  type ZoneAnchor,
  analyzeComponents,
  analyzeCallGraph,
  computeZoneCallStats,
  generateCallGraphFindings,
  generateTestsFindings,
  mergeTestsFindings,
  deduplicateFindings,
  enforceSeverityRules,
  readManifest,
  writeManifest,
  updateManifestModule,
  updateManifestError,
  detectSubAnalyses,
  buildSubAnalysisRefs,
  createSnapshot,
  computeDeltas,
  loadLatestReport,
  saveReport,
  formatDeltaReport,
} from "../sourcevision-core.js";
import type {
  AnalyzeTokenUsage,
  CallGraph,
  Classifications,
  ConvergenceReport,
  ImportEdge,
  Imports,
  Inventory,
  InventoryResult,
  TestsMap,
  Zones,
} from "../sourcevision-core.js";
import { buildTestsMap, collectTestBehaviors, selectTestsMapFiles, testsMapJSON, testsPhaseLine } from "../../analyzers/tests-map.js";
import { info } from "../output.js";
import { bold, cyan, dim, yellow, green, red, loadProjectOverrides } from "@n-dx/llm-client";
import { buildProjectProfile, stripProjectProfileForDisk } from "../../analyzers/project-profile.js";
import { readImportsPackFrameworkFacts } from "../../analyzers/imports.js";
import { inventoryFingerprint, withPackAnalysedLanguages } from "../../analyzers/inventory.js";
import { recordManifestPacks } from "../../analyzers/manifest.js";
import { mergeTokenUsage } from "../../analyzers/token-usage.js";
import type { PackRun } from "../../schema/index.js";
import { describeThirdPartyMark } from "../../analyzers/third-party.js";
import { SV_CACHE_DIRNAME } from "../../paths.js";
import { KNOWN_PACKS, SEALED_PACK_REASON, isSealedRuntime, packDisplayName, sealedPackRemedy } from "../../language/pack-loader.js";
import { packEntryPointSignals, type PackFrameworkFacts } from "../../analyzers/pack-framework-facts.js";
import { packFrameworkFactsOf } from "../../analyzers/pack-imports.js";

/**
 * Machine-local record of the {@link inventoryFingerprint} the last inventory
 * was made under. Kept out of inventory.json so its bytes depend on content alone.
 */
const INVENTORY_FINGERPRINT_FILE = "inventory-fingerprint.json";

// ── Shared context passed between phases ─────────────────────────────

/** Highest enrichment pass — the level `--full` runs to. */
export const MAX_ENRICHMENT_PASS = 4;

export interface AnalyzeContext {
  absDir: string;
  svDir: string;
  fullMode: boolean;
  fastMode: boolean;
  /** `--narrate`: generative prompts over every zone even when the cascade would apply. */
  narrate: boolean;
  /** `--wait`: narrate escalated zones inline instead of in a detached child. */
  wait: boolean;
  /** `--include-minified`: map minified bundles in the call graph too. */
  includeMinified?: boolean;
  /** `--include-third-party`: map third-party and mirror-copy files in the call graph too. */
  includeThirdParty?: boolean;
  /** `--third-party=<glob>` and the globs in each `--third-party-file`, in order. */
  thirdPartyGlobs?: string[];
  /** Final zone ids the cascade left for `sv narrate`; set by the zones phase. */
  pendingNarration?: string[];
  /** Final zone ids whose generated names `sv narrate` still has to produce. */
  pendingNames?: string[];
  /** Run enrichment passes up to this pass (2–4). `--full` implies 4. */
  targetPass?: number;
  tokenUsage: AnalyzeTokenUsage;
  /** Result from phase 1 (inventory), used by later phases for incremental hints. */
  inventoryResult: InventoryResult | null;
  /**
   * Language packs' routes, outbound calls, entry points, config reads and flag checks, collected by the imports phase
   * in the call that reads imports; read on demand when it did not run.
   */
  packFacts?: PackFrameworkFacts;
  /**
   * Ids of opt-in packs that would help this repo but are neither listed nor
   * installed. Phases only record them; analyze names them in one line at the end.
   */
  suggestedPacks?: Set<string>;
}

/** Record `packId` as an optional pack for this run's end-of-run line. */
export function suggestPack(ctx: AnalyzeContext, packId: string): void {
  (ctx.suggestedPacks ??= new Set()).add(packId);
}

/**
 * The one line naming the run's suggested packs, in analysis order; undefined
 * when there are none. The sealed app installs no pack, so there it names the
 * languages and an ndx the user installed instead of `sv pack add`.
 */
export function optionalPacksLine(ctx: AnalyzeContext, sealed: boolean = isSealedRuntime()): string | undefined {
  const packs = KNOWN_PACKS.filter((p) => ctx.suggestedPacks?.has(p.id));
  if (packs.length === 0) return undefined;
  if (!sealed) return `Optional packs for this repo: ${packs.map((p) => p.id).join(", ")} — ndx sv pack add <id>`;
  const names = packs.map(packDisplayName).join(", ");
  return `${SEALED_PACK_REASON}, so these packs are not loaded here: ${names}. ${sealedPackRemedy(packs.length > 1 ? "these languages" : names)}`;
}

/** Paths named by {@link minifiedByContentLine} before it counts the rest. */
const MINIFIED_LINE_PATHS = 3;

/**
 * The one line counting files given role `generated` by their content alone
 * (long lines, no minified name), naming the first few; undefined when none.
 */
export function minifiedByContentLine(paths: readonly string[] | undefined): string | undefined {
  if (!paths || paths.length === 0) return undefined;
  const named = paths.slice(0, MINIFIED_LINE_PATHS).join(", ");
  const more = paths.length > MINIFIED_LINE_PATHS ? `, +${paths.length - MINIFIED_LINE_PATHS} more` : "";
  const noun = paths.length === 1 ? "file" : "files";
  return `${paths.length} ${noun} marked generated by content (long lines, name not minified): ${named}${more}`;
}

/**
 * The packs' routes and outbound-call facts for this run: the imports
 * phase's, or, when it did not run (`--phase`, `sv narrate`), one pack call
 * for those kinds alone, kept for the rest of the run.
 */
export async function packFrameworkFacts(ctx: AnalyzeContext, inventory: Inventory): Promise<PackFrameworkFacts> {
  ctx.packFacts ??= await readImportsPackFrameworkFacts(ctx.absDir, inventory);
  return ctx.packFacts;
}

/** Safely load a JSON file, returning undefined if missing or corrupted. */
function loadPreviousData(filePath: string): any {
  if (!existsSync(filePath)) return undefined;
  try {
    return JSON.parse(readFileSync(filePath, "utf-8"));
  } catch {
    return undefined; // Corrupted — start fresh
  }
}

/**
 * Paths of inventory.json and imports.json, which every phase after the
 * second reads; throws a {@link PhasePrerequsiteError} when either is missing.
 */
function requireGraphFiles(
  ctx: AnalyzeContext,
  phase: number,
  module: string,
): { inventoryPath: string; importsPath: string } {
  const inventoryPath = join(ctx.svDir, DATA_FILES.inventory);
  const importsPath = join(ctx.svDir, DATA_FILES.imports);
  if (!existsSync(inventoryPath) || !existsSync(importsPath)) {
    throw new PhasePrerequsiteError(phase, module, "inventory.json and imports.json — run phases 1-2 first");
  }
  return { inventoryPath, importsPath };
}

/** Whether the inventory phase added or deleted files; true when it did not run. */
function didFileSetChange(ctx: AnalyzeContext): boolean {
  const stats = ctx.inventoryResult?.stats;
  return stats ? (stats.added > 0 || stats.deleted > 0) : true;
}

/**
 * Record a phase's failure in the manifest and rethrow it as a
 * {@link PhaseError}. A prerequisite error passes through unchanged.
 */
function failPhase(ctx: AnalyzeContext, phase: number, module: string, err: unknown): never {
  if (err instanceof PhasePrerequsiteError) throw err;
  const msg = err instanceof Error ? err.message : String(err);
  updateManifestError(ctx.absDir, module, msg);
  throw new PhaseError(phase, module, msg);
}

// ── Phase 1: Inventory ───────────────────────────────────────────────

export async function runInventoryPhase(ctx: AnalyzeContext): Promise<void> {
  info(`${bold(cyan("[phase 1]"))} Inventory...`);
  updateManifestModule(ctx.absDir, "inventory", "running");

  try {
    // Detect all languages and merge into a unified config for skip dirs, etc.
    const langConfigs = await detectLanguages(ctx.absDir);
    const mergedConfig = mergeLanguageConfigs(langConfigs);

    // Cached entries are reused only when the rules that made them still hold.
    const fingerprintPath = join(ctx.svDir, SV_CACHE_DIRNAME, INVENTORY_FINGERPRINT_FILE);
    const fingerprint = inventoryFingerprint(mergedConfig);
    const previousInventory = !ctx.fullMode && loadPreviousData(fingerprintPath)?.fingerprint === fingerprint
      ? loadPreviousData(join(ctx.svDir, DATA_FILES.inventory))
      : undefined;

    ctx.inventoryResult = await analyzeInventory(
      ctx.absDir,
      {
        ...(previousInventory ? { previousInventory } : {}),
        languageConfig: mergedConfig,
        ...(ctx.thirdPartyGlobs?.length ? { thirdPartyGlobs: ctx.thirdPartyGlobs } : {}),
      },
    );
    const excludedLine = describeExcluded(ctx.inventoryResult.summary);
    if (excludedLine) info(excludedLine);
    for (const mark of ctx.inventoryResult.thirdPartyMarks ?? []) info(`  ${describeThirdPartyMark(mark)}`);
    for (const pair of ctx.inventoryResult.mirrors ?? []) {
      const share = pair.files === 0 ? 0 : Math.round((pair.matched / pair.files) * 100);
      info(`  [mirror] ${pair.mirror}/ mirrors ${pair.source}/: ${pair.matched} of ${pair.files} files identical (${share}%)${pair.configured ? ", set in sourcevision.mirrors" : ""}; counted once`);
    }

    // Serialize only { files, summary } (strip stats/changedFiles)
    const outPath = join(ctx.svDir, DATA_FILES.inventory);
    const inventoryFile: Inventory = {
      files: ctx.inventoryResult.files,
      summary: ctx.inventoryResult.summary,
    };
    writeFileSync(outPath, toFactFileJSON(inventoryFile));
    mkdirSync(dirname(fingerprintPath), { recursive: true });
    writeFileSync(fingerprintPath, JSON.stringify({ fingerprint }) + "\n");
    updateManifestModule(ctx.absDir, "inventory", "complete");

    // Record resolved language(s) in manifest for downstream consumers
    const manifest = readManifest(ctx.absDir);
    manifest.language = mergedConfig.id;
    manifest.languages = langConfigs.map((c) => c.id);
    writeManifest(ctx.absDir, manifest);

    const stats = ctx.inventoryResult.stats;
    if (stats) {
      const parts = [`${stats.cached} cached`, `${stats.changed} changed`, `${stats.added} new`, `${stats.deleted} deleted`];
      if (stats.touched > 0) parts.push(`${stats.touched} touched`);
      info(`  ${bold(String(ctx.inventoryResult.files.length))} files (${parts.join(", ")}) → ${dim(outPath)}`);
    } else {
      info(`  ${bold(String(ctx.inventoryResult.files.length))} files cataloged → ${dim(outPath)}`);
    }
    const minifiedLine = minifiedByContentLine(ctx.inventoryResult.minifiedByContent);
    if (minifiedLine) info(`  ${minifiedLine}`);
  } catch (err) {
    failPhase(ctx, 1, "inventory", err);
  }
}

/**
 * One line naming how many files analysis treats as third-party or as mirror
 * copies, and why, e.g. `  412 files marked third-party (library PHPExcel 198,
 * config js/yui/** 214); left out of zones, classification and totals`.
 */
export function describeExcluded(summary: InventoryResult["summary"]): string | undefined {
  const parts: string[] = [];
  for (const [label, s] of [["third-party", summary.thirdParty], ["mirror copies", summary.mirrored]] as const) {
    if (!s) continue;
    const reasons = Object.entries(s.byReason)
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .map(([reason, n]) => `${reason} ${n}`)
      .join(", ");
    parts.push(`${s.files} ${s.files === 1 ? "file" : "files"} marked ${label} (${reasons})`);
  }
  if (parts.length === 0) return undefined;
  return `  ${parts.join("; ")}; left out of zones, classification, the call graph and migration totals`;
}

// ── Phase 2: Imports ─────────────────────────────────────────────────

export async function runImportsPhase(ctx: AnalyzeContext): Promise<void> {
  const inventoryPath = join(ctx.svDir, DATA_FILES.inventory);
  if (!existsSync(inventoryPath)) {
    throw new PhasePrerequsiteError(2, "imports", "inventory.json — run phase 1 first");
  }

  info(`${bold(cyan("[phase 2]"))} Imports...`);
  updateManifestModule(ctx.absDir, "imports", "running");

  try {
    const inventory = JSON.parse(readFileSync(inventoryPath, "utf-8"));
    const previousImports = loadPreviousData(join(ctx.svDir, DATA_FILES.imports));

    const fileSetChanged = didFileSetChange(ctx);

    const packFacts: Array<PackFrameworkFacts[number]> = [];
    const analysedPacks: PackRun[] = [];
    const imports = await analyzeImports(ctx.absDir, inventory, {
      ...(!ctx.fullMode && previousImports ? {
        previousImports,
        changedFiles: ctx.inventoryResult?.changedFiles,
        fileSetChanged,
      } : {}),
      packs: {
        framework: (facts, asked) => packFacts.push(...packFrameworkFactsOf(facts, asked)),
        analysed: (id, version) => analysedPacks.push({ id, version }),
        suggest: (id) => suggestPack(ctx, id),
      },
    });
    ctx.packFacts = packFacts;
    const outPath = join(ctx.svDir, DATA_FILES.imports);
    writeFileSync(outPath, toFactFileJSON(imports));

    // A pack-only language (Java, Python) is analysed only when its pack ran, which
    // the inventory phase could not know; without such a pack inventory.json is untouched.
    const summary = withPackAnalysedLanguages(inventory.summary, analysedPacks.map((p) => p.id));
    if (summary !== inventory.summary) {
      writeFileSync(inventoryPath, toFactFileJSON({ ...inventory, summary }));
      if (ctx.inventoryResult) ctx.inventoryResult.summary = summary;
    }
    // Terraform runs later, in the output step, which adds or removes its own entry.
    recordManifestPacks(ctx.absDir, analysedPacks);
    updateManifestModule(ctx.absDir, "imports", "complete");
    info(`  ${bold(String(imports.summary.totalEdges))} edges, ${bold(String(imports.summary.totalExternal))} external → ${dim(outPath)}`);
  } catch (err) {
    failPhase(ctx, 2, "imports", err);
  }
}

// ── Phase 3: Classifications ─────────────────────────────────────────

export async function runClassificationsPhase(ctx: AnalyzeContext): Promise<void> {
  const { inventoryPath, importsPath } = requireGraphFiles(ctx, 3, "classifications");

  info(`${bold(cyan("[phase 3]"))} Classifications...`);
  updateManifestModule(ctx.absDir, "classifications", "running");

  try {
    const inventory = JSON.parse(readFileSync(inventoryPath, "utf-8"));
    const importsData = JSON.parse(readFileSync(importsPath, "utf-8"));
    const previousClassifications: Classifications | undefined = loadPreviousData(join(ctx.svDir, DATA_FILES.classifications));

    // Load archetype overrides from .n-dx.json
    const svOverrides = await loadProjectOverrides(ctx.svDir, "sourcevision");
    const archetypeConfig = (svOverrides as Record<string, unknown>).archetypes as Record<string, unknown> | undefined;
    const customArchetypes = (archetypeConfig?.custom ?? []) as import("../../schema/index.js").ArchetypeDefinition[];
    const fileOverrides = (archetypeConfig?.overrides ?? {}) as Record<string, string>;

    // Read project language(s) from manifest (written in Phase 1)
    const manifest = readManifest(ctx.absDir);
    const projectLanguage = manifest.language;
    const projectLanguages = manifest.languages;

    const packSignals = packEntryPointSignals(await packFrameworkFacts(ctx, inventory));
    let classifications = analyzeClassifications(inventory, importsData, {
      previousClassifications: !ctx.fullMode ? previousClassifications : undefined,
      changedFiles: ctx.inventoryResult?.changedFiles,
      customArchetypes: customArchetypes.length > 0 ? customArchetypes : undefined,
      overrides: Object.keys(fileOverrides).length > 0 ? fileOverrides : undefined,
      projectLanguage,
      projectLanguages,
      ...(packSignals.size > 0 ? { packSignals } : {}),
    });

    // LLM enrichment (skip in --fast mode)
    if (!ctx.fastMode && classifications.summary.totalUnclassified > 0) {
      info(`  ${bold(String(classifications.summary.totalClassified))} classified, ${bold(String(classifications.summary.totalUnclassified))} unclassified — ${cyan("enriching with LLM...")}`)
      const llmResult = await enrichClassificationsWithLLM(classifications, inventory, importsData, { projectDir: ctx.absDir });
      if (llmResult.updatedFiles.length > 0) {
        classifications = mergeClassificationResults(classifications, llmResult.updatedFiles);
        info(`  ${cyan("LLM classified")} ${bold(String(llmResult.updatedFiles.length))} additional files`);
      }
      mergeTokenUsage(ctx.tokenUsage, llmResult.tokenUsage);
    }

    const outPath = join(ctx.svDir, DATA_FILES.classifications);
    writeFileSync(outPath, toFactFileJSON(classifications));
    updateManifestModule(ctx.absDir, "classifications", "complete");
    info(`  ${bold(String(classifications.summary.totalClassified))} classified, ${bold(String(classifications.summary.totalUnclassified))} unclassified → ${dim(outPath)}`);
  } catch (err) {
    failPhase(ctx, 3, "classifications", err);
  }
}

// ── Hints loading ────────────────────────────────────────────────────

/**
 * Load project hints from `.sourcevision/hints.md`.
 * Strips HTML comments and blank lines. Returns undefined if file is missing or empty after stripping.
 */
export function loadHints(svDir: string): string | undefined {
  const hintsPath = join(svDir, "hints.md");
  if (!existsSync(hintsPath)) return undefined;
  try {
    const raw = readFileSync(hintsPath, "utf-8");
    // Strip HTML comments (single-line and multi-line)
    const stripped = raw.replace(/<!--[\s\S]*?-->/g, "");
    const trimmed = stripped
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .join("\n")
      .trim();
    return trimmed.length > 0 ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

// ── Phase 4: Zones ───────────────────────────────────────────────────

export async function runZonesPhase(ctx: AnalyzeContext, extraArgs: string[]): Promise<void> {
  const { inventoryPath, importsPath } = requireGraphFiles(ctx, 4, "zones");

  info(`${bold(cyan("[phase 4]"))} Zones...`);
  updateManifestModule(ctx.absDir, "zones", "running");

  const enrich = !ctx.fastMode;
  const perZone = extraArgs.includes("--per-zone");
  const previousZones = loadPreviousData(join(ctx.svDir, DATA_FILES.zones));

  if (enrich) {
    const modeLabel = perZone ? " (per-zone mode)" : "";
    info(`  ${cyan(`Enriching zones${modeLabel}...`)}`);
  } else {
    info(`  ${dim("Structural analysis only (skipping AI enrichment)")}`);
  }

  try {
    const inventory = JSON.parse(readFileSync(inventoryPath, "utf-8"));
    const importsData = JSON.parse(readFileSync(importsPath, "utf-8"));

    // Detect pre-analyzed subdirectories
    const subAnalyses = detectSubAnalyses(ctx.absDir);
    if (subAnalyses.length > 0) {
      info(`  ${dim(`Found ${subAnalyses.length} sub-analysis: ${subAnalyses.map((s) => s.prefix).join(", ")}`)}`);
    }

    // Load classifications for archetype labels in enrichment prompts
    const fileArchetypes = loadFileArchetypes(ctx.svDir);

    // Load project hints for enrichment context
    const hints = loadHints(ctx.svDir);

    const onReset = (fromPass: number, toPass: number) => {
      info(`  ${yellow(`Detected changes, resetting from Pass ${fromPass} to Pass ${toPass}`)}`);
    };

    // Load zone pins from .n-dx.json
    const svZoneOverrides = await loadProjectOverrides(ctx.svDir, "sourcevision");
    const zonesConfig = (svZoneOverrides as Record<string, unknown>).zones as Record<string, unknown> | undefined;
    const zonePins = (zonesConfig?.pins ?? {}) as Record<string, string>;
    const smallZoneMergeThreshold = typeof zonesConfig?.mergeThreshold === "number"
      ? zonesConfig.mergeThreshold
      : undefined;
    // Validate `sourcevision.zones.anchors` at this trust boundary (JSON config).
    const rawAnchors = Array.isArray(zonesConfig?.anchors) ? zonesConfig.anchors : [];
    const zoneAnchors: ZoneAnchor[] = rawAnchors.flatMap((a: unknown): ZoneAnchor[] => {
      if (!a || typeof a !== "object") return [];
      const o = a as Record<string, unknown>;
      const include = Array.isArray(o.include) ? o.include.filter((g): g is string => typeof g === "string") : [];
      if (typeof o.id !== "string" || typeof o.name !== "string" || include.length === 0) return [];
      const exclude = Array.isArray(o.exclude) ? o.exclude.filter((g): g is string => typeof g === "string") : [];
      return [{ id: o.id, name: o.name, include, ...(exclude.length ? { exclude } : {}) }];
    });
    const pinCount = Object.keys(zonePins).length;
    if (pinCount > 0) {
      info(`  ${dim(`Applying ${pinCount} zone pin(s) from .n-dx.json`)}`);
    }
    if (zoneAnchors.length > 0) {
      info(`  ${dim(`Declaring ${zoneAnchors.length} zone anchor(s) from .n-dx.json`)}`);
    }
    if (smallZoneMergeThreshold !== undefined) {
      info(`  ${dim(`Using zone merge threshold ${smallZoneMergeThreshold} from .n-dx.json`)}`);
    }

    // Detect the project profile (frameworks, release infra, import-graph
    // quality) and persist it now so it is available to the enrichment prompt
    // AND to downstream consumers (CONTEXT.md, dashboards) for the rest of
    // this analyze run. Writing in the output stage as well is idempotent.
    const projectProfile = buildProjectProfile(ctx.absDir, inventory, importsData);
    writeFileSync(
      join(ctx.svDir, DATA_FILES.projectProfile),
      toCanonicalJSON(stripProjectProfileForDisk(projectProfile)),
    );

    let zonesResult = await analyzeZones(inventory, importsData, {
      enrich, previousZones, perZone, subAnalyses, fileArchetypes, onReset, hints,
      narrate: ctx.narrate,
      deferNarration: !ctx.narrate && !ctx.wait,
      zonePins: pinCount > 0 ? zonePins : undefined,
      zoneAnchors: zoneAnchors.length > 0 ? zoneAnchors : undefined,
      smallZoneMergeThreshold,
      projectProfile,
    });
    let zones = zonesResult.zones;
    if (zonesResult.tokenUsage) {
      mergeTokenUsage(ctx.tokenUsage, zonesResult.tokenUsage);
    }
    if (zonesResult.pendingNarration && zonesResult.pendingNarration.length > 0) {
      ctx.pendingNarration = zonesResult.pendingNarration;
    }
    if (zonesResult.pendingNames && zonesResult.pendingNames.length > 0) {
      ctx.pendingNames = zonesResult.pendingNames;
    }
    const outPath = join(ctx.svDir, DATA_FILES.zones);
    writeFileSync(outPath, toFactFileJSON(zones));

    // --full / --target-pass=<N>: run remaining enrichment passes up to the
    // target (--full targets MAX_ENRICHMENT_PASS). We stop early when a
    // pass produces no observable change to zone identity or findings —
    // continuing past convergence costs ~1 LLM call per zone batch per pass
    // and contributes nothing. The fingerprint covers zone id, zone name,
    // findings count, and insight count: if a pass touches any of those it
    // counts as productive, otherwise we bail.
    const enrichTarget = ctx.fullMode ? MAX_ENRICHMENT_PASS : ctx.targetPass;
    if (enrichTarget !== undefined && enrich) {
      const targetPass = enrichTarget;
      const currentPass = zones.enrichmentPass ?? 0;
      const passesNeeded = targetPass - currentPass;

      const fingerprint = (z: typeof zones): string => {
        const names = z.zones.map((zo) => `${zo.id}:${zo.name}`).sort().join("|");
        return `${names}\u0000f=${z.findings?.length ?? 0}\u0000i=${z.insights?.length ?? 0}`;
      };

      let prevFingerprint = fingerprint(zones);
      for (let p = 0; p < passesNeeded; p++) {
        // The enrichment pass number is an absolute identifier, not a
        // progress tick: `--target-pass=N` names it, the convergence message
        // below counts remaining passes from it, and it is persisted as
        // `zones.enrichmentPass`. It must NOT be routed through a monotonic
        // progress reporter — clamping it to a running maximum would freeze
        // the label at a stale higher value and report the wrong pass under
        // `--deep` (every sub-analysis restarts at pass 2, so scope two
        // onward would print the first scope's final pass number). The
        // restart across sub-analyses is already disambiguated by the
        // `[deep] Analyzing <prefix>...` header that precedes each scope.
        const passNumber = currentPass + p + 2;
        info(`\n${bold(cyan("[phase 4]"))} Enrichment pass ${passNumber}...`);
        zonesResult = await analyzeZones(inventory, importsData, {
          enrich: true, previousZones: zones, perZone, subAnalyses, fileArchetypes, onReset, hints,
          narrate: ctx.narrate,
          zonePins: Object.keys(zonePins).length > 0 ? zonePins : undefined,
          zoneAnchors: zoneAnchors.length > 0 ? zoneAnchors : undefined,
          smallZoneMergeThreshold,
          reuseStructure: true,
          projectProfile,
        });
        zones = zonesResult.zones;
        if (zonesResult.tokenUsage) {
          mergeTokenUsage(ctx.tokenUsage, zonesResult.tokenUsage);
        }
        writeFileSync(outPath, toFactFileJSON(zones));

        const nextFingerprint = fingerprint(zones);
        if (nextFingerprint === prevFingerprint) {
          info(`  ${dim(`Pass converged (no zone or finding changes) — skipping remaining ${passesNeeded - p - 1} pass(es)`)}`);
          break;
        }
        prevFingerprint = nextFingerprint;
      }
    }

    // Update manifest with children if sub-analyses were detected
    if (subAnalyses.length > 0) {
      const manifest = readManifest(ctx.absDir);
      manifest.children = buildSubAnalysisRefs(subAnalyses, ctx.absDir);
      writeManifest(ctx.absDir, manifest);
    }

    updateManifestModule(ctx.absDir, "zones", "complete");
    info(`  ${bold(String(zones.zones.length))} zones, ${bold(String(zones.crossings.length))} crossings, ${bold(String(zones.unzoned.length))} unzoned → ${dim(outPath)}`);

    // ── Convergence tracking ──
    try {
      const manifest = readManifest(ctx.absDir);
      const snapshots = createSnapshot(zones.zones, manifest.gitSha);
      const report: ConvergenceReport = {
        schemaVersion: "1.0.0",
        snapshots,
        analyzedAt: new Date().toISOString(),
        gitSha: manifest.gitSha,
      };

      const previousReport = await loadLatestReport(ctx.svDir);
      if (previousReport) {
        const delta = computeDeltas(snapshots, previousReport.snapshots);
        const lines = formatDeltaReport(delta);
        for (const line of lines) {
          info(`  ${line}`);
        }
      }

      await saveReport(ctx.svDir, report);
    } catch {
      // Convergence tracking is non-critical — don't fail the analysis
    }

    reportZoneInsights(zones);
  } catch (err) {
    failPhase(ctx, 4, "zones", err);
  }
}

export function loadFileArchetypes(svDir: string): Map<string, string | null> | undefined {
  const classPath = join(svDir, DATA_FILES.classifications);
  if (!existsSync(classPath)) return undefined;
  try {
    const classData: Classifications = JSON.parse(readFileSync(classPath, "utf-8"));
    return new Map(classData.files.map((f) => [f.path, f.archetype]));
  } catch {
    return undefined; // Non-critical
  }
}

/** Color a finding type label by semantic severity. */
function colorFindingType(type: string): string {
  switch (type) {
    case "anti-pattern": return red(type);
    case "pattern":      return yellow(type);
    case "suggestion":   return cyan(type);
    case "observation":  return dim(type);
    default:             return dim(type);
  }
}

function reportZoneInsights(zones: any): void {
  const findings: any[] = zones.findings ?? [];
  const totalFindings = findings.length;
  const totalInsights =
    (zones.insights?.length ?? 0) +
    zones.zones.reduce((s: number, z: any) => s + (z.insights?.length ?? 0), 0);
  if (totalFindings > 0) {
    const passLabel = zones.enrichmentPass
      ? zones.enrichmentPass > 0
        ? ` (enrichment pass ${zones.enrichmentPass})`
        : " (structural only)"
      : "";
    info(`  ${bold(String(totalFindings))} findings, ${bold(String(totalInsights))} insights${passLabel}`);

    // Show top findings with severity-colored type labels (anti-pattern first)
    const severityOrder: Record<string, number> = { "anti-pattern": 0, "suggestion": 1, "pattern": 2, "observation": 3 };
    const topFindings = [...findings]
      .sort((a: any, b: any) => (severityOrder[a.type] ?? 4) - (severityOrder[b.type] ?? 4))
      .slice(0, 3);
    for (const f of topFindings) {
      info(`    · [${colorFindingType(f.type)}] ${f.text}`);
    }
    if (findings.length > 3) {
      info(`    ${dim(`... and ${findings.length - 3} more in zones.json`)}`);
    }
  } else if (totalInsights > 0) {
    info(`  ${bold(String(totalInsights))} insights${zones.enrichmentPass ? ` (enrichment pass ${zones.enrichmentPass})` : ""}`);
  }
  if (zones.insights && zones.insights.length > 0) {
    for (const insight of zones.insights.slice(0, 5)) {
      info(`    · ${insight}`);
    }
    if (zones.insights.length > 5) {
      info(`    ${dim(`... and ${zones.insights.length - 5} more in zones.json`)}`);
    }
  }
}

// ── Phase 5: Components ──────────────────────────────────────────────

export async function runComponentsPhase(ctx: AnalyzeContext): Promise<void> {
  const { inventoryPath, importsPath } = requireGraphFiles(ctx, 5, "components");

  info(`${bold(cyan("[phase 5]"))} Components...`);
  updateManifestModule(ctx.absDir, "components", "running");

  try {
    const inventory = JSON.parse(readFileSync(inventoryPath, "utf-8"));
    const importsData = JSON.parse(readFileSync(importsPath, "utf-8"));
    const previousComponents = loadPreviousData(join(ctx.svDir, DATA_FILES.components));

    const fileSetChanged = didFileSetChange(ctx);

    const components = await analyzeComponents(ctx.absDir, inventory, importsData, {
      ...(!ctx.fullMode && previousComponents ? {
        previousComponents,
        changedFiles: ctx.inventoryResult?.changedFiles,
        fileSetChanged,
      } : {}),
      packFacts: await packFrameworkFacts(ctx, inventory),
    });
    const outPath = join(ctx.svDir, DATA_FILES.components);
    writeFileSync(outPath, toFactFileJSON(components));
    updateManifestModule(ctx.absDir, "components", "complete");
    info(`  ${bold(String(components.summary.totalComponents))} components, ${bold(String(components.summary.totalRouteModules))} route modules, ${bold(String(components.summary.totalUsageEdges))} usage edges → ${dim(outPath)}`);
    const docrootLine = describeDocrootRoutes(components.serverRoutes);
    if (docrootLine) info(docrootLine);
  } catch (err) {
    failPhase(ctx, 5, "components", err);
  }
}

/**
 * One line counting the files a pack serves from each document root, from the
 * routes' `source` (`docroot public`), e.g. `  routes by docroot: public 41,
 * admin/htdocs 7`; undefined when no route came from a docroot.
 */
export function describeDocrootRoutes(groups: readonly { file: string; routes: readonly { source?: string }[] }[]): string | undefined {
  const files = new Map<string, Set<string>>();
  for (const group of groups) {
    for (const route of group.routes) {
      if (!route.source?.startsWith("docroot ")) continue;
      const docroot = route.source.slice("docroot ".length);
      let set = files.get(docroot);
      if (set === undefined) files.set(docroot, (set = new Set()));
      set.add(group.file);
    }
  }
  if (files.size === 0) return undefined;
  const parts = [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([docroot, set]) => `${docroot} ${set.size}`);
  return `  routes by docroot (files served): ${parts.join(", ")}`;
}

// ── Phase 6: Call Graph ──────────────────────────────────────────────

export async function runCallGraphPhase(ctx: AnalyzeContext): Promise<void> {
  const { inventoryPath, importsPath } = requireGraphFiles(ctx, 6, "callgraph");

  info(`${bold(cyan("[phase 6]"))} Call graph...`);
  // The previous callgraph.json is reused only when its run completed: after
  // an error or an interrupted run the inventory is already current, so no
  // file would look changed and every stale entry would be kept. The old file
  // stays on disk meanwhile, because other tools read it.
  const lastRunCompleted = readManifest(ctx.absDir).modules.callgraph?.status === "complete";
  updateManifestModule(ctx.absDir, "callgraph", "running");

  try {
    const inventory = JSON.parse(readFileSync(inventoryPath, "utf-8"));
    const importsData = JSON.parse(readFileSync(importsPath, "utf-8"));
    const previousCallGraph = lastRunCompleted ? loadPreviousData(join(ctx.svDir, DATA_FILES.callGraph)) : undefined;

    const fileSetChanged = didFileSetChange(ctx);

    const callGraph = await analyzeCallGraph(ctx.absDir, inventory, importsData, {
      ...(!ctx.fullMode && previousCallGraph ? {
        previousCallGraph,
        changedFiles: ctx.inventoryResult?.changedFiles,
        fileSetChanged,
      } : {}),
      includeMinified: ctx.includeMinified,
      onMinifiedLeftOut: (count) =>
        info(`  ${count} minified ${count === 1 ? "file" : "files"} left out of the call graph (--include-minified maps them)`),
      includeThirdParty: ctx.includeThirdParty,
      onThirdPartyLeftOut: (count) =>
        info(`  ${count} third-party ${count === 1 ? "file" : "files"} left out of the call graph (--include-third-party maps them)`),
    });
    const outPath = join(ctx.svDir, DATA_FILES.callGraph);
    writeFileSync(outPath, toFactFileJSON(callGraph));
    updateManifestModule(ctx.absDir, "callgraph", "complete");
    info(`  ${bold(String(callGraph.summary.totalFunctions))} functions, ${bold(String(callGraph.summary.totalCalls))} calls, ${bold(String(callGraph.summary.filesWithCalls))} files → ${dim(outPath)}`);

    // Load classifications if available for archetype-based findings
    const classificationsData: Classifications | undefined = loadPreviousData(
      join(ctx.svDir, DATA_FILES.classifications),
    );

    // Enrich zones.json with call graph cross-zone statistics and findings
    enrichZonesWithCallGraph(ctx.svDir, callGraph, inventory, importsData.edges, classificationsData);
  } catch (err) {
    failPhase(ctx, 6, "callgraph", err);
  }
}

// ── Phase 7: Tests map ───────────────────────────────────────────────

/**
 * Write tests.json from inventory, imports, the call graph and test-behaviour
 * facts. Static: no model call, so it runs under `--fast`. Recomputed in full
 * each run. The previous tests.json is removed first, so a failure leaves none.
 */
export async function runTestsPhase(ctx: AnalyzeContext): Promise<void> {
  const outPath = join(ctx.svDir, DATA_FILES.tests);
  rmSync(outPath, { force: true });
  const { inventoryPath, importsPath } = requireGraphFiles(ctx, 7, "tests");
  const callGraphPath = join(ctx.svDir, DATA_FILES.callGraph);

  info(`${bold(cyan("[phase 7]"))} Tests map...`);
  updateManifestModule(ctx.absDir, "tests", "running");

  try {
    // Not a prerequisite error: that stops a full run, and the call graph phase may fail without stopping it.
    if (!existsSync(callGraphPath)) throw new Error("callgraph.json is missing — the call graph phase did not write it");
    // A failed or interrupted call graph phase leaves the previous run's calls
    // on disk; mapping this run's imports with them would be wrong.
    const callGraphStatus = readManifest(ctx.absDir).modules.callgraph?.status;
    if (callGraphStatus !== undefined && callGraphStatus !== "complete") {
      throw new Error(`the call graph phase did not complete (${callGraphStatus}); callgraph.json is out of date`);
    }
    const inventory: Inventory = JSON.parse(readFileSync(inventoryPath, "utf-8"));
    const importsData: Imports = JSON.parse(readFileSync(importsPath, "utf-8"));
    const callGraph: CallGraph = JSON.parse(readFileSync(callGraphPath, "utf-8"));
    const files = await selectTestsMapFiles(ctx.absDir, inventory.files, {
      includeMinified: ctx.includeMinified,
      includeThirdParty: ctx.includeThirdParty,
    });
    const behaviors = await collectTestBehaviors(ctx.absDir, files, await packFrameworkFacts(ctx, inventory));
    // One read for the map's untested total and the findings, so the two agree.
    const classifications: Classifications | undefined = loadPreviousData(join(ctx.svDir, DATA_FILES.classifications));
    const testsMap = buildTestsMap({ files, imports: importsData, callGraph, behaviors, classifications });
    const text = testsMapJSON(testsMap);
    writeFileSync(outPath, text);
    updateManifestModule(ctx.absDir, "tests", "complete");
    info(`  ${testsPhaseLine(testsMap.summary)} (${formatBytes(Buffer.byteLength(text))}) → ${dim(outPath)}`);
    enrichZonesWithTests(ctx.svDir, testsMap, callGraph, classifications);
  } catch (err) {
    rmSync(outPath, { force: true });
    failPhase(ctx, 7, "tests", err);
  }
}

/**
 * Replace zones.json's tests findings with this run's. A failure warns and
 * leaves zones.json as it was: tests.json is already written.
 */
function enrichZonesWithTests(
  svDir: string,
  testsMap: TestsMap,
  callGraph: CallGraph,
  classifications: Classifications | undefined,
): void {
  const zonesPath = join(svDir, DATA_FILES.zones);
  if (!existsSync(zonesPath)) return;
  try {
    const zonesData: Zones = JSON.parse(readFileSync(zonesPath, "utf-8"));
    if (!Array.isArray(zonesData.zones)) return;
    const fileToZone = new Map<string, string>();
    for (const zone of zonesData.zones) for (const file of zone.files) fileToZone.set(file, zone.id);
    const fresh = generateTestsFindings({ testsMap, fileToZone, callGraph, classifications });
    const findings = mergeTestsFindings(zonesData.findings ?? [], fresh);
    zonesData.findings = findings.length > 0 ? findings : undefined;
    writeFileSync(zonesPath, toFactFileJSON(zonesData));
    if (fresh.length > 0) info(`  ${green("Enriched")} zones.json with ${bold(String(fresh.length))} tests finding${fresh.length !== 1 ? "s" : ""}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`  ${yellow("Warning:")} tests zone enrichment failed: ${msg}`);
  }
}

/** `n` bytes as B, KB or MB, one decimal above bytes. */
function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// ── Zone enrichment with call graph data ─────────────────────────────

function enrichZonesWithCallGraph(
  svDir: string,
  callGraph: CallGraph,
  inventory?: Inventory,
  importEdges?: ImportEdge[],
  classifications?: Classifications,
): void {
  const zonesPath = join(svDir, DATA_FILES.zones);
  if (!existsSync(zonesPath)) return;

  try {
    const zonesData = JSON.parse(readFileSync(zonesPath, "utf-8"));
    if (!zonesData.zones || !Array.isArray(zonesData.zones)) return;

    // Build file-to-zone mapping
    const fileToZone = new Map<string, string>();
    for (const zone of zonesData.zones) {
      for (const file of zone.files) {
        fileToZone.set(file, zone.id);
      }
    }

    const { zoneStats, crossZonePatterns } = computeZoneCallStats(callGraph.edges, fileToZone);
    const zoneStatsMap = new Map(zoneStats.map((s) => [s.zoneId, s]));

    // Add call graph connectivity stats to each zone's insights
    const CALL_GRAPH_PREFIX = "[call graph]";
    for (const zone of zonesData.zones) {
      const stats = zoneStatsMap.get(zone.id);
      if (!stats) continue;

      if (zone.insights) {
        zone.insights = zone.insights.filter((i: string) => !i.startsWith(CALL_GRAPH_PREFIX));
      } else {
        zone.insights = [];
      }

      const total = stats.internalCalls + stats.outgoingCalls;
      if (total > 0) {
        zone.insights.push(
          `${CALL_GRAPH_PREFIX} ${stats.internalCalls} internal calls, ${stats.outgoingCalls} outgoing, ${stats.incomingCalls} incoming (cohesion: ${stats.callCohesion}, coupling: ${stats.callCoupling})`,
        );
      }
    }

    // Add global call graph insights
    if (!zonesData.insights) zonesData.insights = [];
    zonesData.insights = zonesData.insights.filter((i: string) => !i.startsWith(CALL_GRAPH_PREFIX));

    for (const pattern of crossZonePatterns.slice(0, 5)) {
      if (pattern.callCount >= 5) {
        zonesData.insights.push(
          `${CALL_GRAPH_PREFIX} ${pattern.callCount} calls: "${pattern.fromZone}" → "${pattern.toZone}"`,
        );
      }
    }

    // Generate architectural findings from call graph patterns
    const callGraphFindings = generateCallGraphFindings(callGraph, { inventory, importEdges, classifications });
    if (callGraphFindings.length > 0) {
      const existingFindings = (zonesData.findings ?? []).filter(
        (f: { pass: number; text: string }) =>
          !(f.pass === 0 && (
            f.text.startsWith("God function:") ||
            f.text.startsWith("Tightly coupled modules:") ||
            f.text.startsWith("Hub function:") ||
            f.text.startsWith("Fan-in hotspot:") ||
            f.text.includes("potentially unused export") ||
            f.text.includes("no incoming calls")
          )),
      );
      zonesData.findings = enforceSeverityRules(deduplicateFindings([...existingFindings, ...callGraphFindings]));
    }

    writeFileSync(zonesPath, toFactFileJSON(zonesData));
    const findingCount = callGraphFindings.length;
    info(`  ${green("Enriched")} zones.json with call graph statistics${findingCount > 0 ? ` and ${bold(String(findingCount))} finding${findingCount !== 1 ? "s" : ""}` : ""}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`  ${yellow("Warning:")} call graph zone enrichment failed: ${msg}`);
  }
}

// ── Error types ──────────────────────────────────────────────────────

/** Thrown when a phase's prerequisite data files are missing. */
export class PhasePrerequsiteError extends Error {
  constructor(
    public readonly phase: number,
    public readonly module: string,
    public readonly requirement: string,
  ) {
    super(`Phase ${phase} requires ${requirement}`);
    this.name = "PhasePrerequsiteError";
  }
}

/** Thrown when a phase fails during execution. */
export class PhaseError extends Error {
  constructor(
    public readonly phase: number,
    public readonly module: string,
    public readonly reason: string,
  ) {
    super(`Phase ${phase} (${module}) failed: ${reason}`);
    this.name = "PhaseError";
  }
}
