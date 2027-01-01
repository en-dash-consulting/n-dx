/**
 * LLM provider configuration API routes.
 *
 * Reads and writes LLM provider settings from `.n-dx.json` under the
 * `llm` key (modern namespace) and `claude` key (legacy namespace), merged
 * with `.n-dx.local.json` (local wins) for reads — the same "local wins"
 * overlay `packages/core/config.js` and `@n-dx/llm-client`'s config loader
 * apply, so a per-machine override in the gitignored local file is reflected
 * here too. Writes still go to the shared `.n-dx.json` only.
 * Auth-sensitive fields (api_key, api_endpoint, cli_path) are omitted
 * from the response; only vendor selection and model names are exposed.
 *
 * GET /api/llm/config   — current LLM provider configuration
 * PUT /api/llm/config   — update LLM provider configuration
 * POST /api/llm/config/preview — resolve unsaved edits in memory; writes nothing
 * GET /api/llm/catalog  — per-vendor model catalog and provider choices hench accepts
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import type { ServerContext } from "./types.js";
import { commitSettingsChange } from "./settings-commit.js";
import { readNdxConfig, writeNdxConfig } from "./ndx-config-file.js";
import { respondIfConfigHeld } from "./config-write-gate.js";
import { isForeignSiteRequest, refuseForeignSite } from "./request-security.js";
import { isProjectRestricted, refuseWhileRestricted, TRUST_HINT } from "./trust-gate.js";
import { jsonResponse, errorResponse, readBody, errorMessage } from "./response-utils.js";
import { invalidateAuthCheckCache } from "./routes-commands.js";
import {
  LLM_VENDOR,
  TIER_MODELS,
  MODEL_COSTS,
  RETIRED_MODELS,
  isModelCompatibleWithVendor,
  resolveClaudeConfig,
  parseLLMConfig,
  loadLLMConfig,
  supportsOpenAiTurns,
  cliAuthConflictError,
  resolveLayout,
  getNextFailoverAttempt,
  DEFAULT_LOCAL_HOST,
  DEFAULT_LOCAL_PORT,
  isPlausibleLlmHost,
  isValidPort,
  describeLocalEndpointProblem,
  acceptsImageInput,
} from "@n-dx/llm-client";
import type { LLMConfig, LLMVendor, ClaudeFieldSource, ListableVendor } from "@n-dx/llm-client";
import {
  FORBIDDEN_CONFIG_SEGMENTS,
  VENDOR_PROVIDERS,
  validateConfigKeyValue,
  validateProviderForVendor,
} from "./hench-config-fields.js";
import {
  readConfigSnapshot,
  readEffectiveNdxConfig,
  resolveEffectiveAgentConfig,
  resolveEffectiveAgentConfigFrom,
  resolveEffectiveAgentModel,
  resolveEffectiveProvider,
  readHenchAgentSettings,
  readHenchReviewSettings,
} from "./effective-agent-config.js";
import type { ConfigSnapshot } from "./effective-agent-config.js";
import {
  HENCH_REVIEW_PATHS,
  REVIEW_MODEL_PATH,
  buildQuickReviewInfo,
  buildReviewInfo,
  findShadowedQuickReviewChanges,
  validateQuickReviewChange,
  validateReviewChange,
} from "./llm-review.js";
import type { QuickReviewInfo, ReviewInfo } from "./llm-review.js";
import { isRecord } from "../shared/index.js";
import {
  getLiveVendorProbe,
  clearLlmCatalogCache,
  claudeReadiness,
  codexReadiness,
  googleReadiness,
  localReadiness,
} from "./llm-catalog.js";
import type { CliInfo, LiveVendorProbe, VendorReadiness } from "./llm-catalog.js";
import { buildRouteOverrides, buildTierTable, buildVendorTiers } from "./llm-tiers.js";
import type { RouteOverride, TierRow, VendorTierSummary } from "./llm-tiers.js";
import type { EffectiveAgentConfig } from "./effective-agent-config.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface VendorConfig {
  model: string | null;
  lightModel: string | null;
}

/** Second-model verifier config, nested under `local`. */
export interface LocalVerifierVendorConfig {
  host: string | null;
  port: number | null;
  model: string | null;
  maxCycles: number | null;
}

/** Local model config shape returned by GET /api/llm/config. */
export interface LocalVendorConfig {
  model: string | null;
  lightModel: string | null;
  host: string | null;
  port: number | null;
  /** Max context window (tokens) hench pre-checks a brief against before sending. */
  maxContextTokens: number | null;
  /**
   * Per-request timeout in ms for local completions (0 = no timeout).
   * Null means unset — the provider default of 5 min applies. Distinct from
   * `cli.timeoutMs`, which bounds a whole command rather than one request.
   */
  timeoutMs: number | null;
  /** Retries after a refused or dropped connection (default 6). Null when unset. */
  maxRetries: number | null;
  /** First wait in ms before a connection retry (default 2000). Null when unset. */
  retryBaseDelayMs: number | null;
  /** Cap on one connection-retry wait in ms (default 60000). Null when unset. */
  retryMaxDelayMs: number | null;
  /** Resends of a turn the model answered with malformed output (default 3). Null when unset. */
  maxFormatRetries: number | null;
  /** Second-model review pass config. All fields null when unset. */
  verifier: LocalVerifierVendorConfig;
}

/** Shape returned by GET /api/llm/config. */
export interface LlmConfigResponse {
  /** Active LLM vendor: "claude", "codex", "google", "local", or null if unset. */
  vendor: string | null;
  /**
   * Claude settings, resolved **per field** across `llm.claude.*` and the
   * legacy top-level `claude.*` — see `claudeSources` for which location each
   * value came from.
   */
  claude: VendorConfig;
  /** Codex-specific settings from llm.codex.* */
  codex: VendorConfig;
  /** Google Gemini settings from llm.google.* */
  google: VendorConfig;
  /** Local server settings from llm.local.* */
  local: LocalVendorConfig;
  /**
   * Where each resolved Claude field came from, so the dashboard can mark a
   * value as still living under a deprecated key. Only fields that resolved to
   * a value appear. Writes always go to the modern `llm.claude.*` namespace —
   * a `"legacy"` source is a display fact, never a write target.
   */
  claudeSources: Partial<Record<"model" | "lightModel", ClaudeFieldSource>>;
  /** Enable automatic failover on model/vendor errors. */
  autoFailover?: boolean;
  /**
   * The per-vendor agent model override, `hench.models.<vendor>` in the project
   * config (`.n-dx.json` merged with the local overlay). A vendor with no
   * override is absent. This is the key the picker writes — not the merged
   * view `effective` reports, which also folds in `.hench/config.json`.
   */
  agentModels: Partial<Record<LLMVendor, string>>;
  /**
   * What `ndx work` runs with no flags, resolved across `.n-dx.json` and
   * `.hench/config.json`. Every other field on this response is a configured
   * key; this one is the answer those keys add up to. See
   * `effective-agent-config.ts` for the resolution and why web keeps a twin of
   * it.
   */
  effective: EffectiveAgentConfig;
  /**
   * Why `ndx work` would refuse to run {@link LlmConfigResponse.effective};
   * empty when it would run. The viewer renders these and runs no check of its
   * own, so the rules live only here, beside the validators they come from.
   */
  effectiveProblems: EffectiveProblem[];
  /**
   * Whether the model `ndx work` runs ({@link LlmConfigResponse.effective})
   * takes image input. Quick Add offers to attach images to a new change only
   * when it does, since that model is the one that will look at them.
   */
  imageInput: boolean;
  /**
   * The model tier table for the active vendor: the model each tier resolves
   * to, the key that supplied it, and the commands that run on it. See
   * `llm-tiers.ts`.
   */
  tiers: TierRow[];
  /**
   * Light, standard and heavy for each of claude, codex and local, active or
   * not. Read-only context for the Tune "Your tooling" tile; `tiers` above is
   * the editable table for the active vendor.
   */
  vendorTiers: Record<"claude" | "codex" | "local", VendorTierSummary[]>;
  /** Commands whose saved `llm.routes` entry differs from the default route. */
  routeOverrides: RouteOverride[];
  /**
   * Failover chain information.
   */
  failover: FailoverInfo;
  /**
   * The review pass: its saved settings, each reviewer vendor's model, and
   * whether review can run for the active vendor and provider. See
   * `llm-review.ts`.
   */
  review: ReviewInfo;
  /** The experimental quick review step's settings, and whether it can run. */
  quickReview: QuickReviewInfo;
}

/** Failover information for the active vendor/provider combination. */
export interface FailoverInfo {
  /** Whether automatic failover is enabled in the config. */
  enabled: boolean;
  /** Whether the provider supports failover: Claude API or a supported Codex API config. Independent of enabled. */
  applies: boolean;
  /** Why applies is false (empty when applies is true). */
  reason?: string;
  /** The effective model followed by the next three models in the failover chain. */
  chain: string[];
}

/** One reason the resolved agent config would be refused. */
export interface EffectiveProblem {
  field: "provider" | "model";
  message: string;
}

/** Shape expected by PUT /api/llm/config. */
interface LlmConfigPutBody {
  /** Dot-path → string, boolean, number, or null value. */
  changes: Record<string, string | boolean | number | null>;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const VALID_VENDORS: ReadonlySet<string> = new Set([
  LLM_VENDOR.CLAUDE,
  LLM_VENDOR.CODEX,
  LLM_VENDOR.GOOGLE,
  LLM_VENDOR.LOCAL,
]);

/**
 * Legacy top-level `claude.*` write paths, mapped to the key that replaces
 * them.
 *
 * Reads still fold these in per field (see `resolveClaudeConfig`), so an
 * existing project keeps working untouched; writes go to `llm.claude.*` only.
 * Only the two fields the dashboard can set are listed — the auth fields are
 * not writable through this route at all, under either name.
 */
const DEPRECATED_WRITE_PATHS: Readonly<Record<string, string>> = {
  "claude.model": "llm.claude.model",
  "claude.lightModel": "llm.claude.lightModel",
};

/** Writable paths. Auth fields (api_key, api_endpoint, cli_path) are excluded. */
const VALID_PATHS = new Set([
  "llm.vendor",
  // Standard-tier shorthand for the active vendor. Was writable via the CLI
  // but absent here, so the dashboard could not see or set the field with the
  // highest precedence over the model actually used.
  "llm.model",
  "llm.claude.model",
  "llm.claude.lightModel",
  "llm.codex.model",
  "llm.codex.lightModel",
  "llm.google.model",
  "llm.google.lightModel",
  "llm.local.model",
  "llm.local.lightModel",
  "llm.local.host",
  "llm.local.port",
  "llm.local.maxContextTokens",
  "llm.local.timeoutMs",
  "llm.local.maxRetries",
  "llm.local.retryBaseDelayMs",
  "llm.local.retryMaxDelayMs",
  "llm.local.maxFormatRetries",
  "llm.local.verifier.host",
  "llm.local.verifier.port",
  "llm.local.verifier.model",
  "llm.local.verifier.maxCycles",
  "llm.autoFailover",
  "llm.escalation.enabled",
  "llm.escalation.maxSteps",
  // `claude.model` / `claude.lightModel` used to be listed here. They are read
  // (per field, beside their `llm.claude.*` twins) but no longer written — see
  // DEPRECATED_WRITE_PATHS above, which refuses them by name.
]);

/** Routing tiers a `llm.routes.<class>` value may name. */
const TASK_TIERS: ReadonlySet<string> = new Set(["light", "standard", "heavy", "free"]);

/** Effort levels a `llm.effort.<class>` value may name. */
const EFFORT_LEVELS: ReadonlySet<string> = new Set(["low", "medium", "high", "xhigh", "max"]);

/**
 * Path families whose trailing segments are variable, so they cannot be
 * enumerated in {@link VALID_PATHS}: `llm.tiers.<vendor>.<tier>`,
 * `llm.routes.<class>`, and `llm.effort.<class>`.
 */
const PARAMETERIZED_PREFIXES = ["llm.tiers.", "llm.routes.", "llm.effort."] as const;

/**
 * Sections holding a flat map keyed by task class.
 *
 * Task classes contain dots (`agent.execute`), and so does the path syntax, so
 * these paths must set one literal key rather than nesting — nested config is
 * silently ignored by the flat-map extractor in `loadLLMConfig`, which would
 * make the write appear to succeed and do nothing.
 */
const FLAT_MAP_PREFIXES = ["llm.routes.", "llm.effort."] as const;

/** `hench.models.<vendor>` — the agent model override `ndx work` honours after `--model`. */
const AGENT_MODEL_PATH = /^hench\.models\.(claude|codex|google|local)$/;

/**
 * The vendor a model-valued path is scoped to, or null for any other path:
 * `llm.<vendor>.model`, `llm.<vendor>.lightModel`, `llm.tiers.<vendor>.<tier>`, and
 * `hench.models.<vendor>`.
 */
function modelPathVendor(path: string): LLMVendor | null {
  const agent = AGENT_MODEL_PATH.exec(path);
  if (agent) return agent[1] as LLMVendor;
  const llm = /^llm\.(claude|codex|google|local)\.(model|lightModel)$/.exec(path) ?? REVIEW_MODEL_PATH.exec(path);
  if (llm) return llm[1] as LLMVendor;
  const tier = /^llm\.(claude|codex|google|local)\.tiers\.(light|standard|heavy|free)$/.exec(path);
  if (tier) return tier[1] as LLMVendor;
  const tierPath = /^llm\.tiers\.(claude|codex|google|local)\./.exec(path);
  if (tierPath) return tierPath[1] as LLMVendor;
  return null;
}

/**
 * Refuse a model id the vendor cannot run — the check `ndx work` applies, made
 * at write time so the next run does not fail on it. `local` runs whatever the
 * server has loaded, so any id is accepted there. Returns an error message, or
 * null when the change is acceptable (including a delete).
 */
function validateModelForVendor(path: string, value: unknown): string | null {
  const vendor = modelPathVendor(path);
  if (!vendor || vendor === LLM_VENDOR.LOCAL) return null;
  if (typeof value !== "string" || value === "") return null;
  if (isModelCompatibleWithVendor(vendor, value)) return null;
  return `Model "${value}" is not a ${vendor} model; "${path}" was not changed.`;
}

function isWritablePath(path: string): boolean {
  if (VALID_PATHS.has(path)) return true;
  if (AGENT_MODEL_PATH.test(path)) return true;
  if (HENCH_REVIEW_PATHS.has(path) || REVIEW_MODEL_PATH.test(path)) return true;
  return PARAMETERIZED_PREFIXES.some(
    (prefix) => path.startsWith(prefix) && path.length > prefix.length,
  );
}

/** Split a path into object keys, keeping flat-map task classes intact. */
function splitConfigPath(path: string): string[] {
  for (const prefix of FLAT_MAP_PREFIXES) {
    if (path.startsWith(prefix) && path.length > prefix.length) {
      return [...prefix.slice(0, -1).split("."), path.slice(prefix.length)];
    }
  }
  return path.split(".");
}

/**
 * Reject a parameterized path or value the resolver could not honor.
 * Returns an error message, or null when the change is acceptable.
 *
 * A delete (`deleting`) is held to the same path shape as a set — a tier is
 * `llm.tiers.<vendor>.<tier>` whether it is being written or cleared — but
 * not to the value rules, since there is no value.
 */
function validateRoutingChange(path: string, value: unknown, deleting = false): string | null {
  if (path.startsWith("llm.tiers.")) {
    const rest = path.slice("llm.tiers.".length);
    const segments = rest.split(".");
    if (segments.length !== 2) {
      return `Invalid path "${path}". Expected llm.tiers.<vendor>.<tier>.`;
    }
    const [vendor, tier] = segments;
    if (!VALID_VENDORS.has(vendor)) {
      return `Unknown vendor "${vendor}" in "${path}". Expected one of: ${[...VALID_VENDORS].join(", ")}.`;
    }
    if (!TASK_TIERS.has(tier)) {
      return `Unknown tier "${tier}" in "${path}". Expected one of: ${[...TASK_TIERS].join(", ")}.`;
    }
    // Model ID validation is performed by validateModelForVendor, called after this path check
    if (!deleting && typeof value !== "string") {
      return `Value for "${path}" must be a model ID string.`;
    }
    return null;
  }

  // Routes and effort are flat maps keyed by task class, so the path has no
  // shape to hold a delete to; only a set has a value to check.
  if (deleting) return null;

  if (path.startsWith("llm.routes.")) {
    if (typeof value !== "string" || !TASK_TIERS.has(value)) {
      return `Value for "${path}" must be one of: ${[...TASK_TIERS].join(", ")}; got ${JSON.stringify(value)}.`;
    }
    return null;
  }

  if (path.startsWith("llm.effort.")) {
    if (typeof value !== "string" || !EFFORT_LEVELS.has(value)) {
      return `Value for "${path}" must be one of: ${[...EFFORT_LEVELS].join(", ")}; got ${JSON.stringify(value)}.`;
    }
    return null;
  }

  if (path === "llm.escalation.maxSteps") {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0) {
      return `Value for "${path}" must be a non-negative integer, got ${JSON.stringify(value)}.`;
    }
    return null;
  }

  return null;
}

/** The llm.local connection- and format-retry settings: non-negative integers, 0 meaningful. */
const LOCAL_RETRY_PATHS = [
  "llm.local.maxRetries",
  "llm.local.retryBaseDelayMs",
  "llm.local.retryMaxDelayMs",
  "llm.local.maxFormatRetries",
] as const;

/** Paths that accept numeric values (stored as numbers in JSON). */
const NUMERIC_PATHS = new Set([
  "llm.local.port",
  "llm.local.maxContextTokens",
  "llm.local.timeoutMs",
  ...LOCAL_RETRY_PATHS,
  "llm.local.verifier.port",
  "llm.local.verifier.maxCycles",
  "llm.escalation.maxSteps",
  "hench.review.rounds",
  "hench.quickReview.reviews",
]);

/** Numeric paths validated as a TCP port (1–65535) rather than a plain positive integer. */
const PORT_PATHS = new Set(["llm.local.port", "llm.local.verifier.port"]);

/** String paths that name a server and are validated with `isPlausibleLlmHost`. */
const HOST_PATHS = new Set(["llm.local.host", "llm.local.verifier.host"]);

/** Numeric paths where 0 is meaningful (0 = no timeout, 0 = no retries) and must not be rejected. */
const NON_NEGATIVE_PATHS = new Set<string>(["llm.local.timeoutMs", ...LOCAL_RETRY_PATHS]);

/** Paths that accept boolean values. */
const BOOLEAN_PATHS = new Set(["llm.autoFailover", "llm.escalation.enabled", "hench.quickReview.enabled"]);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Read a string leaf from a nested object. Returns null if absent or not a string. */
function getString(obj: Record<string, unknown>, key: string): string | null {
  const v = obj[key];
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** Read a numeric leaf from a nested object. Returns null if absent or not a number. */
function getNumber(obj: Record<string, unknown>, key: string): number | null {
  const v = obj[key];
  return typeof v === "number" ? v : null;
}

/**
 * Set a nested value by dot-separated path, creating intermediate objects.
 *
 * A `__proto__` / `constructor` / `prototype` segment is a no-op: walking
 * through one lands on Object.prototype, and a write there reaches every
 * object in the process. validateLlmChange refuses such a path first; this is
 * the second line for a caller that bypasses it.
 */
function setByPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = splitConfigPath(path);
  if (parts.some((part) => FORBIDDEN_CONFIG_SEGMENTS.has(part))) return;
  let current: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    // An array too: a key set on one is lost when the file is written as JSON.
    if (!isRecord(current[part])) current[part] = {};
    current = current[part] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]] = value;
}

/**
 * Delete a nested key by dot-separated path. Same prototype-chain guard as
 * setByPath: `llm.tiers.__proto__.toString` once deleted Object.prototype's
 * toString from the server process.
 */
function deleteByPath(obj: Record<string, unknown>, path: string): void {
  const parts = splitConfigPath(path);
  if (parts.some((part) => FORBIDDEN_CONFIG_SEGMENTS.has(part))) return;
  let current: unknown = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (current == null || typeof current !== "object") return;
    current = (current as Record<string, unknown>)[parts[i]];
  }
  if (current != null && typeof current === "object") {
    delete (current as Record<string, unknown>)[parts[parts.length - 1]];
  }
}

/**
 * Drop `hench.models` / `hench.review` / `hench.quickReview` once their last
 * key is cleared, and `hench` once that leaves it empty, so "Use project
 * default" leaves no residue in `.n-dx.json`. Only ever removes objects this route emptied itself.
 */
function pruneEmptyHenchSections(config: Record<string, unknown>): void {
  const hench = config["hench"];
  if (!hench || typeof hench !== "object") return;
  const henchObj = hench as Record<string, unknown>;
  for (const section of ["models", "review", "quickReview"]) {
    const value = henchObj[section];
    if (value && typeof value === "object" && Object.keys(value).length === 0) {
      delete henchObj[section];
    }
  }
  if (Object.keys(henchObj).length === 0) delete config["hench"];
}

/**
 * Read the active `llm.vendor` from `.n-dx.json` merged with the local
 * overlay (local wins), or null if unset. Shared with `routes-hench.ts` and
 * `routes-adaptive.ts` so a hench-config `provider` write can be validated
 * against the vendor actually in effect.
 */
export function resolveActiveVendor(projectDir: string): string | null {
  const config = readEffectiveNdxConfig(projectDir);
  const llm = (config["llm"] ?? {}) as Record<string, unknown>;
  return typeof llm["vendor"] === "string" ? llm["vendor"] : null;
}

/** The agent's vendor and model as the Live views show them; both null when the config cannot be resolved. */
export interface ActiveAgentModel {
  vendor: string | null;
  model: string | null;
}

const activeAgentModels = new Map<string, ActiveAgentModel>();

/**
 * The vendor and model `ndx work` runs — the `effective` block of
 * `GET /api/llm/config`, so the Live strip and Robot Wrangler name the same
 * robot. Remembered per project for {@link lastActiveAgentModel}.
 *
 * A config that fails to resolve (malformed `.n-dx.json`) yields nulls and a
 * log line rather than a throw: the Live views must keep answering, and the
 * LLM settings page is where that error is reported.
 */
export async function resolveActiveAgentModel(projectDir: string): Promise<ActiveAgentModel> {
  let resolved: ActiveAgentModel;
  try {
    const { vendor, model } = await resolveEffectiveAgentConfig(projectDir);
    resolved = { vendor, model };
  } catch (err) {
    console.error(`[llm] effective agent config unresolved for ${projectDir}: ${(err as Error).message}`);
    resolved = { vendor: null, model: null };
  }
  activeAgentModels.set(projectDir, resolved);
  return resolved;
}

/** The last {@link resolveActiveAgentModel} answer for the project, for synchronous snapshot builders. */
export function lastActiveAgentModel(projectDir: string): ActiveAgentModel {
  return activeAgentModels.get(projectDir) ?? { vendor: null, model: null };
}

/**
 * Refusals `ndx work` would raise for the resolved config. The provider check
 * is the one the dashboard already applies on write; the model check is
 * llm-client's, skipped for `local` where any loaded model id is valid.
 */
function findEffectiveProblems(effective: EffectiveAgentConfig, llmConfig: LLMConfig): EffectiveProblem[] {
  const problems: EffectiveProblem[] = [];
  const providerError = validateProviderForVendor(effective.provider, effective.vendor);
  if (providerError) problems.push({ field: "provider", message: providerError });
  if (
    effective.vendor !== LLM_VENDOR.LOCAL &&
    !isModelCompatibleWithVendor(effective.vendor, effective.model)
  ) {
    problems.push({
      field: "model",
      message: `Model "${effective.model}" is not a ${effective.vendor} model.`,
    });
  }
  if (effective.vendor === LLM_VENDOR.CODEX && effective.provider === "api") {
    if (llmConfig.codex?.auth === "cli") {
      problems.push({ field: "provider", message: cliAuthConflictError(effective.vendor, "the OpenAI API").message });
    }
    if (problems.every(problem => problem.field !== "model") && !supportsOpenAiTurns(effective.model)) {
      problems.push({ field: "model", message: `OpenAI model "${effective.model}" has no verified agent-turn support.` });
    }
  }
  return problems;
}

/** `hench.models.<vendor>` entries from a parsed project config; non-string and unknown-vendor keys are skipped. */
function readAgentModels(config: Record<string, unknown>): Partial<Record<LLMVendor, string>> {
  const hench = (config["hench"] ?? {}) as Record<string, unknown>;
  const raw = (hench["models"] ?? {}) as Record<string, unknown>;
  const models: Partial<Record<LLMVendor, string>> = {};
  for (const vendor of VALID_VENDORS) {
    const value = getString(raw, vendor);
    if (value) models[vendor as LLMVendor] = value;
  }
  return models;
}

/**
 * Build the failover chain for the given effective vendor/provider/model.
 * Applies to Claude API and supported Codex API configs, independently of the
 * toggle. CLI and Google retain the resolver chain with applies=false.
 * For local, returns applies=false with an empty chain.
 */
function buildFailoverInfo(
  effective: EffectiveAgentConfig,
  llmConfig: LLMConfig,
  effectiveProblems: readonly EffectiveProblem[],
): FailoverInfo {
  const enabled = llmConfig.autoFailover === true;

  const isClaudeApi = effective.vendor === LLM_VENDOR.CLAUDE && effective.provider === "api";
  const isCodexApi = effective.vendor === LLM_VENDOR.CODEX && effective.provider === "api";

  // Preserve the resolver chain even when the provider cannot execute it.
  const supportsFailover =
    effective.vendor === LLM_VENDOR.CLAUDE ||
    effective.vendor === LLM_VENDOR.CODEX ||
    effective.vendor === LLM_VENDOR.GOOGLE;

  if (supportsFailover) {
    // Build the failover chain
    const chain: string[] = [effective.model];

    // Attempts 1-3 represent the next three failover attempts
    // Safe to use vendor directly since we checked supportsFailover above
    // and effective.vendor is never null (it defaults to "claude")
    for (let attempt = 1; attempt <= 3; attempt++) {
      const result = getNextFailoverAttempt(
        attempt,
        effective.vendor as "claude" | "codex" | "google",
        llmConfig,
      );
      if (result.isExhausted || !result.model) break;
      chain.push(result.model);
    }

    if (isClaudeApi || (isCodexApi && effectiveProblems.length === 0)) {
      return {
        enabled,
        applies: true,
        chain,
      };
    }

    // Explain the provider limitation or the existing direct API refusal.
    let reason: string;
    if (effective.vendor === LLM_VENDOR.CLAUDE) {
      reason = "Failover is not available for Claude CLI. Use the API connection for failover.";
    } else if (isCodexApi) {
      reason = `Failover is not available for this Codex API configuration. ${effectiveProblems.map(problem => problem.message).join(" ")}`;
    } else if (effective.vendor === LLM_VENDOR.CODEX) {
      reason = "Failover is not available for Codex CLI, including CLI with API-key authentication. Use the API connection with a supported OpenAI agent model for failover.";
    } else {
      // Google
      reason = "Failover is not available for Google Gemini. Use Claude or supported Codex models on the API connection for failover.";
    }

    return {
      enabled,
      applies: false,
      reason,
      chain,
    };
  }

  // For local and other vendors, return applies=false with empty chain
  let reason: string;
  if (effective.vendor === LLM_VENDOR.LOCAL) {
    reason = "Failover is not available for local models. Use Claude or supported Codex models on the API connection for failover.";
  } else {
    reason = "Failover requires a configured vendor.";
  }

  return {
    enabled,
    applies: false,
    reason,
    chain: [],
  };
}

/** The answers a config adds up to, as opposed to the keys it holds. What the preview returns. */
export type LlmResolution = Pick<
  LlmConfigResponse,
  "effective" | "effectiveProblems" | "tiers" | "failover" | "review" | "quickReview"
>;

/**
 * Resolve a snapshot to what a run would do. The one function behind both
 * `GET /api/llm/config` (a snapshot read from disk) and
 * `POST /api/llm/config/preview` (that snapshot with unsaved edits applied), so
 * the preview cannot answer differently from the page it previews.
 */
function resolveLlmConfig(snapshot: ConfigSnapshot): LlmResolution {
  const { effective, llmConfig } = resolveEffectiveAgentConfigFrom(snapshot);
  const effectiveProblems = findEffectiveProblems(effective, llmConfig);
  return {
    effective,
    effectiveProblems,
    tiers: buildTierTable(effective.vendor, llmConfig, effective),
    failover: buildFailoverInfo(effective, llmConfig, effectiveProblems),
    review: buildReviewInfo(effective, llmConfig, readHenchReviewSettings(snapshot)),
    quickReview: buildQuickReviewInfo(effective, snapshot),
  };
}

function extractLlmConfig(projectDir: string): LlmConfigResponse {
  const snapshot = readConfigSnapshot(projectDir);
  const resolution = resolveLlmConfig(snapshot);
  const config = snapshot.ndx;
  const llm = (config["llm"] ?? {}) as Record<string, unknown>;
  const llmCodex = (llm["codex"] ?? {}) as Record<string, unknown>;
  const llmGoogle = (llm["google"] ?? {}) as Record<string, unknown>;
  const llmLocal = (llm["local"] ?? {}) as Record<string, unknown>;
  const llmLocalVerifier = (llmLocal["verifier"] ?? {}) as Record<string, unknown>;

  // Claude resolves per field across `llm.claude.*` and legacy `claude.*` —
  // the same resolution `loadLLMConfig` and `GET /api/ndx-config` use, so the
  // dashboard shows the value the next run will actually use.
  const claude = resolveClaudeConfig(llm["claude"], config["claude"]);

  const result: LlmConfigResponse = {
    vendor: typeof llm["vendor"] === "string" ? llm["vendor"] : null,
    claude: {
      model: claude.config?.model ?? null,
      lightModel: claude.config?.lightModel ?? null,
    },
    codex: {
      model: getString(llmCodex, "model"),
      lightModel: getString(llmCodex, "lightModel"),
    },
    google: {
      model: getString(llmGoogle, "model"),
      lightModel: getString(llmGoogle, "lightModel"),
    },
    local: {
      model: getString(llmLocal, "model"),
      lightModel: getString(llmLocal, "lightModel"),
      host: getString(llmLocal, "host"),
      port: getNumber(llmLocal, "port"),
      maxContextTokens: getNumber(llmLocal, "maxContextTokens"),
      timeoutMs: getNumber(llmLocal, "timeoutMs"),
      maxRetries: getNumber(llmLocal, "maxRetries"),
      retryBaseDelayMs: getNumber(llmLocal, "retryBaseDelayMs"),
      retryMaxDelayMs: getNumber(llmLocal, "retryMaxDelayMs"),
      maxFormatRetries: getNumber(llmLocal, "maxFormatRetries"),
      verifier: {
        host: getString(llmLocalVerifier, "host"),
        port: getNumber(llmLocalVerifier, "port"),
        model: getString(llmLocalVerifier, "model"),
        maxCycles: getNumber(llmLocalVerifier, "maxCycles"),
      },
    },
    claudeSources: {
      ...(claude.sources.model ? { model: claude.sources.model } : {}),
      ...(claude.sources.lightModel ? { lightModel: claude.sources.lightModel } : {}),
    },
    agentModels: readAgentModels(config),
    ...resolution,
    imageInput: acceptsImageInput(resolution.effective.vendor, resolution.effective.model),
    vendorTiers: buildVendorTiers(parseLLMConfig(config)),
    routeOverrides: buildRouteOverrides(parseLLMConfig(config)),
  };

  if (typeof llm["autoFailover"] === "boolean") {
    result.autoFailover = llm["autoFailover"];
  }

  return result;
}

// ---------------------------------------------------------------------------
// Local server health probe
// ---------------------------------------------------------------------------

const LOCAL_HEALTH_TIMEOUT_MS = 3_000;

interface LocalStatusResponse {
  ok: boolean;
  url: string;
  models: string[];
  error?: string;
}

// The host and port shape rule — `isPlausibleLlmHost`, `isValidPort` and the
// message `describeLocalEndpointProblem` writes — is `@n-dx/llm-client`'s:
// inference builds the same `http://${host}:${port}/v1` URL the probes do,
// so the dashboard imports the rule rather than carrying a copy of it.

/**
 * The host and port saved under `llm.local`, or the defaults where a key is
 * absent (unset, null, or a cleared host). Both pass the shape check in the
 * first shape; in the second a saved value that fails it — written by hand or
 * by an older dashboard — is carried as written with the message that names
 * it, so the caller reports it and never probes a URL built from it. A port
 * saved as the string `"1234"` is therefore an error here, as it is for
 * inference, and not a silent 1234.
 */
type SavedLocalEndpoint =
  | { host: string; port: number; error: null }
  | { host: unknown; port: unknown; error: string };

function savedLocalEndpoint(llmLocal: Record<string, unknown>): SavedLocalEndpoint {
  const savedHost = llmLocal["host"];
  const savedPort = llmLocal["port"];
  const host: unknown = savedHost == null || savedHost === "" ? DEFAULT_LOCAL_HOST : savedHost;
  const port: unknown = savedPort == null ? DEFAULT_LOCAL_PORT : savedPort;
  if (isPlausibleLlmHost(host) && isValidPort(port)) return { host, port, error: null };
  return { host, port, error: describeLocalEndpointProblem(host, port) ?? "Invalid LLM host or port" };
}

/** The error-object shape `probeLocalServer` answers with, for an endpoint that was never fetched. */
function unprobeableStatus(error: string): LocalStatusResponse {
  return { ok: false, url: "", models: [], error };
}

/**
 * Detect a refused TCP connection from a failed `fetch()`.
 *
 * Node's native `fetch` (undici) never puts "ECONNREFUSED" in `err.message` —
 * a refused connection surfaces as `TypeError: fetch failed`, with the real
 * code nested in `err.cause.code` (or, for a dual-stack connect attempt,
 * inside an AggregateError's `err.cause.errors[]`). Checking `err.message`
 * alone (the previous implementation) could never match the single most
 * common failure here: the local server just isn't running yet.
 */
function isConnectionRefused(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.message.includes("ECONNREFUSED")) return true;
  const cause = (err as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    if ((cause as { code?: unknown }).code === "ECONNREFUSED") return true;
    const nested = (cause as { errors?: unknown }).errors;
    if (Array.isArray(nested)) {
      return nested.some(
        (e) => e && typeof e === "object" && (e as { code?: unknown }).code === "ECONNREFUSED",
      );
    }
  }
  return false;
}

async function probeLocalServer(
  host: string,
  port: number,
): Promise<LocalStatusResponse> {
  const url = `http://${host}:${port}/v1/models`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LOCAL_HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) {
      return { ok: false, url, models: [], error: `HTTP ${res.status}` };
    }
    const data = await res.json() as { data?: Array<{ id: string }> };
    const models = (data.data ?? [])
      .map((m) => (typeof m.id === "string" ? m.id : ""))
      .filter(Boolean);
    return { ok: true, url, models };
  } catch (err) {
    const msg = errorMessage(err);
    const friendly = msg.includes("abort") || msg.includes("Cancel")
      ? "Timed out — is LM Studio running?"
      : isConnectionRefused(err)
        ? "Connection refused — check host/port"
        : msg;
    return { ok: false, url, models: [], error: friendly };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Local inference smoke test
// ---------------------------------------------------------------------------

const SMOKE_TEST_TIMEOUT_MS = 30_000; // local models can be slow to first token
const SMOKE_PROMPT = "Reply with only the word OK.";

interface SmokeTestResponse {
  ok: boolean;
  latencyMs: number;
  tokensPerSecond: number | null;
  outputTokens: number | null;
  reply: string | null;
  error?: string;
  url: string;
}

/** The route's answer: the smoke test plus how many models the tested server lists (null when unreadable). */
type LocalTestResponse = SmokeTestResponse & { modelCount: number | null };

async function runSmokeTest(
  host: string,
  port: number,
  model: string,
): Promise<SmokeTestResponse> {
  const url = `http://${host}:${port}/v1/chat/completions`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SMOKE_TEST_TIMEOUT_MS);
  const t0 = Date.now();
  try {
    const body: Record<string, unknown> = {
      messages: [{ role: "user", content: SMOKE_PROMPT }],
      max_tokens: 16,
      temperature: 0,
    };
    if (model) body.model = model;

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });

    const latencyMs = Date.now() - t0;

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, latencyMs, tokensPerSecond: null, outputTokens: null, reply: null, error: `HTTP ${res.status}: ${text.slice(0, 120)}`, url };
    }

    const data = await res.json() as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { completion_tokens?: number };
    };

    const reply = data.choices?.[0]?.message?.content?.trim() ?? null;
    const outputTokens = data.usage?.completion_tokens ?? null;
    const tokensPerSecond = outputTokens && latencyMs > 0
      ? Math.round((outputTokens / latencyMs) * 1000 * 10) / 10
      : null;

    return { ok: true, latencyMs, tokensPerSecond, outputTokens, reply, url };
  } catch (err) {
    const latencyMs = Date.now() - t0;
    const msg = errorMessage(err);
    const friendly = msg.includes("abort") || msg.includes("Cancel")
      ? `Timed out after ${SMOKE_TEST_TIMEOUT_MS / 1000}s — model may still be loading`
      : isConnectionRefused(err)
        ? "Connection refused — is LM Studio running?"
        : msg;
    return { ok: false, latencyMs, tokensPerSecond: null, outputTokens: null, reply: null, error: friendly, url };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Local profiles
// ---------------------------------------------------------------------------

export interface LocalProfile {
  name: string;
  host: string;
  port: number;
  model: string;
}

function readProfiles(projectDir: string): LocalProfile[] {
  const config = readNdxConfig(projectDir);
  const llm = (config["llm"] ?? {}) as Record<string, unknown>;
  const local = (llm["local"] ?? {}) as Record<string, unknown>;
  const raw = local["profiles"];
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (p): p is LocalProfile =>
      typeof p === "object" && p !== null &&
      typeof (p as Record<string, unknown>)["name"] === "string" &&
      typeof (p as Record<string, unknown>)["host"] === "string" &&
      typeof (p as Record<string, unknown>)["port"] === "number",
  ).map((p) => ({
    name: (p as LocalProfile).name,
    host: (p as LocalProfile).host,
    port: (p as LocalProfile).port,
    model: typeof (p as LocalProfile).model === "string" ? (p as LocalProfile).model : "",
  }));
}

function writeProfilesConfig(projectDir: string, profiles: LocalProfile[]): void {
  const config = readNdxConfig(projectDir);
  setByPath(config, "llm.local.profiles", profiles);
  writeNdxConfig(projectDir, config);
}

// ---------------------------------------------------------------------------
// Vendor/provider/model catalog
// ---------------------------------------------------------------------------

/** One cloud vendor's catalog entry: the models to offer and the provider choices hench accepts. */
export interface VendorCatalogEntry {
  models: string[];
  providers: Array<"cli" | "api">;
  /**
   * The model `ndx work` runs for this vendor with no `hench.models.<vendor>`
   * set: `llm.<vendor>.model` (legacy `claude.model` for Claude), else the
   * vendor default.
   */
  defaultModel: string;
  /** Live CLI client catalog or vendor API; see provenance. */
  source: "live" | "built-in";
  /** Catalog provenance is not inference entitlement. */
  provenance?: "codex-client-catalog" | "vendor-api" | "built-in";
  /** ISO time of the probe, including failed probes; null when not probed. */
  checkedAt: string | null;
  /** Why the built-in list is shown, or why live client models were excluded. */
  reason?: string;
  /** Whether the vendor can run as configured, judged for the provider it would run on. */
  readiness: VendorReadiness;
}

/** A vendor entry whose CLI is installed locally, with what `<binary> --version` reported. */
export interface CliVendorCatalogEntry extends VendorCatalogEntry {
  cli?: CliInfo;
}

/**
 * The local vendor's catalog entry. `models` comes from a live probe of the
 * configured local server rather than a static catalog, so an unreachable
 * server answers with an empty list and a `reason` instead of failing the
 * whole response.
 */
export interface LocalCatalogEntry {
  models: string[];
  providers: Array<"cli" | "api">;
  defaultModel: string;
  reachable: boolean;
  reason?: string;
  readiness: VendorReadiness;
}

/** Shape returned by GET /api/llm/catalog. */
export interface LlmCatalogResponse {
  claude: CliVendorCatalogEntry;
  codex: CliVendorCatalogEntry;
  google: VendorCatalogEntry;
  local: LocalCatalogEntry;
}

/**
 * Codex's built-in selection catalog, independent of pricing coverage.
 * Retain the pre-pricing-refresh set and explicitly include the new defaults
 * introduced by this catalog change, plus the current models added by name
 * on 2026-12-03 (6.1 Terra, 6.2 Astra, 6.2 Sol). Other ids require a successful live
 * listing; pricing metadata alone does not establish model availability.
 */
const BUILT_IN_CODEX_MODELS = [
  "gpt-5.4-mini",
  "gpt-5.5",
  "gpt-5.6-luna",
  "gpt-6-astra",
  "gpt-6-luna",
  "gpt-6.1-sol",
  "gpt-6.1-terra",
  "gpt-6.2-astra",
  "gpt-6.2-sol",
] as const;

/** Built-in selection ids, sorted; Claude and Google retain their tier/cost union. */
function cloudVendorModels(vendor: LLMVendor): string[] {
  if (vendor === LLM_VENDOR.CODEX) return [...BUILT_IN_CODEX_MODELS];
  const tierModels = Object.values(TIER_MODELS[vendor]).filter((m): m is string => Boolean(m));
  // A retired id keeps its price row for run history; it is not offered.
  const catalogModels = Object.keys(MODEL_COSTS)
    .filter((id) => isModelCompatibleWithVendor(vendor, id) && !RETIRED_MODELS.has(id));
  return [...new Set([...tierModels, ...catalogModels])].sort();
}

/**
 * Refuse a per-run model the active vendor's catalog does not offer — the
 * check behind an execute request's `options.model` / `options.reviewModel`.
 * The catalog is GET /api/llm/catalog's: the built-in list, plus the live
 * list. The live list is fetched (through the catalog's cache) only when the
 * built-in list misses, so a built-in model never waits on a vendor API —
 * while a live-only model the modal offered still passes once the cache has
 * expired, which a peek at the cache alone would refuse. `local` runs
 * whatever its server has loaded, so any id passes there, as it does for a
 * config write. Returns an error, or null.
 */
export async function validateCatalogModel(
  projectDir: string,
  vendor: string | null,
  model: string,
  providerOverride?: "cli" | "api",
): Promise<string | null> {
  if (vendor === LLM_VENDOR.LOCAL) return null;
  if (vendor !== LLM_VENDOR.CLAUDE && vendor !== LLM_VENDOR.CODEX && vendor !== LLM_VENDOR.GOOGLE) {
    return `No LLM vendor is configured (llm.vendor), so model "${model}" cannot be checked.`;
  }
  if (!isModelCompatibleWithVendor(vendor, model)) return `Model "${model}" is not a ${vendor} model.`;
  const provider = providerOverride ?? resolveEffectiveProvider(vendor, readHenchAgentSettings(readConfigSnapshot(projectDir)).provider);
  if (vendor === LLM_VENDOR.CODEX && provider === "api" && !supportsOpenAiTurns(model)) {
    return `OpenAI model "${model}" has no verified agent-turn support.`;
  }
  if (cloudVendorModels(vendor).includes(model)) return null;
  if (vendor !== LLM_VENDOR.GOOGLE) {
    const live = await getLiveVendorProbe(vendor, projectDir, { provider });
    if (live.listing.ok && live.listing.models.includes(model)) return null;
    if (!live.listing.ok) return `Cannot check model "${model}" in the ${vendor} catalog: ${live.listing.reason}`;
  }
  return `Model "${model}" is not in the ${vendor} catalog.`;
}

/**
 * Build the vendor/model/provider catalog: cloud-vendor models from
 * llm-client's catalog, local models from a live probe of the configured
 * local server, and provider choices from {@link VENDOR_PROVIDERS} — the
 * literal pinned against hench's own table by the cross-package contract
 * test (see that file's doc comment for why web keeps a copy at all).
 */
export async function buildLlmCatalog(projectDir: string, refresh: boolean): Promise<LlmCatalogResponse> {
  const snapshot = readConfigSnapshot(projectDir);
  const config = snapshot.ndx;
  const llmConfig = parseLLMConfig(config);
  // The model `ndx work` would run with no `hench.models.<vendor>` — resolved
  // through the same chain as `effective`, minus the hench override rung.
  const defaultModel = (vendor: LLMVendor): string =>
    resolveEffectiveAgentModel(vendor, undefined, llmConfig).model;
  const henchProvider = readHenchAgentSettings(snapshot).provider;
  const codexProvider = resolveEffectiveProvider(LLM_VENDOR.CODEX, henchProvider);
  const [claudeProbe, codexProbe] = await Promise.all([
    getLiveVendorProbe(LLM_VENDOR.CLAUDE, projectDir, { refresh }),
    getLiveVendorProbe(LLM_VENDOR.CODEX, projectDir, { refresh, provider: codexProvider }),
  ]);
  const cliEntry = (
    vendor: ListableVendor,
    probe: LiveVendorProbe,
    readiness: VendorReadiness,
  ): CliVendorCatalogEntry => {
    const builtIn = cloudVendorModels(vendor);
    const live = probe.listing.ok;
    const models = probe.listing.ok ? probe.listing.models : builtIn;
    const directOpenAi = vendor === LLM_VENDOR.CODEX && codexProvider === "api";
    // A client may advertise custom-provider deployment names. Keep the picker
    // within the same vendor policy as config, saved-run and launch validation.
    const selectableModels = vendor === LLM_VENDOR.CODEX && !directOpenAi
      ? models.filter((model) => isModelCompatibleWithVendor(vendor, model))
      : models;
    const excludedClientModels = selectableModels.length !== models.length;
    return {
      models: directOpenAi ? selectableModels.filter(supportsOpenAiTurns) : selectableModels,
      providers: [...VENDOR_PROVIDERS[vendor]],
      defaultModel: defaultModel(vendor),
      source: live ? "live" : "built-in",
      provenance: live ? (vendor === LLM_VENDOR.CODEX && codexProvider === "cli" ? "codex-client-catalog" : "vendor-api") : "built-in",
      checkedAt: probe.checkedAt,
      ...(probe.listing.ok
        ? excludedClientModels ? { reason: "Custom-provider model IDs outside gpt-*, o<number>* and codex* are excluded because n-dx cannot save them as Codex models. Configure the selected Codex CLI to list supported model IDs, then refresh." } : {}
        : { reason: probe.listing.reason }),
      readiness,
      ...(!directOpenAi && { cli: probe.cli }),
    };
  };
  const llm = (config["llm"] ?? {}) as Record<string, unknown>;
  const llmLocal = (llm["local"] ?? {}) as Record<string, unknown>;
  const local = savedLocalEndpoint(llmLocal);
  // The local endpoint comes from config; while the repository's config is
  // unaccepted it is reported, not contacted.
  const localStatus = local.error !== null
    ? unprobeableStatus(local.error)
    : isProjectRestricted(projectDir)
      ? unprobeableStatus(`Not probed: this repository's config has not been accepted (${TRUST_HINT})`)
      : await probeLocalServer(local.host, local.port);

  return {
    claude: cliEntry(
      LLM_VENDOR.CLAUDE,
      claudeProbe,
      claudeReadiness(resolveEffectiveProvider(LLM_VENDOR.CLAUDE, henchProvider), claudeProbe.cli, llmConfig),
    ),
    codex: cliEntry(LLM_VENDOR.CODEX, codexProbe, codexReadiness(codexProbe.cli, codexProvider, await loadLLMConfig(projectDir))),
    google: {
      models: cloudVendorModels(LLM_VENDOR.GOOGLE),
      providers: [...VENDOR_PROVIDERS.google],
      defaultModel: defaultModel(LLM_VENDOR.GOOGLE),
      source: "built-in",
      checkedAt: null,
      reason: "No live model list for google",
      readiness: googleReadiness(llmConfig),
    },
    local: {
      models: localStatus.ok ? localStatus.models : [],
      providers: [...VENDOR_PROVIDERS.local],
      defaultModel: defaultModel(LLM_VENDOR.LOCAL),
      reachable: localStatus.ok,
      ...(localStatus.ok ? {} : { reason: localStatus.error ?? "Local server unreachable" }),
      // A saved endpoint that failed the shape check was never fetched: the
      // card needs setup, with the shape error as its line, not "unreachable".
      readiness: localReadiness(localStatus.ok, `${local.host}:${local.port}`, local.error),
    },
  };
}

// ---------------------------------------------------------------------------
// Edits: validation and application, shared by PUT and the preview
// ---------------------------------------------------------------------------

/** The vendor a request leaves active, for judging a reviewer saved alongside `llm.vendor` as a pair. */
function vendorAfter(changes: LlmConfigPutBody["changes"], projectDir: string): string | null {
  if (!("llm.vendor" in changes)) return resolveActiveVendor(projectDir);
  return changes["llm.vendor"] ? String(changes["llm.vendor"]) : null;
}

/**
 * Why one `changes` entry would be refused, or null when it is acceptable.
 * PUT answers 400 on the first refusal; the preview reports every one.
 */
function validateLlmChange(
  path: string,
  value: string | boolean | number | null,
  vendorAfterChanges: string | null,
): string | null {
  // Refused before any other rule, so the answer names the segment rather
  // than a shape or vendor. Checked on the raw dotted path, not the
  // flat-map-aware split: `llm.routes.__proto__` is a harmless own key once
  // split, but nothing legitimate is ever named this way.
  const poison = path.split(".").find((segment) => FORBIDDEN_CONFIG_SEGMENTS.has(segment));
  if (poison) {
    return `Invalid path "${path}": "${poison}" is not an allowed config key segment.`;
  }
  // Legacy keys are read until 1.0.0 but never written. Refusing with the
  // replacement named beats the generic "unknown path" below, which would
  // leave a caller guessing that the key it can still *read* is not one
  // it may set.
  // Own keys only: a path named after an Object.prototype member (`toString`)
  // must fall through to the unknown-path refusal, not read the inherited function.
  const replacement = Object.hasOwn(DEPRECATED_WRITE_PATHS, path) ? DEPRECATED_WRITE_PATHS[path] : undefined;
  if (replacement) {
    return `"${path}" is a deprecated key and is no longer written. Set "${replacement}" instead — ` +
      `the legacy value is still read until 1.0.0 and is left untouched.`;
  }
  if (!isWritablePath(path)) {
    return `Unknown LLM config path: "${path}". Valid paths: ${[...VALID_PATHS].join(", ")}, or llm.tiers.<vendor>.<tier> / llm.routes.<class> / llm.effort.<class>`;
  }
  // Before the type checks: these two answer in the words `ndx config` uses.
  const quickReviewError = validateQuickReviewChange(path, value);
  if (quickReviewError) return quickReviewError;
  if (BOOLEAN_PATHS.has(path)) {
    if (value !== null && typeof value !== "boolean") {
      return `Value for "${path}" must be a boolean or null, got ${typeof value}`;
    }
  } else if (NUMERIC_PATHS.has(path)) {
    // Accept a number, or a numeric string that we'll coerce to a number
    if (value !== null && typeof value !== "number" && typeof value !== "string") {
      return `Value for "${path}" must be a number or null, got ${typeof value}`;
    }
    if (value !== null && (PORT_PATHS.has(path) || NON_NEGATIVE_PATHS.has(path))) {
      const n = Number(value);
      const isPort = PORT_PATHS.has(path);
      const valid = isPort
        ? isValidPort(n)
        : Number.isInteger(n) && n >= 0;
      if (!valid) {
        const expected = isPort ? "a valid port number (1–65535)" : "a non-negative integer";
        return `Value for "${path}" must be ${expected}, got ${JSON.stringify(value)}`;
      }
    }
  } else if (value !== null && typeof value !== "string") {
    return `Value for "${path}" must be a string or null, got ${typeof value}`;
  }
  // A saved host is spliced into `http://${host}:${port}/v1/…` by the probes
  // and by inference, so refuse a value that would rewrite that URL's path,
  // query or authority at the write rather than at every reader.
  if (HOST_PATHS.has(path) && value !== null && value !== "" && !isPlausibleLlmHost(value)) {
    return `Value for "${path}" must be a hostname, an IPv4 address or a bracketed IPv6 address with no port, path, credentials or whitespace, got ${JSON.stringify(value)}`;
  }
  if (path === "llm.vendor" && value !== null && !VALID_VENDORS.has(value.toString())) {
    return `llm.vendor must be one of: ${[...VALID_VENDORS].join(", ")}; got "${value}"`;
  }
  // Routing paths carry their own shape and enum rules. A null/"" value is a
  // delete rather than a set: the path shape still applies, the value rules
  // do not.
  const routingError = validateRoutingChange(path, value, value === null || value === "");
  if (routingError) return routingError;
  return validateModelForVendor(path, value) ?? validateReviewChange(path, value, vendorAfterChanges);
}

/** Apply one validated change to a parsed `.n-dx.json`, in memory. */
function applyLlmChange(
  config: Record<string, unknown>,
  path: string,
  value: string | boolean | number | null,
): void {
  if (value === null || value === "") {
    deleteByPath(config, path);
    if (AGENT_MODEL_PATH.test(path) || HENCH_REVIEW_PATHS.has(path)) pruneEmptyHenchSections(config);
  } else if (NUMERIC_PATHS.has(path)) {
    // Coerce string port values to numbers before persisting
    setByPath(config, path, Number(value));
  } else {
    setByPath(config, path, value);
  }
}

/** Shape expected by POST /api/llm/config/preview: PUT's body, plus the provider the page saves through `/api/hench/config`. */
interface LlmPreviewBody {
  changes?: LlmConfigPutBody["changes"];
  /** `.hench/config.json`'s `provider`; null clears it. */
  provider?: string | null;
}

/** An edit the preview did not apply, with the reason PUT (or `/api/hench/config`) would refuse it. */
export interface EditProblem {
  path: string;
  message: string;
}

/** Shape returned by POST /api/llm/config/preview. */
export interface LlmPreviewResponse extends LlmResolution {
  /** Edits that were refused and so are absent from the resolution above. */
  editProblems: EditProblem[];
}

/**
 * Resolve the saved config with unsaved edits applied in memory.
 *
 * Refused edits are reported and left out rather than failing the request: the
 * page is asking what *would* run, and an edit it is still typing is a
 * question, not an error.
 */
function previewLlmConfig(projectDir: string, body: LlmPreviewBody): LlmPreviewResponse {
  const changes = body.changes ?? {};
  const vendorAfterChanges = vendorAfter(changes, projectDir);

  const editProblems: EditProblem[] = [];
  const accepted: Array<[string, string | boolean | number | null]> = [];
  for (const [path, value] of Object.entries(changes)) {
    const message = validateLlmChange(path, value, vendorAfterChanges);
    if (message) editProblems.push({ path, message });
    else accepted.push([path, value]);
  }
  let provider: string | null | undefined;
  if (body.provider !== undefined) {
    const message = body.provider === null
      ? null
      : validateConfigKeyValue("provider", body.provider, vendorAfterChanges);
    if (message) editProblems.push({ path: "provider", message });
    else provider = body.provider;
  }

  const snapshot = readConfigSnapshot(projectDir, (sources) => {
    for (const [path, value] of accepted) applyLlmChange(sources.shared, path, value);
    if (provider === null) delete sources.hench["provider"];
    else if (provider !== undefined) sources.hench["provider"] = provider;
  });
  editProblems.push(...findShadowedQuickReviewChanges(Object.fromEntries(accepted), snapshot));
  return { ...resolveLlmConfig(snapshot), editProblems };
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

const LLM_PREFIX = "/api/llm/config";
const LLM_PREVIEW = "/api/llm/config/preview";
const LLM_CATALOG = "/api/llm/catalog";
const LLM_LOCAL_STATUS = "/api/llm/local-status";
const LLM_LOCAL_TEST = "/api/llm/local-test";
const LLM_LOCAL_PROFILES = "/api/llm/local-profiles";

/** Handle LLM config API requests. Returns true if the request was handled. */
export async function handleLlmRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
): Promise<boolean> {
  const url = req.url || "/";
  const method = req.method || "GET";
  // Query-string-free form for exact-equality route matching below — `url`
  // itself is kept intact because the DELETE branch further down still needs
  // its query string (?name=...) to reach `new URL(url, ...)`.
  const pathname = url.split("?")[0];

  // GET /api/llm/local-profiles — list saved local profiles
  if (method === "GET" && pathname === LLM_LOCAL_PROFILES) {
    jsonResponse(res, 200, { profiles: readProfiles(ctx.projectDir) });
    return true;
  }

  // POST /api/llm/local-profiles — create or update a named profile
  if (method === "POST" && pathname === LLM_LOCAL_PROFILES) {
    try {
      const body = await readBody(req, res);
      const data = JSON.parse(body) as Partial<LocalProfile>;
      if (!data.name || typeof data.name !== "string" || !data.name.trim()) {
        errorResponse(res, 400, "Profile 'name' is required");
        return true;
      }
      // The profile is stored and later spliced into a probe URL, so refuse a
      // host or port that could not be one here rather than at every reader.
      const host: unknown = typeof data.host === "string" && data.host ? data.host : DEFAULT_LOCAL_HOST;
      const port: unknown = data.port === undefined ? DEFAULT_LOCAL_PORT : data.port;
      if (!isPlausibleLlmHost(host) || !isValidPort(port)) {
        errorResponse(res, 400, describeLocalEndpointProblem(host, port) ?? "Invalid LLM host or port");
        return true;
      }
      const profile: LocalProfile = {
        name: data.name.trim(),
        host,
        port,
        model: typeof data.model === "string" ? data.model : "",
      };
      const existing = readProfiles(ctx.projectDir);
      const idx = existing.findIndex((p) => p.name === profile.name);
      const profiles = idx >= 0
        ? existing.map((p, i) => (i === idx ? profile : p))
        : [...existing, profile];
      writeProfilesConfig(ctx.projectDir, profiles);
      jsonResponse(res, 200, { profiles });
    } catch (err) {
      if (respondIfConfigHeld(res, err)) return true;
      errorResponse(res, 400, err instanceof Error ? err.message : "Invalid request body");
    }
    return true;
  }

  // DELETE /api/llm/local-profiles?name=... — remove a named profile
  if (method === "DELETE" && url.startsWith(LLM_LOCAL_PROFILES)) {
    const parsedUrl = new URL(url, "http://localhost");
    const name = parsedUrl.searchParams.get("name");
    if (!name) {
      errorResponse(res, 400, "Query param 'name' is required");
      return true;
    }
    const profiles = readProfiles(ctx.projectDir).filter((p) => p.name !== name);
    try {
      writeProfilesConfig(ctx.projectDir, profiles);
    } catch (err) {
      if (respondIfConfigHeld(res, err)) return true;
      throw err;
    }
    jsonResponse(res, 200, { profiles });
    return true;
  }

  // POST /api/llm/local-test — run a real inference smoke test.
  // Optional JSON body: { host?, port?, model? } — overrides saved config so
  // the client can test unsaved edit values without saving first.
  if (method === "POST" && pathname === LLM_LOCAL_TEST) {
    const config = readEffectiveNdxConfig(ctx.projectDir);
    const llm = (config["llm"] ?? {}) as Record<string, unknown>;
    const llmLocal = (llm["local"] ?? {}) as Record<string, unknown>;
    // Saved config defaults
    let { host, port }: { host: unknown; port: unknown } = savedLocalEndpoint(llmLocal);
    let model = typeof llmLocal["model"] === "string" ? llmLocal["model"] : "";
    // Allow body overrides for unsaved edit values
    try {
      const rawBody = await readBody(req, res);
      if (rawBody.trim()) {
        const body = JSON.parse(rawBody) as Partial<{ host: unknown; port: unknown; model: unknown }>;
        if (typeof body.host === "string" && body.host) host = body.host;
        if (body.port !== undefined) port = body.port;
        if (typeof body.model === "string") model = body.model;
      }
    } catch {
      // Body is optional — malformed JSON falls back to saved config
    }
    // Both values are spliced into the probe URL, so a host carrying a path
    // or credentials, or a port outside TCP's range, is refused before any
    // request goes out — whichever of the body or the saved config it came from.
    if (!isPlausibleLlmHost(host) || !isValidPort(port)) {
      errorResponse(res, 400, describeLocalEndpointProblem(host, port) ?? "Invalid LLM host or port");
      return true;
    }
    // The model count comes from the same host and port, so it describes the
    // server under test even when the edits are unsaved.
    // The endpoint may come from the repository's tracked config, so the
    // probe waits until that config has been accepted (see trust-gate.ts).
    if (refuseWhileRestricted(res, ctx.projectDir)) return true;
    const [result, listing] = await Promise.all([runSmokeTest(host, port, model), probeLocalServer(host, port)]);
    const body: LocalTestResponse = { ...result, modelCount: listing.ok ? listing.models.length : null };
    jsonResponse(res, 200, body);
    return true;
  }

  // GET /api/llm/local-status — probe the configured local LLM server
  if (method === "GET" && pathname === LLM_LOCAL_STATUS) {
    // A probe of a host named by config: never for a foreign page, and not
    // while the repository's config is unaccepted.
    if (isForeignSiteRequest(req)) return refuseForeignSite(res);
    const config = readEffectiveNdxConfig(ctx.projectDir);
    const llm = (config["llm"] ?? {}) as Record<string, unknown>;
    const llmLocal = (llm["local"] ?? {}) as Record<string, unknown>;
    const local = savedLocalEndpoint(llmLocal);
    // A saved endpoint that fails the shape check is reported without a
    // request; one that passes is contacted only once the config is accepted.
    if (local.error === null && refuseWhileRestricted(res, ctx.projectDir)) return true;
    const result = local.error !== null ? unprobeableStatus(local.error) : await probeLocalServer(local.host, local.port);
    jsonResponse(res, 200, result);
    return true;
  }

  // GET /api/llm/config
  if (method === "GET" && pathname === LLM_PREFIX) {
    jsonResponse(res, 200, extractLlmConfig(ctx.projectDir));
    return true;
  }

  // POST /api/llm/config/preview — what would run with these unsaved edits.
  // Writes nothing; POST only because the body is too structured for a query
  // string. The request gate treats it like any other POST.
  if (method === "POST" && pathname === LLM_PREVIEW) {
    let body: LlmPreviewBody;
    try {
      const raw = await readBody(req, res);
      body = raw.trim() ? JSON.parse(raw) as LlmPreviewBody : {};
    } catch {
      errorResponse(res, 400, "Invalid JSON in request body");
      return true;
    }
    const { changes, provider } = body ?? {};
    if (
      body === null || typeof body !== "object" || Array.isArray(body) ||
      (changes !== undefined && (changes === null || typeof changes !== "object" || Array.isArray(changes))) ||
      (provider !== undefined && provider !== null && typeof provider !== "string")
    ) {
      errorResponse(res, 400, "Request body must be an object with an optional 'changes' object and an optional 'provider' string or null");
      return true;
    }
    jsonResponse(res, 200, previewLlmConfig(ctx.projectDir, body));
    return true;
  }

  // GET /api/llm/catalog — models to offer and provider choices, per vendor
  if (method === "GET" && pathname === LLM_CATALOG) {
    // Probes CLIs and vendor APIs; a foreign page must not trigger that. While
    // the repository is restricted the catalog still answers, without the
    // probes that config would steer (see buildLlmCatalog).
    if (isForeignSiteRequest(req)) return refuseForeignSite(res);
    const refresh = new URL(url, "http://localhost").searchParams.get("refresh") === "true";
    jsonResponse(res, 200, await buildLlmCatalog(ctx.projectDir, refresh));
    return true;
  }

  // PUT /api/llm/config
  if (method === "PUT" && pathname === LLM_PREFIX) {
    try {
      const body = await readBody(req, res);
      const parsed = JSON.parse(body) as LlmConfigPutBody;

      if (!parsed.changes || typeof parsed.changes !== "object") {
        errorResponse(res, 400, "Request body must include a 'changes' object");
        return true;
      }

      const vendorAfterChanges = vendorAfter(parsed.changes, ctx.projectDir);
      for (const [path, value] of Object.entries(parsed.changes)) {
        const problem = validateLlmChange(path, value, vendorAfterChanges);
        if (problem) {
          errorResponse(res, 400, problem);
          return true;
        }
      }

      const config = readNdxConfig(ctx.projectDir);
      const applied: string[] = [];
      for (const [path, value] of Object.entries(parsed.changes)) {
        applyLlmChange(config, path, value);
        applied.push(path);
      }
      const snapshot = readConfigSnapshot(ctx.projectDir, (sources) => { sources.shared = config; });
      const [shadowed] = findShadowedQuickReviewChanges(parsed.changes, snapshot);
      if (shadowed) {
        errorResponse(res, 400, shadowed.message);
        return true;
      }

      writeNdxConfig(ctx.projectDir, config);
      // Fail-forward commits the change; a no-op when the mode is off. Model
      // settings live in the same .n-dx.json as every other settings surface,
      // so they commit by the same path rather than being left dirty.
      await commitSettingsChange(
        ctx.projectDir,
        resolveLayout(ctx.projectDir).configFile,
        "llm",
      );
      // The credential check's answer depends on this config — drop the
      // cached result so the auth chip re-verifies against the new settings.
      invalidateAuthCheckCache(ctx.projectDir);
      // A new key, binary path or model changes what the live probe would see.
      clearLlmCatalogCache(ctx.projectDir);
      jsonResponse(res, 200, { applied, config: extractLlmConfig(ctx.projectDir) });
      return true;
    } catch (err) {
      if (respondIfConfigHeld(res, err)) return true;
      errorResponse(res, 400, err instanceof Error ? err.message : "Invalid request body");
      return true;
    }
  }

  return false;
}
