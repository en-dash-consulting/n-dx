/**
 * Token usage analytics API routes.
 *
 * Aggregates token consumption data from all n-dx packages
 * (rex, hench, sourcevision) plus the dashboard's own LLM spend
 * (`web` — the SourceVision Ask panel) and serves it for the dashboard.
 *
 * The `web` bucket is deliberately its own package rather than being folded
 * into `sv`: the tokens are spent interactively by a person at the dashboard,
 * not by an analyze run, and every breakdown here has to keep the two
 * separable. See `dashboard-usage.ts` for why the spend is not attributed to a
 * PRD item.
 *
 * All endpoints are under /api/token/.
 *
 * GET /api/token/summary         — aggregate usage with per-package breakdown
 * GET /api/token/events           — individual token events (with optional filters)
 * GET /api/token/by-command       — usage grouped by command
 * GET /api/token/by-period        — usage grouped by time period
 * GET /api/token/budget           — budget status check
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { resolveLayout } from "@n-dx/llm-client";
import type { ServerContext } from "./types.js";
import { jsonResponse, errorResponse, pageParams } from "./response-utils.js";
import { AggregationResultCache } from "./aggregation-cache.js";
import {
  dashboardUsagePath,
  readDashboardUsage,
  SIDECAR_COMMAND,
} from "./dashboard-usage.js";
import {
  DEFAULT_LLM_VENDOR,
  LLM_VENDOR,
  isLLMVendor,
  addCacheWrite1h,
  cacheWrite1hShare,
  uncoveredRunUsage,
  type BillableTokens,
} from "@n-dx/llm-client";
import { extractRexTokenEvents, estimateCostFromTotals, type CostEstimate } from "./rex-gateway.js";
import { isRecord } from "../shared/index.js";

// ---------------------------------------------------------------------------
// Types (mirrors rex/core/token-usage but kept local to avoid cross-package import)
// ---------------------------------------------------------------------------

type UsageStatus = NonNullable<CostEstimate["measurementStatus"]>;
type MeasuredTokens = BillableTokens & { diagnosticStatus?: UsageStatus };

interface PackageTokenUsage {
  diagnosticStatus?: UsageStatus;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  /** The part of `cacheCreationTokens` kept for 1 hour. It only sets the price: never add it to a total. */
  cacheCreation1hTokens?: number;
  cacheReadTokens: number;
  calls: number;
}

/**
 * Which n-dx surface spent the tokens.
 *
 * `web` is the dashboard itself (the Ask panel), and it is a peer of the three
 * CLI packages rather than a sub-case of any of them.
 */
type TokenPackage = "rex" | "hench" | "sv" | "web" | "sidecar";

/** Every package key, in the order the dashboard renders them. */
const TOKEN_PACKAGES: readonly TokenPackage[] = ["hench", "rex", "sv", "web", "sidecar"];

interface AggregateTokenUsage {
  diagnosticStatus?: UsageStatus;
  packages: ToolBreakdown;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheCreationTokens: number;
  /** The 1-hour share of the cache writes. It only sets the price: never add it to a total. */
  totalCacheCreation1hTokens?: number;
  totalCacheReadTokens: number;
  totalCalls: number;
  /**
   * The same tokens split by the model that spent them, mirroring rex's
   * aggregate. Tokens with no usable model id are left out and reach cost
   * estimation as the unattributed residual, priced at the labelled fallback —
   * never bucketed under a made-up key that would read as a real model.
   */
  byModel?: Record<string, MeasuredTokens>;
  /** Hench usage no turn covers, by the run's model: in the cost, but in no count above. */
  uncoveredByModel?: Record<string, BillableTokens>;
}

interface TokenEvent {
  diagnosticStatus?: UsageStatus;
  timestamp: string;
  command: string;
  package: TokenPackage;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  /** The part of `cacheCreationTokens` kept for 1 hour. It only sets the price: never add it to a total. */
  cacheCreation1hTokens?: number;
  cacheReadTokens: number;
  calls: number;
  vendor?: string;
  model?: string;
  /**
   * What the run's total holds beyond its turns, carried by the run's first
   * event. Counts here come from turns, so this is priced and not counted.
   */
  uncovered?: BillableTokens & { model?: string };
}

type ToolBreakdown = Record<TokenPackage, PackageTokenUsage>;

interface VendorModelUsage extends PackageTokenUsage {
  vendor: string;
  model: string;
  toolBreakdown: ToolBreakdown;
}

interface UtilizationTrendBucket {
  period: string;
  totalTokens: number;
  byVendorModel: VendorModelUsage[];
  toolBreakdown: ToolBreakdown;
  estimatedCost: CostEstimate;
}

interface UtilizationSourceMeta {
  rex: string;
  hench: string;
  sourcevision: string;
  dashboard: string;
}

interface ConfiguredModel {
  vendor: string;
  model: string;
}

type WeeklyBudgetSource = "vendor_model" | "vendor_default" | "global_default" | "missing_budget";
type WeeklyBudgetReasonCode =
  | "fallback_model_budget_missing_or_invalid"
  | "fallback_vendor_budget_missing_or_invalid"
  | "missing_budget_config_not_set"
  | "missing_budget_no_valid_match"
  | "missing_budget_invalid_config";

interface WeeklyBudgetValidationError {
  code: "invalid_budget_value";
  path: string;
  message: string;
  received: unknown;
}

interface WeeklyBudgetResolution {
  /** Resolved weekly token budget; null means no configured budget applies. */
  budget: number | null;
  /** Which lookup tier produced the result. */
  source: WeeklyBudgetSource;
  /** Stable reason emitted when fallback/missing budget behavior is used. */
  reasonCode?: WeeklyBudgetReasonCode;
}

interface VendorWeeklyBudgetScope {
  default?: number;
  models?: Record<string, number>;
}

interface WeeklyBudgetConfig {
  globalDefault?: number;
  vendors?: Record<string, VendorWeeklyBudgetScope>;
}

type TimePeriod = "day" | "week" | "month";
type BudgetSeverity = "ok" | "warning" | "exceeded";

interface BudgetCheckResult {
  severity: BudgetSeverity;
  tokens?: { used: number; budget: number; percent: number; severity: BudgetSeverity };
  cost?: { used: number; budget: number; percent: number; severity: BudgetSeverity };
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TOKEN_PREFIX = "/api/token/";

function emptyPackageUsage(): PackageTokenUsage {
  return { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 0 };
}

function emptyToolBreakdown(): ToolBreakdown {
  return {
    rex: emptyPackageUsage(),
    hench: emptyPackageUsage(),
    sv: emptyPackageUsage(),
    web: emptyPackageUsage(),
    sidecar: emptyPackageUsage(),
  };
}

/** Preserve measurement gaps through each dashboard grouping. */
function carryUsageStatus(target: { diagnosticStatus?: UsageStatus }, status?: UsageStatus): void {
  const values = [target.diagnosticStatus, status];
  const merged = values.includes("unavailable") ? "unavailable" : values.includes("malformed") ? "malformed"
    : values.includes("partial") ? "partial" : values.includes("complete") ? "complete" : undefined;
  if (merged) target.diagnosticStatus = merged;
}

function emptyTokens(): BillableTokens {
  return { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 };
}

/** Add one bucket's token counts to another's. */
function addTokens(target: BillableTokens, source: BillableTokens): void {
  target.inputTokens += source.inputTokens;
  target.outputTokens += source.outputTokens;
  target.cacheCreationTokens += source.cacheCreationTokens;
  addCacheWrite1h(target, source);
  target.cacheReadTokens += source.cacheReadTokens;
}

/** Fold one event's counts into a package bucket. */
function addEvent(target: PackageTokenUsage, ev: TokenEvent): void {
  carryUsageStatus(target, ev.diagnosticStatus);
  addTokens(target, ev);
  target.calls += ev.calls;
}

/**
 * Add one event's tokens to the per-model split under its model.
 *
 * Mirrors rex's attribution rule exactly: a missing, blank, or placeholder
 * model id is dropped rather than bucketed under a made-up key, so those
 * tokens fall through to the unattributed residual that cost estimation
 * prices at the labelled fallback. The two surfaces must agree on which
 * tokens count as attributed or their totals diverge.
 */
function attributeToModel(
  target: Record<string, MeasuredTokens>,
  ev: MeasuredTokens & { model?: string },
): void {
  const key = ev.model?.trim();
  if (!key || key === "unknown") return;

  const bucket = (target[key] ??= emptyTokens());
  carryUsageStatus(bucket, ev.diagnosticStatus);
  addTokens(bucket, ev);
}

/** Sum one field across every package bucket. */
function sumPackages(
  breakdown: ToolBreakdown,
  field: Exclude<keyof PackageTokenUsage, "diagnosticStatus" | "cacheCreation1hTokens">,
): number {
  let total = 0;
  for (const pkg of TOKEN_PACKAGES) total += breakdown[pkg][field];
  return total;
}

function isInRange(timestamp: string, since?: string, until?: string): boolean {
  if (since && timestamp < since) return false;
  if (until && timestamp > until) return false;
  return true;
}

function normalizeEventMetadata(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeBudgetKey(value: unknown): string | undefined {
  const normalized = normalizeEventMetadata(value);
  return normalized?.toLowerCase();
}

function isValidBudget(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function readBudgetValue(
  value: unknown,
  path: string,
  errors: WeeklyBudgetValidationError[],
): number | undefined {
  if (value === undefined) return undefined;
  if (isValidBudget(value)) return value;
  errors.push({
    code: "invalid_budget_value",
    path,
    received: value,
    message: `Expected a positive, finite number at "${path}". Update this value to a numeric weekly token budget.`,
  });
  return undefined;
}

function normalizeWeeklyBudgetConfig(
  raw: unknown,
): { config?: WeeklyBudgetConfig; validationErrors: WeeklyBudgetValidationError[] } {
  const validationErrors: WeeklyBudgetValidationError[] = [];
  if (!isRecord(raw)) {
    return { config: undefined, validationErrors };
  }

  const config: WeeklyBudgetConfig = {};
  const globalDefault = readBudgetValue(raw.globalDefault, "tokenUsage.weeklyBudget.globalDefault", validationErrors);
  if (globalDefault !== undefined) {
    config.globalDefault = globalDefault;
  }

  if (isRecord(raw.vendors)) {
    const normalizedVendors: Record<string, VendorWeeklyBudgetScope> = {};
    for (const [rawVendorKey, rawVendorValue] of Object.entries(raw.vendors)) {
      const vendorKey = normalizeBudgetKey(rawVendorKey);
      if (!vendorKey || !isRecord(rawVendorValue)) continue;

      const existingScope = normalizedVendors[vendorKey] ?? {};
      const vendorDefault = readBudgetValue(
        rawVendorValue.default,
        `tokenUsage.weeklyBudget.vendors.${rawVendorKey}.default`,
        validationErrors,
      );
      if (vendorDefault !== undefined) {
        existingScope.default = vendorDefault;
      }

      if (isRecord(rawVendorValue.models)) {
        const existingModels = existingScope.models ?? {};
        for (const [rawModelKey, rawModelValue] of Object.entries(rawVendorValue.models)) {
          const modelKey = normalizeBudgetKey(rawModelKey);
          if (!modelKey) continue;
          const modelBudget = readBudgetValue(
            rawModelValue,
            `tokenUsage.weeklyBudget.vendors.${rawVendorKey}.models.${rawModelKey}`,
            validationErrors,
          );
          if (modelBudget !== undefined) {
            existingModels[modelKey] = modelBudget;
          }
        }
        if (Object.keys(existingModels).length > 0) {
          existingScope.models = existingModels;
        }
      }

      if (existingScope.default !== undefined || existingScope.models) {
        normalizedVendors[vendorKey] = existingScope;
      }
    }
    if (Object.keys(normalizedVendors).length > 0) {
      config.vendors = normalizedVendors;
    }
  }

  if (
    config.globalDefault === undefined
    && (!config.vendors || Object.keys(config.vendors).length === 0)
  ) {
    return { config: undefined, validationErrors };
  }

  return { config, validationErrors };
}

/**
 * Price an aggregate through rex's per-model arithmetic.
 *
 * The dashboard and `ndx usage` must quote the same figure for the same runs,
 * so the pricing loop is imported through the rex gateway rather than copied —
 * two hand-maintained copies of the arithmetic drift as silently as two copies
 * of a rate table did. Only the aggregation differs between the surfaces (this
 * one carries a `web` bucket); everything from the byModel split onward —
 * per-model rates, the labelled fallback for unknown ids, the clamped
 * unattributed residual — is the same code. Pinned by
 * `tests/unit/token-pricing-parity.test.js`.
 */
function estimateCost(usage: AggregateTokenUsage): CostEstimate {
  const totals: MeasuredTokens = {
    inputTokens: usage.totalInputTokens,
    outputTokens: usage.totalOutputTokens,
    cacheCreationTokens: usage.totalCacheCreationTokens,
    cacheCreation1hTokens: usage.totalCacheCreation1hTokens,
    cacheReadTokens: usage.totalCacheReadTokens,
    diagnosticStatus: usage.diagnosticStatus,
  };
  const byModel = structuredClone(usage.byModel ?? {});
  for (const [model, tokens] of Object.entries(usage.uncoveredByModel ?? {})) {
    addTokens(totals, tokens);
    attributeToModel(byModel, { ...tokens, model });
  }
  return estimateCostFromTotals(totals, byModel);
}

// ---------------------------------------------------------------------------
// Data extraction
// ---------------------------------------------------------------------------

type LogEntry = Parameters<typeof extractRexTokenEvents>[0][number];

function readLogEntries(rexDir: string): LogEntry[] {
  const logPath = join(rexDir, "execution-log.jsonl");
  if (!existsSync(logPath)) return [];
  try {
    const raw = readFileSync(logPath, "utf-8");
    return raw
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        try { return JSON.parse(line) as LogEntry; } catch { return null; }
      })
      .filter((e): e is LogEntry => e !== null);
  } catch {
    return [];
  }
}

interface HenchRunSummary {
  diagnostics?: { tokenDiagnosticStatus?: UsageStatus };
  startedAt: string;
  model?: string;
  tokenUsage: {
    input: number;
    output: number;
    cacheCreationInput?: number;
    cacheCreation1hInput?: number;
    cacheReadInput?: number;
  };
  turnTokenUsage?: Array<{
    diagnosticStatus?: UsageStatus;
    input: number;
    output: number;
    cacheCreationInput?: number;
    cacheCreation1hInput?: number;
    cacheReadInput?: number;
    vendor?: string;
    model?: string;
  }>;
}

function extractHenchEvents(projectDir: string, since?: string, until?: string): TokenEvent[] {
  const events: TokenEvent[] = [];
  const runsDir = join(resolveLayout(projectDir).henchDir, "runs");
  let files: string[];
  try {
    files = readdirSync(runsDir);
  } catch {
    return events;
  }
  for (const file of files.filter((f) => f.endsWith(".json"))) {
    try {
      const raw = readFileSync(join(runsDir, file), "utf-8");
      const run = JSON.parse(raw) as HenchRunSummary;
      if (!run.startedAt || !run.tokenUsage) continue;
      if (!isInRange(run.startedAt, since, until)) continue;

      if (Array.isArray(run.turnTokenUsage) && run.turnTokenUsage.length > 0) {
        // Per-turn input/output. Cache totals come from run-level to avoid
        // double-counting per-turn re-reads of the same cache context.
        const turnHasCacheFields = run.turnTokenUsage.some(
          (t) => t.cacheCreationInput != null || t.cacheReadInput != null,
        );
        const measurement: { diagnosticStatus?: UsageStatus } = {};
        // Without per-turn cache, the run-level event below carries the cache.
        const uncovered = uncoveredRunUsage(turnHasCacheFields
          ? run
          : { ...run, tokenUsage: { input: run.tokenUsage.input, output: run.tokenUsage.output } });
        for (const [index, turn] of run.turnTokenUsage.entries()) {
          const diagnosticStatus = turn.diagnosticStatus ?? run.diagnostics?.tokenDiagnosticStatus;
          carryUsageStatus(measurement, diagnosticStatus);
          events.push({
            diagnosticStatus,
            timestamp: run.startedAt,
            command: "run",
            package: "hench",
            inputTokens: turn.input ?? 0,
            outputTokens: turn.output ?? 0,
            cacheCreationTokens: turnHasCacheFields ? (turn.cacheCreationInput ?? 0) : 0,
            ...cacheWrite1hShare(turn.cacheCreationInput ?? 0, turn.cacheCreation1hInput),
            cacheReadTokens: turnHasCacheFields ? (turn.cacheReadInput ?? 0) : 0,
            calls: 1,
            vendor: normalizeEventMetadata(turn.vendor),
            model: normalizeEventMetadata(turn.model) ?? normalizeEventMetadata(run.model),
            ...(uncovered && index === 0 ? { uncovered: { ...uncovered, model: normalizeEventMetadata(run.model) } } : {}),
          });
        }
        // Preserve any run-only gap without assigning it to measured turns/models.
        const turnStatus = measurement.diagnosticStatus;
        carryUsageStatus(measurement, run.diagnostics?.tokenDiagnosticStatus);
        if (measurement.diagnosticStatus !== turnStatus) {
          events.push({
            timestamp: run.startedAt, command: "run", package: "hench",
            ...measurement, calls: 0,
            inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0,
          });
        }
        // If per-turn cache was not available, attribute run-level cache once.
        if (!turnHasCacheFields) {
          const cc = run.tokenUsage.cacheCreationInput ?? 0;
          const cr = run.tokenUsage.cacheReadInput ?? 0;
          if (cc > 0 || cr > 0) {
            events.push({
              timestamp: run.startedAt,
              command: "run",
              package: "hench",
              inputTokens: 0,
              outputTokens: 0,
              cacheCreationTokens: cc,
              ...cacheWrite1hShare(cc, run.tokenUsage.cacheCreation1hInput),
              cacheReadTokens: cr,
              calls: 0,
              model: normalizeEventMetadata(run.model),
            });
          }
        }
        continue;
      }

      events.push({
        timestamp: run.startedAt,
        command: "run",
        package: "hench",
        diagnosticStatus: run.diagnostics?.tokenDiagnosticStatus,
        inputTokens: run.tokenUsage.input ?? 0,
        outputTokens: run.tokenUsage.output ?? 0,
        cacheCreationTokens: run.tokenUsage.cacheCreationInput ?? 0,
        ...cacheWrite1hShare(run.tokenUsage.cacheCreationInput ?? 0, run.tokenUsage.cacheCreation1hInput),
        cacheReadTokens: run.tokenUsage.cacheReadInput ?? 0,
        calls: 1,
        model: normalizeEventMetadata(run.model),
      });
    } catch { /* skip */ }
  }
  return events;
}

interface SvManifest {
  analyzedAt?: string;
  tokenUsage?: {
    diagnosticStatus?: UsageStatus;
    calls?: number;
    inputTokens?: number;
    outputTokens?: number;
    cacheCreationInputTokens?: number;
    cacheCreation1hInputTokens?: number;
    cacheReadInputTokens?: number;
    vendor?: string;
    model?: string;
  };
}

function extractSvEvents(projectDir: string, since?: string, until?: string): TokenEvent[] {
  const events: TokenEvent[] = [];
  const manifestPath = join(resolveLayout(projectDir).sourcevisionDir, "manifest.json");
  try {
    const raw = readFileSync(manifestPath, "utf-8");
    const manifest = JSON.parse(raw) as SvManifest;
    if (!manifest.tokenUsage) return events;
    if (manifest.analyzedAt && !isInRange(manifest.analyzedAt, since, until)) return events;
    events.push({
      timestamp: manifest.analyzedAt ?? new Date().toISOString(),
      command: "analyze",
      package: "sv",
      diagnosticStatus: manifest.tokenUsage.diagnosticStatus,
      inputTokens: manifest.tokenUsage.inputTokens ?? 0,
      outputTokens: manifest.tokenUsage.outputTokens ?? 0,
      cacheCreationTokens: manifest.tokenUsage.cacheCreationInputTokens ?? 0,
      ...cacheWrite1hShare(manifest.tokenUsage.cacheCreationInputTokens ?? 0, manifest.tokenUsage.cacheCreation1hInputTokens),
      cacheReadTokens: manifest.tokenUsage.cacheReadInputTokens ?? 0,
      calls: manifest.tokenUsage.calls ?? 0,
      vendor: normalizeEventMetadata(manifest.tokenUsage.vendor) ?? "unknown",
      model: normalizeEventMetadata(manifest.tokenUsage.model) ?? "unknown",
    });
  } catch { /* skip */ }
  return events;
}

/**
 * Project the dashboard spend ledger into token events.
 *
 * One record is one LLM call the dashboard made, so `calls` is carried through
 * as written rather than assumed to be 1 — a provider that reported its counts
 * after an ask had already timed out contributes a record with `calls: 0`, and
 * inflating that to 1 would double-count the call.
 */
function extractDashboardEvents(
  projectDir: string,
  since?: string,
  until?: string,
): TokenEvent[] {
  const events: TokenEvent[] = [];
  for (const record of readDashboardUsage(projectDir)) {
    if (!isInRange(record.timestamp, since, until)) continue;
    events.push({
      timestamp: record.timestamp,
      command: record.command,
      package: record.command === SIDECAR_COMMAND ? "sidecar" : "web",
      inputTokens: record.inputTokens,
      outputTokens: record.outputTokens,
      cacheCreationTokens: record.cacheCreationTokens,
      ...cacheWrite1hShare(record.cacheCreationTokens, record.cacheCreation1hTokens),
      cacheReadTokens: record.cacheReadTokens,
      calls: record.calls,
      vendor: normalizeEventMetadata(record.vendor),
      model: normalizeEventMetadata(record.model),
    });
  }
  return events;
}

function collectAllEvents(ctx: ServerContext, since?: string, until?: string): TokenEvent[] {
  const logEntries = readLogEntries(ctx.rexDir);
  const rexEvents = extractRexTokenEvents(logEntries, { since, until });
  const henchEvents = extractHenchEvents(ctx.projectDir, since, until);
  const svEvents = extractSvEvents(ctx.projectDir, since, until);
  const dashboardEvents = extractDashboardEvents(ctx.projectDir, since, until);
  return [...rexEvents, ...henchEvents, ...svEvents, ...dashboardEvents].sort(
    (a, b) => a.timestamp.localeCompare(b.timestamp),
  );
}

function resolveSourceMeta(ctx: ServerContext): UtilizationSourceMeta {
  const rexPath = join(ctx.rexDir, "execution-log.jsonl");
  const henchDir = resolveLayout(ctx.projectDir).henchDir;
  const henchPath = join(henchDir, "runs");
  const svDir = resolveLayout(ctx.projectDir).sourcevisionDir;
  const svPath = join(svDir, "manifest.json");
  const dashboardPath = dashboardUsagePath(ctx.projectDir);
  const rexLabel = `${relative(ctx.projectDir, ctx.rexDir)}/execution-log.jsonl`;
  const henchLabel = `${relative(ctx.projectDir, henchDir)}/runs/*.json`;
  const svLabel = `${relative(ctx.projectDir, svDir)}/manifest.json`;
  const dashboardLabel = relative(ctx.projectDir, dashboardPath).split(sep).join("/");
  return {
    rex: existsSync(rexPath) ? rexLabel : `missing (${rexLabel})`,
    hench: existsSync(henchPath) ? henchLabel : `missing (${henchLabel})`,
    sourcevision: existsSync(svPath) ? svLabel : `missing (${svLabel})`,
    dashboard: existsSync(dashboardPath) ? dashboardLabel : `missing (${dashboardLabel})`,
  };
}

// ---------------------------------------------------------------------------
// Aggregation functions
// ---------------------------------------------------------------------------

function eventsToAggregate(events: TokenEvent[]): AggregateTokenUsage {
  const packages = emptyToolBreakdown();
  const byModel: Record<string, MeasuredTokens> = {};
  const measurement: { diagnosticStatus?: UsageStatus } = {};
  const share: Pick<BillableTokens, "cacheCreation1hTokens"> = {};
  const uncoveredByModel: Record<string, BillableTokens> = {};

  for (const ev of events) {
    // attributeToModel gives "unknown" no bucket, so it is priced as unattributed.
    if (ev.uncovered) addTokens((uncoveredByModel[ev.uncovered.model ?? "unknown"] ??= emptyTokens()), ev.uncovered);
    addCacheWrite1h(share, ev);
    carryUsageStatus(measurement, ev.diagnosticStatus);
    addEvent(packages[ev.package], ev);
    attributeToModel(byModel, ev);
  }

  return {
    ...measurement,
    packages,
    totalInputTokens: sumPackages(packages, "inputTokens"),
    totalOutputTokens: sumPackages(packages, "outputTokens"),
    totalCacheCreationTokens: sumPackages(packages, "cacheCreationTokens"),
    ...(share.cacheCreation1hTokens ? { totalCacheCreation1hTokens: share.cacheCreation1hTokens } : {}),
    totalCacheReadTokens: sumPackages(packages, "cacheReadTokens"),
    totalCalls: sumPackages(packages, "calls"),
    byModel,
    ...(Object.keys(uncoveredByModel).length > 0 ? { uncoveredByModel } : {}),
  };
}

interface CommandTokenUsage extends PackageTokenUsage {
  command: string;
  package: TokenPackage;
}

function groupByCommand(events: TokenEvent[]): CommandTokenUsage[] {
  const map = new Map<string, CommandTokenUsage>();
  for (const ev of events) {
    const key = `${ev.package}:${ev.command}`;
    let entry = map.get(key);
    if (!entry) {
      entry = { command: ev.command, package: ev.package, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 0 };
      map.set(key, entry);
    }
    addEvent(entry, ev);
  }
  return Array.from(map.values()).sort(
    (a, b) => (b.inputTokens + b.outputTokens) - (a.inputTokens + a.outputTokens),
  );
}

function aggregateByVendorModel(events: TokenEvent[]): VendorModelUsage[] {
  const map = new Map<string, VendorModelUsage>();

  for (const ev of events) {
    const vendor = normalizeEventMetadata(ev.vendor) ?? "unknown";
    const model = normalizeEventMetadata(ev.model) ?? "unknown";
    const key = `${vendor}:${model}`;

    let entry = map.get(key);
    if (!entry) {
      entry = {
        vendor,
        model,
        inputTokens: 0,
        outputTokens: 0,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
        calls: 0,
        toolBreakdown: emptyToolBreakdown(),
      };
      map.set(key, entry);
    }

    addEvent(entry.toolBreakdown[ev.package], ev);
    addEvent(entry, ev);
  }

  return Array.from(map.values()).sort((a, b) => {
    const tokenDiff = (b.inputTokens + b.outputTokens) - (a.inputTokens + a.outputTokens);
    if (tokenDiff !== 0) return tokenDiff;
    const vendorDiff = a.vendor.localeCompare(b.vendor);
    if (vendorDiff !== 0) return vendorDiff;
    return a.model.localeCompare(b.model);
  });
}

function periodKey(timestamp: string, period: TimePeriod): string {
  const date = new Date(timestamp);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");

  switch (period) {
    case "day":
      return `${year}-${month}-${day}`;
    case "month":
      return `${year}-${month}`;
    case "week": {
      const d = new Date(Date.UTC(year, date.getUTCMonth(), date.getUTCDate()));
      d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
      const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
      const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
      return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
    }
  }
}

interface PeriodBucket {
  period: string;
  usage: AggregateTokenUsage;
  estimatedCost: CostEstimate;
}

function groupByTimePeriod(events: TokenEvent[], period: TimePeriod): PeriodBucket[] {
  const buckets = new Map<string, TokenEvent[]>();
  for (const ev of events) {
    const key = periodKey(ev.timestamp, period);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = [];
      buckets.set(key, bucket);
    }
    bucket.push(ev);
  }

  const result: PeriodBucket[] = [];
  for (const [key, evts] of buckets) {
    const usage = eventsToAggregate(evts);
    result.push({ period: key, usage, estimatedCost: estimateCost(usage) });
  }
  result.sort((a, b) => a.period.localeCompare(b.period));
  return result;
}

function groupUtilizationTrend(
  events: TokenEvent[],
  period: TimePeriod,
): UtilizationTrendBucket[] {
  const buckets = new Map<string, TokenEvent[]>();
  for (const ev of events) {
    const key = periodKey(ev.timestamp, period);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = [];
      buckets.set(key, bucket);
    }
    bucket.push(ev);
  }

  const result: UtilizationTrendBucket[] = [];
  for (const [key, evts] of buckets) {
    const usage = eventsToAggregate(evts);
    const byVendorModel = aggregateByVendorModel(evts);
    result.push({
      period: key,
      totalTokens: usage.totalInputTokens + usage.totalOutputTokens + usage.totalCacheCreationTokens + usage.totalCacheReadTokens,
      byVendorModel,
      toolBreakdown: usage.packages,
      estimatedCost: estimateCost(usage),
    });
  }
  result.sort((a, b) => a.period.localeCompare(b.period));
  return result;
}

// ---------------------------------------------------------------------------
// Budget checking
// ---------------------------------------------------------------------------

interface RexConfig {
  budget?: {
    tokens?: number;
    cost?: number;
    warnAt?: number;
  };
}

function loadRexConfig(rexDir: string): RexConfig | null {
  const configPath = join(rexDir, "config.json");
  if (!existsSync(configPath)) return null;
  try {
    return JSON.parse(readFileSync(configPath, "utf-8")) as RexConfig;
  } catch {
    return null;
  }
}

function checkBudget(usage: AggregateTokenUsage, budget: RexConfig["budget"]): BudgetCheckResult {
  if (!budget) return { severity: "ok", warnings: [] };

  const warnAt = budget.warnAt ?? 80;
  const warnings: string[] = [];
  let tokenStatus: BudgetCheckResult["tokens"];
  let costStatus: BudgetCheckResult["cost"];

  function dimCheck(used: number, limit: number): { percent: number; severity: BudgetSeverity } {
    const percent = (used / limit) * 100;
    const severity: BudgetSeverity =
      percent >= 100 ? "exceeded" : percent >= warnAt ? "warning" : "ok";
    return { percent, severity };
  }

  if (budget.tokens && budget.tokens > 0) {
    const used = usage.totalInputTokens + usage.totalOutputTokens + usage.totalCacheCreationTokens + usage.totalCacheReadTokens;
    const { percent, severity } = dimCheck(used, budget.tokens);
    tokenStatus = { used, budget: budget.tokens, percent, severity };
    if (severity === "exceeded") {
      warnings.push(`Token budget exceeded: ${used.toLocaleString()} of ${budget.tokens.toLocaleString()} (${percent.toFixed(0)}%)`);
    } else if (severity === "warning") {
      warnings.push(`Approaching token budget: ${used.toLocaleString()} of ${budget.tokens.toLocaleString()} (${percent.toFixed(0)}%)`);
    }
  }

  if (budget.cost && budget.cost > 0) {
    const costEstimate = estimateCost(usage);
    const used = costEstimate.totalRaw;
    const { percent, severity } = dimCheck(used, budget.cost);
    costStatus = { used, budget: budget.cost, percent, severity };
    if (severity === "exceeded") {
      warnings.push(`Cost budget exceeded: $${used.toFixed(2)} of $${budget.cost.toFixed(2)} (${percent.toFixed(0)}%)`);
    } else if (severity === "warning") {
      warnings.push(`Approaching cost budget: $${used.toFixed(2)} of $${budget.cost.toFixed(2)} (${percent.toFixed(0)}%)`);
    }
  }

  const severity: BudgetSeverity =
    [tokenStatus?.severity, costStatus?.severity].includes("exceeded")
      ? "exceeded"
      : [tokenStatus?.severity, costStatus?.severity].includes("warning")
        ? "warning"
        : "ok";

  return { severity, tokens: tokenStatus, cost: costStatus, warnings };
}

// ---------------------------------------------------------------------------
// Parse query params
// ---------------------------------------------------------------------------

function parseQuery(url: string): URLSearchParams {
  const idx = url.indexOf("?");
  return idx === -1 ? new URLSearchParams() : new URLSearchParams(url.slice(idx));
}

/** The `?period=` a grouping route buckets by (default `day`), or null once a 400 has refused an unknown one. */
function periodOr400(params: URLSearchParams, res: ServerResponse): TimePeriod | null {
  const period = (params.get("period") || "day") as TimePeriod;
  if (!["day", "week", "month"].includes(period)) {
    errorResponse(res, 400, `Invalid period: ${period}. Use "day", "week", or "month".`);
    return null;
  }
  return period;
}

function loadConfiguredModel(projectDir: string): ConfiguredModel {
  const path = resolveLayout(projectDir).configFile;
  if (!existsSync(path)) return { vendor: DEFAULT_LLM_VENDOR, model: "default" };
  try {
    const raw = readFileSync(path, "utf-8");
    const root = JSON.parse(raw) as Record<string, unknown>;
    const llm = root.llm as Record<string, unknown> | undefined;
    const llmVendor = llm?.vendor;
    const vendor = isLLMVendor(llmVendor) ? llmVendor : DEFAULT_LLM_VENDOR;
    const llmVendorCfg = llm?.[vendor] as Record<string, unknown> | undefined;
    const llmVendorModel = llmVendorCfg?.model;
    if (typeof llmVendorModel === "string" && llmVendorModel) {
      return { vendor, model: llmVendorModel };
    }
    const legacyClaude = root.claude as Record<string, unknown> | undefined;
    if (vendor === LLM_VENDOR.CLAUDE && typeof legacyClaude?.model === "string" && legacyClaude.model) {
      return { vendor, model: legacyClaude.model };
    }
    // Local vendor with no model configured — LM Studio uses whatever is loaded
    if (vendor === LLM_VENDOR.LOCAL) {
      return { vendor, model: "default (LM Studio)" };
    }
    return { vendor, model: "default" };
  } catch {
    return { vendor: DEFAULT_LLM_VENDOR, model: "default" };
  }
}

function loadWeeklyBudgetConfig(
  projectDir: string,
): {
  config?: WeeklyBudgetConfig;
  hasConfiguredBudget: boolean;
  validationErrors: WeeklyBudgetValidationError[];
} {
  const path = resolveLayout(projectDir).configFile;
  if (!existsSync(path)) {
    return { config: undefined, hasConfiguredBudget: false, validationErrors: [] };
  }
  try {
    const raw = readFileSync(path, "utf-8");
    const root = JSON.parse(raw) as Record<string, unknown>;
    const tokenUsage = isRecord(root.tokenUsage) ? root.tokenUsage : undefined;
    const hasConfiguredBudget = tokenUsage ? Object.hasOwn(tokenUsage, "weeklyBudget") : false;
    const normalized = normalizeWeeklyBudgetConfig(tokenUsage?.weeklyBudget);
    return {
      config: normalized.config,
      hasConfiguredBudget,
      validationErrors: normalized.validationErrors,
    };
  } catch {
    return { config: undefined, hasConfiguredBudget: false, validationErrors: [] };
  }
}

/**
 * Resolve weekly budget using deterministic fallback order:
 * 1) vendor + model
 * 2) vendor default
 * 3) global default
 * 4) explicit missing budget sentinel
 */
export function resolveWeeklyBudget(
  configured: ConfiguredModel,
  budgetConfig?: WeeklyBudgetConfig,
  options?: {
    hasConfiguredBudget?: boolean;
    validationErrors?: WeeklyBudgetValidationError[];
  },
): WeeklyBudgetResolution {
  const vendor = normalizeBudgetKey(configured.vendor);
  const model = normalizeBudgetKey(configured.model);
  const normalizedConfig = normalizeWeeklyBudgetConfig(budgetConfig).config;
  const hasConfiguredBudget = options?.hasConfiguredBudget ?? !!budgetConfig;
  const hasValidationErrors = (options?.validationErrors?.length ?? 0) > 0;

  if (normalizedConfig && vendor && model) {
    const vendorScope = normalizedConfig.vendors?.[vendor];
    const modelBudget = vendorScope?.models?.[model];
    if (isValidBudget(modelBudget)) {
      return { budget: modelBudget, source: "vendor_model" };
    }

    if (isValidBudget(vendorScope?.default)) {
      return {
        budget: vendorScope.default,
        source: "vendor_default",
        reasonCode: "fallback_model_budget_missing_or_invalid",
      };
    }

    if (isValidBudget(normalizedConfig.globalDefault)) {
      return {
        budget: normalizedConfig.globalDefault,
        source: "global_default",
        reasonCode: "fallback_vendor_budget_missing_or_invalid",
      };
    }
  }

  if (!hasConfiguredBudget) {
    return {
      budget: null,
      source: "missing_budget",
      reasonCode: "missing_budget_config_not_set",
    };
  }
  if (hasValidationErrors) {
    return {
      budget: null,
      source: "missing_budget",
      reasonCode: "missing_budget_invalid_config",
    };
  }
  return {
    budget: null,
    source: "missing_budget",
    reasonCode: "missing_budget_no_valid_match",
  };
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

/**
 * Lazy cache instance, created on first request.
 * Module-scoped because there is only one web server per process.
 */
let aggregationCache: AggregationResultCache | null = null;

function getAggregationCache(ctx: ServerContext): AggregationResultCache {
  if (!aggregationCache) {
    aggregationCache = new AggregationResultCache(ctx.projectDir, ctx.rexDir);
  }
  return aggregationCache;
}

/** Reset the module-level cache (for testing). */
export function resetAggregationCache(): void {
  aggregationCache?.invalidate();
  aggregationCache = null;
}

/**
 * Build a cache key from query scope parameters.
 * Encodes all parameters that affect the events result.
 */
function eventsCacheKey(since?: string, until?: string): string {
  return `events:${since ?? ""}:${until ?? ""}`;
}

/**
 * Get cached events or collect fresh ones. The cache automatically
 * invalidates when source files (hench runs, rex log, sv manifest) change.
 */
async function getCachedEvents(
  ctx: ServerContext,
  since?: string,
  until?: string,
): Promise<TokenEvent[]> {
  const cache = getAggregationCache(ctx);
  return cache.getOrCompute(
    eventsCacheKey(since, until),
    () => collectAllEvents(ctx, since, until),
  );
}

/** Handle token usage API requests. Returns true if the request was handled. */
export async function handleTokenUsageRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
): Promise<boolean> {
  const url = req.url || "/";
  const method = req.method || "GET";

  if (!url.startsWith(TOKEN_PREFIX) || method !== "GET") return false;

  const fullPath = url.slice(TOKEN_PREFIX.length);
  const qIdx = fullPath.indexOf("?");
  const path = qIdx === -1 ? fullPath : fullPath.slice(0, qIdx);
  const params = parseQuery(url);
  const since = params.get("since") || undefined;
  const until = params.get("until") || undefined;

  // GET /api/token/summary — aggregate usage with cost estimate
  if (path === "summary") {
    const events = await getCachedEvents(ctx, since, until);
    const usage = eventsToAggregate(events);
    const cost = estimateCost(usage);
    jsonResponse(res, 200, { usage, cost, eventCount: events.length });
    return true;
  }

  // GET /api/token/events — raw event list (?offset=N&limit=N&package=...)
  if (path === "events") {
    const events = await getCachedEvents(ctx, since, until);
    const pkg = params.get("package") || undefined;
    const filtered = pkg ? events.filter((e) => e.package === pkg) : events;
    const total = filtered.length;

    // Support pagination via ?offset=N&limit=N
    const { offset, limit } = pageParams(params);

    if (offset > 0 || limit > 0) {
      const sliced = limit > 0
        ? filtered.slice(offset, offset + limit)
        : filtered.slice(offset);
      jsonResponse(res, 200, {
        events: sliced,
        pagination: { offset, limit: limit || total - offset, total },
      });
    } else {
      jsonResponse(res, 200, { events: filtered });
    }
    return true;
  }

  // GET /api/token/by-command — grouped by command
  if (path === "by-command") {
    const events = await getCachedEvents(ctx, since, until);
    const commands = groupByCommand(events);
    jsonResponse(res, 200, { commands });
    return true;
  }

  // GET /api/token/by-period — grouped by time period
  if (path === "by-period") {
    const period = periodOr400(params, res);
    if (!period) return true;
    const events = await getCachedEvents(ctx, since, until);
    const buckets = groupByTimePeriod(events, period);
    jsonResponse(res, 200, { period, buckets });
    return true;
  }

  // GET /api/token/budget — budget status
  if (path === "budget") {
    const events = await getCachedEvents(ctx, since, until);
    const usage = eventsToAggregate(events);
    const config = loadRexConfig(ctx.rexDir);
    const result = checkBudget(usage, config?.budget);
    const cost = estimateCost(usage);
    jsonResponse(res, 200, { budget: result, usage, cost });
    return true;
  }

  // GET /api/token/utilization — config + usage grouped by vendor/model
  if (path === "utilization") {
    const period = periodOr400(params, res);
    if (!period) return true;

    const configured = loadConfiguredModel(ctx.projectDir);
    const events = await getCachedEvents(ctx, since, until);
    const usage = eventsToAggregate(events);
    const byVendorModel = aggregateByVendorModel(events);
    const trend = groupUtilizationTrend(events, period);
    const commands = groupByCommand(events);
    const budget = checkBudget(usage, loadRexConfig(ctx.rexDir)?.budget);
    const weeklyBudgetConfig = loadWeeklyBudgetConfig(ctx.projectDir);
    const weeklyBudget = resolveWeeklyBudget(
      configured,
      weeklyBudgetConfig.config,
      {
        hasConfiguredBudget: weeklyBudgetConfig.hasConfiguredBudget,
        validationErrors: weeklyBudgetConfig.validationErrors,
      },
    );
    const source = resolveSourceMeta(ctx);

    jsonResponse(res, 200, {
      configured,
      source,
      weeklyBudget,
      weeklyBudgetValidationErrors: weeklyBudgetConfig.validationErrors,
      period,
      window: {
        since: since ?? null,
        until: until ?? null,
      },
      usage,
      cost: estimateCost(usage),
      byVendorModel,
      trend,
      commands,
      budget,
      eventCount: events.length,
    });
    return true;
  }

  return false;
}
