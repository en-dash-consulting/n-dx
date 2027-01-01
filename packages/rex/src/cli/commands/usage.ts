import { CLIError, info, result, warn } from "@n-dx/llm-client";
import {
  aggregateTokenUsage,
  estimateCost,
  collectTokenEvents,
  groupByCommand,
  groupByTimePeriod,
  checkBudget,
  totalTokens,
} from "../../core/token-usage.js";
import { loadTokenUsageConfig, readTokenUsageLog } from "../../core/token-store.js";
import { formatAggregateTokenUsage, formatBudgetWarnings } from "./token-format.js";
import { BudgetExceededError } from "./token-errors.js";
import type {
  AggregateTokenUsage,
  TokenUsageFilter,
  CommandTokenUsage,
  CostEstimate,
  TimePeriod,
  PeriodBucket,
} from "../../core/token-usage.js";
import { resolveRexPaths } from "../../store/index.js";

const VALID_FORMATS = ["json", "tree"] as const;
const VALID_GROUPS: TimePeriod[] = ["day", "week", "month"];

function usageNote(status?: AggregateTokenUsage["diagnosticStatus"]): string {
  return status && status !== "complete" ? ` (usage ${status}; recorded tokens only)` : "";
}

/** Format a number with locale-aware commas. */
function fmt(n: number): string {
  return n.toLocaleString();
}

/**
 * Render the billed-token split for one usage record. Cache segments appear
 * only when non-zero, so a project that never caches keeps the familiar
 * "N in / N out" shape.
 */
function splitTokens(usage: {
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
}): string {
  const parts = [`${fmt(usage.inputTokens)} in`, `${fmt(usage.outputTokens)} out`];
  if (usage.cacheCreationTokens > 0) parts.push(`${fmt(usage.cacheCreationTokens)} cache write`);
  if (usage.cacheReadTokens > 0) parts.push(`${fmt(usage.cacheReadTokens)} cache read`);
  return parts.join(" / ");
}

/**
 * Format detailed per-package breakdown for tree output.
 * Shows input/output split and call count for each package with usage.
 */
function formatPackageDetail(usage: AggregateTokenUsage): string[] {
  const lines: string[] = [];
  const entries: Array<{ name: string; pkg: typeof usage.packages.rex; unit: string }> = [
    { name: "rex", pkg: usage.packages.rex, unit: "calls" },
    { name: "hench", pkg: usage.packages.hench, unit: "runs" },
    { name: "sv", pkg: usage.packages.sv, unit: "calls" },
  ];

  for (const { name, pkg, unit } of entries) {
    const total = totalTokens(pkg);
    if (total === 0 && pkg.calls === 0 && !pkg.diagnosticStatus) continue;
    // Hench's headline unit is runs; its calls count turns and stays available
    // in the JSON output rather than being printed under the wrong label.
    const count = unit === "runs" ? pkg.runs ?? pkg.calls : pkg.calls;
    lines.push(
      `  ${name}: ${fmt(total)} tokens (${splitTokens(pkg)})${usageNote(pkg.diagnosticStatus)} — ${count} ${unit}`,
    );
  }

  return lines;
}

/**
 * Format per-command breakdown for tree output.
 */
function formatCommandDetail(commands: CommandTokenUsage[]): string[] {
  const lines: string[] = [];

  for (const cmd of commands) {
    const total = totalTokens(cmd);
    const unit = cmd.package === "hench" ? "runs" : "calls";
    const count = cmd.package === "hench" ? cmd.runs ?? cmd.calls : cmd.calls;
    lines.push(
      `  ${cmd.package} ${cmd.command}: ${fmt(total)} tokens (${splitTokens(cmd)})${usageNote(cmd.diagnosticStatus)} — ${count} ${unit}`,
    );
  }

  return lines;
}

/**
 * Format the per-model cost split.
 *
 * This replaces a flat "(based on Sonnet pricing)" caveat. That caveat was
 * honest but useless: it told the reader the number was wrong without telling
 * them by how much or for which runs. Naming the model behind each line, and
 * marking the ones that had to be guessed, says the same thing usefully.
 */
function formatCostDetail(cost: CostEstimate): string[] {
  const lines: string[] = [];

  for (const line of cost.byModel) {
    if (line.totalRaw === 0 && !line.measurementStatus) continue;
    const label = line.known
      ? line.model
      : `${line.model} (priced as ${line.pricedAs})`;
    lines.push(`  ${label}: ${line.total ?? `$${line.totalRaw.toFixed(2)}`} — ${fmt(line.tokens)} tokens`);
  }

  return lines;
}

/**
 * Format period buckets for tree output.
 */
function formatPeriodBuckets(buckets: PeriodBucket[]): string[] {
  const lines: string[] = [];

  for (const bucket of buckets) {
    const u = bucket.usage;
    const total =
      u.totalInputTokens +
      u.totalOutputTokens +
      u.totalCacheCreationTokens +
      u.totalCacheReadTokens;
    lines.push(
      `  ${bucket.period}: ${fmt(total)} tokens (${splitTokens({
        inputTokens: u.totalInputTokens,
        outputTokens: u.totalOutputTokens,
        cacheCreationTokens: u.totalCacheCreationTokens,
        cacheReadTokens: u.totalCacheReadTokens,
      })}) — ${bucket.estimatedCost.total}`,
    );
  }

  return lines;
}

export async function cmdUsage(
  dir: string,
  flags: Record<string, string>,
): Promise<void> {
  const format = flags.format;
  const group = flags.group as TimePeriod | undefined;

  if (format && !VALID_FORMATS.includes(format as (typeof VALID_FORMATS)[number])) {
    throw new CLIError(
      `Unknown format: "${format}"`,
      `Valid formats: ${VALID_FORMATS.join(", ")}`,
    );
  }

  if (group && !VALID_GROUPS.includes(group)) {
    throw new CLIError(
      `Unknown group period: "${group}"`,
      `Valid periods: ${VALID_GROUPS.join(", ")}`,
    );
  }

  const rexDir = resolveRexPaths(dir).rexDir;

  // Build time filter
  const tokenFilter: TokenUsageFilter = {};
  if (flags.since) tokenFilter.since = flags.since;
  if (flags.until) tokenFilter.until = flags.until;

  const logEntries = await readTokenUsageLog(rexDir);

  // Collect individual events for command and period breakdowns
  const events = await collectTokenEvents(logEntries, dir, tokenFilter);
  const commands = groupByCommand(events);

  // Aggregate totals (reuse existing infrastructure)
  const usage = await aggregateTokenUsage(logEntries, dir, tokenFilter);
  const cost = estimateCost(usage);

  // Period grouping (optional)
  const periodBuckets = group ? groupByTimePeriod(events, group) : undefined;

  // Budget checking
  const config = await loadTokenUsageConfig(rexDir);
  const budgetResult = config.budget
    ? checkBudget(usage, config.budget)
    : undefined;

  if (format === "json") {
    const output: Record<string, unknown> = { ...usage };
    output.estimatedCost = {
      total: cost.total,
      inputCost: cost.inputCost,
      outputCost: cost.outputCost,
      cacheWriteCost: cost.cacheWriteCost,
      cacheReadCost: cost.cacheReadCost,
      // Which model each dollar came from — the point of the whole estimate
      // once more than one model is in play.
      byModel: cost.byModel,
      fullyAttributed: cost.fullyAttributed,
      measurementStatus: cost.measurementStatus,
      measurementComplete: cost.measurementComplete,
    };

    // Per-command breakdown
    // Both counts survive into JSON: `runs` (hench only) for the human unit,
    // `calls` for the turn count downstream consumers still need.
    output.commands = commands.map((cmd) => ({
      package: cmd.package,
      command: cmd.command,
      inputTokens: cmd.inputTokens,
      outputTokens: cmd.outputTokens,
      cacheCreationTokens: cmd.cacheCreationTokens,
      cacheCreation1hTokens: cmd.cacheCreation1hTokens,
      cacheReadTokens: cmd.cacheReadTokens,
      diagnosticStatus: cmd.diagnosticStatus,
      byModel: cmd.byModel,
      calls: cmd.calls,
      ...(cmd.runs !== undefined ? { runs: cmd.runs } : {}),
    }));

    // Period breakdown (if --group specified)
    if (periodBuckets) {
      output.periods = periodBuckets.map((b) => ({
        period: b.period,
        ...b.usage,
        estimatedCost: {
          total: b.estimatedCost.total,
          measurementStatus: b.estimatedCost.measurementStatus,
          measurementComplete: b.estimatedCost.measurementComplete,
          inputCost: b.estimatedCost.inputCost,
          outputCost: b.estimatedCost.outputCost,
          cacheWriteCost: b.estimatedCost.cacheWriteCost,
          cacheReadCost: b.estimatedCost.cacheReadCost,
        },
      }));
      output.group = group;
    }

    // Only include filter if filters were applied
    if (tokenFilter.since || tokenFilter.until) {
      const filter: Record<string, string> = {};
      if (tokenFilter.since) filter.since = tokenFilter.since;
      if (tokenFilter.until) filter.until = tokenFilter.until;
      output.filter = filter;
    }

    // Budget status (when configured)
    if (budgetResult) {
      output.budget = {
        severity: budgetResult.severity,
        tokens: budgetResult.tokens,
        cost: budgetResult.cost,
        warnings: budgetResult.warnings,
      };
    }

    result(JSON.stringify(output, null, 2));
    return;
  }

  // Tree output
  for (const line of formatAggregateTokenUsage(usage)) {
    result(line);
  }

  // Detailed output (only when there is data)
  const total = usage.totalInputTokens + usage.totalOutputTokens + usage.totalCacheCreationTokens + usage.totalCacheReadTokens;
  if (total > 0 || usage.totalCalls > 0 || usage.diagnosticStatus) {
    // Per-package breakdown
    info("");
    info("By package:");
    for (const line of formatPackageDetail(usage)) {
      info(line);
    }

    // Per-command breakdown
    if (commands.length > 0) {
      info("");
      info("By command:");
      for (const line of formatCommandDetail(commands)) {
        info(line);
      }
    }

    // Period breakdown
    if (periodBuckets && periodBuckets.length > 0) {
      info("");
      info(`By ${group}:`);
      for (const line of formatPeriodBuckets(periodBuckets)) {
        info(line);
      }
    }

    // Cost estimation
    info("");
    info(`Estimated cost: ${cost.total}`);
    for (const line of formatCostDetail(cost)) {
      info(line);
    }
  }

  // Filter notice
  if (tokenFilter.since || tokenFilter.until) {
    const parts: string[] = [];
    if (tokenFilter.since) parts.push(`since ${tokenFilter.since}`);
    if (tokenFilter.until) parts.push(`until ${tokenFilter.until}`);
    info(`  (filtered: ${parts.join(", ")})`);
  }

  // Budget warnings
  if (budgetResult) {
    const budgetLines = formatBudgetWarnings(budgetResult);
    if (budgetLines.length > 0) {
      warn("");
      for (const line of budgetLines) {
        warn(line);
      }
    }

    if (budgetResult.severity === "exceeded" && config.budget?.abort) {
      throw new BudgetExceededError(budgetResult.warnings);
    }
  }
}
