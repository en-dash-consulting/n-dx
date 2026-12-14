/**
 * Vendor/model header output — surfaces the active vendor and resolved model
 * at the start of every LLM-invoked ndx command.
 *
 * Provides a consistent, single-line prefix showing:
 *   Vendor: claude  Model: claude-sonnet-4-6 (default)
 *
 * "configured" means the user explicitly set the model in .n-dx.json;
 * "default" means it fell back to the newest model for that vendor.
 *
 * Operators can use this to confirm what is being used without inspecting
 * config files, and spot unexpected model changes between runs.
 */

import { LLM_VENDOR, type LLMVendor, type LLMConfig, type TaskWeight } from "./llm-types.js";
import { resolveVendorModel, resolveModel } from "./config.js";
import { info } from "./output.js";
import { yellow } from "./help-format.js";

/**
 * Where the displayed model came from. Ordered most to least specific; the
 * first three all mean "something was explicitly set", and only `"configured"`
 * gets a `from llm.<key>` suffix because it is the only one with several
 * candidate slots to disambiguate.
 */
export type ModelSource = "cli-override" | "hench-override" | "configured" | "default";

export interface VendorModelHeaderOptions {
  /**
   * When set to "json", the header is suppressed to avoid polluting
   * machine-readable output.
   */
  format?: string;
  /**
   * Model string from the most recent run artifact.
   * When provided and different from the current resolved model (after
   * expanding shorthand aliases), a notice is printed after the header.
   */
  lastModel?: string;
  /**
   * Vendor of the most recent run artifact. When provided and different from
   * the active vendor, the notice names the vendor change too.
   */
  lastVendor?: string;
  /**
   * The final resolved model after applying all overrides (CLI flag > .n-dx.json > default).
   * When provided, this is displayed instead of resolving from config alone.
   */
  resolvedModel?: string;
  /**
   * Source of the resolved model.
   *
   * - `"cli-override"` — an explicit `--model` (or `--<vendor>-model`) flag.
   * - `"hench-override"` — `hench.models.<active vendor>`, the agent-only
   *   override honoured by `ndx work` and by no other command.
   * - `"configured"` — one of the `llm.*` fields.
   * - `"default"` — the newest model for the vendor.
   *
   * Used to label the model display appropriately.
   */
  modelSource?: ModelSource;
  /**
   * Task weight tier being used. When provided, includes tier label in output:
   * - "light" → "(light tier)" or "(light tier, configured)"
   * - "standard" → "(standard tier)"
   *
   * When modelSource is "cli-override", tier label is omitted (explicit model
   * takes precedence over tier semantics).
   *
   * When not provided, falls back to legacy format for backward compatibility.
   */
  tier?: TaskWeight;
}

/**
 * Print a single line showing the active vendor, resolved model, and whether
 * the model was explicitly configured or defaulted to the newest available.
 *
 * Suppressed in quiet mode (via info/warn which respect setQuiet()) and when
 * format is "json". Call this at the start of any command that invokes an LLM.
 *
 * @param vendor   The active LLM vendor ("claude" | "codex").
 * @param config   The loaded LLM config; used to detect configured vs default.
 * @param options  Optional: format flag (skip in json mode) and last run model
 *                 (enables model-change detection).
 */
export function printVendorModelHeader(
  vendor: LLMVendor,
  config: LLMConfig | undefined,
  options?: VendorModelHeaderOptions,
): void {
  if (options?.format === "json") return;

  // Use provided resolved model if available, otherwise resolve from config
  const resolved = options?.resolvedModel || resolveVendorModel(vendor, config);

  // Identify which config slot supplied the model so we can annotate the
  // header with the exact source path. Top-level `llm.model` wins over
  // vendor-pinned `llm.{vendor}.model` (matches resolveVendorModel).
  const vendorPinnedModel = vendor === LLM_VENDOR.CLAUDE
    ? config?.claude?.model
    : vendor === LLM_VENDOR.CODEX
      ? config?.codex?.model
      : vendor === LLM_VENDOR.GOOGLE
        ? config?.google?.model
        : vendor === LLM_VENDOR.LOCAL
          ? config?.local?.model
          : undefined;
  const configuredFrom: "top-level" | "vendor-pinned" | undefined = config?.model
    ? "top-level"
    : vendorPinnedModel
      ? "vendor-pinned"
      : undefined;

  // Use provided source if available, otherwise determine from config
  let source: ModelSource = options?.modelSource || "default";
  if (!options?.modelSource && configuredFrom) {
    source = "configured";
  }

  // An explicitly pinned model has no tier semantics to report — it was not
  // chosen by the tier table. That covers the CLI flag and hench's agent-only
  // override alike; only the llm.* path can be tier-derived.
  const explicitlyPinned = source === "cli-override" || source === "hench-override";

  // Format label based on tier and source
  // - When tier is provided and the model was not explicitly pinned, show the
  //   tier-aware label
  // - Otherwise use legacy format
  let label: string;
  if (options?.tier && !explicitlyPinned) {
    const tierLabel = options.tier === "light" ? "light tier" : "standard tier";
    label = source === "configured" ? `${tierLabel}, configured` : tierLabel;
  } else {
    label = source;
  }

  // When the model came from config, append the exact source key so users
  // can see which `.n-dx.json` field is winning (helps debug stale duplicates).
  let sourceSuffix = "";
  if (source === "configured" && configuredFrom) {
    sourceSuffix =
      configuredFrom === "top-level"
        ? " from llm.model"
        : ` from llm.${vendor}.model`;
  }

  info(`${yellow(`Vendor: ${vendor}`)}  ${yellow(`Model: ${resolved}`)} (${label}${sourceSuffix})`);

  const notice = changeNotice(vendor, resolved, options?.lastVendor, options?.lastModel);
  if (notice) info(notice);
}

/**
 * One line saying the vendor, the model or both differ from the last run's,
 * or null when neither does. A notice, not a warning: the run carries on with
 * the current pair whatever changed, so it goes to stdout with the header and
 * carries no "Warning" label a reader could take for the cause of a later
 * failure.
 */
function changeNotice(
  vendor: string,
  model: string,
  lastVendor: string | undefined,
  lastModel: string | undefined,
): string | null {
  const previousModel = lastModel ? resolveModel(lastModel) : undefined;
  const vendorChanged = lastVendor !== undefined && lastVendor !== vendor;
  const modelChanged = previousModel !== undefined && previousModel !== model;
  if (vendorChanged && previousModel !== undefined) {
    return `Note: vendor and model changed since the last run (was: ${lastVendor} ${previousModel}, now: ${vendor} ${model}). This run uses ${vendor} ${model}.`;
  }
  if (vendorChanged) {
    return `Note: vendor changed since the last run (was: ${lastVendor}, now: ${vendor}). This run uses ${vendor}.`;
  }
  if (modelChanged) {
    return `Note: model changed since the last run (was: ${previousModel}, now: ${model}). This run uses ${model}.`;
  }
  return null;
}
