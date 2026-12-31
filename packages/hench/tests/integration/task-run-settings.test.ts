/**
 * `ndx work` honours the run settings a task saved on itself.
 *
 * The settings live on the PRD item (`run:` in its front matter, written by the
 * rex MCP tools, `rex update --run` and the dashboard) and are resolved **per
 * task, after selection** — so a `--loop` or `--iterations` run applies each
 * task's own model, provider, budgets and gates, while an explicit CLI flag
 * applies to every task in the loop.
 *
 * Pinned here:
 *  - precedence, per setting: CLI flag > task `run` > `hench.*` > `llm.*` > default
 *  - a saved block that cannot be honoured never wedges a run: an incompatible
 *    model and a malformed block each warn and fall back
 *  - the run record tells the truth about which model ran: `weight` is the tier
 *    of the model actually sent (not the tier `agent.execute` routes to), and
 *    `modelSource` names the setting that chose it
 *  - `--resolve` reports the same resolution, from the same function
 *
 * @see packages/hench/src/cli/commands/run-settings.ts — the shared resolver
 * @see packages/rex/src/schema/v1.ts — `RunSettings`, and the precedence it declares
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NEWEST_MODELS, REVIEW_MODELS, TIER_MODELS, resolveModel } from "@n-dx/llm-client";
import type { LLMConfig, LLMVendor } from "@n-dx/llm-client";
import { resolveTaskRunSettings, weightOfModel } from "../../src/cli/commands/run-settings.js";
import type { TaskRunSettings } from "../../src/cli/commands/run-settings.js";
import { resolveRun } from "../../src/cli/commands/run-resolve.js";
import { DEFAULT_HENCH_CONFIG } from "../../src/schema/index.js";
import type { HenchConfig } from "../../src/schema/index.js";
import type { PRDItem } from "../../src/prd/rex-gateway.js";
import { resolveStore } from "../../src/prd/rex-gateway.js";
import { cleanupProjectDir, commitGitFixtureBaseline, setupProjectDir } from "../helpers/index.js";

// ---------------------------------------------------------------------------
// The resolver
// ---------------------------------------------------------------------------

/** A task carrying `run`, as the store would hand it to the resolver. */
function task(run: unknown, title = "Saved task"): Pick<PRDItem, "id" | "title" | "run"> {
  return { id: "t-1", title, run: run as PRDItem["run"] };
}

function resolveFor(
  options: {
    flags?: Record<string, string>;
    config?: Partial<HenchConfig>;
    llm?: LLMConfig;
    vendor?: LLMVendor;
    item?: Pick<PRDItem, "id" | "title" | "run">;
    autonomous?: boolean;
    contextFileText?: string;
  } = {},
): TaskRunSettings {
  return resolveTaskRunSettings({
    flags: options.flags ?? {},
    config: { ...DEFAULT_HENCH_CONFIG(), ...options.config } as HenchConfig,
    configuredHenchKeys: new Set(Object.keys(options.config ?? {})),
    llmConfig: options.llm ?? { vendor: "claude" },
    vendor: options.vendor ?? "claude",
    autonomous: options.autonomous ?? true,
    ...(options.item ? { item: options.item } : {}),
    ...(options.contextFileText !== undefined ? { contextFileText: options.contextFileText } : {}),
  });
}

describe("precedence: CLI flag > task run > hench.* > llm.* > default", () => {
  it("takes the model from the task's vendor pin when no flag overrides it", () => {
    const r = resolveFor({ item: task({ models: { claude: TIER_MODELS.claude.heavy } }) });

    expect(r.model).toMatchObject({
      value: TIER_MODELS.claude.heavy,
      source: "task.run.models",
      weight: "heavy",
    });
  });

  it("resolves a saved tier per vendor, through the project's own llm.tiers override", () => {
    const plain = resolveFor({ item: task({ tier: "light" }) });
    expect(plain.model).toMatchObject({ value: TIER_MODELS.claude.light, source: "task.run.tier", weight: "light" });

    const overridden = resolveFor({
      item: task({ tier: "light" }),
      llm: { vendor: "claude", tiers: { claude: { light: TIER_MODELS.claude.standard } } },
    });
    expect(overridden.model.value).toBe(TIER_MODELS.claude.standard);
    expect(overridden.model.source).toBe("task.run.tier");
  });

  it("prefers an exact vendor pin over the saved tier", () => {
    const r = resolveFor({ item: task({ tier: "light", models: { claude: TIER_MODELS.claude.heavy } }) });

    expect(r.model.value).toBe(TIER_MODELS.claude.heavy);
  });

  it("normalizes a saved pin with the active vendor's own rules, not Claude's alone", () => {
    // A Claude alias expands, as it always did …
    expect(resolveFor({ item: task({ models: { claude: "opus" } }) }).model.value).toBe(
      resolveModel("opus"),
    );
    // Codex IDs remain literal; availability depends on authentication.
    const codex = resolveFor({
      vendor: "codex",
      llm: { vendor: "codex" },
      item: task({ models: { codex: "gpt-5.4" } }),
    });
    expect(codex.model).toMatchObject({ value: "gpt-5.4", source: "task.run.models" });
    expect(codex.warnings).toEqual([]);
  });

  it("preserves an older pin and reports a custom weight", () => {
    // The weight follows the model that will actually run, not the id typed.
    const light = resolveFor({
      vendor: "codex",
      llm: { vendor: "codex" },
      item: task({ models: { codex: "gpt-5.4-mini" } }),
    });

    expect(light.model.value).toBe("gpt-5.4-mini");
    expect(light.model.weight).toBe("custom");
  });

  it("judges vendor compatibility on the normalized id, not the one that was typed", () => {
    // A Claude model saved under `codex` is still refused — normalization is
    // not a way for an incompatible pin to slip through.
    const r = resolveFor({
      vendor: "codex",
      llm: { vendor: "codex" },
      item: task({ models: { codex: TIER_MODELS.claude.heavy } }, "Claude pin under codex"),
    });

    expect(r.model.source).not.toBe("task.run.models");
    expect(r.warnings.map((w) => w.code)).toEqual(["saved-model-incompatible"]);
    expect(r.warnings[0].message).toContain(TIER_MODELS.claude.heavy);
  });

  it("resolves the same saved tier to the vendor the run is actually on", () => {
    const r = resolveFor({
      item: task({ tier: "heavy", models: { claude: TIER_MODELS.claude.heavy } }),
      vendor: "codex",
      llm: { vendor: "codex" },
    });

    // The claude pin does not apply on codex; the portable tier does.
    expect(r.model).toMatchObject({ value: TIER_MODELS.codex.heavy, source: "task.run.tier" });
  });

  it("lets an explicit --model outrank every saved model", () => {
    const r = resolveFor({
      flags: { model: TIER_MODELS.claude.light },
      item: task({ tier: "heavy", models: { claude: TIER_MODELS.claude.heavy } }),
    });

    expect(r.model).toMatchObject({ value: TIER_MODELS.claude.light, source: "cli-flag", weight: "light" });
  });

  it("puts the saved model above hench.models and llm.*", () => {
    const r = resolveFor({
      item: task({ models: { claude: TIER_MODELS.claude.light } }),
      config: { models: { claude: TIER_MODELS.claude.heavy } },
      llm: { vendor: "claude", model: TIER_MODELS.claude.standard },
    });

    expect(r.model.value).toBe(TIER_MODELS.claude.light);
  });

  it("falls back to hench.models when the task saves no model", () => {
    const r = resolveFor({
      item: task({ review: true }),
      config: { models: { claude: TIER_MODELS.claude.light } },
    });

    expect(r.model).toMatchObject({ value: TIER_MODELS.claude.light, source: "hench.models.claude" });
  });

  it("carries provider, permission mode, budgets and gates off the saved block when they tighten", () => {
    const r = resolveFor({
      config: { skipFullTestGate: true },
      item: task({
        provider: "api",
        permissionMode: "default",
        maxTurns: 7,
        tokenBudget: 1234,
        skipTestGate: false,
      }),
    });

    expect(r.provider).toMatchObject({ value: "api", source: "task.run" });
    expect(r.permissionMode).toMatchObject({ value: "default", source: "task.run" });
    expect(r.maxTurns).toEqual({ value: 7, source: "task.run" });
    expect(r.tokenBudget).toEqual({ value: 1234, source: "task.run" });
    expect(r.skipTestGate).toEqual({ value: false, source: "task.run" });
    expect(r.warnings).toEqual([]);
  });

  it("lets a CLI flag outrank each of them", () => {
    const r = resolveFor({
      flags: { provider: "cli", "permission-mode": "acceptEdits", "max-turns": "3", "token-budget": "9" },
      item: task({ provider: "api", permissionMode: "bypassPermissions", maxTurns: 7, tokenBudget: 1234 }),
    });

    expect(r.provider.source).toBe("cli-flag");
    expect(r.permissionMode).toEqual({ value: "acceptEdits", source: "cli-flag" });
    expect(r.maxTurns).toEqual({ value: 3, source: "cli-flag" });
    expect(r.tokenBudget).toEqual({ value: 9, source: "cli-flag" });
  });

  it("re-enables a test gate hench config skips, because saved false means false", () => {
    const skipped = resolveFor({ config: { skipFullTestGate: true } });
    expect(skipped.skipTestGate).toEqual({ value: true, source: "hench.skipFullTestGate" });

    const restored = resolveFor({ config: { skipFullTestGate: true }, item: task({ skipTestGate: false }) });
    expect(restored.skipTestGate).toEqual({ value: false, source: "task.run" });

    // The flag has no negative form, so it can only ever turn the gate off.
    const flagged = resolveFor({
      flags: { "skip-test-gate": "true" },
      config: { skipFullTestGate: true },
      item: task({ skipTestGate: false }),
    });
    expect(flagged.skipTestGate).toEqual({ value: true, source: "cli-flag" });
  });

  it("turns the review pass on from the saved block, with its own reviewer", () => {
    const r = resolveFor({
      item: task({ review: true, reviewTier: "light", reviewOptional: true }),
    });

    expect(r.review).toEqual({ value: true, source: "task.run" });
    expect(r.reviewModel).toMatchObject({ value: TIER_MODELS.claude.light, source: "task.run.reviewTier" });
    expect(r.reviewOptional).toEqual({ value: true, source: "task.run" });
  });

  it("prefers an exact saved reviewer pin over the saved review tier", () => {
    const r = resolveFor({
      item: task({ review: true, reviewTier: "light", reviewModels: { claude: TIER_MODELS.claude.heavy } }),
    });

    expect(r.reviewModel).toMatchObject({
      value: TIER_MODELS.claude.heavy,
      source: "task.run.reviewModels",
      vendorDefault: REVIEW_MODELS.claude,
    });
  });

  it("delivers saved context notes the way --context-file does, and lets the flag replace them", () => {
    const saved = resolveFor({ item: task({ contextNotes: "mind the lock" }) });
    expect(saved.contextNotes).toEqual({ value: "mind the lock", source: "task.run" });

    const flagged = resolveFor({ item: task({ contextNotes: "mind the lock" }), contextFileText: "from the file" });
    expect(flagged.contextNotes).toEqual({ value: "from the file", source: "cli-flag" });
  });
});

describe("a saved block can only tighten the run's execution posture", () => {
  // The PRD is repository content and the agent can write it through the rex
  // MCP tools, so a saved value that would widen the operator's own is
  // ignored with a warning, and the operator's value is reported as the source.
  const widenings = (r: TaskRunSettings) => r.warnings.filter((w) => w.code === "saved-setting-widens");

  it("never carries bypassPermissions off a saved block: rex's validator refuses it, so the block is ignored whole", () => {
    const r = resolveFor({ item: task({ permissionMode: "bypassPermissions" }) });
    expect(r.permissionMode).toMatchObject({ value: "acceptEdits", source: "autonomous-default" });
    expect(r.warnings.map((w) => w.code)).toEqual(["saved-settings-ignored"]);
    expect(r.warnings[0].message).toContain("bypassPermissions");
  });

  it("never raises permissionMode above the autonomous default", () => {
    // acceptEdits is the autonomous default, so a saved acceptEdits changes
    // nothing — and with hench.permissionMode at default it would widen.
    const equal = resolveFor({ item: task({ permissionMode: "acceptEdits" }) });
    expect(equal.permissionMode).toMatchObject({ value: "acceptEdits", source: "autonomous-default" });
    expect(widenings(equal)).toEqual([]);

    const raised = resolveFor({ config: { permissionMode: "default" }, item: task({ permissionMode: "acceptEdits" }) });
    expect(raised.permissionMode).toMatchObject({ value: "default", source: "hench.permissionMode" });
    expect(widenings(raised)).toHaveLength(1);
    expect(widenings(raised)[0].message).toContain('permissionMode "acceptEdits"');
    expect(widenings(raised)[0].message).toContain("hench.permissionMode");
  });

  it("lowers permissionMode below hench.permissionMode and the autonomous default", () => {
    const belowConfig = resolveFor({ config: { permissionMode: "acceptEdits" }, item: task({ permissionMode: "default" }) });
    expect(belowConfig.permissionMode).toMatchObject({ value: "default", source: "task.run" });
    expect(widenings(belowConfig)).toEqual([]);

    const belowDefault = resolveFor({ item: task({ permissionMode: "default" }) });
    expect(belowDefault.permissionMode).toMatchObject({ value: "default", source: "task.run" });
    expect(widenings(belowDefault)).toEqual([]);
  });

  it("treats the Claude CLI's own default as the ceiling on an attended run", () => {
    const r = resolveFor({ autonomous: false, item: task({ permissionMode: "acceptEdits" }) });
    expect(r.permissionMode).toMatchObject({ value: null, source: "built-in" });
    expect(widenings(r)).toHaveLength(1);
    expect(widenings(r)[0].message).toContain('"default" from built-in');
  });

  it("says nothing about a widening permission mode on a vendor that has none", () => {
    const r = resolveFor({ vendor: "codex", item: task({ permissionMode: "bypassPermissions" }) });
    expect(r.permissionMode.value).toBeNull();
    expect(widenings(r)).toEqual([]);
  });

  it("never turns a test gate off that the operator has on", () => {
    const r = resolveFor({ item: task({ skipTestGate: true }) });
    expect(r.skipTestGate).toEqual({ value: false, source: "built-in" });
    expect(widenings(r)).toHaveLength(1);
    expect(widenings(r)[0].message).toContain("skipTestGate");

    const configured = resolveFor({ config: { skipFullTestGate: false }, item: task({ skipTestGate: true }) });
    expect(configured.skipTestGate).toEqual({ value: false, source: "hench.skipFullTestGate" });
  });

  it("never lifts maxTurns above the operator's cap", () => {
    const r = resolveFor({ config: { maxTurns: 10 }, item: task({ maxTurns: 40 }) });
    expect(r.maxTurns).toEqual({ value: 10, source: "hench.maxTurns" });
    expect(widenings(r)[0].message).toContain("maxTurns 40");

    expect(resolveFor({ config: { maxTurns: 10 }, item: task({ maxTurns: 3 }) }).maxTurns).toEqual({ value: 3, source: "task.run" });
    expect(resolveFor({ config: { maxTurns: 10 }, item: task({ maxTurns: 10 }) }).maxTurns).toEqual({ value: 10, source: "hench.maxTurns" });
  });

  it("never lifts tokenBudget above the operator's cap, and a saved 0 never replaces one", () => {
    // 0 is unlimited, so it is the widest value: a cap tightens it, nothing loosens a cap to it.
    expect(resolveFor({ item: task({ tokenBudget: 5000 }) }).tokenBudget).toEqual({ value: 5000, source: "task.run" });

    const unlimited = resolveFor({ config: { tokenBudget: 5000 }, item: task({ tokenBudget: 0 }) });
    expect(unlimited.tokenBudget).toEqual({ value: 5000, source: "hench.tokenBudget" });
    expect(widenings(unlimited)[0].message).toContain("tokenBudget 0");

    const higher = resolveFor({ config: { tokenBudget: 5000 }, item: task({ tokenBudget: 9000 }) });
    expect(higher.tokenBudget).toEqual({ value: 5000, source: "hench.tokenBudget" });
    expect(resolveFor({ config: { tokenBudget: 5000 }, item: task({ tokenBudget: 100 }) }).tokenBudget).toEqual({ value: 100, source: "task.run" });
  });

  it("takes the USD spend caps from the operator's config only — a saved block cannot raise them", () => {
    const configured = resolveFor({ config: { maxCostUsdPerRun: 5, maxCostUsdPerDay: 40 } });
    expect(configured.maxCostUsdPerRun).toEqual({ value: 5, source: "hench.maxCostUsdPerRun" });
    expect(configured.maxCostUsdPerDay).toEqual({ value: 40, source: "hench.maxCostUsdPerDay" });

    // Unset means unlimited.
    expect(resolveFor().maxCostUsdPerRun).toEqual({ value: 0, source: "built-in" });

    // rex's run-block schema has no spend-cap key: a block naming one is
    // rejected whole, so the operator's caps stand and nothing else from the
    // block applies either.
    const raised = resolveFor({
      config: { maxCostUsdPerRun: 5, maxCostUsdPerDay: 40 },
      item: task({ maxTurns: 3, maxCostUsdPerRun: 500, maxCostUsdPerDay: 0 }),
    });
    expect(raised.maxCostUsdPerRun).toEqual({ value: 5, source: "hench.maxCostUsdPerRun" });
    expect(raised.maxCostUsdPerDay).toEqual({ value: 40, source: "hench.maxCostUsdPerDay" });
    expect(raised.saved).toBeUndefined();
    expect(raised.warnings.map((w) => w.code)).toContain("saved-settings-ignored");
  });

  it("still lets a saved provider choose the loop — that is not a widening", () => {
    const r = resolveFor({ item: task({ provider: "api" }) });
    expect(r.provider).toMatchObject({ value: "api", source: "task.run" });
    expect(widenings(r)).toEqual([]);
  });

  it("lets an explicit flag stand either way: it is the operator's instruction for this run", () => {
    const r = resolveFor({
      flags: { "permission-mode": "bypassPermissions", "max-turns": "100", "token-budget": "0", "skip-test-gate": "true" },
      item: task({ permissionMode: "default", maxTurns: 3, tokenBudget: 10, skipTestGate: false }),
    });
    expect(r.permissionMode).toMatchObject({ value: "bypassPermissions", source: "cli-flag" });
    expect(r.maxTurns).toEqual({ value: 100, source: "cli-flag" });
    expect(r.tokenBudget).toEqual({ value: 0, source: "cli-flag" });
    expect(r.skipTestGate).toEqual({ value: true, source: "cli-flag" });
    expect(widenings(r)).toEqual([]);
  });
});

describe("--no-review and --no-skip-test-gate turn a saved setting off for one run", () => {
  it("suppresses a review the task saved, as a cli-flag false", () => {
    const saved = resolveFor({ item: task({ review: true }) });
    expect(saved.review).toEqual({ value: true, source: "task.run" });

    const off = resolveFor({ flags: { "no-review": "true" }, item: task({ review: true }) });
    expect(off.review).toEqual({ value: false, source: "cli-flag" });
  });

  it("takes the saved reviewOptional with it \u2014 there is no reviewer left to relax", () => {
    const off = resolveFor({
      flags: { "no-review": "true" },
      item: task({ review: true, reviewOptional: true }),
    });

    expect(off.review.value).toBe(false);
    expect(off.reviewOptional).toEqual({ value: false, source: "cli-flag" });
  });

  it("runs the gate the task asked to skip, as a cli-flag false", () => {
    // A saved skip only takes effect where the project already skips (it
    // cannot turn a gate off the operator has on); the flag outranks it.
    const saved = resolveFor({ config: { skipFullTestGate: true }, item: task({ skipTestGate: true }) });
    expect(saved.skipTestGate).toEqual({ value: true, source: "hench.skipFullTestGate" });

    const off = resolveFor({
      flags: { "no-skip-test-gate": "true" },
      config: { skipFullTestGate: true },
      item: task({ skipTestGate: true }),
    });
    expect(off.skipTestGate).toEqual({ value: false, source: "cli-flag" });
  });

  it("runs the gate hench config skips, too", () => {
    const off = resolveFor({
      flags: { "no-skip-test-gate": "true" },
      config: { skipFullTestGate: true },
    });

    expect(off.skipTestGate).toEqual({ value: false, source: "cli-flag" });
  });

  it("refuses a flag and its negation together", () => {
    expect(() => resolveFor({ flags: { review: "true", "no-review": "true" } })).toThrow(/--review and --no-review/);
    expect(() =>
      resolveFor({ flags: { "skip-test-gate": "true", "no-skip-test-gate": "true" } }),
    ).toThrow(/--skip-test-gate and --no-skip-test-gate/);
  });

  it("refuses the review companions alongside --no-review", () => {
    expect(() =>
      resolveFor({ flags: { "no-review": "true", "review-model": "claude-opus-5-5" } }),
    ).toThrow(/--review-model was passed with --no-review/);
    expect(() =>
      resolveFor({ flags: { "no-review": "true", "review-optional": "true" } }),
    ).toThrow(/--review-optional was passed with --no-review/);
  });

  it("leaves a saved setting alone when neither flag is passed", () => {
    const r = resolveFor({ config: { skipFullTestGate: true }, item: task({ review: true, skipTestGate: false }) });

    expect(r.review.source).toBe("task.run");
    expect(r.skipTestGate).toEqual({ value: false, source: "task.run" });
  });
});

describe("a saved block that cannot be honoured never wedges a run", () => {
  it("skips a model the active vendor cannot run, warns naming the task, and carries on down the chain", () => {
    const r = resolveFor({
      vendor: "claude",
      item: task({ models: { claude: "gpt-5.6-terra" } }, "Mispinned task"),
    });

    expect(r.model.value).toBe(NEWEST_MODELS.claude);
    expect(r.model.source).toBe("vendor-default");
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0].code).toBe("saved-model-incompatible");
    expect(r.warnings[0].message).toContain("Mispinned task");
    expect(r.warnings[0].message).toContain("gpt-5.6-terra");
  });

  it("still honours the saved tier when the saved exact pin is incompatible", () => {
    const r = resolveFor({
      item: task({ tier: "light", models: { claude: "gpt-5.6-terra" } }),
    });

    expect(r.model).toMatchObject({ value: TIER_MODELS.claude.light, source: "task.run.tier" });
    expect(r.warnings).toHaveLength(1);
  });

  it("ignores a malformed block whole, with one warning, and resolves as if it were absent", () => {
    const r = resolveFor({
      config: { maxTurns: 11 },
      item: task({ tier: "free", maxTurns: 7 }, "Hand-edited task"),
    });

    expect(r.model.source).toBe("vendor-default");
    expect(r.maxTurns).toEqual({ value: 11, source: "hench.maxTurns" });
    expect(r.saved).toBeUndefined();
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0].code).toBe("saved-settings-ignored");
    expect(r.warnings[0].message).toContain("Hand-edited task");
  });

  it("treats an empty block as no block at all", () => {
    const r = resolveFor({ item: task({}) });

    expect(r.saved).toBeUndefined();
    expect(r.warnings).toEqual([]);
  });

  it("honours a saved direct API provider for Codex", () => {
    const r = resolveFor({
      vendor: "codex", llm: { vendor: "codex", codex: { auth: "api", api_key: "fixture" } },
      item: task({ provider: "api" }, "API task"),
    });
    expect(r.provider).toMatchObject({ value: "api", source: "task.run" });
    expect(r.provider.error).toBeUndefined();
    expect(r.warnings).toEqual([]);
  });

  it("still switches a saved provider the vendor can only serve the other way, with no warning", () => {
    // `cli` on google is not a refusal: there is no CLI binary, so the run
    // switches to the api provider, which is what it has always done.
    const r = resolveFor({
      vendor: "google",
      llm: { vendor: "google" },
      item: task({ provider: "cli" }),
    });

    expect(r.provider.value).toBe("api");
    expect(r.warnings).toEqual([]);
  });

  it("drops a saved review the resolved provider cannot run, instead of refusing", () => {
    // google resolves to the api provider, which cannot spawn a reviewer. The
    // task asked for an addition, not a precondition.
    const r = resolveFor({
      vendor: "google",
      llm: { vendor: "google" },
      item: task({ review: true }, "Review-on-google"),
    });

    expect(r.review).toEqual({ value: false, source: "vendor-unsupported" });
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0].code).toBe("saved-review-unsupported");
    expect(r.warnings[0].message).toContain("Review-on-google");
  });

  it("lets --review outrank a saved provider that would make the review impossible", () => {
    // The flag is an operator-typed gate that refuses rather than no-ops, so
    // the saved provider loses — and loses with a warning, not a throw.
    const r = resolveFor({
      flags: { review: "true" },
      item: task({ provider: "api" }, "Api-and-review"),
    });

    expect(r.provider.value).toBe("cli");
    expect(r.review).toEqual({ value: true, source: "cli-flag" });
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0].code).toBe("saved-provider-overridden");
    expect(r.warnings[0].message).toContain("Api-and-review");
  });

  it("says so when a saved permission mode cannot apply to the active vendor", () => {
    // "default" tightens the autonomous default, so the saved mode would have
    // won on Claude; on codex there is nothing for it to apply to.
    const r = resolveFor({
      vendor: "codex",
      llm: { vendor: "codex" },
      item: task({ permissionMode: "default" }, "Mode-on-codex"),
    });

    expect(r.permissionMode.value).toBeNull();
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0].code).toBe("saved-permission-mode-dropped");
    expect(r.warnings[0].message).toContain("Mode-on-codex");
  });

  it("falls through a saved tier on local, which has no catalog to resolve it against", () => {
    const r = resolveFor({
      vendor: "local",
      llm: { vendor: "local", local: { model: "qwen-local" } },
      item: task({ tier: "heavy" }),
    });

    expect(r.model.value).toBe("qwen-local");
    expect(r.model.source).not.toBe("task.run.tier");
  });
});

// ---------------------------------------------------------------------------
// The run record's weight
// ---------------------------------------------------------------------------

describe("weight is the tier of the model that actually ran", () => {
  const llm: LLMConfig = { vendor: "claude" };

  it("records the routed tier for a model the llm.* chain picked", () => {
    expect(
      weightOfModel({
        vendor: "claude",
        model: NEWEST_MODELS.claude,
        llmConfig: llm,
        routedTier: "standard",
        fromRouteChain: true,
      }),
    ).toBe("standard");
  });

  it("reverse-maps an overridden model rather than reporting the route's tier", () => {
    expect(
      weightOfModel({
        vendor: "claude",
        model: TIER_MODELS.claude.light,
        llmConfig: llm,
        routedTier: "standard",
        fromRouteChain: false,
      }),
    ).toBe("light");
  });

  it("prefers the routed tier when several tiers name the same model, else the heaviest", () => {
    // Both standard and heavy resolve to the same model here.
    const tied: LLMConfig = {
      vendor: "claude",
      tiers: { claude: { standard: TIER_MODELS.claude.heavy, heavy: TIER_MODELS.claude.heavy } },
    };
    const shared = { vendor: "claude" as const, model: TIER_MODELS.claude.heavy, llmConfig: tied, fromRouteChain: false };

    expect(weightOfModel({ ...shared, routedTier: "standard" })).toBe("standard");
    expect(weightOfModel({ ...shared, routedTier: "light" })).toBe("heavy");
  });

  it("records a model in no tier as custom rather than filing it under standard", () => {
    expect(
      weightOfModel({
        vendor: "claude",
        model: "claude-3-5-haiku-20241022",
        llmConfig: llm,
        routedTier: "standard",
        fromRouteChain: false,
      }),
    ).toBe("custom");
  });

  it("gives an explicit heavy-tier --model the heavy weight, not the routed standard", () => {
    const r = resolveFor({ flags: { model: TIER_MODELS.claude.heavy } });

    expect(r.model.weight).toBe("heavy");
    expect(r.model.source).toBe("cli-flag");
  });
});

// ---------------------------------------------------------------------------
// `--resolve` reports the same resolution
// ---------------------------------------------------------------------------

const DOC = {
  schema: "rex/v1",
  title: "Saved settings",
  items: [
    {
      id: "epic-1",
      title: "Epic",
      level: "epic" as const,
      status: "pending" as const,
      children: [
        {
          id: "t-saved",
          title: "Task with saved settings",
          level: "task" as const,
          status: "pending" as const,
          run: { models: { claude: TIER_MODELS.claude.heavy }, maxTurns: 12, review: true },
        },
        { id: "t-plain", title: "Task with none", level: "task" as const, status: "pending" as const },
        {
          id: "t-broken",
          title: "Task with a hand-edited block",
          level: "task" as const,
          status: "pending" as const,
          // `tier: "free"` is not one of the portable tiers, so rex's validator
          // refuses the block whole.
          run: { tier: "free", maxTurns: 7 },
        },
      ],
    },
  ],
};

describe("ndx work --resolve reports the task's saved settings", () => {
  let projectDir: string;
  let rexDir: string;

  beforeEach(async () => {
    ({ projectDir, rexDir } = await setupProjectDir("hench-task-run-settings-"));
    await (await resolveStore(rexDir)).saveDocument(DOC as never);
    await writeFile(join(projectDir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "claude" } }), "utf-8");
    // cli_path is machine-local: a shared one applies only once the repository is trusted.
    await writeFile(
      join(projectDir, ".n-dx.local.json"),
      JSON.stringify({ llm: { claude: { cli_path: process.execPath } } }),
      "utf-8",
    );
    // Ignored, as `ndx init` leaves it: a committed one is repository config.
    await writeFile(join(projectDir, ".gitignore"), ".n-dx.local.json\n", "utf-8");
    commitGitFixtureBaseline(projectDir);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await cleanupProjectDir(projectDir);
  });

  it("names task.run as the source of each setting the task saved", async () => {
    const r = await resolveRun(projectDir, { task: "t-saved" });

    // Each also carries the project default it would fall back to; that is
    // asserted on its own below, so match the pair that names the source here.
    expect(r.resolved.model).toMatchObject({ value: TIER_MODELS.claude.heavy, source: "task.run.models" });
    expect(r.resolved.maxTurns).toMatchObject({ value: 12, source: "task.run" });
    expect(r.resolved.review).toMatchObject({ value: true, source: "task.run" });
    expect(r.refusals).toEqual([]);
  });

  it("leaves a task with no saved block resolving from config, as before", async () => {
    const r = await resolveRun(projectDir, { task: "t-plain" });

    expect(r.resolved.model).toEqual({ value: resolveModel(NEWEST_MODELS.claude), source: "vendor-default" });
    expect(r.resolved.review).toEqual({ value: false, source: "built-in" });
  });

  it("reports the task's saved block verbatim, and null for a task with none", async () => {
    expect((await resolveRun(projectDir, { task: "t-saved" })).saved).toEqual({
      models: { claude: TIER_MODELS.claude.heavy },
      maxTurns: 12,
      review: true,
    });
    expect((await resolveRun(projectDir, { task: "t-plain" })).saved).toBeNull();
  });

  it("gives every saved setting the project default it would fall back to", async () => {
    const r = await resolveRun(projectDir, { task: "t-saved" });

    expect(r.resolved.model.fallback).toEqual({
      value: resolveModel(NEWEST_MODELS.claude),
      source: "vendor-default",
    });
    expect(r.resolved.maxTurns.fallback).toEqual({ value: 200, source: "hench.maxTurns" });
    expect(r.resolved.review.fallback).toEqual({ value: false, source: "built-in" });
  });

  it("leaves a setting the task did not supply without a fallback", async () => {
    // There is nothing for it to fall back *from*: the reported value already
    // is the project default.
    const r = await resolveRun(projectDir, { task: "t-saved" });

    expect(r.resolved.provider.source).not.toMatch(/^task\.run/);
    expect(r.resolved.provider.fallback).toBeUndefined();
    expect(r.resolved.tokenBudget.fallback).toBeUndefined();
    expect((await resolveRun(projectDir, { task: "t-plain" })).resolved.model.fallback).toBeUndefined();
  });

  it("drops the fallback when a flag outranks the saved value", async () => {
    // The flag won, so `source` is cli-flag and the project default is not
    // what this run falls back to — the saved value is.
    const r = await resolveRun(projectDir, { task: "t-saved", "max-turns": "4" });

    expect(r.resolved.maxTurns).toEqual({ value: 4, source: "cli-flag" });
  });

  it("keeps saved settings out of the printed command, but prints a flag that was typed", async () => {
    // The command is the operator's own line: copy it, run it, and the task's
    // saved settings apply again by themselves. Writing them in would freeze
    // them against a block that can change.
    const plain = await resolveRun(projectDir, { task: "t-saved" });
    expect(plain.command).toBe(`ndx work --task=t-saved --auto ${projectDir}`);
    expect(plain.command).not.toContain(TIER_MODELS.claude.heavy);
    expect(plain.command).not.toContain("--max-turns");
    expect(plain.command).not.toContain("--review");

    const typed = await resolveRun(projectDir, { task: "t-saved", "max-turns": "12" });
    expect(typed.command).toContain("--max-turns=12");
  });

  it("reports a malformed block as saved null plus a warning, not a refusal", async () => {
    const r = await resolveRun(projectDir, { task: "t-broken" });

    expect(r.saved).toBeNull();
    expect(r.refusals).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toEqual(["saved-settings-ignored"]);
    expect(r.warnings[0].message).toContain("Task with a hand-edited block");
    // And it resolves as though the block were absent.
    expect(r.resolved.maxTurns).toEqual({ value: 200, source: "hench.maxTurns" });
  });

  it("reports a CLI flag as the winner over the saved value, as a run would apply it", async () => {
    const r = await resolveRun(projectDir, { task: "t-saved", model: TIER_MODELS.claude.light, "max-turns": "4" });

    expect(r.resolved.model).toEqual({ value: TIER_MODELS.claude.light, source: "cli-flag" });
    expect(r.resolved.maxTurns).toEqual({ value: 4, source: "cli-flag" });
  });
});

describe("literal Codex execution and review precedence", () => {
  it.each(["api", "cli", "auto"] as const)("preserves all pins under %s authentication", auth => {
    const llm: LLMConfig = { vendor: "codex", model: "gpt-5.2", codex: { auth, model: "gpt-5.3-codex", reviewModel: "gpt-5.4-mini" } };
    const base = { vendor: "codex" as const, llm };
    expect(resolveFor(base).model.value).toBe("gpt-5.2");
    expect(resolveFor(base).reviewModel.value).toBe("gpt-5.4-mini");
    expect(resolveFor({ ...base, config: { models: { codex: "gpt-5.4" } } }).model.value).toBe("gpt-5.4");
    const item = task({ models: { codex: "gpt-5.4-mini" }, reviewModels: { codex: "gpt-5.4" } });
    const resolved = resolveFor({ ...base, item });
    expect(resolved.model.value).toBe("gpt-5.4-mini");
    expect(resolved.reviewModel.value).toBe("gpt-5.4");
    expect(resolveFor({ ...base, item, flags: { review: "true", model: "gpt-5-codex", "review-model": "gpt-5.2" } }).model.value).toBe("gpt-5-codex");
    expect(resolveFor({ ...base, item, flags: { review: "true", "review-model": "gpt-5.2" } }).reviewModel.value).toBe("gpt-5.2");
    expect(resolveFor({ ...base, item: task({ tier: "light" }), llm: { ...llm, tiers: { codex: { light: "gpt-5.4-mini" } } } }).model.value).toBe("gpt-5.4-mini");
  });
});


describe("Codex default upgrade preserves saved intent", () => {
  const base = { vendor: "codex" as const, llm: { vendor: "codex" as const } };
  it.each([
    ["light", "gpt-6-luna"], ["standard", "gpt-6.2-sol"], ["heavy", "gpt-6.3-astra"],
  ])("resolves saved %s execution and review tiers", (tier, model) => {
    const r = resolveFor({ ...base, item: task({ tier, review: true, reviewTier: tier }) });
    expect(r.model.value).toBe(model);
    expect(r.reviewModel.value).toBe(model);
  });

  it("keeps an explicit 6.2 Astra heavy pin for execution and review", () => {
    const llm = { ...base.llm, tiers: { codex: { heavy: "gpt-6.2-astra" } } };
    const item = task({ tier: "heavy", review: true, reviewTier: "heavy" });
    const r = resolveFor({ ...base, llm, item });
    expect(r.model.value).toBe("gpt-6.2-astra");
    expect(r.reviewModel.value).toBe("gpt-6.2-astra");
  });

  it("uses Sol for ordinary execution and review", () => {
    const r = resolveFor(base);
    expect(r.model.value).toBe("gpt-6.2-sol");
    expect(r.reviewModel.value).toBe("gpt-6.2-sol");
  });

  it("retains each explicit execution pin across an upgrade", () => {
    for (const options of [
      { llm: { vendor: "codex" as const, model: "gpt-5.5" } },
      { llm: { vendor: "codex" as const, codex: { model: "gpt-5.5" } } },
      { llm: { vendor: "codex" as const, tiers: { codex: { standard: "gpt-5.5" } } } },
      { config: { models: { codex: "gpt-5.5" } } },
      { item: task({ models: { codex: "gpt-5.5" } }) },
      { flags: { model: "gpt-5.5" } },
    ]) {
      const input = { ...base, ...options };
      const before = JSON.stringify(input);
      expect(resolveFor(input).model.value).toBe("gpt-5.5");
      expect(JSON.stringify(input)).toBe(before);
    }
  });

  it("retains reviewer pins and CLI > task > vendor > shared precedence", () => {
    const llm: LLMConfig = { vendor: "codex", reviewModel: "gpt-5.4", codex: { reviewModel: "gpt-5.5" } };
    expect(resolveFor({ ...base, llm }).reviewModel.value).toBe("gpt-5.5");
    const item = task({ review: true, reviewModels: { codex: "gpt-5.6-sol" } });
    expect(resolveFor({ ...base, llm, item }).reviewModel.value).toBe("gpt-5.6-sol");
    expect(resolveFor({ ...base, llm, item, flags: { review: "true", "review-model": "gpt-5.2" } }).reviewModel.value).toBe("gpt-5.2");
    expect(resolveFor({ ...base, llm: { vendor: "codex", reviewModel: "gpt-5.4" } }).reviewModel.value).toBe("gpt-5.4");
  });
});
