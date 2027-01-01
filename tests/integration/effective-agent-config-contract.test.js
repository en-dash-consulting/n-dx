/**
 * Contract: the `effective` block of `GET /api/llm/config` must describe what
 * `ndx work` actually does.
 *
 * The dashboard tells the user which vendor, provider and model a flagless run
 * will use. Web cannot import hench to ask — hench is the execution tier,
 * above the domain packages web depends on — so
 * `packages/web/src/server/effective-agent-config.ts` keeps a separately
 * maintained twin of hench's `resolveAgentModel` and of `cmdRun`'s provider
 * gate. A twin that drifts does not fail loudly: the page keeps rendering, and
 * keeps naming a model the run does not use. This test is what catches it.
 *
 * The matrix builds real project directories — `.n-dx.json` plus
 * `.hench/config.json` on the legacy layout — across every vendor and every
 * config shape that changes the answer, then runs each through both sides and
 * compares. Nothing here hardcodes an expected model id: the assertion is
 * agreement, and a fixture whose expected value had to be written down would
 * be pinning this test's opinion rather than hench's behaviour. Two vacuity
 * guards below keep "agreement" from meaning "both returned nothing".
 *
 * ## Why here rather than in cross-package-contracts.test.js
 *
 * The acceptance criterion this inherits named that file, but it is
 * deliberately dist-import-only — its header says so, and it has no
 * mkdtemp/tmpdir harness to build fixtures with. The pure symbol pin (that
 * hench exports `resolveAgentModel` at all) stays there; the fixture matrix
 * lives here, beside `llm-routing-config-roundtrip.test.js`, which is the
 * existing fixture-based analogue of exactly this shape.
 *
 * Imports are from `dist/` for the same reason the other cross-package tests
 * are: package-level vitest aliases resolve `@n-dx/*` to source, which would
 * bypass the compiled boundary these two packages actually meet at.
 *
 * @see packages/web/src/server/effective-agent-config.ts
 * @see packages/hench/src/cli/commands/agent-model.ts
 * @see packages/hench/src/cli/commands/provider-support.ts
 *
 * A further block pins the layering of `hench.review` and `hench.quickReview`
 * to `loadConfig`, invalid override files included.
 *
 * The last block pins a second twin in the same file: the rex folder
 * `ndx work --plan-queue` plans from (hench's `loadConfig` then
 * `resolveHenchRexDir`), which the plan-queue route compares with the
 * layout's rex folder before answering v1 or no-PRD without a spawn.
 *
 * @see packages/hench/src/store/paths.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  resolveAgentModel,
  isProviderSupported,
  DEFAULT_HENCH_CONFIG,
} from "../../packages/hench/dist/public.js";
import {
  readConfigSnapshot,
  readHenchQuickReview,
  readHenchReviewSettings,
  resolveEffectiveAgentConfig,
  resolveEffectiveHenchRexDir,
} from "../../packages/web/dist/server/effective-agent-config.js";
import { loadLLMConfig, DEFAULT_LLM_VENDOR, resolveLayout } from "../../packages/llm-client/dist/public.js";
import { resolveHenchRexDir } from "../../packages/hench/dist/store/paths.js";
// Not on hench's public API — reached through the documented `./dist/*`
// subpath, as `tests/e2e/hench-config-gate-contract.test.js` already does for
// the same schema. `loadConfig` is this test's oracle for what hench's own
// config loader resolves `provider`/`models` to — the step the matrix used to
// skip by handing `resolveAgentModel` a `models` literal instead.
import { HenchConfigSchema } from "../../packages/hench/dist/schema/validate.js";
import { loadConfig } from "../../packages/hench/dist/store/config.js";

const VENDORS = ["claude", "codex", "google", "local"];

/**
 * A model each vendor can actually run.
 *
 * hench's `resolveAgentModel` throws on a model pinned for a vendor that
 * cannot run it, so the matrix has to pin compatible ones — an incompatible
 * fixture would test the throw, not the chain. `local` is not in
 * `TIER_MODELS` (LM Studio serves whatever is loaded, so the tiers are empty
 * strings and any non-empty id is legitimate).
 */
const PINNED_MODEL = {
  claude: "claude-opus-5",
  codex: "gpt-5.6-sol",
  google: "gemini-2.5-pro",
  local: "qwen3-coder-30b",
};

/** A second, distinct compatible model, so precedence cases can tell the rungs apart. */
const OVERRIDE_MODEL = {
  claude: "claude-haiku-4-5",
  codex: "gpt-5.6-luna",
  google: "gemini-3.5-flash-lite",
  local: "llama-3.3-70b",
};

let projectDir;

beforeEach(async () => {
  projectDir = await mkdtemp(join(tmpdir(), "ndx-effective-contract-"));
});

afterEach(async () => {
  await rm(projectDir, { recursive: true, force: true });
});

/**
 * Write `.n-dx.json`, optionally `.n-dx.local.json`, and, when `henchConfig`
 * is given, `.hench/config.json`.
 */
async function seed(ndxConfig, henchConfig, localNdxConfig) {
  await writeFile(join(projectDir, ".n-dx.json"), JSON.stringify(ndxConfig, null, 2), "utf-8");
  if (localNdxConfig) {
    await writeFile(
      join(projectDir, ".n-dx.local.json"),
      JSON.stringify(localNdxConfig, null, 2),
      "utf-8",
    );
  }
  if (henchConfig) {
    await mkdir(join(projectDir, ".hench"), { recursive: true });
    await writeFile(
      join(projectDir, ".hench", "config.json"),
      JSON.stringify(henchConfig, null, 2),
      "utf-8",
    );
  }
}

/**
 * hench's own config, the way `cmdRun` gets it: `loadConfig` reads
 * `.hench/config.json` and merges in the `hench` sections of `.n-dx.json`
 * and `.n-dx.local.json` itself — nothing about that merge is re-done here.
 *
 * `loadConfig` throws when `.hench/config.json` doesn't exist at all (every
 * real project has one; `ndx init` writes it), which several shapes below
 * deliberately don't seed. Falling back to `DEFAULT_HENCH_CONFIG()` for that
 * case matches what a freshly initialized project's file would contain —
 * plain defaults, no override of its own — since none of those shapes also
 * puts an override in `.n-dx.json` (the ones that do seed an empty
 * `.hench/config.json` instead, so `loadConfig` actually runs its merge).
 */
async function henchConfigFor(dir, henchDir = join(dir, ".hench")) {
  try {
    return await loadConfig(henchDir, { onInvalid: "use-defaults" });
  } catch {
    return DEFAULT_HENCH_CONFIG();
  }
}

/**
 * The config shapes that change which rung wins.
 *
 * `legacy` and `legacy+modern` only exist for claude — the top-level
 * `claude.*` block is the only legacy namespace, and `resolveClaudeConfig`
 * folds it in per field with the modern key winning.
 */
function shapesFor(vendor) {
  const pinned = PINNED_MODEL[vendor];
  const override = OVERRIDE_MODEL[vendor];

  const shapes = [
    {
      name: "nothing configured",
      ndx: { llm: { vendor } },
      hench: undefined,
    },
    {
      name: "modern llm.<vendor>.model only",
      ndx: { llm: { vendor, [vendor]: { model: pinned } } },
      hench: undefined,
    },
    {
      name: "vendor-neutral llm.model set",
      ndx: { llm: { vendor, model: pinned } },
      hench: undefined,
    },
    {
      name: "llm.model outranks llm.<vendor>.model",
      ndx: { llm: { vendor, model: pinned, [vendor]: { model: override } } },
      hench: undefined,
    },
    {
      name: "hench.models.<vendor> set",
      ndx: { llm: { vendor } },
      hench: { models: { [vendor]: override } },
    },
    {
      name: "hench.models.<vendor> outranks llm.<vendor>.model",
      ndx: { llm: { vendor, [vendor]: { model: pinned } } },
      hench: { models: { [vendor]: override } },
    },
    {
      name: "hench.models set for another vendor only",
      ndx: { llm: { vendor, [vendor]: { model: pinned } } },
      hench: { models: { [vendor === "claude" ? "codex" : "claude"]: "some-other-model" } },
    },
    {
      name: "agent.execute routed to the heavy tier",
      ndx: { llm: { vendor, routes: { "agent.execute": "heavy" } } },
      hench: undefined,
    },
    {
      // `.hench/config.json` exists (as it always does — `ndx init` writes
      // it) but sets neither field itself, so the override is the only
      // source. An empty object still needs writing: `loadConfig` throws on
      // a missing file, which is not what "only in .n-dx.json" means.
      name: "hench.models.<vendor> set only in .n-dx.json",
      ndx: { llm: { vendor }, hench: { models: { [vendor]: override } } },
      hench: {},
    },
    {
      name: "hench.models.<vendor> set only in .n-dx.local.json",
      ndx: { llm: { vendor } },
      hench: {},
      localNdx: { hench: { models: { [vendor]: override } } },
    },
    {
      name: "hench.models.<vendor> set in both .hench/config.json and .n-dx.json — override wins",
      ndx: { llm: { vendor }, hench: { models: { [vendor]: override } } },
      hench: { models: { [vendor]: pinned } },
    },
    {
      // The override's `models` is invalid as a whole (an empty-string entry
      // fails hench's `.min(1)`), so both sides must revert the *entire*
      // field to the `.hench/config.json` value rather than keep the base
      // entry merged with a blanked-out override.
      name: "invalid .n-dx.json models override reverts to .hench/config.json value",
      ndx: { llm: { vendor }, hench: { models: { [vendor]: "" } } },
      hench: { models: { [vendor]: pinned } },
    },
    {
      // The mirror of the row above, and the one that actually bites: the
      // *base file* is the invalid one. hench drops `models` when it
      // validates `.hench/config.json`, so the override lands on a clean
      // slate and wins. A reader that merges the raw file instead keeps the
      // stale `gemini` key (never a vendor — the vendor is `google`), unions
      // it into the override's map, and voids the whole thing — reporting
      // the `llm.<vendor>.model` below while `ndx work` runs the override.
      name: "invalid .hench/config.json models does not void a valid .n-dx.json override",
      ndx: {
        llm: { vendor, [vendor]: { model: pinned } },
        hench: { models: { [vendor]: override } },
      },
      hench: { models: { gemini: "gemini-2.5-pro" } },
    },
  ];

  if (vendor === "claude") {
    shapes.push(
      {
        name: "legacy claude.* keys only",
        ndx: { llm: { vendor }, claude: { model: pinned } },
        hench: undefined,
      },
      {
        name: "legacy and modern claude keys both set",
        ndx: { llm: { vendor, claude: { model: pinned } }, claude: { model: override } },
        hench: undefined,
      },
    );
  }

  return shapes;
}

describe("web's effective-agent-config twin agrees with hench", () => {
  for (const vendor of VENDORS) {
    for (const shape of shapesFor(vendor)) {
      it(`${vendor}: ${shape.name}`, async () => {
        await seed(shape.ndx, shape.hench, shape.localNdx);

        const web = await resolveEffectiveAgentConfig(projectDir);

        // hench reads `.n-dx.json` (+ local overlay) through `loadLLMConfig`,
        // and `provider`/`models` through its own config loader — which
        // merges in the `hench` sections of both override files itself.
        const llmConfig = await loadLLMConfig(projectDir);
        const henchConfig = await henchConfigFor(projectDir);
        const hench = resolveAgentModel({
          vendor,
          henchModels: henchConfig.models,
          llmConfig,
        });

        expect(web.model).toBe(hench.model);
        expect(web.modelSource).toBe(hench.source);

        // Vacuity guard: `toBe` between two undefineds would pass for every
        // row above. A cloud vendor always resolves to some model id.
        if (vendor !== "local") {
          expect(typeof web.model).toBe("string");
          expect(web.model.length).toBeGreaterThan(0);
        }
        expect(["hench-override", "configured", "default"]).toContain(web.modelSource);
      });
    }
  }

  it("reports the vendor hench would resolve", async () => {
    // hench's `resolveLLMVendor` is `llmConfig.vendor ?? DEFAULT_LLM_VENDOR`
    // over llm-client's own constant, which is the rule restated here.
    for (const vendor of VENDORS) {
      await seed({ llm: { vendor } });
      expect((await resolveEffectiveAgentConfig(projectDir)).vendor).toBe(vendor);
    }

    await seed({});
    expect((await resolveEffectiveAgentConfig(projectDir)).vendor).toBe(DEFAULT_LLM_VENDOR);
  });

  it("covers every rung of the chain the route can reach", async () => {
    // Vacuity guard for the matrix as a whole: if a refactor made every shape
    // resolve to "default", every row above would still agree and the test
    // would be pinning nothing. All three reachable sources must appear.
    const seen = new Set();
    for (const vendor of VENDORS) {
      for (const shape of shapesFor(vendor)) {
        await seed(shape.ndx, shape.hench, shape.localNdx);
        seen.add((await resolveEffectiveAgentConfig(projectDir)).modelSource);
      }
    }
    expect([...seen].sort()).toEqual(["configured", "default", "hench-override"]);
  });
});

describe("web's hench.models reader agrees with hench's schema", () => {
  /**
   * The matrix above now runs both sides through hench's own config loader,
   * but only for `.hench/config.json` plus an optional `.n-dx.json`/
   * `.n-dx.local.json` override. This block isolates the base-file step on
   * its own: does web's reading of a bare `.hench/config.json` `models` field
   * agree with what `HenchConfigSchema` would accept? `.strict()` with
   * `z.string().min(1)` values, and `loadConfig`'s `onInvalid: "use-defaults"`
   * salvage drops each invalid *top-level* field, `models` being an optional
   * one the defaults do not carry. So one bad entry costs hench the whole
   * map, and web must discard it identically or it reports an override the
   * run will not apply.
   */
  const CASES = [
    { name: "all entries valid", models: { claude: "haiku", codex: "gpt-5.6-luna" } },
    { name: "unknown vendor key", models: { claude: "haiku", gemini: "gemini-2.5-pro" } },
    { name: "unknown key only", models: { nope: "x" } },
    { name: "non-string value", models: { claude: "haiku", codex: 123 } },
    { name: "empty-string value", models: { claude: "haiku", google: "" } },
    { name: "whitespace-only value", models: { claude: "   " } },
    { name: "empty map", models: {} },
  ];

  for (const { name, models } of CASES) {
    it(`${name}: web keeps the map only when hench's schema accepts it`, async () => {
      await seed({ llm: { vendor: "claude", claude: { model: "claude-opus-5" } } }, { models });

      // Does hench's own schema accept this `models` field?
      const schemaAccepts = HenchConfigSchema.shape.models.safeParse(models).success;

      const { model, modelSource } = await resolveEffectiveAgentConfig(projectDir);

      // A map hench rejects leaves no override, so the answer must fall
      // through to the configured llm.claude.model.
      const usedOverride = modelSource === "hench-override";
      const claudeEntry = typeof models.claude === "string" ? models.claude.trim() : "";
      expect(usedOverride).toBe(schemaAccepts && claudeEntry.length > 0);

      if (!usedOverride) {
        expect(model).toBe("claude-opus-5");
        expect(modelSource).toBe("configured");
      }
    });
  }

  it("exercises both an accepted and a rejected map", async () => {
    // Vacuity guard: the cases above must actually straddle the schema.
    const verdicts = CASES.map(
      (c) => HenchConfigSchema.shape.models.safeParse(c.models).success,
    );
    expect(verdicts).toContain(true);
    expect(verdicts).toContain(false);
  });
});

describe("web's provider switch agrees with hench's isProviderSupported", () => {
  /**
   * The provider hench runs: `provider` as hench's own `loadConfig` resolves it
   * (base file plus .n-dx.json / .n-dx.local.json overrides), then cmdRun's
   * switch — an unsupported "cli" becomes "api"; an unsupported "api" (codex)
   * is refused, so it is reported unchanged. The switch is inline in cmdRun and
   * not exported, so it is the one rule restated here; the loader is not.
   */
  async function henchProvider(vendor) {
    const configured = (await henchConfigFor(projectDir)).provider;
    return isProviderSupported(vendor, configured) || configured !== "cli" ? configured : "api";
  }

  for (const vendor of VENDORS) {
    for (const configured of ["cli", "api"]) {
      it(`${vendor} + provider=${configured}`, async () => {
        await seed({ llm: { vendor } }, { provider: configured });
        // Vacuity guard: the oracle must have read the seeded value.
        expect((await henchConfigFor(projectDir)).provider).toBe(configured);

        const { provider } = await resolveEffectiveAgentConfig(projectDir);
        expect(provider).toBe(await henchProvider(vendor));

        if (isProviderSupported(vendor, configured)) {
          // Supported: reported untouched.
          expect(provider).toBe(configured);
        } else if (configured === "cli") {
          // hench auto-switches an unsupported "cli"; the result must be one
          // hench accepts, checked against hench's own predicate rather than
          // against a literal restated here.
          expect(provider).toBe("api");
          expect(isProviderSupported(vendor, provider)).toBe(true);
        } else {
          // Unsupported "api" — codex only. hench refuses the run outright
          // rather than switching, so there is nothing to switch to and the
          // configured value is reported unchanged.
          expect(provider).toBe(configured);
          expect(isProviderSupported(vendor, provider)).toBe(false);
        }
      });
    }
  }

  for (const vendor of VENDORS) {
    for (const configured of ["cli", "api"]) {
      it(`${vendor} + hench.provider=${configured} set only in .n-dx.json`, async () => {
        // `.hench/config.json` exists (every real project has one) but sets
        // no provider of its own, so `.n-dx.json`'s `hench.provider` is the
        // only source — the documented override path, same as `models`.
        await seed({ llm: { vendor }, hench: { provider: configured } }, {});
        expect((await henchConfigFor(projectDir)).provider).toBe(configured);

        const { provider } = await resolveEffectiveAgentConfig(projectDir);
        expect(provider).toBe(await henchProvider(vendor));

        if (isProviderSupported(vendor, configured)) {
          expect(provider).toBe(configured);
        } else if (configured === "cli") {
          expect(provider).toBe("api");
          expect(isProviderSupported(vendor, provider)).toBe(true);
        } else {
          expect(provider).toBe(configured);
          expect(isProviderSupported(vendor, provider)).toBe(false);
        }
      });
    }
  }

  for (const vendor of VENDORS) {
    for (const configured of ["cli", "api"]) {
      it(`${vendor} + hench.provider=${configured} set only in .n-dx.local.json`, async () => {
        await seed({ llm: { vendor } }, {});
        await writeFile(
          join(projectDir, ".n-dx.local.json"),
          JSON.stringify({ hench: { provider: configured } }, null, 2),
          "utf-8",
        );
        expect((await henchConfigFor(projectDir)).provider).toBe(configured);
        expect((await resolveEffectiveAgentConfig(projectDir)).provider).toBe(await henchProvider(vendor));
      });
    }
  }

  it("an invalid hench.provider override reverts to the .hench/config.json value on both sides", async () => {
    await seed({ llm: { vendor: "claude" }, hench: { provider: "bogus" } }, { provider: "api" });
    expect((await henchConfigFor(projectDir)).provider).toBe("api");
    expect((await resolveEffectiveAgentConfig(projectDir)).provider).toBe("api");
  });

  it("judges each override file on its own: an invalid local provider or models keeps the shared one", async () => {
    await seed(
      { llm: { vendor: "claude" }, hench: { provider: "api", models: { claude: OVERRIDE_MODEL.claude } } },
      { provider: "cli" },
      { hench: { provider: "bogus", models: { claude: "" } } },
    );
    const hench = await henchConfigFor(projectDir);
    expect(hench.provider).toBe("api");
    const web = await resolveEffectiveAgentConfig(projectDir);
    expect(web.provider).toBe(hench.provider);
    expect(web.model).toBe(hench.models.claude);
  });

  it("defaults to hench's own default provider when .hench/config.json is absent", async () => {
    await seed({ llm: { vendor: "claude" } });
    expect((await resolveEffectiveAgentConfig(projectDir)).provider).toBe("cli");
  });

  it("exercises both the pass-through and the auto-switch branch", async () => {
    // Vacuity guard: the matrix above must actually reach the switch.
    await seed({ llm: { vendor: "google" } }, { provider: "cli" });
    expect((await resolveEffectiveAgentConfig(projectDir)).provider).toBe("api");

    await seed({ llm: { vendor: "claude" } }, { provider: "cli" });
    expect((await resolveEffectiveAgentConfig(projectDir)).provider).toBe("cli");
  });
});

describe("web's review and quickReview readers agree with hench's loadConfig", () => {
  // Per section: a valid base, a valid partial override, and one that mixes a
  // refused value with a valid one that must not count.
  const SECTIONS = {
    review: {
      read: readHenchReviewSettings,
      base: { mode: "pair", vendor: "codex", rounds: 3 },
      partial: { rounds: 1 },
      invalid: { mode: "off", rounds: 9 },
    },
    quickReview: {
      read: (snapshot) => readHenchQuickReview(snapshot).settings,
      base: { enabled: true, reviews: 5 },
      partial: { reviews: 2 },
      invalid: { enabled: false, reviews: 9 },
    },
  };

  for (const [key, { read, base, partial, invalid }] of Object.entries(SECTIONS)) {
    // [name, .hench/config.json, .n-dx.json, .n-dx.local.json, what hench must resolve]
    const CASES = [
      ["nothing saved", undefined, undefined, undefined, undefined],
      ["base only", base, undefined, undefined, base],
      ["valid layers merge", base, partial, undefined, { ...base, ...partial }],
      ["invalid shared override", base, invalid, undefined, base],
      ["invalid local override", base, undefined, invalid, base],
      ["invalid shared under a valid local", base, invalid, partial, { ...base, ...partial }],
      ["valid shared under an invalid local", base, partial, invalid, { ...base, ...partial }],
      ["invalid base", invalid, undefined, undefined, undefined],
      ["invalid base under a valid override", invalid, partial, undefined, partial],
      ["base not an object", "on", partial, undefined, partial],
      ["override not an object", base, "on", undefined, base],
      ["override an array", base, [], undefined, base],
      ["override null", base, null, undefined, base],
      ["null field in an override", base, { ...partial, [Object.keys(base)[0]]: null }, undefined, base],
    ];

    for (const [name, hench, shared, local, expected] of CASES) {
      it(`${key}: ${name}`, async () => {
        const section = (value) => (value === undefined ? {} : { [key]: value });
        await seed({ hench: section(shared) }, section(hench), { hench: section(local) });

        // Vacuity guard: the oracle resolves what the case says, not a fallback for a failed load.
        const warnings = [];
        const config = await loadConfig(join(projectDir, ".hench"), {
          onInvalid: "use-defaults",
          // The seeded base also lacks fields hench requires, which warns on its own.
          onWarning: (message) => { if (message.includes(key)) warnings.push(message); },
        });
        expect(config[key]).toEqual(expected);

        const snapshot = readConfigSnapshot(projectDir);
        const settings = read(snapshot);
        const values = Object.fromEntries(Object.entries(settings).map(([field, { value }]) => [field, value]));
        expect(values).toEqual(config[key] ?? {});

        // The files web says hench ignores are the ones hench warns about, in the same order.
        if (key === "quickReview") {
          const { ignored } = readHenchQuickReview(snapshot);
          expect(warnings).toHaveLength(ignored.length);
          ignored.forEach(({ origin }, i) => expect(warnings[i]).toContain(` in ${snapshot.fileNames[origin]} `));
        }
      });
    }
  }
});

describe("contract: the rex folder the queue planner reads", () => {
  /**
   * Seed one layout's files. `hench` is `.hench/config.json` (or the `.ndx`
   * layout's), `undefined` to leave it absent; `shared` and `local` are the
   * `hench` sections of the project config and its local overlay.
   */
  async function seedLayout({ ndx = false, hench, shared, local }) {
    if (ndx) await mkdir(join(projectDir, ".ndx", "rex"), { recursive: true });
    const layout = resolveLayout(projectDir);
    expect(layout.mode).toBe(ndx ? "ndx" : "legacy");
    await mkdir(layout.henchDir, { recursive: true });
    if (hench !== undefined) await writeFile(join(layout.henchDir, "config.json"), JSON.stringify(hench), "utf-8");
    if (shared !== undefined) await writeFile(layout.configFile, JSON.stringify({ hench: shared }), "utf-8");
    if (local !== undefined) await writeFile(layout.localConfigFile, JSON.stringify({ hench: local }), "utf-8");
    return layout;
  }

  /** hench's own answer: the read `cmdPlanQueue` does. */
  async function henchRexDir(layout) {
    return resolveHenchRexDir(projectDir, (await henchConfigFor(projectDir, layout.henchDir)).rexDir);
  }

  const SHAPES = [
    ["legacy layout, no .hench/config.json", {}],
    ["legacy layout, rexDir .rex", { hench: { rexDir: ".rex" } }],
    ["legacy layout, rexDir elsewhere in .hench/config.json", { hench: { rexDir: "prd/elsewhere" } }],
    ["legacy layout, rexDir elsewhere in .n-dx.json", { hench: {}, shared: { rexDir: "prd/elsewhere" } }],
    ["legacy layout, .n-dx.local.json wins", { hench: { rexDir: "a" }, shared: { rexDir: "b" }, local: { rexDir: "c" } }],
    ["legacy layout, .n-dx.local.json sets .rex back", { hench: { rexDir: "a" }, shared: { rexDir: "b" }, local: { rexDir: ".rex" } }],
    [".ndx layout, rexDir .rex", { ndx: true, hench: { rexDir: ".rex" } }],
    [".ndx layout, rexDir .ndx/rex", { ndx: true, hench: { rexDir: ".ndx/rex" } }],
    [".ndx layout, rexDir elsewhere in the project config", { ndx: true, hench: { rexDir: ".rex" }, shared: { rexDir: "custom" } }],
  ];

  for (const [name, shape] of SHAPES) {
    it(`${name}: web and hench resolve the same folder`, async () => {
      const layout = await seedLayout(shape);
      expect(resolveEffectiveHenchRexDir(projectDir)).toBe(await henchRexDir(layout));
    });
  }

  it("covers both a folder the layout owns and one it does not", async () => {
    // Vacuity guard: agreement must include the case the route treats differently.
    const own = await seedLayout({ ndx: true, hench: { rexDir: ".ndx/rex" } });
    expect(resolveEffectiveHenchRexDir(projectDir)).toBe(own.rexDir);
    await writeFile(join(own.henchDir, "config.json"), JSON.stringify({ rexDir: "custom" }), "utf-8");
    expect(resolveEffectiveHenchRexDir(projectDir)).toBe(join(projectDir, "custom"));
  });

  it("answers undefined, never a guess, where hench salvages: an unparseable config.json or a non-string rexDir", async () => {
    const layout = await seedLayout({});
    await writeFile(join(layout.henchDir, "config.json"), "{ not json", "utf-8");
    expect(resolveEffectiveHenchRexDir(projectDir)).toBeUndefined();
    await writeFile(join(layout.henchDir, "config.json"), JSON.stringify({ rexDir: ".rex" }), "utf-8");
    await writeFile(layout.configFile, JSON.stringify({ hench: { rexDir: 7 } }), "utf-8");
    expect(resolveEffectiveHenchRexDir(projectDir)).toBeUndefined();
  });
});
