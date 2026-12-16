import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { initConfig, loadConfig, saveConfig } from "../../../src/store/config.js";
import { DEFAULT_HENCH_CONFIG, DEFAULT_RETRY_CONFIG } from "../../../src/schema/v1.js";

describe("loadConfig", () => {
  let tmpDir: string;
  let henchDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "hench-loadcfg-"));
    henchDir = join(tmpDir, ".hench");
    await initConfig(henchDir);
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  async function writeConfig(mutate: (config: Record<string, unknown>) => void): Promise<void> {
    const config = DEFAULT_HENCH_CONFIG() as unknown as Record<string, unknown>;
    mutate(config);
    await writeFile(join(henchDir, "config.json"), JSON.stringify(config, null, 2) + "\n", "utf-8");
  }

  it("loads a valid config", async () => {
    const config = await loadConfig(henchDir);
    expect(config.model).toBe("sonnet");
    expect(config.retry).toEqual({ ...DEFAULT_RETRY_CONFIG });
  });

  it("throws on an invalid field by default, naming the field", async () => {
    await writeConfig((c) => { c.maxTurns = -1; });
    await expect(loadConfig(henchDir)).rejects.toThrow(/Invalid hench config.*maxTurns/s);
  });

  describe("onInvalid: 'use-defaults'", () => {
    it("replaces an invalid field with its default and warns instead of throwing", async () => {
      await writeConfig((c) => { c.maxTurns = -1; });
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, {
        onInvalid: "use-defaults",
        onWarning: (message) => warnings.push(message),
      });
      expect(config.maxTurns).toBe(DEFAULT_HENCH_CONFIG().maxTurns);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("using defaults for maxTurns");
    });

    it("replaces an invalid retry group and keeps every valid field", async () => {
      await writeConfig((c) => {
        c.model = "opus";
        c.retry = { maxRetries: "three" };
      });
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, {
        onInvalid: "use-defaults",
        onWarning: (message) => warnings.push(message),
      });
      expect(config.model).toBe("opus");
      expect(config.retry).toEqual({ ...DEFAULT_RETRY_CONFIG });
      expect(warnings[0]).toContain("retry");
    });

    it("drops an invalid optional field the defaults do not carry", async () => {
      await writeConfig((c) => { c.permissionMode = "yolo"; });
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, {
        onInvalid: "use-defaults",
        onWarning: (message) => warnings.push(message),
      });
      expect(config.permissionMode).toBeUndefined();
      expect(warnings[0]).toContain("permissionMode");
    });

    it("does not warn when the config is valid", async () => {
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, {
        onInvalid: "use-defaults",
        onWarning: (message) => warnings.push(message),
      });
      expect(config.model).toBe("sonnet");
      expect(warnings).toHaveLength(0);
    });

    it("still throws on JSON syntax errors", async () => {
      await writeFile(join(henchDir, "config.json"), "{ not json", "utf-8");
      await expect(
        loadConfig(henchDir, { onInvalid: "use-defaults" }),
      ).rejects.toThrow();
    });

    it("still throws when the document is not an object", async () => {
      await writeFile(join(henchDir, "config.json"), "[1, 2, 3]\n", "utf-8");
      await expect(
        loadConfig(henchDir, { onInvalid: "use-defaults" }),
      ).rejects.toThrow(/Invalid hench config/);
    });
  });

  it("saveConfig round-trips what loadConfig reads", async () => {
    const config = await loadConfig(henchDir);
    config.maxTurns = 75;
    await saveConfig(henchDir, config);
    const reloaded = await loadConfig(henchDir);
    expect(reloaded.maxTurns).toBe(75);
  });

  // `ndx config hench.skipFullTestGate true` writes .hench/config.json, and
  // loadConfig returns that file's parsed copy: a key the schema did not
  // declare was stripped there and the setting silently did nothing.
  it("keeps skipFullTestGate, planOnlyMaxRetries and selfHeal written to .hench/config.json", async () => {
    await writeConfig((c) => {
      c.skipFullTestGate = true;
      c.planOnlyMaxRetries = 0;
      c.selfHeal = true;
    });
    const config = await loadConfig(henchDir);
    expect(config.skipFullTestGate).toBe(true);
    expect(config.planOnlyMaxRetries).toBe(0);
    expect(config.selfHeal).toBe(true);
  });

  it("refuses a non-boolean skipFullTestGate in .hench/config.json, naming the field", async () => {
    await writeConfig((c) => { c.skipFullTestGate = "yes"; });
    await expect(loadConfig(henchDir)).rejects.toThrow(/Invalid hench config.*skipFullTestGate/s);
  });

  it("saveConfig round-trips hench.testGate.maxWorkers", async () => {
    const config = await loadConfig(henchDir);
    config.testGate = { ...config.testGate, maxWorkers: 2 };
    await saveConfig(henchDir, config);
    const reloaded = await loadConfig(henchDir);
    expect(reloaded.testGate?.maxWorkers).toBe(2);
  });

  describe("project-level overrides (.n-dx.json / .n-dx.local.json)", () => {
    async function writeProjectConfig(data: unknown): Promise<void> {
      await writeFile(join(tmpDir, ".n-dx.json"), JSON.stringify(data), "utf-8");
    }

    async function writeLocalConfig(data: unknown): Promise<void> {
      await writeFile(join(tmpDir, ".n-dx.local.json"), JSON.stringify(data), "utf-8");
    }

    it("applies a valid override, unchanged", async () => {
      await writeProjectConfig({ hench: { maxTurns: 12 } });
      const config = await loadConfig(henchDir);
      expect(config.maxTurns).toBe(12);
    });

    it("keeps the nested hench.testGate.command through the merge and the schema", async () => {
      await writeProjectConfig({ hench: { testGate: { command: "run affected {base}" } } });
      const config = await loadConfig(henchDir);
      expect(config.testGate).toEqual({ command: "run affected {base}" });
    });

    it("keeps hench.testGate.maxWorkers from .n-dx.json", async () => {
      await writeProjectConfig({ hench: { testGate: { maxWorkers: 2 } } });
      const config = await loadConfig(henchDir);
      expect(config.testGate?.maxWorkers).toBe(2);
    });

    it("keeps hench.testGate.hostSlot from .n-dx.json beside the other testGate keys", async () => {
      await writeProjectConfig({ hench: { testGate: { hostSlot: true, maxWorkers: 2 } } });
      const config = await loadConfig(henchDir);
      expect(config.testGate?.hostSlot).toBe(true);
      expect(config.testGate?.maxWorkers).toBe(2);
    });

    it("reverts a non-boolean hench.testGate.hostSlot and warns", async () => {
      await writeProjectConfig({ hench: { testGate: { hostSlot: "yes" } } });
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, { onWarning: (message) => warnings.push(message) });
      expect(config.testGate?.hostSlot).toBeUndefined();
      expect(warnings.join("\n")).toContain("hostSlot");
    });

    it.each([0, -1, 1.5, "2"])("reverts an invalid hench.testGate.maxWorkers (%s) and warns", async (value) => {
      await writeProjectConfig({ hench: { testGate: { maxWorkers: value } } });
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, { onWarning: (message) => warnings.push(message) });
      expect(config.testGate?.maxWorkers).toBeUndefined();
      expect(warnings.join("\n")).toContain("maxWorkers");
    });

    it("reverts an invalid override to the base value and warns, naming the field and file", async () => {
      await writeProjectConfig({ hench: { maxTurns: -5 } });
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, {
        onWarning: (message) => warnings.push(message),
      });
      expect(config.maxTurns).toBe(DEFAULT_HENCH_CONFIG().maxTurns);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("hench.maxTurns");
      expect(warnings[0]).toContain(".n-dx.json");
    });

    it("does not throw for an invalid override even without onInvalid: 'use-defaults'", async () => {
      await writeProjectConfig({ hench: { maxTurns: -5 } });
      await expect(loadConfig(henchDir)).resolves.toMatchObject({
        maxTurns: DEFAULT_HENCH_CONFIG().maxTurns,
      });
    });

    it("reverts an invalid promptCacheTtl override instead of passing the raw string through", async () => {
      await writeProjectConfig({ hench: { promptCacheTtl: "1hour" } });
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, {
        onWarning: (message) => warnings.push(message),
      });
      expect(config.promptCacheTtl).toBeUndefined();
      expect(warnings[0]).toContain("hench.promptCacheTtl");
    });

    it("keeps every valid override field when only one is invalid", async () => {
      await writeProjectConfig({ hench: { maxTurns: -5, model: "opus" } });
      const config = await loadConfig(henchDir, { onWarning: () => {} });
      expect(config.maxTurns).toBe(DEFAULT_HENCH_CONFIG().maxTurns);
      expect(config.model).toBe("opus");
    });

    // ── hench.models: the agent-only per-vendor model override ──────────────

    it("applies a valid hench.models override", async () => {
      await writeProjectConfig({ hench: { models: { claude: "opus", codex: "gpt-5.6-terra" } } });
      const config = await loadConfig(henchDir);
      expect(config.models).toEqual({ claude: "opus", codex: "gpt-5.6-terra" });
    });

    it("reverts an unknown vendor key in hench.models and warns", async () => {
      await writeProjectConfig({ hench: { models: { gemini: "gemini-2.5-pro" } } });
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, {
        onWarning: (message) => warnings.push(message),
      });
      // Reverted wholesale, not partially kept: a map with one bad key is not
      // evidence the rest was meant.
      expect(config.models).toBeUndefined();
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("hench.models");
      expect(warnings[0]).toContain(".n-dx.json");
    });

    it("reverts an empty model string in hench.models and warns", async () => {
      await writeProjectConfig({ hench: { models: { claude: "" } } });
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, {
        onWarning: (message) => warnings.push(message),
      });
      expect(config.models).toBeUndefined();
      expect(warnings[0]).toContain("hench.models");
    });

    it("does not stop the load when hench.models is the wrong shape", async () => {
      await writeProjectConfig({ hench: { models: "opus" } });
      const warnings: string[] = [];
      await expect(
        loadConfig(henchDir, { onWarning: (message) => warnings.push(message) }),
      ).resolves.toMatchObject({ maxTurns: DEFAULT_HENCH_CONFIG().maxTurns });
      expect(warnings[0]).toContain("hench.models");
    });

    it("keeps valid sibling overrides when hench.models is invalid", async () => {
      await writeProjectConfig({ hench: { models: { claude: "" }, maxTurns: 12 } });
      const config = await loadConfig(henchDir, { onWarning: () => {} });
      expect(config.models).toBeUndefined();
      expect(config.maxTurns).toBe(12);
    });

    it("validates .n-dx.local.json overrides the same way, naming that file", async () => {
      await writeLocalConfig({ hench: { maxTurns: -5 } });
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, {
        onWarning: (message) => warnings.push(message),
      });
      expect(config.maxTurns).toBe(DEFAULT_HENCH_CONFIG().maxTurns);
      expect(warnings[0]).toContain(".n-dx.local.json");
      expect(warnings[0]).not.toContain(".n-dx.json\"");
    });

    // Layer by layer: an invalid local value reverts to the .n-dx.json value
    // beneath it, not to .hench/config.json — the repository-trust review
    // folds the files the same way and must agree on what runs.
    it("reverts an invalid .n-dx.local.json field to the .n-dx.json value beneath it", async () => {
      await writeProjectConfig({ hench: { maxTurns: 20 } });
      await writeLocalConfig({ hench: { maxTurns: -5 } });
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, {
        onWarning: (message) => warnings.push(message),
      });
      expect(config.maxTurns).toBe(20);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(".n-dx.local.json");
    });

    // HenchConfig carries fields HenchConfigSchema does not declare
    // (skipFullTestGate, planOnlyMaxRetries, selfHeal), and a zod parse drops
    // every one of them. Reverting one invalid field must not take unrelated
    // valid overrides down with it — the result would otherwise depend on
    // whether some other field happened to be valid.
    it("keeps skipFullTestGate and planOnlyMaxRetries overrides while reverting an invalid one", async () => {
      await writeProjectConfig({
        hench: { skipFullTestGate: true, planOnlyMaxRetries: 0, maxTurns: -5 },
      });
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, {
        onWarning: (message) => warnings.push(message),
      });
      expect(config.maxTurns).toBe(DEFAULT_HENCH_CONFIG().maxTurns);
      expect(config.skipFullTestGate).toBe(true);
      expect(config.planOnlyMaxRetries).toBe(0);
      // Exactly one warning: only maxTurns was reverted. A silently dropped
      // field with no warning is the defect this guards.
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("hench.maxTurns");
    });

    it("resolves a skipFullTestGate override identically whether or not another field is invalid", async () => {
      await writeProjectConfig({ hench: { skipFullTestGate: true, maxTurns: 25 } });
      const valid = await loadConfig(henchDir, { onWarning: () => {} });
      await writeProjectConfig({ hench: { skipFullTestGate: true, maxTurns: -5 } });
      const invalid = await loadConfig(henchDir, { onWarning: () => {} });
      expect(valid.skipFullTestGate).toBe(true);
      expect(invalid.skipFullTestGate).toBe(valid.skipFullTestGate);
    });

    it("reverts to an explicitly-set base value, not the schema default", async () => {
      await writeConfig((c) => { c.promptCacheTtl = "1h"; });
      await writeProjectConfig({ hench: { promptCacheTtl: "1hour" } });
      const warnings: string[] = [];
      const config = await loadConfig(henchDir, {
        onWarning: (message) => warnings.push(message),
      });
      expect(config.promptCacheTtl).toBe("1h");
      expect(warnings[0]).toContain("hench.promptCacheTtl");
    });

    it("does not warn when overrides are absent", async () => {
      const warnings: string[] = [];
      await loadConfig(henchDir, { onWarning: (message) => warnings.push(message) });
      expect(warnings).toHaveLength(0);
    });
  });
});

describe("loadConfig on the .ndx/ layout", () => {
  it("applies the hench section of .ndx/config.json, not a root .n-dx.json", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hench-loadcfg-ndx-"));
    try {
      const henchDir = join(dir, ".ndx", "hench");
      await initConfig(henchDir);
      await writeFile(join(dir, ".ndx", "config.json"), JSON.stringify({ hench: { maxTurns: 7 } }), "utf-8");
      await writeFile(join(dir, ".n-dx.json"), JSON.stringify({ hench: { maxTurns: 99 } }), "utf-8");

      expect((await loadConfig(henchDir)).maxTurns).toBe(7);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
