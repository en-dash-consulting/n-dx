/**
 * Cross-package contract tests.
 *
 * These tests verify that gateway modules in consumer packages (hench, web)
 * re-export symbols that actually exist in upstream packages (rex, sourcevision).
 * They import from the **built** dist/ artifacts — not source .ts files — to
 * catch contract breaks at the package boundary where they matter most.
 *
 * Why here (monorepo root) instead of inside each package?
 * - Package-level tests use vitest aliases that resolve to source .ts files,
 *   bypassing the compiled dist/ boundary. These tests exercise the real
 *   compiled exports that npm consumers and other packages see.
 * - Cross-package contract tests belong to neither package — they test the
 *   *boundary* between packages, not internal behavior.
 *
 * @see packages/hench/src/prd/rex-gateway.ts
 * @see packages/web/src/server/rex-gateway.ts
 * @see packages/web/src/server/domain-gateway.ts
 */

import { describe, it, expect } from "vitest";

// ---------------------------------------------------------------------------
// rex public API contract
// ---------------------------------------------------------------------------

describe("rex public API contract", () => {
  /** @type {Record<string, unknown>} */
  let rexPublic;

  it("can import rex public API", async () => {
    rexPublic = await import("../../packages/rex/dist/public.js");
    expect(rexPublic).toBeDefined();
  });

  // Core exports that hench and web depend on
  const REQUIRED_REX_EXPORTS = [
    // Store
    { name: "resolveStore", type: "function" },
    // Schema version
    { name: "SCHEMA_VERSION", type: "string" },
    { name: "isCompatibleSchema", type: "function" },
    { name: "assertSchemaVersion", type: "function" },
    // Tree utilities
    { name: "findItem", type: "function" },
    { name: "walkTree", type: "function" },
    { name: "diffTrees", type: "function" },
    { name: "collectAllIds", type: "function" },
    { name: "insertChild", type: "function" },
    { name: "updateInTree", type: "function" },
    { name: "removeFromTree", type: "function" },
    // Task selection
    { name: "findNextTask", type: "function" },
    { name: "findActionableTasks", type: "function" },
    { name: "collectCompletedIds", type: "function" },
    // Timestamps & auto-completion
    { name: "computeTimestampUpdates", type: "function" },
    { name: "allChildrenSuccessful", type: "function" },
    { name: "findAutoCompletions", type: "function" },
    { name: "reconcileAutoCompletions", type: "function" },
    // Merge
    { name: "validateMerge", type: "function" },
    { name: "previewMerge", type: "function" },
    { name: "mergeItems", type: "function" },
    { name: "validateChangesMerge", type: "function" },
    { name: "mergeChanges", type: "function" },
    // v2 model and product reports
    { name: "loadPrdModel", type: "function" },
    { name: "productReport", type: "function" },
    { name: "capabilityReport", type: "function" },
    { name: "computeEdges", type: "function" },
    { name: "indexTree", type: "function" },
    { name: "isOpenChange", type: "function" },
    { name: "isAppliedChange", type: "function" },
    { name: "specHash", type: "function" },
    { name: "nodeSpec", type: "function" },
    // Analytics
    { name: "computeEpicStats", type: "function" },
    { name: "computeHealthScore", type: "function" },
    // Reorganize & reshape
    { name: "detectReorganizations", type: "function" },
    { name: "applyProposals", type: "function" },
    { name: "applyReshape", type: "function" },
    { name: "reasonForReshape", type: "function" },
    // MCP server
    { name: "createRexMcpServer", type: "function" },
    // Constants
    { name: "PRIORITY_ORDER", type: "object" },
    { name: "LEVEL_HIERARCHY", type: "object" },
    { name: "VALID_LEVELS", type: "object" },
    { name: "VALID_STATUSES", type: "object" },
  ];

  for (const { name, type } of REQUIRED_REX_EXPORTS) {
    it(`exports "${name}" as ${type}`, async () => {
      if (!rexPublic) {
        rexPublic = await import("../../packages/rex/dist/public.js");
      }
      const value = rexPublic[name];
      expect(value, `rex public API is missing "${name}"`).toBeDefined();
      if (type === "function") {
        expect(typeof value).toBe("function");
      } else if (type === "string") {
        expect(typeof value).toBe("string");
      } else {
        // "object" — arrays, plain objects, Sets, etc.
        expect(value).not.toBeNull();
        expect(typeof value).toBe("object");
      }
    });
  }
});

// ---------------------------------------------------------------------------
// sourcevision public API contract
// ---------------------------------------------------------------------------

describe("sourcevision public API contract", () => {
  /** @type {Record<string, unknown>} */
  let svPublic;

  it("can import sourcevision public API", async () => {
    svPublic = await import("../../packages/sourcevision/dist/public.js");
    expect(svPublic).toBeDefined();
  });

  const REQUIRED_SV_EXPORTS = [
    { name: "createSourcevisionMcpServer", type: "function" },
    { name: "SV_SCHEMA_VERSION", type: "string" },
    { name: "DATA_FILES", type: "object" },
    { name: "ALL_DATA_FILES", type: "object" },
  ];

  for (const { name, type } of REQUIRED_SV_EXPORTS) {
    it(`exports "${name}" as ${type}`, async () => {
      if (!svPublic) {
        svPublic = await import("../../packages/sourcevision/dist/public.js");
      }
      const value = svPublic[name];
      expect(value, `sourcevision public API is missing "${name}"`).toBeDefined();
      if (type === "function") {
        expect(typeof value).toBe("function");
      } else if (type === "string") {
        expect(typeof value).toBe("string");
      } else {
        expect(value).not.toBeNull();
        expect(typeof value).toBe("object");
      }
    });
  }
});

// ---------------------------------------------------------------------------
// web ↔ sourcevision data-file mirror
// ---------------------------------------------------------------------------

/**
 * `packages/web/src/shared/data-files.ts` restates sourcevision's
 * `DATA_FILES` rather than importing it, and has to: web reaches sourcevision
 * only through `server/domain-gateway.ts`, and the viewer is bundled for the
 * browser, so neither layer can import a Node package for a constant.
 *
 * Two copies of one fact drift silently, and this pair did — it sat four
 * entries behind, so `classifications.json`, `project-profile.json`,
 * `sdlc-profile.json` and `infrastructure.json` were never mtime-watched (no
 * live reload when they changed) and were missing from `GET /data`. The viewer
 * genuinely reads classifications, so that one was a live defect rather than a
 * latent one.
 *
 * Nothing caught it: the existing export checks above assert `DATA_FILES` is
 * *present*, not that the two agree. This does.
 */
describe("web ↔ sourcevision data-file mirror", () => {
  it("web mirrors sourcevision's DATA_FILES exactly", async () => {
    const sv = await import("../../packages/sourcevision/dist/schema/data-files.js");
    const web = await import("../../packages/web/dist/shared/data-files.js");

    expect(
      web.DATA_FILES,
      [
        "packages/web/src/shared/data-files.ts has drifted from",
        "packages/sourcevision/src/schema/data-files.ts.",
        "",
        "A data file missing from the web mirror is never mtime-watched, so the",
        "dashboard does not live-reload when it changes, and it is absent from",
        "GET /data. Adding a data file means editing both files in the same change.",
      ].join("\n"),
    ).toEqual(sv.DATA_FILES);
  });

  it("agrees on the supplementary files too", async () => {
    const sv = await import("../../packages/sourcevision/dist/schema/data-files.js");
    const web = await import("../../packages/web/dist/shared/data-files.js");

    expect([...web.SUPPLEMENTARY_FILES]).toEqual([...sv.SUPPLEMENTARY_FILES]);
  });
});

// ---------------------------------------------------------------------------
// hench → rex gateway contract
// ---------------------------------------------------------------------------

describe("hench → rex gateway contract", () => {
  /** @type {Record<string, unknown>} */
  let gateway;

  it("can import hench rex-gateway", async () => {
    gateway = await import("../../packages/hench/dist/prd/rex-gateway.js");
    expect(gateway).toBeDefined();
  });

  /**
   * Every symbol that hench re-exports from rex must be a real function
   * (or constant) that rex's compiled output actually provides. If rex
   * renames or removes a symbol, this test catches it before the agent
   * loop encounters a runtime TypeError.
   */
  const GATEWAY_FUNCTIONS = [
    "resolveStore",
    "takeSaveFileReport",
    "isCompatibleSchema",
    "assertSchemaVersion",
    "findItem",
    "walkTree",
    "findNextTask",
    "findActionableTasks",
    "collectCompletedIds",
    "explainSelection",
    "matchesAssignee",
    // v2 work selection — what get_next_task runs on a v2 tree
    "prdLayout",
    "isChangeLayerStore",
    "findNextWorkTask",
    "findActionableWork",
    "resolveWorkById",
    "openChangeTasks",
    // v2 agent brief
    "buildChangeBrief",
    // the change folder's image attachments the brief lists
    "listAttachments",
    // v2 completion — what update_task_status runs on a v2 tree
    "completeV2Work",
    // v2 applied changes — a failure after the completion keeps an applied change's completion
    "isAppliedChange",
    "indexTree",
    "enclosingChangeIds",
    // the Inbox hold `--task` refuses on
    "awaitsPlacement",
    // v2 reader — which untracked intent files a completion's state.yaml holds rows for
    "loadPrdModel",
    "openClaimsStore",
    "resolveClaimHolder",
    "computeTimestampUpdates",
    "allChildrenSuccessful",
    "findAutoCompletions",
    "findParentResets",
    "collectRequirements",
    "validateAutomatedRequirements",
    "formatRequirementsValidation",
    "isRootLevel",
    "isWorkItem",
    "loadAcknowledged",
    "saveAcknowledged",
    "acknowledgeFinding",
    "resolveActor",
    "validateRunSettings",
    "repointCommits",
  ];

  const GATEWAY_CONSTANTS = [
    "SCHEMA_VERSION",
    "PRD_TREE_DIRNAME",
    "TREE_META_FILENAME",
    "PRD_CACHE_DIRNAME",
    "SELF_HEAL_TAG",
  ];

  for (const name of GATEWAY_FUNCTIONS) {
    it(`re-exports "${name}" as a function`, async () => {
      if (!gateway) {
        gateway = await import("../../packages/hench/dist/prd/rex-gateway.js");
      }
      expect(gateway[name], `hench gateway missing "${name}"`).toBeDefined();
      expect(typeof gateway[name]).toBe("function");
    });
  }

  for (const name of GATEWAY_CONSTANTS) {
    it(`re-exports "${name}" as a string constant`, async () => {
      if (!gateway) {
        gateway = await import("../../packages/hench/dist/prd/rex-gateway.js");
      }
      expect(gateway[name], `hench gateway missing "${name}"`).toBeDefined();
      expect(typeof gateway[name]).toBe("string");
    });
  }

  it("gateway exports match rex public API (no stale re-exports)", async () => {
    if (!gateway) {
      gateway = await import("../../packages/hench/dist/prd/rex-gateway.js");
    }
    const rexPublic = await import("../../packages/rex/dist/public.js");

    // Every runtime (non-type) export from the gateway must exist in rex
    const gatewayExports = Object.keys(gateway);
    const mismatched = gatewayExports.filter(
      (name) => rexPublic[name] === undefined,
    );

    expect(
      mismatched,
      `hench gateway re-exports symbols not found in rex public API: ${mismatched.join(", ")}`,
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// hench → llm-client gateway contract
// ---------------------------------------------------------------------------

describe("hench → llm-client gateway contract", () => {
  /** @type {Record<string, unknown>} */
  let gateway;

  it("can import hench llm-gateway", async () => {
    gateway = await import("../../packages/hench/dist/prd/llm-gateway.js");
    expect(gateway).toBeDefined();
  });

  const GATEWAY_FUNCTIONS = [
    "createOpenAiApiProvider", "supportsOpenAiTurns",
    "createCodexScratch", "assertCodexScratchEnvironment",
    "loadClaudeConfig",
    "claudeApiClientOptions",
    "loadLLMConfig",
    "compileEnvPolicy",
    "envNameAllowed",
    "sanitizeChildEnv",
    "strippedEnvNames",
    "resolveVendorCliEnv",
    "detectSandboxBackend",
    "resolveSandboxSetting",
    "wrapInSandbox",
    "wrapShellInSandbox",
    "nodeToolchainRoots",
    "resolveModelPricing",
    "priceTokens",
    "repoCommandEnv",
    "resolveVendorAuth",
    "resolveCliPath",
    "loadProjectOverrides",
    "mergeWithOverrides",
    "toCanonicalJSON",
    "guardBaselineForLanguage",
    "clampGuardToBaseline",
    "evaluateRepoTrust",
    "recordRepoTrust",
    "clearRepoTrust",
    "formatRepoTrustReport",
    "escapeTerminalControls",
    "writeHenchLocalSetting",
    "recordProtectedConfig",
    "protectedConfigChangedSinceRun",
    "holdConfigForRun",
    "beginOwnConfigWrite",
    "acceptProtectedConfig",
    "locateSandboxSwitch",
    "sandboxGateWaysForward",
    "writeSandboxMode",
    "redactDeep",
    "redactSecrets",
    "createLineRedactor",
    "agentCredentialDenials",
    "setQuiet",
    "isQuiet",
    "setVerbose",
    "isVerbose",
    "setDebug",
    "isDebug",
    "info",
    "result",
    "verbose",
    "debug",
    "formatHelp",
    "formatTypoSuggestion",
    "exec",
    "execStdout",
    "execShellCmd",
    "hasPosixShell",
    "resolveShellKind",
    "getCurrentHead",
    "getCurrentBranch",
    "getWorktreeRoot",
    "getGitCommonDir",
    "listWorktrees",
    "isExecutableOnPath",
    "spawnTool",
    "spawnManaged",
    "parseApiTokenUsage",
    "parseStreamTokenUsage",
    "accumulateTokenUsage",
    "emptyAggregateTokenUsage",
    "resolveModel",
    "isModelCompatibleWithVendor",
    "resetStaleModel",
    "formatVendorChangeWarning",
    "formatUsage",
    "classifyLLMError",
    "isAuthError",
    "parseLmStudioError",
    "getNextFailoverAttempt",
    "quoteWindowsToken",
    "buildWindowsCliCommandLine",
    "spawnCli",
    "terminateProcessTree",
    // The test gate and run interrupt warn when a tree kill could not read the process table.
    "describeIncompleteTreeKill",
    "diagnoseCliInvocation",
    "diagnoseCliNotFound",
    "resolveLayout",
    "detectLayoutMode",
    "relativeToRoot",
    "agentPromptSection",
    "readAvailableMemory",
    "getAvailableMemory",
    "createAvailableMemoryReader",
    "resolveClaudeCliEffort",
    "resolveCodexCliEffort",
    "vendorSessionDriver",
    "normalizeCodexResponse",
    "parseMaybeJson",
    "readUpdateHold",
    "writeHeldForUpdateOutcome",
  ];

  const GATEWAY_CLASSES = ["CLIError", "ClaudeClientError", "ProcessPool", "ProcessLimitError"];

  const GATEWAY_CONSTANTS = ["PROJECT_DIRS", "VENDOR_CONTEXT_CHAR_LIMITS", "SECRET_PATH_PATTERNS", "NDX_CONFIG_BLOCKED_PATHS", "HOME_SECRET_DIRS", "DEFAULT_ENV_DENY", "DEFAULT_ENV_ALLOW", "claudeSessionDriver", "codexSessionDriver"];
  const GATEWAY_STRING_CONSTANTS = ["NDX_CONTAINER_DIRNAME", "CLI_LOG_FILENAME", "WINDOWS_STDIN_PROMPT_SEPARATOR", "UPDATE_HOLD_ENV", "RUN_OUTCOME_ENV"];

  for (const name of GATEWAY_FUNCTIONS) {
    it(`re-exports "${name}" as a function`, async () => {
      if (!gateway) {
        gateway = await import("../../packages/hench/dist/prd/llm-gateway.js");
      }
      expect(gateway[name], `hench llm-gateway missing "${name}"`).toBeDefined();
      expect(typeof gateway[name]).toBe("function");
    });
  }

  for (const name of GATEWAY_CLASSES) {
    it(`re-exports "${name}" as a constructor`, async () => {
      if (!gateway) {
        gateway = await import("../../packages/hench/dist/prd/llm-gateway.js");
      }
      expect(gateway[name], `hench llm-gateway missing "${name}"`).toBeDefined();
      expect(typeof gateway[name]).toBe("function");
    });
  }

  for (const name of GATEWAY_CONSTANTS) {
    it(`re-exports "${name}" as a constant`, async () => {
      if (!gateway) {
        gateway = await import("../../packages/hench/dist/prd/llm-gateway.js");
      }
      expect(gateway[name], `hench llm-gateway missing "${name}"`).toBeDefined();
      expect(typeof gateway[name]).toBe("object");
    });
  }

  for (const name of GATEWAY_STRING_CONSTANTS) {
    it(`re-exports "${name}" as a string constant`, async () => {
      if (!gateway) {
        gateway = await import("../../packages/hench/dist/prd/llm-gateway.js");
      }
      expect(gateway[name], `hench llm-gateway missing "${name}"`).toBeDefined();
      expect(typeof gateway[name]).toBe("string");
    });
  }

  it("gateway exports match llm-client public API (no stale re-exports)", async () => {
    if (!gateway) {
      gateway = await import("../../packages/hench/dist/prd/llm-gateway.js");
    }
    const llmPublic = await import("../../packages/llm-client/dist/public.js");

    const gatewayExports = Object.keys(gateway);
    const mismatched = gatewayExports.filter(
      (name) => llmPublic[name] === undefined,
    );

    expect(
      mismatched,
      `hench llm-gateway re-exports symbols not found in llm-client public API: ${mismatched.join(", ")}`,
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// web → rex gateway contract
// ---------------------------------------------------------------------------

describe("web → rex gateway contract", () => {
  /** @type {Record<string, unknown>} */
  let gateway;

  it("can import web rex-gateway", async () => {
    gateway = await import("../../packages/web/dist/server/rex-gateway.js");
    expect(gateway).toBeDefined();
  });

  const GATEWAY_FUNCTIONS = [
    "createRexMcpServer",
    "ensureLegacyPrdMigrated",
    "isCompatibleSchema",
    "findItem",
    "walkTree",
    "diffTrees",
    "insertChild",
    "updateInTree",
    "removeFromTree",
    "computeStats",
    "collectAllIds",
    "findNextTask",
    "collectCompletedIds",
    "openClaimsStore",
    "resolveClaimHolder",
    "computeTimestampUpdates",
    "validateMerge",
    "previewMerge",
    "mergeItems",
    // v2 merge — the dashboard's merge, refinement and reorganize on a change layer
    "validateChangesMerge",
    "mergeChanges",
    // v2 product reads — the Product, Changes and capability views
    "loadPrdModel",
    "productReport",
    "capabilityReport",
    // The area view's binding constraints (`boundBy`)
    "computeEdges",
    "indexTree",
    "isOpenChange",
    "isAppliedChange",
    "specHash",
    "nodeSpec",
    // trailer-commit evidence — the commits and files a Sidecar lens packet quotes
    "loadTrailerCommits",
    "loadCommitFiles",
    "countSubtree",
    "computeEpicStats",
    "computePriorityDistribution",
    "computeRequirementsSummary",
    "computeHealthScore",
    "detectReorganizations",
    "applyProposals",
    "applyReshape",
    "reasonForReshape",
    "isPriority",
    "isRequirementCategory",
    "isValidationType",
    "handleEditItem",
    "handleUpdateTaskStatus",
    "validateTransition",
    "aggregateItemTokenUsage",
    "aggregateItemDurations",
    "estimateCostFromTotals",
    "extractRexTokenEvents",
    "parseFolderTree",
    "resolveSiblingSlugs",
    "resolveStore",
    "prdLayout",
    "rexDirHoldsPrd",
    // The desktop app's answer says a test checks a line only by rex's own mapping.
    "mapCriteriaToTests",
    "cascadeParentReset",
    "cascadeParentCompletion",
    "getAvailableBackups",
    "restoreFromBackup",
    "isValidSnapshotId",
    "V2RestoreRefusedError",
    "validateRunSettings",
    // The Workflow page validates rex.applyOn and rex.placement.autoAccept
    // through rex's own parsers, so the chooser cannot offer a value the CLI
    // would silently fall back from.
    "parseApplyOn",
    "parsePlacementSettings",
    // v2 placement — the Inbox section and the detail panel place and propose
    "suggestPlacements",
    "recordPlacement",
    "recordProposal",
    "recordUnplacement",
    "ChangePlacementError",
    "placementStrength",
    "draftChangePlacement",
    // Quick Add's image attachments, stored in the new change's folder
    "attachImages",
    "AttachmentError",
    // The detail panel's edits and status routes, refused by rex's name rule
    "nameCheckBeforeWrite",
    // The desktop app keeps a request's own words when its name is taken
    "findNameCollision",
    // A short title rex writes for an item the dashboard created or retitled, and the setting that turns it off
    "scheduleShortTitles",
    "loadGenerateShortTitles",
    // The assignee filter's "me": the identity `ndx work --mine` selects by
    "resolveActor",
    // Plan's "Scan code for areas" and "New area"
    "scanForAreas",
    "addAreas",
  ];

  const GATEWAY_CONSTANTS = [
    "SCHEMA_VERSION",
    "VALID_STATUSES",
    "VALID_REQUIREMENT_CATEGORIES",
    "VALID_VALIDATION_TYPES",
    "PRD_TREE_DIRNAME",
    "PRD_CACHE_DIRNAME",
    "APPLY_ON",
    "DEFAULT_APPLY_ON",
    "PLACEMENT_AUTO_ACCEPT",
    "DEFAULT_PLACEMENT_SETTINGS",
  ];

  for (const name of GATEWAY_FUNCTIONS) {
    it(`re-exports "${name}" as a function`, async () => {
      if (!gateway) {
        gateway = await import("../../packages/web/dist/server/rex-gateway.js");
      }
      expect(gateway[name], `web rex-gateway missing "${name}"`).toBeDefined();
      expect(typeof gateway[name]).toBe("function");
    });
  }

  for (const name of GATEWAY_CONSTANTS) {
    it(`re-exports "${name}" as a constant`, async () => {
      if (!gateway) {
        gateway = await import("../../packages/web/dist/server/rex-gateway.js");
      }
      expect(gateway[name], `web rex-gateway missing "${name}"`).toBeDefined();
      // Constants can be strings or objects (arrays, Maps, etc.)
      expect(
        typeof gateway[name] === "string" || typeof gateway[name] === "object",
        `web rex-gateway "${name}" should be a string or object, got ${typeof gateway[name]}`,
      ).toBe(true);
    });
  }

  it("gateway exports match rex public API (no stale re-exports)", async () => {
    if (!gateway) {
      gateway = await import("../../packages/web/dist/server/rex-gateway.js");
    }
    const rexPublic = await import("../../packages/rex/dist/public.js");

    const gatewayExports = Object.keys(gateway);
    const mismatched = gatewayExports.filter(
      (name) => rexPublic[name] === undefined,
    );

    expect(
      mismatched,
      `web rex-gateway re-exports symbols not found in rex public API: ${mismatched.join(", ")}`,
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// web → sourcevision gateway contract
// ---------------------------------------------------------------------------

describe("web → sourcevision gateway contract", () => {
  it("re-exports createSourcevisionMcpServer as a function", async () => {
    const gateway = await import(
      "../../packages/web/dist/server/domain-gateway.js"
    );
    expect(gateway.createSourcevisionMcpServer).toBeDefined();
    expect(typeof gateway.createSourcevisionMcpServer).toBe("function");
  });

  it("gateway export matches sourcevision public API", async () => {
    const gateway = await import(
      "../../packages/web/dist/server/domain-gateway.js"
    );
    const svPublic = await import(
      "../../packages/sourcevision/dist/public.js"
    );

    const gatewayExports = Object.keys(gateway);
    const mismatched = gatewayExports.filter(
      (name) => svPublic[name] === undefined,
    );

    expect(
      mismatched,
      `web domain-gateway re-exports symbols not found in sourcevision public API: ${mismatched.join(", ")}`,
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// hench ↔ web provider-support contract
// ---------------------------------------------------------------------------

/**
 * The dashboard's per-vendor model/provider catalog (`GET /api/llm/catalog`
 * in `packages/web/src/server/routes-llm.ts`) and its hench-config save path
 * must offer exactly the providers hench itself accepts — claude cli or api,
 * codex cli/api, google api, local api (`cmdRun`'s provider gates in
 * `packages/hench/src/cli/commands/run.ts`, driven by `VENDOR_PROVIDERS` in
 * `packages/hench/src/cli/commands/provider-support.ts`).
 *
 * Web cannot import hench at runtime — hench is the execution tier, above the
 * domain packages web depends on — so `packages/web/src/server/hench-config-fields.ts`
 * keeps a separately maintained literal of the same table. This test is what
 * catches the two drifting apart, the same one-directional pattern
 * `tests/e2e/hench-config-gate-contract.test.js` uses for `HenchConfigSchema`.
 */
describe("hench ↔ web provider-support contract", () => {
  it("hench's public API exports VENDOR_PROVIDERS", async () => {
    const henchPublic = await import("../../packages/hench/dist/public.js");
    expect(henchPublic.VENDOR_PROVIDERS).toBeDefined();
    expect(typeof henchPublic.VENDOR_PROVIDERS).toBe("object");
  });

  it("web's literal matches hench's VENDOR_PROVIDERS exactly", async () => {
    const henchPublic = await import("../../packages/hench/dist/public.js");
    const webFields = await import("../../packages/web/dist/server/hench-config-fields.js");

    expect(webFields.VENDOR_PROVIDERS).toEqual(henchPublic.VENDOR_PROVIDERS);
  });

  it("pins the exact rule set: claude cli/api, codex cli/api, google api, local api", async () => {
    const henchPublic = await import("../../packages/hench/dist/public.js");
    expect(henchPublic.VENDOR_PROVIDERS).toEqual({
      claude: ["cli", "api"],
      codex: ["cli", "api"],
      google: ["api"],
      local: ["api"],
    });
  });
});

// ---------------------------------------------------------------------------
// hench ↔ web agent-model contract (symbol pin only)
// ---------------------------------------------------------------------------

/**
 * `GET /api/llm/config` reports the model a flagless `ndx work` resolves, and
 * web cannot import hench to ask — so
 * `packages/web/src/server/effective-agent-config.ts` twins hench's
 * `resolveAgentModel`. The behavioural comparison is a fixture matrix and
 * lives in `tests/integration/effective-agent-config-contract.test.js`; this
 * file is dist-import-only by design and has no fixture harness.
 *
 * What is pinned here is the symbol itself. `resolveAgentModel` is exported
 * from hench's public API *for* that contract test and nothing else calls it
 * across a package boundary, so an "unused export" cleanup would look
 * entirely safe — and would take the matrix's oracle with it, leaving the
 * twin unchecked while every remaining test still passed.
 */
describe("hench ↔ web agent-model contract", () => {
  it("hench's public API exports resolveAgentModel", async () => {
    const henchPublic = await import("../../packages/hench/dist/public.js");
    expect(typeof henchPublic.resolveAgentModel).toBe("function");
  });

  it("web exposes the twin the matrix compares against", async () => {
    const webEffective = await import(
      "../../packages/web/dist/server/effective-agent-config.js"
    );
    expect(typeof webEffective.resolveEffectiveAgentConfig).toBe("function");
    expect(typeof webEffective.resolveEffectiveAgentModel).toBe("function");
    expect(typeof webEffective.resolveEffectiveProvider).toBe("function");
  });

  it("resolveAgentModel returns a model and the rung that supplied it", async () => {
    const henchPublic = await import("../../packages/hench/dist/public.js");
    const resolved = henchPublic.resolveAgentModel({ vendor: "claude", llmConfig: {} });
    expect(typeof resolved.model).toBe("string");
    expect(resolved.model.length).toBeGreaterThan(0);
    expect(resolved.source).toBe("default");
  });
});

// ---------------------------------------------------------------------------
// graview ↔ web hub endpoint contract
// ---------------------------------------------------------------------------

/**
 * `packages/graview/src/hub.ts` names the hub's rex MCP endpoint for the
 * product face: it reads the hub registry, the running hub's pid file and the
 * per-user config's `hub.port` from the ndx home, and falls back to the
 * hub's default port. Graview does not depend on web and has no gateway to
 * it, so it keeps its own copies of the port and the file names that
 * `packages/web/src/hub/registry.ts` owns. A drift would point the face's
 * write-back at a port or a file the hub never uses, and sync would be off
 * with nothing to say why.
 */
describe("graview ↔ web hub endpoint contract", () => {
  it("graview's default hub port is the hub's own config default", async () => {
    const graviewHub = await import("../../packages/graview/dist/hub.js");
    const webRegistry = await import("../../packages/web/dist/hub/registry.js");
    expect(graviewHub.DEFAULT_HUB_PORT).toBe(webRegistry.HUB_CONFIG_DEFAULTS.port);
  });

  it("graview reads the same per-user files the hub writes", async () => {
    const graviewHub = await import("../../packages/graview/dist/hub.js");
    const webRegistry = await import("../../packages/web/dist/hub/registry.js");
    const llmClient = await import("../../packages/llm-client/dist/public.js");
    expect(graviewHub.HUB_REGISTRY_FILENAME).toBe(webRegistry.HUB_REGISTRY_FILE);
    expect(graviewHub.HUB_PID_FILENAME).toBe(webRegistry.HUB_PID_FILE);
    expect(graviewHub.HUB_CONFIG_FILENAME).toBe(webRegistry.HUB_CONFIG_FILE);
    expect(graviewHub.AUTH_TOKEN_FILENAME).toBe(llmClient.AUTH_TOKEN_FILENAME);
  });
});

// ---------------------------------------------------------------------------
// Gateway export auto-detection (finding: cross-package import coverage)
// ---------------------------------------------------------------------------

/**
 * Automatically detects when a gateway file re-exports symbols that are NOT
 * listed in the contract test's GATEWAY_FUNCTIONS/GATEWAY_CONSTANTS arrays.
 *
 * Without this test, a developer can add a new re-export to a gateway and
 * the contract tests will still pass — they only check known symbols. This
 * leaves the new symbol unvalidated until a runtime failure exposes the gap.
 *
 * This test reads the gateway source files, counts exported symbols, and
 * asserts the count matches the contract test list length. If they diverge,
 * the test names the missing entries.
 */
describe("gateway export auto-detection", () => {
  const { readFileSync, existsSync } = require("node:fs");
  const { join } = require("node:path");
  const ROOT = join(import.meta.dirname, "../..");

  /**
   * Parse runtime export symbols from a gateway source file.
   * Handles single-line and multi-line `export { A, B } from "..."` forms.
   * Skips `export type { ... }` blocks.
   */
  function parseRuntimeExports(filePath) {
    if (!existsSync(filePath)) return [];
    const content = readFileSync(filePath, "utf-8");
    const symbols = [];
    const lines = content.split("\n");

    let inExportBlock = false;
    let isTypeExport = false;

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;

      // Start of export type block — skip entirely
      if (/^export\s+type\s+\{/.test(trimmed)) {
        isTypeExport = true;
        if (trimmed.includes("}")) { isTypeExport = false; continue; }
        inExportBlock = true;
        continue;
      }

      // Start of runtime export block
      if (/^export\s+\{/.test(trimmed)) {
        isTypeExport = false;
        if (trimmed.includes("}")) {
          // Single-line: export { A, B, C } from "..."
          const braceContent = trimmed.match(/\{([^}]*)\}/);
          if (braceContent) {
            braceContent[1].split(",").forEach((s) => {
              const sym = s.trim().split(/\s+as\s+/).pop().trim();
              if (sym) symbols.push(sym);
            });
          }
          continue;
        }
        inExportBlock = true;
        const afterBrace = trimmed.replace(/^export\s+\{/, "").trim();
        if (afterBrace) {
          afterBrace.split(",").forEach((s) => {
            const sym = s.trim();
            if (sym) symbols.push(sym);
          });
        }
        continue;
      }

      if (inExportBlock) {
        if (trimmed.includes("}")) {
          if (!isTypeExport) {
            const beforeBrace = trimmed.replace(/}.*/, "").trim();
            if (beforeBrace) {
              beforeBrace.split(",").forEach((s) => {
                const sym = s.trim();
                if (sym) symbols.push(sym);
              });
            }
          }
          inExportBlock = false;
          isTypeExport = false;
          continue;
        }
        if (!isTypeExport) {
          trimmed.split(",").forEach((s) => {
            const sym = s.trim();
            if (sym) symbols.push(sym);
          });
        }
      }
    }

    return symbols;
  }

  it("hench gateway source exports match contract test list", () => {
    const gwPath = join(ROOT, "packages/hench/src/prd/rex-gateway.ts");
    const sourceExports = parseRuntimeExports(gwPath);

    // The contract test lists above
    const testedSymbols = new Set([
      ...["resolveStore", "takeSaveFileReport", "isCompatibleSchema", "assertSchemaVersion",
        "findItem", "walkTree", "findNextTask", "findActionableTasks",
        "collectCompletedIds", "explainSelection", "matchesAssignee", "traversalBlock",
        "prdLayout", "isChangeLayerStore", "findNextWorkTask", "findActionableWork", "resolveWorkById",
        "openChangeTasks", "buildChangeBrief", "listAttachments", "completeV2Work",
        "isAppliedChange", "indexTree", "enclosingChangeIds", "awaitsPlacement", "loadPrdModel",
        "openClaimsStore", "resolveClaimHolder",
        "computeTimestampUpdates",
        "allChildrenSuccessful", "findAutoCompletions", "reconcileAutoCompletions", "findParentResets",
        "collectRequirements", "validateAutomatedRequirements",
        "formatRequirementsValidation", "isRootLevel", "isWorkItem",
        "loadAcknowledged", "saveAcknowledged", "acknowledgeFinding", "resolveActor",
        "validateRunSettings", "repointCommits"],
      ...["SCHEMA_VERSION", "PRD_TREE_DIRNAME", "TREE_META_FILENAME", "PRD_CACHE_DIRNAME",
        "SELF_HEAL_TAG", "checkTreeConformance"],
    ]);

    const untested = sourceExports.filter((s) => !testedSymbols.has(s));
    const stale = [...testedSymbols].filter((s) => !sourceExports.includes(s));

    if (untested.length > 0 || stale.length > 0) {
      const parts = ["Hench gateway contract test list is out of sync with gateway source."];
      if (untested.length > 0) {
        parts.push("", "New exports not in contract test:", ...untested.map((s) => `  + ${s}`));
      }
      if (stale.length > 0) {
        parts.push("", "Stale entries in contract test (removed from gateway):", ...stale.map((s) => `  - ${s}`));
      }
      parts.push("", "Update GATEWAY_FUNCTIONS/GATEWAY_CONSTANTS in cross-package-contracts.test.js");
      expect.fail(parts.join("\n"));
    }
  });

  it("hench llm-gateway source exports match contract test list", () => {
    const gwPath = join(ROOT, "packages/hench/src/prd/llm-gateway.ts");
    const sourceExports = parseRuntimeExports(gwPath);

    const testedSymbols = new Set([
      ...["loadClaudeConfig", "loadLLMConfig", "resolveCliPath",
        // Anthropic client options: a custom endpoint keeps x-api-key.
        "claudeApiClientOptions",
        // llm.<vendor>.auth: the key hench's API loop sends, and whether
        // provider=api may start (replaced resolveApiKey, which knew no auth).
        "resolveVendorAuth",
        "compileEnvPolicy", "envNameAllowed", "sanitizeChildEnv", "strippedEnvNames", "resolveVendorCliEnv", "repoCommandEnv",
        // OS sandbox for tool children and the vendor CLI (guard/sandbox.ts).
        "detectSandboxBackend", "resolveSandboxSetting", "wrapInSandbox", "wrapShellInSandbox", "nodeToolchainRoots",
        // Spend caps price a run's tokens before each vendor spawn (agent/lifecycle/spend-cap.ts).
        "resolveModelPricing", "priceTokens",
        "deepMerge", "loadProjectOverrides", "loadProjectOverrideSources", "mergeWithOverrides", "toCanonicalJSON",
        // Repository trust: the guard baseline and the per-user trust store
        // are one evaluation shared by hench, the dashboard and ndx init.
        "guardBaselineForLanguage", "clampGuardToBaseline", "evaluateRepoTrust",
        "recordRepoTrust", "clearRepoTrust", "formatRepoTrustReport", "escapeTerminalControls",
        // `hench config` writes these keys to .n-dx.local.json, where the
        // trust review does not read them as the repository's routing.
        "HENCH_LOCAL_ONLY_SETTINGS", "writeHenchLocalSetting",
        // The run-end record of n-dx's config and the run's hold on it, which
        // ndx config and the dashboard read too.
        "recordProtectedConfig", "protectedConfigChangedSinceRun", "holdConfigForRun",
        "beginOwnConfigWrite", "acceptProtectedConfig",
        // Where the sandbox switch lives and the one writer of it, shared with
        // ndx config and the dashboard.
        "locateSandboxSwitch", "sandboxGateWaysForward", "writeSandboxMode",
        "redactDeep", "redactSecrets", "createLineRedactor",
        // The guard and the Claude CLI deny rules keep the agent out of the
        // store and away from the commands that read a credential.
        "agentCredentialDenials",
        "setQuiet", "isQuiet", "setVerbose", "isVerbose", "setDebug", "isDebug",
        "info", "result", "verbose", "debug", "warn", "suppressKnownDeprecations", "disableCwdCommandSearch", "watchParentProcess",
        "printVendorModelHeader", "isColorEnabled", "bold", "dim", "cyan", "carolinaBlue", "yellow",
        "green", "red", "magenta", "colorSuccess", "colorWarn", "colorInfo",
        "colorDim", "colorPending", "colorPink", "STATUS_COLORS", "colorStatus",
        "formatHelp", "formatTypoSuggestion", "createSpinner",
        "CLIError", "ClaudeClientError", "CLI_ERROR_CODES",
        "exec", "execStdout", "execShellCmd", "hasPosixShell", "resolveShellKind",
        "getCurrentHead", "getCurrentBranch",
        "getWorktreeRoot", "getGitCommonDir", "listWorktrees",
        "isExecutableOnPath", "spawnTool", "spawnManaged", "ProcessPool", "ProcessLimitError",
        "parseApiTokenUsage", "parseApiTokenUsageWithDiagnostic", "parseStreamTokenUsage",
        "parseStreamTokenUsageWithDiagnostic", "mapCodexUsageToTokenUsage",
        "accumulateTokenUsage", "emptyAggregateTokenUsage",
        "UsageMessageFilter",
        "resolveModel", "resolveVendorModel", "resolveReviewModel", "resolveTaskModel",
        // Claude API effort: hench's turn loop must apply the same rule the
        // llm-client API provider applies, so it shares the one resolver.
        "resolveClaudeApiEffort",
        // The CLI loop's counterpart: `--effort` on a spawned Claude Code run
        // follows the same llm.effort rule as the API turn loop.
        "resolveClaudeCliEffort",
        // Codex validates the rule against the selected client's catalog.
        "resolveCodexCliEffort",
        "isModelCompatibleWithVendor", "resetStaleModel", "formatVendorChangeWarning",
        "formatUsage", "createPromptEnvelope", "assemblePrompt", "assemblePromptText",
        // Prompt section measurement. Lives in llm-client rather than hench so
        // rex and sourcevision — below hench, unable to import from it — share
        // one implementation; hench keeps only the CLI rendering.
        "extractPromptSectionDiagnostics", "promptSectionCosts",
        "dominantPromptSections", "formatPromptSectionCosts",
        "mapErrorReasonToFailureCategory", "mapRunFailureToCategory", "classifyVendorError",
        "failureCategoryLabel", "compileCodexPolicyFlags", "mapSandboxToCodexFlag",
        "createCodexScratch", "assertCodexScratchEnvironment",
        "mapApprovalToCodexFlag", "toAnthropicToolDef", "toAnthropicToolDefs",
        "toOpenAiToolDef", "toOpenAiToolDefs", "toGeminiFunctionDeclaration",
        "toGeminiFunctionDeclarations", "ProviderRegistry", "defaultRegistry", "createOpenAiApiProvider", "supportsOpenAiTurns",
        "classifyLLMError", "isAuthError", "parseLmStudioError", "resolveLocalTimeoutMs", "fetchLocalCompletion",
        "getNextFailoverAttempt", "quoteWindowsToken", "buildWindowsCliCommandLine", "spawnCli", "terminateProcessTree",
        // The test gate and run interrupt warn when a tree kill could not read the process table.
        "describeIncompleteTreeKill",
        "diagnoseCliInvocation", "diagnoseCliNotFound", "isLLMVendor",
        // Folder-layout resolution. Lives in llm-client so every package
        // resolves `.hench/` against the same lookup order; a hench-local copy
        // would disagree exactly on projects that are mid-migration.
        // `relativeToRoot` comes with it because hench init writes `.gitignore`
        // lines naming its own directory, and a name spelled by hand is the
        // same copy by another route.
        // `projectRootOf` recovers the project root from a state directory
        // (`.ndx/hench` → the project, not the container), which is the
        // resolver's knowledge of its own layout.
        "resolveLayout", "detectLayoutMode", "relativeToRoot", "projectRootOf",
        // The operator's agent prompt file: llm-client reads it once so a hench
        // run and the Sidecar append the same text.
        "agentPromptSection",
        // The per-user home, under which the host-wide validation slot lives.
        "resolveNdxHome",
        // Available-memory reading. One reading for hench, the dashboard and
        // the hub admission floor, so they cannot disagree about the machine.
        "readAvailableMemory", "getAvailableMemory", "createAvailableMemoryReader",
        // Vendor session drivers: hench's CLI adapters resume, fork and parse
        // through the same drivers llm-client's resumable sessions use.
        "vendorSessionDriver", "normalizeCodexResponse", "parseMaybeJson",
        // The update hold: a loop stops between tasks while the hub holds for an update.
        "readUpdateHold", "writeHeldForUpdateOutcome"],
      ...["PROJECT_DIRS", "NEWEST_MODELS", "TIER_MODELS", "REVIEW_MODELS", "GOOGLE_MODELS",
        "VENDOR_CONTEXT_CHAR_LIMITS",
        "DEFAULT_EXECUTION_POLICY", "CANONICAL_PROMPT_SECTIONS", "ALL_FAILURE_CATEGORIES",
        "DEFAULT_LLM_VENDOR", "LLM_VENDOR", "LLM_VENDORS",
        "PROJECT_CONFIG_FILE", "LOCAL_CONFIG_FILE", "SECRET_PATH_PATTERNS",
        // n-dx's own config files: the guard and the Claude CLI deny writes.
        "NDX_CONFIG_BLOCKED_PATHS",
        // Home directories that hold credential stores: the sandbox denies them.
        "HOME_SECRET_DIRS",
        "isFailForwardEnabled",
        "NDX_CONTAINER_DIRNAME",
        // The vendor-CLI invocation log's file name: the uncommitted-work gate
        // discounts n-dx's own output by the name the writer uses.
        "CLI_LOG_FILENAME",
        "claudeSessionDriver", "codexSessionDriver", "WINDOWS_STDIN_PROMPT_SEPARATOR",
        "UPDATE_HOLD_ENV", "RUN_OUTCOME_ENV"],
      ...["DEFAULT_ENV_DENY", "DEFAULT_ENV_ALLOW"],
    ]);

    const untested = sourceExports.filter((s) => !testedSymbols.has(s));
    const stale = [...testedSymbols].filter((s) => !sourceExports.includes(s));

    if (untested.length > 0 || stale.length > 0) {
      const parts = ["Hench llm-gateway contract test list is out of sync with gateway source."];
      if (untested.length > 0) {
        parts.push("", "New exports not in contract test:", ...untested.map((s) => `  + ${s}`));
      }
      if (stale.length > 0) {
        parts.push("", "Stale entries in contract test (removed from gateway):", ...stale.map((s) => `  - ${s}`));
      }
      parts.push("", "Update GATEWAY_FUNCTIONS/GATEWAY_CLASSES/GATEWAY_CONSTANTS in cross-package-contracts.test.js");
      expect.fail(parts.join("\n"));
    }
  });

  it("web rex-gateway source exports match contract test list", () => {
    const gwPath = join(ROOT, "packages/web/src/server/rex-gateway.ts");
    const sourceExports = parseRuntimeExports(gwPath);

    const testedSymbols = new Set([
      ...["createRexMcpServer", "ensureLegacyPrdMigrated", "isCompatibleSchema", "findItem", "walkTree",
        "diffTrees",
        "insertChild", "updateInTree", "removeFromTree", "computeStats",
        "collectAllIds", "findNextTask", "findNextWorkTask", "findActionableWork", "checkBranchGuard", "branchGuardRefusal", "findActionableTasks", "collectCompletedIds",
        "openClaimsStore", "resolveClaimHolder",
        "computeTimestampUpdates", "validateMerge", "previewMerge", "mergeItems",
        "validateChangesMerge", "mergeChanges",
        "loadPrdModel", "productReport", "capabilityReport", "computeEdges", "indexTree",
        "isOpenChange", "isAppliedChange", "isInboxChange", "awaitsPlacement", "specHash", "nodeSpec",
        "loadTrailerCommits", "loadCommitFiles",
        "handleProductEdit", "ProductEditError", "withPrdModelTransaction", "applyChange",
        "countSubtree", "computeEpicStats", "computePriorityDistribution",
        "computeRequirementsSummary", "computeHealthScore", "checkStaleReleasePlans",
        "detectReorganizations", "applyProposals", "applyReshape",
        "reasonForReshape", "isPriority",
        "isRequirementCategory", "isValidationType",
        "handleEditItem", "handleUpdateTaskStatus", "validateTransition", "aggregateItemTokenUsage", "aggregateItemDurations",
        "serializeDocument", "parseDocument",
        "parseFolderTree", "resolveSiblingSlugs", "resolveStore", "prdLayout", "rexDirHoldsPrd", "mapCriteriaToTests", "isChangeLayerStore", "completeV2Work", "addChangeNode", "changeInputsFromProposals", "addProposedChanges", "cascadeParentReset", "cascadeParentCompletion",
        "getAvailableBackups", "restoreFromBackup", "isValidSnapshotId", "V2RestoreRefusedError",
        "VALID_STATUSES", "VALID_REQUIREMENT_CATEGORIES",
        "VALID_VALIDATION_TYPES", "PRD_CACHE_DIRNAME",
        "estimateCostFromTotals", "extractRexTokenEvents", "validateRunSettings",
        // rex-owned project settings the Workflow page edits, validated with
        // rex's own parsers so the chooser cannot offer a value the CLI would
        // silently fall back from.
        "parseApplyOn", "parsePlacementSettings",
        "suggestPlacements", "recordPlacement", "recordProposal", "recordUnplacement", "ChangePlacementError", "placementStrength", "draftChangePlacement",
        // The Sidecar change-set card flags proposed items with smart add's own matcher.
        "findDuplicateItem",
        // Quick Add's image attachments, stored in the new change's folder.
        "attachImages", "AttachmentError",
        // The detail panel's edits and status routes, refused by rex's name rule.
        "nameCheckBeforeWrite",
        // The desktop app keeps a request's own words when its name is taken.
        "findNameCollision",
        // Generated short titles: rex's light-tier call and the setting that gates it.
        "scheduleShortTitles", "loadGenerateShortTitles",
        // The assignee filter's "me", resolved as `ndx work --mine` resolves it.
        "resolveActor",
        // Ready to run shows a change with no tasks as one task.
        "changeWorkShape",
        // Plan's "Scan code for areas" and "New area".
        "scanForAreas", "addAreas"],
      ...["SCHEMA_VERSION", "PRD_TREE_DIRNAME", "checkTreeConformance",
        "APPLY_ON", "DEFAULT_APPLY_ON", "PLACEMENT_AUTO_ACCEPT", "DEFAULT_PLACEMENT_SETTINGS"],
    ]);

    const untested = sourceExports.filter((s) => !testedSymbols.has(s));
    const stale = [...testedSymbols].filter((s) => !sourceExports.includes(s));

    if (untested.length > 0 || stale.length > 0) {
      const parts = ["Web rex-gateway contract test list is out of sync with gateway source."];
      if (untested.length > 0) {
        parts.push("", "New exports not in contract test:", ...untested.map((s) => `  + ${s}`));
      }
      if (stale.length > 0) {
        parts.push("", "Stale entries in contract test (removed from gateway):", ...stale.map((s) => `  - ${s}`));
      }
      parts.push("", "Update GATEWAY_FUNCTIONS/GATEWAY_CONSTANTS in cross-package-contracts.test.js");
      expect.fail(parts.join("\n"));
    }
  });
});

// ---------------------------------------------------------------------------
// Rex API coordination (fan-in topology guard)
// ---------------------------------------------------------------------------

/**
 * Rex is the central domain package consumed by both hench and web via
 * separate gateway files. When rex's public API changes (new export added,
 * existing export renamed), both gateways must be reviewed for impact.
 *
 * This test detects when rex exports symbols that appear in ONE gateway
 * but not the other, flagging potential coordination gaps. It does NOT
 * require both gateways to have identical surfaces — each consumer
 * imports only what it needs — but it ensures visibility into the
 * asymmetry so that deliberate omissions are distinguishable from
 * accidental ones.
 */
describe("rex API coordination: fan-in gateway sync", () => {
  it("documents asymmetric rex exports across gateways (visibility, not enforcement)", async () => {
    const rexPublic = await import("../../packages/rex/dist/public.js");
    const henchGw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    const webGw = await import("../../packages/web/dist/server/rex-gateway.js");

    const rexExports = Object.keys(rexPublic);
    const henchExports = new Set(Object.keys(henchGw));
    const webExports = new Set(Object.keys(webGw));

    // Rex exports consumed by at least one gateway
    const consumed = rexExports.filter(
      (name) => henchExports.has(name) || webExports.has(name),
    );

    // Asymmetric: in one gateway but not the other
    const henchOnly = consumed.filter(
      (name) => henchExports.has(name) && !webExports.has(name),
    );
    const webOnly = consumed.filter(
      (name) => webExports.has(name) && !henchExports.has(name),
    );

    // This test is informational — it passes but logs asymmetry.
    // The real guard is that both gateways validate their exports
    // match rex (tested in "gateway exports match rex public API").
    // If a NEW rex export appears that neither gateway consumes,
    // that's fine — it means rex grew without downstream impact.
    const unconsumed = rexExports.filter(
      (name) => !henchExports.has(name) && !webExports.has(name),
    );

    // Both gateways must successfully import — if either fails,
    // a rex API change has already broken a consumer.
    expect(consumed.length).toBeGreaterThan(0);

    // Sanity: at least some symbols are shared (the core contract)
    const shared = consumed.filter(
      (name) => henchExports.has(name) && webExports.has(name),
    );
    expect(
      shared.length,
      "Expected at least some rex exports to be consumed by both gateways",
    ).toBeGreaterThan(0);
  });

  it("both gateways re-export SCHEMA_VERSION from rex (core coordination point)", async () => {
    const henchGw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    const webGw = await import("../../packages/web/dist/server/rex-gateway.js");

    // SCHEMA_VERSION is the most critical coordination point —
    // both consumers must agree on the schema version to read prd.json.
    expect(henchGw.SCHEMA_VERSION).toBeDefined();
    expect(webGw.SCHEMA_VERSION).toBeDefined();
    expect(henchGw.SCHEMA_VERSION).toBe(webGw.SCHEMA_VERSION);
  });
});

// ---------------------------------------------------------------------------
// Orchestration spawn call-site validation (structural)
// ---------------------------------------------------------------------------

/**
 * Finding: monorepo-root has zero import edges to all other zones (spawn-only
 * pattern), making its cross-zone contracts invisible to static analysis.
 *
 * This section extracts the accepted subcommands directly from each package's
 * CLI source file (the switch/case statements) and validates that every
 * subcommand cli.js actually spawns is in the parser's accepted set.
 *
 * This catches interface drift that import-graph tooling cannot detect:
 * if a package renames or removes a CLI subcommand, this test fails at
 * build time rather than at runtime.
 */
describe("orchestration spawn call-sites match package CLI parsers", () => {
  const { readFileSync, existsSync } = require("node:fs");
  const { join } = require("node:path");
  const ROOT = join(import.meta.dirname, "../..");

  /**
   * Parse accepted subcommands from a CLI entry file by extracting
   * case "..." labels from the main dispatch switch.
   */
  function parseAcceptedCommands(cliSourcePath) {
    if (!existsSync(cliSourcePath)) return [];
    const content = readFileSync(cliSourcePath, "utf-8");
    const commands = [];
    // Match case "command": or case 'command': patterns
    const caseRegex = /case\s+["']([a-z][\w-]*)["']\s*:/g;
    let match;
    while ((match = caseRegex.exec(content)) !== null) {
      commands.push(match[1]);
    }
    return [...new Set(commands)];
  }

  /**
   * Extract subcommands that cli.js actually spawns for each tool.
   * Parses patterns like: run(tools.rex, ["status", ...])
   */
  function parseSpawnedSubcommands(cliJsPath) {
    if (!existsSync(cliJsPath)) return {};
    const content = readFileSync(cliJsPath, "utf-8");
    const spawned = {};
    // Match: run(tools.PKG, ["CMD" or runOrDie(tools.PKG, ["CMD" or runInitCapture(tools.PKG, ["CMD"
    // or runCapture(tools.PKG, ["CMD"
    const spawnRegex = /(?:run|runOrDie|runInitCapture|runCapture)\(tools\.(\w+),\s*\["([a-z][\w-]*)"/g;
    let match;
    while ((match = spawnRegex.exec(content)) !== null) {
      const pkg = match[1] === "sv" ? "sourcevision" : match[1];
      const cmd = match[2];
      if (!spawned[pkg]) spawned[pkg] = new Set();
      spawned[pkg].add(cmd);
    }
    // Convert Sets to arrays
    return Object.fromEntries(
      Object.entries(spawned).map(([k, v]) => [k, [...v]]),
    );
  }

  const CLI_SOURCES = {
    rex: join(ROOT, "packages/rex/src/cli/index.ts"),
    sourcevision: join(ROOT, "packages/sourcevision/src/cli/index.ts"),
    hench: join(ROOT, "packages/hench/src/cli/index.ts"),
  };

  const cliJsPath = join(ROOT, "packages/core/cli.js");
  const spawnedCommands = parseSpawnedSubcommands(cliJsPath);

  for (const [pkg, sourcePath] of Object.entries(CLI_SOURCES)) {
    it(`${pkg} CLI parser exists and has accepted commands`, () => {
      const accepted = parseAcceptedCommands(sourcePath);
      expect(
        accepted.length,
        `${pkg} CLI source has no case statements — parser may have changed structure`,
      ).toBeGreaterThan(0);
    });

    it(`all spawned ${pkg} subcommands are accepted by its CLI parser`, () => {
      const accepted = new Set(parseAcceptedCommands(sourcePath));
      const spawned = spawnedCommands[pkg] || [];

      const unrecognized = spawned.filter((cmd) => !accepted.has(cmd));
      expect(
        unrecognized,
        `cli.js spawns ${pkg} subcommands not in its CLI parser: ${unrecognized.join(", ")}. ` +
          `This indicates interface drift between the orchestration layer and the ${pkg} package.`,
      ).toEqual([]);
    });
  }

  it("spawn extraction found all known orchestration delegations", () => {
    // Canary: if cli.js stops spawning these, the spawn extractor may be broken
    expect(spawnedCommands.rex).toBeDefined();
    expect(spawnedCommands.sourcevision).toBeDefined();
    expect(spawnedCommands.hench).toBeDefined();

    // Known minimum spawned commands (from cli.js handlers)
    // Note: "init" is not spawned — handleInit runs sub-package inits in-process
    expect(spawnedCommands.rex).toEqual(expect.arrayContaining(["analyze", "status"]));
    expect(spawnedCommands.sourcevision).toEqual(expect.arrayContaining(["analyze"]));
    expect(spawnedCommands.hench).toEqual(expect.arrayContaining(["run"]));
  });
});

// ---------------------------------------------------------------------------
// rex → sourcevision data contract
// ---------------------------------------------------------------------------

describe("rex analyze → sourcevision output consumption", () => {
  /**
   * Verifies that rex can parse the data structures that sourcevision produces.
   * This is the highest-frequency cross-package data contract: rex analyze reads
   * .sourcevision/CONTEXT.md and inventory files produced by sourcevision analyze.
   */

  it("sourcevision DATA_FILES constant lists files that rex can reference", async () => {
    const svPublic = await import("../../packages/sourcevision/dist/public.js");
    expect(svPublic.DATA_FILES).toBeDefined();
    expect(typeof svPublic.DATA_FILES).toBe("object");

    // DATA_FILES should include the key files rex depends on
    const fileKeys = Object.keys(svPublic.DATA_FILES);
    expect(fileKeys.length).toBeGreaterThan(0);
  });

  it("sourcevision schema version is a string rex can validate against", async () => {
    const svPublic = await import("../../packages/sourcevision/dist/public.js");
    const rexPublic = await import("../../packages/rex/dist/public.js");

    // Both packages define schema version strings
    expect(typeof svPublic.SV_SCHEMA_VERSION).toBe("string");
    expect(typeof rexPublic.SCHEMA_VERSION).toBe("string");

    // Rex uses a namespace/version pattern, sourcevision uses semver
    expect(svPublic.SV_SCHEMA_VERSION).toMatch(/^\d+\.\d+/);
    expect(rexPublic.SCHEMA_VERSION).toMatch(/^rex\//);
  });
});

// ---------------------------------------------------------------------------
// Gateway behavioral tests (return-shape validation)
// ---------------------------------------------------------------------------

/**
 * Finding: A gap exists for in-process behavioral tests of gateway return
 * values — currently no zone validates that gateway re-exports return
 * correctly typed data at runtime.
 *
 * The existing contract tests verify exports exist and have the right typeof.
 * These tests go further: they invoke pure functions through the gateway with
 * minimal inputs and verify the return shapes match expected contracts.
 *
 * Only pure/safe functions are tested (no side effects, no disk I/O).
 * Functions that require a store instance or filesystem access are excluded.
 */
describe("gateway behavioral tests: hench → rex return shapes", () => {
  /** @type {Record<string, unknown>} */
  let gw;

  it("can import hench gateway", async () => {
    gw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    expect(gw).toBeDefined();
  });

  it("SCHEMA_VERSION matches rex/N.N pattern", async () => {
    if (!gw) gw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    expect(gw.SCHEMA_VERSION).toMatch(/^rex\//);
  });

  it("isCompatibleSchema returns boolean for valid schema string", async () => {
    if (!gw) gw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    const result = gw.isCompatibleSchema(gw.SCHEMA_VERSION);
    expect(typeof result).toBe("boolean");
    expect(result).toBe(true);
  });

  it("isCompatibleSchema returns false for invalid schema", async () => {
    if (!gw) gw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    expect(gw.isCompatibleSchema("invalid/0.0")).toBe(false);
  });

  it("isRootLevel correctly classifies levels", async () => {
    if (!gw) gw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    // Only epic can be root (parents = [null])
    expect(gw.isRootLevel("epic")).toBe(true);
    expect(gw.isRootLevel("feature")).toBe(false);
    expect(gw.isRootLevel("task")).toBe(false);
    expect(gw.isRootLevel("subtask")).toBe(false);
  });

  it("isWorkItem correctly classifies levels", async () => {
    if (!gw) gw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    expect(gw.isWorkItem("task")).toBe(true);
    expect(gw.isWorkItem("subtask")).toBe(true);
    expect(gw.isWorkItem("epic")).toBe(false);
  });

  it("findItem returns null for missing ID in empty tree", async () => {
    if (!gw) gw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    const result = gw.findItem([], "nonexistent-id");
    expect(result).toBeNull();
  });

  it("findItem returns TreeEntry with item and parents for a match", async () => {
    if (!gw) gw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    const items = [
      { id: "a", title: "Epic A", level: "epic", status: "pending", children: [
        { id: "b", title: "Feature B", level: "feature", status: "pending", children: [] },
      ] },
    ];
    const found = gw.findItem(items, "b");
    expect(found).not.toBeNull();
    // findItem returns { item, parents } (TreeEntry shape)
    expect(found.item).toBeDefined();
    expect(found.item.id).toBe("b");
    expect(found.item.title).toBe("Feature B");
    expect(Array.isArray(found.parents)).toBe(true);
    expect(found.parents.length).toBe(1);
    expect(found.parents[0].id).toBe("a");
  });

  it("walkTree is a generator yielding TreeEntry objects", async () => {
    if (!gw) gw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    const items = [
      { id: "a", children: [{ id: "b", children: [] }] },
      { id: "c", children: [] },
    ];
    const visited = [];
    for (const entry of gw.walkTree(items)) {
      expect(entry.item).toBeDefined();
      expect(Array.isArray(entry.parents)).toBe(true);
      visited.push(entry.item.id);
    }
    expect(visited).toEqual(expect.arrayContaining(["a", "b", "c"]));
    expect(visited.length).toBe(3);
  });

  it("collectCompletedIds returns Set of completed item IDs", async () => {
    if (!gw) gw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    const items = [
      { id: "a", status: "completed", children: [] },
      { id: "b", status: "pending", children: [
        { id: "c", status: "completed", children: [] },
      ] },
    ];
    const result = gw.collectCompletedIds(items);
    expect(result).toBeInstanceOf(Set);
    expect(result.has("a")).toBe(true);
    expect(result.has("c")).toBe(true);
    expect(result.has("b")).toBe(false);
  });

  it("findNextTask returns null for empty tree", async () => {
    if (!gw) gw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    const result = gw.findNextTask([]);
    expect(result).toBeNull();
  });

  it("computeTimestampUpdates returns object with timestamp fields", async () => {
    if (!gw) gw = await import("../../packages/hench/dist/prd/rex-gateway.js");
    // Signature: computeTimestampUpdates(from, to, existing?)
    const result = gw.computeTimestampUpdates("pending", "in_progress");
    expect(result).toBeDefined();
    expect(typeof result).toBe("object");
    // Should include startedAt for pending→in_progress
    expect(result.startedAt).toBeDefined();
    expect(typeof result.startedAt).toBe("string");
  });
});

describe("gateway behavioral tests: web → rex return shapes", () => {
  /** @type {Record<string, unknown>} */
  let gw;

  it("can import web rex-gateway", async () => {
    gw = await import("../../packages/web/dist/server/rex-gateway.js");
    expect(gw).toBeDefined();
  });

  it("diffTrees returns the five categories the PRD delta projects", async () => {
    if (!gw) gw = await import("../../packages/web/dist/server/rex-gateway.js");
    const from = [
      { id: "e1", title: "E", level: "epic", status: "pending", children: [
        { id: "t1", title: "T1", level: "task", status: "pending", children: [] },
        { id: "t2", title: "T2", level: "task", status: "pending", children: [] },
      ] },
    ];
    const to = [
      { id: "e1", title: "E", level: "epic", status: "pending", children: [
        { id: "t1", title: "T1", level: "task", status: "completed", children: [] },
        { id: "t3", title: "T3", level: "task", status: "pending", children: [] },
      ] },
    ];

    const diff = gw.diffTrees(from, to);

    // prd-delta.ts maps added→onlyHere, removed→onlyAnchor, and reads
    // counts/totals off this shape, so all four must survive the boundary.
    expect(diff.added.map((e) => e.id)).toEqual(["t3"]);
    expect(diff.removed.map((e) => e.id)).toEqual(["t2"]);
    expect(diff.changed.map((e) => e.id)).toEqual(["t1"]);
    expect(diff.completed.map((e) => e.id)).toEqual(["t1"]);
    expect(diff.moved).toEqual([]);
    expect(diff.counts).toEqual({ added: 1, removed: 1, changed: 1, completed: 1, moved: 0 });
    expect(diff.totals).toEqual({ from: 3, to: 3 });
    expect(diff.identical).toBe(false);
    expect(diff.added[0].ancestors.map((a) => a.id)).toEqual(["e1"]);
  });

  it("diffTrees honours the comparedFields prd-delta passes", async () => {
    if (!gw) gw = await import("../../packages/web/dist/server/rex-gateway.js");
    const from = [{ id: "t1", title: "before", level: "task", status: "pending", children: [] }];
    const to = [{ id: "t1", title: "after", level: "task", status: "pending", children: [] }];

    // The dashboard's PRD_DELTA_COMPARED_FIELDS is its own published
    // contract; passing it must actually narrow the comparison.
    expect(gw.diffTrees(from, to, { comparedFields: ["status"] }).changed).toEqual([]);
    expect(gw.diffTrees(from, to, { comparedFields: ["title"] }).changed.length).toBe(1);
  });

  it("VALID_STATUSES contains expected status values", async () => {
    if (!gw) gw = await import("../../packages/web/dist/server/rex-gateway.js");
    expect(gw.VALID_STATUSES).toBeDefined();
    // Must contain at least the core statuses
    const statuses = Array.isArray(gw.VALID_STATUSES)
      ? gw.VALID_STATUSES
      : [...gw.VALID_STATUSES];
    expect(statuses).toEqual(expect.arrayContaining(["pending", "in_progress", "completed"]));
  });

  it("isPriority validates priority strings", async () => {
    if (!gw) gw = await import("../../packages/web/dist/server/rex-gateway.js");
    expect(gw.isPriority("high")).toBe(true);
    expect(gw.isPriority("invalid")).toBe(false);
  });

  it("computeStats returns stats for a tree", async () => {
    if (!gw) gw = await import("../../packages/web/dist/server/rex-gateway.js");
    const items = [
      { id: "a", status: "completed", level: "task", children: [] },
      { id: "b", status: "pending", level: "task", children: [] },
    ];
    const stats = gw.computeStats(items);
    expect(stats).toBeDefined();
    expect(typeof stats).toBe("object");
  });

  it("insertChild mutates tree in-place and returns boolean", async () => {
    if (!gw) gw = await import("../../packages/web/dist/server/rex-gateway.js");
    const items = [
      { id: "a", level: "epic", status: "pending", children: [] },
    ];
    const child = { id: "b", level: "feature", status: "pending", children: [] };
    const result = gw.insertChild(items, "a", child);
    expect(typeof result).toBe("boolean");
    expect(result).toBe(true);
    expect(items[0].children.length).toBe(1);
    expect(items[0].children[0].id).toBe("b");
  });

  it("collectAllIds returns all IDs in a tree", async () => {
    if (!gw) gw = await import("../../packages/web/dist/server/rex-gateway.js");
    const items = [
      { id: "a", children: [{ id: "b", children: [] }] },
    ];
    const ids = gw.collectAllIds(items);
    expect(ids).toBeInstanceOf(Set);
    expect(ids.has("a")).toBe(true);
    expect(ids.has("b")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Rex runtime state: multi-writer zone enforcement
// ---------------------------------------------------------------------------

/**
 * Finding: rex-runtime-state is a multi-writer shared-state zone with no
 * import-graph visibility — four zones write to it under documented but
 * unenforced exclusion rules, creating hidden coupling.
 *
 * This test makes the write sites explicit and enforceable. It scans the
 * codebase for all locations that write to .rex/prd.json (via the known
 * write mechanisms) and validates they belong to an allowed set of zones.
 *
 * If a new package or module starts writing to the PRD, this test forces
 * a deliberate decision to add it to the allowed list.
 */
describe("rex runtime state: PRD write-zone enforcement", () => {
  const { readFileSync, readdirSync, statSync, existsSync } = require("node:fs");
  const { join, relative, sep } = require("node:path");
  const ROOT = join(import.meta.dirname, "../..");

  /**
   * Allowed zones that may write to .rex/prd.json.
   * Keyed by the top-level directory path prefix that identifies the zone.
   * Any file writing to prd.json outside these zones triggers a test failure.
   *
   * Corresponds to the concurrency contract in CLAUDE.md.
   */
  const ALLOWED_PRD_WRITERS = {
    "packages/rex/": "Rex CLI commands (store.saveDocument / atomicWriteJSON)",
    "packages/web/src/server/": "Web server route handlers (savePRD / savePRDSync)",
    "packages/hench/": "Hench agent (store.updateItem via rex-gateway)",
  };

  /**
   * Patterns that indicate a file writes to .rex/prd.json.
   * Covers both direct writes and abstracted write mechanisms.
   */
  const PRD_WRITE_PATTERNS = [
    /savePRD\s*\(/,            // web server savePRD() wrapper
    /savePRDSync\s*\(/,        // web server sync write
    /saveDocument\s*\(/,       // rex store saveDocument()
    /atomicWriteJSON\s*\(/,    // rex low-level atomic write
    /store\.updateItem\s*\(/,  // hench writing via store instance
  ];

  /**
   * Recursively collect .ts and .js source files, excluding node_modules,
   * dist, tests, and dotfile directories.
   */
  function collectSourceFiles(dir) {
    const results = [];
    const SKIP = new Set(["node_modules", "dist", "tests", ".git", ".hench", ".rex", ".sourcevision"]);

    function walk(d) {
      let entries;
      try { entries = readdirSync(d, { withFileTypes: true }); }
      catch { return; }
      for (const entry of entries) {
        if (SKIP.has(entry.name)) continue;
        const full = join(d, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (/\.(ts|js)$/.test(entry.name) && !entry.name.endsWith(".test.ts") && !entry.name.endsWith(".test.js")) {
          results.push(full);
        }
      }
    }
    walk(dir);
    return results;
  }

  it("all PRD write sites belong to allowed zones", () => {
    const files = collectSourceFiles(join(ROOT, "packages"));
    const violations = [];

    for (const filePath of files) {
      const content = readFileSync(filePath, "utf-8");
      const relPath = relative(ROOT, filePath).replace(/\\/g, "/");

      for (const pattern of PRD_WRITE_PATTERNS) {
        if (pattern.test(content)) {
          const inAllowedZone = Object.keys(ALLOWED_PRD_WRITERS).some(
            (prefix) => relPath.startsWith(prefix),
          );
          if (!inAllowedZone) {
            violations.push({ file: relPath, pattern: pattern.source });
          }
          break; // One match per file is sufficient
        }
      }
    }

    if (violations.length > 0) {
      const details = violations
        .map((v) => `  ${v.file} (matched: ${v.pattern})`)
        .join("\n");
      expect.fail(
        `PRD write detected outside allowed zones.\n` +
          `Allowed zones:\n` +
          Object.entries(ALLOWED_PRD_WRITERS)
            .map(([prefix, desc]) => `  ${prefix} — ${desc}`)
            .join("\n") +
          `\n\nViolations:\n${details}\n\n` +
          `If this is intentional, add the zone to ALLOWED_PRD_WRITERS in ` +
          `cross-package-contracts.test.js and update the concurrency contract ` +
          `in CLAUDE.md.`,
      );
    }
  });

  it("allowed write zones still contain PRD write code (no stale entries)", () => {
    const files = collectSourceFiles(join(ROOT, "packages"));

    for (const [prefix, desc] of Object.entries(ALLOWED_PRD_WRITERS)) {
      const zoneFiles = files.filter((f) =>
        relative(ROOT, f).replace(/\\/g, "/").startsWith(prefix),
      );

      const hasWriteCode = zoneFiles.some((filePath) => {
        const content = readFileSync(filePath, "utf-8");
        return PRD_WRITE_PATTERNS.some((p) => p.test(content));
      });

      expect(
        hasWriteCode,
        `Allowed PRD write zone "${prefix}" (${desc}) no longer contains any ` +
          `PRD write code. Remove it from ALLOWED_PRD_WRITERS to keep the ` +
          `enforcement list accurate.`,
      ).toBe(true);
    }
  });
});
