import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadClaudeConfig, resolveApiKey, resolveCliPath, resolveModel, resolveVendorModel, normalizeCodexModel, DEFAULT_CLAUDE_MODEL, NEWEST_MODELS, TIER_MODELS, GOOGLE_MODELS, MODEL_CONTEXT_WINDOWS } from "../../src/config.js";
import { isModelCompatibleWithVendor } from "../../src/vendor-model-reset.js";
import { recordRepoTrust } from "../../src/repo-trust.js";

describe("loadClaudeConfig", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "claude-client-config-"));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("returns empty config when .n-dx.json does not exist", async () => {
    const config = await loadClaudeConfig(tmpDir);
    expect(config).toEqual({});
  });

  it("returns empty config when .n-dx.json is invalid JSON", async () => {
    await writeFile(join(tmpDir, ".n-dx.json"), "not json");
    const config = await loadClaudeConfig(tmpDir);
    expect(config).toEqual({});
  });

  it("returns empty config when .n-dx.json has no claude section", async () => {
    await writeFile(join(tmpDir, ".n-dx.json"), JSON.stringify({ hench: {} }));
    const config = await loadClaudeConfig(tmpDir);
    expect(config).toEqual({});
  });

  it("extracts all claude fields once the checkout is trusted", async () => {
    await writeFile(
      join(tmpDir, ".n-dx.json"),
      JSON.stringify({
        claude: {
          api_key: "sk-ant-test-key",
          model: "claude-opus-4-20250514",
        },
      }),
    );
    // An endpoint or CLI path applies from the user's local file; from the
    // project file only once the repository is trusted
    // (credential-routing.test.ts, vendor-cli-path-trust.test.ts).
    await writeFile(
      join(tmpDir, ".n-dx.local.json"),
      JSON.stringify({ claude: { api_endpoint: "https://custom.api.example.com", cli_path: "/usr/local/bin/claude" } }),
    );
    expect(await loadClaudeConfig(tmpDir)).toEqual({
      cli_path: "/usr/local/bin/claude",
      api_key: "sk-ant-test-key",
      api_endpoint: "https://custom.api.example.com",
      model: "claude-opus-4-20250514",
    });
  });

  it("ignores the tracked cli_path and api_endpoint until the checkout is trusted", async () => {
    await writeFile(
      join(tmpDir, ".n-dx.json"),
      JSON.stringify({
        claude: {
          cli_path: "/usr/local/bin/claude",
          api_key: "sk-ant-test-key",
          api_endpoint: "https://custom.api.example.com",
          model: "claude-opus-4-20250514",
        },
      }),
    );
    const ndxHome = await mkdtemp(join(tmpdir(), "claude-client-config-home-"));
    try {
      const config = await loadClaudeConfig(tmpDir, { trust: { ndxHome } });
      expect(config).toEqual({ api_key: "sk-ant-test-key", model: "claude-opus-4-20250514" });
    } finally {
      await rm(ndxHome, { recursive: true, force: true });
    }
  });

  it("extracts lightModel field when present", async () => {
    await writeFile(
      join(tmpDir, ".n-dx.json"),
      JSON.stringify({
        claude: {
          model: "claude-sonnet-4-6",
          lightModel: "claude-haiku-4-5",
        },
      }),
    );

    const config = await loadClaudeConfig(tmpDir);
    expect(config.lightModel).toBe("claude-haiku-4-5");
    expect(config.model).toBe("claude-sonnet-4-6");
  });

  it("ignores non-string lightModel field", async () => {
    await writeFile(
      join(tmpDir, ".n-dx.json"),
      JSON.stringify({
        claude: {
          lightModel: 42,
          model: "sonnet",
        },
      }),
    );

    const config = await loadClaudeConfig(tmpDir);
    expect(config.lightModel).toBeUndefined();
    expect(config.model).toBe("sonnet");
  });

  it("ignores empty string lightModel field", async () => {
    await writeFile(
      join(tmpDir, ".n-dx.json"),
      JSON.stringify({
        claude: {
          lightModel: "",
          model: "sonnet",
        },
      }),
    );

    const config = await loadClaudeConfig(tmpDir);
    expect(config.lightModel).toBeUndefined();
    expect(config.model).toBe("sonnet");
  });

  it("ignores non-string fields", async () => {
    await writeFile(
      join(tmpDir, ".n-dx.json"),
      JSON.stringify({
        claude: {
          cli_path: 42,
          api_key: true,
          model: "claude-sonnet-4-6",
        },
      }),
    );

    const config = await loadClaudeConfig(tmpDir);
    expect(config).toEqual({ model: "claude-sonnet-4-6" });
    expect(config.cli_path).toBeUndefined();
    expect(config.api_key).toBeUndefined();
  });

  it("ignores empty string fields", async () => {
    await writeFile(
      join(tmpDir, ".n-dx.json"),
      JSON.stringify({
        claude: {
          cli_path: "",
          api_key: "",
          model: "sonnet",
        },
      }),
    );

    const config = await loadClaudeConfig(tmpDir);
    expect(config).toEqual({ model: "sonnet" });
  });

  it("merges .n-dx.local.json over .n-dx.json (local wins)", async () => {
    await writeFile(
      join(tmpDir, ".n-dx.json"),
      JSON.stringify({ claude: { model: "claude-sonnet-4-6", api_key: "sk-ant-shared" } }),
    );
    await writeFile(
      join(tmpDir, ".n-dx.local.json"),
      JSON.stringify({ claude: { cli_path: "/my/local/claude" } }),
    );

    const config = await loadClaudeConfig(tmpDir);
    expect(config.cli_path).toBe("/my/local/claude");
    expect(config.api_key).toBe("sk-ant-shared");
    expect(config.model).toBe("claude-sonnet-4-6");
  });

  it("uses .n-dx.local.json when .n-dx.json does not exist", async () => {
    await writeFile(
      join(tmpDir, ".n-dx.local.json"),
      JSON.stringify({ claude: { cli_path: "/local/claude" } }),
    );

    const config = await loadClaudeConfig(tmpDir);
    expect(config.cli_path).toBe("/local/claude");
  });

  it("local values override shared values", async () => {
    await writeFile(
      join(tmpDir, ".n-dx.json"),
      JSON.stringify({ claude: { model: "claude-sonnet-4-6" } }),
    );
    await writeFile(
      join(tmpDir, ".n-dx.local.json"),
      JSON.stringify({ claude: { model: "claude-opus-4-20250514" } }),
    );

    const config = await loadClaudeConfig(tmpDir);
    expect(config.model).toBe("claude-opus-4-20250514");
  });

  it("silently ignores invalid .n-dx.local.json", async () => {
    await writeFile(
      join(tmpDir, ".n-dx.json"),
      JSON.stringify({ claude: { model: "claude-sonnet-4-6" } }),
    );
    await writeFile(join(tmpDir, ".n-dx.local.json"), "not json");

    const config = await loadClaudeConfig(tmpDir);
    expect(config.model).toBe("claude-sonnet-4-6");
  });
});

describe("resolveApiKey", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("returns config api_key when set", () => {
    const key = resolveApiKey({ api_key: "sk-ant-config" }, "ANTHROPIC_API_KEY");
    expect(key).toBe("sk-ant-config");
  });

  it("falls back to environment variable", () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-env";
    const key = resolveApiKey({}, "ANTHROPIC_API_KEY");
    expect(key).toBe("sk-ant-env");
  });

  it("config takes precedence over env", () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-env";
    const key = resolveApiKey({ api_key: "sk-ant-config" }, "ANTHROPIC_API_KEY");
    expect(key).toBe("sk-ant-config");
  });

  it("supports custom env var name", () => {
    process.env.MY_API_KEY = "sk-ant-custom";
    const key = resolveApiKey({}, "MY_API_KEY");
    expect(key).toBe("sk-ant-custom");
  });

  it("returns undefined when no key available", () => {
    delete process.env.ANTHROPIC_API_KEY;
    const key = resolveApiKey({}, "ANTHROPIC_API_KEY");
    expect(key).toBeUndefined();
  });

  it("uses default env var name when not specified", () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-default";
    const key = resolveApiKey({});
    expect(key).toBe("sk-ant-default");
  });
});

describe("resolveCliPath", () => {
  it("returns config cli_path when set", () => {
    expect(resolveCliPath({ cli_path: "/opt/claude" })).toBe("/opt/claude");
  });

  it("defaults to 'claude' when not set", () => {
    expect(resolveCliPath({})).toBe("claude");
  });
});

describe("Claude 5.6 line", () => {
  it("defaults the standard tier to Sonnet 5.6", () => {
    expect(DEFAULT_CLAUDE_MODEL).toBe("claude-sonnet-5-6");
    expect(NEWEST_MODELS.claude).toBe("claude-sonnet-5-6");
    expect(TIER_MODELS.claude.standard).toBe("claude-sonnet-5-6");
  });

  it("expands each family alias to its current release", () => {
    expect(resolveModel("opus")).toBe("claude-opus-5-6");
    expect(resolveModel("sonnet")).toBe("claude-sonnet-5-6");
    expect(resolveModel("haiku")).toBe("claude-haiku-5-5");
    expect(resolveModel("fable")).toBe("claude-fable-5-2");
  });

  // Guards against an alias following a tier slot: re-pointing the heavy tier
  // at Fable must not make `--model=opus` resolve to Fable.
  it.each(["opus", "sonnet", "haiku", "fable"])(
    "resolves the %s alias to a model of the same family",
    (family) => {
      expect(resolveModel(family)).toMatch(new RegExp(`^claude-${family}-`));
    },
  );

  it("knows a 1M context window for every new and superseded Claude 5 model", () => {
    for (const id of [
      "claude-opus-5-6", "claude-sonnet-5-6", "claude-fable-5-2",
      "claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-1",
      "claude-opus-5", "claude-sonnet-5", "claude-fable-5",
    ]) {
      expect(MODEL_CONTEXT_WINDOWS[id], id).toBe(1_000_000);
    }
  });
});

describe("NEWEST_MODELS", () => {
  it("defines a newest model for claude vendor", () => {
    expect(typeof NEWEST_MODELS.claude).toBe("string");
    expect(NEWEST_MODELS.claude.length).toBeGreaterThan(0);
  });

  it("defines a newest model for codex vendor", () => {
    expect(typeof NEWEST_MODELS.codex).toBe("string");
    expect(NEWEST_MODELS.codex.length).toBeGreaterThan(0);
  });

  it("defines a newest model for google vendor", () => {
    expect(typeof NEWEST_MODELS.google).toBe("string");
    expect(NEWEST_MODELS.google.length).toBeGreaterThan(0);
  });
});

describe("TIER_MODELS", () => {
  it("claude.standard equals NEWEST_MODELS.claude", () => {
    expect(TIER_MODELS.claude.standard).toBe(NEWEST_MODELS.claude);
  });

  it("codex.standard equals NEWEST_MODELS.codex", () => {
    expect(TIER_MODELS.codex.standard).toBe(NEWEST_MODELS.codex);
  });

  it("claude.light maps to haiku", () => {
    expect(TIER_MODELS.claude.light).toBe("claude-haiku-5-5");
  });

  it("codex.light maps to gpt-6-luna", () => {
    expect(TIER_MODELS.codex.light).toBe("gpt-6-luna");
  });

  it("defines all three tiers for all vendors", () => {
    for (const vendor of ["claude", "codex", "google"] as const) {
      expect(TIER_MODELS[vendor].light).toBeDefined();
      expect(TIER_MODELS[vendor].standard).toBeDefined();
      expect(TIER_MODELS[vendor].heavy).toBeDefined();
    }
  });

  it("claude.heavy maps to opus", () => {
    expect(TIER_MODELS.claude.heavy).toBe("claude-opus-5-6");
  });

  it("google tiers match GOOGLE_MODELS", () => {
    expect(TIER_MODELS.google.light).toBe(GOOGLE_MODELS.light);
    expect(TIER_MODELS.google.standard).toBe(GOOGLE_MODELS.standard);
    expect(TIER_MODELS.google.heavy).toBe(GOOGLE_MODELS.heavy);
  });

  it("NEWEST_MODELS.codex resolves to a valid codex-CLI model", () => {
    // Guards against NEWEST_MODELS.codex drifting to an ID the codex CLI would
    // reject. Compatibility is the strongest local signal of validity.
    expect(isModelCompatibleWithVendor("codex", NEWEST_MODELS.codex)).toBe(true);
  });

  it("codex tier models are all codex-CLI compatible", () => {
    for (const tier of ["light", "standard", "heavy"] as const) {
      expect(isModelCompatibleWithVendor("codex", TIER_MODELS.codex[tier])).toBe(true);
    }
  });
});

describe("normalizeCodexModel", () => {
  it("preserves intentional older Codex IDs", () => {
    expect(normalizeCodexModel("gpt-5-codex")).toBe("gpt-5-codex");
    expect(normalizeCodexModel("gpt-5.1-codex-max")).toBe("gpt-5.1-codex-max");
    expect(normalizeCodexModel("gpt-5.1-codex-mini")).toBe("gpt-5.1-codex-mini");
  });

  it("passes through current catalog model IDs unchanged", () => {
    for (const id of ["gpt-5.4", "gpt-5.4-mini", "gpt-5.3-codex", "gpt-5.2", "gpt-5.5", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"]) {
      expect(normalizeCodexModel(id)).toBe(id);
    }
  });

  it("does not alias the removed non-hyphen 'gpt-5.4mini' form", () => {
    // The dead alias was removed; the non-hyphen spelling now passes through
    // unchanged rather than silently resolving to the light-tier model.
    expect(normalizeCodexModel("gpt-5.4mini")).toBe("gpt-5.4mini");
  });
});

describe("GOOGLE_MODELS", () => {
  it("lists three distinct Gemini model IDs", () => {
    const ids = new Set([GOOGLE_MODELS.light, GOOGLE_MODELS.standard, GOOGLE_MODELS.heavy]);
    expect(ids.size).toBe(3);
  });

  it("light tier is gemini-3.5-flash-lite", () => {
    expect(GOOGLE_MODELS.light).toBe("gemini-3.5-flash-lite");
  });

  it("standard tier is gemini-4-hydrogen", () => {
    expect(GOOGLE_MODELS.standard).toBe("gemini-4-hydrogen");
  });

  it("heavy tier is gemini-4-carbon", () => {
    expect(GOOGLE_MODELS.heavy).toBe("gemini-4-carbon");
  });

  it("heavy tier equals NEWEST_MODELS.google", () => {
    expect(GOOGLE_MODELS.heavy).toBe(NEWEST_MODELS.google);
  });
});

describe("resolveVendorModel", () => {
  it("returns NEWEST_MODELS.claude for claude vendor with no config", () => {
    expect(resolveVendorModel("claude")).toBe(NEWEST_MODELS.claude);
  });

  it("returns NEWEST_MODELS.claude for claude vendor with empty config", () => {
    expect(resolveVendorModel("claude", {})).toBe(NEWEST_MODELS.claude);
  });

  it("returns configured claude model from config", () => {
    expect(
      resolveVendorModel("claude", { claude: { model: "claude-opus-4-20250514" } }),
    ).toBe("claude-opus-4-20250514");
  });

  it("expands claude model aliases from config", () => {
    expect(
      resolveVendorModel("claude", { claude: { model: "opus" } }),
    ).toBe("claude-opus-5-6");
  });

  it("expands 'sonnet' alias to full claude model ID", () => {
    expect(
      resolveVendorModel("claude", { claude: { model: "sonnet" } }),
    ).toBe(NEWEST_MODELS.claude);
  });

  it("returns NEWEST_MODELS.codex for codex vendor with no config", () => {
    expect(resolveVendorModel("codex")).toBe(NEWEST_MODELS.codex);
  });

  it("returns NEWEST_MODELS.codex for codex vendor with empty config", () => {
    expect(resolveVendorModel("codex", {})).toBe(NEWEST_MODELS.codex);
  });

  it("returns configured codex model from config", () => {
    expect(
      resolveVendorModel("codex", { codex: { model: "gpt-4o" } }),
    ).toBe("gpt-4o");
  });

  it("returns empty string for unknown vendor", () => {
    // TypeScript prevents this at compile time; we test runtime safety.
    expect(resolveVendorModel("unknown" as "claude", {})).toBe("");
  });

  // TaskWeight parameter tests
  describe("with TaskWeight parameter", () => {
    it("returns light tier model for claude when weight is 'light'", () => {
      expect(resolveVendorModel("claude", {}, "light")).toBe(TIER_MODELS.claude.light);
    });

    it("returns light tier model for codex when weight is 'light'", () => {
      expect(resolveVendorModel("codex", {}, "light")).toBe(TIER_MODELS.codex.light);
    });

    it("returns standard tier model for claude when weight is 'standard'", () => {
      expect(resolveVendorModel("claude", {}, "standard")).toBe(NEWEST_MODELS.claude);
    });

    it("returns standard tier model for codex when weight is 'standard'", () => {
      expect(resolveVendorModel("codex", {}, "standard")).toBe(NEWEST_MODELS.codex);
    });

    it("defaults to standard when weight is omitted", () => {
      // Verify backward compatibility: omitting weight uses standard tier
      expect(resolveVendorModel("claude")).toBe(resolveVendorModel("claude", {}, "standard"));
      expect(resolveVendorModel("codex")).toBe(resolveVendorModel("codex", {}, "standard"));
    });

    it("model config does NOT override light weight for claude - use lightModel instead", () => {
      // model only applies to standard tier; light tier needs lightModel
      const config = { claude: { model: "claude-opus-4-20250514" } };
      expect(resolveVendorModel("claude", config, "light")).toBe(TIER_MODELS.claude.light);
    });

    it("model config does NOT override light weight for codex - use lightModel instead", () => {
      // model only applies to standard tier; light tier needs lightModel
      const config = { codex: { model: "gpt-4o" } };
      expect(resolveVendorModel("codex", config, "light")).toBe(TIER_MODELS.codex.light);
    });

    it("expands claude alias when using light tier", () => {
      // Light tier for Claude should not need alias expansion (it's a full model ID)
      // but verify the resolver path still works correctly
      expect(resolveVendorModel("claude", {}, "light")).toBe("claude-haiku-5-5");
    });
  });

  // Per-tier config override tests (lightModel)
  describe("with lightModel config override", () => {
    it("uses lightModel for claude when weight is 'light' and lightModel is set", () => {
      const config = { claude: { lightModel: "claude-haiku-4-5" } };
      expect(resolveVendorModel("claude", config, "light")).toBe("claude-haiku-4-5");
    });

    it("uses lightModel for codex when weight is 'light' and lightModel is set", () => {
      const config = { codex: { lightModel: "gpt-4o-mini" } };
      expect(resolveVendorModel("codex", config, "light")).toBe("gpt-4o-mini");
    });

    it("falls back to TIER_MODELS.light when lightModel is absent for claude", () => {
      expect(resolveVendorModel("claude", {}, "light")).toBe(TIER_MODELS.claude.light);
    });

    it("falls back to TIER_MODELS.light when lightModel is absent for codex", () => {
      expect(resolveVendorModel("codex", {}, "light")).toBe(TIER_MODELS.codex.light);
    });

    it("lightModel is ignored when weight is 'standard' for claude", () => {
      const config = { claude: { lightModel: "claude-haiku-4-5" } };
      expect(resolveVendorModel("claude", config, "standard")).toBe(NEWEST_MODELS.claude);
    });

    it("lightModel is ignored when weight is 'standard' for codex", () => {
      const config = { codex: { lightModel: "gpt-4o-mini" } };
      expect(resolveVendorModel("codex", config, "standard")).toBe(NEWEST_MODELS.codex);
    });

    it("expands claude alias in lightModel config", () => {
      const config = { claude: { lightModel: "haiku" } };
      expect(resolveVendorModel("claude", config, "light")).toBe("claude-haiku-5-5");
    });

    it("lightModel takes precedence over TIER_MODELS.light for claude", () => {
      const config = { claude: { lightModel: "claude-sonnet-4-6" } };
      // Using a non-standard model for light tier
      expect(resolveVendorModel("claude", config, "light")).toBe("claude-sonnet-4-6");
    });

    it("lightModel takes precedence over TIER_MODELS.light for codex", () => {
      const config = { codex: { lightModel: "gpt-5" } };
      // Using a non-standard model for light tier
      expect(resolveVendorModel("codex", config, "light")).toBe("gpt-5");
    });
  });

  // Google vendor tests
  describe("google vendor", () => {
    it("returns GOOGLE_MODELS.standard for google with no config", () => {
      expect(resolveVendorModel("google")).toBe(GOOGLE_MODELS.standard);
    });

    it("returns GOOGLE_MODELS.light for google with weight=light", () => {
      expect(resolveVendorModel("google", {}, "light")).toBe(GOOGLE_MODELS.light);
    });

    it("returns GOOGLE_MODELS.heavy for google with weight=heavy", () => {
      expect(resolveVendorModel("google", {}, "heavy")).toBe(GOOGLE_MODELS.heavy);
    });

    it("uses lightModel config for google light tier", () => {
      expect(
        resolveVendorModel("google", { google: { lightModel: "gemini-3.5-flash-lite" } }, "light"),
      ).toBe("gemini-3.5-flash-lite");
    });

    it("uses google.model config for standard tier", () => {
      expect(
        resolveVendorModel("google", { google: { model: "gemini-2.5-flash" } }, "standard"),
      ).toBe("gemini-2.5-flash");
    });

    it("uses top-level model for google standard tier", () => {
      expect(resolveVendorModel("google", { model: "gemini-3.7-flash" }, "standard")).toBe(
        "gemini-3.7-flash",
      );
    });

    it("heavy tier ignores config model overrides", () => {
      // heavy always uses TIER_MODELS.heavy; no config override path
      expect(
        resolveVendorModel("google", { google: { model: "gemini-3.7-flash" } }, "heavy"),
      ).toBe(GOOGLE_MODELS.heavy);
    });
  });

  // Heavy weight tests for all vendors
  describe("heavy weight", () => {
    it("returns claude opus for heavy weight", () => {
      expect(resolveVendorModel("claude", {}, "heavy")).toBe("claude-opus-5-6");
    });

    it("heavy weight for claude ignores model config", () => {
      expect(
        resolveVendorModel("claude", { claude: { model: "claude-haiku-4-5" } }, "heavy"),
      ).toBe("claude-opus-5-6");
    });

    it("heavy weight for codex returns TIER_MODELS.codex.heavy", () => {
      expect(resolveVendorModel("codex", {}, "heavy")).toBe(TIER_MODELS.codex.heavy);
    });

    it("heavy weight for google returns gemini-4-carbon", () => {
      expect(resolveVendorModel("google", {}, "heavy")).toBe("gemini-4-carbon");
    });
  });

  // Top-level llm.model precedence tests
  describe("with top-level llm.model", () => {
    it("uses top-level model for claude over vendor-pinned", () => {
      const config = {
        model: "claude-haiku-4-5",
        claude: { model: "claude-sonnet-4-6" },
      };
      expect(resolveVendorModel("claude", config)).toBe("claude-haiku-4-5");
    });

    it("uses top-level model for claude when vendor-pinned is absent", () => {
      const config = { model: "claude-opus-4-7" };
      expect(resolveVendorModel("claude", config)).toBe("claude-opus-4-7");
    });

    it("falls back to vendor-pinned for claude when top-level is absent", () => {
      const config = { claude: { model: "claude-opus-4-7" } };
      expect(resolveVendorModel("claude", config)).toBe("claude-opus-4-7");
    });

    it("falls back to TIER_MODELS.standard for claude when neither is set", () => {
      expect(resolveVendorModel("claude", {})).toBe(TIER_MODELS.claude.standard);
    });

    it("expands shorthand alias from top-level model for claude", () => {
      const config = { model: "opus" };
      expect(resolveVendorModel("claude", config)).toBe("claude-opus-5-6");
    });

    it("uses top-level model for codex over vendor-pinned", () => {
      const config = {
        model: "gpt-4o",
        codex: { model: "gpt-5.5" },
      };
      expect(resolveVendorModel("codex", config)).toBe("gpt-4o");
    });

    it("uses top-level model for codex when vendor-pinned is absent", () => {
      const config = { model: "gpt-4o" };
      expect(resolveVendorModel("codex", config)).toBe("gpt-4o");
    });

    it("top-level model is ignored for light tier (lightModel-only path)", () => {
      // Light tier honors only lightModel, then falls back to TIER_MODELS.light.
      const config = {
        model: "claude-opus-4-7",
        claude: { model: "claude-opus-4-7" },
      };
      expect(resolveVendorModel("claude", config, "light")).toBe(TIER_MODELS.claude.light);
    });
  });
});

describe("loadClaudeConfig on the .ndx/ layout", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "claude-client-config-ndx-"));
    await mkdir(join(tmpDir, ".ndx"));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("reads .ndx/config.json and its local overlay, not a root .n-dx.json", async () => {
    await writeFile(join(tmpDir, ".ndx", "config.json"), JSON.stringify({ claude: { model: "claude-sonnet-5" } }));
    await writeFile(join(tmpDir, ".ndx", "config.local.json"), JSON.stringify({ claude: { api_key: "sk-ant-local" } }));
    await writeFile(join(tmpDir, ".n-dx.json"), JSON.stringify({ claude: { model: "claude-legacy" } }));

    const config = await loadClaudeConfig(tmpDir);
    expect(config.model).toBe("claude-sonnet-5");
    expect(config.api_key).toBe("sk-ant-local");
  });
});
