/**
 * What `ndx work` will actually run, with no flags.
 *
 * The dashboard's Robot Wrangler page has to answer one question — "if I press
 * Run, which vendor, provider and model does the agent loop use?" — and that
 * answer is assembled from three files that no single route read: `llm.vendor`
 * and the `llm.*` model fields in `.n-dx.json`, and `provider` / `models` in
 * `.hench/config.json`. Showing the configured keys instead, as the LLM
 * Provider view did, shows the inputs to a resolution and leaves the reader to
 * perform it — which is exactly the step that goes wrong, because the rungs
 * are not in the order anyone guesses.
 *
 * ## This is a twin, and it is deliberate
 *
 * Web cannot import hench: hench is the execution tier, above the domain
 * packages web depends on. So the two functions below are separately
 * maintained copies of hench's own resolution —
 * `resolveAgentModel` (`packages/hench/src/cli/commands/agent-model.ts`) and
 * the provider gate in `cmdRun` driven by `isProviderSupported`
 * (`packages/hench/src/cli/commands/provider-support.ts`).
 * `tests/integration/effective-agent-config-contract.test.js` runs a fixture
 * matrix through both sides and fails when they disagree, the same
 * one-directional pattern `VENDOR_PROVIDERS` already uses in
 * `hench-config-fields.ts`.
 *
 * Only the *chain* is copied. Every rung's actual computation —
 * `resolveTaskModel`, `resolveModel`'s alias expansion, the vendor defaults —
 * is called from `@n-dx/llm-client`, the foundation tier both packages share,
 * so a change to what a tier resolves to cannot make the two disagree. What
 * could drift is the ordering, and that is what the contract test pins.
 *
 * ## This reports a resolution, not a verdict
 *
 * A configuration can resolve here but refuse to run: a model pinned for
 * a vendor that cannot run it (hench throws from `assertModelVendorCompatible`).
 * This does not throw here, because a settings page that 500s on a bad saved value
 * is a settings page you cannot use to fix it. The caller reports what the
 * config resolves to; `validateProviderForVendor` (`hench-config-fields.ts`)
 * and `isModelCompatibleWithVendor` (`@n-dx/llm-client`) are how the UI marks
 * that resolution as one `ndx work` would reject.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_LLM_VENDOR,
  LLM_VENDOR,
  PROJECT_DIRS,
  deepMerge,
  isLLMVendor,
  mergeWithOverrides,
  parseLLMConfig,
  resolveLayout,
  resolveModel,
  resolveTaskModel,
} from "@n-dx/llm-client";
import type { LLMConfig, LLMVendor, ModelSource } from "@n-dx/llm-client";
import { VENDOR_PROVIDERS } from "./hench-config-fields.js";
import { isRecord } from "../shared/index.js";

/** The two ways hench can drive a vendor. Mirrors hench's `HenchProvider`. */
export type HenchProvider = "cli" | "api";

/**
 * The model sources reachable from a route.
 *
 * Derived from llm-client's own `ModelSource` union rather than restated as
 * string literals, so a new rung cannot be added on hench's side without this
 * type widening too. `cli-override` is excluded by construction: an HTTP
 * request carries no `--model` flag, so the route can never observe that rung.
 */
export type EffectiveModelSource = Exclude<ModelSource, "cli-override">;

/** The `effective` block of `GET /api/llm/config`. */
export interface EffectiveAgentConfig {
  /** Active vendor: `llm.vendor`, defaulting to claude. */
  vendor: LLMVendor;
  /** `hench.provider`, switched to one the vendor accepts where hench switches. */
  provider: HenchProvider;
  /** The model the agent loop runs, with any shorthand alias expanded. */
  model: string;
  /** Which rung of the chain supplied {@link EffectiveAgentConfig.model}. */
  modelSource: EffectiveModelSource;
}

/**
 * The provider hench would run this vendor on.
 *
 * Mirrors `cmdRun`'s gate: a vendor that rejects `"cli"` always accepts
 * `"api"`, so an unsupported `"cli"` silently auto-switches. An unknown
 * provider has no such fallback and hench
 * fails loudly instead. There is nothing to switch it *to*, so it is reported
 * unchanged; see the note on verdicts in this file's header for who flags it.
 */
export function resolveEffectiveProvider(
  vendor: LLMVendor,
  configured: HenchProvider,
): HenchProvider {
  if (VENDOR_PROVIDERS[vendor].includes(configured)) return configured;
  return configured === "cli" ? "api" : configured;
}

/**
 * The model slot hench treats as "configured" for this vendor.
 *
 * `local` is absent on purpose, matching hench: `llm.local.model` still selects
 * the model through `resolveTaskModel`, it is just labelled `default`. Copied
 * rather than simplified so no project's reported source changes wording.
 */
function hasConfiguredModel(vendor: LLMVendor, llmConfig?: LLMConfig): boolean {
  if (llmConfig?.model) return true;
  if (vendor === LLM_VENDOR.CLAUDE) return !!llmConfig?.claude?.model;
  if (vendor === LLM_VENDOR.CODEX) return !!llmConfig?.codex?.model;
  return !!llmConfig?.google?.model;
}

/**
 * The model `ndx work` resolves with no `--model`, and which rung supplied it.
 *
 * Twin of hench's `resolveAgentModel` with the `cli-override` rung removed.
 * Rung order, highest first: `hench.models.<vendor>`, then the `llm.*` task-model
 * resolution for the `agent.execute` class, then the vendor default.
 */
export function resolveEffectiveAgentModel(
  vendor: LLMVendor,
  henchModels: Partial<Record<LLMVendor, string>> | undefined,
  llmConfig: LLMConfig | undefined,
): { model: string; source: EffectiveModelSource } {
  // Trimmed-empty counts as absent: an empty string in config reads as
  // "unset", not as a pin to the empty model. Same rule hench applies.
  const override = henchModels?.[vendor]?.trim();
  if (override) {
    return { model: resolveModel(override), source: "hench-override" };
  }

  // The agent loop is the `agent.execute` task class — routable, so
  // `llm.routes["agent.execute"] = "heavy"` moves it without a code change.
  const configured = resolveTaskModel("agent.execute", llmConfig, { vendor });
  return {
    model: configured.model,
    source: hasConfiguredModel(vendor, llmConfig) ? "configured" : "default",
  };
}

/**
 * `.hench/config.json` as parsed, or `{}` when it is missing or unparseable.
 * hench's own `loadConfig` has no such fallback (a missing file throws there),
 * but every real project has one — `ndx init` writes it — so this only matters
 * for a project asked about before init, where an override should still be
 * reported rather than silently ignored.
 */
function readRawHenchConfig(henchDir: string): Record<string, unknown> {
  return readJsonObject(join(henchDir, "config.json"));
}

function readJsonObject(path: string): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Every config file the resolution reads, held in memory.
 *
 * Resolution runs over this rather than over a directory so that
 * `GET /api/llm/config` (a snapshot read from disk) and
 * `POST /api/llm/config/preview` (the same snapshot with unsaved edits applied)
 * go through one code path. A preview that patched edits onto the output of a
 * second, file-reading resolver would be a twin of the very thing it previews.
 */
export interface ConfigSnapshot {
  /** `.n-dx.json` merged with the `.n-dx.local.json` overlay (local wins) — what a run sees. */
  ndx: Record<string, unknown>;
  /** `.hench/config.json` as saved. */
  hench: Record<string, unknown>;
}

/** The two files edits are written to, before the local overlay is merged over the first. */
export interface EditableSources {
  /** `.n-dx.json` — where `PUT /api/llm/config` writes. */
  shared: Record<string, unknown>;
  /** `.hench/config.json` — where `PUT /api/hench/config` writes. */
  hench: Record<string, unknown>;
}

/** `.n-dx.json` deep-merged with the gitignored `.n-dx.local.json` overlay, local winning. */
export function readEffectiveNdxConfig(projectDir: string): Record<string, unknown> {
  return readConfigSnapshot(projectDir).ndx;
}

/**
 * Read the files {@link ConfigSnapshot} holds.
 *
 * `edit` mutates the freshly-read copies before the overlay is merged, which is
 * how the preview applies unsaved edits: to the file each would be saved to, so
 * a `.n-dx.local.json` value that shadows an edit still shadows it, as it will
 * after the save. Nothing is written back.
 */
export function readConfigSnapshot(
  projectDir: string,
  edit?: (sources: EditableSources) => void,
): ConfigSnapshot {
  const layout = resolveLayout(projectDir);
  const sources: EditableSources = {
    shared: readJsonObject(layout.configFile),
    hench: readRawHenchConfig(layout.henchDir),
  };
  edit?.(sources);
  const local = readJsonObject(layout.localConfigFile);
  return {
    ndx: Object.keys(local).length === 0 ? sources.shared : deepMerge(sources.shared, local),
    hench: sources.hench,
  };
}

/**
 * The `hench` section of the merged project config — the override layer both
 * hench settings readers put on top of `.hench/config.json`. Merging the two
 * files' sections and then merging that is the same as merging them in turn,
 * which is what hench's own loader does.
 */
function henchOverrides(snapshot: ConfigSnapshot): Record<string, unknown> {
  const section = snapshot.ndx["hench"];
  return isRecord(section) ? section : {};
}

/**
 * `provider` and `models`: `.hench/config.json` merged with the `hench`
 * sections of `.n-dx.json` and `.n-dx.local.json` (local wins) — the same
 * two override files hench's own `loadConfig` merges in
 * (`packages/hench/src/store/config.ts`, from line 93).
 *
 * Reading `.hench/config.json` alone — all this used to do — silently missed
 * every override saved the documented way: hench's own help tells users to
 * set `hench.models.<vendor>` in `.n-dx.json`
 * (`packages/hench/src/cli/commands/config.ts`, `packages/hench/src/cli/help.ts`),
 * and the dashboard's Robot Wrangler page saves there too.
 *
 * Invalid is per field and reverts to the `.hench/config.json` value, not to
 * a hard default — hench's own merge falls back to "the already-validated
 * base config" when an override is bad, never to `DEFAULT_HENCH_CONFIG()`
 * directly, and a difference here would only surface on a malformed
 * override, which is exactly the case nobody checks by hand.
 */
export function readHenchAgentSettings(snapshot: ConfigSnapshot): {
  provider: HenchProvider;
  models: Partial<Record<LLMVendor, string>>;
} {
  const raw = snapshot.hench;

  const baseProvider = parseProvider(raw["provider"]) ?? "cli";
  const baseModels = parseAgentModels(raw["models"]) ?? {};

  const overrides = henchOverrides(snapshot);
  if (Object.keys(overrides).length === 0) {
    return { provider: baseProvider, models: baseModels };
  }

  // Merge onto the *salvaged* base, not the raw file. hench validates
  // `.hench/config.json` and drops its invalid fields before merging the
  // overrides on top, so a bad entry there is already gone when the override
  // lands. Merging `raw` would keep it, and `deepMerge` unions the two
  // `models` maps rather than replacing one with the other — so a single
  // stale key in the file (`hench.models.gemini`, the typo this module
  // already warns about) would void an otherwise-valid `.n-dx.json`
  // override. hench honours the override; this route would report the
  // `llm.*` model instead, which is the exact drift the twin exists to
  // prevent. hench leaves a dropped field absent where this leaves `{}`,
  // which `deepMerge` treats identically.
  const merged = mergeWithOverrides(
    { ...raw, provider: baseProvider, models: baseModels },
    overrides,
  );

  return {
    provider: parseProvider(merged["provider"]) ?? baseProvider,
    models: parseAgentModels(merged["models"]) ?? baseModels,
  };
}

/** `"cli"` or `"api"`, or `undefined` when the field is absent or malformed. */
function parseProvider(value: unknown): HenchProvider | undefined {
  return value === "api" || value === "cli" ? value : undefined;
}

/**
 * The `models` map, or `undefined` when hench's schema would refuse it.
 *
 * **Any invalid entry discards the whole map**, which looks over-strict until
 * you follow what hench does with the same file. `HenchConfigSchema`'s
 * `models` is `.strict()` with `z.string().min(1)` values, so one unknown
 * vendor key fails validation for the field — and `loadConfig`'s
 * `onInvalid: "use-defaults"` salvage replaces *each invalid top-level field*
 * with its default, dropping optional ones the defaults do not carry.
 * `models` is exactly such a field, so hench ends up with no override at all,
 * not with the valid entries kept.
 *
 * Filtering the bad key and keeping the rest — the obvious reading — makes
 * this route disagree with the run on a plausible typo: `ndx config
 * hench.models.gemini …` (the vendor is `google`; its models are Gemini) is
 * accepted by the CLI, and the dashboard would then report that model as the
 * agent's while `ndx work` warns and runs the `llm.*` one instead.
 *
 * Whitespace-only is deliberately *not* rejected here: `.min(1)` accepts it,
 * so hench validates it and then `resolveAgentModel`'s own `trim()` reads it
 * as unset — which is what {@link resolveEffectiveAgentModel} also does.
 *
 * `undefined` (not `{}`) marks "this field was bad", distinct from "this
 * field was validly empty" — {@link readHenchAgentSettings} needs that
 * distinction to decide whether to keep a merged value or revert to the
 * base one; collapsing both into `{}` would lose which case it was.
 */
function parseAgentModels(rawModels: unknown): Partial<Record<LLMVendor, string>> | undefined {
  if (rawModels === undefined) return {};
  if (!rawModels || typeof rawModels !== "object" || Array.isArray(rawModels)) return undefined;

  const models: Partial<Record<LLMVendor, string>> = {};
  for (const [vendor, value] of Object.entries(rawModels as Record<string, unknown>)) {
    if (!isLLMVendor(vendor)) return undefined;
    if (typeof value !== "string" || value.length < 1) return undefined;
    models[vendor] = value;
  }
  return models;
}

/**
 * Assemble the `effective` block: what `ndx work` runs with no flags, from a
 * snapshot of `.n-dx.json` (+ the `.n-dx.local.json` overlay, local wins) and
 * `.hench/config.json`. The `llm` section goes through `parseLLMConfig`, the
 * extraction `loadLLMConfig` — the loader hench uses — applies.
 *
 * Returns the parsed `llm` config too: the tier table, failover chain and
 * review block resolve against that same object, so they cannot disagree with
 * `effective`.
 */
export function resolveEffectiveAgentConfigFrom(
  snapshot: ConfigSnapshot,
): { effective: EffectiveAgentConfig; llmConfig: LLMConfig } {
  const llmConfig = parseLLMConfig(snapshot.ndx);
  const vendor = llmConfig.vendor ?? DEFAULT_LLM_VENDOR;
  const hench = readHenchAgentSettings(snapshot);
  const { model, source } = resolveEffectiveAgentModel(vendor, hench.models, llmConfig);

  return {
    effective: {
      vendor,
      provider: resolveEffectiveProvider(vendor, hench.provider),
      model,
      modelSource: source,
    },
    llmConfig,
  };
}

/** {@link resolveEffectiveAgentConfigFrom} over the files on disk. */
export async function resolveEffectiveAgentConfig(
  projectDir: string,
): Promise<EffectiveAgentConfig> {
  return resolveEffectiveAgentConfigFrom(readConfigSnapshot(projectDir)).effective;
}

/** Where a `hench.review.*` value came from. */
export type ReviewSettingSource = "default" | "hench-config" | "project-config";

/** `hench.review.*` as saved: each field only when it holds a value hench's schema accepts. */
export interface HenchReviewSettings {
  mode?: { value: string; source: ReviewSettingSource };
  vendor?: { value: string; source: ReviewSettingSource };
  rounds?: { value: number; source: ReviewSettingSource };
}

/** `hench.quickReview.*` as saved: each field only when it holds a value hench's schema accepts. */
export interface HenchQuickReviewSettings {
  enabled?: { value: boolean; source: ReviewSettingSource };
  reviews?: { value: number; source: ReviewSettingSource };
}

/**
 * Bounds and default of `hench.quickReview.reviews`: hench's
 * `MIN_/MAX_/DEFAULT_QUICK_REVIEWS`, restated because web cannot import hench.
 * `tests/e2e/hench-config-gate-contract.test.js` keeps them equal.
 */
export const MIN_QUICK_REVIEWS = 1;
export const MAX_QUICK_REVIEWS = 5;
export const DEFAULT_QUICK_REVIEWS = 3;

const REVIEW_MODES: readonly string[] = ["off", "self", "pair"];
const REVIEWERS: readonly string[] = ["claude", "codex"];

type PickSetting = <T>(
  key: string,
  accept: (value: unknown) => value is T,
) => { value: T; source: ReviewSettingSource } | undefined;

/** Reads one `hench.<section>` object, the `hench` overrides on top of `.hench/config.json`. */
function sectionReader(snapshot: ConfigSnapshot, section: "review" | "quickReview"): PickSetting {
  const sectionOf = (config: Record<string, unknown>): Record<string, unknown> => {
    const value = config[section];
    return isRecord(value) ? value : {};
  };
  const base = sectionOf(snapshot.hench);
  const overrides = sectionOf(henchOverrides(snapshot));
  return (key, accept) => {
    const override = overrides[key];
    if (accept(override)) return { value: override, source: "project-config" };
    const saved = base[key];
    if (accept(saved)) return { value: saved, source: "hench-config" };
    return undefined;
  };
}

/**
 * `hench.review.*` from `.hench/config.json`, with the `hench` sections of
 * `.n-dx.json` and `.n-dx.local.json` on top (local wins) — the layering
 * {@link readHenchAgentSettings} applies. A value hench's schema would refuse
 * counts as unset for its field, so the page shows what `ndx work` falls back to.
 */
export function readHenchReviewSettings(snapshot: ConfigSnapshot): HenchReviewSettings {
  const pick = sectionReader(snapshot, "review");
  const mode = pick("mode", (v): v is string => typeof v === "string" && REVIEW_MODES.includes(v));
  const vendor = pick("vendor", (v): v is string => typeof v === "string" && REVIEWERS.includes(v));
  const rounds = pick(
    "rounds",
    (v): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 3,
  );
  return {
    ...(mode ? { mode } : {}),
    ...(vendor ? { vendor } : {}),
    ...(rounds ? { rounds } : {}),
  };
}

/** Whether a value is a reviewer count hench accepts. */
export function isQuickReviewCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_QUICK_REVIEWS && value <= MAX_QUICK_REVIEWS;
}

/** `hench.quickReview.*`, layered and filtered as {@link readHenchReviewSettings} does. */
export function readHenchQuickReviewSettings(snapshot: ConfigSnapshot): HenchQuickReviewSettings {
  const pick = sectionReader(snapshot, "quickReview");
  const enabled = pick("enabled", (v): v is boolean => typeof v === "boolean");
  const reviews = pick("reviews", isQuickReviewCount);
  return { ...(enabled ? { enabled } : {}), ...(reviews ? { reviews } : {}) };
}

/**
 * The rex folder `ndx work --plan-queue` plans from, or `undefined` when it
 * cannot be told from here.
 *
 * Twin of hench's `cmdPlanQueue` read: `loadConfig` layers `rexDir` from
 * `.hench/config.json`, then the `hench` sections of `.n-dx.json` and
 * `.n-dx.local.json` (local wins), and `resolveHenchRexDir`
 * (`packages/hench/src/store/paths.ts`) maps the legacy `.rex` to the
 * layout's rex folder and joins anything else to the project root.
 * `tests/integration/effective-agent-config-contract.test.js` pins the two.
 *
 * An absent `.hench/config.json` is hench's default, `.rex`. One that does not
 * parse as an object, or a `rexDir` that is not a string in any layer, is
 * where hench's salvage and warnings take over, so the answer is `undefined`
 * and the caller asks the planner instead of guessing.
 */
export function resolveEffectiveHenchRexDir(projectDir: string): string | undefined {
  const layout = resolveLayout(projectDir);
  let configured: unknown = PROJECT_DIRS.REX;
  const configPath = join(layout.henchDir, "config.json");
  if (existsSync(configPath)) {
    let saved: unknown;
    try {
      saved = JSON.parse(readFileSync(configPath, "utf-8"));
    } catch {
      return undefined;
    }
    if (!isRecord(saved)) return undefined;
    if ("rexDir" in saved) configured = saved["rexDir"];
  }
  for (const file of [layout.configFile, layout.localConfigFile]) {
    const section = readJsonObject(file)["hench"];
    if (isRecord(section) && "rexDir" in section) configured = section["rexDir"];
  }
  if (typeof configured !== "string") return undefined;
  return configured === PROJECT_DIRS.REX ? layout.rexDir : join(projectDir, configured);
}
