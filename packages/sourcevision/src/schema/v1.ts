/** Sourcevision Schema v1 — all types for the .sourcevision/ output format */

export const SCHEMA_VERSION = "1.0.0";

// ── Fact files ──────────────────────────────────────────────────────────────

/**
 * The version every fact file under the analysis directory carries at its top
 * level. Optional on read, because analyses written before the field existed
 * leave it out; {@link WrittenFactFile} makes it required on write.
 */
export interface FactFile {
  schemaVersion?: string;
}

/** A fact file as written: `schemaVersion` always present. */
export type WrittenFactFile<T extends FactFile> = T & { schemaVersion: string };

// ── Manifest ────────────────────────────────────────────────────────────────

export type ModuleStatus = "pending" | "running" | "complete" | "error";

export interface ModuleInfo {
  status: ModuleStatus;
  startedAt?: string;
  completedAt?: string;
  error?: string;
  /** Number of chunks processed (for large codebases) */
  chunks?: number;
}

/** Calls, tokens and wall-clock for one LLM task class in one analyze run. */
export interface LLMClassUsage {
  /** Legacy per-class cache fields; read only when canonical counters are absent. */
  cacheCreationInputTokens?: number;
  cacheReadInputTokens?: number;
  /** Calls whose accounting is absent or incomplete. */
  unmeasuredCalls?: number;
  measuredCalls?: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Prompt-cache write tokens; present only when greater than 0. */
  cacheCreationTokens?: number;
  /** Prompt-cache read tokens; present only when greater than 0. */
  cacheReadTokens?: number;
  durationMs: number;
  vendor: string;
  model: string;
}

/**
 * What an analysis left in `.sourcevision/`, recorded so a later reader can
 * say what the next run changed.
 *
 * Each run overwrites the data files, so by the time anyone asks "what changed"
 * the previous state is gone. Keeping a second copy of `zones.json` per run
 * would be the obvious fix and the wrong one — it is megabytes, and every
 * question worth asking is about identity, not content. So this records only
 * what a diff needs: the counts, the zone ids, and one stable key per finding.
 * A run's line in `analyses.jsonl` is then enough to measure the next against,
 * with no new files and no LLM call.
 *
 * Absent on runs recorded before the field existed, and on a run whose zones
 * phase never wrote a file.
 */
export interface AnalysisOutcome {
  /** Files in the inventory. */
  files: number;
  /** Edges in the import graph. */
  importEdges: number;
  /** Every zone id in the partition, sub-zones included. */
  zoneIds: string[];
  /** Finding keys ({@link findingKey}) grouped by severity. */
  findings: Record<string, string[]>;
}

/**
 * What one `sv analyze` run cost, per phase and per LLM task class. The
 * aggregate `tokenUsage` bucket cannot say which model answered or how long
 * anything took; this can, which is what a decision to route a class
 * elsewhere has to be made on.
 */
export interface AnalysisRun {
  at: string;
  /**
   * `fast`: no LLM. `generative`: the enrichment prompts. `narrate`: the same,
   * forced by `--narrate`. `cascade`: deterministic facts plus Jev judgments,
   * generation only where a judgment was uncertain.
   */
  mode: "fast" | "generative" | "narrate" | "cascade" | "narration";
  durationMs: number;
  /** Phase name → wall-clock ms. */
  phases: Record<string, number>;
  llm: {
    byTaskClass: Record<string, LLMClassUsage>;
    judgmentCache?: { hits: number; misses: number };
    /**
     * What this run's LLM calls cost, in USD, priced per task class at the
     * model that actually answered it.
     *
     * Recorded here — by the tool that spent it — rather than recomputed by a
     * reader, because the rate table lives in `@n-dx/llm-client` and every
     * copy of it drifts. `ndx`'s run summary is an orchestration-tier script
     * that cannot import that table at all, so a cost it does not find here it
     * reports as unrecorded instead of guessing. Absent when no call was made,
     * and on manifests written before the field existed.
     */
    costUsd?: number;
  };
  /** This run's partition review, when a previous partition existed; `reused` says whether its zones were kept verbatim. */
  partition?: PartitionReview & { reused: boolean };
  /** What this run left in `.sourcevision/`, for the next run to be measured against. */
  outcome?: AnalysisOutcome;
  /**
   * Whether Jev's key resolved during the run and where from (`env`, `file`
   * or `helper`); never the key. A helper that failed during the run records
   * `available: false, source: null`. A helper the run never called is not
   * run to find out: `available: null`, unknown. Absent on manifests written
   * before it existed, which a reader also treats as unknown.
   */
  jev?: { available: boolean | null; source: "env" | "file" | "helper" | null };
  /** What the re-run judgments decided, when a previous run existed. */
  rerun?: RerunSummary;
}

/**
 * What `analyzers/rerun-judge.ts` decided this run: which changed zones needed
 * their narrative refreshed, and which previously-found findings still hold.
 *
 * Absent on a first analysis (nothing to re-judge) and on a run with no
 * judgment route, so a zero-filled block always means "judged, and nothing
 * moved" rather than "never asked".
 */
export interface RerunSummary {
  /** Zones whose hash changed and so were put to the refresh Noul. */
  zonesJudged: number;
  /** …of which were judged to need re-narrating. */
  refreshed: number;
  /** Previously-judged findings put to the still-holds Noul. */
  findingsJudged: number;
  /** …carried forward (at or above the hold threshold, or undecided). */
  carried: number;
  /** …dropped as resolved. */
  resolved: number;
  /** …carried with `confidence` lowered to the probability. */
  uncertain: number;
  /**
   * Zones kept without re-narrating on an undecided refresh Noul. Their
   * insights describe a zone that has moved somewhat: still the best
   * description available, but not freshly confirmed.
   */
  uncertainZones?: string[];
}

/** See `Manifest.narration`. */
export interface NarrationState {
  status: "pending" | "done" | "failed";
  /** Zone ids awaiting (or given) narration. */
  zones: string[];
  /** Zone ids whose generated names are still to be produced. */
  names?: string[];
  startedAt: string;
  finishedAt?: string;
  /** Detached narrator's pid while pending. */
  pid?: number;
  /** Path of the narrator's log, relative to the project root. */
  log?: string;
  reason?: string;
}

/**
 * Who a repository is, recorded on its analysis manifest.
 *
 * Read once by `util/git-remote.ts`; the iso export reads the same remote for
 * its source links, so the two cannot disagree about what it says. Every
 * remote field is nullable rather than optional: `null` says the analyser
 * looked and there was no remote, which an absent key cannot say.
 */
/** A language pack that ran in an analysis: its id (`php`) and its package version. */
export interface PackRun {
  id: string;
  version: string;
}

export interface RepoIdentity {
  /**
   * The repository's name: the last segment of the remote path when there is
   * a remote, and the analysed directory's own name when there is not.
   */
  name: string;
  /** The `origin` remote as configured, or `null` when there is none. */
  remoteUrl: string | null;
  /** Host serving the remote (`github.com`, `bitbucket.org`), or `null`. */
  remoteHost: string | null;
  /** Path on that host (`owner/repo`), or `null`. */
  remotePath: string | null;
  /**
   * Default branch, read locally from `origin/HEAD`. `null` when it is unset
   * — a fresh or `--single-branch` clone — because a guessed default branch
   * is worse than an absent one.
   */
  defaultBranch: string | null;
}

export interface Manifest {
  schemaVersion: string;
  toolVersion: string;
  analyzedAt: string;
  gitSha?: string;
  gitBranch?: string;
  /**
   * Content fingerprint of this analysis, covering `gitSha` and CONTEXT.md but
   * no timestamp — so it is identical across two analyses that found the same
   * thing. Consumers (`ndx work`'s context pipe, hench's warm-parent session
   * cache) compare it against the stamp on `.sourcevision/PRIMER.md` to tell a
   * current primer from a leftover one. Absent on manifests written before the
   * field existed; consumers fall back to the older `analyzedAt + gitSha` hash.
   */
  analysisFingerprint?: string;
  targetPath: string;
  /**
   * Who this repository is, independent of where it happens to sit on disk.
   *
   * `targetPath` is a local path, so two analyses cannot be told apart or
   * correlated once they leave their own directory — which is what cross-repo
   * work needs. Optional, because an analysis produced before this field
   * existed has none; `analyzers/manifest.ts` populates it on every run from
   * then on, including for a directory with no git remote.
   *
   * @see util/git-remote.ts — the one reader of the remote
   */
  repo?: RepoIdentity;
  /**
   * The language packs that loaded and ran in this analysis, each with its
   * package version, sorted by id. A pack that is installed but had no files,
   * or that degraded, is not listed; `[]` means none ran. Absent on
   * manifests written before the field existed.
   */
  packs?: PackRun[];
  modules: Record<string, ModuleInfo>;
  /** Aggregate token usage from the most recent analyze run. */
  tokenUsage?: AnalyzeTokenUsage;
  /** Per-phase and per-task-class cost of the most recent analyze run. */
  lastAnalysis?: AnalysisRun;
  /**
   * Narration the cascade deferred past the end of `analyze`: the escalated
   * zones the text model still has to describe. `pending` while the detached
   * `sv narrate` child runs (its log is at `log`); `done` once insights and
   * findings were merged into zones.json; `failed` with `reason` otherwise.
   */
  narration?: NarrationState;
  /** Whether per-zone output files were emitted to zones/ directory. */
  zoneOutputs?: boolean;
  /** Incorporated sub-analyses (nested .sourcevision/ directories). */
  children?: SubAnalysisRef[];
  /** True when this analysis is a workspace aggregation (not a single repo). */
  workspace?: boolean;
  /** Resolved primary language after detection (e.g. "typescript", "go"). */
  language?: string;
  /**
   * All detected languages, ordered primary-first.
   * In a mixed Go + TypeScript project this would be `["go", "typescript"]`
   * or `["typescript", "go"]` depending on which has more source files.
   * Single-language projects contain one element matching `language`.
   */
  languages?: string[];
}

/** Reference to an incorporated sub-analysis. */
export interface SubAnalysisRef {
  /** Unique identifier for this sub-analysis (derived from directory path). */
  id: string;
  /** Path prefix for all files in this sub-analysis (relative to root). */
  prefix: string;
  /** Path to the sub-analysis manifest.json (relative to root). */
  manifestPath: string;
}

// ── Zone Output ──────────────────────────────────────────────────────────────

/** Per-zone summary metadata written to zones/{id}/summary.json */
export interface ZoneSummary {
  id: string;
  name: string;
  description: string;
  files: string[];
  entryPoints: string[];
  cohesion: number;
  coupling: number;
  fileCount: number;
  lineCount: number;
  /** Computed architectural risk metrics (present when risk scoring is enabled). */
  riskMetrics?: ZoneRiskMetrics;
  /**
   * Indicates whether this zone is a detection artifact rather than a genuine
   * architectural unit. Mirrors Zone.detectionQuality.
   */
  detectionQuality?: "genuine" | "artifact" | "residual";
}

// ── Inventory ───────────────────────────────────────────────────────────────

export type FileRole =
  | "source"
  | "test"
  | "config"
  | "docs"
  | "generated"
  | "asset"
  | "build"
  | "other";

export interface FileEntry {
  path: string;
  size: number;
  language: string;
  lineCount: number;
  hash: string;
  role: FileRole;
  /** Free-form semantic label: "authentication", "routing", etc. */
  category: string;
  /** File mtime in epoch ms — used for incremental analysis caching */
  lastModified?: number;
  /**
   * Why this file is third-party code copied into the repository (not
   * installed by a package manager): `library <Name>` for a built-in
   * fingerprint, `config <glob>` or `cli <glob>` for a configured glob. Such a
   * file stays in the inventory and its import edges still resolve, but it is
   * left out of zones, classification, primary-language detection, readiness
   * evidence, the call graph and the migration totals. Absent for
   * first-party files.
   */
  thirdParty?: string;
  /**
   * The identical file this one copies, when its folder is a near-identical
   * copy of another folder in the same repository (`edit/x.php` →
   * `app/x.php`): counted once, in the source, and left out of the same
   * phases as third-party code. Set only on files identical to their
   * counterpart; the files where the copy diverged stay first-party.
   */
  mirrorOf?: string;
}

/** Third-party and mirrored files, counted apart from first-party code. */
export interface InventoryExcludedSummary {
  /** Files marked third-party. */
  files: number;
  /** Files per reason: {@link FileEntry.thirdParty}, or `<copy>/ mirrors <source>/`. */
  byReason: Record<string, number>;
}

export interface InventorySummary {
  totalFiles: number;
  totalLines: number;
  byLanguage: Record<string, number>;
  byRole: Partial<Record<FileRole, number>>;
  byCategory: Record<string, number>;
  /**
   * File extensions the walker saw but did not inventory because the
   * extension isn't recognized as program code (the `codeOnly` filter
   * rejected them), extension -> file count. Optional: absent when
   * `codeOnly` is disabled, when nothing was skipped, and in inventories
   * written before this field existed.
   */
  skippedExtensions?: Record<string, number>;
  /**
   * Subset of `byLanguage` keys whose files take part in import-graph and
   * zone analysis (JS/TS always, plus the project's detected primary
   * language's parseable extensions). Languages in `byLanguage` but absent
   * here were inventoried but not analysed. Optional: absent in
   * inventories written before this field existed.
   */
  analysedLanguages?: string[];
  /** Third-party files ({@link FileEntry.thirdParty}). Absent when there are none. */
  thirdParty?: InventoryExcludedSummary;
  /** Mirrored files ({@link FileEntry.mirrorOf}). Absent when there are none. */
  mirrored?: InventoryExcludedSummary;
}

export interface Inventory extends FactFile {
  files: FileEntry[];
  summary: InventorySummary;
}

// ── Imports ─────────────────────────────────────────────────────────────────

export type ImportType = "static" | "dynamic" | "require" | "reexport" | "type";

export interface ImportEdge {
  from: string;
  to: string;
  type: ImportType;
  symbols: string[];
  /**
   * Edge weight for community-detection. When set, Louvain uses this directly
   * instead of `symbols.length`. Lets a resolver express "this edge is heavy"
   * (e.g. a Swift file that references a target symbol 20 times) vs. a casual
   * one-line mention. Capped per-resolver to prevent a single hot edge from
   * dominating the zoning result.
   */
  weight?: number;
}

export interface ExternalImport {
  package: string;
  importedBy: string[];
  symbols: string[];
}

export interface CircularDependency {
  cycle: string[];
}

export interface ImportsSummary {
  totalEdges: number;
  totalExternal: number;
  circularCount: number;
  circulars: CircularDependency[];
  mostImported: Array<{ path: string; count: number }>;
  avgImportsPerFile: number;
  /**
   * Pack id → how that pack's files parsed, one entry for every pack that ran.
   * - Field absent: an analysis made before the field existed, or one in which
   *   no pack ran.
   * - Pack absent: that pack did not run (no files of its language, or missing
   *   or degraded).
   * - Zero counts and empty `examples`: the pack parsed every file cleanly.
   */
  parseIssues?: Record<string, PackParseIssues>;
}

/** One kind of parse problem: how many files, and the first paths in sort order. */
export interface ParseIssueSample {
  count: number;
  /** At most {@link MAX_PARSE_ISSUE_EXAMPLES} paths, sorted. */
  examples: string[];
}

/** How one language pack's files parsed. `notUtf8` overlaps `syntaxErrors`; the other kinds are exclusive. */
export interface PackParseIssues {
  /** Files of the language handed to the pack. */
  files: number;
  /** Files with none of the problems below. */
  clean: number;
  /** The parser's size limit in bytes. */
  sizeLimitBytes: number;
  /** Parsed with syntax errors; facts were still read from the partial tree. */
  syntaxErrors: ParseIssueSample;
  /** Over the size limit, so not parsed. */
  oversized: ParseIssueSample;
  /** Could not be read. */
  unreadable: ParseIssueSample;
  /** Not valid UTF-8; decoded with replacement characters and parsed. */
  notUtf8: ParseIssueSample;
  /**
   * Valid in an older version of the language but not in the grammar (PHP 5's
   * `$s{0}`): rewritten in place and parsed cleanly, so their facts are whole.
   * Never counted under `syntaxErrors`. `constructs` totals the rewrites by
   * construct. Absent when there are none.
   */
  legacySyntax?: ParseIssueSample & { constructs: Record<string, number> };
}

/** How many example paths {@link ParseIssueSample} keeps. */
export const MAX_PARSE_ISSUE_EXAMPLES = 50;

export interface Imports extends FactFile {
  edges: ImportEdge[];
  external: ExternalImport[];
  summary: ImportsSummary;
}

// ── Findings ─────────────────────────────────────────────────────────────────

export type FindingType = "observation" | "pattern" | "relationship" | "anti-pattern" | "suggestion" | "move-file";

/**
 * Category distinguishes what kind of issue a finding describes. `tests` is
 * written only by the tests map (`analyzers/tests-findings.ts`); an LLM pass
 * never assigns it ({@link LlmFindingCategory}).
 */
export type FindingCategory = "structural" | "code" | "documentation" | "tests";

/** The categories an LLM pass or the judge may assign. */
export type LlmFindingCategory = Exclude<FindingCategory, "tests">;

/**
 * Concrete code anchor for a finding — file:line(:symbol) coordinates that
 * point at the evidence the finding is making a claim about. Findings without
 * anchors are unverified hypotheses; consumers should mark or filter them.
 */
export interface FindingAnchor {
  /** Project-relative file path. */
  file: string;
  /** Inclusive [start, end] line range (1-indexed). */
  lineRange?: [number, number];
  /** Optional symbol identifier (function/class/type name) within the file. */
  symbol?: string;
}

export interface Finding {
  type: FindingType;
  /** Which pass produced this finding */
  pass: number;
  /** "global" or a zone ID */
  scope: string;
  text: string;
  severity?: "info" | "warning" | "critical";
  /** Related zone IDs or file paths */
  related?: string[];
  /** Category: structural (zone boundary opinions), code (real bugs/duplication), documentation (naming/conventions), tests (the tests map's gaps and redundancy) */
  category?: FindingCategory;
  /**
   * Concrete anchors (file/line/symbol) supporting this finding. Empty or
   * absent ⇒ the finding is an unverified hypothesis. The finding pipeline
   * may drop or annotate such findings depending on configured strictness.
   */
  anchors?: FindingAnchor[];
  /**
   * Confidence in the finding itself (0–1). Distinct from zone.confidence —
   * a low-confidence finding may originate from a high-confidence zone but
   * still be speculative.
   */
  confidence?: number;
}

/** Reason a file-move is recommended. */
export type MoveFileReason = "zone-pin-override" | "import-neighbor-majority" | "directory-consolidation" | "zone-judgment";

/**
 * Concrete file-move recommendation with predicted metric impact.
 *
 * Emitted when a file's physical location diverges from its architectural
 * zone membership — either because a zone pin overrides Louvain placement,
 * or because a file's import neighbors are predominantly in another directory.
 */
export interface MoveFileFinding extends Finding {
  type: "move-file";
  /** Current file path (relative to project root). */
  from: string;
  /** Recommended destination directory. */
  to: string;
  /** Why this move is recommended. */
  moveReason: MoveFileReason;
  /** Number of cross-zone edges this move would eliminate. */
  predictedImpact: number;
}

// ── Zones ───────────────────────────────────────────────────────────────────

export interface Zone {
  id: string;
  name: string;
  description: string;
  files: string[];
  entryPoints: string[];
  /** 0–1 score: how tightly related the files within this zone are */
  cohesion: number;
  /** 0–1 score: how much this zone depends on other zones */
  coupling: number;
  /** Actionable insights about this zone (structural + AI-generated) */
  insights?: string[];
  /** Hash of this zone's file list for incremental enrichment */
  structureHash?: string;
  /**
   * Hash of this zone's files' leading doc comments, over the same sample the
   * judgments see. Lets a re-run tell a comment edit from a code edit without
   * storing the comments themselves: the content hash says *something*
   * changed, this says whether what the files claim to do changed with it.
   */
  headerHash?: string;
  /** Token usage from per-zone enrichment */
  tokenUsage?: ZoneTokenUsage;
  /** ID of the sub-analysis this zone came from (if promoted from a child). */
  childId?: string;
  /** Nesting depth: 0 = root analysis, 1+ = from sub-analysis. */
  depth?: number;
  /** Sub-zones from recursive subdivision of large zones. */
  subZones?: Zone[];
  /** Ids this zone was known by in earlier runs; resolved as aliases (pins, `get_zone`). */
  previousIds?: string[];
  /** Cross-zone import edges within this zone's sub-zones. */
  subCrossings?: ZoneCrossing[];
  /** Computed architectural risk metrics (deterministic, from cohesion/coupling). */
  riskMetrics?: ZoneRiskMetrics;
  /**
   * Indicates whether this zone is a detection artifact rather than a genuine
   * architectural unit. Artifact zones arise from residual Louvain community
   * detection when most files have been pinned elsewhere. Dashboards and CI
   * gates should filter or annotate artifact zones to prevent misleading
   * cohesion/coupling scores from influencing architectural decisions.
   */
  detectionQuality?: "genuine" | "artifact" | "residual";
  /**
   * What evidence backed this zone's membership. A zone derived from a strong
   * import graph (`imports`) is far more trustworthy than one assembled from
   * file-tree proximity (`proximity`) when no imports were resolvable —
   * downstream consumers (LLM prompt, dashboards, CI) MUST gate or annotate
   * findings derived from proximity-only zones.
   */
  evidenceSources?: ZoneEvidenceSource[];
  /**
   * Overall confidence in this zone (0–1). Combines cohesion with evidence
   * source quality: proximity-only zones cap at ~0.3 regardless of cohesion,
   * since cohesion is meaningless without real edges.
   */
  confidence?: number;
}

/** Where this zone's membership evidence came from. */
export type ZoneEvidenceSource = "imports" | "proximity" | "declared" | "pinned";

// ── Risk Metrics ────────────────────────────────────────────────────────────

/** Risk classification level for architectural governance. */
export type RiskLevel = "healthy" | "at-risk" | "critical" | "catastrophic";

/**
 * Architectural risk metrics computed from zone cohesion and coupling.
 *
 * Governance threshold: cohesion < 0.4 AND coupling > 0.6 triggers
 * mandatory refactoring. Catastrophic: cohesion < 0.3 AND coupling > 0.7.
 */
export interface ZoneRiskMetrics {
  /** Zone cohesion (0–1, higher = more cohesive). */
  cohesion: number;
  /** Zone coupling (0–1, higher = more coupled). */
  coupling: number;
  /** Normalized risk score (0–1, 0 = healthy, 1 = worst). */
  riskScore: number;
  /** Risk classification: healthy | at-risk | critical | catastrophic. */
  riskLevel: RiskLevel;
  /** Whether the zone fails the governance threshold (cohesion < 0.4 AND coupling > 0.6). */
  failsThreshold: boolean;
  /**
   * Human-provided justification for why the current risk level is acceptable.
   * When present, the zone is still reported but findings are downgraded to
   * informational rather than actionable warnings.
   */
  riskJustification?: string;
}

/**
 * Configuration entry for a zone risk justification.
 * Stored in .n-dx.json under `sourcevision.riskJustifications`.
 */
export interface RiskJustificationEntry {
  /** Zone ID (e.g., "packages-rex:unit-core"). */
  zone: string;
  /** Human-readable explanation of why the risk level is acceptable. */
  reason: string;
}

/** Token usage tracked per zone during per-zone enrichment */
export interface ZoneTokenUsage {
  calls: number;
  input: number;
  output: number;
}

/**
 * Which signal produced a cross-repo crossing.
 *
 * `npm` — an external import resolved to a sibling member's package name.
 * `http` — an outbound http/grpc call resolved to a sibling member that serves
 * the route, or that declares the base URL the call's env var names.
 * `infra` — two members reference the same infrastructure resource.
 *
 * Only cross-repo edges carry one. An intra-repo crossing comes from the
 * import graph Louvain partitioned, which is not one of these signals and
 * would be mislabelled by any of them.
 */
export type CrossingSource = "npm" | "http" | "infra";

export interface ZoneCrossing {
  from: string;
  to: string;
  /** Zone ID of the source file */
  fromZone: string;
  /** Zone ID of the target file */
  toZone: string;
  /**
   * What produced this edge. Present on cross-repo crossings only; absent on
   * the intra-repo crossings Louvain derives from the import graph.
   */
  source?: CrossingSource;
  /**
   * Why this edge was drawn, naming both sides. A sentence, not a code — the
   * reader of a cross-repo graph has no other way to judge an edge that no
   * import supports.
   */
  evidence?: string;
}

export interface Zones extends FactFile {
  zones: Zone[];
  crossings: ZoneCrossing[];
  unzoned: string[];
  /** Cross-zone architectural insights (structural + AI-generated) */
  insights?: string[];
  /** Structured findings from analysis passes */
  findings?: Finding[];
  /** Number of AI enrichment passes completed */
  enrichmentPass?: number;
  /**
   * How the enrichment was produced. `cascade` is one judged pass that yields
   * every finding kind the generative passes 2–4 add one at a time, so
   * consumers gating on the pass number treat a cascade pass as complete.
   */
  enrichmentMode?: "cascade" | "generative";
  /** Number of meta-evaluation passes completed (pass 5+) */
  metaEvaluationCount?: number;
  /** Hash of structural zone groupings for change detection */
  structureHash?: string;
  /**
   * Partition-independent fingerprint of analysis inputs (sorted file
   * path+hash pairs plus zone config). When this matches the previous run,
   * the prior zone partition is reused instead of re-running non-deterministic
   * Louvain, which would otherwise reset enrichmentPass on every no-op run.
   */
  inputFingerprint?: string;
  /** Per-zone content hashes for detecting code changes within stable zones */
  zoneContentHashes?: Record<string, string>;
  /** Records the last pass reset: { from: previousPass, to: currentPass } */
  lastReset?: { from: number; to: number };
  /** Zone stability metrics compared to the previous analysis run. */
  stability?: ZoneStability;
  /** Whether the previous partition was judged fit to reuse (see `analyzers/partition-review.ts`). */
  partitionReview?: PartitionReview;
  /** `ZONE_ALGORITHM_VERSION` that produced this partition; a different version is not reused or used as a seed. */
  algorithmVersion?: number;
  /** The level above zones: 4–10 groups of top-level zones (see `analyzers/zone-areas.ts`). */
  areas?: ZoneArea[];
}

/** A group of top-level zones: the first level of the project map. */
export interface ZoneArea {
  id: string;
  name: string;
  /** Top-level zone ids in this area. */
  zones: string[];
  /** Total files across the area's zones. */
  files: number;
  /**
   * Where the name came from. `template` names (joined member names, a
   * directory) are candidates for a judged or generated name; the others are
   * already specific.
   */
  nameSource?: "package" | "route" | "member" | "template" | "judged" | "generated" | "support" | "tests";
}

/** Deterministic signals of how fragmented a zone partition is. */
export interface PartitionHealth {
  zones: number;
  /** Zones holding two files or fewer. */
  smallZones: number;
  smallShare: number;
  /** Zone ids ending in a numeric suffix (`routes-7`). */
  numericIds: number;
  /** Largest zone's share of all zoned files. */
  largestShare: number;
  verdict: "healthy" | "borderline" | "fragmented";
  reasons?: string[];
}

/** The partition review recorded with the zones it produced. */
export interface PartitionReview {
  /** `inputFingerprint` the review was made for. */
  fingerprint: string;
  /**
   * Health of the partition that was reviewed: the previous one, or — when
   * `initial` — the one this run produced, there being no previous one.
   */
  health: PartitionHealth;
  /** True when there was no previous partition to review (first run, or a zone algorithm change). */
  initial?: boolean;
  /** True when the reviewed partition was discarded and re-derived without stability bias. */
  rejected: boolean;
  /** Jev's probability that the map is sensible, when it was asked. */
  mapProbability?: number;
  /** Health of the partition this run produced, when it re-partitioned. */
  after?: PartitionHealth;
}

/** Zone stability metrics: how much the zone topology changed between runs. */
export interface ZoneStability {
  /** Fraction of files that kept the same zone ID (0–1). */
  fileRetention: number;
  /** Number of zones that persisted from the previous run. */
  persistedZones: number;
  /** Number of new zones not present in the previous run. */
  newZones: number;
  /** Number of previous zones that disappeared. */
  removedZones: number;
  /** Files that moved between zones: [file, fromZone, toZone]. */
  reassignedFiles: [string, string, string][];
}

// ── Token Usage ─────────────────────────────────────────────────────────────

/** Token usage from a single Claude API call. */
export interface TokenUsage {
  input: number;
  output: number;
  cacheCreationInput?: number;
  cacheReadInput?: number;
}

/** Aggregated token usage across one or more LLM calls. */
export interface AnalyzeTokenUsage {
  /** Measurement completeness, separate from model price attribution. Absent on legacy manifests. */
  diagnosticStatus?: "complete" | "partial" | "unavailable";
  /** Number of LLM calls made. */
  calls: number;
  /** Total input tokens across all calls. */
  inputTokens: number;
  /** Total output tokens across all calls. */
  outputTokens: number;
  /** LLM vendor used for this run ("claude" | "codex" | "unknown"). */
  vendor?: string;
  /** Resolved model used for this run (including fallback defaults). */
  model?: string;
  /** Total cache creation input tokens (if any). */
  cacheCreationInputTokens?: number;
  /** Total cache read input tokens (if any). */
  cacheReadInputTokens?: number;
}

// ── Components ──────────────────────────────────────────────────────────────

export type ComponentKind = "function" | "arrow" | "class" | "forwardRef";

export interface ComponentDefinition {
  file: string;
  name: string;
  kind: ComponentKind;
  line: number;
  isDefaultExport: boolean;
  conventionExports: string[];
}

export interface ComponentUsageEdge {
  from: string;
  to: string;
  componentName: string;
  usageCount: number;
}

export type RouteExportKind =
  | "loader"
  | "action"
  | "default"
  | "meta"
  | "links"
  | "headers"
  | "ErrorBoundary"
  | "shouldRevalidate"
  | "handle"
  | "HydrateFallback";

export interface RouteModule {
  file: string;
  routePattern: string | null;
  exports: RouteExportKind[];
  parentLayout: string | null;
  isLayout: boolean;
  isIndex: boolean;
}

export interface RouteTreeNode {
  file: string;
  routePattern: string;
  children: RouteTreeNode[];
}

// ── Server-side API routes ──────────────────────────────────────────────────

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS" | "HEAD";

export interface ServerRoute {
  /** File that defines this route handler */
  file: string;
  /** HTTP method */
  method: HttpMethod;
  /** Full route path (e.g., "/api/rex/prd") */
  path: string;
  /** Handler function name, if identifiable */
  handler?: string;
  /**
   * Where a language pack found the route when not in the handler file's
   * code: a convention (`docroot public`) or a config line (`public/.htaccess:3`)
   */
  source?: string;
}

export interface ServerRouteGroup {
  /** File that defines these routes */
  file: string;
  /** Common path prefix (e.g., "/api/rex/") */
  prefix: string;
  /** Handler function name */
  handler?: string;
  /** Individual routes in this group */
  routes: ServerRoute[];
}

export interface ComponentsSummary {
  totalComponents: number;
  totalRouteModules: number;
  totalUsageEdges: number;
  totalServerRoutes: number;
  routeConventions: Partial<Record<RouteExportKind, number>>;
  mostUsedComponents: Array<{ name: string; file: string; usageCount: number }>;
  layoutDepth: number;
}

export interface Components extends FactFile {
  components: ComponentDefinition[];
  usageEdges: ComponentUsageEdge[];
  routeModules: RouteModule[];
  routeTree: RouteTreeNode[];
  serverRoutes: ServerRouteGroup[];
  summary: ComponentsSummary;
}

// ── Call Graph ──────────────────────────────────────────────────────────────

export type CallType = "direct" | "method" | "property-chain" | "computed";

/** A function or method definition that can be a caller or callee. */
export interface FunctionNode {
  /** File path (relative to project root) */
  file: string;
  /** Function or method name. Anonymous functions use "<anonymous>". */
  name: string;
  /** Line number of the definition */
  line: number;
  /** Column number of the definition */
  column: number;
  /** Fully qualified name including class/object context: "MyClass.method", "utils.helper" */
  qualifiedName: string;
  /** Whether this function is exported from its module */
  isExported: boolean;
}

/** A call edge from one function to another. */
export interface CallEdge {
  /** File containing the caller */
  callerFile: string;
  /** Qualified name of the calling function */
  caller: string;
  /** File containing the callee (null if external/unresolved) */
  calleeFile: string | null;
  /** Qualified name of the called function */
  callee: string;
  /** How the call was made */
  type: CallType;
  /** Line number of the call site */
  line: number;
  /** Column number of the call site */
  column: number;
}

export interface CallGraphSummary {
  /** Total number of function/method definitions found */
  totalFunctions: number;
  /** Total number of call edges */
  totalCalls: number;
  /** Number of files with call relationships */
  filesWithCalls: number;
  /** Functions with the most callers (most depended-on) */
  mostCalled: Array<{ qualifiedName: string; file: string; callerCount: number }>;
  /** Functions with the most callees (most complex/orchestrating) */
  mostCalling: Array<{ qualifiedName: string; file: string; calleeCount: number }>;
  /** Number of call cycles detected */
  cycleCount: number;
}

export interface CallGraph extends FactFile {
  /** All function/method definitions discovered */
  functions: FunctionNode[];
  /** All call edges between functions */
  edges: CallEdge[];
  /** Summary statistics */
  summary: CallGraphSummary;
}

// ── Next Steps ──────────────────────────────────────────────────────────────

export interface NextStep {
  priority: "high" | "medium" | "low";
  title: string;
  description: string;
  category: "refactor" | "fix" | "extract" | "test" | "docs";
  relatedFindings: number[];
  scope: string;
}

// ── Classifications ─────────────────────────────────────────────────────────

export interface ArchetypeSignal {
  kind: "path" | "import" | "export" | "filename" | "directory";
  pattern: string;
  weight: number;
  /** When set, this signal only fires for projects whose detected language is in the list. */
  languages?: string[];
}

export interface ArchetypeDefinition {
  id: string;
  name: string;
  description: string;
  signals: ArchetypeSignal[];
  analysisHints?: Record<string, string>;
}

export interface ClassificationEvidence {
  archetypeId: string;
  /** `pack`: a language pack read it from the file's content (a PHP script a crontab runs), `detail` saying what. */
  signalKind: ArchetypeSignal["kind"] | "pack";
  detail: string;
  weight: number;
  /** `pack` evidence for a file a cron job runs: the job's schedule and where it is written. */
  schedule?: CronSchedule;
}

/** A cron job's schedule as the crontab spells it (`*\/5 * * * *`, `@daily`), with the crontab's path and 1-based line. */
export interface CronSchedule {
  expression: string;
  file: string;
  line: number;
}

export interface FileClassification {
  path: string;
  archetype: string | null;
  secondaryArchetypes?: string[];
  confidence: number;
  source: "algorithmic" | "llm" | "user-override";
  evidence?: ClassificationEvidence[];
}

export interface ClassificationsSummary {
  totalClassified: number;
  totalUnclassified: number;
  byArchetype: Record<string, number>;
  bySource: Record<string, number>;
}

export interface Classifications extends FactFile {
  archetypes: ArchetypeDefinition[];
  files: FileClassification[];
  summary: ClassificationsSummary;
}

// ── Branch Work Records ─────────────────────────────────────────────────────

/** Significance of changes introduced by a completed work item. */
export type ChangeSignificance = "patch" | "minor" | "major";

/** Reference to an ancestor in the PRD hierarchy (within a branch work record). */
export interface BranchWorkParentRef {
  id: string;
  title: string;
  level: string;
}

/**
 * A completed work item persisted in a branch work record.
 *
 * Extends the collector's BranchWorkItem with optional classification
 * metadata (change significance, breaking change flag).
 */
export interface BranchWorkRecordItem {
  /** Unique PRD item ID. */
  id: string;
  /** Human-readable title. */
  title: string;
  /** PRD hierarchy level: "epic" | "feature" | "task" | "subtask". */
  level: string;
  /** ISO timestamp when the item was marked completed. */
  completedAt: string;
  /** Ancestor chain from root to parent (excludes the item itself). */
  parentChain: BranchWorkParentRef[];
  /** PRD priority (e.g. "high", "medium", "low"). */
  priority?: string;
  /** Free-form tags from the PRD item. */
  tags?: string[];
  /** PRD item description. */
  description?: string;
  /** PRD acceptance criteria. */
  acceptanceCriteria?: string[];
  /** Significance of the change this item represents. */
  changeSignificance?: ChangeSignificance;
  /** Whether this item introduces a breaking change. */
  breakingChange?: boolean;
}

/** Per-epic summary of completed items in a branch work record. */
export interface BranchWorkEpicSummary {
  id: string;
  title: string;
  completedCount: number;
}

/** Optional record-level metadata. */
export interface BranchWorkRecordMetadata {
  /** Total number of completed items across the branch. */
  totalCompletedCount?: number;
  /** Git SHA at the time the record was created/updated. */
  gitSha?: string;
  /** Arbitrary extension fields. */
  [key: string]: unknown;
}

/**
 * Persistent branch work record — the system of record for completed
 * PRD items on a specific branch.
 *
 * Stored at `.sourcevision/branch-work-{sanitized-branch}.json`.
 */
export interface BranchWorkRecord {
  /** Schema version for forward compatibility. */
  schemaVersion: string;
  /** Branch this record tracks. */
  branch: string;
  /** Base branch used to compute the diff. */
  baseBranch: string;
  /** ISO timestamp when the record was first created. */
  createdAt: string;
  /** ISO timestamp of the most recent update. */
  updatedAt: string;
  /** Completed work items attributed to this branch. */
  items: BranchWorkRecordItem[];
  /** Per-epic aggregation of completed items. */
  epicSummaries: BranchWorkEpicSummary[];
  /** Optional record-level metadata. */
  metadata?: BranchWorkRecordMetadata;
}

// ── Workspace ────────────────────────────────────────────────────────────────

/** Workspace member configuration (stored in .n-dx.json). */
export interface WorkspaceMember {
  /** Path to the member directory, relative to workspace root; one resolving outside it is refused. */
  path: string;
  /** Display name and zone prefix. Defaults to directory basename. */
  name?: string;
  /**
   * The base URL this member serves on, as other members reach it
   * (`https://orders-api.internal:8080`).
   *
   * Declared rather than detected because nothing in a repository states the
   * address it is deployed at. It is what lifts an http crossing from a guess
   * about naming to a statement a person made: an outbound call to this host
   * resolves to this member outright, and a caller's `ORDERS_API_URL` resolves
   * to it when the variable's words are the host's words.
   */
  baseUrl?: string;
}

/** Workspace configuration block in .n-dx.json. */
export interface WorkspaceConfig {
  members: WorkspaceMember[];
}

// ── Union type for all output modules ───────────────────────────────────────

export interface SourcevisionOutput {
  manifest: Manifest;
  inventory: Inventory;
  imports: Imports;
  classifications?: Classifications;
  zones: Zones;
  components?: Components;
  callGraph?: CallGraph;
  projectProfile?: ProjectProfile;
}

// ── Project profile ─────────────────────────────────────────────────────────
//
// First-class project shape detected once during analyze and consumed by every
// downstream layer (findings prompt, CONTEXT.md, dashboards). Captures facts
// the LLM cannot reliably infer from a file inventory alone: which frameworks
// are in use, what release plumbing already exists, where builds and CI live.
// Findings that contradict the profile (e.g. recommending a VERSION file when
// releasePlease is true) are filtered before they reach the user.

export interface ProjectProfile {
  schemaVersion: string;
  /**
   * Absolute project root. In-memory consumers (LLM prompt builders, finding
   * filters) use this to resolve project-relative file paths for content
   * probes (header excerpts, snippet anchors). Not persisted: stripped when
   * the profile is serialized to `.sourcevision/project-profile.json` so the
   * on-disk artifact stays portable across machines.
   */
  projectDir?: string;
  /** Resolved primary language (lowercase, e.g. "typescript", "swift"). */
  primaryLanguage: string;
  /** All detected languages, primary-first. */
  languages: string[];
  /**
   * Detected frameworks/runtime ecosystems. Examples: "swiftui", "appkit",
   * "react", "preact", "nextjs", "express", "rails", "django", "fastify".
   * Used by the finding prompt to suppress idiomatically-wrong recommendations.
   */
  frameworks: string[];
  /** Detected release/version-management infrastructure. */
  releaseInfrastructure: ReleaseInfrastructure[];
  /** Detected build entry points (Makefile, build.sh, Package.swift, etc.). */
  buildSurfaces: ProjectSurface[];
  /** Detected CI surfaces (GitHub Actions, GitLab CI, Bitbucket Pipelines). */
  ciSurfaces: ProjectSurface[];
  /** Quality of the import graph that backed zone detection. */
  importGraphQuality: "rich" | "sparse" | "absent";
  /** File-based routing roots (see `analyzers/route-convention.ts`); absent when none. */
  routeConventions?: Array<{ framework: "react-router" | "nextjs" | "sveltekit"; root: string }>;
}

/** A release-versioning system detected in the repo. */
export interface ReleaseInfrastructure {
  /** Kind of release tooling. */
  kind:
    | "release-please"
    | "changesets"
    | "package.json"
    | "cargo"
    | "pyproject"
    | "git-tag"
    | "version-file";
  /** Project-relative path that proves this kind is in use. */
  evidence: string;
}

/** A build or CI surface detected in the repo. */
export interface ProjectSurface {
  /** Project-relative path. */
  path: string;
  /** What this surface is (free-form label, e.g. "Makefile", "GitHub Actions"). */
  kind: string;
}

// ── Detection confidence ────────────────────────────────────────────────────

/**
 * How firmly a detection is believed.
 *
 * `certain` — the artifact states it outright (a `test` script in
 * `package.json`, a job named in a workflow file, a direct `fetch()` call).
 * `likely` — a strong conventional signal (a migrations directory beside a
 * known ORM config, a client reached through a one-hop alias).
 * `inferred` — read from indirect evidence (a deploy step guessed from the
 * arguments of a shell command, a call behind a dynamic member access).
 *
 * Deliberately three words rather than a 0–1 number. The numeric sites in this
 * schema (`FileClassification`, `Zone`, `Finding`) are scores a model
 * produced; this is a detector saying how direct the evidence was, and a
 * detector has no basis for the precision a number implies.
 *
 * Shared vocabulary, not a shared dependency: `SdlcEvidence` and
 * `OutboundDependency` both grade their own detections with it and have
 * nothing else in common. One definition, so the two cannot drift.
 */
export type Confidence = "certain" | "likely" | "inferred";

// ── Infrastructure ──────────────────────────────────────────────────────────
// What the import graph structurally cannot show: runtime infrastructure (a
// queue, bucket, cache or database has no import signature) and injection
// seams (where the import points one way and the runtime call points the
// other). Discovered at analyze time by `analyzers/infrastructure.ts` and
// written to `infrastructure.json`.

/** A runtime control-flow edge that inverts, or has no, import. */
export interface InfraSeam {
  /** Zone id, or a file path that resolves to one. */
  from: string;
  /** Zone id, or a file path that resolves to one. */
  to: string;
  /** The callbacks or events crossing the seam. */
  callbacks?: string[];
  /** Why this seam exists. */
  note?: string;
}

/** One piece of runtime infrastructure, declared or discovered from IaC. */
export interface InfraResource {
  id: string;
  name: string;
  /** Coarse category: bucket, queue, topic, database, cache, stream, scheduler, secrets, compute. */
  kind: string;
  /** `"config"` when a person declared it, otherwise the IaC file that did. */
  origin: string;
  note?: string;
  /**
   * Name literals to match against source when attributing the resource to
   * zones — the IaC local name plus any `name`-ish attribute.
   */
  literals?: string[];
  /** The `literals` a `name`-ish attribute gave: deployed names, never the local label. */
  deployedNames?: string[];
  // The fields below come from the Terraform model, and only when
  // @n-dx/lang-terraform is installed (`analyzers/terraform-infrastructure.ts`).
  // Each is present only when the model supplied a value. Strings are as
  // written in the Terraform, never normalised.
  /** Module call path that declares the resource, e.g. `module.db`; absent in a root module. */
  module?: string;
  /** Provider local name, and the `required_providers` version constraint as written. */
  provider?: { name: string; version?: string };
  /**
   * Ids (`infra:<type>.<name>`) of the resources it references that
   * `infrastructure.json` lists from the same module directory; sorted.
   */
  references?: string[];
  /** Audit settings the resource writes, as written (`postgres`, `var.engine_version`). */
  attributes?: {
    engine?: string;
    engineVersion?: string;
    runtime?: string;
    image?: string;
    clusterVersion?: string;
  };
}

/**
 * One attribution of a resource to code.
 *
 * Kept apart from the resource rather than stored on it: a use is a claim
 * about the relationship, not a property of the thing, and `evidence` says
 * how firmly it was established.
 */
export interface InfraLink {
  resourceId: string;
  /** A zone id or a project-relative path. Config declarations may use either. */
  target: string;
  /**
   * `config` — a person declared this use.
   * `name-literal` — source mentions the resource by name. A string match, not
   * a resolution: weaker than an import edge, and consumers say so.
   */
  evidence: "config" | "name-literal";
}

/** `infrastructure.json` — the full discovery for one analysis. */
export interface InfrastructureData extends FactFile {
  resources: InfraResource[];
  seams: InfraSeam[];
  links: InfraLink[];
  /** True when IaC files were found, whether or not anything was linked. */
  sawIaC: boolean;
}

// ── SDLC readiness profile ──────────────────────────────────────────────────
// Evidence-based CI/CD maturity: what this repository can actually do, each
// claim tied to the file that proves it. Written to `sdlc-profile.json` by the
// analyzer and read by the readiness scorecard.
//
// The load-bearing rule is that nothing is asserted without proof. Every
// detection carries a non-empty `evidence` list, and `SdlcEvidenceList` is a
// non-empty tuple type rather than a plain array, so an evidence-free
// detection does not compile — the rule is enforced by the type, not by a
// convention a later analyzer can forget.

/** One artifact that proves a detection. */
export interface SdlcEvidence {
  /**
   * What sort of proof this is — `manifest-script`, `workflow-job`,
   * `file-present`, `dockerfile-stage`, `config-key`, and so on. Free-form so
   * the analyzer can name the signal precisely; the scorecard reads
   * `confidence`, not this.
   */
  kind: string;
  /** Project-relative path to the file that carries the proof. */
  path: string;
  /** 1-indexed line within `path`, when the proof is a specific line. */
  line?: number;
  /** The proving text, trimmed. Kept short — a line, not a file. */
  excerpt?: string;
  confidence: Confidence;
}

/**
 * A detection's proof: at least one piece of evidence.
 *
 * A tuple with a required first element, so `evidence: []` is a type error.
 * This is the one place the "nothing without proof" rule is enforced; every
 * detection below spells its evidence with this type.
 */
export type SdlcEvidenceList = [SdlcEvidence, ...SdlcEvidence[]];

/** Everything in the profile is a claim with its proof attached. */
export interface SdlcDetection {
  evidence: SdlcEvidenceList;
}

/**
 * The six command kinds modelled uniformly.
 *
 * Deliberately a closed set: the point of this section is that one consumer
 * can ask "how do I run the tests here" and get an answer in a fixed shape.
 */
export type SdlcCommandKind = "test" | "lint" | "typecheck" | "build" | "deploy" | "migrate";

/**
 * One runnable command the repository declares.
 *
 * This section is the one with a life beyond readiness scoring.
 * `analyzers/test-command-resolver.ts`, rex's `.rex/config.json` `test` key and
 * `readme-generator.js`'s `detectCommands` each discover commands their own
 * way today; this is the shape meant to replace all three later. It is not
 * wired to them here — adopting it is its own change.
 *
 * The manifest or file a command came from is `evidence[0].path`; there is no
 * second field holding it, so the two can never disagree.
 */
export interface SdlcCommand extends SdlcDetection {
  kind: SdlcCommandKind;
  /** The command line as declared, e.g. `pnpm test` or `make build`. */
  command: string;
  /**
   * Directory the command must run in, project-relative, when it is not the
   * project root. A workspace package's own test script sets this.
   */
  cwd?: string;
  /**
   * The runner the command goes through — `npm`, `pnpm`, `make`, `cargo`,
   * `gradle`. Lets a consumer decide whether it can invoke the command without
   * parsing it.
   */
  runner?: string;
}

/** A test framework in use, and how broadly. */
export interface SdlcTestFramework extends SdlcDetection {
  /** Lowercase framework name: `vitest`, `jest`, `pytest`, `go-test`, `xctest`. */
  name: string;
  /** Project-relative roots the tests of this framework live under. */
  roots?: string[];
}

/** A category of test the repository runs. */
export interface SdlcTestSuite extends SdlcDetection {
  kind: "unit" | "integration" | "e2e" | "contract" | "performance" | "smoke";
  /** Number of test files found for this suite, when counted. */
  fileCount?: number;
}

/** Coverage measurement, if any is configured. */
export interface SdlcCoverage extends SdlcDetection {
  /** The tool producing coverage, e.g. `c8`, `istanbul`, `coverage.py`. */
  tool: string;
  /** A configured minimum, as a percentage, when one is enforced. */
  threshold?: number;
  /** Whether the threshold fails the build rather than only reporting. */
  enforced: boolean;
}

/**
 * What a CI step does, classified from the command it runs.
 *
 * A closed set so a consumer can ask "does this pipeline test" without
 * pattern-matching shell. `other` is honest rather than a dustbin: a step
 * whose command is not recognised is not evidence of anything.
 */
export type SdlcStepKind =
  | "checkout"
  | "setup"
  | "install"
  | "build"
  | "test"
  | "lint"
  | "typecheck"
  | "migrate"
  | "deploy"
  | "publish"
  | "other";

/** One step in a CI job. */
export interface SdlcCiStep {
  /** Step name as declared, when it has one. */
  name?: string;
  /** The shell command, when the step runs one. */
  run?: string;
  /** The action, orb or image the step invokes, when it does. */
  uses?: string;
  kind: SdlcStepKind;
}

/** One job in a CI pipeline. */
export interface SdlcCiJob {
  name: string;
  steps: SdlcCiStep[];
  /** Jobs this one waits for, as declared. */
  needs?: string[];
  /**
   * A guard on when the job runs, verbatim and unparsed — `if:` on Actions,
   * `rules:`/`only:` elsewhere. Kept as text because deciding whether a
   * condition means "only on main" is a judgement, not a parse.
   */
  condition?: string;
  /**
   * The deployment environment the job declares (`environment:` on Actions,
   * `environment.name` on GitLab), when it declares one. A deploy job without
   * it is reported against the environment `unknown` rather than its own
   * name, so two jobs deploying to production are not counted as two
   * environments.
   */
  environment?: string;
}

/** A CI pipeline and the jobs it runs. */
export interface SdlcCiPipeline extends SdlcDetection {
  /** The CI system: `github-actions`, `gitlab-ci`, `bitbucket-pipelines`, `circleci`, `jenkins`. */
  provider: string;
  /** Pipeline name as declared, or the file name when it declares none. */
  name: string;
  /** What triggers it: `push`, `pull_request`, `schedule`, `manual`, `tag`. */
  triggers: string[];
  /** Jobs in declaration order, each with its steps. */
  jobs: SdlcCiJob[];
}

/**
 * An artifact that was found and recognised but could not be read.
 *
 * The distinction this exists for: "no CI is configured" and "CI is
 * configured and the analyser could not parse it" are opposite facts about a
 * repository, and an empty `ci` array says the first. A scorecard that
 * confused them would mark a well-tested project as having no pipeline.
 */
export interface SdlcParseFailure {
  /** Project-relative path of the file. */
  path: string;
  /** What it was recognised as — `github-actions`, `package.json`, `dockerfile`. */
  kind: string;
  /** Why it could not be read, in one line. */
  reason: string;
}

/** A deployment target the repository can reach. */
export interface SdlcDeployment extends SdlcDetection {
  /** Environment name as declared: `production`, `staging`, a preview slot. */
  environment: string;
  /** How it deploys: `github-actions`, `argocd`, `terraform`, `script`. */
  mechanism: string;
  /** Whether a human has to approve the deploy. */
  requiresApproval?: boolean;
  /** Whether it runs without a human starting it. */
  automated: boolean;
}

/**
 * A way to undo a deployment.
 *
 * Each entry is one lever the repository has for going back: a release that
 * can be redeployed by tag, a rollout history to undo, a down-migration, a
 * flag to flip. Detection is by configuration present, not by proof that
 * anyone has ever rolled back.
 */
export interface SdlcRollback extends SdlcDetection {
  /**
   * `tagged-release` (versioned releases exist to redeploy), `redeploy-previous`
   * (a rollout history: `helm rollback`, `kubectl rollout undo`, CodeDeploy),
   * `blue-green`, `canary`, `feature-flag`, `db-down-migration`, `manual`.
   */
  mechanism: string;
  /** The environment it applies to, when it is environment-specific. */
  environment?: string;
  /**
   * The tool that provides the lever: `changesets`, `semantic-release`,
   * `release-please`, `goreleaser`, `helm`, `kubernetes`, `argo-rollouts`,
   * `codedeploy`, or the migration or flag provider.
   */
  tool?: string;
  /** For `tagged-release`: the version scheme read from the manifest — `semver` or `calver`. */
  versioning?: "semver" | "calver";
}

/** Database or data migrations. */
export interface SdlcMigration extends SdlcDetection {
  /** The migration tool: `prisma`, `knex`, `alembic`, `flyway`, `golang-migrate`. */
  tool: string;
  /** Project-relative directory holding the migration files. */
  directory?: string;
  /** Whether a reverse migration exists for the forward ones found. */
  reversible?: boolean;
  /** Whether migrations run as part of a deploy rather than by hand. */
  automated?: boolean;
}

/** A feature-flag system. */
export interface SdlcFeatureFlag extends SdlcDetection {
  /** The provider: `launchdarkly`, `unleash`, `split`, or `in-house`. */
  provider: string;
  /** Flag keys found in code, when they are statically readable. */
  flags?: string[];
}

/** A gate that can fail a change before it merges. */
export interface SdlcQualityGate extends SdlcDetection {
  kind:
    | "required-review"
    | "required-status-check"
    | "branch-protection"
    | "pre-commit-hook"
    | "codeowners"
    | "signed-commits";
  /** Whether the gate blocks a merge rather than only warning. */
  blocking: boolean;
  /** What it guards, when scoped — a branch pattern or a path. */
  appliesTo?: string;
}

/** Instrumentation the repository ships with. */
export interface SdlcObservability extends SdlcDetection {
  kind: "logging" | "metrics" | "tracing" | "error-reporting" | "health-check" | "alerting";
  /** The library or service: `opentelemetry`, `sentry`, `prometheus`, `pino`. */
  provider: string;
}

/** A container image the repository builds. */
export interface SdlcContainer extends SdlcDetection {
  /** Project-relative path to the Dockerfile or equivalent. */
  path: string;
  /** Base images referenced, in declaration order. */
  baseImages: string[];
  /** Whether the build is multi-stage. */
  multiStage: boolean;
  /** An orchestration manifest that runs it, when one is present. */
  orchestration?: "compose" | "kubernetes" | "helm" | "ecs" | "nomad";
}

/** Infrastructure declared as code. */
export interface SdlcIac extends SdlcDetection {
  /** The tool: `terraform`, `cloudformation`, `pulumi`, `cdk`, `bicep`. */
  tool: string;
  /** Project-relative root of the IaC sources. */
  root?: string;
  /** Whether remote state is configured, where the tool has such a concept. */
  remoteState?: boolean;
}

/**
 * A language's files by observed-syntax version floor (lang-kit's
 * `VersionFloorFact`): the oldest version whose syntax covers each file.
 */
export interface SdlcVersionFloors {
  /** Files the language pack read. The section is written whenever the pack was asked for floors, so a repository no rule dates has `floors` `{}` and `none` equal to `files`. */
  files: number;
  /** `major.minor` → files whose floor it is, oldest version first. */
  floors: Record<string, number>;
  /** Files no syntax rule dated. */
  none: number;
  /** The highest floor: the version the repository's syntax needs. Absent when no file has a floor. */
  highest?: string;
}

/** A language version and the language's own page naming it, a migration guide or release changelog (lang-kit's `LanguageBoundary`). */
export interface SdlcLanguageBoundary {
  version: string;
  source: string;
}

/** One legacy-construct rule's uses across a repository. */
export interface SdlcLegacyRuleCount {
  status: "removed" | "deprecated" | "notice";
  uses: number;
  /** Files with at least one use. */
  files: number;
  deprecated?: SdlcLanguageBoundary;
  removed?: SdlcLanguageBoundary;
  changed?: SdlcLanguageBoundary;
  /** The page behind `status`. */
  source: string;
  /** The rule sees only likely cases. */
  likely?: true;
}

/**
 * A language's uses of constructs later versions removed or deprecated
 * (lang-kit's `LegacyConstructFact`), counted per repository. Notices
 * (configuration-dependent or changed meaning) are counted apart and never in
 * `uses`, `removedIn` or `deprecatedIn`.
 */
export interface SdlcLegacyConstructs {
  /** Files with at least one use or notice. */
  files: number;
  /** Uses of removed or deprecated constructs. */
  uses: number;
  /** Review notices. */
  notices: number;
  /** By rule id, sorted. */
  rules: Record<string, SdlcLegacyRuleCount>;
  /** `major.minor` → uses of constructs that version removed, oldest first. */
  removedIn: Record<string, number>;
  /** `major.minor` → uses of constructs deprecated there and not yet removed, oldest first. */
  deprecatedIn: Record<string, number>;
}

/**
 * A language's dynamic-code sites (lang-kit's `DynamicCodeFact`), counted per
 * repository: where code runs a string as code (`exec`), chooses what to run
 * from a value (`dispatch`) or includes a file whose path is built at run
 * time (`include`). Counts only; each site's location is in the pack's notices.
 */
export interface SdlcDynamicCode {
  /** Files with at least one site. */
  files: number;
  /** Every site. */
  sites: number;
  /** Sites by kind; a kind with none is 0. */
  kinds: { exec: number; dispatch: number; include: number };
  /** `exec` sites whose code is written as literals alone. */
  literal: number;
  /** Sites by construct (`eval`, `variable-function`, `dynamic-include`, …), sorted. */
  constructs: Record<string, number>;
  /** `exec` and `dispatch` sites fed by database query results; absent when there are none. */
  database?: SdlcDatabaseDrivenCode;
}

/** Database-driven dynamic-code sites (lang-kit's `DynamicCodeFact.database`), counted. Names only, never row data. */
export interface SdlcDatabaseDrivenCode {
  /** Every database-driven site. */
  sites: number;
  /** Sites by kind; a kind with none is 0. */
  kinds: { exec: number; dispatch: number };
  /** Sites by table their queries name, sorted. */
  tables: Record<string, number>;
  /** Sites by `table.column` their queries' literal SELECT lists name, sorted. */
  columns: Record<string, number>;
}

/** What a language pack reports about a repository's code, beyond the SDLC sections. */
export interface SdlcLanguageEcosystem {
  versionFloors?: SdlcVersionFloors;
  legacyConstructs?: SdlcLegacyConstructs;
  dynamicCode?: SdlcDynamicCode;
  /**
   * The same counts over third-party files (inventory `thirdParty`), kept
   * apart so the sections above describe the application alone. Mirror copies
   * (`mirrorOf`) are counted once, in their source. Absent when third-party
   * files have none.
   */
  thirdParty?: { legacyConstructs?: SdlcLegacyConstructs; dynamicCode?: SdlcDynamicCode };
}

// ── Legacy constructs per file ──────────────────────────────────────────────
// The per-file facts behind `SdlcLanguageEcosystem`'s `versionFloors` and
// `legacyConstructs`, written to `legacy.json` only when a pack produced a
// floor or a construct use. Versions and positions only: each rule's pages
// live once in sdlc-profile.json, and no code is copied.

/** One legacy-construct use in a file (lang-kit's `LegacyConstructFact`, versions without pages). */
export interface LegacyConstructUse {
  rule: string;
  construct: string;
  status: "removed" | "deprecated" | "notice";
  /** 1-indexed. */
  line: number;
  /** 0-indexed, in UTF-16 code units. */
  column: number;
  deprecated?: string;
  removed?: string;
  changed?: string;
  likely?: true;
}

/** One file's version floor and legacy-construct uses. */
export interface LegacyFileEntry {
  path: string;
  /** The oldest version whose syntax covers the file, the rule that dated it and the line of its first use. */
  floor?: { version: string; rule: string; line: number };
  /** Uses of removed or deprecated constructs. */
  uses: number;
  /** Review notices, never in `uses`. */
  notices: number;
  /** `major.minor` → this file's uses of constructs that version removed, oldest first. */
  removedIn: Record<string, number>;
  /** `major.minor` → this file's uses of constructs deprecated there and not yet removed, oldest first. */
  deprecatedIn: Record<string, number>;
  /** Sorted by line, then column. */
  constructs: LegacyConstructUse[];
}

/** One language's files; the split is `SdlcLanguageEcosystem`'s, mirror copies left out. */
export interface LegacyLanguageFiles {
  /** The application's own files with a floor or a construct use, sorted by path. */
  files: LegacyFileEntry[];
  /** Third-party files likewise; absent when there are none. */
  thirdParty?: LegacyFileEntry[];
}

/** `legacy.json` — per language (the inventory's, lower-cased), each file's floor and legacy-construct uses. */
export interface LegacyData extends FactFile {
  languages: Record<string, LegacyLanguageFiles>;
}

// ── Dynamic-code sites per file ─────────────────────────────────────────────
// The per-file facts behind `SdlcLanguageEcosystem`'s `dynamicCode`, written
// to `sites.json` only when a pack reported a site. Positions and names only:
// never the expression as written, a value or row data.

/** The files a dynamic include could load; never import edges. */
export interface CodeSiteCandidates {
  /** Sorted, distinct, at most 50 (`MAX_SITE_CANDIDATES`). */
  files: string[];
  /** How many files matched; more than `files.length` only when `truncated`. */
  total: number;
  /** Set when `files` stops at the cap. */
  truncated?: true;
}

/** One place a file runs a string as code, chooses what to run from a value, or builds an include path (lang-kit's `DynamicCodeFact`). */
export interface CodeSite {
  /** The pack notice that counts the site (`php-db-dispatch`); the site's kind when the pack names none. */
  code: string;
  kind: "exec" | "dispatch" | "include";
  /** What matched, a stable id (`eval`, `variable-function`, `host-include`). */
  construct: string;
  /** 1-indexed. */
  line: number;
  /** 0-indexed, in UTF-16 code units. */
  column: number;
  /** The enclosing function, `Class::method` or closure; absent at a file's top level. */
  scope?: string;
  /** Set when an `exec` site's code is written as literals alone. */
  literal?: true;
  /** An include's candidate files. */
  candidates?: CodeSiteCandidates;
  /** A database-fed site's tables and `table.column` names, each sorted. */
  database?: { tables: string[]; columns: string[] };
}

/** One file's sites, sorted by line, then column. */
export interface SiteFileEntry {
  path: string;
  sites: CodeSite[];
}

/** One language's files with a site; the split is `SdlcLanguageEcosystem`'s, mirror copies left out. */
export interface SiteLanguageFiles {
  /** The application's own files, sorted by path. */
  files: SiteFileEntry[];
  /** Third-party files likewise; absent when there are none. */
  thirdParty?: SiteFileEntry[];
}

/** `sites.json` — per language (the inventory's, lower-cased), each file's dynamic-code sites. */
export interface SitesData extends FactFile {
  languages: Record<string, SiteLanguageFiles>;
}

// ── Declarations per file ───────────────────────────────────────────────────
// lang-kit's `DeclarationsFact`, written to `declarations.json` only when a
// pack reported one: what each file declares, including a type nothing
// imports, without callgraph.json's size.

/** A named type a file declares; an anonymous one is never listed. */
export interface DeclaredTypeEntry {
  /** A type kind of lang-kit's `SymbolKind` (`class`, `interface`, `trait`, `enum`). */
  kind: string;
  /** Simple name as declared. */
  name: string;
  /** Qualified by its namespace in the language's spelling (`Acme\Billing\Invoice`); `name` when global. */
  qualifiedName: string;
  /** 1-indexed line of the name. */
  line: number;
}

/** One file's declarations. */
export interface DeclarationFileEntry {
  path: string;
  /** Namespaces the file opens, in document order; empty when it declares globally. */
  namespaces: string[];
  /** Sorted by line, then qualified name. */
  types: DeclaredTypeEntry[];
}

/** One language's files with declarations; the split is `SdlcLanguageEcosystem`'s, mirror copies left out. */
export interface DeclarationLanguageFiles {
  /** The application's own files, sorted by path. */
  files: DeclarationFileEntry[];
  /** Third-party files likewise; absent when there are none. */
  thirdParty?: DeclarationFileEntry[];
}

/** `declarations.json` — per language (the pack id: the inventory's language, lower-cased), each file's namespaces and named types. */
export interface DeclarationsData extends FactFile {
  languages: Record<string, DeclarationLanguageFiles>;
}

// ── Tests map ───────────────────────────────────────────────────────────────
// `tests.json`: which tests reach which source, built from the import graph,
// the call graph and pack facts. No test runs and no LLM call. Byte-stable: no
// timestamps, and every array has the sort order documented on it.
//
// hench reads this file as plain JSON, with no sourcevision import. Stable for
// it: `schemaVersion`, `sources[].path` and `sources[].testedBy[].{test, tier,
// depth}`. Changing those is a contract change. testedBy is a source's nearest
// tests, so an entry's `depth` is above 1 only when the source has no direct test.
//
// Lists hold depth 1 (or a source's nearest tests); the whole import closure
// is only counted (`byDepth`, `reach`, `pairsByDepth`), which keeps the file
// small on large repositories. A `byDepth` record's keys are depths ("1",
// "2", …) in numeric order, each with a non-zero count.

/**
 * The most tests a source's `testedBy` lists when it has no depth-1 test: its
 * tests at the minimum depth that reaches it, ordered unit, integration, e2e,
 * unknown, then by path. `reach.byDepth` shows how many there were.
 */
export const NEAREST_TESTS_CAP = 5;

/** A test file's tier. `unknown` when its path declares none. */
export type TestTier = "unit" | "integration" | "e2e" | "unknown";

/** A source file a test reaches through the import graph. */
export interface TestReachedFile {
  path: string;
  /** Shortest import distance: 1 when the test imports the file itself. */
  depth: number;
}

/** An exported function a test reaches through the call graph. */
export interface TestReachedFunction {
  file: string;
  name: string;
}

/**
 * A call in a test, or in a helper function it runs, that does real I/O or
 * timing. `network` means the call leaves this machine, unless `loopback` is
 * set or the target could not be read.
 */
export interface TestBehavior {
  kind: "spawn" | "bind" | "network" | "sleep" | "wall-clock";
  /** Where the call sits: the test itself or a helper it imports. */
  file: string;
  /** 1-indexed. */
  line: number;
  /** The callee as written. */
  callee: string;
  /** `builtin` is lang-kit's JavaScript/TypeScript table; `pack` a language pack's facts. */
  source: "pack" | "builtin";
  /**
   * `true`: a mock in the test file (or in the file holding the call) replaces
   * this call. `false`: the analysis looked and found none. Absent: it could
   * not confirm a real behaviour of this kind — real but perhaps mocked (pack
   * facts), or perhaps not this behaviour at all (JS/TS too: `.listen` on a
   * receiver not known to be a server, as `history.listen(cb)`). Only
   * `mocked === false` counts as real behaviour. Detection is per file, and
   * an injected fake passed as an argument is not seen. A partial module mock (one function faked, the rest
   * real) marks every call into that module as mocked, so it can hide a real
   * call but not cause a false warning.
   */
  mocked?: boolean;
  /**
   * JS/TS only: the call sits in a helper function the test uses in a way
   * the analysis cannot follow (passed or stored as a value, a module used
   * whole, a dynamic import not taken apart, a re-export not followed).
   * `mocked` is then absent unless `true`, and it causes no finding.
   */
  importOnly?: true;
  /** A `network` call whose target is this machine (`127.0.0.1`, `::1`, `localhost`): no finding. */
  loopback?: true;
  /** Built-in JS/TS sleeps only: an assertion follows the call in the same test body. */
  beforeAssertion?: true;
  /** Built-in JS/TS wall-clock reads only: the value reaches an assertion. */
  asserted?: true;
}

/** One test file. */
export interface TestEntry {
  path: string;
  tier: TestTier;
  /** What declared the tier; only the file's path today. */
  tierSource: "path";
  reaches: {
    /** Non-test source files the test imports directly (depth 1), sorted by path. */
    files: TestReachedFile[];
    /** Source files reached at each depth over the whole import closure. */
    byDepth: Record<string, number>;
    /** Sorted by file, then name. */
    functions: TestReachedFunction[];
  };
  /**
   * Spelled as lang-kit's `testBehaviors` fact kind. Sorted by file, line,
   * then kind. A JS/TS helper's calls count for a test only when it runs the
   * function holding them, directly or through another helper, or when they
   * run as the helper loads; a use the analysis cannot follow gives
   * `importOnly`. A pack helper's calls count for every test that imports it.
   */
  behaviors: TestBehavior[];
  /**
   * A sample test under a fixtures directory, not a test of the project: in
   * no summary count, tier or source's `testedBy`/`reach`, and in no finding.
   */
  fixture?: true;
}

/** A test that reaches a source file. */
export interface SourceTestedBy {
  test: string;
  tier: TestTier;
  /** The test's shortest import distance to this source. */
  depth: number;
}

/** Distinct tests reaching a source over the whole import closure. */
export interface SourceTestReach {
  /** Tests by their shortest depth to the source. */
  byDepth: Record<string, number>;
  byTier: Record<TestTier, number>;
  /** Tests reaching the source at any depth. */
  total: number;
}

/** One non-test source file, reached or not. */
export interface SourceTestEntry {
  path: string;
  /**
   * The nearest tests: every depth-1 test, or, with none, up to
   * {@link NEAREST_TESTS_CAP} tests at the minimum depth. Sorted by tier
   * (unit, integration, e2e, unknown), then test. Empty when no test reaches
   * the file.
   */
  testedBy: SourceTestedBy[];
  reach: SourceTestReach;
  exportedFunctions: number;
  /**
   * Exported function names no test reaches, sorted by name. A call counts
   * only through a plain named import of the function: calls through a
   * namespace (`ns.fn()`), renamed or default import, an index file that
   * re-exports it, a class method or a dynamic call are missed, so the list
   * can include functions tests do call.
   */
  untestedExports: string[];
}

/** `tests.json`. */
export interface TestsMap {
  /** `SCHEMA_VERSION`, shared with sourcevision's other data files. */
  schemaVersion: string;
  summary: {
    /** Test files, sample tests under fixtures directories left out. */
    testFiles: number;
    /** Sample tests under fixtures directories set aside (`fixture: true`); absent with none. */
    fixtureTestFiles?: number;
    sourceFiles: number;
    sourceFilesReached: number;
    byTier: Record<TestTier, number>;
    /** Test→source pairs by shortest depth over the whole import closure. */
    pairsByDepth: Record<string, number>;
    /**
     * Source files with exported functions no test reaches, after the same
     * skips as the `Untested:` findings (`untestedSources`): the total the
     * `Untested summary:` finding states. Absent in files written before it.
     */
    untestedSourceFiles?: number;
  };
  /** Sorted by path. */
  tests: TestEntry[];
  /** Every non-test source file, sorted by path. */
  sources: SourceTestEntry[];
}

/**
 * Evidence-based CI/CD maturity for one repository.
 *
 * Every section is present on a written profile, empty where nothing was
 * found: an empty array says "the analyzer looked and found none", which a
 * missing key cannot say. `tests.coverage` is the one optional member, because
 * absent and "found none" mean the same thing for a single value.
 */
export interface SdlcProfile {
  schemaVersion: string;
  /**
   * Absolute project root. Not persisted — stripped when the profile is
   * serialized to `.sourcevision/sdlc-profile.json`, so the artifact stays
   * portable across machines, exactly as `ProjectProfile.projectDir` is.
   */
  projectDir?: string;
  commands: SdlcCommand[];
  tests: {
    frameworks: SdlcTestFramework[];
    suites: SdlcTestSuite[];
    coverage?: SdlcCoverage;
  };
  ci: SdlcCiPipeline[];
  cd: SdlcDeployment[];
  rollback: SdlcRollback[];
  migrations: SdlcMigration[];
  featureFlags: SdlcFeatureFlag[];
  qualityGates: SdlcQualityGate[];
  observability: SdlcObservability[];
  containers: SdlcContainer[];
  iac: SdlcIac[];
  /**
   * Files that were recognised but could not be read.
   *
   * Empty means every artifact found was parsed. It is not the same as a
   * section being empty, which means the analyser looked and found none — see
   * `SdlcParseFailure`.
   */
  parseFailures: SdlcParseFailure[];
  /**
   * Language facts from language packs, keyed by the inventory's language,
   * lower-cased (`php`). Present only when a pack produced one, so a
   * repository without such a pack writes the profile it always did.
   */
  ecosystem?: Record<string, SdlcLanguageEcosystem>;
}

// ── Outbound dependencies ───────────────────────────────────────────────────
// The consumer side of the wire. `server-route-detection.ts` and
// `go-route-detection.ts` find the routes a repository *serves*; these find
// the ones it *calls*. Without both halves a repository that talks to another
// repository is invisible, which is what makes a cross-repo scan impossible.
//
// Written to `outbound.json` by every `sv analyze`. Deterministic: no LLM, no
// network, no resolution beyond what the source text states.

/** One outbound call site: this file, at this line, talks to something else. */
export interface OutboundDependency {
  /** Project-relative path to the file holding the call. */
  file: string;
  /** 1-indexed line of the call. */
  line: number;
  /** What sort of thing is being talked to. */
  kind: "http" | "grpc" | "queue" | "database" | "cache" | "env";
  /**
   * Where the call points — a URL or address when `targetSource` is
   * `literal`, the environment variable's name when it is `env`, the config
   * key when it is `config`, and for `unknown` the expression as written when
   * a pack keeps it (PHP: `$this->host . '/soap.php'`, credentials dropped),
   * else the empty string.
   */
  target: string;
  /**
   * How `target` was obtained. A category to switch on, not a grade: the
   * cross-repo matcher branches on `"env"` to look the name up against other
   * repositories' routes.
   */
  targetSource: "literal" | "env" | "config" | "unknown";
  /** The client making the call: `fetch`, `axios`, `pg`, `sarama`, … */
  client: string;
  /**
   * How sure we are **that this is an outbound call at all** — not how sure we
   * are where it points, which is `targetSource`'s job.
   *
   * A direct client call is `certain` whether its target is a URL literal or
   * an environment variable name; only indirection in reaching the call (an
   * alias, a wrapper, a dynamic member access) lowers it. Grading the env case
   * lower would state the same fact in two fields that can then disagree.
   */
  confidence: Confidence;
  /**
   * Set when the call is in copied-in third-party code (the file's inventory
   * `thirdParty` reason): still this repository's integration, but counted
   * apart from the application's own calls. Absent for first-party calls.
   */
  thirdParty?: string;
}

/**
 * An interface the repository declares in a file, rather than one inferred
 * from a call.
 *
 * Kept apart from `OutboundDependency` because it is a different kind of
 * claim: a `.proto` or OpenAPI document says what an interface *is*, with no
 * call site and no direction. A repository may declare a contract it only
 * serves, only consumes, or both.
 */
export interface DeclaredContract {
  /** Project-relative path to the contract file. */
  file: string;
  /** `openapi` — an OpenAPI or Swagger document. `proto` — a protobuf definition. */
  kind: "openapi" | "proto";
}

/** `outbound.json` — the full outbound picture for one analysis. */
export interface OutboundData extends FactFile {
  dependencies: OutboundDependency[];
  contracts: DeclaredContract[];
}

// ── Config reads and flag checks ────────────────────────────────────────────
// Where code reads configuration and where it checks feature flags, from
// language packs' `configReads` and `flagChecks` facts (lang-kit's
// `ConfigReadFact` and `FlagCheckFact`). Names, keys, files and positions
// only: never a value.
//
// Written to `config.json` only when some pack produced either kind; every
// other analysis writes no such file.

/** Where a configuration value is read from; lang-kit's `ConfigSource`. */
export type ConfigSource = "file" | "env" | "ini" | "yaml" | "xml" | "json" | "define" | "unknown";

/** How a flag is checked; lang-kit's `FlagMechanism`. */
export type FlagMechanism = "constant" | "config" | "function" | "sdk" | "env";

/** One configuration read. */
export interface ConfigRead {
  /** The key as written, nested access dotted (`db.host`); an environment variable's name. */
  key: string;
  source: ConfigSource;
  /** Project-relative file the value comes from, when the pack knows it. */
  sourceFile?: string;
  /** 1-indexed line of the read. */
  line: number;
  /** 0-indexed column, in UTF-16 code units. */
  column: number;
}

/** Lines a flag check controls, 1-indexed and inclusive. */
export interface GatedLines {
  start: number;
  end: number;
}

/** One feature-flag check. */
export interface FlagCheck {
  /** The flag as written. */
  name: string;
  /** Lower-case, separators unified, `feature_`/`features_`/`ff_` prefix dropped (lang-kit's `normalizeFlagName`). */
  normalized: string;
  mechanism: FlagMechanism;
  /** The SDK or helper that checks it, when there is one. */
  client?: string;
  line: number;
  column: number;
  /** The lines the check controls, when it is a branch condition. */
  gated?: GatedLines;
}

/** One file's reads and checks, each sorted by position. */
export interface ConfigFileEntry {
  file: string;
  configReads: ConfigRead[];
  flagChecks: FlagCheck[];
}

/** One flag across the project, keyed by its normalized name. */
export interface ConfigFlagEntry {
  normalized: string;
  /** Every spelling seen, sorted. */
  names: string[];
  /** Sorted. */
  mechanisms: FlagMechanism[];
  /** Files that check it, sorted. */
  files: string[];
  /** Number of checks. */
  checks: number;
  /** Distinct lines its checks gate, summed over files (nested checks count a line once). */
  gatedLines: number;
}

/** One configuration key across the project. */
export interface ConfigKeyEntry {
  key: string;
  /** Sorted. */
  sources: ConfigSource[];
  /** Files the value comes from, when known; sorted. */
  sourceFiles: string[];
  /** Files that read it (its consumers), sorted. */
  files: string[];
}

/** `config.json` — config reads and flag checks for one analysis. */
export interface ConfigData extends FactFile {
  /** Files with at least one read or check, sorted by path. */
  files: ConfigFileEntry[];
  /** Sorted by `normalized`. */
  flags: ConfigFlagEntry[];
  /** Sorted by `key`. */
  keys: ConfigKeyEntry[];
}
