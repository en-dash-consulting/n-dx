/**
 * `hench.quickReview.*` and `--quick-review` / `--no-quick-review`: the
 * settings of the experimental quick review step.
 *
 * Precedence for whether it runs: the flag > the task's saved `quickReview` >
 * `hench.quickReview.enabled` > off. It needs the CLI provider: the flag is
 * refused on the API provider, a saved or project value is skipped with a warning.
 *
 * @see packages/hench/src/cli/commands/run-settings.ts — the shared resolver
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LLMConfig, LLMVendor } from "@n-dx/llm-client";
import { parseQuickReviewFlag, resolveTaskRunSettings } from "../../src/cli/commands/run-settings.js";
import type { TaskRunSettings } from "../../src/cli/commands/run-settings.js";
import { resolveRun } from "../../src/cli/commands/run-resolve.js";
import { DEFAULT_HENCH_CONFIG, HENCH_SCHEMA_VERSION } from "../../src/schema/index.js";
import type { HenchConfig, QuickReviewConfig } from "../../src/schema/index.js";
import { HenchConfigSchema } from "../../src/schema/validate.js";
import { formatTaskSettingsLines } from "../../src/cli/commands/run.js";
import { resolveStore } from "../../src/prd/rex-gateway.js";
import type { RunSettings } from "../../src/prd/rex-gateway.js";
import { cleanupProjectDir, commitGitFixtureBaseline, setupProjectDir } from "../helpers/index.js";

function resolveFor(
  options: { flags?: Record<string, string>; config?: Partial<HenchConfig>; vendor?: LLMVendor; run?: RunSettings } = {},
): TaskRunSettings {
  const vendor = options.vendor ?? "claude";
  const llm: LLMConfig = { vendor };
  return resolveTaskRunSettings({
    flags: options.flags ?? {},
    config: { ...DEFAULT_HENCH_CONFIG(), ...options.config } as HenchConfig,
    configuredHenchKeys: new Set(Object.keys(options.config ?? {})),
    llmConfig: llm,
    vendor,
    autonomous: true,
    ...(options.run ? { item: { id: "t-1", title: "Small task", run: options.run } } : {}),
  });
}

const withQuickReview = (quickReview: QuickReviewConfig): Partial<HenchConfig> => ({ quickReview });

describe("hench.quickReview", () => {
  it("is off with three reviewers, from built-in, when nothing sets it", () => {
    const r = resolveFor();
    expect(r.quickReview).toEqual({ value: false, source: "built-in" });
    expect(r.quickReviews).toEqual({ value: 3, source: "built-in" });
    expect(r.quickReviewError).toBeUndefined();
    expect(r.warnings).toEqual([]);
  });

  it("reports the configured values with their keys", () => {
    const r = resolveFor({ config: withQuickReview({ enabled: true, reviews: 5 }) });
    expect(r.quickReview).toEqual({ value: true, source: "hench.quickReview.enabled" });
    expect(r.quickReviews).toEqual({ value: 5, source: "hench.quickReview.reviews" });
  });

  it("is overridden for one run by either flag", () => {
    expect(resolveFor({ config: withQuickReview({ enabled: true }), flags: { "no-quick-review": "true" } }).quickReview)
      .toEqual({ value: false, source: "cli-flag" });
    expect(resolveFor({ config: withQuickReview({ enabled: false }), flags: { "quick-review": "true" } }).quickReview)
      .toEqual({ value: true, source: "cli-flag" });
  });

  it("refuses both flags together", () => {
    expect(() => parseQuickReviewFlag({ "quick-review": "true", "no-quick-review": "true" })).toThrow(
      /--quick-review and --no-quick-review were both passed/,
    );
    expect(() => resolveFor({ flags: { "quick-review": "true", "no-quick-review": "true" } })).toThrow();
  });

  it("refuses --quick-review on the API provider", () => {
    const r = resolveFor({ config: { provider: "api" }, flags: { "quick-review": "true" } });
    expect(r.quickReviewError?.message).toMatch(/--quick-review requires the CLI provider/);
  });

  it("skips a configured quick review on the API provider with a warning, not a refusal", () => {
    const r = resolveFor({ config: { provider: "api", ...withQuickReview({ enabled: true }) } });
    expect(r.quickReview).toEqual({ value: false, source: "vendor-unsupported" });
    expect(r.quickReviewError).toBeUndefined();
    expect(r.warnings.map((w) => w.code)).toContain("configured-quick-review-unsupported");
  });

  it("does not refuse --no-quick-review on the API provider", () => {
    const r = resolveFor({ config: { provider: "api" }, flags: { "no-quick-review": "true" } });
    expect(r.quickReviewError).toBeUndefined();
    expect(r.warnings).toEqual([]);
  });
});

describe("a task's saved quickReview", () => {
  it.each([true, false])("outranks the project setting when it is %s", (value) => {
    const r = resolveFor({ config: withQuickReview({ enabled: !value, reviews: 2 }), run: { quickReview: value } });
    expect(r.quickReview).toEqual({ value, source: "task.run" });
    expect(r.quickReviews).toEqual({ value: 2, source: "hench.quickReview.reviews" });
    expect(r.warnings).toEqual([]);
    expect(formatTaskSettingsLines("Small task", r)).toEqual([
      `Run settings saved on "Small task": quick-review ${value}`,
    ]);
  });

  it("loses to either flag", () => {
    expect(resolveFor({ run: { quickReview: true }, flags: { "no-quick-review": "true" } }).quickReview)
      .toEqual({ value: false, source: "cli-flag" });
    expect(resolveFor({ run: { quickReview: false }, flags: { "quick-review": "true" } }).quickReview)
      .toEqual({ value: true, source: "cli-flag" });
  });

  it.each([
    ["the project's", { config: { provider: "api" as const }, run: { quickReview: true } }],
    ["the task's own", { run: { quickReview: true, provider: "api" as const } }],
  ])("is skipped with a warning naming the task on %s API provider", (_label, options) => {
    const r = resolveFor(options);
    expect(r.provider.value).toBe("api");
    expect(r.quickReview).toEqual({ value: false, source: "vendor-unsupported" });
    expect(r.quickReviewError).toBeUndefined();
    expect(r.warnings).toEqual([
      { code: "saved-quick-review-unsupported", message: expect.stringContaining('saved on "Small task"') },
    ]);
  });

  it("leaves a block without the key on the project setting", () => {
    const r = resolveFor({ config: withQuickReview({ enabled: true }), run: { reviewMode: "self" } });
    expect(r.quickReview).toEqual({ value: true, source: "hench.quickReview.enabled" });
  });
});

describe("the schema", () => {
  const parse = (quickReview: unknown) =>
    HenchConfigSchema.safeParse({ ...DEFAULT_HENCH_CONFIG(), schema: HENCH_SCHEMA_VERSION, quickReview });

  it("accepts every documented value", () => {
    expect(parse({ enabled: true, reviews: 1 }).success).toBe(true);
    expect(parse({ enabled: false, reviews: 5 }).success).toBe(true);
  });

  it("refuses anything else", () => {
    expect(parse({ enabled: "yes" }).success).toBe(false);
    expect(parse({ reviews: 0 }).success).toBe(false);
    expect(parse({ reviews: 6 }).success).toBe(false);
    expect(parse({ reviews: 2.5 }).success).toBe(false);
  });
});

const DOC = {
  schema: "rex/v1",
  title: "Quick review settings",
  items: [
    {
      id: "epic-1",
      title: "Epic",
      level: "epic" as const,
      status: "pending" as const,
      children: [
        { id: "t-plain", title: "Plain task", level: "task" as const, status: "pending" as const },
        { id: "t-off", title: "Off task", level: "task" as const, status: "pending" as const, run: { quickReview: false } },
      ],
    },
  ],
};

describe("ndx work --resolve reports the quick review settings and their sources", () => {
  let projectDir: string;
  let henchDir: string;
  let rexDir: string;

  beforeEach(async () => {
    ({ projectDir, henchDir, rexDir } = await setupProjectDir("hench-quick-review-settings-"));
    await (await resolveStore(rexDir)).saveDocument(DOC as never);
    await writeFile(
      join(projectDir, ".n-dx.json"),
      JSON.stringify({ llm: { vendor: "claude", claude: { cli_path: process.execPath } } }),
      "utf-8",
    );
    commitGitFixtureBaseline(projectDir);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await cleanupProjectDir(projectDir);
  });

  async function setConfig(patch: Partial<HenchConfig>): Promise<void> {
    const path = join(henchDir, "config.json");
    const config = JSON.parse(await readFile(path, "utf-8")) as HenchConfig;
    await writeFile(path, JSON.stringify({ ...config, ...patch }), "utf-8");
  }

  it("names built-in for each, then the hench.quickReview.* key once the project sets it", async () => {
    const before = await resolveRun(projectDir, { task: "t-plain" });
    expect(before.resolved.quickReview).toEqual({ value: false, source: "built-in" });
    expect(before.quickReview).toEqual({ reviews: { value: 3, source: "built-in" } });

    await setConfig(withQuickReview({ enabled: true, reviews: 2 }));
    const after = await resolveRun(projectDir, { task: "t-plain" });
    expect(after.resolved.quickReview).toEqual({ value: true, source: "hench.quickReview.enabled" });
    expect(after.quickReview).toEqual({ reviews: { value: 2, source: "hench.quickReview.reviews" } });
    // No setting moved but these two (the workspace differs: the config edit is uncommitted).
    const settingsOf = (r: typeof before) => ({ saved: r.saved, resolved: { ...r.resolved, quickReview: null }, review: r.review, options: r.options, command: r.command });
    expect(settingsOf(after)).toEqual(settingsOf(before));
  });

  it("names task.run for a saved value, with the project value behind it", async () => {
    await setConfig(withQuickReview({ enabled: true }));
    const r = await resolveRun(projectDir, { task: "t-off" });
    expect(r.saved).toEqual({ quickReview: false });
    expect(r.resolved.quickReview).toEqual({
      value: false,
      source: "task.run",
      fallback: { value: true, source: "hench.quickReview.enabled" },
    });
  });

  it("names the flag and keeps it on the printed command", async () => {
    await setConfig(withQuickReview({ enabled: true }));
    const r = await resolveRun(projectDir, { task: "t-plain", "no-quick-review": "true" });
    expect(r.resolved.quickReview).toEqual({ value: false, source: "cli-flag" });
    expect(r.command).toContain("--no-quick-review");
  });

  it("refuses --quick-review on the API provider", async () => {
    await setConfig({ provider: "api" });
    const r = await resolveRun(projectDir, { task: "t-plain", "quick-review": "true" });
    expect(r.refusals.map((x) => x.message)).toContainEqual(expect.stringMatching(/--quick-review requires the CLI provider/));
  });

  it("names the setting the API provider skipped, so a switch to the CLI can show it", async () => {
    await setConfig({ provider: "api", ...withQuickReview({ enabled: true }) });
    expect((await resolveRun(projectDir, { task: "t-plain" })).resolved.quickReview).toEqual({
      value: false,
      source: "vendor-unsupported",
      skipped: { value: true, source: "hench.quickReview.enabled" },
    });
    // The project default behind a saved choice is the config's, not the provider's refusal.
    expect((await resolveRun(projectDir, { task: "t-off" })).resolved.quickReview).toEqual({
      value: false,
      source: "task.run",
      fallback: { value: true, source: "hench.quickReview.enabled" },
    });
  });

  it("rejects both flags as a malformed request", async () => {
    await expect(
      resolveRun(projectDir, { task: "t-plain", "quick-review": "true", "no-quick-review": "true" }),
    ).rejects.toThrow(/both passed/);
  });
});
