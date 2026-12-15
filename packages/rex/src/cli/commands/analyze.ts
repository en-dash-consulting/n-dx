import { join, resolve } from "node:path";
import { access, readFile, unlink } from "node:fs/promises";
import { cleanGeneratedShortTitle, dropClashingShortTitles } from "../../core/short-title.js";
import { scheduleShortTitles } from "../../analyze/index.js";
import { atomicWriteJSON } from "../../store/atomic-write.js";
import { randomUUID } from "node:crypto";
// withSelfHealTag comes through the store barrel rather than
// store/self-heal-tag.js directly: cli/commands/ has a capped bypass surface
// (tests/integration/domain-layer-boundary.test.ts), and the barrel is already
// on it, so this needs no new tracked exception.
import { resolveStore, ensureLegacyPrdMigrated, withSelfHealTag, resolveRexPaths } from "../../store/index.js";
import { isV2Dir } from "./v2-cli.js";
import { addChanges, report } from "./add-change.js";
import { changeInputsFromProposals, type ProposedWork } from "../../recommend/changes-from-proposals.js";
import { stampModified, type StampActor } from "../../core/sync.js";
import { resolveStampActor } from "../../core/identity.js";

import { CLIError } from "../errors.js";
import { parseIntSafe } from "../validate-input.js";
import { info, warn, result, startSpinner, withCommandProgressReporter } from "../output.js";
import { enforceBudgetPreflight } from "./budget-preflight.js";
import {
  scanTests,
  scanDocs,
  scanSourceVision,
  scanPackageJson,
  scanGoMod,
  reconcile,
  buildProposals,
  deduplicateScanResults,
  reasonFromFiles,
  reasonFromScanResults,
  emptyAnalyzeTokenUsage,
  formatDiff,
  DEFAULT_MODEL,
  DEFAULT_CODEX_MODEL,
  setLLMConfig,
  setClaudeConfig,
  setProjectDir,
  getAuthMode,
  getLLMVendor,
  getUsageScope,
  applyDecompositionPass,
  applyConsolidationGuard,
  pickLoEFields,
} from "../../analyze/index.js";
import type { ScanResult, Proposal } from "../../analyze/index.js";
import type { PRDItem, AnalyzeTokenUsage, LoEConfig } from "../../schema/index.js";
import { LOE_DEFAULTS } from "../../schema/index.js";
import type { BatchAcceptanceRecord } from "../../analyze/index.js";
import type { PRDStore } from "../../store/index.js";
import { loadClaudeConfig, loadLLMConfig } from "../../store/project-config.js";
import { DEFAULT_LLM_VENDOR, LLM_VENDOR, isLLMVendor, printVendorModelHeader, priceTokens, resolveModelPricing, resolveVendorModel, cyan, yellow, dim } from "@n-dx/llm-client";
import { formatTaskLoE, formatTaskLoERationale } from "./format-loe.js";
import { resolveVendorCompatibleRexModel } from "../model-resolution.js";

const PENDING_FILE = "pending-proposals.json";
/**
 * Sentinel file written before acceptance starts and removed after completion.
 * If this file exists on load, the previous accept was interrupted mid-write,
 * indicating the pending-proposals and PRD may be in an inconsistent state.
 */
const ACCEPT_SENTINEL = ".accepting";
const UNKNOWN_PROVIDER_METADATA = "unknown";

function normalizeProviderMetadata(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * What one analyze run's tokens cost in USD, at the model that answered — or
 * `undefined` when that cannot be known.
 *
 * Written into the `analyze_token_usage` log entry by the command that spent
 * it. `ndx`'s run summary sits at the orchestration tier and cannot import the
 * price table from `@n-dx/llm-client` at all, and a second copy of that table
 * would drift from the first — so the spender records the figure and readers
 * only read it.
 *
 * ## Why unknown is returned rather than priced
 *
 * Two inputs can be missing, and neither announces itself:
 *
 * - **The model is not in the price table.** `resolveModelPricing` answers with
 *   fallback rates and `known: false` rather than throwing, so pricing against
 *   its `pricing` field alone turns a guess into a dollar figure.
 * - **The provider omitted usage.** A run can report calls with every token
 *   count at zero, which prices to exactly `0`.
 *
 * Both used to reach the log as a number, and the run summary presents whatever
 * number it finds as actual spend — so a guess and a gap both read as
 * measurement. `undefined` is dropped by `JSON.stringify`, leaving the key off
 * the entry, and `formatCost` renders a missing cost as "not recorded". An
 * operator reading "not recorded" knows to go and look; one reading "$0.00"
 * does not.
 *
 * A genuinely free run is not a case this has to separate out: the only caller
 * logs at all when `calls > 0`, and a call that spent nothing does not happen.
 */
export function priceAnalyzeTokenUsage(
  usage: AnalyzeTokenUsage,
  model: string,
): number | undefined {
  const { pricing, known } = resolveModelPricing(model);
  if (!known) return undefined;

  const tokens = {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheCreationTokens: usage.cacheCreationInputTokens ?? 0,
    cacheReadTokens: usage.cacheReadInputTokens ?? 0,
  };
  const billed =
    tokens.inputTokens + tokens.outputTokens + tokens.cacheCreationTokens + tokens.cacheReadTokens;
  if (billed === 0) return undefined;

  return priceTokens(tokens, pricing).totalRaw;
}

function resolveAnalyzeTokenEventMetadata(
  llmConfig: Awaited<ReturnType<typeof loadLLMConfig>>,
  requestedModel?: string,
): { vendor: string; model: string } {
  const vendor = normalizeProviderMetadata(getLLMVendor()) ?? UNKNOWN_PROVIDER_METADATA;
  const explicitModel = normalizeProviderMetadata(requestedModel);
  if (explicitModel) {
    return { vendor, model: explicitModel };
  }

  if (isLLMVendor(vendor) && vendor !== LLM_VENDOR.LOCAL) {
    return {
      vendor,
      model: normalizeProviderMetadata(resolveVendorModel(vendor, llmConfig))
        ?? (vendor === LLM_VENDOR.CODEX ? DEFAULT_CODEX_MODEL : DEFAULT_MODEL),
    };
  }

  if (vendor === LLM_VENDOR.LOCAL) {
    return {
      vendor,
      model: normalizeProviderMetadata(resolveVendorModel(LLM_VENDOR.LOCAL, llmConfig)) ?? LLM_VENDOR.LOCAL,
    };
  }

  return {
    vendor,
    model: UNKNOWN_PROVIDER_METADATA,
  };
}

/** Format token usage for display. Returns empty string when no tokens were used. */
export function formatTokenUsage(usage: AnalyzeTokenUsage): string {
  if (usage.calls === 0 || (usage.inputTokens === 0 && usage.outputTokens === 0)) {
    return "";
  }

  const total = usage.inputTokens + usage.outputTokens;
  const parts = [
    `${total.toLocaleString()} tokens`,
    `(${usage.inputTokens.toLocaleString()} in`,
    `/ ${usage.outputTokens.toLocaleString()} out)`,
  ];

  if (usage.calls > 1) {
    parts.push(`across ${usage.calls} LLM calls`);
  }

  return parts.join(" ");
}

async function hasRexDir(dir: string): Promise<boolean> {
  try {
    await access(resolveRexPaths(dir).rexDir);
    return true;
  } catch {
    return false;
  }
}

function formatProposals(proposals: Proposal[], thresholdWeeks?: number): string {
  const lines: string[] = [];
  for (const p of proposals) {
    lines.push(`${cyan("[epic]")} ${p.epic.title} ${dim(`(from: ${p.epic.source})`)}`);
    for (const f of p.features) {
      lines.push(`  ${yellow("[feature]")} ${f.title} ${dim(`(from: ${f.source})`)}`);
      for (const t of f.tasks) {
        const pri = t.priority ? ` [${t.priority}]` : "";
        if (t.decomposition) {
          const loeLabel = t.loe !== undefined ? `${t.loe}w` : "?";
          const thresholdLabel = `${t.decomposition.thresholdWeeks}w`;
          lines.push(`    ${dim("[task]")} ${t.title}${pri} ⚡ decomposed (LoE: ${loeLabel} > ${thresholdLabel} threshold)`);
          for (const child of t.decomposition.children) {
            const childPri = child.priority ? ` [${child.priority}]` : "";
            const childLoe = formatTaskLoE(child, thresholdWeeks);
            lines.push(`      ↳ ${child.title}${childPri}${childLoe}`);
            const childRationale = formatTaskLoERationale(child, "         ");
            if (childRationale) lines.push(childRationale);
          }
        } else {
          const loe = formatTaskLoE(t, thresholdWeeks);
          lines.push(`    ${dim("[task]")} ${t.title}${pri}${loe} ${dim(`(from: ${t.sourceFile})`)}`);
          const rationale = formatTaskLoERationale(t, "      ");
          if (rationale) lines.push(rationale);
        }
      }
    }
  }
  return lines.join("\n");
}

async function savePending(dir: string, proposals: Proposal[]): Promise<void> {
  const filePath = join(resolveRexPaths(dir).rexDir, PENDING_FILE);
  await atomicWriteJSON(filePath, proposals);
}

async function loadPending(dir: string): Promise<Proposal[] | null> {
  const filePath = join(resolveRexPaths(dir).rexDir, PENDING_FILE);
  try {
    const raw = await readFile(filePath, "utf-8");
    return JSON.parse(raw) as Proposal[];
  } catch {
    return null;
  }
}

async function clearPending(dir: string): Promise<void> {
  try {
    await unlink(join(resolveRexPaths(dir).rexDir, PENDING_FILE));
  } catch {
    // Already gone
  }
}

/** Write sentinel file indicating an accept is in progress. */
async function writeSentinel(dir: string): Promise<void> {
  const { writeFile } = await import("node:fs/promises");
  await writeFile(
    join(resolveRexPaths(dir).rexDir, ACCEPT_SENTINEL),
    JSON.stringify({ startedAt: new Date().toISOString(), pid: process.pid }),
  );
}

/** Remove sentinel file after successful accept. */
async function clearSentinel(dir: string): Promise<void> {
  try {
    await unlink(join(resolveRexPaths(dir).rexDir, ACCEPT_SENTINEL));
  } catch {
    // Already gone
  }
}

/**
 * Check for stale accept sentinel indicating a crashed accept.
 * Returns true if a sentinel was found (caller should warn).
 */
async function checkSentinel(dir: string): Promise<boolean> {
  try {
    await access(join(resolveRexPaths(dir).rexDir, ACCEPT_SENTINEL));
    return true;
  } catch {
    return false;
  }
}

/**
 * Turn proposals into the PRD items an accept inserts, fully nested.
 *
 * Each epic arrives with its features attached, and each feature with its
 * tasks, so the caller can insert the whole batch in a single transaction and
 * the serializer writes every item in its final shape. Building the levels
 * separately — the shape `store.addItem` per item produced — puts childless
 * epics on disk as `<slug>.md` leaves that a later write must delete, which is
 * what tripped the stale-save guard. See {@link acceptProposals}.
 *
 * Items are stamped here, outside the transaction, because resolving the actor
 * can shell out to git and the PRD lock should not be held across that.
 *
 * Exported for tests: the nesting is the property that prevents the churn, and
 * it is worth asserting directly rather than through timing.
 */
/** `{ shortTitle }` when the proposal's node carries a usable generated one, else nothing. */
function generatedShortTitle(node: { title: string; shortTitle?: string }): { shortTitle?: string } {
  const shortTitle = cleanGeneratedShortTitle(node.shortTitle, node.title);
  return shortTitle ? { shortTitle } : {};
}

export async function buildAcceptedItems(proposals: Proposal[], actor?: StampActor): Promise<{
  items: PRDItem[];
  addedCount: number;
  completedCount: number;
}> {
  const items: PRDItem[] = [];
  let addedCount = 0;
  let completedCount = 0;

  // `withSelfHealTag` then `stampModified`, in that order, is what the store's
  // addItem applied to each item — preserved here so switching to a batch
  // insert does not quietly change item metadata.
  const prepare = async (item: PRDItem): Promise<PRDItem> => stampModified(withSelfHealTag(item), undefined, actor);

  const count = (status: string): void => {
    addedCount++;
    if (status === "completed") completedCount++;
  };

  for (const p of proposals) {
    const epicStatus = p.epic.status ?? "pending";
    const features: PRDItem[] = [];

    for (const f of p.features) {
      const featureStatus = f.status ?? "pending";
      const tasks: PRDItem[] = [];

      for (const t of f.tasks) {
        const taskStatus = t.status ?? "pending";
        tasks.push(await prepare({
          id: randomUUID(),
          title: t.title,
          level: "task",
          status: taskStatus,
          source: t.source,
          ...generatedShortTitle(t),
          ...(t.summary ? { summary: t.summary } : {}),
          description: t.description,
          acceptanceCriteria: t.acceptanceCriteria,
          priority: t.priority as PRDItem["priority"],
          tags: t.tags,
          // LoE fields — optional, present when the LLM included estimates
          ...pickLoEFields(t),
          ...(taskStatus === "completed" && { completedAt: new Date().toISOString() }),
        }));
        count(taskStatus);
      }

      features.push(await prepare({
        id: randomUUID(),
        title: f.title,
        level: "feature",
        status: featureStatus,
        source: f.source,
        ...generatedShortTitle(f),
        ...(f.summary ? { summary: f.summary } : {}),
        description: f.description,
        ...(featureStatus === "completed" && { completedAt: new Date().toISOString() }),
        ...(tasks.length > 0 && { children: tasks }),
      }));
      count(featureStatus);
    }

    items.push(await prepare({
      id: randomUUID(),
      title: p.epic.title,
      level: "epic",
      status: epicStatus,
      source: p.epic.source,
      description: p.epic.description,
      ...(epicStatus === "completed" && { completedAt: new Date().toISOString() }),
      ...(features.length > 0 && { children: features }),
    }));
    count(epicStatus);
  }

  return { items, addedCount, completedCount };
}

async function acceptProposals(
  dir: string,
  proposals: Proposal[],
  batchRecord?: BatchAcceptanceRecord,
): Promise<void> {
  if (!(await hasRexDir(dir))) {
    throw new CLIError(
      `Rex directory not found in ${dir}`,
      "Run 'n-dx init' to set up the project, or 'rex init' if using rex standalone.",
    );
  }

  // Check for stale sentinel from a crashed previous accept
  if (await checkSentinel(dir)) {
    warn(
      "Detected incomplete previous accept (stale sentinel file).\n" +
      "The PRD may contain partially-added proposals. Review with 'rex status'\n" +
      "before continuing. Clearing stale sentinel and pending proposals.",
    );
    await clearSentinel(dir);
    await clearPending(dir);
    return;
  }

  const rexDir = resolveRexPaths(dir).rexDir;
  const store = await resolveStore(rexDir);

  // Write sentinel before starting — if we crash between here and
  // clearSentinel(), the next run will detect the inconsistency.
  await writeSentinel(dir);

  if (await isV2Dir(dir)) {
    await acceptProposalsAsChanges(dir, proposals, store, batchRecord);
    await clearPending(dir);
    await clearSentinel(dir);
    return;
  }

  const { items, addedCount, completedCount } = await buildAcceptedItems(proposals, await resolveStampActor(rexDir));

  // One transaction for the whole accept, not one per item. Beyond halving the
  // I/O, this is what keeps the intermediate shapes off disk: an epic inserted
  // before its features serializes to the leaf `<slug>.md`, and the transaction
  // that adds the first feature then has to DELETE that leaf to promote the
  // epic to `<slug>/index.md`. The stale-save guard weighs every such deletion
  // against the transaction's own load time with a 2 ms tolerance, and the
  // leaf's mtime lands inside that window by well under a millisecond — so
  // under the full suite's I/O pressure the timestamp drifted past it and the
  // accept died claiming another writer's work was about to be destroyed. It
  // was its own. Inserting the finished tree once emits the final shape
  // directly, so no leaf is ever written and there is nothing to weigh.
  await store.withTransaction(async (doc) => {
    // A short title the model wrote that an open item already shows is dropped, not refused.
    dropClashingShortTitles(doc.items, items);
    doc.items.push(...items);
  });
  // Whatever the proposal call left unnamed is named after the write, in one call.
  const unnamed: Array<{ id: string; title: string }> = [];
  const collect = (item: PRDItem): void => {
    if (!item.shortTitle) unnamed.push({ id: item.id, title: item.title });
    for (const child of item.children ?? []) collect(child);
  };
  for (const item of items) collect(item);
  void scheduleShortTitles({ store, projectDir: dir, rexDir, items: unnamed });

  // Log batch acceptance with detailed record when available
  const logDetail = batchRecord
    ? JSON.stringify({
        ...batchRecord,
        addedItemCount: addedCount,
      })
    : `Added ${addedCount} items from analysis`;

  await store.appendLog({
    timestamp: new Date().toISOString(),
    event: "analyze_accept",
    detail: logDetail,
  });

  await clearPending(dir);
  await clearSentinel(dir);

  // Show formatted summary when batch record is available, else simple message
  if (batchRecord) {
    const { formatBatchSummary } = await import("./chunked-review.js");
    // Update the record with actual item count from insertion
    const finalRecord = { ...batchRecord, acceptedItemCount: addedCount };
    result(formatBatchSummary(finalRecord));
  } else {
    result(`Added ${addedCount} items to PRD.`);
  }

  if (completedCount > 0) {
    const pendingCount = addedCount - completedCount;
    info(`Baseline: ${completedCount} items marked completed (existing code), ${pendingCount} pending (gaps/improvements).`);
  }
}

/**
 * Accept into a v2 tree: every proposal becomes a change, never an epic.
 *
 * A proposal's epic and features are containers, and the change layer has
 * none, so only the leaves — the proposed tasks — are created, one change
 * each, through the same `rex add` door (`cli/commands/add-change.ts`). Each
 * lands in the Inbox and the placement rules rank the capability or constraint
 * it amends or touches, so a scanner's finding enters the product map rather
 * than beside it.
 *
 * The baseline a v1 accept writes — the items a scanner marks `completed`
 * because the code already does them — is not written here: on v2 that is the
 * product layer, which `rex migrate-plan` establishes and a change amends. It
 * is reported as skipped rather than dropped silently.
 */
async function acceptProposalsAsChanges(
  dir: string,
  proposals: Proposal[],
  store: PRDStore,
  batchRecord?: BatchAcceptanceRecord,
): Promise<void> {
  const work: ProposedWork[] = proposals.map((p) => ({
    title: p.epic.title,
    description: p.epic.description,
    status: p.epic.status,
    source: p.epic.source,
    children: p.features.map((f) => ({
      title: f.title,
      shortTitle: f.shortTitle,
      summary: f.summary,
      description: f.description,
      status: f.status,
      source: f.source,
      children: f.tasks.map((t) => ({
        title: t.title,
        shortTitle: t.shortTitle,
        summary: t.summary,
        description: t.description,
        acceptanceCriteria: t.acceptanceCriteria,
        priority: t.priority as ProposedWork["priority"],
        status: t.status,
        source: t.source,
        tags: t.tags,
        // An oversized task's decomposition: tasks under the change it makes.
        subtasks: t.decomposition?.children.map((c) => ({
          title: c.title,
          summary: c.summary,
          description: c.description,
          acceptanceCriteria: c.acceptanceCriteria,
          priority: c.priority as ProposedWork["priority"],
          status: c.status,
          source: c.source,
          tags: c.tags,
        })),
      })),
    })),
  }));
  const inputs = changeInputsFromProposals(work);
  const baselineCount = countProposedLeaves(work) - inputs.length;

  if (inputs.length === 0) {
    result("No proposals to create: every one describes code that already exists.");
  } else {
    report(await addChanges(dir, inputs), false);
    const taskCount = inputs.reduce((n, input) => n + (input.tasks?.length ?? 0), 0);
    const tasksNote = taskCount ? `, with ${taskCount} proposed subtask${taskCount === 1 ? "" : "s"} as their tasks` : "";
    result(`\nAdded ${inputs.length} change${inputs.length === 1 ? "" : "s"} to the Inbox${tasksNote}.`);
  }
  if (baselineCount > 0) {
    info(`${baselineCount} proposal${baselineCount === 1 ? "" : "s"} describing existing code were not created: on a v2 PRD that baseline is the product layer, not a change.`);
  }

  await store.appendLog({
    timestamp: new Date().toISOString(),
    event: "analyze_accept",
    detail: batchRecord
      ? JSON.stringify({ ...batchRecord, addedItemCount: inputs.length })
      : `Added ${inputs.length} changes from analysis`,
  });
}

/** Every leaf of `work`, closed ones included — the denominator for what was skipped. */
function countProposedLeaves(work: readonly ProposedWork[]): number {
  let count = 0;
  for (const node of work) {
    count += node.children?.length ? countProposedLeaves(node.children) : 1;
  }
  return count;
}

/**
 * Output flow trace for `ndx plan` / `rex analyze`:
 *
 * [sourcevision analyze subprocess — already finished when rex starts]
 *   Phases 1–6 each print progress via info()
 *   "Done." ← last sourcevision output; console.log, no buffering
 *
 * [orchestration: cli.js handlePlan spawns rex analyze — ~50–200 ms, no output]
 *
 * [rex analyze — this function]
 *   initLLMClients  → prints vendor/model header + auth note  ← first rex output
 *   resolveModel    → reads .rex/config.json                  ← silent, ~5 ms
 *   runBudgetPreflight → reads PRD, may print warnings        ← usually silent
 *   loadExistingItems  → reads .rex/prd.json                  ← silent, ~10–100 ms
 *   generateProposals → runScannerMode:
 *     parallel scans (scanTests, scanDocs, scanSourceVision,
 *                     scanPackageJson, scanGoMod)              ← silent GAP #1
 *                                                                dominant cost: 500 ms–10 s
 *     "Scanning project…" spinner                             ← spinner covers gap #1
 *     deduplicateScanResults + reconcile                      ← silent, ~10–50 ms
 *     "Building proposals…" spinner (LLM call)               ← spinner covers LLM wait
 *     "Proposals refined by LLM."
 *     "Scanned: X test files, …"
 *     "Found: N proposals (K new, …)"
 *   postProcessProposals:
 *     "Checking proposal granularity…" spinner (LLM call)
 *     "Checking task sizes…" spinner (LLM call)
 *   displayAndReviewProposals → prints proposal tree
 *   logUsageAndCache → "Token usage: …"
 *   handleAcceptance → acceptance prompt or summary
 *
 * Stdout notes:
 *   All info() calls use console.log → synchronous write, no user-space buffering.
 *   Spinners write to process.stderr (ora) — separate fd, never interleaved with stdout.
 *   --quiet suppresses all info() and spinners; --format=json suppresses spinners.
 */
export async function cmdAnalyze(
  dir: string,
  flags: Record<string, string>,
  multiFlags: Record<string, string[]> = {},
): Promise<void> {
  return withCommandProgressReporter(() => runAnalyze(dir, flags, multiFlags));
}

/**
 * The analyze pipeline itself, run under the command-scoped progress reporter
 * registered by {@link cmdAnalyze}. Every spinner below reports through it, so
 * their per-phase counters read as one monotonic total.
 */
async function runAnalyze(
  dir: string,
  flags: Record<string, string>,
  multiFlags: Record<string, string[]>,
): Promise<void> {
  // Ensure legacy .rex/prd.json is migrated to folder-tree format before
  // reading/writing PRD. A v2 tree has no legacy file to migrate.
  if (!(await isV2Dir(dir))) await ensureLegacyPrdMigrated(dir);

  const accept = flags.accept === "true";
  const noLlm = flags["no-llm"] === "true";

  const llmConfig = await initLLMClients(dir, noLlm, flags.format);

  const filePaths: string[] = multiFlags.file ?? (flags.file ? [flags.file] : []);
  const chunkSize = flags["chunk-size"] !== undefined
    ? parseIntSafe(flags["chunk-size"], "chunk-size", { min: 1 })
    : undefined;

  const model = await resolveModel(dir, flags.model);

  await runBudgetPreflight(dir);

  // --accept with no other flags: replay cached proposals
  if (accept && filePaths.length === 0 && !flags.format) {
    if (await replayCachedProposals(dir)) return;
  }

  const existing = await loadExistingItems(dir);

  let { proposals, tokenUsage } = await generateProposals(
    dir, existing, filePaths, flags, { lite: flags.lite === "true", noLlm, model, accept },
  );
  if (!proposals) return; // early return from JSON output or no proposals

  proposals = await postProcessProposals(proposals, tokenUsage, noLlm, dir, model);

  const loeConfig = await loadLoEConfig(dir, noLlm);
  const thresholdWeeks = loeConfig?.taskThresholdWeeks ?? LOE_DEFAULTS.taskThresholdWeeks;

  proposals = await displayAndReviewProposals(
    dir, proposals, existing, accept, thresholdWeeks,
  );

  await logUsageAndCache(dir, tokenUsage, llmConfig, model, proposals);

  await handleAcceptance(dir, proposals, { accept, chunkSize, model, thresholdWeeks });
}

// ── Phase functions ───────────────────────────────────────────────────

/** Initialize LLM clients and display auth info. */
async function initLLMClients(
  dir: string,
  noLlm: boolean,
  format: string | undefined,
): Promise<Awaited<ReturnType<typeof loadLLMConfig>>> {
  const rexConfigDir = resolveRexPaths(dir).rexDir;
  const llmConfig = await loadLLMConfig(rexConfigDir);
  setLLMConfig(llmConfig);
  const claudeConfig = await loadClaudeConfig(rexConfigDir);
  setClaudeConfig(claudeConfig);
  setProjectDir(dir, "analyze");

  if (!noLlm) {
    const vendor = getLLMVendor();
    if (vendor) {
      printVendorModelHeader(vendor, llmConfig, { format });
    }
    if (format !== "json") {
      const authMode = getAuthMode();
      if (authMode === "api") {
        info("Using direct API authentication.");
      }
    }
  }

  return llmConfig;
}

/** Resolve model from --model flag, rex config, or default. */
async function resolveModel(dir: string, flagModel?: string): Promise<string | undefined> {
  if (flagModel) return flagModel;
  if (await hasRexDir(dir)) {
    try {
      const rexDir = resolveRexPaths(dir).rexDir;
      const store = await resolveStore(rexDir);
      const config = await store.loadConfig();
      const vendor = getLLMVendor() ?? DEFAULT_LLM_VENDOR;
      const model = resolveVendorCompatibleRexModel(vendor, config.model);
      if (model) return model;
    } catch {
      // Config unreadable — fall through to default
    }
  }
  return undefined;
}

/** Run pre-flight budget check; warn or abort before expensive LLM calls. */
async function runBudgetPreflight(dir: string): Promise<void> {
  if (!(await hasRexDir(dir))) return;

  await enforceBudgetPreflight(resolveRexPaths(dir).rexDir, dir);
}

/** Replay cached proposals if available. Returns true if accepted and done. */
async function replayCachedProposals(dir: string): Promise<boolean> {
  const cached = await loadPending(dir);
  if (!cached || cached.length === 0) return false;

  info(`Accepting ${cached.length} cached proposals...`);
  const { createReviewState, buildBatchRecord } = await import("./chunked-review.js");
  const state = createReviewState(cached, cached.length);
  for (let i = 0; i < cached.length; i++) state.accepted.add(i);
  const batchRecord = buildBatchRecord(state, "cached");
  await acceptProposals(dir, cached, batchRecord);
  return true;
}

/** Load existing PRD items for deduplication. */
async function loadExistingItems(dir: string): Promise<PRDItem[]> {
  if (!(await hasRexDir(dir))) return [];
  try {
    const rexDir = resolveRexPaths(dir).rexDir;
    const store = await resolveStore(rexDir);
    const doc = await store.loadDocument();
    return doc.items;
  } catch {
    return [];
  }
}

/** Generate proposals from file import, scanner mode, or guided spec. */
async function generateProposals(
  dir: string,
  existing: PRDItem[],
  filePaths: string[],
  flags: Record<string, string>,
  opts: { lite: boolean; noLlm: boolean; model?: string; accept: boolean },
): Promise<{ proposals: Proposal[] | null; tokenUsage: AnalyzeTokenUsage }> {
  let proposals: Proposal[];
  let tokenUsage = emptyAnalyzeTokenUsage();

  if (filePaths.length > 0) {
    const resolved = filePaths.map((fp) => resolve(dir, fp));
    if (flags.format !== "json") {
      const label = resolved.length === 1 ? "file" : "files";
      info(`Importing from ${label}: ${resolved.join(", ")}`);
    }

    try {
      const reasonResult = await reasonFromFiles(resolved, existing, opts.model);
      proposals = reasonResult.proposals;
      tokenUsage = reasonResult.tokenUsage;
    } catch (err) {
      throw new CLIError(
        `Failed to analyze file: ${(err as Error).message}`,
        "Check the file path and format, then try again.",
      );
    }

    if (flags.format === "json") {
      result(JSON.stringify({ proposals, tokenUsage }, null, 2));
      return { proposals: null, tokenUsage };
    }

    const fileLabel = resolved.length === 1 ? "file" : `${resolved.length} files`;
    info(`Extracted ${proposals.length} epics from ${fileLabel}.`);
  } else {
    const scanResult = await runScannerMode(dir, existing, {
      lite: opts.lite, noLlm: opts.noLlm, model: opts.model,
      accept: opts.accept, formatJson: flags.format === "json",
    });
    proposals = scanResult.proposals;
    tokenUsage = scanResult.tokenUsage;
    if (scanResult.earlyReturn) return { proposals: null, tokenUsage };
  }

  // Try guided spec if no proposals found
  if (proposals.length === 0) {
    const guided = flags.guided === "true";
    if ((existing.length === 0 || guided) && !opts.noLlm) {
      if (process.stdin.isTTY) {
        const { runGuidedSpec } = await import("../../analyze/guided.js");
        const guidedResult = await runGuidedSpec(dir, opts.model);
        proposals = guidedResult.proposals;
        tokenUsage = guidedResult.tokenUsage;
      } else if (!guided) {
        result("No new proposals found.");
        info("Hint: Run 'n-dx plan --guided' interactively to build your initial spec.");
        return { proposals: null, tokenUsage };
      } else {
        throw new CLIError(
          "Guided spec mode requires an interactive terminal.",
          "Run this command in a terminal (not piped).",
        );
      }
    }
    if (proposals.length === 0) {
      result("No new proposals found.");
      return { proposals: null, tokenUsage };
    }
  }

  return { proposals, tokenUsage };
}

/** Accumulate token usage from a sub-pass into the running total. */
function accumulateTokenUsage(
  total: AnalyzeTokenUsage,
  addition: AnalyzeTokenUsage,
): void {
  total.calls += addition.calls;
  total.inputTokens += addition.inputTokens;
  total.outputTokens += addition.outputTokens;
  if (addition.cacheCreationInputTokens) {
    total.cacheCreationInputTokens =
      (total.cacheCreationInputTokens ?? 0) + addition.cacheCreationInputTokens;
  }
  if (addition.cacheReadInputTokens) {
    total.cacheReadInputTokens =
      (total.cacheReadInputTokens ?? 0) + addition.cacheReadInputTokens;
  }
}

/** Load LoE config from rex store. */
async function loadLoEConfig(dir: string, noLlm: boolean): Promise<LoEConfig | undefined> {
  if (noLlm || !(await hasRexDir(dir))) return undefined;
  try {
    const rexDir = resolveRexPaths(dir).rexDir;
    const store = await resolveStore(rexDir);
    const config = await store.loadConfig();
    return config.loe;
  } catch {
    return undefined;
  }
}

/** Apply consolidation guard and LoE decomposition post-processing. */
async function postProcessProposals(
  proposals: Proposal[],
  tokenUsage: AnalyzeTokenUsage,
  noLlm: boolean,
  dir: string,
  model: string | undefined,
): Promise<Proposal[]> {
  if (noLlm) return proposals;

  const loeConfig = await loadLoEConfig(dir, noLlm);

  // Consolidation guard: reduce over-granular LLM output.
  // The guard is a mechanical single-shot pass — it runs on the light tier
  // unless a model was explicitly provided (--model / rex config).
  const guardSpin = startSpinner(
    model ? "Checking proposal granularity…" : "Checking proposal granularity (light tier)…",
  );
  const guardResult = await applyConsolidationGuard(proposals, loeConfig, model);
  guardSpin.stop();
  if (guardResult.triggered) {
    proposals = guardResult.proposals;
    accumulateTokenUsage(tokenUsage, guardResult.tokenUsage);

    if (guardResult.reduced) {
      info(
        `Consolidation guard: reduced from ${guardResult.originalTaskCount} to ${guardResult.finalTaskCount} tasks (ceiling: ${guardResult.ceiling}).`,
      );
    } else if (guardResult.warning) {
      warn(guardResult.warning);
    }
  }

  // LoE decomposition: break down oversized tasks
  const decomposeSpin = startSpinner("Checking task sizes…");
  const decompositionResult = await applyDecompositionPass(proposals, loeConfig, model);
  decomposeSpin.stop();
  if (decompositionResult.decomposed.length > 0) {
    proposals = decompositionResult.proposals;
    accumulateTokenUsage(tokenUsage, decompositionResult.tokenUsage);
    info(
      `Decomposed ${decompositionResult.decomposed.length} oversized task${decompositionResult.decomposed.length === 1 ? "" : "s"} (LoE exceeded threshold).`,
    );
  }

  return proposals;
}

/** Display proposals, run decomposition review, and show token usage. */
async function displayAndReviewProposals(
  dir: string,
  proposals: Proposal[],
  existing: PRDItem[],
  accept: boolean,
  thresholdWeeks: number,
): Promise<Proposal[]> {
  if (existing.length > 0) {
    info(formatDiff(proposals, existing));
  } else {
    info(formatProposals(proposals, thresholdWeeks));
  }
  info("");

  // Decomposition review: let user choose how to handle decomposed tasks
  const { countDecomposedTasks } = await import("./decomposition-review.js");
  if (countDecomposedTasks(proposals) > 0) {
    const {
      autoResolveDecompositions,
      runDecompositionReview,
      formatDecompositionSummary,
    } = await import("./decomposition-review.js");

    const decompositionResult = (accept || !process.stdin.isTTY)
      ? await autoResolveDecompositions(proposals)
      : await runDecompositionReview(proposals);

    proposals = decompositionResult.proposals;
    const summaryLine = formatDecompositionSummary(decompositionResult.summary);
    if (summaryLine) {
      info(summaryLine);
      info("");
    }
  }

  return proposals;
}

/** Log token usage and cache proposals for later acceptance. */
async function logUsageAndCache(
  dir: string,
  tokenUsage: AnalyzeTokenUsage,
  llmConfig: Awaited<ReturnType<typeof loadLLMConfig>>,
  model: string | undefined,
  proposals: Proposal[],
): Promise<void> {
  const usageLine = formatTokenUsage(tokenUsage);
  if (usageLine) {
    info(`Token usage: ${usageLine}`);
  }

  if (await hasRexDir(dir)) {
    const rexDir = resolveRexPaths(dir).rexDir;
    const store = await resolveStore(rexDir);

    if (tokenUsage.calls > 0) {
      const metadata = resolveAnalyzeTokenEventMetadata(llmConfig, model);
      await store.appendLog({
        timestamp: new Date().toISOString(),
        event: "analyze_token_usage",
        // costUsd is undefined when the model is unpriced or the provider
        // reported no tokens; JSON.stringify drops the key, which the run
        // summary reads as "not recorded" rather than as zero spend.
        detail: JSON.stringify({
          ...tokenUsage,
          usageScope: getUsageScope(),
          vendor: metadata.vendor,
          model: metadata.model,
          costUsd: priceAnalyzeTokenUsage(tokenUsage, metadata.model),
        }),
      });
    }

    await savePending(dir, proposals);
  }
}

// ── Extracted phases ──────────────────────────────────────────────────

interface ScannerResult {
  proposals: Proposal[];
  tokenUsage: AnalyzeTokenUsage;
  earlyReturn: boolean;
}

/** Run all scanners, reconcile results, optionally refine with LLM. */
async function runScannerMode(
  dir: string,
  existing: PRDItem[],
  opts: { lite: boolean; noLlm: boolean; model?: string; accept: boolean; formatJson: boolean },
): Promise<ScannerResult> {
  const { lite, noLlm, model, accept, formatJson } = opts;
  const scanOpts = { lite };

  // GAP #1: parallel file-system scans + reconcile — dominant silent cost (500 ms–10 s+
  // depending on codebase size). Spinner covers this gap; suppressed in --format=json.
  const scanSpin = formatJson ? null : startSpinner("Scanning project…");
  const [testResults, docResults, svScan, pkgResults, goModResults] = await Promise.all([
    scanTests(dir, scanOpts),
    scanDocs(dir, scanOpts),
    scanSourceVision(dir),
    scanPackageJson(dir, scanOpts),
    scanGoMod(dir, scanOpts),
  ]);
  const svResults = svScan.results;

  const rawResults: ScanResult[] = [...testResults, ...docResults, ...svResults, ...pkgResults, ...goModResults];
  const allResults = deduplicateScanResults(rawResults);

  const testFiles = new Set(testResults.map((r) => r.sourceFile)).size;
  const docFiles = new Set(docResults.map((r) => r.sourceFile)).size;
  const svZones = svResults.filter((r) => r.kind === "feature" && r.source === "sourcevision").length;
  const svStale = svScan.staleCount;
  const pkgFiles = new Set(pkgResults.map((r) => r.sourceFile)).size;

  const { results: newResults, stats, updateCandidates = [] } = reconcile(
    allResults,
    existing,
    { detectUpdates: existing.length > 0 },
  );
  scanSpin?.stop();

  let proposals: Proposal[];
  let tokenUsage = emptyAnalyzeTokenUsage();

  if (!noLlm) {
    const spin = formatJson ? null : startSpinner("Building proposals…");
    try {
      const reasonResult = await reasonFromScanResults(newResults, existing, { dir, model });
      proposals = reasonResult.proposals;
      tokenUsage = reasonResult.tokenUsage;
      spin?.stop();
      if (!formatJson) {
        info("Proposals refined by LLM.");
      }
    } catch {
      spin?.stop();
      proposals = buildProposals(newResults);
    }
  } else {
    proposals = buildProposals(newResults);
  }

  if (formatJson) {
    result(
      JSON.stringify(
        { scanned: { testFiles, docFiles, svZones, pkgFiles, staleFindings: svStale }, stats, proposals, updateCandidates, tokenUsage },
        null,
        2,
      ),
    );
    return { proposals, tokenUsage, earlyReturn: true };
  }

  info(
    `Scanned: ${testFiles} test files, ${docFiles} docs, ${svZones} sourcevision zones, ${pkgFiles} package.json files`,
  );
  if (svStale > 0) {
    info(`Skipped: ${svStale} stale finding${svStale === 1 ? "" : "s"} (referenced files no longer exist)`);
  }
  info(
    `Found: ${stats.total} proposals (${stats.newCount} new, ${stats.alreadyTracked} already tracked)`,
  );

  // Show update candidates for existing items with richer info
  if (updateCandidates.length > 0) {
    info(`\n${updateCandidates.length} existing item${updateCandidates.length === 1 ? "" : "s"} could be updated:`);
    for (const uc of updateCandidates) {
      info(`  ${uc.itemTitle} (${uc.itemId.slice(0, 8)})`);
      info(`    ${uc.field}: ${uc.current.slice(0, 60)} → ${uc.proposed.slice(0, 60)}`);
    }

    // Apply update candidates if --accept and we have a store
    if (accept && await hasRexDir(dir)) {
      const rexDir = resolveRexPaths(dir).rexDir;
      const store = await resolveStore(rexDir);
      let updatedCount = 0;
      for (const uc of updateCandidates) {
        const updates: Partial<PRDItem> = {};
        if (uc.field === "description") {
          updates.description = uc.proposed;
        } else if (uc.field === "acceptanceCriteria") {
          updates.acceptanceCriteria = uc.proposed.split("; ");
        }
        await store.updateItem(uc.itemId, updates);
        updatedCount++;
      }
      if (updatedCount > 0) {
        info(`Updated ${updatedCount} existing item${updatedCount === 1 ? "" : "s"} with richer info.`);
        await store.appendLog({
          timestamp: new Date().toISOString(),
          event: "analyze_update",
          detail: `Updated ${updatedCount} items: ${updateCandidates.map((uc) => uc.itemTitle).join(", ")}`,
        });
      }
    }
  }

  info("");
  return { proposals, tokenUsage, earlyReturn: false };
}

/** Handle proposal acceptance: auto, interactive, or deferred. */
async function handleAcceptance(
  dir: string,
  proposals: Proposal[],
  opts: { accept: boolean; chunkSize?: number; model?: string; thresholdWeeks?: number },
): Promise<void> {
  const { accept, chunkSize, model, thresholdWeeks } = opts;

  if (accept) {
    // Non-interactive: accept immediately with auto-accept batch record
    const { createReviewState, buildBatchRecord } = await import("./chunked-review.js");
    const state = createReviewState(proposals, proposals.length);
    for (let i = 0; i < proposals.length; i++) state.accepted.add(i);
    const batchRecord = buildBatchRecord(state, "auto");
    await acceptProposals(dir, proposals, batchRecord);
  } else if (process.stdin.isTTY) {
    // Interactive: chunked review for multiple proposals
    const { runChunkedReview } = await import("./chunked-review.js");
    const { adjustGranularity, assessGranularity, formatAssessment } = await import("../../analyze/index.js");
    const granularityHandler = async (
      targetProposals: Proposal[],
      direction: "break_down" | "consolidate",
    ): Promise<Proposal[]> => {
      const r = await adjustGranularity(targetProposals, direction, model);
      return r.proposals;
    };
    const assessmentHandler = async (
      targetProposals: Proposal[],
    ): Promise<{ assessments: import("./chunked-review.js").ProposalAssessment[]; formatted: string }> => {
      // Granularity assessment is a mechanical single-shot pass — it runs
      // on the light tier unless a model was explicitly provided.
      if (!model) info("Assessing granularity (light tier)…");
      const r = await assessGranularity(targetProposals, model);
      return {
        assessments: r.assessments,
        formatted: formatAssessment(r.assessments),
      };
    };
    const { accepted, remaining, batchRecord } = await runChunkedReview(proposals, chunkSize, granularityHandler, assessmentHandler, undefined, thresholdWeeks);

    if (accepted.length > 0) {
      await acceptProposals(dir, accepted, batchRecord);
    } else {
      // Log the rejection decision even when nothing was accepted
      if (await hasRexDir(dir)) {
        const rexDir = resolveRexPaths(dir).rexDir;
        const store = await resolveStore(rexDir);
        await store.appendLog({
          timestamp: new Date().toISOString(),
          event: "analyze_reject",
          detail: JSON.stringify(batchRecord),
        });
      }
    }

    // Cache remaining proposals for later acceptance
    if (remaining.length > 0) {
      await savePending(dir, remaining);
      info(
        `${remaining.length} proposal(s) saved. Run \`rex analyze --accept\` to accept later.`,
      );
    }
  } else {
    // Non-interactive without --accept: just show
    info("Proposals saved. Run `rex analyze --accept` to accept later.");
  }
}
