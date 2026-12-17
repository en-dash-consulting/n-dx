/**
 * Import graph for languages analyzed through a language pack — Java and Go.
 *
 * Each pack is a package loaded at run time (`language/pack-loader.ts`).
 * Resolution needs an index of the whole project, so every file of a pack's
 * language goes to the pack on each run, incremental or not. A pack degrades
 * when it is missing, of another version or not a pack entry, when its
 * `produces` omits "imports", or when it reports that it could not run (its
 * grammar is not built or will not load, a query will not compile, the
 * project's build files cannot be read), or when its `analyzeProject` rejects
 * anyway (a defect in the pack). It is reported once (a missing opt-in pack
 * the project does not list is only suggested), produces no
 * edges, and is listed in {@link PackImportGraph.degraded} so a caller with
 * another parser for the language (Go's regex parser) can run it. Files a
 * pack that ran could not read (over the runner's 1 MB limit, unreadable) are
 * listed in {@link PackImportGraph.unparsed} for the same caller.
 *
 * Edges and externals come from each file's lang-kit imports facts.
 *
 * @module sourcevision/analyzers/pack-imports
 */

import { extname } from "node:path";
import type {
  FactKind,
  FileFacts,
  LanguageConfig,
  LanguagePackEntry,
  PackDegradation,
  PackParseReport,
  PackProjectResult,
} from "@n-dx/lang-kit";
import {
  MAX_PARSE_ISSUE_EXAMPLES,
  type ExternalImport,
  type ImportEdge,
  type Inventory,
  type PackParseIssues,
  type ParseIssueSample,
} from "../schema/index.js";
import { cmp } from "../util/sort.js";
import {
  INSTALLABLE_PACKS,
  KNOWN_PACKS,
  isSuggestedPack,
  loadPack,
  packInstallCommand,
  type InstallablePack,
  type KnownPack,
  type PackLoaderOptions,
} from "../language/pack-loader.js";
import type { PackFrameworkFact } from "./pack-framework-facts.js";

export interface PackImportsOptions {
  /** Defaults to {@link KNOWN_PACKS}. */
  readonly packs?: readonly KnownPack[];
  /** Where and how packs are found; see `loadPack`. */
  readonly loader?: PackLoaderOptions;
  /** Receives the notice for a pack that degrades. Defaults to `console.warn`. */
  readonly warn?: (message: string) => void;
  /**
   * Pack id → the parser the caller runs for that language when the pack
   * degrades (e.g. "the regex import parser"); the notice names it instead of
   * inventory-only.
   */
  readonly fallbacks?: ReadonlyMap<string, string>;
  /**
   * Receives each pack's routes, outbound-call, entry-point, config-read and
   * flag-check facts. When set, the same
   * `analyzeProject` call also asks for the {@link FRAMEWORK_FACT_KINDS} the
   * pack produces, so a file is parsed once per analysis; unset, only
   * imports are asked for. `asked` is the framework kinds that call asked
   * for (see {@link packFrameworkFactsOf}).
   */
  readonly framework?: (facts: readonly FileFacts[], asked: readonly FactKind[]) => void;
  /** Receives the id and version of each pack that ran without degrading. */
  readonly analysed?: (packId: string, version: string) => void;
  /** The project's `sourcevision.packs`: a missing pack listed here is warned about. */
  readonly listed?: readonly string[];
  /**
   * Receives the id of each pack that would help but is only suggested
   * (`isSuggestedPack`): it gets no warning, and the caller names it in one
   * end-of-run line.
   */
  readonly suggest?: (packId: string) => void;
}

/** The fact kinds a pack's framework rules produce for later phases. */
export const FRAMEWORK_FACT_KINDS = [
  "routes", "outboundCalls", "entryPoints", "configReads", "flagChecks", "versionFloor", "legacyConstructs", "dynamicCode", "declarations",
  "testBehaviors",
] as const satisfies readonly FactKind[];

/** `facts`, the entries one pack call returned, as framework facts, each with the framework kinds that call `asked` for. */
export function packFrameworkFactsOf(facts: readonly FileFacts[], asked: readonly FactKind[]): PackFrameworkFact[] {
  return facts.map(({ path, routes, outboundCalls, entryPoints, configReads, flagChecks, versionFloor, legacyConstructs, dynamicCode, declarations, testBehaviors }) =>
    ({ path, routes, outboundCalls, entryPoints, configReads, flagChecks, versionFloor, legacyConstructs, dynamicCode, declarations, testBehaviors, asked }));
}

/** The {@link FRAMEWORK_FACT_KINDS} `entry` produces. */
export const frameworkKindsOf = (entry: LanguagePackEntry): FactKind[] =>
  FRAMEWORK_FACT_KINDS.filter((kind) => entry.produces.includes(kind));

export interface PackImportGraph {
  readonly edges: ImportEdge[];
  readonly external: ExternalImport[];
  /** Ids of packs that had files but degraded, so produced no edges. */
  readonly degraded: string[];
  /**
   * Files a pack that ran could not read into facts (over its size limit,
   * unreadable), so they have no edges; a caller with another parser for the
   * language (Go's regex parser) can run it on them.
   */
  readonly unparsed: string[];
  /** Pack id → how its files parsed, for each pack that ran and reported a parse (zero counts when every file parsed cleanly). */
  readonly parseIssues: Record<string, PackParseIssues>;
}

const sample = (paths: readonly string[]): ParseIssueSample => ({
  count: paths.length,
  examples: [...paths].sort(cmp).slice(0, MAX_PARSE_ISSUE_EXAMPLES),
});

/** A pack's parse report as imports.json records it: counts, and the first example paths in sort order. */
export function parseIssuesOf(report: PackParseReport): PackParseIssues {
  const legacy = report.legacySyntax ?? [];
  const notClean = new Set([...report.syntaxErrors, ...report.oversized, ...report.unreadable, ...report.notUtf8, ...legacy.map((f) => f.path)]);
  const constructs: Record<string, number> = {};
  for (const file of legacy) {
    for (const [construct, n] of Object.entries(file.constructs)) constructs[construct] = (constructs[construct] ?? 0) + n;
  }
  return {
    files: report.files,
    clean: report.files - notClean.size,
    sizeLimitBytes: report.sizeLimitBytes,
    syntaxErrors: sample(report.syntaxErrors),
    oversized: sample(report.oversized),
    unreadable: sample(report.unreadable),
    notUtf8: sample(report.notUtf8),
    ...(legacy.length === 0 ? {} : { legacySyntax: { ...sample(legacy.map((f) => f.path)), constructs: sortedKeys(constructs) } }),
  };
}

const sortedKeys = (record: Record<string, number>): Record<string, number> =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => cmp(a, b)));

const count = (n: number): string => n.toLocaleString("en-US");

const MIB = 1024 * 1024;
const sizeText = (bytes: number): string =>
  bytes % MIB === 0 ? `${count(bytes / MIB)} MiB` : bytes % 1024 === 0 ? `${count(bytes / 1024)} KiB` : `${count(bytes)} bytes`;

/** The one notice line for a pack's parse problems, e.g. `[php-parse] 3 of 1,204 files have syntax errors; 2 over 1 MiB not parsed`. */
export function parseIssuesNotice(packId: string, issues: PackParseIssues): string {
  const parts: string[] = [];
  const { syntaxErrors, oversized, unreadable, notUtf8 } = issues;
  if (syntaxErrors.count > 0) {
    parts.push(`${count(syntaxErrors.count)} of ${count(issues.files)} ${issues.files === 1 ? "file" : "files"} ${syntaxErrors.count === 1 ? "has" : "have"} syntax errors (facts read from the partial tree)`);
  }
  if (oversized.count > 0) parts.push(`${count(oversized.count)} over ${sizeText(issues.sizeLimitBytes)} not parsed`);
  if (unreadable.count > 0) parts.push(`${count(unreadable.count)} unreadable`);
  if (notUtf8.count > 0) parts.push(`${count(notUtf8.count)} not UTF-8 (parsed with replacement characters)`);
  const legacy = issues.legacySyntax;
  if (legacy !== undefined && legacy.count > 0) {
    const by = Object.entries(legacy.constructs).map(([construct, n]) => `${count(n)} ${construct}`).join(", ");
    parts.push(`${count(legacy.count)} use legacy syntax the grammar cannot parse (${by}), rewritten in place and parsed`);
  }
  const lead = syntaxErrors.count > 0 ? "" : `${count(issues.files)} ${issues.files === 1 ? "file" : "files"}: `;
  return `[${packId}-parse] ${lead}${parts.join("; ")}; listed in imports.json summary.parseIssues.`;
}

/** Packs whose files the imports phase analyzes, given the extensions it parses. */
export function packsFor(parseableExtensions: ReadonlySet<string>, packs: readonly KnownPack[] = KNOWN_PACKS): KnownPack[] {
  return packs.filter((pack) => [...pack.config.parseableExtensions].some((ext) => parseableExtensions.has(ext)));
}

/** True when `path` belongs to one of `packs`. */
export function isPackFile(path: string, packs: readonly { readonly config: LanguageConfig }[]): boolean {
  const ext = extname(path).toLowerCase();
  return packs.some((pack) => pack.config.parseableExtensions.has(ext));
}

/**
 * Report the packs the project lists (`sourcevision.packs`) that cannot be
 * used, whether or not the project has files of their language yet: one
 * notice per missing or refused pack, naming its `ndx sv pack add` command,
 * and one warning for all unknown ids. `reported` holds the packs that had
 * files, which {@link buildPackImportGraph} has already reported. A listed
 * pack changes nothing else about the analysis.
 */
export async function noticeListedPacks(
  listed: readonly string[],
  reported: ReadonlySet<string>,
  options: Pick<PackImportsOptions, "loader" | "warn"> & { /** Defaults to {@link INSTALLABLE_PACKS}. */ readonly installable?: readonly InstallablePack[] } = {},
): Promise<void> {
  const warn = options.warn ?? ((message: string) => console.warn(message));
  const installable = options.installable ?? INSTALLABLE_PACKS;
  const ids = [...new Set(listed)];
  const unknown = ids.filter((id) => !installable.some((p) => p.id === id));
  if (unknown.length > 0) {
    const known = installable.map((p) => p.id).join(", ");
    warn(`sourcevision.packs lists unknown pack${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}; known packs: ${known}.`);
  }
  for (const pack of installable) {
    if (!ids.includes(pack.id) || reported.has(pack.id)) continue;
    const load = await loadPack(pack, options.loader);
    const notice = load.status === "loaded" ? load.ignored : load.notice;
    if (notice) warn(`sourcevision.packs lists ${pack.id}: ${notice.reason}. ${notice.remedy ?? ""}`.trimEnd());
  }
}

/**
 * Hand every file of each pack's language to the pack and read its imports
 * facts into file-to-file edges and external packages. Packs with no files in
 * `files` are not loaded, so they never report anything.
 */
export async function buildPackImportGraph(
  files: Inventory["files"],
  targetDir: string,
  options: PackImportsOptions = {},
): Promise<PackImportGraph> {
  const edges: ImportEdge[] = [];
  const external = new Map<string, ExternalImport>();
  const degraded: string[] = [];
  const unparsed: string[] = [];
  const parseIssues: Record<string, PackParseIssues> = {};

  const warn = options.warn ?? ((message: string) => console.warn(message));
  /** One notice: what failed, what the language gets instead, how to fix it. */
  const degrade = (pack: KnownPack, notice: PackDegradation): void => {
    const name = pack.config.displayName;
    const fallback = options.fallbacks?.get(pack.id);
    const outcome = fallback ? `${name} imports come from ${fallback}` : `${name} files get inventory only`;
    warn(`${name}: ${notice.reason}; ${outcome}.${notice.remedy === undefined ? "" : ` ${notice.remedy}`}`);
    degraded.push(pack.id);
  };

  for (const pack of options.packs ?? KNOWN_PACKS) {
    const paths = files.filter((f) => isPackFile(f.path, [pack])).map((f) => f.path);
    if (paths.length === 0) continue;

    const load = await loadPack(pack, options.loader);
    if (load.status !== "loaded") {
      if (isSuggestedPack(pack, load, options.listed ?? [])) {
        options.suggest?.(pack.id);
        degraded.push(pack.id);
      } else {
        degrade(pack, load.notice);
      }
      continue;
    }
    if (load.ignored) warn(`${pack.config.displayName}: ${load.ignored.reason}. ${load.ignored.remedy ?? ""}`.trimEnd());
    // A pack that does not produce imports would read every file for no
    // edges, so degrade it before it runs and let a fallback parser run.
    if (!load.entry.produces.includes("imports")) {
      degrade(pack, { reason: 'the pack does not produce "imports"' });
      continue;
    }
    // The entry contract says a pack does not throw for its own failures, but a
    // resolver bug or a pack built against another contract can still reject;
    // that must cost only this language, as a missing pack does.
    const framework = options.framework ? frameworkKindsOf(load.entry) : [];
    const kinds: FactKind[] = ["imports", ...framework];
    let result: PackProjectResult;
    try {
      result = await load.entry.analyzeProject({ projectDir: targetDir, files: paths, kinds });
    } catch (error) {
      degrade(pack, {
        reason: `the pack failed (${error instanceof Error ? error.message : String(error)})`,
        remedy: `Reinstall it with \`${packInstallCommand(pack)}\`.`,
      });
      continue;
    }
    if (result.degraded) {
      degrade(pack, result.degraded);
      continue;
    }
    options.analysed?.(pack.id, load.entry.version);
    unparsed.push(...result.unparsed);
    for (const notice of result.notices ?? []) warn(notice);
    if (result.parse) {
      const issues = parseIssuesOf(result.parse);
      parseIssues[pack.id] = issues;
      if (issues.clean < issues.files || issues.legacySyntax !== undefined) warn(parseIssuesNotice(pack.id, issues));
    }
    if (framework.length > 0) options.framework?.(result.facts, framework);

    for (const { path, imports } of result.facts) {
      if (!imports) continue;
      for (const ref of imports.files) {
        edges.push({ from: path, to: ref.to, type: ref.typeOnly ? "type" : "static", symbols: [...ref.symbols] });
      }
      for (const ext of imports.external) {
        const existing = external.get(ext.package);
        if (existing) {
          existing.importedBy.push(path);
          existing.symbols = Array.from(new Set([...existing.symbols, ...ext.symbols]));
        } else {
          external.set(ext.package, { package: ext.package, importedBy: [path], symbols: [...ext.symbols] });
        }
      }
    }
  }

  return { edges, external: [...external.values()], degraded, unparsed, parseIssues };
}

/**
 * Ask each pack only for the {@link FRAMEWORK_FACT_KINDS} it produces: for a
 * phase that runs without the imports phase (`--phase`, `sv narrate`), which
 * otherwise collects these facts in its own call. A pack that cannot load is
 * passed over quietly, since its notice belongs to the imports phase; one that
 * degrades or fails while running gets one notice.
 */
export async function readPackFrameworkFacts(
  files: Inventory["files"],
  targetDir: string,
  options: Pick<PackImportsOptions, "packs" | "loader" | "warn"> = {},
): Promise<PackFrameworkFact[]> {
  const warn = options.warn ?? ((message: string) => console.warn(message));
  const facts: PackFrameworkFact[] = [];
  for (const pack of options.packs ?? KNOWN_PACKS) {
    const paths = files.filter((f) => isPackFile(f.path, [pack])).map((f) => f.path);
    if (paths.length === 0) continue;
    const load = await loadPack(pack, options.loader);
    if (load.status !== "loaded") continue;
    const kinds = frameworkKindsOf(load.entry);
    if (kinds.length === 0) continue;
    const name = pack.config.displayName;
    const skip = (notice: PackDegradation): void =>
      warn(`${name}: ${notice.reason}; ${name} routes and outbound calls are not recorded.${notice.remedy === undefined ? "" : ` ${notice.remedy}`}`);
    let result: PackProjectResult;
    try {
      result = await load.entry.analyzeProject({ projectDir: targetDir, files: paths, kinds });
    } catch (error) {
      skip({
        reason: `the pack failed (${error instanceof Error ? error.message : String(error)})`,
        remedy: `Reinstall it with \`${packInstallCommand(pack)}\`.`,
      });
      continue;
    }
    if (result.degraded) {
      skip(result.degraded);
      continue;
    }
    for (const notice of result.notices ?? []) warn(notice);
    facts.push(...packFrameworkFactsOf(result.facts, kinds));
  }
  return facts;
}
