/**
 * The model tier table of `GET /api/llm/config`: for the active vendor, which
 * model each tier resolves to, which config key supplied it, and which
 * commands run on it.
 *
 * Models come from llm-client's `resolveTaskModel` — with `agent.execute`'s
 * route forced to each tier — and the tier → commands grouping from `DEFAULT_ROUTES`
 * overlaid with the project's `llm.routes`, resolved through that same
 * function. Nothing here re-implements routing, so the table cannot disagree
 * with what a run uses. The page renders it and applies no rules of its own.
 */

import { DEFAULT_ROUTES, resolveTaskModel } from "@n-dx/llm-client";
import type { LLMConfig, LLMVendor, ModelSourceKey, TaskTier } from "@n-dx/llm-client";
import type { EffectiveAgentConfig } from "./effective-agent-config.js";

/** Rows of the table, in display order. */
export type TierName = "agent" | TaskTier;

export interface TierUse {
  /** Absent for a user that is not a task class, such as Prepare task's Heavy setting. */
  taskClass?: string;
  /** Every task class folded into this label, `taskClass` first. Absent when `taskClass` is. */
  taskClasses?: string[];
  label: string;
}

export interface TierRow {
  tier: TierName;
  /** Fully-qualified model that tier resolves to. */
  model: string;
  /** The config key that supplied {@link TierRow.model}, or `catalog default`. */
  source: string;
  usedBy: TierUse[];
}

/**
 * User-facing name of each task class, as the commands and views are called.
 * Must cover every `DEFAULT_ROUTES` key — a test fails when one is missing.
 */
export const TASK_CLASS_LABELS: Record<string, string> = {
  "agent.execute": "ndx work",
  "git.commit-message": "commit messages",
  "context.summarize": "summaries",
  "context.distill": "context distillation",
  "prd.propose": "ndx plan",
  "prd.consolidate-check": "duplicate check",
  "prd.decompose": "task breakdown",
  "prd.rename": "rename/merge",
  "prd.merge": "rename/merge",
  "prd.assess": "assess",
  "prd.modify": "ndx edit",
  "prd.clarify": "clarifying questions",
  "prd.spec": "spec",
  "prd.smart-add": "ndx add",
  "prd.restructure": "reshape",
  "prd.place": "change placement",
  "prd.place.judge": "change placement (Jev)",
  "prd.migrate.judge": "migration review",
  "code.classify": "classify",
  "zone.enrich-scan": "analyze (scan)",
  "zone.enrich-deep": "deep analyze",
  "zone.meta-eval": "zone evaluation",
  "finding.judge": "finding review",
  "zone.judge": "zone review",
  "sourcevision.ask": "Ask",
  "app.read": "reading a request",
};

/**
 * Add a task class to a tier's used-by list. Classes whose labels are equal, or
 * differ only by a trailing parenthetical such as " (Jev)", share one entry, shown
 * under the unsuffixed label and keeping first-seen order.
 */
function addUse(list: TierUse[], taskClass: string, label: string): void {
  const base = label.replace(/\s*\([^)]*\)\s*$/, "") || label;
  const existing = list.find((use) => use.label === base);
  if (existing) {
    existing.taskClasses?.push(taskClass);
    return;
  }
  list.push({ taskClass, taskClasses: [taskClass], label: base });
}

/** Heavy has a user — a per-task setting that no task class names. */
const PREPARE_TASK_HEAVY: TierUse = {
  label: "tasks set to Heavy in Prepare task",
};

/** Tiers a task class can resolve to, in display order after `agent`. */
const TASK_TIERS: readonly TaskTier[] = ["standard", "light", "heavy", "free"];

/** The user-facing key name; the catalog rung is not a key, so it says so. */
function describeSource(source: ModelSourceKey): string {
  // `llm.routes` means a route picked a tier whose model is the vendor's.
  return source === "vendor-default" || source === "llm.routes" ? "catalog default" : source;
}

/** What `tier` resolves to, ignoring which class asked for it. */
function resolveTier(
  tier: TaskTier,
  vendor: LLMVendor,
  config: LLMConfig,
): { model: string; source: string } {
  // Force one registered class's route to the tier and leave the other routes
  // alone, as hench's `modelForTier` does, so `llm.tiers` overrides and vendor
  // normalisation apply exactly as in a run.
  const probe = resolveTaskModel(
    "agent.execute",
    { ...config, routes: { ...config.routes, "agent.execute": tier } },
    { vendor },
  );
  return { model: probe.model, source: describeSource(probe.source) };
}

/**
 * Build the tier table for `vendor`.
 *
 * `agent` reports the `effective` block's model, whose `hench.models.<vendor>`
 * pin wins over the tier chain. `free` appears only when
 * `llm.tiers.<vendor>.free` is set; otherwise free work runs on light.
 */
export function buildTierTable(
  vendor: LLMVendor,
  config: LLMConfig,
  effective: EffectiveAgentConfig,
): TierRow[] {
  const usedBy = new Map<TaskTier, TierUse[]>(TASK_TIERS.map((tier) => [tier, []]));
  for (const taskClass of Object.keys(DEFAULT_ROUTES)) {
    if (taskClass === "agent.execute") continue;
    const { tier } = resolveTaskModel(taskClass, config, { vendor });
    const list = usedBy.get(tier);
    if (list) addUse(list, taskClass, TASK_CLASS_LABELS[taskClass] ?? taskClass);
  }
  usedBy.get("heavy")?.push(PREPARE_TASK_HEAVY);

  const agentSource =
    effective.modelSource === "hench-override"
      ? `hench.models.${vendor}`
      : describeSource(resolveTaskModel("agent.execute", config, { vendor }).source);

  const rows: TierRow[] = [
    {
      tier: "agent",
      model: effective.model,
      source: agentSource,
      usedBy: [{ taskClass: "agent.execute", taskClasses: ["agent.execute"], label: TASK_CLASS_LABELS["agent.execute"] ?? "agent.execute" }],
    },
  ];
  for (const tier of TASK_TIERS) {
    if (tier === "free" && !config.tiers?.[vendor]?.free) continue;
    rows.push({ tier, ...resolveTier(tier, vendor, config), usedBy: usedBy.get(tier) ?? [] });
  }
  return rows;
}

/** Vendors the Your tooling tile summarises: the ones with a CLI or a local server. */
export const TOOLING_VENDORS = ["claude", "codex", "local"] as const satisfies readonly LLMVendor[];

/** The three tiers the tile shows; `free` and the agent pin stay on the Settings page. */
const TOOLING_TIERS = ["light", "standard", "heavy"] as const satisfies readonly TaskTier[];

export interface VendorTierSummary {
  tier: (typeof TOOLING_TIERS)[number];
  model: string;
}

/** The model each of light, standard and heavy resolves to, per tooling vendor — whether or not it is the active one. */
export function buildVendorTiers(config: LLMConfig): Record<(typeof TOOLING_VENDORS)[number], VendorTierSummary[]> {
  const out = {} as Record<(typeof TOOLING_VENDORS)[number], VendorTierSummary[]>;
  for (const vendor of TOOLING_VENDORS) {
    out[vendor] = TOOLING_TIERS.map((tier) => ({ tier, model: resolveTier(tier, vendor, config).model }));
  }
  return out;
}

export interface RouteOverride {
  taskClass: string;
  label: string;
  tier: string;
}

/**
 * Commands whose saved `llm.routes` entry names a different tier than the
 * default route. An entry equal to the default is not an override; a glob or
 * prefix key that is not a registered class is listed under its own name.
 */
export function buildRouteOverrides(config: LLMConfig): RouteOverride[] {
  return Object.entries(config.routes ?? {})
    // Review has effort rules but its model is shown in the separate review block.
    .filter(([taskClass, tier]) => taskClass !== "agent.review" && DEFAULT_ROUTES[taskClass] !== tier)
    .map(([taskClass, tier]) => ({ taskClass, label: TASK_CLASS_LABELS[taskClass] ?? taskClass, tier }))
    .sort((a, b) => a.taskClass.localeCompare(b.taskClass));
}
