import { createRequire } from "node:module";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  resolveInitLLMSelection,
  promptLLMSelection,
  isInteractiveTerminal,
  validateInitFlags,
  SUPPORTED_PROVIDERS,
  PROVIDER_LABELS,
  LLM_MODEL_CATALOG,
  getModelsForVendor,
  getRecommendedModel,
} from "../../packages/core/init-llm.js";

describe("resolveInitLLMSelection", () => {
  // ── Flag precedence ──────────────────────────────────────────────────────

  describe("flags take precedence over existing config", () => {
    it("uses provider from flag even when config has a different vendor", () => {
      const result = resolveInitLLMSelection({
        flags: { provider: "codex" },
        existingConfig: { vendor: "claude", model: "claude-sonnet-4-6" },
        isTTY: true,
      });
      expect(result.provider).toBe("codex");
      expect(result.providerSource).toBe("flag");
    });

    it("uses model from flag even when config has a different model", () => {
      const result = resolveInitLLMSelection({
        flags: { provider: "claude", model: "claude-opus-4-20250514" },
        existingConfig: { vendor: "claude", model: "claude-sonnet-4-6" },
        isTTY: true,
      });
      expect(result.model).toBe("claude-opus-4-20250514");
      expect(result.modelSource).toBe("flag");
    });

    it("uses both provider and model from flags when both are given", () => {
      const result = resolveInitLLMSelection({
        flags: { provider: "codex", model: "gpt-5.5" },
        existingConfig: {},
        isTTY: true,
      });
      expect(result.provider).toBe("codex");
      expect(result.providerSource).toBe("flag");
      expect(result.model).toBe("gpt-5.5");
      expect(result.modelSource).toBe("flag");
      expect(result.needsProviderPrompt).toBe(false);
      expect(result.needsModelPrompt).toBe(false);
    });
  });

  // ── Existing config skips prompting ──────────────────────────────────────

  describe("existing config: re-prompts for both provider and model on TTY", () => {
    it("shows both provider and model prompts so user can confirm/change", () => {
      const result = resolveInitLLMSelection({
        flags: {},
        existingConfig: { vendor: "claude", model: "claude-sonnet-4-6" },
        isTTY: true,
      });
      expect(result.provider).toBe("claude");
      expect(result.providerSource).toBe("config");
      expect(result.model).toBe("claude-sonnet-4-6");
      expect(result.modelSource).toBe("config");
      expect(result.needsProviderPrompt).toBe(true);   // re-prompt on TTY
      expect(result.needsModelPrompt).toBe(true);      // re-prompt on TTY
    });

    it("shows both prompts for codex", () => {
      const result = resolveInitLLMSelection({
        flags: {},
        existingConfig: { vendor: "codex", model: "gpt-5.5" },
        isTTY: true,
      });
      expect(result.provider).toBe("codex");
      expect(result.providerSource).toBe("config");
      expect(result.model).toBe("gpt-5.5");
      expect(result.modelSource).toBe("config");
      expect(result.needsProviderPrompt).toBe(true);
      expect(result.needsModelPrompt).toBe(true);
    });

    it("suppresses provider re-prompt when --provider flag is given", () => {
      const result = resolveInitLLMSelection({
        flags: { provider: "codex" },
        existingConfig: { vendor: "codex", model: "gpt-5.5" },
        isTTY: true,
      });
      expect(result.needsProviderPrompt).toBe(false);
      expect(result.needsModelPrompt).toBe(true);   // model still re-prompted
    });

    it("suppresses model re-prompt when --model flag is given", () => {
      const result = resolveInitLLMSelection({
        flags: { model: "claude-opus-4-20250514" },
        existingConfig: { vendor: "claude", model: "claude-sonnet-4-6" },
        isTTY: true,
      });
      expect(result.needsProviderPrompt).toBe(true);   // provider still re-prompted
      expect(result.needsModelPrompt).toBe(false);
    });

    it("suppresses both prompts when both flags are given", () => {
      const result = resolveInitLLMSelection({
        flags: { provider: "codex", model: "gpt-5.5" },
        existingConfig: { vendor: "codex", model: "gpt-5.5" },
        isTTY: true,
      });
      expect(result.needsProviderPrompt).toBe(false);
      expect(result.needsModelPrompt).toBe(false);
    });

    it("skips all re-prompts in non-TTY (existing values used as-is)", () => {
      const result = resolveInitLLMSelection({
        flags: {},
        existingConfig: { vendor: "codex", model: "gpt-5.5" },
        isTTY: false,
      });
      expect(result.needsProviderPrompt).toBe(false);
      expect(result.needsModelPrompt).toBe(false);
    });
  });

  // ── Missing model triggers model-only prompt ─────────────────────────────

  describe("missing model: both provider and model prompts shown on TTY", () => {
    it("shows both prompts when vendor exists but model is absent", () => {
      const result = resolveInitLLMSelection({
        flags: {},
        existingConfig: { vendor: "claude" },
        isTTY: true,
      });
      expect(result.provider).toBe("claude");
      expect(result.providerSource).toBe("config");
      expect(result.model).toBeUndefined();
      expect(result.needsProviderPrompt).toBe(true);
      expect(result.needsModelPrompt).toBe(true);
    });

    it("shows both prompts when vendor exists but model is undefined", () => {
      const result = resolveInitLLMSelection({
        flags: {},
        existingConfig: { vendor: "codex", model: undefined },
        isTTY: true,
      });
      expect(result.provider).toBe("codex");
      expect(result.providerSource).toBe("config");
      expect(result.needsProviderPrompt).toBe(true);
      expect(result.needsModelPrompt).toBe(true);
    });

    it("skips model prompt but still shows provider prompt when --model flag is given", () => {
      const result = resolveInitLLMSelection({
        flags: { model: "claude-opus-4-20250514" },
        existingConfig: { vendor: "claude" },
        isTTY: true,
      });
      expect(result.provider).toBe("claude");
      expect(result.providerSource).toBe("config");
      expect(result.model).toBe("claude-opus-4-20250514");
      expect(result.modelSource).toBe("flag");
      expect(result.needsProviderPrompt).toBe(true);   // --model flag doesn't suppress provider
      expect(result.needsModelPrompt).toBe(false);
    });
  });

  // ── Non-TTY environments ─────────────────────────────────────────────────

  describe("non-TTY environments skip prompts and use defaults/flags", () => {
    it("skips all prompts in non-TTY even when nothing is configured", () => {
      const result = resolveInitLLMSelection({
        flags: {},
        existingConfig: {},
        isTTY: false,
      });
      expect(result.needsProviderPrompt).toBe(false);
      expect(result.needsModelPrompt).toBe(false);
    });

    it("uses flags in non-TTY when provided", () => {
      const result = resolveInitLLMSelection({
        flags: { provider: "codex", model: "gpt-5.5" },
        existingConfig: {},
        isTTY: false,
      });
      expect(result.provider).toBe("codex");
      expect(result.model).toBe("gpt-5.5");
      expect(result.providerSource).toBe("flag");
      expect(result.modelSource).toBe("flag");
      expect(result.needsProviderPrompt).toBe(false);
      expect(result.needsModelPrompt).toBe(false);
    });

    it("uses existing config in non-TTY", () => {
      const result = resolveInitLLMSelection({
        flags: {},
        existingConfig: { vendor: "claude", model: "claude-sonnet-4-6" },
        isTTY: false,
      });
      expect(result.provider).toBe("claude");
      expect(result.model).toBe("claude-sonnet-4-6");
      expect(result.needsProviderPrompt).toBe(false);
      expect(result.needsModelPrompt).toBe(false);
    });

    it("skips model prompt in non-TTY even when vendor exists but model is absent", () => {
      const result = resolveInitLLMSelection({
        flags: {},
        existingConfig: { vendor: "codex" },
        isTTY: false,
      });
      expect(result.provider).toBe("codex");
      expect(result.providerSource).toBe("config");
      expect(result.needsProviderPrompt).toBe(false);
      expect(result.needsModelPrompt).toBe(false);
    });
  });

  // ── Fresh init (no config, no flags) ─────────────────────────────────────

  describe("fresh init with no config and no flags", () => {
    it("needs both prompts in TTY mode", () => {
      const result = resolveInitLLMSelection({
        flags: {},
        existingConfig: {},
        isTTY: true,
      });
      expect(result.provider).toBeUndefined();
      expect(result.model).toBeUndefined();
      expect(result.needsProviderPrompt).toBe(true);
      expect(result.needsModelPrompt).toBe(true);
    });
  });

  // ── Provider flag without model ──────────────────────────────────────────

  describe("provider flag without model", () => {
    it("needs model prompt in TTY when only provider flag is given", () => {
      const result = resolveInitLLMSelection({
        flags: { provider: "claude" },
        existingConfig: {},
        isTTY: true,
      });
      expect(result.provider).toBe("claude");
      expect(result.providerSource).toBe("flag");
      expect(result.model).toBeUndefined();
      expect(result.needsProviderPrompt).toBe(false);
      expect(result.needsModelPrompt).toBe(true);
    });

    it("skips model prompt in non-TTY when only provider flag is given", () => {
      const result = resolveInitLLMSelection({
        flags: { provider: "codex" },
        existingConfig: {},
        isTTY: false,
      });
      expect(result.provider).toBe("codex");
      expect(result.providerSource).toBe("flag");
      expect(result.needsProviderPrompt).toBe(false);
      expect(result.needsModelPrompt).toBe(false);
    });
  });

  // ── Edge cases ───────────────────────────────────────────────────────────

  describe("edge cases", () => {
    it("handles empty string model in config as missing", () => {
      const result = resolveInitLLMSelection({
        flags: {},
        existingConfig: { vendor: "claude", model: "" },
        isTTY: true,
      });
      expect(result.needsModelPrompt).toBe(true);
    });

    it("flag model overrides config model even when provider comes from config", () => {
      const result = resolveInitLLMSelection({
        flags: { model: "claude-haiku-4-20250414" },
        existingConfig: { vendor: "claude", model: "claude-sonnet-4-6" },
        isTTY: true,
      });
      expect(result.provider).toBe("claude");
      expect(result.providerSource).toBe("config");
      expect(result.model).toBe("claude-haiku-4-20250414");
      expect(result.modelSource).toBe("flag");
    });

    it("flag provider with config model from different vendor needs model prompt", () => {
      // Switching vendors means the old model is irrelevant
      const result = resolveInitLLMSelection({
        flags: { provider: "codex" },
        existingConfig: { vendor: "claude", model: "claude-sonnet-4-6" },
        isTTY: true,
      });
      expect(result.provider).toBe("codex");
      expect(result.providerSource).toBe("flag");
      // Model from config is for claude, not codex — should not carry over
      expect(result.model).toBeUndefined();
      expect(result.needsModelPrompt).toBe(true);
    });
  });
});

// ─── promptLLMSelection ───────────────────────────────────────────────────────

describe("promptLLMSelection", () => {
  // ── Pass-through (no prompting needed) ────────────────────────────────────

  describe("passes through existing values when no prompts are needed", () => {
    it("returns config-resolved provider and model unchanged", async () => {
      const resolution = {
        provider: "claude",
        model: "claude-sonnet-4-6",
        providerSource: "config",
        modelSource: "config",
        needsProviderPrompt: false,
        needsModelPrompt: false,
      };
      const result = await promptLLMSelection(resolution);
      expect(result).toEqual({
        provider: "claude",
        model: "claude-sonnet-4-6",
        providerSource: "config",
        modelSource: "config",
        cancelled: false,
      });
    });

    it("returns flag-resolved provider and model unchanged", async () => {
      const resolution = {
        provider: "codex",
        model: "gpt-5.5",
        providerSource: "flag",
        modelSource: "flag",
        needsProviderPrompt: false,
        needsModelPrompt: false,
      };
      const result = await promptLLMSelection(resolution);
      expect(result).toEqual({
        provider: "codex",
        model: "gpt-5.5",
        providerSource: "flag",
        modelSource: "flag",
        cancelled: false,
      });
    });

    it("strips needsProviderPrompt and needsModelPrompt from output", async () => {
      const resolution = {
        provider: "claude",
        model: "claude-sonnet-4-6",
        providerSource: "config",
        modelSource: "config",
        needsProviderPrompt: false,
        needsModelPrompt: false,
      };
      const result = await promptLLMSelection(resolution);
      expect(result).not.toHaveProperty("needsProviderPrompt");
      expect(result).not.toHaveProperty("needsModelPrompt");
      expect(result).toHaveProperty("cancelled", false);
    });
  });

  // ── Provider prompting ────────────────────────────────────────────────────

  describe("prompts for provider when needsProviderPrompt is true", () => {
    it("sets provider and providerSource from prompt result", async () => {
      const resolution = {
        provider: undefined,
        model: undefined,
        providerSource: undefined,
        modelSource: undefined,
        needsProviderPrompt: true,
        needsModelPrompt: true,
      };
      const result = await promptLLMSelection(resolution, {
        promptProvider: async () => "codex",
        promptModel: async () => "gpt-5.5",
      });
      expect(result.provider).toBe("codex");
      expect(result.providerSource).toBe("prompt");
    });

    it("marks providerSource as 'prompt' not 'flag' or 'config'", async () => {
      const resolution = {
        provider: undefined,
        model: undefined,
        providerSource: undefined,
        modelSource: undefined,
        needsProviderPrompt: true,
        needsModelPrompt: true,
      };
      const result = await promptLLMSelection(resolution, {
        promptProvider: async () => "claude",
        promptModel: async () => undefined,
      });
      expect(result.providerSource).toBe("prompt");
    });
  });

  // ── Model prompting ──────────────────────────────────────────────────────

  describe("prompts for model when needsModelPrompt is true", () => {
    it("sets model and modelSource from prompt result", async () => {
      const resolution = {
        provider: "claude",
        model: undefined,
        providerSource: "config",
        modelSource: undefined,
        needsProviderPrompt: false,
        needsModelPrompt: true,
      };
      const result = await promptLLMSelection(resolution, {
        promptModel: async () => "claude-opus-4-20250514",
      });
      expect(result.model).toBe("claude-opus-4-20250514");
      expect(result.modelSource).toBe("prompt");
      // Provider stays from config
      expect(result.provider).toBe("claude");
      expect(result.providerSource).toBe("config");
    });

    it("passes provider to model prompt function", async () => {
      const resolution = {
        provider: "codex",
        model: undefined,
        providerSource: "flag",
        modelSource: undefined,
        needsProviderPrompt: false,
        needsModelPrompt: true,
      };
      let receivedProvider;
      await promptLLMSelection(resolution, {
        promptModel: async (provider) => {
          receivedProvider = provider;
          return "gpt-5.5";
        },
      });
      expect(receivedProvider).toBe("codex");
    });

    it("passes newly-prompted provider to model prompt", async () => {
      const resolution = {
        provider: undefined,
        model: undefined,
        providerSource: undefined,
        modelSource: undefined,
        needsProviderPrompt: true,
        needsModelPrompt: true,
      };
      let receivedProvider;
      await promptLLMSelection(resolution, {
        promptProvider: async () => "claude",
        promptModel: async (provider) => {
          receivedProvider = provider;
          return "claude-sonnet-4-6";
        },
      });
      expect(receivedProvider).toBe("claude");
    });
  });

  // ── Cancellation ─────────────────────────────────────────────────────────

  describe("handles prompt cancellation gracefully", () => {
    it("skips model prompt when provider prompt is cancelled", async () => {
      const resolution = {
        provider: undefined,
        model: undefined,
        providerSource: undefined,
        modelSource: undefined,
        needsProviderPrompt: true,
        needsModelPrompt: true,
      };
      const modelPrompt = vi.fn();
      const result = await promptLLMSelection(resolution, {
        promptProvider: async () => undefined,
        promptModel: modelPrompt,
      });
      expect(result.provider).toBeUndefined();
      expect(result.providerSource).toBeUndefined();
      expect(result.cancelled).toBe(true);
      expect(modelPrompt).not.toHaveBeenCalled();
    });

    it("keeps existing values when model prompt is cancelled", async () => {
      const resolution = {
        provider: "claude",
        model: undefined,
        providerSource: "config",
        modelSource: undefined,
        needsProviderPrompt: false,
        needsModelPrompt: true,
      };
      const result = await promptLLMSelection(resolution, {
        promptModel: async () => undefined,
      });
      expect(result.provider).toBe("claude");
      expect(result.providerSource).toBe("config");
      expect(result.model).toBeUndefined();
      expect(result.modelSource).toBeUndefined();
      expect(result.cancelled).toBe(true);
    });

    it("keeps existing provider and does NOT cancel when Esc pressed on provider re-prompt", async () => {
      const resolution = {
        provider: "codex",
        model: "gpt-5.5",
        providerSource: "config",
        modelSource: "config",
        needsProviderPrompt: true,
        needsModelPrompt: true,
      };
      const modelPrompt = vi.fn();
      const result = await promptLLMSelection(resolution, {
        promptProvider: async () => undefined,  // simulate Esc
        promptModel: modelPrompt,
      });
      expect(result.cancelled).toBe(false);
      expect(result.provider).toBe("codex");
      expect(result.providerSource).toBe("config");
      // model prompt should still run after provider is kept
      expect(modelPrompt).toHaveBeenCalled();
    });

    it("resets model when user switches to a different vendor", async () => {
      const resolution = {
        provider: "codex",
        model: "gpt-5.5",
        providerSource: "config",
        modelSource: "config",
        needsProviderPrompt: true,
        needsModelPrompt: true,
      };
      let receivedModelDefault;
      await promptLLMSelection(resolution, {
        promptProvider: async () => "claude",   // switch vendor
        promptModel: async (provider, existing) => {
          receivedModelDefault = existing;
          return "claude-sonnet-5";
        },
      });
      // After switching from codex to claude, old gpt-5.5 model should be cleared
      expect(receivedModelDefault).toBeUndefined();
    });

    it("keeps existing config model and does NOT cancel when Esc pressed on re-prompt", async () => {
      // When model was already in config, Esc/Ctrl+C means "keep what I had".
      const resolution = {
        provider: "claude",
        model: "claude-sonnet-4-6",
        providerSource: "config",
        modelSource: "config",
        needsProviderPrompt: false,
        needsModelPrompt: true,
      };
      const result = await promptLLMSelection(resolution, {
        promptModel: async () => undefined,  // simulate Esc
      });
      expect(result.cancelled).toBe(false);
      expect(result.model).toBe("claude-sonnet-4-6");
      expect(result.modelSource).toBe("config");
    });

    it("passes existing model to promptModel so it can be pre-selected", async () => {
      const resolution = {
        provider: "codex",
        model: "gpt-5.5",
        providerSource: "config",
        modelSource: "config",
        needsProviderPrompt: false,
        needsModelPrompt: true,
      };
      let receivedExisting;
      await promptLLMSelection(resolution, {
        promptModel: async (provider, existing) => {
          receivedExisting = existing;
          return existing;
        },
      });
      expect(receivedExisting).toBe("gpt-5.5");
    });

    it("sets cancelled to false when no prompts are needed", async () => {
      const resolution = {
        provider: "claude",
        model: "claude-sonnet-4-6",
        providerSource: "config",
        modelSource: "config",
        needsProviderPrompt: false,
        needsModelPrompt: false,
      };
      const result = await promptLLMSelection(resolution);
      expect(result.cancelled).toBe(false);
    });

    it("sets cancelled to false when all prompts succeed", async () => {
      const resolution = {
        provider: undefined,
        model: undefined,
        providerSource: undefined,
        modelSource: undefined,
        needsProviderPrompt: true,
        needsModelPrompt: true,
      };
      const result = await promptLLMSelection(resolution, {
        promptProvider: async () => "codex",
        promptModel: async () => "gpt-5.5",
      });
      expect(result.cancelled).toBe(false);
    });

    it("sets cancelled when model prompt is cancelled after successful provider prompt", async () => {
      const resolution = {
        provider: undefined,
        model: undefined,
        providerSource: undefined,
        modelSource: undefined,
        needsProviderPrompt: true,
        needsModelPrompt: true,
      };
      const result = await promptLLMSelection(resolution, {
        promptProvider: async () => "claude",
        promptModel: async () => undefined,
      });
      expect(result.provider).toBe("claude");
      expect(result.providerSource).toBe("prompt");
      expect(result.model).toBeUndefined();
      expect(result.cancelled).toBe(true);
    });
  });

  // ── Both prompts in sequence ──────────────────────────────────────────────

  describe("runs both prompts in sequence for fresh init", () => {
    it("sets both provider and model with 'prompt' source", async () => {
      const resolution = {
        provider: undefined,
        model: undefined,
        providerSource: undefined,
        modelSource: undefined,
        needsProviderPrompt: true,
        needsModelPrompt: true,
      };
      const result = await promptLLMSelection(resolution, {
        promptProvider: async () => "codex",
        promptModel: async () => "gpt-5.5",
      });
      expect(result).toEqual({
        provider: "codex",
        model: "gpt-5.5",
        providerSource: "prompt",
        modelSource: "prompt",
        cancelled: false,
      });
    });

    it("calls promptProvider before promptModel", async () => {
      const callOrder = [];
      const resolution = {
        provider: undefined,
        model: undefined,
        providerSource: undefined,
        modelSource: undefined,
        needsProviderPrompt: true,
        needsModelPrompt: true,
      };
      await promptLLMSelection(resolution, {
        promptProvider: async () => {
          callOrder.push("provider");
          return "claude";
        },
        promptModel: async () => {
          callOrder.push("model");
          return "claude-sonnet-4-6";
        },
      });
      expect(callOrder).toEqual(["provider", "model"]);
    });
  });

  // ── No-prompt flags ───────────────────────────────────────────────────────

  describe("does not invoke prompts when flags fully resolve selection", () => {
    it("never calls prompt functions when nothing needs prompting", async () => {
      const resolution = {
        provider: "claude",
        model: "claude-sonnet-4-6",
        providerSource: "flag",
        modelSource: "flag",
        needsProviderPrompt: false,
        needsModelPrompt: false,
      };
      const providerPrompt = vi.fn();
      const modelPrompt = vi.fn();
      await promptLLMSelection(resolution, {
        promptProvider: providerPrompt,
        promptModel: modelPrompt,
      });
      expect(providerPrompt).not.toHaveBeenCalled();
      expect(modelPrompt).not.toHaveBeenCalled();
    });
  });

  // ── Return shape ──────────────────────────────────────────────────────────

  describe("returns normalized selection object", () => {
    it("always has exactly five keys", async () => {
      const resolution = {
        provider: undefined,
        model: undefined,
        providerSource: undefined,
        modelSource: undefined,
        needsProviderPrompt: false,
        needsModelPrompt: false,
      };
      const result = await promptLLMSelection(resolution);
      expect(Object.keys(result).sort()).toEqual(
        ["cancelled", "model", "modelSource", "provider", "providerSource"],
      );
    });
  });
});

// ─── isInteractiveTerminal ────────────────────────────────────────────────────

describe("isInteractiveTerminal", () => {
  const originalIsTTY = process.stdin.isTTY;
  const originalCI = process.env.CI;

  afterEach(() => {
    // Restore original values
    if (originalIsTTY === undefined) {
      delete process.stdin.isTTY;
    } else {
      process.stdin.isTTY = originalIsTTY;
    }
    if (originalCI === undefined) {
      delete process.env.CI;
    } else {
      process.env.CI = originalCI;
    }
  });

  it("returns false when stdin is not a TTY", () => {
    process.stdin.isTTY = false;
    delete process.env.CI;
    expect(isInteractiveTerminal()).toBe(false);
  });

  it("returns false when stdin.isTTY is undefined (piped input)", () => {
    delete process.stdin.isTTY;
    delete process.env.CI;
    expect(isInteractiveTerminal()).toBe(false);
  });

  it("returns false when CI environment variable is set", () => {
    process.stdin.isTTY = true;
    process.env.CI = "true";
    expect(isInteractiveTerminal()).toBe(false);
  });

  it("returns false when CI is set to any truthy string", () => {
    process.stdin.isTTY = true;
    process.env.CI = "1";
    expect(isInteractiveTerminal()).toBe(false);
  });

  it("returns true when stdin is TTY and CI is not set", () => {
    process.stdin.isTTY = true;
    delete process.env.CI;
    expect(isInteractiveTerminal()).toBe(true);
  });
});

// ─── Provider Labels (keyboard-driven select) ───────────────────────────────

describe("PROVIDER_LABELS", () => {
  it("has a label for every supported provider", () => {
    for (const provider of SUPPORTED_PROVIDERS) {
      expect(
        PROVIDER_LABELS[provider],
        `Missing label for provider '${provider}'`,
      ).toBeTruthy();
    }
  });

  it("includes both codex and claude as selectable options", () => {
    expect(PROVIDER_LABELS).toHaveProperty("codex");
    expect(PROVIDER_LABELS).toHaveProperty("claude");
  });

  it("labels are friendly display strings, not raw keys", () => {
    // Labels should be more descriptive than the raw key
    for (const [key, label] of Object.entries(PROVIDER_LABELS)) {
      expect(label.length, `Label for '${key}' should be longer than the key`).toBeGreaterThan(key.length);
      expect(typeof label).toBe("string");
    }
  });

  it("codex label is Codex (OpenAI)", () => {
    expect(PROVIDER_LABELS.codex).toBe("Codex (OpenAI)");
  });

  it("claude label is Claude (Anthropic)", () => {
    expect(PROVIDER_LABELS.claude).toBe("Claude (Anthropic)");
  });
});

// ─── LLM Model Catalog ──────────────────────────────────────────────────────

describe("LLM_MODEL_CATALOG", () => {
  it("has entries for both supported providers", () => {
    expect(LLM_MODEL_CATALOG).toHaveProperty("codex");
    expect(LLM_MODEL_CATALOG).toHaveProperty("claude");
  });

  it("each vendor has at least one model (local is exempt — model list is fetched live from server)", () => {
    for (const [vendor, models] of Object.entries(LLM_MODEL_CATALOG)) {
      if (vendor === "local") continue; // local: no static catalog; list fetched from /v1/models at init time
      expect(models.length, `${vendor} should have at least one model`).toBeGreaterThanOrEqual(1);
    }
  });

  it("each vendor has exactly one recommended model (local is exempt)", () => {
    for (const [vendor, models] of Object.entries(LLM_MODEL_CATALOG)) {
      if (vendor === "local") continue;
      const recommended = models.filter((m) => m.recommended);
      expect(
        recommended.length,
        `${vendor} should have exactly one recommended model`,
      ).toBe(1);
    }
  });

  it("every model has an id, label, and recommended field", () => {
    for (const [vendor, models] of Object.entries(LLM_MODEL_CATALOG)) {
      for (const model of models) {
        expect(model.id, `${vendor} model missing id`).toBeTruthy();
        expect(model.label, `${vendor} model missing label`).toBeTruthy();
        expect(
          typeof model.recommended,
          `${vendor}/${model.id} missing explicit recommended field`,
        ).toBe("boolean");
      }
    }
  });

  it("model IDs are unique within each vendor", () => {
    for (const [vendor, models] of Object.entries(LLM_MODEL_CATALOG)) {
      const ids = models.map((m) => m.id);
      expect(
        new Set(ids).size,
        `${vendor} has duplicate model IDs`,
      ).toBe(ids.length);
    }
  });

  // Contract tests: recommended defaults match known runtime defaults
  it("recommended Claude model is claude-sonnet-5-6, and it is the only one", () => {
    const recommended = LLM_MODEL_CATALOG.claude.filter((m) => m.recommended);
    expect(recommended.map((m) => m.id)).toEqual(["claude-sonnet-5-6"]);
  });

  it("lists the Claude 5.6 and 5.5 lines, both Fables and both Haikus", () => {
    expect(LLM_MODEL_CATALOG.claude.map((m) => m.id)).toEqual([
      "claude-sonnet-5-6",
      "claude-opus-5-6",
      "claude-sonnet-5-5",
      "claude-opus-5-5",
      "claude-fable-5-2",
      "claude-fable-5-1",
      "claude-haiku-5-5",
      "claude-haiku-4-5",
    ]);
  });

  it("lists the current Codex and Google models", () => {
    const codex = LLM_MODEL_CATALOG.codex.map((m) => m.id);
    for (const id of ["gpt-6.2-sol", "gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.1-terra"]) expect(codex).toContain(id);
    const google = LLM_MODEL_CATALOG.google.map((m) => m.id);
    for (const id of ["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.6-flash"]) {
      expect(google).toContain(id);
    }
  });

  it("recommended Codex model is gpt-6.2-sol", () => {
    const recommended = LLM_MODEL_CATALOG.codex.find((m) => m.recommended);
    expect(recommended.id).toBe("gpt-6.2-sol");
  });
});

describe("getModelsForVendor", () => {
  it("returns model list for known vendor", () => {
    const models = getModelsForVendor("claude");
    expect(Array.isArray(models)).toBe(true);
    expect(models.length).toBeGreaterThanOrEqual(1);
  });

  it("returns undefined for unknown vendor", () => {
    expect(getModelsForVendor("unknown-vendor")).toBeUndefined();
  });

  it("returns same reference as catalog entry", () => {
    expect(getModelsForVendor("codex")).toBe(LLM_MODEL_CATALOG.codex);
  });
});

describe("getRecommendedModel", () => {
  it("returns recommended model for claude", () => {
    const recommended = getRecommendedModel("claude");
    expect(recommended).toBeDefined();
    expect(recommended.recommended).toBe(true);
    expect(recommended.id).toBe("claude-sonnet-5-6");
  });

  it("returns recommended model for codex", () => {
    const recommended = getRecommendedModel("codex");
    expect(recommended).toBeDefined();
    expect(recommended.recommended).toBe(true);
    expect(recommended.id).toBe("gpt-6.2-sol");
  });

  it("returns undefined for unknown vendor", () => {
    expect(getRecommendedModel("unknown-vendor")).toBeUndefined();
  });
});

// ─── Model prompt integration (via promptLLMSelection) ───────────────────────

describe("promptLLMSelection model prompt integration", () => {
  describe("default model prompt returns model from catalog", () => {
    it("returns the recommended Codex model without interactive prompt in non-TTY mode", async () => {
      const resolution = {
        provider: "codex",
        model: undefined,
        providerSource: "flag",
        modelSource: undefined,
        needsProviderPrompt: false,
        needsModelPrompt: true,
      };
      const result = await promptLLMSelection(resolution);
      expect(result.model).toBe("gpt-6.2-sol");
      expect(result.modelSource).toBe("prompt");
    });
  });

  describe("model prompt receives correct provider after provider selection", () => {
    it("passes newly-prompted provider to default model prompt", async () => {
      const resolution = {
        provider: undefined,
        model: undefined,
        providerSource: undefined,
        modelSource: undefined,
        needsProviderPrompt: true,
        needsModelPrompt: true,
      };
      // Inject provider prompt but use default model prompt
      const result = await promptLLMSelection(resolution, {
        promptProvider: async () => "codex",
        // No promptModel override — uses default, which selects the recommended catalog model
      });
      expect(result.provider).toBe("codex");
      expect(result.model).toBe("gpt-6.2-sol");
      expect(result.modelSource).toBe("prompt");
    });
  });

  describe("injected model prompt still works for multi-model vendors", () => {
    it("allows override prompt to select a non-recommended model", async () => {
      const resolution = {
        provider: "claude",
        model: undefined,
        providerSource: "config",
        modelSource: undefined,
        needsProviderPrompt: false,
        needsModelPrompt: true,
      };
      const result = await promptLLMSelection(resolution, {
        promptModel: async () => "claude-opus-4-20250514",
      });
      expect(result.model).toBe("claude-opus-4-20250514");
      expect(result.modelSource).toBe("prompt");
    });
  });

  describe("default model prompt returns undefined for unknown vendor", () => {
    it("returns undefined model for unknown vendor", async () => {
      const resolution = {
        provider: "unknown-vendor",
        model: undefined,
        providerSource: "flag",
        modelSource: undefined,
        needsProviderPrompt: false,
        needsModelPrompt: true,
      };
      // Default model prompt will check catalog, find nothing, return undefined
      const result = await promptLLMSelection(resolution);
      expect(result.model).toBeUndefined();
      expect(result.modelSource).toBeUndefined();
    });
  });
});

// ─── validateInitFlags ──────────────────────────────────────────────────────────

describe("validateInitFlags", () => {
  // ── No errors for valid combinations ──────────────────────────────────────

  describe("accepts valid flag combinations", () => {
    it("returns no errors when no flags are provided", () => {
      const { errors, warnings } = validateInitFlags({});
      expect(errors).toEqual([]);
      expect(warnings).toEqual([]);
    });

    it("returns no errors for --provider alone", () => {
      const { errors } = validateInitFlags({ provider: "claude" });
      expect(errors).toEqual([]);
    });

    it("returns no errors for --provider + --model (matching vendor)", () => {
      const { errors } = validateInitFlags({ provider: "claude", model: "claude-sonnet-4-6" });
      expect(errors).toEqual([]);
    });

    it("returns no errors for --claude-model alone", () => {
      const { errors } = validateInitFlags({ claudeModel: "claude-sonnet-4-6" });
      expect(errors).toEqual([]);
    });

    it("returns no errors for --codex-model alone", () => {
      const { errors } = validateInitFlags({ codexModel: "gpt-5.5" });
      expect(errors).toEqual([]);
    });

    it("returns no errors for --provider=claude + --claude-model (same vendor)", () => {
      const { errors } = validateInitFlags({ provider: "claude", claudeModel: "claude-sonnet-4-6" });
      expect(errors).toEqual([]);
    });

    it("returns no errors for --provider=codex + --codex-model (same vendor)", () => {
      const { errors } = validateInitFlags({ provider: "codex", codexModel: "gpt-5.5" });
      expect(errors).toEqual([]);
    });
  });

  // ── Vendor-specific flags work independently of --provider ──────────────

  describe("allows vendor-specific flags independently of --provider", () => {
    it("accepts --provider=codex + --claude-model (cross-vendor)", () => {
      const { errors } = validateInitFlags({ provider: "codex", claudeModel: "claude-sonnet-4-6" });
      expect(errors).toEqual([]);
    });

    it("accepts --provider=claude + --codex-model (cross-vendor)", () => {
      const { errors } = validateInitFlags({ provider: "claude", codexModel: "gpt-5.5" });
      expect(errors).toEqual([]);
    });

    it("accepts both --claude-model and --codex-model together", () => {
      const { errors } = validateInitFlags({ claudeModel: "claude-sonnet-4-6", codexModel: "gpt-5.5" });
      expect(errors).toEqual([]);
    });

    it("accepts --provider + --claude-model + --codex-model (all three)", () => {
      const { errors } = validateInitFlags({
        provider: "codex",
        claudeModel: "claude-sonnet-4-6",
        codexModel: "gpt-5.5",
      });
      expect(errors).toEqual([]);
    });
  });

  // ── Vendor-specific + generic --model is still ambiguous ──────────────────

  describe("rejects vendor-specific flag combined with generic --model", () => {
    it("errors when --claude-model and --model are both set", () => {
      const { errors } = validateInitFlags({ claudeModel: "claude-sonnet-4-6", model: "claude-opus-4-20250514" });
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("Cannot set both --claude-model and --model");
    });

    it("errors when --codex-model and --model are both set", () => {
      const { errors } = validateInitFlags({ codexModel: "gpt-5.5", model: "gpt-5.5" });
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("Cannot set both --codex-model and --model");
    });
  });

  // ── Unknown model warnings ────────────────────────────────────────────────

  describe("warns on unknown model IDs", () => {
    it("warns when --model is not in vendor catalog", () => {
      const { errors, warnings } = validateInitFlags({ provider: "claude", model: "claude-custom-v99" });
      expect(errors).toEqual([]);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('Unknown model "claude-custom-v99"');
      expect(warnings[0]).toContain("Proceeding anyway");
    });

    it("warns when --codex-model is not in codex catalog", () => {
      const { errors, warnings } = validateInitFlags({ codexModel: "gpt-custom-v99" });
      expect(errors).toEqual([]);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('Unknown model "gpt-custom-v99"');
      expect(warnings[0]).toContain("codex");
    });

    it("warns when --claude-model is not in claude catalog", () => {
      const { errors, warnings } = validateInitFlags({ claudeModel: "claude-custom-v99" });
      expect(errors).toEqual([]);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('Unknown model "claude-custom-v99"');
      expect(warnings[0]).toContain("claude");
    });

    it.each(["claude-sonnet-5-6", "claude-opus-5-6", "claude-sonnet-5-5", "claude-opus-5-5"])(
      "does not warn when model %s is in vendor catalog",
      (model) => {
        const { warnings } = validateInitFlags({ provider: "claude", model });
        expect(warnings).toEqual([]);
      },
    );

    it("does not warn when claude model is a legacy alias", () => {
      const { warnings } = validateInitFlags({ provider: "claude", model: "claude-sonnet-4-6" });
      expect(warnings).toEqual([]);
    });

    it.each(["claude-sonnet-5", "claude-opus-5", "claude-fable-5"])(
      "does not warn when a project is still pinned to superseded %s",
      (claudeModel) => {
        const { errors, warnings } = validateInitFlags({ claudeModel });
        expect(errors).toEqual([]);
        expect(warnings).toEqual([]);
      },
    );

    it("does not warn when codex model is in codex catalog", () => {
      const { warnings } = validateInitFlags({ codexModel: "gpt-5.5" });
      expect(warnings).toEqual([]);
    });

    it("does not warn when codex model is a legacy alias", () => {
      const { warnings } = validateInitFlags({ codexModel: "gpt-5-codex" });
      expect(warnings).toEqual([]);
    });

    it("includes known model IDs in warning message", () => {
      const { warnings } = validateInitFlags({ provider: "claude", model: "unknown-model" });
      expect(warnings[0]).toContain("claude-sonnet-5-6");
    });

    it("does not warn when there are errors (skips catalog check)", () => {
      const { warnings } = validateInitFlags({
        claudeModel: "unknown-model",
        model: "some-model",
      });
      // Has an error (--claude-model + --model ambiguous), so catalog check is skipped
      expect(warnings).toEqual([]);
    });

    it("warns independently for each vendor-specific flag", () => {
      const { errors, warnings } = validateInitFlags({
        claudeModel: "claude-custom-v99",
        codexModel: "gpt-custom-v99",
      });
      expect(errors).toEqual([]);
      expect(warnings).toHaveLength(2);
      expect(warnings[0]).toContain('Unknown model "claude-custom-v99"');
      expect(warnings[0]).toContain("claude");
      expect(warnings[1]).toContain('Unknown model "gpt-custom-v99"');
      expect(warnings[1]).toContain("codex");
    });
  });

  // ── Return shape ──────────────────────────────────────────────────────────

  describe("returns correct shape", () => {
    it("always returns errors and warnings arrays", () => {
      const result = validateInitFlags({});
      expect(Array.isArray(result.errors)).toBe(true);
      expect(Array.isArray(result.warnings)).toBe(true);
      expect(Object.keys(result).sort()).toEqual(["errors", "warnings"]);
    });
  });

  // ── Google model flag ──────────────────────────────────────────────────────

  describe("google model flag", () => {
    it("accepts --google-model alone without errors", () => {
      const { errors } = validateInitFlags({ googleModel: "gemini-2.5-pro" });
      expect(errors).toEqual([]);
    });

    it("errors when --google-model and --model are both set", () => {
      const { errors } = validateInitFlags({ googleModel: "gemini-2.5-pro", model: "gemini-2.5-pro" });
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("Cannot set both --google-model and --model");
    });

    it("warns when --google-model is not in google catalog", () => {
      const { errors, warnings } = validateInitFlags({ googleModel: "gemini-custom-v99" });
      expect(errors).toEqual([]);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('Unknown model "gemini-custom-v99"');
      expect(warnings[0]).toContain("google");
      expect(warnings[0]).toContain("Proceeding anyway");
    });

    it("does not warn when --google-model is in catalog", () => {
      const { warnings } = validateInitFlags({ googleModel: "gemini-2.5-pro" });
      expect(warnings).toEqual([]);
    });

    it("accepts --provider=google + --google-model (same vendor)", () => {
      const { errors } = validateInitFlags({ provider: "google", googleModel: "gemini-2.5-pro" });
      expect(errors).toEqual([]);
    });

    it("--google-model alone implies google as effective provider for --model check", () => {
      const { errors, warnings } = validateInitFlags({ googleModel: "gemini-2.5-pro", model: "gemini-2.5-pro" });
      // Combination is ambiguous — error, not warning
      expect(errors).toHaveLength(1);
    });
  });
});

// ─── google provider in SUPPORTED_PROVIDERS ──────────────────────────────────

describe("google provider", () => {
  it("google is in SUPPORTED_PROVIDERS", () => {
    expect(SUPPORTED_PROVIDERS).toContain("google");
  });

  it("PROVIDER_LABELS has google label", () => {
    expect(PROVIDER_LABELS).toHaveProperty("google");
    expect(PROVIDER_LABELS.google).toBe("Gemini (Google)");
  });

  it("LLM_MODEL_CATALOG has google entry", () => {
    expect(LLM_MODEL_CATALOG).toHaveProperty("google");
    expect(Array.isArray(LLM_MODEL_CATALOG.google)).toBe(true);
    expect(LLM_MODEL_CATALOG.google.length).toBeGreaterThanOrEqual(1);
  });

  it("google catalog has exactly one recommended model", () => {
    const recommended = LLM_MODEL_CATALOG.google.filter((m) => m.recommended);
    expect(recommended).toHaveLength(1);
  });

  it("google recommended model is gemini-4-carbon", () => {
    const recommended = getRecommendedModel("google");
    expect(recommended).toBeDefined();
    expect(recommended.id).toBe("gemini-4-carbon");
  });

  it("resolveInitLLMSelection re-prompts both provider and model for existing google config on TTY", () => {
    const result = resolveInitLLMSelection({
      flags: {},
      existingConfig: { vendor: "google", model: "gemini-2.5-pro" },
      isTTY: true,
    });
    expect(result.provider).toBe("google");
    expect(result.providerSource).toBe("config");
    expect(result.model).toBe("gemini-2.5-pro");
    expect(result.needsProviderPrompt).toBe(true);
    expect(result.needsModelPrompt).toBe(true);
  });

  it("promptLLMSelection works end-to-end for google", async () => {
    const resolution = {
      provider: undefined,
      model: undefined,
      providerSource: undefined,
      modelSource: undefined,
      needsProviderPrompt: true,
      needsModelPrompt: true,
    };
    const result = await promptLLMSelection(resolution, {
      promptProvider: async () => "google",
      promptModel: async () => "gemini-2.5-flash",
    });
    expect(result.provider).toBe("google");
    expect(result.model).toBe("gemini-2.5-flash");
    expect(result.providerSource).toBe("prompt");
    expect(result.modelSource).toBe("prompt");
    expect(result.cancelled).toBe(false);
  });

  it("default model prompt auto-selects recommended google model in non-TTY", async () => {
    const resolution = {
      provider: "google",
      model: undefined,
      providerSource: "flag",
      modelSource: undefined,
      needsProviderPrompt: false,
      needsModelPrompt: true,
    };
    const result = await promptLLMSelection(resolution);
    expect(result.model).toBe("gemini-4-carbon");
    expect(result.modelSource).toBe("prompt");
  });
});

// ─── local provider model prompt ─────────────────────────────────────────────

describe("local provider model prompt", () => {
  describe("resolveInitLLMSelection: local always prompts on TTY", () => {
    it("sets needsModelPrompt=true even when model is already in config", () => {
      const result = resolveInitLLMSelection({
        flags: {},
        existingConfig: { vendor: "local", model: "qwen2.5-coder-32b" },
        isTTY: true,
      });
      expect(result.provider).toBe("local");
      expect(result.model).toBe("qwen2.5-coder-32b");
      expect(result.modelSource).toBe("config");
      expect(result.needsModelPrompt).toBe(true);
    });

    it("sets needsModelPrompt=true when model is not set", () => {
      const result = resolveInitLLMSelection({
        flags: {},
        existingConfig: { vendor: "local" },
        isTTY: true,
      });
      expect(result.provider).toBe("local");
      expect(result.needsModelPrompt).toBe(true);
    });

    it("suppresses model prompt when --model flag is given", () => {
      const result = resolveInitLLMSelection({
        flags: { model: "llama-3.1-8b-instruct" },
        existingConfig: { vendor: "local", model: "qwen2.5-coder-32b" },
        isTTY: true,
      });
      expect(result.model).toBe("llama-3.1-8b-instruct");
      expect(result.modelSource).toBe("flag");
      expect(result.needsModelPrompt).toBe(false);
    });

    it("does not set needsModelPrompt for local in non-TTY", () => {
      const result = resolveInitLLMSelection({
        flags: {},
        existingConfig: { vendor: "local", model: "qwen2.5-coder-32b" },
        isTTY: false,
      });
      expect(result.needsModelPrompt).toBe(false);
    });
  });

  describe("promptLLMSelection: local uses promptLocalModel injection (live fetch in production)", () => {
    it("calls injected promptLocalModel instead of promptModel for local provider", async () => {
      const resolution = {
        provider: "local",
        model: undefined,
        providerSource: "flag",
        modelSource: undefined,
        needsProviderPrompt: false,
        needsModelPrompt: true,
      };
      const modelPrompt = vi.fn();
      const localModelPrompt = vi.fn().mockResolvedValue("qwen2.5-coder-32b");
      await promptLLMSelection(resolution, {
        promptModel: modelPrompt,
        promptLocalModel: localModelPrompt,
      });
      expect(modelPrompt).not.toHaveBeenCalled();
      expect(localModelPrompt).toHaveBeenCalledWith(undefined);
    });

    it("passes existing model as default to promptLocalModel", async () => {
      const resolution = {
        provider: "local",
        model: "qwen2.5-coder-32b",
        providerSource: "config",
        modelSource: "config",
        needsProviderPrompt: false,
        needsModelPrompt: true,
      };
      let receivedExisting;
      await promptLLMSelection(resolution, {
        promptLocalModel: async (existing) => {
          receivedExisting = existing;
          return existing;
        },
      });
      expect(receivedExisting).toBe("qwen2.5-coder-32b");
    });

    it("sets model and modelSource when local prompt returns a name", async () => {
      const resolution = {
        provider: "local",
        model: undefined,
        providerSource: "prompt",
        modelSource: undefined,
        needsProviderPrompt: false,
        needsModelPrompt: true,
      };
      const result = await promptLLMSelection(resolution, {
        promptLocalModel: async () => "llama-3.1-8b-instruct",
      });
      expect(result.model).toBe("llama-3.1-8b-instruct");
      expect(result.modelSource).toBe("prompt");
      expect(result.cancelled).toBe(false);
    });

    it("does NOT set cancelled when local prompt returns undefined (blank = optional)", async () => {
      const resolution = {
        provider: "local",
        model: "qwen2.5-coder-32b",
        providerSource: "config",
        modelSource: "config",
        needsProviderPrompt: false,
        needsModelPrompt: true,
      };
      const result = await promptLLMSelection(resolution, {
        promptLocalModel: async () => undefined,
      });
      expect(result.cancelled).toBe(false);
      expect(result.model).toBeUndefined();
      expect(result.modelSource).toBeUndefined();
    });
  });
});


describe("Codex re-init preserves historical pins", () => {
  it.each(["gpt-5.5", "gpt-5.4", "gpt-5.6-terra", "gpt-5.6-sol", "gpt-5.6-luna"])("keeps %s without prompting for a replacement", async (model) => {
    const existingConfig = { vendor: "codex", model };
    const resolution = resolveInitLLMSelection({ flags: {}, existingConfig, isTTY: false });
    expect(resolution.needsModelPrompt).toBe(false);
    expect((await promptLLMSelection(resolution)).model).toBe(model);
    expect(existingConfig).toEqual({ vendor: "codex", model });
  });
});


it("preselects an out-of-catalog saved pin on interactive re-init", async () => {
  const originalTTY = process.stdin.isTTY;
  const originalCI = process.env.CI;
  const prompt = vi.fn(async (options) => ({ model: options.choices[options.initial].name }));
  const Enquirer = createRequire(new URL("../../packages/core/init-llm.js", import.meta.url))("enquirer");
  const promptSpy = vi.spyOn(Enquirer.prototype, "prompt").mockImplementation(prompt);
  try {
    process.stdin.isTTY = true;
    delete process.env.CI;
    const resolution = resolveInitLLMSelection({
      flags: { provider: "codex" }, existingConfig: { vendor: "codex", model: "gpt-5.6-terra" }, isTTY: true,
    });
    expect((await promptLLMSelection(resolution)).model).toBe("gpt-5.6-terra");
    expect(prompt).toHaveBeenCalledOnce();
    expect(LLM_MODEL_CATALOG.codex.some((m) => m.id === "gpt-5.6-terra")).toBe(false);
  } finally {
    if (originalTTY === undefined) delete process.stdin.isTTY;
    else process.stdin.isTTY = originalTTY;
    if (originalCI === undefined) delete process.env.CI;
    else process.env.CI = originalCI;
    promptSpy.mockRestore();
  }
});
