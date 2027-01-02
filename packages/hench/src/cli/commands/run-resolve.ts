/**
 * `hench run --resolve` (`ndx work --task=<id> --resolve [flags] <dir>`).
 *
 * Reports what a run with these flags would use — every setting with the
 * config key that supplied it — and every reason it would refuse to start, as
 * one JSON object on stdout. The dashboard shows this before a run starts, so
 * it never re-derives hench's defaults itself.
 *
 * Resolution is the run's own: the same config load, the same flag parsing
 * (run-settings.ts), the same model chain (agent-model.ts), the same tree,
 * claim and status checks. Always resolved as an autonomous (`--auto`) run,
 * because that is the only kind the dashboard starts.
 *
 * It acts on nothing: no claim, no `--reset-deferred` write, no PRD write, no
 * git write, no vendor CLI spawn, no orientation session, no LLM call. Each
 * check that a run would throw on is reported as a refusal instead, so a
 * refused run still exits 0 with a complete report.
 */

import { codexGuardLimitations } from "../../agent/lifecycle/codex-policy.js";
import { dirname } from "node:path";
import { resolveStore, findItem, matchesAssignee, resolveActor } from "../../prd/rex-gateway.js";
import type { PRDItem, RunSettings, V2Tree } from "../../prd/rex-gateway.js";
import { LLM_VENDOR, getGitCommonDir, supportsOpenAiTurns } from "../../prd/llm-gateway.js";
import type { LLMVendor } from "../../prd/llm-gateway.js";
import { PERMISSION_MODES } from "../../schema/index.js";
import { applyRepoTrust, formatTrustWarningForRun } from "../../store/trust.js";
import { loadConfig, loadConfiguredHenchKeys } from "../../store/config.js";
import { loadLLMConfig, resolveLLMVendor, resolveVendorCliPath } from "../../store/project-config.js";
import { resolveHenchPaths, resolveHenchRexDir } from "../../store/paths.js";
import { missingPrdFolderError } from "./prd-folder.js";
import { excludeHenchRuntimeArtifacts, formatPorcelainPath, splitPlanningPaths } from "../../store/artifacts.js";
import { PLANNING_COMMIT_SUBJECT } from "../../agent/lifecycle/pre-run-commit-gate.js";
import { listAllDirtyPaths, listDirtyPaths } from "../../agent/lifecycle/uncommitted-work-gate.js";
import { explicitTaskRefusal, openBlockersRefusal } from "../../agent/planning/brief.js";
import { changeTasksRefusal, findV2Entry, inboxRefusal, loadV2Tree, namedChangeEntry, notRunnableRefusal, readTreeAsReset } from "../../agent/planning/work-selection.js";
import { gitOperationRefusal } from "../../process/git-operation.js";
import { recordUnsavedFiles } from "../../process/unsaved-files.js";
import { keepUnsavedRefusal } from "../../agent/lifecycle/keep-unsaved-start.js";
import { getCurrentHead } from "../../process/exec.js";
import { findTestCommand } from "../../tools/test-command-resolver.js";
import { captureRunGitOrigin } from "../../process/git-origin.js";
import { TaskClaims, TaskClaimedElsewhereError } from "../../process/task-claims.js";
import { CLIError, requireLLMCLI } from "../errors.js";
import { result as output, warn } from "../output.js";
import { VENDOR_PROVIDERS } from "./provider-support.js";
import { collectResettableTasks, readTreeConformanceRefusal } from "./run.js";
import { decideGateOnlyRetry, gateOnlyProbeCommits, readGateOnlyGitFacts, taskRunsNewestFirst } from "../../agent/lifecycle/gate-only-retry.js";
import { listRuns } from "../../store/runs.js";
import { decideEscalation } from "../../agent/analysis/escalation.js";
import {
  parseBudgetFlags,
  parsePermissionModeFlag,
  parseQuickReviewFlag,
  parseReviewOptions,
  planEscalation,
  resolveTaskRunSettings,
  reviewProviderError,
  selectCliModelOverride,
} from "./run-settings.js";
import type { Resolved, SettingWarningCode, TaskRunSettings } from "./run-settings.js";

// `Resolved` lives beside the resolver that fills it in (run-settings.ts) and
// is re-exported here, where the report's shape is defined.
export type { Resolved } from "./run-settings.js";

/** Why a run with these flags would refuse to start. */
export type RunRefusalCode =
  | "task-not-found"
  | "prd-unreadable"
  | "not-actionable"
  | "claimed-elsewhere"
  | "blocked"
  | "tree-not-conformant"
  | "vendor-unset"
  | "vendor-cli-missing"
  | "provider-unsupported"
  | "model-vendor-mismatch"
  | "dirty-tree"
  | "git-in-progress"
  | "unsaved-unreadable"
  | "unsaved-repository"
  | "unsaved-no-git"
  | "unsaved-no-room";

/**
 * A condition worth showing before the run that does not stop it.
 *
 * `untrusted-repository` is the run's own. `no-test-command` says the run would
 * do its work and then stop at the full test gate. The `saved-*` codes come from the task's saved
 * `run` block — a value that could not be applied as written. They are
 * warnings rather than refusals because none of them stops the run, and they
 * are reported here rather than only on stderr because a run started from the
 * dashboard has no stderr anyone reads.
 */
export interface RunWarning {
  code: "untrusted-repository" | "planning-commit" | "policy-unsupported" | "no-test-command" | SettingWarningCode;
  message: string;
}

export interface RunRefusal {
  code: RunRefusalCode;
  message: string;
  /** What to do about it, when the run's own error carries advice. */
  hint?: string;
  /** tree-not-conformant only: whether `rex migrate-slugs` fixes it. */
  migratable?: boolean;
  /** dirty-tree, unsaved-unreadable, unsaved-repository: the files or folders it is about, when it is about some. */
  files?: readonly string[];
}

/** A per-run option the dashboard may send, and how it reaches the command line. */
export interface RunOption {
  /** Key in {@link RunResolution.resolved}. */
  key: keyof ResolvedSettings;
  /** The `hench run` / `ndx work` flag, without the leading `--`. */
  flag: string;
  /**
   * The flag that turns this option off for one run, without the leading
   * `--`. Only `boolean` options have one, and only those a task can save:
   * an option that nothing but the command line can set already reads "off"
   * from the flag's absence, so a negation would say nothing new.
   */
  negatedFlag?: string;
  type: "enum" | "boolean" | "integer" | "string";
  /** Allowed values, for `enum`. */
  values?: readonly string[];
  /** `task`: shapes the agent's work. `launch`: how the run starts. */
  scope: "task" | "launch";
  description: string;
}

export interface ResolvedSettings {
  vendor: Resolved<LLMVendor>;
  model: Resolved<string>;
  provider: Resolved<string>;
  permissionMode: Resolved<string | null>;
  review: Resolved<boolean>;
  /**
   * The review mode in force, so `--review` shows as `self` from `cli-flag`.
   * `review.value` says whether any review runs.
   */
  reviewMode: Resolved<string>;
  /** The pair reviewer; null when the executor has no CLI counterpart to pair with. */
  reviewVendor: Resolved<string | null>;
  /** Always the reviewer a review would use; `review.value` says whether one runs. `vendorDefault` is the vendor's built-in. */
  reviewModel: Resolved<string> & { vendorDefault: string };
  reviewOptional: Resolved<boolean>;
  skipTestGate: Resolved<boolean>;
  maxTurns: Resolved<number>;
  tokenBudget: Resolved<number>;
  fresh: Resolved<boolean>;
  allowDirty: Resolved<boolean>;
  keepUnsaved: Resolved<boolean>;
  requireUnblocked: Resolved<boolean>;
  resetDeferred: Resolved<boolean>;
}

export interface RunResolution {
  /** The selected task, or null when the id is not in the PRD. */
  task: {
    id: string;
    title: string;
    status: string;
    level: string;
    blockedBy: string[];
    claimedBy: { worktree: string; pid: number; expiresAt: string } | null;
  } | null;
  workspace: {
    root: string;
    branch: string | null;
    isAnchor?: boolean;
    dirty: boolean;
    /**
     * Repository-relative n-dx planning files the run would commit on their
     * own before starting; empty when there are none, when other files are
     * dirty too (then `dirty-tree` refuses, except under `--keep-unsaved`,
     * which commits them all the same) or under `--allow-dirty`.
     */
    planningCommit: string[];
  };
  /**
   * The task's `run` block as stored, once rex's validator has accepted it;
   * `null` when the task carries none or when the block was ignored (a
   * `saved-settings-ignored` warning says which). The dashboard reads this to
   * show what is saved, separately from what this run resolves to.
   */
  saved: RunSettings | null;
  resolved: ResolvedSettings;
  /**
   * The review setting that has no per-run flag: `hench.review.rounds`, set
   * with `ndx config`, with the key that supplied it. The mode and the pair
   * reviewer have flags and a saved form, so they sit in {@link resolved}.
   */
  review: {
    rounds: Resolved<number>;
  };
  /**
   * The experimental quick review step: `--quick-review` / `--no-quick-review`
   * over `hench.quickReview.enabled`, and `hench.quickReview.reviews`. Outside
   * {@link resolved} while a task cannot save it and the dashboard does not
   * edit it; the flags still reach {@link command}.
   */
  quickReview: {
    enabled: Resolved<boolean>;
    reviews: Resolved<number>;
  };
  /**
   * `llm.<vendor>.auth` (cli, api or auto) for the vendor this run uses, with
   * the key that supplied it (`built-in` for the `auto` default); null for a
   * vendor that takes no credential. No per-run flag, so it sits outside
   * {@link resolved}; a `provider` it rules out is a refusal.
   */
  auth: Resolved<string | null>;
  /**
   * `hench.escalation` as it bears on this task: its current failure streak,
   * and whether the run would be escalated — in which case {@link resolved}
   * already describes the escalated attempt (vendor, model, provider).
   */
  escalation: {
    enabled: boolean;
    failures: number;
    escalatedFailures: number;
    escalated: boolean;
    vendor?: string;
    model?: string;
    fromVendor?: string;
    reason?: string;
    /** Why an escalation that was due does not apply (an explicit model flag). */
    skipped?: string;
  };
  options: RunOption[];
  refusals: RunRefusal[];
  warnings: RunWarning[];
  /** The `ndx work` command line a run with these settings is. */
  command: string;
}

/**
 * Flags that change what a run does but are not settings the dashboard edits,
 * so they are not in {@link RUN_OPTIONS}. The command line still carries them:
 * dropping one prints a command that behaves differently (`--mine` scopes
 * `--reset-deferred` to the operator's own tasks).
 */
const PASSTHROUGH_FLAGS: ReadonlyArray<{ flag: string; type: "boolean" | "string" }> = [
  { flag: "mine", type: "boolean" },
  { flag: "priority", type: "string" },
  { flag: "context-file", type: "string" },
  { flag: "quick-review", type: "boolean" },
  { flag: "no-quick-review", type: "boolean" },
];

/**
 * Every per-run option, in command-line order. Values for `provider` are
 * narrowed to the active vendor's providers in the report.
 */
const RUN_OPTIONS: readonly RunOption[] = [
  { key: "model", flag: "model", type: "string", scope: "task", description: "Model the agent runs on, overriding hench.models and llm.* for this run." },
  { key: "provider", flag: "provider", type: "enum", values: ["cli", "api"], scope: "task", description: "Drive the vendor CLI or call its API directly." },
  { key: "permissionMode", flag: "permission-mode", type: "enum", values: PERMISSION_MODES, scope: "task", description: "Permission mode for the spawned Claude session (Claude only)." },
  { key: "review", flag: "review", negatedFlag: "no-review", type: "boolean", scope: "task", description: "Run the adversarial review pass after the task validates, before the commit (--no-review suppresses one the task saved)." },
  { key: "reviewMode", flag: "review-mode", type: "enum", values: ["off", "self", "pair"], scope: "task", description: "Who reviews: off, self (this vendor re-reads the work) or pair (another vendor reviews and the executor fixes). --review is self, --no-review is off." },
  { key: "reviewVendor", flag: "reviewer", type: "enum", values: ["claude", "codex"], scope: "task", description: "The pair reviewer's vendor; it must differ from the executor's (pair review only)." },
  { key: "reviewModel", flag: "review-model", type: "string", scope: "task", description: "Model the reviewer runs on (requires review)." },
  { key: "reviewOptional", flag: "review-optional", type: "boolean", scope: "task", description: "Downgrade the missing-review gate to a warning when the reviewer cannot start (requires review)." },
  { key: "skipTestGate", flag: "skip-test-gate", negatedFlag: "no-skip-test-gate", type: "boolean", scope: "task", description: "Skip the full test suite gate before the commit (--no-skip-test-gate forces it to run)." },
  { key: "maxTurns", flag: "max-turns", type: "integer", scope: "task", description: "Turn limit for the agent loop (API provider)." },
  { key: "tokenBudget", flag: "token-budget", type: "integer", scope: "task", description: "Token budget for the run; 0 means unlimited." },
  { key: "fresh", flag: "fresh", type: "boolean", scope: "launch", description: "Discard the cached orientation session so the run re-orients." },
  { key: "allowDirty", flag: "allow-dirty", type: "boolean", scope: "launch", description: "Start even though the working tree has uncommitted changes." },
  { key: "keepUnsaved", flag: "keep-unsaved", type: "boolean", scope: "launch", description: "Start over unsaved files and leave them alone: the run commits none of them, keeps a copy of them on this computer, and fails if one changed." },
  { key: "requireUnblocked", flag: "require-unblocked", type: "boolean", scope: "launch", description: "With --task: refuse to start the task while any of its blockers is not completed." },
  { key: "resetDeferred", flag: "reset-deferred", type: "boolean", scope: "launch", description: "Reset the task and what it is part of to pending before the run, when they are deferred or failing." },
];

/** Print the resolution as the only thing on stdout. */
export async function cmdResolve(dir: string, flags: Record<string, string>): Promise<void> {
  output(JSON.stringify(await resolveRun(dir, flags), null, 2));
}

/**
 * Resolve the run `hench run --task=<id> --auto [flags] <dir>` would be.
 *
 * @throws {CLIError} Without `--task`, or on flags a run would reject outright
 *   (an invalid `--permission-mode`, `--review-model` without `--review`, a
 *   non-numeric budget) — those are malformed requests, not refusals.
 */
export async function resolveRun(dir: string, flags: Record<string, string>): Promise<RunResolution> {
  const taskId = flags.task;
  if (!taskId || taskId === "true") {
    throw new CLIError(
      "--resolve requires --task=<id>.",
      "Resolve reports the settings of one task's run: ndx work --task=<id> --resolve .",
    );
  }

  // Flag parsing a run would throw on, before anything is read. The values are
  // the shared resolver's to compute; these calls exist for the throw, so a
  // malformed request fails as a bad request rather than as a refusal report.
  parseReviewOptions(flags);
  parseQuickReviewFlag(flags);
  parsePermissionModeFlag(flags);
  parseBudgetFlags(flags);

  const henchDir = resolveHenchPaths(dir).henchDir;
  const config = await loadConfig(henchDir, { onInvalid: "use-defaults", onWarning: (m) => warn(m) });
  const configured = await loadConfiguredHenchKeys(henchDir);
  const rexDir = resolveHenchRexDir(dir, config.rexDir);
  const baseLlmConfig = await loadLLMConfig(henchDir);
  const baseVendor = resolveLLMVendor(baseLlmConfig);
  const refusals: RunRefusal[] = [];
  const refuse = (code: RunRefusalCode, err: CLIError, extra: Partial<RunRefusal> = {}): void => {
    refusals.push({ code, message: err.message, ...(err.suggestion ? { hint: err.suggestion } : {}), ...extra });
  };

  // ── Task ────────────────────────────────────────────────────────────────
  // A PRD that cannot be parsed is a refusal the dashboard can show, not a crash
  // that leaves it with no JSON.
  // On a v2 tree `--task` takes a display id or alias, as a run does
  // (findV2Entry); the report and the claim check use the real id it names.
  let prdItems: PRDItem[] | null = null;
  let v2Tree: V2Tree | undefined;
  // A missing folder keeps its own hint: where the layout expects the PRD.
  const missingFolder = missingPrdFolderError(dir, rexDir);
  if (missingFolder) refuse("prd-unreadable", missingFolder);
  else try {
    const store = await resolveStore(rexDir);
    prdItems = (await store.loadDocument()).items;
    v2Tree = await loadV2Tree(store);
  } catch (err) {
    refuse(
      "prd-unreadable",
      new CLIError(
        `The PRD could not be read: ${err instanceof Error ? err.message : String(err)}`,
        "Fix or restore the corrupt file under .rex/, then try again.",
      ),
    );
  }
  // `--reset-deferred` returns deferred and failing tasks to pending before a
  // run selects (the operator's own under `--mine`): the one that runs and what
  // it is part of. Those are read as reset, as a dry run reads them: the
  // preview names the task the run would pick. The named item's own status is
  // checked by wouldBeReset.
  const claims = TaskClaims.forProject(dir, { readOnly: true });
  // A change with open tasks reports the task a run would pick, passing over
  // the ones other worktrees hold, as the run does.
  const foreign = v2Tree ? await claims.foreignClaims() : undefined;
  if (v2Tree && prdItems && flags["reset-deferred"] === "true") {
    const assignee = flags.mine === "true" ? await resolveActor(dir) : undefined;
    const reset = collectResettableTasks(prdItems, assignee, { ref: taskId, tree: v2Tree, foreign });
    if (reset.length > 0) v2Tree = readTreeAsReset(v2Tree, new Set(reset.map((t) => t.id)));
  }
  const entry = !prdItems ? null : v2Tree ? findV2Entry(v2Tree, prdItems, taskId, foreign) : findItem(prdItems, taskId);
  const unavailable = !entry && v2Tree ? changeTasksRefusal(v2Tree, taskId, foreign) : undefined;
  let task: RunResolution["task"] = null;
  if (!prdItems) {
    // Already refused above; there is no task to describe.
  } else if (unavailable) {
    refuse(unavailable.allClaimed ? "claimed-elsewhere" : "not-actionable", unavailable);
  } else if (!entry) {
    // On v2 a subtask or a container change exists but does not run on its own; say so, as the run does.
    const notRunnable = v2Tree ? notRunnableRefusal(v2Tree, prdItems, taskId) : undefined;
    if (notRunnable) refuse("not-actionable", new CLIError(notRunnable.message));
    else refuse("task-not-found", new CLIError(`Task not found: ${taskId}`, "Check the id with 'ndx status'."));
  } else {
    // On v2 a claim on an enclosing change refuses the task, as a run does.
    const enclosing = v2Tree ? await claims.heldByEnclosingChange(v2Tree, entry.item.id) : null;
    const claim = enclosing?.claim ?? (await claims.heldElsewhere(entry.item.id));
    task = {
      id: entry.item.id,
      title: entry.item.title,
      status: entry.item.status,
      level: entry.item.level,
      blockedBy: entry.item.blockedBy ?? [],
      claimedBy: claim ? { worktree: claim.worktreeRoot, pid: claim.pid, expiresAt: claim.expiresAt } : null,
    };
    const inbox = v2Tree ? inboxRefusal(v2Tree, taskId) : undefined;
    if (inbox) refuse("not-actionable", inbox);
    if (!(await wouldBeReset(entry.item, entry.parents, flags, dir))) {
      const notActionable = explicitTaskRefusal(entry.item);
      if (notActionable) refuse("not-actionable", notActionable);
    }
    // A ref naming a change runs one of its tasks; the change's status still gates it, as in a run.
    const named = v2Tree ? namedChangeEntry(v2Tree, prdItems, taskId, entry) : null;
    if (named && !(await wouldBeReset(named.item, named.parents, flags, dir))) {
      const changeNotActionable = explicitTaskRefusal(named.item);
      if (changeNotActionable) refuse("not-actionable", changeNotActionable);
    }
    if (flags["require-unblocked"] === "true") {
      const blocked = openBlockersRefusal(entry.item, prdItems, v2Tree);
      if (blocked) refuse("blocked", blocked);
    }
    if (claim) {
      const heldId = enclosing?.changeId ?? entry.item.id;
      const heldTitle = enclosing ? findItem(prdItems, heldId)?.item.title : entry.item.title;
      refuse("claimed-elsewhere", new TaskClaimedElsewhereError(heldId, claim, heldTitle));
    }
  }

  // ── Escalation ──────────────────────────────────────────
  // Whether this task's next attempt would be escalated (hench.escalation),
  // decided from the run history exactly as a run decides it. When it would,
  // everything below resolves for the escalation vendor, as the run does.
  const history = entry ? await listRuns(henchDir) : [];
  const decision = entry
    ? decideEscalation(entry.item.id, history, config.escalation, config.maxFailedAttempts)
    : undefined;
  const { plan, skipped } = decision
    ? planEscalation({ decision, flags, vendor: baseVendor, llmConfig: baseLlmConfig })
    : {};
  const llmConfig = plan?.llmConfig ?? baseLlmConfig;
  const vendor = plan?.vendor ?? baseVendor;
  const escalationInput = plan ? { escalation: plan.model ? { model: plan.model } : {} } : {};

  const treeRefusal = prdItems ? await readTreeConformanceRefusal(rexDir) : null;
  if (treeRefusal) {
    refusals.push({ code: "tree-not-conformant", message: treeRefusal.message, migratable: treeRefusal.migratable });
  }

  // ── Settings ────────────────────────────────────────────
  // Every per-task setting, from the same resolver the run itself calls — with
  // the selected task, so a saved `run` block is reported exactly as `ndx work`
  // would apply it. Repository trust is applied as a run applies it: while the
  // checkout's execution config is untrusted, bypassPermissions is lowered to
  // acceptEdits. A warning, not a refusal — the run still starts.
  const settings = resolveTaskRunSettings({
    flags,
    config,
    configuredHenchKeys: configured,
    llmConfig,
    vendor,
    autonomous: true,
    ...(entry ? { item: entry.item } : {}),
    ...escalationInput,
    clampPermissionMode: (mode) => applyRepoTrust(config, dir, mode).permissionMode,
  });


  // What each setting would be if the task had saved nothing. Resolved by the
  // same function with the item left out, rather than by reading config a
  // second way — so the "project default" the dashboard shows beside a saved
  // value is the value a run would really fall back to.
  const withoutSaved = entry
    ? resolveTaskRunSettings({
        flags,
        config,
        configuredHenchKeys: configured,
        llmConfig,
        vendor,
        autonomous: true,
        ...escalationInput,
        clampPermissionMode: (mode) => applyRepoTrust(config, dir, mode).permissionMode,
      })
    : undefined;

  /**
   * `setting` plus the project default behind it, when a saved value is what
   * won. Settings the task did not supply carry no fallback: there is nothing
   * for the saved block to fall back *from*.
   */
  // Generic over the whole entry rather than its value, so `reviewModel` keeps
  // its `vendorDefault` on the way through. The cast is the price of adding an
  // optional property to an open type parameter; the shape is exact.
  const withFallback = <R extends { value: unknown; source: string }>(
    setting: R,
    key: keyof TaskRunSettings,
  ): R => {
    if (!withoutSaved || !setting.source.startsWith("task.run")) return setting;
    const base = withoutSaved[key] as { value: unknown; source: string };
    return { ...setting, fallback: { value: base.value, source: base.source } } as R;
  };

  // ── Vendor and model ──────────────────────────────────
  if (!llmConfig.vendor) {
    refuse(
      "vendor-unset",
      new CLIError(
        "No LLM vendor configured for this project.",
        "Run 'ndx config llm.vendor claude' (or codex, google, local) to choose one.",
      ),
    );
  }
  const modelOverride = selectCliModelOverride(flags, vendor);
  if (settings.model.mismatch) refuse("model-vendor-mismatch", settings.model.mismatch);

  // ── Provider ──────────────────────────────────────────
  const keepUnsaved = flags["keep-unsaved"] === "true";
  // Every unsaved file must be readable, and a copy of it possible.
  const unsavedRefusal = keepUnsaved ? await keepUnsavedRefusal(dir) : undefined;
  if (unsavedRefusal) {
    const { code, message, files } = unsavedRefusal;
    refuse(code, new CLIError(message), files.length > 0 ? { files } : {});
  }
  const provider = settings.provider;
  const policyLimitations = codexGuardLimitations(vendor, provider.value,
    settings.reviewMode.value, settings.reviewVendor.value ?? undefined);
  if (provider.error) refuse("provider-unsupported", provider.error);
  if (!provider.error && !settings.model.mismatch && provider.value === "api" &&
      vendor === LLM_VENDOR.CODEX && !supportsOpenAiTurns(settings.model.value)) {
    const runs = taskRunsNewestFirst(entry?.item.id ?? taskId, history);
    const gateOnly = runs[0]?.completionHold?.outcome === "not-applied" &&
      decideGateOnlyRetry(runs, await readGateOnlyGitFacts(
        dir, gateOnlyProbeCommits(runs), keepUnsaved && !unsavedRefusal ? await recordUnsavedFiles(dir) : undefined,
      )).eligible;
    if (!gateOnly) {
      refuse("provider-unsupported", new CLIError(`OpenAI model "${settings.model.value}" has no verified agent-turn support.`));
    }
  }
  const reviewError = settings.review.value ? reviewProviderError(vendor, provider.value) : undefined;
  if (reviewError) refuse("provider-unsupported", reviewError);
  if (settings.reviewPairError) refuse("provider-unsupported", settings.reviewPairError);
  if (settings.quickReviewError) refuse("provider-unsupported", settings.quickReviewError);
  if (!provider.error && provider.value === "cli" && vendor !== LLM_VENDOR.GOOGLE && vendor !== LLM_VENDOR.LOCAL) {
    // Looks the binary up on disk / PATH; the CLI itself is never started.
    try {
      requireLLMCLI(vendor, resolveVendorCliPath(llmConfig));
    } catch (err) {
      if (!(err instanceof CLIError)) throw err;
      refuse("vendor-cli-missing", err);
    }
  }

  // ── Working tree ───────────────────────────────────────
  const origin = captureRunGitOrigin(dir);
  const root = origin.worktreeRoot ?? dir;
  const commonDir = getGitCommonDir(dir);
  // The run's pre-run gate, previewed: n-dx's own planning files alone are
  // committed and the run starts; anything else refuses, naming only those.
  // --keep-unsaved commits the planning files beside the others too.
  const dirtyLines = await excludeHenchRuntimeArtifacts(await (keepUnsaved && !unsavedRefusal ? listAllDirtyPaths : listDirtyPaths)(dir), dir);
  const dirty = dirtyLines.length > 0;
  const allowDirty = flags["allow-dirty"] === "true" || keepUnsaved;
  const split = await splitPlanningPaths(dirtyLines, dir);
  const planningCommit = keepUnsaved || (!allowDirty && split.other.length === 0) ? split.planning : [];
  const gitRefusal = keepUnsaved ? await gitOperationRefusal(dir) : undefined;
  if (gitRefusal) refuse("git-in-progress", new CLIError(gitRefusal));
  if (dirty && !allowDirty && split.other.length > 0) {
    const others = split.other.map(formatPorcelainPath);
    refuse(
      "dirty-tree",
      new CLIError(
        `Refusing to start an autonomous run with uncommitted changes in the working tree: ${others.join(", ")}.`,
        "Commit or stash them, or pass --allow-dirty to proceed anyway.",
      ),
      { files: others },
    );
  }

  // ── Launch-time flags ─────────────────────────────────────
  // Chosen per launch, so they are the report's own rather than the shared
  // resolver's: nothing may save them on a task.
  const { evaluation: trustEvaluation, config: trustedConfig } = applyRepoTrust(config, dir, undefined);
  const testCommandMissing = !settings.skipTestGate.value &&
    !(await findTestCommand({ projectDir: dir, henchDir, config: trustedConfig, base: getCurrentHead(dir) }));
  const warnings: RunWarning[] = [
    ...(policyLimitations ? [{ code: "policy-unsupported" as const, message: policyLimitations }] : []),
    ...(trustEvaluation.restricted
      ? [{
          code: "untrusted-repository" as const,
          message: formatTrustWarningForRun(trustEvaluation, provider.value).join("\n"),
        }]
      : []),
    ...(planningCommit.length > 0
      ? [{
          code: "planning-commit" as const,
          message:
            `The run first commits ${planningCommit.length} n-dx planning file(s) on their own ` +
            `(${PLANNING_COMMIT_SUBJECT}): ${planningCommit.join(", ")}`,
        }]
      : []),
    ...(testCommandMissing
      ? [{
          code: "no-test-command" as const,
          message:
            "n-dx could not find a command that runs this project's tests, so the build would do its work and then stop " +
            "before finishing. Set one with `ndx config hench.fullTestCommand \"npm test\"` (use your own command), or " +
            "start the build without the test step." +
            (trustedConfig.repositoryTestCommandsWithheld
              ? " A command set in the repository's own settings is not used until you trust it with `ndx trust accept`."
              : ""),
        }]
      : []),
    ...settings.warnings,
  ];
  const flagged = (flag: string): Resolved<boolean> =>
    flags[flag] === "true" ? { value: true, source: "cli-flag" } : { value: false, source: "built-in" };

  const resolved: ResolvedSettings = {
    vendor: { value: vendor, source: plan ? "hench.escalation.vendor" : llmConfig.vendor ? "llm.vendor" : "built-in" },
    model: withFallback({ value: settings.model.value, source: settings.model.source }, "model"),
    provider: withFallback({ value: provider.value, source: provider.source }, "provider"),
    // `dropped` is the resolver's signal to the caller that prints the warning,
    // not part of the report: every entry here is {value, source[, fallback]}.
    permissionMode: withFallback(
      { value: settings.permissionMode.value, source: settings.permissionMode.source },
      "permissionMode",
    ),
    review: withFallback(settings.review, "review"),
    reviewMode: withFallback(settings.reviewMode, "reviewMode"),
    reviewVendor: withFallback(settings.reviewVendor, "reviewVendor"),
    reviewModel: withFallback(settings.reviewModel, "reviewModel"),
    reviewOptional: withFallback(settings.reviewOptional, "reviewOptional"),
    skipTestGate: withFallback(settings.skipTestGate, "skipTestGate"),
    maxTurns: withFallback(settings.maxTurns, "maxTurns"),
    tokenBudget: withFallback(settings.tokenBudget, "tokenBudget"),
    fresh: flagged("fresh"),
    allowDirty: flagged("allow-dirty"),
    keepUnsaved: flagged("keep-unsaved"),
    requireUnblocked: flagged("require-unblocked"),
    resetDeferred: flagged("reset-deferred"),
  };

  return {
    task,
    workspace: {
      root,
      branch: origin.branch ?? null,
      ...(commonDir ? { isAnchor: dirname(commonDir) === root } : {}),
      dirty,
      planningCommit,
    },
    saved: settings.saved ?? null,
    resolved,
    review: { rounds: settings.reviewRounds },
    quickReview: { enabled: settings.quickReview, reviews: settings.quickReviews },
    auth: settings.auth,
    escalation: {
      enabled: config.escalation?.enabled === true,
      failures: decision?.failures ?? 0,
      escalatedFailures: decision?.escalatedFailures ?? 0,
      escalated: plan !== undefined,
      ...(plan
        ? { vendor: plan.vendor, model: settings.model.value, fromVendor: plan.fromVendor, reason: plan.reason }
        : {}),
      ...(skipped ? { skipped } : {}),
    },
    options: RUN_OPTIONS.map((option) =>
      option.key === "provider" ? { ...option, values: VENDOR_PROVIDERS[vendor] } : { ...option },
    ),
    refusals,
    warnings,
    command: formatRunCommand(taskId, dir, flags, modelOverride.value),
  };
}

/**
 * Whether `--reset-deferred` would return this deferred task to pending before
 * the run selects it — scoped to the operator's own items under `--mine`, as
 * the reset is.
 */
async function wouldBeReset(
  item: PRDItem,
  parents: PRDItem[],
  flags: Record<string, string>,
  dir: string,
): Promise<boolean> {
  if (flags["reset-deferred"] !== "true" || item.status !== "deferred") return false;
  if (flags.mine !== "true") return true;
  return matchesAssignee(item, parents, await resolveActor(dir));
}

/**
 * Quote a command-line word only when it needs it: single quotes for a POSIX
 * shell, double quotes on win32 (cmd.exe and PowerShell do not read single
 * quotes as quoting). A backslash is a path separator on win32, an escape in
 * POSIX. `~` is plain on win32 (8.3 short paths such as `RUNNER~1`) but is
 * tilde expansion in POSIX, so it stays quoted there.
 *
 * Inside win32 double quotes a backslash is literal except when it precedes a
 * `"` or the closing quote (the MSVC argv rules every Node program decodes
 * with), so those runs are doubled: `C:\My Repo\` prints as `"C:\My Repo\\"`,
 * not `"C:\My Repo\"`, whose `\"` would be read as an escaped quote.
 */
export function shellWord(word: string, platform: NodeJS.Platform = process.platform): string {
  const win = platform === "win32";
  if (win ? /^[\w@%+=:,./\\~-]+$/.test(word) : /^[\w@%+=:,./-]+$/.test(word)) return word;
  if (win) return `"${word.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
  return `'${word.replace(/'/g, `'\\''`)}'`;
}

/**
 * The `ndx work` command a run with these settings is: the task, `--auto`,
 * then each run option the flags carry in {@link RUN_OPTIONS} order, then the
 * {@link PASSTHROUGH_FLAGS}. A model
 * given as `--<vendor>-model` is written as `--model`, which it is equivalent
 * to and which outranks it.
 *
 * Built from `flags` alone, deliberately: a task's saved `run` settings apply
 * to the run but must not be written into the command, because the command is
 * meant to be the operator's own line — copy it, run it, and the task's saved
 * settings apply again by themselves. Writing them in would also freeze them,
 * so a command copied today would stop matching the task the moment its saved
 * block changed. A flag that happens to equal the saved value is still printed:
 * it was typed.
 */
function formatRunCommand(
  taskId: string,
  dir: string,
  flags: Record<string, string>,
  model: string | undefined,
): string {
  const words = ["ndx", "work", `--task=${shellWord(taskId)}`, "--auto"];
  for (const option of RUN_OPTIONS) {
    const value = option.key === "model" ? model : flags[option.flag];
    if (value === undefined) continue;
    if (option.type === "boolean") {
      if (value === "true") words.push(`--${option.flag}`);
    } else {
      words.push(`--${option.flag}=${shellWord(value)}`);
    }
  }
  // The negations are flags in their own right rather than values of the
  // options above, so they are read from the command line directly.
  for (const option of RUN_OPTIONS) {
    if (option.negatedFlag && flags[option.negatedFlag] === "true") {
      words.push(`--${option.negatedFlag}`);
    }
  }
  for (const { flag, type } of PASSTHROUGH_FLAGS) {
    const value = flags[flag];
    if (value === undefined) continue;
    if (type === "boolean") {
      if (value === "true") words.push(`--${flag}`);
    } else {
      words.push(`--${flag}=${shellWord(value)}`);
    }
  }
  words.push(shellWord(dir));
  return words.join(" ");
}
