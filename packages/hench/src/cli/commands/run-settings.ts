/**
 * The flag → setting decisions `hench run` makes before it does anything.
 *
 * Extracted from `cmdRun` so `ndx work --resolve` reports what a run would use
 * by calling the code the run calls, not a copy of it. Each function here is
 * pure: the caller decides whether a returned error is thrown (a run) or
 * reported (resolve).
 */

import type { LLMConfig, LLMVendor } from "../../prd/llm-gateway.js";
import {
  LLM_VENDOR,
  REVIEW_MODELS,
  isModelCompatibleWithVendor,
  resolveReviewModel,
  resolveTaskModel,
  resolveVendorAuth,
} from "../../prd/llm-gateway.js";
import { validateRunSettings } from "../../prd/rex-gateway.js";
import type { PRDItem, RunSettings } from "../../prd/rex-gateway.js";
import type { HenchConfig, PermissionMode, ReviewMode, ReviewerVendor } from "../../schema/index.js";
import {
  DEFAULT_QUICK_REVIEWS,
  DEFAULT_REVIEW_MODE,
  DEFAULT_REVIEW_ROUNDS,
  PERMISSION_MODES,
  isPermissionMode,
} from "../../schema/index.js";
import { reviewModelSource } from "../../agent/analysis/adversarial-review.js";
import type { EscalationDecision } from "../../agent/analysis/escalation.js";
import { CLIError } from "../errors.js";
import { checkAgentModel } from "./agent-model.js";
import type { AgentModelSource } from "./agent-model.js";
import { safeParseInt, safeParseNonNegInt } from "./constants.js";
import { isProviderSupported } from "./provider-support.js";
import type { HenchProvider } from "./provider-support.js";

/**
 * The portable tier a saved `run` block may name. Derived from rex's own field
 * rather than re-exported through the gateway, so it cannot drift from the
 * validator's definition and costs the gateway no export.
 */
type RunSettingTier = NonNullable<RunSettings["tier"]>;

/**
 * The two independent review controls, bundled so the run functions keep a
 * single positional slot for them.
 *
 * They are genuinely independent and may both be on. The adversarial pass runs
 * first, so its must-fix repairs are already in the tree when the diff gate
 * shows a human what they are approving.
 */
export interface ReviewOptions {
  /** `--approve-diff` — show the diff and prompt before finalizing. */
  approveDiff: boolean;
  /** `--review` — run the adversarial review pass after validation. */
  reviewPass: boolean;
  /** `--review-model` — override the model the reviewer runs on. */
  reviewModel?: string;
  /**
   * `--review-optional` — downgrade the missing-review gate to a warning.
   *
   * Off by default: `--review` is an opt-in gate, and a gate that silently
   * no-ops when its reviewer cannot start is worse than no gate at all.
   */
  reviewOptional: boolean;
  /**
   * `--no-review` — no review pass for this run, whatever the task saved.
   *
   * Distinct from the absence of `--review`: absence says nothing and lets a
   * task's `run.review` decide, while this overrules it. Saved `reviewModel`
   * and `reviewOptional` go with it — there is no reviewer for them to
   * configure.
   */
  noReview: boolean;
  /**
   * `--review-mode` — who reviews, stated outright. `self` and `off` are what
   * `--review` and `--no-review` say; `pair` has no shorthand. Flag precedence
   * applies to it exactly as to those two, so it also sets
   * {@link reviewPass} / {@link noReview}.
   */
  reviewModeFlag?: ReviewMode;
  /** `--reviewer` — the pair reviewer's vendor, over a saved or configured one. */
  reviewerFlag?: ReviewerVendor;
}

const REVIEW_MODE_FLAG_VALUES: readonly ReviewMode[] = ["off", "self", "pair"];
const REVIEWER_FLAG_VALUES: readonly ReviewerVendor[] = ["claude", "codex"];

/**
 * The model override the command line carries for `vendor`: the
 * vendor-neutral `--model`, else the vendor-specific `--<vendor>-model`.
 * The vendor-specific pair is also recognized by `ndx init`, so
 * `ndx work --claude-model=…` works end-to-end.
 */
export function selectCliModelOverride(
  flags: Record<string, string>,
  vendor: LLMVendor,
): { value: string | undefined; flag: string | undefined } {
  if (flags.model !== undefined) return { value: flags.model, flag: "model" };
  const flag =
    vendor === LLM_VENDOR.CLAUDE
      ? "claude-model"
      : vendor === LLM_VENDOR.CODEX
        ? "codex-model"
        : "google-model";
  return flags[flag] !== undefined ? { value: flags[flag], flag } : { value: undefined, flag: undefined };
}

/**
 * Parse `--review`, `--approve-diff`, `--review-model` and `--review-optional`.
 *
 * `--review` selects the adversarial review pass; the interactive
 * diff-approval gate that used to own this flag moved to `--approve-diff`.
 *
 * @throws {CLIError} On an empty `--review-model`, or a companion flag passed
 *   without `--review`.
 */
export function parseReviewOptions(flags: Record<string, string>): ReviewOptions {
  let reviewPass = flags.review === "true";
  let noReview = flags["no-review"] === "true";
  const approveDiff = flags["approve-diff"] === "true";
  const reviewModeFlag = parseEnumFlag(flags, "review-mode", REVIEW_MODE_FLAG_VALUES);
  const reviewerFlag = parseEnumFlag(flags, "reviewer", REVIEWER_FLAG_VALUES);
  if (reviewModeFlag !== undefined) {
    // `--review` says "some review" and `--no-review` says "none": a mode that
    // contradicts either has no obviously right reading. `--review` with
    // `pair` does not contradict, and the mode says which review.
    if (reviewPass && reviewModeFlag === "off") {
      throw new CLIError(
        "--review was passed with --review-mode=off.",
        "Keep one: --review-mode=<off|self|pair> says it outright, --review is shorthand for self.",
      );
    }
    if (noReview && reviewModeFlag !== "off") {
      throw new CLIError(
        `--no-review was passed with --review-mode=${reviewModeFlag}.`,
        "Keep one: --review-mode=off is what --no-review says.",
      );
    }
    reviewPass = reviewModeFlag !== "off";
    noReview = reviewModeFlag === "off";
  }
  // The flags state a non-pair review when they ask for none, or for a self
  // review (`--review` alone). With no review flag at all, the task or the
  // project may still say pair, so `--reviewer` alone is allowed.
  if (reviewerFlag !== undefined && (noReview || (reviewPass && reviewModeFlag !== "pair"))) {
    throw new CLIError(
      "--reviewer only applies to pair review.",
      "Add --review-mode=pair, or drop --reviewer. A task that saved reviewMode pair takes --reviewer on its own.",
    );
  }
  // Asking for a review and refusing one in the same breath has no reading
  // that is obviously right, and guessing either way silently gives the
  // operator the opposite of half their command line.
  if (reviewPass && noReview) {
    throw new CLIError(
      "--review and --no-review were both passed.",
      "Keep whichever one you meant: --review runs the adversarial pass, --no-review suppresses one the task saved.",
    );
  }
  const reviewModelFlag = flags["review-model"];
  if (reviewModelFlag !== undefined && !reviewModelFlag.trim()) {
    throw new CLIError(
      "--review-model requires a model id.",
      "Example: --review-model=claude-opus-5-6. Omit the flag to use the recommended default for your vendor.",
    );
  }
  if (reviewModelFlag && noReview) {
    throw new CLIError(
      "--review-model was passed with --no-review.",
      "There is no review pass to give a model to. Drop one of the two.",
    );
  }
  if (reviewModelFlag && !reviewPass) {
    throw new CLIError(
      "--review-model was passed without --review.",
      "The review model only applies to the adversarial review pass. Add --review, or drop --review-model.",
    );
  }
  const reviewOptional = flags["review-optional"] === "true";
  if (reviewOptional && noReview) {
    throw new CLIError(
      "--review-optional was passed with --no-review.",
      "It only relaxes a gate the review pass installs, and there is no pass. Drop one of the two.",
    );
  }
  if (reviewOptional && !reviewPass) {
    throw new CLIError(
      "--review-optional was passed without --review.",
      "It only relaxes the gate the review pass installs. Add --review, or drop --review-optional.",
    );
  }
  return {
    approveDiff,
    reviewPass,
    noReview,
    ...(reviewModeFlag ? { reviewModeFlag } : {}),
    ...(reviewerFlag ? { reviewerFlag } : {}),
    reviewModel: reviewModelFlag?.trim() || undefined,
    reviewOptional,
  };
}

/** The value of an enum-valued flag, or undefined when absent. @throws {CLIError} On any other value. */
function parseEnumFlag<T extends string>(
  flags: Record<string, string>,
  flag: string,
  values: readonly T[],
): T | undefined {
  const value = flags[flag];
  if (value === undefined) return undefined;
  if ((values as readonly string[]).includes(value)) return value as T;
  throw new CLIError(
    `--${flag} must be one of ${values.join(", ")}, got "${value}".`,
    `Example: --${flag}=${values[values.length - 1]}.`,
  );
}

/**
 * Validate `--permission-mode` against the supported Claude CLI modes.
 *
 * @throws {CLIError} On a value that is not one of them.
 */
export function parsePermissionModeFlag(flags: Record<string, string>): PermissionMode | undefined {
  const flag = flags["permission-mode"];
  if (flag !== undefined && !isPermissionMode(flag)) {
    throw new CLIError(
      `Invalid --permission-mode value "${flag}".`,
      `Use one of: ${PERMISSION_MODES.join(", ")}.`,
    );
  }
  return flag as PermissionMode | undefined;
}

/**
 * `--max-turns` and `--token-budget`. Undefined means "use hench config".
 *
 * @throws {CLIError} On a value that is not a positive (max-turns) or
 *   non-negative (token-budget) integer.
 */
export function parseBudgetFlags(flags: Record<string, string>): {
  maxTurns: number | undefined;
  tokenBudget: number | undefined;
} {
  return {
    maxTurns: flags["max-turns"] ? safeParseInt(flags["max-turns"], "max-turns") : undefined,
    tokenBudget:
      flags["token-budget"] != null ? safeParseNonNegInt(flags["token-budget"], "token-budget") : undefined,
  };
}

/**
 * `--skip-test-gate` and its negation.
 *
 * The gate is on by default, so the flag has always been one-directional.
 * Once `hench.skipFullTestGate` or a task's `run.skipTestGate` can turn it
 * off, a single run needs a way to put it back — which is what
 * `--no-skip-test-gate` is for. Neither flag means "leave it to config".
 *
 * @throws {CLIError} When both are passed.
 */
export function parseTestGateFlags(flags: Record<string, string>): {
  skip: boolean;
  noSkip: boolean;
} {
  const skip = flags["skip-test-gate"] === "true";
  const noSkip = flags["no-skip-test-gate"] === "true";
  if (skip && noSkip) {
    throw new CLIError(
      "--skip-test-gate and --no-skip-test-gate were both passed.",
      "Keep whichever one you meant: --skip-test-gate suppresses the full-suite gate, --no-skip-test-gate forces it to run.",
    );
  }
  return { skip, noSkip };
}

/**
 * `--quick-review` and `--no-quick-review`: the quick review step for one run,
 * over `hench.quickReview.enabled`. Undefined means "leave it to config".
 *
 * @throws {CLIError} When both are passed.
 */
export function parseQuickReviewFlag(flags: Record<string, string>): boolean | undefined {
  const on = flags["quick-review"] === "true";
  const off = flags["no-quick-review"] === "true";
  if (on && off) {
    throw new CLIError(
      "--quick-review and --no-quick-review were both passed.",
      "Keep whichever one you meant: --quick-review runs the quick review step, --no-quick-review skips it.",
    );
  }
  return on ? true : off ? false : undefined;
}

/**
 * The quick review step spawns fresh vendor CLI sessions, so it exists only on
 * the CLI provider. Refused rather than ignored, like `--review`.
 */
export function quickReviewProviderError(vendor: LLMVendor, provider: HenchProvider): CLIError | undefined {
  if (provider !== "api") return undefined;
  return new CLIError(
    `--quick-review requires the CLI provider, but this run resolved to provider="api"` +
      `${vendor === LLM_VENDOR.GOOGLE || vendor === LLM_VENDOR.LOCAL ? ` (vendor="${vendor}" has no CLI binary)` : ""}.`,
    "Switch with 'ndx config hench.provider cli' on a vendor that has a CLI (claude, codex), or drop --quick-review.",
  );
}

/** Which input supplied the effective permission mode. */
export type PermissionModeOrigin = "cli-flag" | "task.run" | "config" | "autonomous-default" | "built-in";

/**
 * Permission modes from the most to the least confirmed. A saved setting may
 * move a run down this list, never up it.
 */
const PERMISSION_MODE_RANK: Record<PermissionMode, number> = {
  plan: 0,
  default: 1,
  acceptEdits: 2,
  bypassPermissions: 3,
};

/** The mode the Claude CLI runs in when nothing names one. */
const CLI_DEFAULT_PERMISSION_MODE: PermissionMode = "default";

/**
 * Whether a cap saved on a task is tighter than the operator's. `0` means
 * unlimited for both `tokenBudget` and `maxTurns`, so it is the widest value
 * there is: a saved `0` never replaces a cap, and any cap tightens an
 * unlimited default.
 */
function capIsTighter(saved: number, operator: number): boolean {
  if (operator === 0) return saved !== 0;
  return saved !== 0 && saved < operator;
}

/** Whether a saved cap would loosen the operator's; equal caps are neither. */
function capIsWider(saved: number, operator: number): boolean {
  if (saved === 0) return operator !== 0;
  return operator !== 0 && saved > operator;
}

/**
 * The permission mode the spawned Claude session runs with.
 *
 * The operator's own mode is `--permission-mode`, else `hench.permissionMode`,
 * else the autonomous default (`acceptEdits`, so an unattended run cannot
 * stall in plan mode), else undefined (the Claude CLI's own default). A task's
 * saved `run.permissionMode` is honoured only when it is *lower* than that —
 * a saved block can tighten the run it describes, never widen it — and an
 * explicit flag is the operator's instruction for this run, so it stands
 * either way. A saved mode that would widen comes back as `widened` so the
 * caller can say it was ignored. Other vendors have no such setting, so the
 * winning value is returned as `dropped` and `value` is undefined — the
 * caller says so.
 */
export function resolveRunPermissionMode(params: {
  flag: PermissionMode | undefined;
  /** `run.permissionMode` from the selected task, when one is selected. */
  saved?: PermissionMode | undefined;
  configured: PermissionMode | undefined;
  autonomous: boolean;
  vendor: LLMVendor;
}): {
  value: PermissionMode | undefined;
  origin: PermissionModeOrigin;
  dropped?: PermissionMode;
  /** A saved mode that was ignored because it would widen the operator's. */
  widened?: PermissionMode;
} {
  const { flag, saved, configured, autonomous, vendor } = params;
  const operator: { value: PermissionMode | undefined; origin: PermissionModeOrigin } =
    flag !== undefined
      ? { value: flag, origin: "cli-flag" }
      : configured !== undefined
        ? { value: configured, origin: "config" }
        : autonomous
          ? { value: "acceptEdits", origin: "autonomous-default" }
          : { value: undefined, origin: "built-in" };
  let chosen = operator;
  let widened: PermissionMode | undefined;
  if (saved !== undefined && operator.origin !== "cli-flag") {
    const ceiling = operator.value ?? CLI_DEFAULT_PERMISSION_MODE;
    if (PERMISSION_MODE_RANK[saved] < PERMISSION_MODE_RANK[ceiling]) chosen = { value: saved, origin: "task.run" };
    else if (PERMISSION_MODE_RANK[saved] > PERMISSION_MODE_RANK[ceiling]) widened = saved;
  }
  if (chosen.value && vendor !== LLM_VENDOR.CLAUDE) {
    return { value: undefined, origin: chosen.origin, dropped: chosen.value, ...(widened ? { widened } : {}) };
  }
  return { ...chosen, ...(widened ? { widened } : {}) };
}

/**
 * The provider a run uses, and the refusal when there is none it can.
 *
 * VENDOR_PROVIDERS (provider-support.ts) is the single source of truth:
 * claude and codex accept cli or api; google and local
 * only api (no CLI binary exists). A vendor that rejects "cli" always accepts
 * "api", so an unsupported "cli" switches silently (`switched`) — ndx config /
 * ndx init persist hench.provider=api when local or google is selected, so
 * this is a safety net for projects configured outside those flows. An
 * unknown provider value has no fallback.
 */
export function resolveRunProvider(
  requested: string,
  vendor: LLMVendor,
): { provider: HenchProvider; switched: boolean; error?: CLIError } {
  if (requested !== "cli" && requested !== "api") {
    return {
      provider: requested as HenchProvider,
      switched: false,
      error: new CLIError(
        `Unknown provider "${requested}".`,
        "Use --provider=cli or --provider=api.",
      ),
    };
  }
  if (isProviderSupported(vendor, requested)) return { provider: requested, switched: false };
  if (requested === "cli") return { provider: "api", switched: true };
  return {
    provider: requested,
    switched: false,
    error: new CLIError(
      `Provider "${requested}" is not supported for vendor="${vendor}".`,
      "Set 'n-dx config hench.provider cli' or switch vendor: 'n-dx config llm.vendor claude'.",
    ),
  };
}

/** `llm.<vendor>.auth`'s decision for one vendor (llm-client's `VendorAuthDecision`). */
type VendorAuthDecision = ReturnType<typeof resolveVendorAuth>;
type VendorAuth = VendorAuthDecision["auth"];

/** A vendor whose credential `llm.<vendor>.auth` chooses; `local` takes none. */
type KeyedVendor = Exclude<LLMVendor, typeof LLM_VENDOR.LOCAL>;

function isKeyedVendor(vendor: LLMVendor): vendor is KeyedVendor {
  return vendor === LLM_VENDOR.CLAUDE || vendor === LLM_VENDOR.CODEX || vendor === LLM_VENDOR.GOOGLE;
}

/**
 * Why hench's API loop must not start under `llm.<vendor>.auth`, or undefined:
 * - `cli`: the project chose the CLI login, so an API loop contradicts it;
 *   the refusal names both `hench.provider` and `llm.<vendor>.auth`.
 * - `api` with no key, or `auto` with a key held only in the credential store:
 *   the missing-key error, which names `ndx config credentials.<vendor>`.
 *
 * `auto` with no key anywhere is left to the loop, which fails as it always
 * has: a stored key must never be what turns a run into an API run.
 */
export function apiProviderAuthError(decision: VendorAuthDecision): CLIError | undefined {
  const refusal = decision.apiRefusal;
  if (!refusal) return undefined;
  const { vendor } = decision;
  if (decision.auth === "cli") {
    return new CLIError(
      `hench.provider "api" calls the ${vendor} API, but llm.${vendor}.auth is "cli" (the ${vendor} CLI login).`,
      `Run hench on the CLI with 'ndx config hench.provider cli' (or --provider=cli), ` +
        `or use an API key with 'ndx config llm.${vendor}.auth api'.`,
    );
  }
  if (decision.auth === "api" || decision.storedKeyHeld) {
    return new CLIError(
      refusal.message,
      vendor === LLM_VENDOR.GOOGLE ? undefined : "Or run hench on the CLI: 'ndx config hench.provider cli'.",
    );
  }
  return undefined;
}

/**
 * The adversarial review pass spawns a second vendor CLI session, so it exists
 * only on the CLI provider. Refused rather than accepted and ignored: a silent
 * no-op would report "reviewed" runs that were never reviewed.
 */
export function reviewProviderError(vendor: LLMVendor, provider: HenchProvider): CLIError | undefined {
  if (provider !== "api") return undefined;
  return new CLIError(
    `--review requires the CLI provider, but this run resolved to provider="api"` +
      `${vendor === LLM_VENDOR.GOOGLE || vendor === LLM_VENDOR.LOCAL ? ` (vendor="${vendor}" has no CLI binary)` : ""}.`,
    "Switch with 'ndx config hench.provider cli' on a vendor that has a CLI (claude, codex), or drop --review.",
  );
}

/** The CLI vendor that is not `vendor`, or null when `vendor` has no CLI counterpart. */
function otherReviewVendor(vendor: LLMVendor): ReviewerVendor | null {
  if (vendor === LLM_VENDOR.CLAUDE) return "codex";
  if (vendor === LLM_VENDOR.CODEX) return "claude";
  return null;
}

/**
 * Pair review needs a reviewer that is a CLI vendor other than the executor, on
 * the CLI provider. Anything else is refused: a reviewer that is the executor
 * is self review under another name, and `google`/`local` have no CLI to spawn.
 */
export function pairReviewerError(
  vendor: LLMVendor,
  reviewer: ReviewerVendor | null,
  provider: HenchProvider,
): CLIError | undefined {
  const other = otherReviewVendor(vendor);
  if (other === null) {
    return new CLIError(
      `hench.review.mode "pair" needs an executor that is claude or codex, but this project's vendor is "${vendor}".`,
      "Use 'ndx config hench.review.mode self' or 'off', or switch the vendor with 'ndx config llm.vendor claude'.",
    );
  }
  if (reviewer === null || reviewer === vendor) {
    return new CLIError(
      `hench.review.vendor is "${reviewer ?? "unset"}", the same vendor as the executor ("${vendor}"): that is self review, not pair review.`,
      `Set a different reviewer with 'ndx config hench.review.vendor ${other}', or use 'hench.review.mode self'.`,
    );
  }
  if (provider === "api") {
    return new CLIError(
      'hench.review.mode "pair" requires the CLI provider, but this run resolved to provider="api".',
      "Switch with 'ndx config hench.provider cli', or set 'hench.review.mode off'.",
    );
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Per-task run settings
// ---------------------------------------------------------------------------

/** One resolved setting and the config key (or rule) that supplied it. */
export interface Resolved<T> {
  value: T;
  /**
   * `cli-flag`, `task.run` (or `task.run.tier` / `task.run.models` for the two
   * model settings, where which saved key won is the thing worth knowing),
   * `hench.<key>`, `hench.models.<vendor>`, an `llm.*` key, `vendor-default`,
   * `autonomous-default`, `repository-trust` or `built-in`.
   */
  source: string;
  /**
   * What this setting would resolve to if the task had saved nothing — the
   * project's own default. Only `ndx work --resolve` fills it in, and only for
   * a setting a saved block won, so the dashboard can show "project default: X
   * from llm.model" beside the saved value and know what Save would change.
   */
  fallback?: { value: T; source: string };
}

/** The portable tiers a saved `run` block may name, heaviest last. */
const TIER_ORDER = ["light", "standard", "heavy"] as const satisfies readonly RunSettingTier[];

/**
 * Weight recorded for a model that is in no tier this project can reach.
 * Distinct from a tier name so a usage report never files an opus run under
 * "standard" merely because that is the field's default.
 */
export const CUSTOM_WEIGHT = "custom";

/** The task class the agent loop runs as; the tier it routes to is the run's weight. */
const AGENT_TASK_CLASS = "agent.execute";

/**
 * The model `resolveTaskModel` picks for `vendor` at `tier`, resolved through
 * the same function the run's own chain uses rather than read off
 * `TIER_MODELS` directly — so a `llm.tiers.<vendor>.<tier>` override, and the
 * vendor-specific normalization of whatever it names, apply here exactly as
 * they do there. The route is forced to `tier`; nothing else is changed.
 */
function modelForTier(vendor: LLMVendor, llmConfig: LLMConfig | undefined, tier: RunSettingTier): string {
  return resolveTaskModel(
    AGENT_TASK_CLASS,
    { ...llmConfig, routes: { ...llmConfig?.routes, [AGENT_TASK_CLASS]: tier } },
    { vendor },
  ).model;
}

/**
 * The tier `model` belongs to for this project — the run record's `weight`.
 *
 * A model the route chain picked is recorded as the tier the route reached.
 * Anything else (a `--model` flag, a `hench.models` pin, a task's saved
 * `models` entry) is reverse-mapped through the vendor's tier table, which
 * `modelForTier` reads with this project's own `llm.tiers` overrides applied.
 * The standard tier's entry already resolves through `llm.model` /
 * `llm.<vendor>.model`, so a pinned model maps to "standard" without a second
 * rule for it.
 *
 * Several tiers can name the same model (on this repo `standard` and `heavy`
 * are both opus): the routed tier wins when it is among them, else the
 * heaviest, because overstating a cheap run is a smaller lie than filing an
 * expensive one as cheap. A model in no tier is {@link CUSTOM_WEIGHT}.
 */
export function weightOfModel(params: {
  vendor: LLMVendor;
  model: string;
  llmConfig: LLMConfig | undefined;
  /** The tier `agent.execute` routes to for this project. */
  routedTier: string;
  /** True when `model` came from the `llm.*` route chain rather than an override. */
  fromRouteChain: boolean;
}): string {
  const { vendor, model, llmConfig, routedTier, fromRouteChain } = params;
  if (fromRouteChain) return routedTier;
  const matches = TIER_ORDER.filter((tier) => modelForTier(vendor, llmConfig, tier) === model);
  if (matches.length === 0) return CUSTOM_WEIGHT;
  if (matches.some((tier) => tier === routedTier)) return routedTier;
  return matches[matches.length - 1];
}

/** Model rungs that come from the `llm.*` route chain rather than from an override. */
function isRouteChainRung(rung: string): boolean {
  return rung !== "cli-flag" && !rung.startsWith("hench.models.");
}

/**
 * Why a saved setting was not applied as written.
 *
 * Coded rather than prose because the dashboard shows these beside the field
 * they concern: a run can be started from a browser, where stderr goes
 * nowhere, and "your saved model cannot run on this vendor" is exactly what
 * the reader needs before they click Execute.
 */
export type SettingWarningCode =
  /** The whole block failed rex's validator and was ignored. */
  | "saved-settings-ignored"
  /** `models[vendor]` names a model this vendor cannot run. */
  | "saved-model-incompatible"
  /** `provider` names a loop this vendor does not have. */
  | "saved-provider-unavailable"
  /** `provider` lost to `--review`, which needs the CLI provider. */
  | "saved-provider-overridden"
  /** `review` cannot run on the provider this task resolved to. */
  | "saved-review-unsupported"
  /** `permissionMode` is a Claude-only setting on another vendor. */
  | "saved-permission-mode-dropped"
  /** A saved `permissionMode`, `skipTestGate`, `maxTurns` or `tokenBudget` would widen the operator's own; ignored. */
  | "saved-setting-widens"
  /** `hench.review.mode: "self"` cannot run on the provider this task resolved to. */
  | "configured-review-unsupported"
  /** `reviewMode: "pair"` has no usable reviewer or provider here; the next source decides. */
  | "saved-review-mode-skipped"
  /** `reviewVendor` is the executor's own vendor, or the executor has no CLI to pair with. */
  | "saved-review-vendor-skipped"
  /** `hench.quickReview.enabled: true` cannot run on the provider this task resolved to. */
  | "configured-quick-review-unsupported"
  /** `quickReview: true` cannot run on the provider this task resolved to. */
  | "saved-quick-review-unsupported"
  /** `hench.escalation.model` names a model the escalation vendor cannot run. */
  | "escalation-model-incompatible";

export interface SettingWarning {
  code: SettingWarningCode;
  message: string;
}

export interface TaskRunSettings {
  model: Resolved<string> & {
    /** The tier of {@link Resolved.value} — what the run record's `weight` is. */
    weight: string;
    /**
     * The coarser label the vendor/model header prints. A model saved on the
     * task reads as "configured": it is configured, just on the item rather
     * than in a config file, and the header's union has no finer word for it.
     */
    headerSource: AgentModelSource;
    /** Set when the winning model cannot run on the active vendor; a run refuses on it. */
    mismatch?: CLIError;
  };
  provider: Resolved<HenchProvider> & { switched: boolean; error?: CLIError };
  /**
   * `llm.<vendor>.auth` (cli, api or auto): which credential the vendor gets.
   * Null for a vendor that takes none (local). No per-run flag or saved form:
   * it is the project's, and `provider` is refused when it contradicts it.
   */
  auth: Resolved<VendorAuth | null>;
  permissionMode: Resolved<PermissionMode | null> & {
    /** The mode a non-Claude vendor cannot honour; set when it was dropped. */
    dropped?: PermissionMode;
  };
  review: Resolved<boolean>;
  /**
   * The review mode in force: `--review-mode`, `--review` (`self`) or
   * `--no-review` (`off`); then a task's saved `run.reviewMode`, then its
   * saved `run.review` (`self` or `off`); otherwise `hench.review.mode`.
   * `review.value` is whether any review runs.
   */
  reviewMode: Resolved<ReviewMode>;
  /**
   * The pair reviewer: `--reviewer`, the task's saved `run.reviewVendor`,
   * `hench.review.vendor`, else the executor's other CLI vendor. Null when
   * there is none.
   */
  reviewVendor: Resolved<ReviewerVendor | null>;
  /** `hench.review.rounds`: fix rounds the executor gets in pair mode. */
  reviewRounds: Resolved<number>;
  /** Set when `reviewMode` is `pair` and the reviewer cannot be this vendor's; a run refuses on it. */
  reviewPairError?: CLIError;
  /** Always the reviewer a review would use; `review.value` says whether one runs. */
  reviewModel: Resolved<string> & { vendorDefault: string };
  reviewOptional: Resolved<boolean>;
  /**
   * The experimental quick review step: `--quick-review` / `--no-quick-review`,
   * then the task's saved `quickReview`, then `hench.quickReview.enabled`, else
   * off. A saved or configured `true` the provider cannot honour resolves to
   * off with a warning.
   */
  quickReview: Resolved<boolean>;
  /** The saved or configured value the provider could not honour, when `quickReview` is off because of it. */
  quickReviewSkipped?: Resolved<boolean>;
  /** `hench.quickReview.reviews`: reviewers a quick review starts at once. */
  quickReviews: Resolved<number>;
  /** Set when `--quick-review` was passed on a provider that cannot run it; a run refuses on it. */
  quickReviewError?: CLIError;
  skipTestGate: Resolved<boolean>;
  maxTurns: Resolved<number>;
  tokenBudget: Resolved<number>;
  /**
   * `hench.maxCostUsdPerRun` / `hench.maxCostUsdPerDay` (0 = unlimited).
   * Operator settings: rex's run-block schema has no key for either, so a
   * saved block that names one is rejected whole. Should a key ever be added,
   * it resolves through the same tighten-only rule as `tokenBudget`.
   */
  maxCostUsdPerRun: Resolved<number>;
  maxCostUsdPerDay: Resolved<number>;
  /** `--context-file` text, else the task's saved `contextNotes`. */
  contextNotes: Resolved<string | null>;
  /** The saved block that was honoured; undefined when absent or ignored. */
  saved?: RunSettings;
  /** Operator-facing notes about the saved block — an ignored or skipped value. */
  warnings: SettingWarning[];
}

export interface TaskRunSettingsInput {
  flags: Record<string, string>;
  config: HenchConfig;
  /** Top-level keys actually present in hench's config files, for `hench.<key>` sources. */
  configuredHenchKeys: ReadonlySet<string>;
  llmConfig: LLMConfig | undefined;
  vendor: LLMVendor;
  autonomous: boolean;
  /** The selected task. Omitted before selection, which resolves the invocation's defaults. */
  item?: Pick<PRDItem, "id" | "title" | "run">;
  /**
   * Repository trust, applied as a run applies it: while the checkout's
   * execution config is untrusted, `bypassPermissions` is lowered. Passed as a
   * function because the clamp reads the trust store, which this module does not.
   */
  clampPermissionMode?: (mode: PermissionMode | undefined) => PermissionMode | undefined;
  /** `--context-file` text, already read and trimmed by the caller. */
  contextFileText?: string;
  /**
   * Set when this attempt is escalated (`hench.escalation`, see
   * `agent/analysis/escalation.ts`). {@link vendor} and {@link llmConfig}
   * are then already the escalation vendor's; this adds the two rungs that
   * belong to escalation alone: `hench.escalation.model`, below the CLI flag
   * and the task's saved model or tier and above `hench.models` / `llm.*`, and
   * the provider default — the CLI where the vendor has one, since
   * `hench.provider` was chosen for the project's own vendor.
   */
  escalation?: { model?: string };
  /**
   * `llm.<vendor>.auth`'s decision for `vendor`. Defaults to llm-client's
   * `resolveVendorAuth` (config, the environment, then the per-user credential
   * store); tests inject one.
   */
  vendorAuth?: (vendor: KeyedVendor, llmConfig: LLMConfig) => VendorAuthDecision;
}

/** How hard each review mode reviews: a saved mode may raise this, never lower it. */
const REVIEW_MODE_STRENGTH: Readonly<Record<ReviewMode, number>> = { off: 0, self: 1, pair: 2 };

/**
 * Every per-task setting a run uses, with the key that supplied it.
 *
 * One function, two callers: the run path (`cmdRun` for the invocation's
 * defaults, `runOne` again once a task is selected) and `ndx work --resolve`.
 * A second copy is how `--resolve` would come to report a model the run does
 * not use, so the precedence lives here and nowhere else.
 *
 * Precedence for every setting: CLI flag > the task's saved `run` block >
 * `hench.*` > `llm.*` > the built-in default. A saved block that fails rex's
 * own validator is ignored whole, with one warning — a run must not stop
 * because somebody hand-edited one field of one item's front matter.
 *
 * The execution-posture settings — `permissionMode`, `skipTestGate`,
 * `maxTurns`, `tokenBudget`, the spend caps, the review mode (`review`,
 * `reviewMode`) and `reviewOptional` — are the exception to "saved beats
 * config": a saved value is honoured only when it *tightens* what the
 * operator's own flags and config allow. The PRD is repository content, and the agent can
 * write it through the rex MCP tools, so a block that could raise the
 * permission mode or lift a budget would be a way for a run to widen the next
 * one. A saved value that would widen is ignored with a
 * `saved-setting-widens` warning and the operator's own value is reported as
 * the source, so `--resolve` says which key really won.
 *
 * `quickReview` is not one of them: it is an extra step that never decides
 * whether a task passes, so a saved `false` lifts no gate and is honoured.
 */
export function resolveTaskRunSettings(input: TaskRunSettingsInput): TaskRunSettings {
  const { flags, config, configuredHenchKeys, llmConfig, vendor, autonomous, item } = input;
  const warnings: SettingWarning[] = [];

  const reviewOpts = parseReviewOptions(flags);
  const quickReviewFlag = parseQuickReviewFlag(flags);
  const permissionModeFlag = parsePermissionModeFlag(flags);
  const budgets = parseBudgetFlags(flags);
  const testGate = parseTestGateFlags(flags);

  // The saved block, or nothing. `validateRunSettings` is rex's — the same one
  // every writer gates on — so "what hench honours" cannot drift from "what
  // the dashboard and MCP are allowed to save".
  let saved: RunSettings | undefined;
  if (item?.run !== undefined) {
    const check = validateRunSettings(item.run);
    if (check.ok) {
      saved = check.value;
    } else {
      warnings.push({
        code: "saved-settings-ignored",
        message:
          `Ignoring the run settings saved on "${item.title}" (${item.id}): ${check.error}. ` +
          `Running with this project's configured settings instead.`,
      });
    }
  }

  const henchSource = (key: string): string => (configuredHenchKeys.has(key) ? `hench.${key}` : "built-in");

  // -- Model ---------------------------------------------------------------
  const routed = resolveTaskModel(AGENT_TASK_CLASS, llmConfig, { vendor });
  const cliModel = selectCliModelOverride(flags, vendor).value;
  // Normalize through the active vendor: Claude aliases expand, while
  // intentional Codex IDs stay literal. Authentication-specific availability
  // is checked by the provider rather than inferred from the tier catalog.
  const normalizeModel = (raw: string | undefined): { model: string | undefined; usable: boolean } => {
    const model = raw ? resolveTaskModel(AGENT_TASK_CLASS, llmConfig, { vendor, model: raw }).model : undefined;
    const usable = model !== undefined && model.length > 0
      && (vendor === LLM_VENDOR.LOCAL || isModelCompatibleWithVendor(vendor, model));
    return { model, usable };
  };
  const savedModelRaw = saved?.models?.[vendor]?.trim();
  // A pin saved under this vendor's name that this vendor cannot run is the
  // one saved value that must never wedge a loop: warn, skip it, carry on down
  // the chain.
  const { model: savedModel, usable: savedModelUsable } = normalizeModel(savedModelRaw);
  if (savedModelRaw !== undefined && savedModelRaw.length > 0 && !savedModelUsable) {
    warnings.push({
      code: "saved-model-incompatible",
      message:
        `The model "${savedModelRaw}" saved on "${item?.title}" cannot run on vendor="${vendor}" — ` +
        `falling back to this project's configured model.`,
    });
  }
  // A saved tier is portable, so it resolves per vendor. `local` is excluded:
  // LM Studio serves whichever model is loaded, so every tier there resolves to
  // the same string and honouring the tier would only record a weight the run
  // did not have. The chain continues instead, and the weight reverse-maps.
  const savedTier = vendor === LLM_VENDOR.LOCAL ? undefined : saved?.tier;
  const savedTierModel = savedTier ? modelForTier(vendor, llmConfig, savedTier) || undefined : undefined;

  // `hench.escalation.model`, normalized and checked the way a saved pin is: a
  // model the escalation vendor cannot run is skipped with a warning rather
  // than failing the attempt that was meant to rescue the task.
  const escalationModelRaw = input.escalation?.model?.trim();
  const { model: escalationModel, usable: escalationModelUsable } = normalizeModel(escalationModelRaw);
  if (escalationModelRaw && !escalationModelUsable) {
    warnings.push({
      code: "escalation-model-incompatible",
      message:
        `hench.escalation.model "${escalationModelRaw}" cannot run on vendor="${vendor}" — ` +
        `escalating to that vendor's configured model instead.`,
    });
  }

  const agentModel = checkAgentModel({
    vendor,
    cliModelOverride: cliModel,
    henchModels: config.models,
    llmConfig,
  });
  const weightOf = (value: string, fromRouteChain: boolean): string =>
    weightOfModel({ vendor, model: value, llmConfig, routedTier: routed.tier, fromRouteChain });

  let model: TaskRunSettings["model"];
  if (cliModel) {
    model = {
      value: agentModel.model,
      source: agentModel.rung,
      weight: weightOf(agentModel.model, false),
      headerSource: agentModel.source,
    };
  } else if (savedModelUsable) {
    const value = savedModel as string;
    model = { value, source: "task.run.models", weight: weightOf(value, false), headerSource: "configured" };
  } else if (savedTierModel) {
    model = {
      value: savedTierModel,
      source: "task.run.tier",
      weight: savedTier as string,
      headerSource: "configured",
    };
  } else if (escalationModelUsable) {
    const value = escalationModel as string;
    model = { value, source: "hench.escalation.model", weight: weightOf(value, false), headerSource: "configured" };
  } else {
    model = {
      value: agentModel.model,
      source: agentModel.rung,
      weight: weightOf(agentModel.model, isRouteChainRung(agentModel.rung)),
      headerSource: agentModel.source,
      ...(agentModel.mismatch ? { mismatch: agentModel.mismatch } : {}),
    };
  }

  // -- Provider ------------------------------------------------------------
  // A saved provider the active vendor has no loop for (an unsupported provider) is
  // skipped like an incompatible saved model: warn, fall back to the project's
  // provider, and carry on. Refusing instead would end a whole `--loop` on one
  // task's saved value, and saved blocks are vendor-agnostic by design — a task
  // saved under Claude is meant to run under Codex. A provider that only needs
  // switching (`cli` on google, which has no CLI binary) is not this case:
  // `resolveRunProvider` switches it silently and reports no error.
  // `llm.<vendor>.auth`, read once: it can rule the API loop out.
  const authDecision = isKeyedVendor(vendor)
    ? (input.vendorAuth ?? ((v, c) => resolveVendorAuth(v, c, v === LLM_VENDOR.CLAUDE ? { apiKeyEnv: config.apiKeyEnv } : {})))(
        vendor,
        llmConfig ?? {},
      )
    : undefined;
  const apiAuthError = authDecision ? apiProviderAuthError(authDecision) : undefined;

  const savedProvider = saved?.provider;
  const savedProviderResolved = savedProvider ? resolveRunProvider(savedProvider, vendor) : undefined;
  // A saved `api` the project's auth setting rules out is skipped like any
  // saved provider this vendor cannot run: warned about, never loop-ending.
  const savedProviderCheck =
    savedProviderResolved && !savedProviderResolved.error && savedProviderResolved.provider === "api" && apiAuthError
      ? { ...savedProviderResolved, error: apiAuthError }
      : savedProviderResolved;
  // `--review` is an operator-typed gate that refuses rather than no-ops, so a
  // saved provider that would make the review impossible loses to it — again a
  // warning rather than a throw, for the same reason.
  const savedProviderBlocksReview =
    savedProviderCheck !== undefined
    && reviewOpts.reviewPass
    && reviewProviderError(vendor, savedProviderCheck.provider) !== undefined;
  const savedProviderUsable =
    savedProviderCheck !== undefined && savedProviderCheck.error === undefined && !savedProviderBlocksReview;
  if (savedProviderCheck?.error) {
    warnings.push({
      code: "saved-provider-unavailable",
      message:
        savedProviderCheck.error === apiAuthError
          ? `Ignoring the provider "api" saved on "${item?.title}": ${apiAuthError.message} ` +
            `Running on this project's configured provider instead.`
          : `The provider "${savedProvider}" saved on "${item?.title}" is not available for ` +
            `vendor="${vendor}" — running on this project's configured provider instead.`,
    });
  } else if (savedProviderBlocksReview) {
    warnings.push({
      code: "saved-provider-overridden",
      message:
        `Ignoring the provider "${savedProvider}" saved on "${item?.title}": --review needs the ` +
        `CLI provider, and the flag outranks a saved setting.`,
    });
  }
  // An escalated attempt runs on another vendor than `hench.provider` was
  // chosen for (often `api`, because the project's vendor is local): it takes
  // that vendor's CLI when there is one, else its API.
  const escalationProvider: HenchProvider | undefined = input.escalation
    ? isProviderSupported(vendor, "cli") ? "cli" : "api"
    : undefined;
  const requestedProvider =
    flags.provider ?? (savedProviderUsable ? savedProvider : escalationProvider ?? config.provider);
  const providerSource =
    flags.provider !== undefined
      ? "cli-flag"
      : savedProviderUsable
        ? "task.run"
        : escalationProvider !== undefined
          ? "hench.escalation"
          : henchSource("provider");
  const providerResolution = resolveRunProvider(requestedProvider as string, vendor);
  // `auth: api` with no key also stops the CLI loop: the vendor CLI child
  // needs the key (resolveVendorCliEnv throws), and finding that out after the
  // run record exists would file a config problem as a failed task.
  const cliAuthError =
    authDecision?.auth === "api" && authDecision.apiRefusal ? new CLIError(authDecision.apiRefusal.message) : undefined;
  const authError = providerResolution.provider === "api" ? apiAuthError : cliAuthError;
  // Refused before the run starts: the run path and --resolve both refuse on
  // `provider.error`.
  const resolvedProvider =
    !providerResolution.error && authError ? { ...providerResolution, error: authError } : providerResolution;

  // -- Permission mode -----------------------------------------------------
  const permission = resolveRunPermissionMode({
    flag: permissionModeFlag,
    saved: saved?.permissionMode,
    configured: config.permissionMode,
    autonomous,
    vendor,
  });
  const clamped = input.clampPermissionMode ? input.clampPermissionMode(permission.value) : permission.value;
  // The mode exists only on Claude. `cmdRun` says so once for the invocation's
  // own mode; a mode that came from the task has no other voice, so it would
  // otherwise vanish without a word.
  if (permission.dropped !== undefined && permission.origin === "task.run") {
    warnings.push({
      code: "saved-permission-mode-dropped",
      message:
        `The permission mode "${permission.dropped}" saved on "${item?.title}" is a Claude CLI ` +
        `feature; ignoring it for vendor="${vendor}".`,
    });
  }
  const widenWarning = (key: string, savedValue: unknown, operator: { value: unknown; source: string }): void => {
    warnings.push({
      code: "saved-setting-widens",
      message:
        `Ignoring ${key} ${JSON.stringify(savedValue)} saved on "${item?.title}": a saved setting can only ` +
        `tighten this run's ${key} (${JSON.stringify(operator.value)} from ${operator.source}).`,
    });
  };
  if (permission.widened !== undefined && vendor === LLM_VENDOR.CLAUDE) {
    widenWarning("permissionMode", permission.widened, {
      value: permission.value ?? CLI_DEFAULT_PERMISSION_MODE,
      source: permission.origin === "config" ? "hench.permissionMode" : permission.origin,
    });
  }

  // -- Gates and budgets -----------------------------------------------------
  // The operator's own value first; a saved value replaces it only when it is
  // tighter. A flag is the operator's instruction for this run and stands
  // either way. `false` is a meaningful saved gate value: it re-enables a gate
  // `hench.skipFullTestGate` turns off.
  const operatorGate: Resolved<boolean> = testGate.skip
    ? { value: true, source: "cli-flag" }
    : testGate.noSkip
      ? { value: false, source: "cli-flag" }
      : config.skipFullTestGate !== undefined
        ? { value: config.skipFullTestGate, source: "hench.skipFullTestGate" }
        : { value: false, source: "built-in" };
  let skipTestGate: Resolved<boolean> = operatorGate;
  if (saved?.skipTestGate !== undefined && operatorGate.source !== "cli-flag") {
    if (!saved.skipTestGate && operatorGate.value) skipTestGate = { value: false, source: "task.run" };
    else if (saved.skipTestGate && !operatorGate.value) widenWarning("skipTestGate", true, operatorGate);
  }

  // Turn and token caps: the flag, else config; a saved value tightens the
  // config value but never a flag.
  const resolveRunCap = (key: "maxTurns" | "tokenBudget"): Resolved<number> => {
    const flagValue = budgets[key];
    const operator: Resolved<number> =
      flagValue !== undefined
        ? { value: flagValue, source: "cli-flag" }
        : { value: config[key], source: henchSource(key) };
    const savedValue = saved?.[key];
    if (savedValue === undefined || operator.source === "cli-flag") return operator;
    if (capIsTighter(savedValue, operator.value)) return { value: savedValue, source: "task.run" };
    if (capIsWider(savedValue, operator.value)) widenWarning(key, savedValue, operator);
    return operator;
  };
  const maxTurns = resolveRunCap("maxTurns");
  const tokenBudget = resolveRunCap("tokenBudget");

  // Spend caps: config only, tightened (never widened) by a saved value.
  const savedCaps = saved as Partial<Record<"maxCostUsdPerRun" | "maxCostUsdPerDay", unknown>> | undefined;
  const resolveSpendCap = (key: "maxCostUsdPerRun" | "maxCostUsdPerDay"): Resolved<number> => {
    const operator: Resolved<number> = { value: config[key] ?? 0, source: henchSource(key) };
    const savedValue = savedCaps?.[key];
    if (typeof savedValue !== "number" || !Number.isFinite(savedValue) || savedValue < 0) return operator;
    if (capIsTighter(savedValue, operator.value)) return { value: savedValue, source: "task.run" };
    if (capIsWider(savedValue, operator.value)) widenWarning(key, savedValue, operator);
    return operator;
  };
  const maxCostUsdPerRun = resolveSpendCap("maxCostUsdPerRun");
  const maxCostUsdPerDay = resolveSpendCap("maxCostUsdPerDay");

  // -- Review --------------------------------------------------------------
  // The review pass spawns a second vendor CLI session, so it exists only on
  // the CLI provider. `--review` still refuses on the API provider (the
  // operator asked for a gate and must not be told it ran), but a task that
  // merely *saved* `review: true` is asking for an addition, not stating a
  // precondition — dropping it with a warning beats ending the loop. The
  // caller refuses the flag case; this only decides the saved one.
  // Mode precedence: flag > the task's saved `run.reviewMode` > its saved
  // `run.review` > `hench.review.mode`, except that a saved mode may only
  // review harder than the operator's (see below). `--review` and a saved
  // `review: true` both mean self review; a saved `false` cannot switch off a
  // review the project runs — only `--no-review` can. `reviewMode` is the
  // finer statement of the same thing, so it wins when both are saved.
  const configuredMode = config.review?.mode;

  // The pair reviewer, before any flag: a saved `reviewVendor` that is the
  // executor itself (self review under another name) or that has no CLI
  // counterpart to pair with is skipped, then `hench.review.vendor`, then the
  // executor's other CLI vendor.
  const defaultReviewer = otherReviewVendor(vendor);
  const savedReviewer = saved?.reviewVendor;
  const savedReviewerUsable = savedReviewer !== undefined && defaultReviewer !== null && savedReviewer !== vendor;
  const unflaggedReviewVendor: Resolved<ReviewerVendor | null> = savedReviewerUsable
    ? { value: savedReviewer, source: "task.run" }
    : config.review?.vendor !== undefined
      ? { value: config.review.vendor, source: "hench.review.vendor" }
      : { value: defaultReviewer, source: "built-in" };

  // A saved pair review this run cannot honour is skipped, like a saved
  // self review the provider cannot spawn: a task's saved value must not end a
  // loop. The operator's own `--review-mode=pair` is refused instead, below.
  const savedPairError =
    saved?.reviewMode === "pair"
      ? pairReviewerError(vendor, unflaggedReviewVendor.value, resolvedProvider.provider)
      : undefined;
  if (savedPairError) {
    warnings.push({
      code: "saved-review-mode-skipped",
      message: `Ignoring reviewMode "pair" saved on "${item?.title}": ${savedPairError.message}`,
    });
  }

  // The review is execution posture too: the agent can save `review: false`
  // or `reviewMode: "off"` on the next task through rex's `edit_item`. So a
  // flag stands either way, and otherwise the operator's mode is the floor: a
  // saved mode is honoured when it reviews at least as hard (off < self <
  // pair), and a saved mode that would review less is ignored with a
  // `saved-setting-widens` warning.
  let reviewMode: Resolved<ReviewMode>;
  if (reviewOpts.reviewModeFlag) reviewMode = { value: reviewOpts.reviewModeFlag, source: "cli-flag" };
  else if (reviewOpts.reviewPass) reviewMode = { value: "self", source: "cli-flag" };
  else if (reviewOpts.noReview) reviewMode = { value: "off", source: "cli-flag" };
  else {
    const operatorMode: Resolved<ReviewMode> = configuredMode !== undefined
      ? { value: configuredMode, source: "hench.review.mode" }
      : { value: DEFAULT_REVIEW_MODE, source: "built-in" };
    const savedMode: { key: "reviewMode" | "review"; value: ReviewMode; raw: unknown } | undefined =
      saved?.reviewMode !== undefined && !savedPairError
        ? { key: "reviewMode", value: saved.reviewMode, raw: saved.reviewMode }
        : saved?.review !== undefined
          ? { key: "review", value: saved.review ? "self" : "off", raw: saved.review }
          : undefined;
    if (savedMode === undefined) reviewMode = operatorMode;
    else if (REVIEW_MODE_STRENGTH[savedMode.value] >= REVIEW_MODE_STRENGTH[operatorMode.value]) {
      reviewMode = { value: savedMode.value, source: "task.run" };
    } else {
      widenWarning(savedMode.key, savedMode.raw, operatorMode);
      reviewMode = operatorMode;
    }
  }

  // Only a flag states a precondition. A saved or configured self review is an
  // addition, so on the API provider it is dropped with a warning rather than
  // stopping a loop; the caller refuses the flag case.
  const selfReviewUnsupported =
    reviewMode.value === "self"
    && reviewMode.source !== "cli-flag"
    && reviewProviderError(vendor, resolvedProvider.provider) !== undefined;
  if (selfReviewUnsupported) {
    const configured = reviewMode.source === "hench.review.mode";
    const origin = configured ? "set by hench.review.mode" : `saved on "${item?.title}"`;
    warnings.push({
      code: configured ? "configured-review-unsupported" : "saved-review-unsupported",
      message:
        `The review pass ${origin} needs the CLI provider, but this task ` +
        `resolved to provider="${resolvedProvider.provider}" — running it without a review.`,
    });
  }
  // Pair review is a review pass too. An unusable pair configuration is
  // refused through `reviewPairError`, never downgraded to self review: the
  // operator chose a different vendor precisely so the executor does not mark
  // its own work.
  const review: Resolved<boolean> = selfReviewUnsupported
    ? { value: false, source: "vendor-unsupported" }
    : { value: reviewMode.value === "self" || reviewMode.value === "pair", source: reviewMode.source };

  const reviewVendor: Resolved<ReviewerVendor | null> = reviewOpts.reviewerFlag
    ? { value: reviewOpts.reviewerFlag, source: "cli-flag" }
    : unflaggedReviewVendor;
  // Said only when it matters: a saved reviewer is a pair-only setting.
  if (saved?.reviewVendor !== undefined && !savedReviewerUsable && reviewMode.value === "pair") {
    warnings.push({
      code: "saved-review-vendor-skipped",
      message:
        `Ignoring reviewVendor "${saved.reviewVendor}" saved on "${item?.title}": ` +
        (defaultReviewer === null
          ? `vendor="${vendor}" has no CLI counterpart to pair with.`
          : `it is the executor's own vendor, which would be self review, not pair review.`),
    });
  }
  const reviewRounds: Resolved<number> =
    config.review?.rounds !== undefined
      ? { value: config.review.rounds, source: "hench.review.rounds" }
      : { value: DEFAULT_REVIEW_ROUNDS, source: "built-in" };
  const reviewPairError =
    reviewMode.value === "pair" ? pairReviewerError(vendor, reviewVendor.value, resolvedProvider.provider) : undefined;
  // The model belongs to whoever reviews: in pair mode that is the reviewer
  // vendor, so its `llm.<reviewer>.reviewModel` and saved `reviewModels` apply,
  // not the executor's.
  const modelVendor: LLMVendor = reviewMode.value === "pair" && reviewVendor.value ? reviewVendor.value : vendor;
  const vendorDefault = REVIEW_MODELS[modelVendor] ?? "";
  const savedReviewModel = saved?.reviewModels?.[modelVendor]?.trim();
  const savedReviewTierModel = saved?.reviewTier
    ? modelForTier(modelVendor, llmConfig, saved.reviewTier) || undefined
    : undefined;
  let reviewModel: TaskRunSettings["reviewModel"];
  if (reviewOpts.reviewModel) {
    reviewModel = {
      value: resolveReviewModel(modelVendor, llmConfig, reviewOpts.reviewModel),
      source: "cli-flag",
      vendorDefault,
    };
  } else if (savedReviewModel) {
    reviewModel = {
      value: resolveReviewModel(modelVendor, llmConfig, savedReviewModel),
      source: "task.run.reviewModels",
      vendorDefault,
    };
  } else if (savedReviewTierModel) {
    reviewModel = { value: savedReviewTierModel, source: "task.run.reviewTier", vendorDefault };
  } else {
    reviewModel = {
      value: resolveReviewModel(modelVendor, llmConfig, undefined),
      source: reviewModelKey(modelVendor, reviewModelSource(modelVendor, llmConfig, undefined)),
      vendorDefault,
    };
  }

  // `reviewOptional: true` lets a reviewer that cannot start pass with a
  // warning, so it relaxes the review. A task may relax a review it added
  // itself (its saved mode is what turned it on); a review the operator asked
  // for is relaxed only by the operator's `--review-optional`.
  let reviewOptional: Resolved<boolean>;
  if (reviewOpts.reviewOptional) reviewOptional = { value: true, source: "cli-flag" };
  else if (reviewOpts.noReview) reviewOptional = { value: false, source: "cli-flag" };
  else if (saved?.reviewOptional === undefined) reviewOptional = { value: false, source: "built-in" };
  else if (!saved.reviewOptional || reviewMode.source === "task.run") {
    reviewOptional = { value: saved.reviewOptional, source: "task.run" };
  } else {
    reviewOptional = { value: false, source: "built-in" };
    if (review.value) widenWarning("reviewOptional", true, { value: false, source: reviewMode.source });
  }

  // -- Quick review ----------------------------------------------------------
  // Flag > the task's saved value > hench.quickReview.enabled > off. Like
  // `--review`, the flag states a precondition and refuses on the API provider;
  // a saved or configured value is an addition the provider cannot make, so it
  // is skipped with a warning.
  let quickReview: Resolved<boolean> =
    quickReviewFlag !== undefined
      ? { value: quickReviewFlag, source: "cli-flag" }
      : saved?.quickReview !== undefined
        ? { value: saved.quickReview, source: "task.run" }
        : config.quickReview?.enabled !== undefined
          ? { value: config.quickReview.enabled, source: "hench.quickReview.enabled" }
          : { value: false, source: "built-in" };
  const quickReviewUnsupported = quickReviewProviderError(vendor, resolvedProvider.provider);
  let quickReviewError: CLIError | undefined;
  let quickReviewSkipped: Resolved<boolean> | undefined;
  if (quickReview.value && quickReviewUnsupported) {
    if (quickReview.source === "cli-flag") quickReviewError = quickReviewUnsupported;
    else {
      const configured = quickReview.source === "hench.quickReview.enabled";
      const origin = configured ? "set by hench.quickReview.enabled" : `saved on "${item?.title}"`;
      warnings.push({
        code: configured ? "configured-quick-review-unsupported" : "saved-quick-review-unsupported",
        message:
          `The quick review ${origin} needs the CLI provider, but this task ` +
          `resolved to provider="${resolvedProvider.provider}" — running it without a quick review.`,
      });
      quickReviewSkipped = quickReview;
      quickReview = { value: false, source: "vendor-unsupported" };
    }
  }
  const quickReviews: Resolved<number> =
    config.quickReview?.reviews !== undefined
      ? { value: config.quickReview.reviews, source: "hench.quickReview.reviews" }
      : { value: DEFAULT_QUICK_REVIEWS, source: "built-in" };

  return {
    model,
    provider: {
      value: resolvedProvider.provider,
      source: resolvedProvider.switched ? "vendor-default" : providerSource,
      switched: resolvedProvider.switched,
      ...(resolvedProvider.error ? { error: resolvedProvider.error } : {}),
    },
    auth: authDecision
      ? { value: authDecision.auth, source: authDecision.authSource }
      : { value: null, source: "built-in" },
    permissionMode: {
      ...(permission.dropped !== undefined ? { dropped: permission.dropped } : {}),
      value: clamped ?? null,
      source:
        clamped !== permission.value
          ? "repository-trust"
          : permission.dropped !== undefined || permission.value === undefined
            ? "built-in"
            : permission.origin === "config"
              ? "hench.permissionMode"
              : permission.origin,
    },
    review,
    reviewMode,
    reviewVendor,
    reviewRounds,
    ...(reviewPairError ? { reviewPairError } : {}),
    reviewModel,
    // `--no-review` carries the saved companion settings with it: there is no
    // reviewer left for them to relax.
    reviewOptional,
    quickReview,
    ...(quickReviewSkipped ? { quickReviewSkipped } : {}),
    quickReviews,
    ...(quickReviewError ? { quickReviewError } : {}),
    // Resolved above: the operator's value, tightened by the saved block when
    // the saved block is tighter. Either flag outranks it; an absent flag says
    // nothing, which is why the gate pair exists rather than one flag with
    // two readings.
    skipTestGate,
    maxTurns,
    tokenBudget,
    maxCostUsdPerRun,
    maxCostUsdPerDay,
    // Saved notes reach the agent the way `--context-file` does. An explicit
    // `--context-file` replaces them rather than appending: the flag is the
    // operator saying what context this run gets.
    contextNotes:
      input.contextFileText !== undefined
        ? { value: input.contextFileText, source: "cli-flag" }
        : saved?.contextNotes
          ? { value: saved.contextNotes, source: "task.run" }
          : { value: null, source: "built-in" },
    ...(saved ? { saved } : {}),
    warnings,
  };
}

/** The config key behind each `reviewModelSource` answer. */
export function reviewModelKey(vendor: LLMVendor, source: ReturnType<typeof reviewModelSource>): string {
  if (source === "flag") return "cli-flag";
  if (source === "vendor-config") return `llm.${vendor}.reviewModel`;
  if (source === "shared-config") return "llm.reviewModel";
  return "vendor-default";
}

// ---------------------------------------------------------------------------
// Escalation
// ---------------------------------------------------------------------------

/** What an escalated attempt changes before the per-task resolution runs. */
export interface EscalationPlan {
  /** The vendor the attempt runs on, and the LLM config with it made active. */
  vendor: LLMVendor;
  llmConfig: LLMConfig;
  /** `hench.escalation.model`, for the resolver's escalation rung. */
  model?: string;
  /** The vendor the task would otherwise have run on. */
  fromVendor: LLMVendor;
  failures: number;
  reason: string;
}

/**
 * Turn an escalation decision into the inputs the shared resolver runs with,
 * or say why it does not apply. One function for the run (`runOne`) and
 * `ndx work --resolve`, so the report cannot name a vendor the run does not use.
 *
 * An explicit model flag (`--model`, `--<vendor>-model`) pins what this run
 * uses, so it wins over escalation: the attempt is not escalated, and
 * `skipped` says so. A task's saved `run` block still applies under the
 * escalation vendor — its `models[vendor]` pin and portable tier outrank
 * `hench.escalation.model` exactly as they outrank `hench.models`.
 */
export function planEscalation(params: {
  decision: EscalationDecision;
  flags: Record<string, string>;
  vendor: LLMVendor;
  llmConfig: LLMConfig | undefined;
}): { plan?: EscalationPlan; skipped?: string } {
  const { decision, flags, vendor, llmConfig } = params;
  if (!decision.escalate || !decision.escalation) return {};
  const pinned = selectCliModelOverride(flags, vendor);
  if (pinned.value !== undefined) {
    return {
      skipped:
        `Not escalating: --${pinned.flag}=${pinned.value} pins this run's model ` +
        `(${decision.reason ?? `${decision.failures} consecutive failed attempts`}).`,
    };
  }
  const target = decision.escalation.vendor as LLMVendor;
  return {
    plan: {
      vendor: target,
      llmConfig: { ...(llmConfig ?? {}), vendor: target } as LLMConfig,
      ...(decision.escalation.model ? { model: decision.escalation.model } : {}),
      fromVendor: vendor,
      failures: decision.failures,
      reason: decision.reason ?? `${decision.failures} consecutive failed attempts`,
    },
  };
}
