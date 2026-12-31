/**
 * The Prepare task modal's state, as pure functions — no Preact.
 *
 * The modal shows what `GET /api/hench/prep/:taskId` reports (hench's own
 * defaults and where each came from) and lets the reader change fields for one
 * run. Everything derived from that pair lives here: which fields changed, the
 * options an execute sends (only the changed ones), the refusals still
 * standing, and the equivalent `ndx work` command line — built with the same
 * `workCommandArgs` the server spawns, so the copied command is the run.
 *
 * The dashboard never re-derives a default. A field's default is the resolve
 * JSON's `value` and its label is the resolve JSON's `source`.
 *
 * @see packages/web/src/server/routes-hench-prep.ts
 * @see packages/web/src/shared/run-options.ts
 */

import { RUN_OPTION_SPECS, checkRunOptions, workCommandArgs } from "../external.js";
import type { HubMemoryPressure, RunOptionKey, RunOptions } from "../external.js";

/** One resolved setting and the config key (or rule) that supplied it. */
export interface PrepResolved<T> {
  value: T;
  source: string;
  /**
   * What this setting would be without the task's saved block — this
   * project's own default. Present only when a saved value is what won (its
   * `source` starts with `task.run`), so the modal can show "project default:
   * X from llm.model" beside it and know what Save would change. Absent from a
   * hench that predates it.
   */
  fallback?: { value: T; source: string };
}

export interface PrepRefusal {
  code: string;
  message: string;
  hint?: string;
  /** tree-not-conformant only: whether `rex migrate-slugs` fixes it. */
  migratable?: boolean;
}

/** A condition shown before a run that does not stop it. */
export interface PrepWarning {
  code: string;
  message: string;
}

/**
 * A task's saved `run` block, as rex stores and validates it.
 *
 * Deliberately not `RunOptions`: a saved block is vendor-agnostic, so model
 * intent is a portable `tier` plus optional exact pins per vendor, where one
 * launch's options carry a single model id. Keys are open here because the
 * viewer only displays them — rex owns the schema.
 */
export type PrepSavedSettings = Record<string, unknown>;

export interface PrepResolvedSettings {
  vendor: PrepResolved<string>;
  model: PrepResolved<string>;
  provider: PrepResolved<string>;
  permissionMode: PrepResolved<string | null>;
  review: PrepResolved<boolean>;
  reviewMode: PrepResolved<string>;
  /** The pair reviewer; null when the executor has no CLI counterpart. */
  reviewVendor: PrepResolved<string | null>;
  /** `vendorDefault` is the vendor's built-in reviewer, the target of the modal's "Vendor default" choice. */
  reviewModel: PrepResolved<string> & { vendorDefault: string };
  reviewOptional: PrepResolved<boolean>;
  /**
   * The experimental quick review step. `skipped` is the saved or configured
   * value the api provider turned off: what a run on the cli provider would use.
   */
  quickReview: PrepResolved<boolean> & { skipped?: PrepResolved<boolean> };
  skipTestGate: PrepResolved<boolean>;
  maxTurns: PrepResolved<number>;
  tokenBudget: PrepResolved<number>;
  fresh: PrepResolved<boolean>;
  allowDirty: PrepResolved<boolean>;
  requireUnblocked: PrepResolved<boolean>;
}

/** `GET /api/hench/prep/:taskId`, as the modal reads it. */
export interface PrepResponse {
  task: { id: string; title: string; status: string; itemType: string } | null;
  workspace: {
    key: string | null;
    root: string;
    branch: string | null;
    isAnchor: boolean;
    dirty: boolean;
    liveRun: boolean;
  };
  /**
   * The task's own saved run settings, or null when it carries none. Absent
   * from a hench that predates them.
   */
  saved?: PrepSavedSettings | null;
  /**
   * A fingerprint of {@link saved}, which a save must send back so the server
   * can tell "unchanged since I loaded it" from "someone else saved in
   * between". `"none"` for a task carrying nothing — a real value to hold, not
   * an absence. Absent from a server that predates saving.
   */
  savedVersion?: string;
  resolved: PrepResolvedSettings;
  /**
   * Whether this server can run a pair review. The modal disables the Pair
   * choice unless it is `true`, so a server that predates the field reads as
   * "not supported" rather than offering a mode it may refuse.
   */
  pairSupported?: boolean;
  options: Array<{ key: string; values?: readonly string[] }>;
  refusals: PrepRefusal[];
  /** Absent from a hench that predates warnings. */
  warnings?: PrepWarning[];
  dir: string;
  detail: { priority: string | null; parentChain: string[]; criteriaCount: number } | null;
  catalog: { vendor: string; models: string[]; providers: string[] } | null;
  /**
   * Each pair reviewer vendor's own models and review defaults: a pair review's
   * model belongs to the reviewer, not the executor. Absent from a server that
   * predates it, where the review model falls back to the executor's catalog.
   */
  reviewers?: Record<string, { models: string[]; vendorDefault: string; projectDefault: string }>;
  admission: {
    running: number;
    max: number;
    queued: number;
    availableBytes: number | null;
    pressure: HubMemoryPressure;
    memoryPaused: boolean;
    /** New work is paused for an update. Absent from a server that predates it. */
    held?: boolean;
  } | null;
  recommendation: unknown;
}

/** Fields the reader changed for this run, each differing from its default. */
export type PrepEdits = Partial<RunOptions>;

/** The value each editable field starts at: hench's resolved value. `""` stands for "not set". */
export interface PrepDefaults {
  model: string;
  provider: string;
  permissionMode: string;
  review: boolean;
  reviewMode: string;
  /** `""` stands for "no pair reviewer". */
  reviewVendor: string;
  reviewModel: string;
  reviewOptional: boolean;
  /** What a cli run would use; see {@link quickReviewApplies}. */
  quickReview: boolean;
  skipTestGate: boolean;
  maxTurns: number;
  tokenBudget: number;
  fresh: boolean;
  allowDirty: boolean;
  requireUnblocked: boolean;
  contextNotes: string;
}

/**
 * One field's resolved entry. For quick review it is the value the provider
 * skipped, when there is one: the modal can switch provider, and the field then
 * has to show what the task or the config really says.
 */
function settingOf(prep: PrepResponse, key: Exclude<RunOptionKey, "contextNotes">): PrepResolved<unknown> {
  return key === "quickReview" ? prep.resolved.quickReview.skipped ?? prep.resolved.quickReview : prep.resolved[key];
}

export function defaultsOf(prep: PrepResponse): PrepDefaults {
  const r = prep.resolved;
  return {
    model: r.model.value,
    provider: r.provider.value,
    permissionMode: r.permissionMode.value ?? "",
    review: r.review.value,
    reviewMode: r.reviewMode.value,
    reviewVendor: r.reviewVendor.value ?? "",
    reviewModel: r.reviewModel.value,
    reviewOptional: r.reviewOptional.value,
    quickReview: settingOf(prep, "quickReview").value === true,
    skipTestGate: r.skipTestGate.value,
    maxTurns: r.maxTurns.value,
    tokenBudget: r.tokenBudget.value,
    fresh: r.fresh.value,
    allowDirty: r.allowDirty.value,
    requireUnblocked: r.requireUnblocked.value,
    // Notes have no project default, so the task's own are the starting value:
    // a run with no edit gets them from hench, and a Save with no edit keeps
    // them. Started empty, an unrelated Save would silently delete them.
    contextNotes: savedNotesOf(prep),
  };
}

/** The notes the task carries, else `""`. */
export function savedNotesOf(prep: PrepResponse): string {
  const notes = prep.saved?.["contextNotes"];
  return typeof notes === "string" ? notes : "";
}

/** Where a field's default came from, as the resolve JSON names it. Notes have no default. */
export function sourceOf(prep: PrepResponse, key: RunOptionKey): string | null {
  if (key === "contextNotes") return null;
  return settingOf(prep, key).source;
}

/**
 * Is this field's value the task's own, rather than the project's?
 *
 * The source strings are hench's: `task.run`, plus the `task.run.tier` /
 * `task.run.models` forms for the two model fields, where which saved key won
 * is worth knowing. The prefix is the test so a new form does not read as
 * "from the project" here. Notes are not resolved against a project value, so
 * the saved block itself answers for them.
 */
export function isSavedOnTask(prep: PrepResponse, key: RunOptionKey): boolean {
  if (key === "contextNotes") return savedNotesOf(prep) !== "";
  return (sourceOf(prep, key) ?? "").startsWith("task.run");
}

/**
 * What this field would resolve to without the task's saved block — the
 * project's own default. Only present for a field a saved value won, which is
 * the only case where "project default: X" means anything.
 */
export function fallbackOf(
  prep: PrepResponse,
  key: RunOptionKey,
): { value: unknown; source: string } | null {
  if (key === "contextNotes") return null;
  return settingOf(prep, key).fallback ?? null;
}

/** How many settings the task carries. `contextNotes` counts like any other. */
export function savedCount(prep: PrepResponse): number {
  return Object.keys(prep.saved ?? {}).length;
}

/** The value a field shows: the reader's edit, else the default. */
export function effective<K extends keyof PrepDefaults>(defaults: PrepDefaults, edits: PrepEdits, key: K): PrepDefaults[K] {
  const edited = edits[key as RunOptionKey];
  return (edited === undefined ? defaults[key] : edited) as PrepDefaults[K];
}

/**
 * Set one field. A value equal to the default (or an empty string) clears
 * the edit, so a field put back by hand stops counting as changed.
 *
 * Notes are the one field whose default can be a non-empty string — the
 * task's saved notes — so emptying them is an edit in its own right: the
 * reader clearing what the task carries, which a Save must then drop.
 */
export function setField(defaults: PrepDefaults, edits: PrepEdits, key: RunOptionKey, value: unknown): PrepEdits {
  const next: Record<string, unknown> = { ...edits };
  const unset = value === "" && key !== "contextNotes";
  if (value === defaults[key] || unset || value === undefined) delete next[key];
  else next[key] = value;
  return next as PrepEdits;
}

export function resetField(edits: PrepEdits, key: RunOptionKey): PrepEdits {
  const next = { ...edits };
  delete next[key];
  return next;
}

export function isChanged(edits: PrepEdits, key: RunOptionKey): boolean {
  return edits[key] !== undefined;
}

/**
 * Who reviews, as the modal's edits state it. The Review field edits
 * `reviewMode`; a `review` edit (the older on/off switch) reads as `self`,
 * which is what `--review` means to hench.
 */
export function reviewModeOf(defaults: PrepDefaults, edits: PrepEdits): string {
  if (edits.reviewMode !== undefined) return edits.reviewMode;
  if (edits.review !== undefined) return edits.review ? "self" : "off";
  return defaults.reviewMode;
}

/** Whose model reviews: the pair reviewer for a pair review that names one, else the executor (as hench resolves it). */
function reviewerOf(executor: string, reviewMode: string, reviewVendor: string): string {
  return reviewMode === "pair" && reviewVendor ? reviewVendor : executor;
}

/** The vendor whose model reviews under these edits. */
export function reviewerVendorOf(prep: PrepResponse, defaults: PrepDefaults, edits: PrepEdits): string {
  return reviewerOf(prep.resolved.vendor.value, reviewModeOf(defaults, edits), effective(defaults, edits, "reviewVendor"));
}

/** The task's saved review model pin for `vendor`, if any. */
function savedReviewPin(prep: PrepResponse, vendor: string): string | undefined {
  const pins = prep.saved?.["reviewModels"];
  const pin = pins !== null && typeof pins === "object" ? (pins as Record<string, unknown>)[vendor] : undefined;
  return typeof pin === "string" && pin ? pin : undefined;
}

/**
 * The Review model field's state for the reviewer these edits name: its
 * choices, the model a run uses with no edit (`fallback`), the project's own
 * default and the vendor's built-in.
 *
 * hench resolved the review model for one reviewer; for that one its answer
 * stands. For another (the reader switched mode or reviewer) the answer is
 * rebuilt as hench would: the task's pin for that vendor, else the project's
 * reviewer. A saved `reviewTier` is not translated here.
 */
export function reviewModelField(prep: PrepResponse, defaults: PrepDefaults, edits: PrepEdits): {
  vendor: string;
  value: string;
  fallback: string;
  projectDefault: string;
  vendorDefault: string;
  choices: string[];
} {
  const executor = prep.resolved.vendor.value;
  const vendor = reviewerVendorOf(prep, defaults, edits);
  const resolvedFor = reviewerOf(executor, defaults.reviewMode, defaults.reviewVendor);
  const entry = prep.reviewers?.[vendor];
  // A server that lists no reviewers can only answer for the one it resolved.
  const known = vendor === resolvedFor || prep.reviewers === undefined;
  const projectDefault = known
    ? String(fallbackOf(prep, "reviewModel")?.value ?? defaults.reviewModel)
    : entry?.projectDefault ?? "";
  const fallback = known ? defaults.reviewModel : savedReviewPin(prep, vendor) ?? projectDefault;
  const vendorDefault = known ? prep.resolved.reviewModel.vendorDefault : entry?.vendorDefault ?? "";
  const value = edits.reviewModel ?? fallback;
  const models = entry?.models ?? (known || vendor === executor ? prep.catalog?.models ?? [] : []);
  return {
    vendor,
    value,
    fallback,
    projectDefault,
    vendorDefault,
    choices: [...new Set([value, ...models].filter(Boolean))],
  };
}

/** Whether a review would run under these edits. */
function reviewRuns(defaults: PrepDefaults, edits: PrepEdits): boolean {
  if (edits.reviewMode !== undefined) return edits.reviewMode !== "off";
  return effective(defaults, edits, "review") === true;
}

/** Max turns is an API-provider limit; a CLI run ignores it. */
export function maxTurnsApplies(defaults: PrepDefaults, edits: PrepEdits): boolean {
  return effective(defaults, edits, "provider") !== "cli";
}

/** Quick review runs only on the cli provider; hench refuses `--quick-review` on the api one. */
export function quickReviewApplies(defaults: PrepDefaults, edits: PrepEdits): boolean {
  return effective(defaults, edits, "provider") !== "api";
}

/**
 * Booleans a task or the config can turn ON, and whose OFF the command line can
 * express — `--no-review`, `--no-quick-review`, `--no-skip-test-gate`. For these a `false` edit is a
 * real instruction ("not for this run") and must travel; for every other
 * boolean, `false` is just the default and says nothing.
 *
 * Derived from the shared option table rather than listed here, so a flag that
 * gains a negation gets this behaviour without a second edit.
 */
const NEGATABLE: ReadonlySet<string> = new Set(
  RUN_OPTION_SPECS.filter((spec) => spec.negatedFlag !== undefined).map((spec) => spec.key),
);

/**
 * The options an execute sends: the changed fields only, minus edits the
 * current state makes meaningless — a review model with review off, max turns
 * on a CLI run, a quick review on an API run, a `false` that no flag can express.
 *
 * A `false` is kept only when the field is negatable AND its resolved value is
 * true: the reader is then switching off something the task or the config
 * turned on, and the run needs the negation flag to hear it. Keeping every
 * `false` would put `--no-review` on runs that were never going to review.
 */
export function runOptionsOf(defaults: PrepDefaults, edits: PrepEdits): RunOptions {
  const options: Record<string, unknown> = { ...edits };
  if (!reviewRuns(defaults, edits)) {
    delete options.reviewModel;
    delete options.reviewOptional;
  } else if (options.reviewModel !== undefined && options.reviewMode === undefined && options.review === undefined) {
    // A reviewer model needs the run to say a review happens. Where the config
    // already chose a mode, repeat it rather than `--review`, which means self.
    if (defaults.reviewMode !== "off") options.reviewMode = defaults.reviewMode;
    else options.review = true;
  }
  // A pair review's model is the reviewer's, so the reviewer travels with it:
  // the server checks the model against that vendor's catalog.
  if (options.reviewModel !== undefined && reviewModeOf(defaults, edits) === "pair") {
    const reviewer = effective(defaults, edits, "reviewVendor");
    if (reviewer) options.reviewVendor = reviewer;
  }
  // The reviewer vendor belongs to a pair review; it is not sent for another mode.
  if (reviewModeOf(defaults, edits) !== "pair") delete options.reviewVendor;
  if (!maxTurnsApplies(defaults, edits)) delete options.maxTurns;
  if (!quickReviewApplies(defaults, edits)) delete options.quickReview;
  // Hench checks --quick-review against the project's provider, not the one
  // the task saved, so the provider shown travels with it.
  if (options.quickReview === true) options.provider = effective(defaults, edits, "provider");
  // Notes cleared by hand: a Save drops them, but there is no "no notes" a
  // run can be told, so an empty context file is not sent.
  if (options.contextNotes === "") delete options.contextNotes;
  for (const [key, value] of Object.entries(options)) {
    if (value !== false) continue;
    const meaningful = NEGATABLE.has(key) && defaults[key as keyof PrepDefaults] === true;
    if (!meaningful) delete options[key];
  }
  return options as RunOptions;
}

/**
 * Fields chosen per launch, which a save must never carry: they describe how
 * this one run starts, not how the task should be run.
 */
const LAUNCH_ONLY: ReadonlySet<RunOptionKey> = new Set(["fresh", "allowDirty", "requireUnblocked"] as RunOptionKey[]);

/**
 * The two fields a saved block spells as a portable tier plus per-vendor pins
 * rather than as the single id the modal shows.
 */
const MODEL_FIELDS = {
  model: { tier: "tier", pins: "models" },
  reviewModel: { tier: "reviewTier", pins: "reviewModels" },
} as const satisfies Partial<Record<RunOptionKey, { tier: string; pins: "models" | "reviewModels" }>>;

/**
 * The `run` block a Save writes: what the modal shows now, minus anything the
 * project would have said anyway.
 *
 * Two shapes meet here. The modal edits one launch's options — a `model` is a
 * single id, because a launch knows its vendor. A saved block is
 * vendor-agnostic, because the task may later be run under a different one, so
 * model intent is a portable `tier` plus exact pins per vendor
 * (`models: {<vendor>: <id>}`). The modal only ever resolves ONE vendor's
 * model, so the two model fields are not rebuilt from what is shown:
 *
 * - **Untouched**, the saved `tier` and `models` (and `reviewTier` /
 *   `reviewModels`) go back exactly as they were. Rebuilding them from the
 *   resolved id would turn a `tier: "heavy"` into a pin for today's vendor —
 *   a task that was meant to follow the project's tier table, and to resolve
 *   on codex too, would stop doing both over an unrelated Save.
 * - **Edited**, the choice is a pin for this vendor alone (the reviewer's
 *   vendor for the review model): the tier goes,
 *   the other vendors' pins stay. Nothing is inferred about any other vendor:
 *   a pin saved here says "on claude, use this", and `ndx work` on codex falls
 *   through to its own chain.
 *
 * Every other field equal to its project default is omitted rather than
 * frozen: saving "the default as it is today" would quietly pin the task
 * against a config change the reader never intended to opt out of. Notes have
 * no project default, so they are saved whenever they are non-empty.
 *
 * Returns null when nothing is left to save, which is how a Save clears a block.
 */
export function saveBodyOf(
  prep: PrepResponse,
  defaults: PrepDefaults,
  edits: PrepEdits,
): Record<string, unknown> | null {
  const vendor = prep.resolved.vendor.value;
  const saved: Record<string, unknown> = prep.saved ?? {};
  const block: Record<string, unknown> = {};

  /** The saved per-vendor map under `key`, or `{}` when there is none. */
  const savedPins = (key: "models" | "reviewModels"): Record<string, unknown> => {
    const map = saved[key];
    if (map === null || typeof map !== "object" || Array.isArray(map)) return {};
    return { ...(map as Record<string, unknown>) };
  };

  /** The value this field would have without the task's block, else its current default. */
  const projectValue = (key: RunOptionKey): unknown => {
    if (key === "contextNotes") return "";
    const fallback = fallbackOf(prep, key);
    return fallback ? fallback.value : defaults[key as keyof PrepDefaults];
  };

  for (const spec of RUN_OPTION_SPECS) {
    const key = spec.key;
    if (LAUNCH_ONLY.has(key) || key in MODEL_FIELDS) continue;
    // `reviewMode` is the finer statement of `review`. An edit to the mode
    // replaces the older boolean; otherwise the block keeps whichever of the two
    // it had, rather than a Save inventing a `reviewMode` from a resolved `review`.
    if (key === "review" && edits.reviewMode !== undefined) continue;
    if (key === "reviewMode" && edits.reviewMode === undefined) {
      if (saved["reviewMode"] !== undefined) block[key] = saved["reviewMode"];
      continue;
    }
    // Not edited, or not editable on this provider: the task keeps its own choice.
    if (key === "quickReview" && (edits.quickReview === undefined || !quickReviewApplies(defaults, edits))) {
      if (saved[key] !== undefined) block[key] = saved[key];
      continue;
    }
    // `effective` reads the edit, else what is resolved now — which already
    // includes whatever the task had saved, so an untouched saved field is
    // carried forward rather than dropped.
    const value = effective(defaults, edits, key as keyof PrepDefaults);
    if (value === undefined || value === "") continue;
    if (value === projectValue(key)) continue;
    block[key] = value;
  }

  for (const [field, { tier, pins }] of Object.entries(MODEL_FIELDS)) {
    const key = field as RunOptionKey;
    const edited = edits[key];
    if (edited === undefined) {
      if (saved[tier] !== undefined) block[tier] = saved[tier];
      const map = savedPins(pins);
      if (Object.keys(map).length > 0) block[pins] = map;
      continue;
    }
    // Back at the project default is "stop overriding this vendor": no pin,
    // and the tier that produced the old value goes with it.
    // The agent model is the executor's; the review model is the reviewer's,
    // which for a pair review is another vendor with its own project default.
    const review = key === "reviewModel" ? reviewModelField(prep, defaults, edits) : null;
    const pinVendor = review ? review.vendor : vendor;
    const map = savedPins(pins);
    delete map[pinVendor];
    if (edited !== (review ? review.projectDefault : projectValue(key))) map[pinVendor] = edited;
    if (Object.keys(map).length > 0) block[pins] = map;
  }

  // A reviewer pinned with no review to run is not a setting, it is a leftover.
  // Judged on whether a review would run — a `review: true` the config
  // supplies is omitted from the block above, and the reviewer still applies.
  if (!reviewRuns(defaults, edits)) {
    delete block["reviewTier"];
    delete block["reviewModels"];
    delete block["reviewOptional"];
  }
  // Likewise a reviewer vendor with no pair review to serve.
  if (reviewModeOf(defaults, edits) !== "pair") delete block["reviewVendor"];
  return Object.keys(block).length > 0 ? block : null;
}

/** Whether the task carries a saved `run` block of its own. */
export function hasSavedRun(prep: PrepResponse): boolean {
  return savedCount(prep) > 0 || (prep.savedVersion !== undefined && prep.savedVersion !== "none");
}

/** Permission modes rex lets a task save; `bypassPermissions` is refused on an item by design. */
const SAVEABLE_PERMISSION_MODES: ReadonlySet<string> = new Set(["default", "acceptEdits"]);
const SAVEABLE_REVIEW_MODES: ReadonlySet<string> = new Set(["off", "self", "pair"]);
const SAVEABLE_PROVIDERS: ReadonlySet<string> = new Set(["cli", "api"]);
/** Vendors rex accepts as a saved pair reviewer (`RUN_SETTING_REVIEW_VENDORS`). */
const SAVEABLE_REVIEW_VENDORS: ReadonlySet<string> = new Set(["claude", "codex"]);
/** rex's bounds on a saved `maxTurns` (`RUN_SETTING_MAX_TURNS_MIN..MAX`). */
const SAVEABLE_MAX_TURNS = { min: 1, max: 500 } as const;

/**
 * The `run` block Start Working saves on a task that carries none: the
 * settings the Prepare task modal shows for it, written down as the task's
 * own, so the settings a one-click run used are visible and editable on the
 * task afterwards.
 *
 * Deliberately the opposite of {@link saveBodyOf}, which omits a field equal
 * to its project default so a later config change still reaches the task.
 * Here the reader asked for exactly that freeze: the click records what this
 * run is about to use. It is only ever written to a task with no block, so it
 * never overwrites a choice someone made.
 *
 * What a saved block cannot hold is left to the project, where the run will
 * find it anyway:
 *
 * - launch-time fields (`fresh`, `allowDirty`, `requireUnblocked`);
 * - `permissionMode: bypassPermissions`, which rex refuses on an item, and a
 *   mode the vendor has none of (`null`);
 * - `maxTurns` on a CLI run, which ignores it, or outside rex's bounds;
 * - `quickReview` on an API run, which cannot run it, or when it is off: a
 *   saved `false` would outrank the project turning it on later;
 * - a reviewer model or reviewer vendor when no review / no pair review runs.
 *
 * Models are written as pins for the vendor that resolves them — the agent
 * model under the executor's vendor, the reviewer model under the reviewer's
 * (the pair reviewer's own vendor for a pair review, as hench reads it).
 * `reviewMode` is written rather than `review`, being the finer statement.
 *
 * Returns null when nothing is left to save.
 */
export function defaultsRunBlockOf(prep: PrepResponse): Record<string, unknown> | null {
  const d = defaultsOf(prep);
  const vendor = prep.resolved.vendor.value;
  const block: Record<string, unknown> = {};

  if (d.model && vendor) block["models"] = { [vendor]: d.model };
  if (SAVEABLE_PROVIDERS.has(d.provider)) block["provider"] = d.provider;
  if (SAVEABLE_PERMISSION_MODES.has(d.permissionMode)) block["permissionMode"] = d.permissionMode;
  if (SAVEABLE_REVIEW_MODES.has(d.reviewMode)) block["reviewMode"] = d.reviewMode;

  const pair = d.reviewMode === "pair";
  if (pair && SAVEABLE_REVIEW_VENDORS.has(d.reviewVendor)) block["reviewVendor"] = d.reviewVendor;
  if (d.review) {
    const reviewer = pair && d.reviewVendor ? d.reviewVendor : vendor;
    if (d.reviewModel && reviewer) block["reviewModels"] = { [reviewer]: d.reviewModel };
    block["reviewOptional"] = d.reviewOptional;
  }

  if (d.quickReview && quickReviewApplies(d, {})) block["quickReview"] = true;
  block["skipTestGate"] = d.skipTestGate;
  if (
    maxTurnsApplies(d, {})
    && Number.isInteger(d.maxTurns)
    && d.maxTurns >= SAVEABLE_MAX_TURNS.min
    && d.maxTurns <= SAVEABLE_MAX_TURNS.max
  ) {
    block["maxTurns"] = d.maxTurns;
  }
  if (Number.isSafeInteger(d.tokenBudget) && d.tokenBudget >= 0) block["tokenBudget"] = d.tokenBudget;
  if (d.contextNotes) block["contextNotes"] = d.contextNotes;

  return Object.keys(block).length > 0 ? block : null;
}

/**
 * How many settings a Save would write — what the confirm and the footer count.
 * The block's own keys, so a model pin counts once however it is spelled.
 */
export function saveCount(prep: PrepResponse, defaults: PrepDefaults, edits: PrepEdits): number {
  return Object.keys(saveBodyOf(prep, defaults, edits) ?? {}).length;
}

/** Changed fields that still reach the run — the footer's "N changes". */
export function changeCount(defaults: PrepDefaults, edits: PrepEdits): number {
  // An option can bring along another, which the reader did not change.
  return Object.keys(runOptionsOf(defaults, edits)).filter((key) => isChanged(edits, key as RunOptionKey)).length;
}

/** A field's problem with the current edits, or null. Shape checks are the shared table's. */
export function optionsProblem(defaults: PrepDefaults, edits: PrepEdits): { key: string; error: string } | null {
  const checked = checkRunOptions(runOptionsOf(defaults, edits));
  return checked.ok ? null : { key: checked.key, error: checked.error };
}

/** Refusals still standing: allow dirty tree answers the dirty-tree one. */
export function standingRefusals(prep: PrepResponse, defaults: PrepDefaults, edits: PrepEdits): PrepRefusal[] {
  const allowDirty = effective(defaults, edits, "allowDirty");
  return prep.refusals.filter((r) => !(r.code === "dirty-tree" && allowDirty));
}

/** hench's warnings that a quick review is dropped for the api provider. */
const QUICK_REVIEW_WARNINGS: ReadonlySet<string> = new Set([
  "configured-quick-review-unsupported",
  "saved-quick-review-unsupported",
]);

/**
 * The facts worth a warning before a run starts. `provider` is the one this run
 * would use: moved off api, hench's quick review warning no longer holds.
 */
export function workspaceWarnings(prep: PrepResponse, provider: string = prep.resolved.provider.value): string[] {
  const warnings: string[] = [];
  if (prep.workspace.isAnchor) warnings.push(`Commits land on ${prep.workspace.branch ?? "the default branch"}`);
  if (prep.workspace.liveRun) {
    warnings.push("A run is already live in this worktree — two runs would share one working tree");
  }
  for (const w of prep.warnings ?? []) {
    if (provider !== "api" && QUICK_REVIEW_WARNINGS.has(w.code)) continue;
    warnings.push(w.message);
  }
  return warnings;
}

const GIB = 1024 ** 3;

/** The hub's admission state as one preflight line; null when not served through the hub. */
export function admissionLine(admission: PrepResponse["admission"]): { queues: boolean; text: string } | null {
  if (!admission) return null;
  const full = admission.running >= admission.max;
  const queues = admission.held === true || admission.memoryPaused || full;
  const parts = [`${admission.running} of ${admission.max} run slots in use`];
  if (admission.queued > 0) parts.push(`${admission.queued} queued`);
  // An unknown reading admits, so it is stated plainly rather than as a warning.
  if (admission.pressure !== "unknown" && admission.availableBytes !== null) {
    parts.push(`${(admission.availableBytes / GIB).toFixed(1)} GB available, pressure ${admission.pressure}`);
  }
  const why = admission.held
    ? queuedReason("held")
    : admission.memoryPaused ? "available memory is below the floor" : "every run slot is busy";
  return {
    queues,
    text: queues ? `Execute will queue: ${why} (${parts.join(", ")})` : `Hub: ${parts.join(", ")}`,
  };
}

/** Stands for the file the server writes notes to; only the server knows its path. */
export const CONTEXT_FILE_PLACEHOLDER = "<notes-file>";

/** Quote a word for a POSIX shell only when it needs it (hench's `shellWord`). */
export function shellWord(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
}

/** The `ndx work` words the execute would spawn for this state. */
export function commandWords(prep: PrepResponse, taskId: string, defaults: PrepDefaults, edits: PrepEdits): string[] {
  return [
    "ndx",
    ...workCommandArgs({
      taskId,
      options: runOptionsOf(defaults, edits),
      dir: prep.dir,
      contextFile: CONTEXT_FILE_PLACEHOLDER,
      // The server resets a deferred task to pending before running it.
      taskStatus: prep.task?.status,
    }),
  ];
}

/** {@link commandWords} as one shell line; the notes placeholder is quoted so the pasted line parses. */
export function commandLine(prep: PrepResponse, taskId: string, defaults: PrepDefaults, edits: PrepEdits): string {
  return commandWords(prep, taskId, defaults, edits).map(shellWord).join(" ");
}

/** The model choices: the vendor's catalog, with the current default and edit kept in. */
export function modelChoices(prep: PrepResponse, ...current: string[]): string[] {
  const models = prep.catalog?.models ?? [];
  return [...new Set([...current.filter(Boolean), ...models])];
}

/** The provider choices for the resolved vendor. */
export function providerChoices(prep: PrepResponse): string[] {
  const fromOptions = prep.options.find((o) => o.key === "provider")?.values;
  return [...(fromOptions ?? prep.catalog?.providers ?? [prep.resolved.provider.value])];
}

/** The 202 a hub answers when it queues the run instead of admitting it. */
export interface QueuedReply {
  queued: true;
  position: number;
  reason: "held" | "at-capacity" | "low-memory" | string;
  /** Worktree the hub queued it for; null for the anchor. */
  workspace?: string | null;
}

export function queuedReason(reason: string): string {
  if (reason === "held") return "new work is paused for an update";
  if (reason === "low-memory") return "available memory is below the hub's floor";
  if (reason === "at-capacity") return "every run slot on this machine is busy";
  return reason;
}

/** What a surface shows in place of (or as) a task's start control. */
export type StartOffer =
  | { kind: "start"; resume: boolean }
  | { kind: "live" }
  | { kind: "blocked"; blockers: Array<{ id: string; title: string | null }> }
  | { kind: "none" };

/**
 * One rule for every surface: pending and deferred tasks start; an in-progress
 * task with no live run resumes; a task with a live run links to it (Stop lives
 * in Live); a blocked task names what it waits on; anything else offers nothing.
 */
export function startOffer(
  task: { status: string; blockedBy?: string[] },
  hasLiveRun: boolean,
  titleOf: (id: string) => string | null = () => null,
): StartOffer {
  if (hasLiveRun) return { kind: "live" };
  switch (task.status) {
    case "pending":
    case "deferred":
      return { kind: "start", resume: false };
    case "in_progress":
      return { kind: "start", resume: true };
    case "blocked":
      return { kind: "blocked", blockers: (task.blockedBy ?? []).map((id) => ({ id, title: titleOf(id) })) };
    default:
      return { kind: "none" };
  }
}
