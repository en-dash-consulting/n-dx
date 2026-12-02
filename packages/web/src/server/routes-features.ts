/**
 * Feature toggles API routes.
 *
 * Manages feature flags stored in `.n-dx.json` under the `features` key.
 * Flags are organized by package (sourcevision, rex, hench) and control
 * experimental or problematic features across the n-dx toolkit.
 *
 * GET /api/features   — current feature flags with metadata
 * PUT /api/features   — update feature flags
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import {
  resolveLayout,
  isProjectFeatureEnabled,
  FAIL_FORWARD_FEATURE,
  FAIL_FORWARD_DEFAULT,
} from "@n-dx/llm-client";
import type { ServerContext } from "./types.js";
import { commitSettingsChange } from "./settings-commit.js";
import { readNdxConfig, writeNdxConfig } from "./ndx-config-file.js";
import { respondIfConfigHeld } from "./config-write-gate.js";
import { jsonResponse, errorResponse, readBody } from "./response-utils.js";
import { setConfigValue } from "./hench-config-fields.js";

// ---------------------------------------------------------------------------
// Types — canonical definitions in src/shared/features.ts
// ---------------------------------------------------------------------------

export type { FeatureToggle, FeaturesResponse } from "../shared/index.js";
import type { FeatureToggle, FeaturesResponse } from "../shared/index.js";

// ---------------------------------------------------------------------------
// Feature registry — defines all known feature flags
// ---------------------------------------------------------------------------

interface FeatureDefinition {
  key: string;
  label: string;
  description: string;
  impact: string;
  /** Longer explanation revealed by the toggle's info control. */
  details?: string;
  package: FeatureToggle["package"];
  group: FeatureToggle["group"];
  costsTokens?: boolean;
  stability: "experimental" | "stable" | "deprecated";
  defaultValue: boolean;
  /**
   * The feature works in a static export (`ndx export`), which has no server:
   * it only reads data the export pre-renders. Every other toggle is written
   * off there, whatever the project stores.
   */
  servesStatic?: true;
}

/**
 * Central registry of all feature toggles across n-dx packages.
 * Add new features here as they are developed.
 */
const FEATURE_REGISTRY: FeatureDefinition[] = [
  // ── SourceVision ──────────────────────────────────────────────────
  {
    key: "sourcevision.ask",
    label: "Ask Panel",
    description: "Show the SourceVision Ask page: a prompt/response exchange that answers questions about this project from the existing analysis.",
    impact: "Each question spends tokens on an LLM call. When disabled, Ask stays hidden from the SourceVision sidebar.",
    package: "sourcevision",
    group: "optional",
    costsTokens: true,
    stability: "experimental",
    defaultValue: true,
  },
  // ── Rex ────────────────────────────────────────────────────────────
  {
    key: "rex.showTokenBudget",
    label: "Show Token Budget",
    description: "Display token budget information on Rex task line items and in the detail side panel. When disabled, only non-zero token usage badges are shown.",
    impact: "Adds budget percentage and remaining capacity indicators to task views. No performance impact.",
    package: "rex",
    group: "display",
    stability: "stable",
    defaultValue: false,
    servesStatic: true,
  },
  {
    key: "rex.placementDraft",
    label: "Draft Placement with the Model",
    description: "Show \"Draft with the model\" in an Inbox change's placement form: the text model picks a shortlist target or drafts a new capability or constraint. The draft fills the form; nothing is placed until you press Place or Propose.",
    impact: "Each draft spends tokens on an LLM call. When disabled, the button is hidden and the draft endpoint refuses.",
    package: "rex",
    group: "optional",
    costsTokens: true,
    stability: "experimental",
    defaultValue: false,
  },
  // ── Hench ─────────────────────────────────────────────────────────
  {
    key: "hench.runVerdict",
    label: "Run verdict banner",
    description: "Show a verdict banner on a task's detail panel when its latest run did not complete: why it failed, the first thing to do next, and which attempt it was.",
    impact: "Read-only. The verdict comes from fixed rules over the run record (hench runs diagnose), with no model call.",
    package: "hench",
    group: "optional",
    stability: "experimental",
    defaultValue: true,
    // Not servesStatic: the banner reads GET /api/hench/runs?taskId=, and an
    // export serves one runs.json for every task, without `diagnosis`.
  },
  {
    key: "hench.readyNext",
    label: "Ready next",
    description: "Show Ready next on Live: tracks of ready tasks that can run side by side, each with its command and the reason for every task in or out.",
    impact: "Read-only. The plan comes from fixed rules (ndx work --plan-queue), with no model call; it starts no run and claims nothing.",
    package: "hench",
    group: "connections",
    stability: "experimental",
    defaultValue: true,
  },
  // ── Git ───────────────────────────────────────────────────────────
  {
    key: FAIL_FORWARD_FEATURE,
    label: "Fail-forward mode",
    description: "Commit automatically at the end of every run, every loop iteration, and every settings change, using a fixed message for each kind. Work is saved as it happens instead of piling up uncommitted.",
    impact: "Commits only the paths each step touched, and never pushes. Your own in-progress work is left alone. History gains one small commit per step.",
    details: [
      "What gets committed, and when:",
      "\u2022 After each autonomous run, and after each iteration of a loop \u2014 so an "
        + "interrupted loop still leaves its finished iterations committed.",
      "\u2022 After a settings change, including one made from the pre-run menu.",
      "\u2022 After the PRD or a SourceVision scan is rewritten.",
      "",
      "Each commit uses a fixed message for its kind and stages only the paths that "
        + "step touched, so anything you are in the middle of is left untouched and "
        + "unstaged. Commits carry the usual N-DX trailers. Nothing is ever pushed \u2014 "
        + "committing is the whole promise.",
      "",
      "Off by default. With it off, nothing is committed automatically and behaviour "
        + "is exactly as before.",
    ].join("\n"),
    package: "git",
    group: "git",
    stability: "stable",
    defaultValue: FAIL_FORWARD_DEFAULT,
  },
  {
    key: "git.autoCommitGenerated",
    label: "Auto-commit generated files",
    description: "When every uncommitted file came from the same tool — all PRD files, or all SourceVision scan output — commit them automatically with a constant message instead of waiting for the button in the git panel.",
    impact: "Only ever commits a tree that contains nothing else, and never pushes. A tree holding any of your own work is left alone.",
    package: "git",
    group: "git",
    stability: "stable",
    defaultValue: false,
  },
  {
    key: "git.branchHealth",
    label: "Branch health",
    description: "Show a health strip on each Workspaces card: commits ahead of and behind its base, files predicted to conflict, whether the branches it stacks on are contained, and its PR's failing checks. Expand the strip for the full status.",
    impact: "Read-only, from fixed rules with no model call. git computes the predicted merge in its object store and never touches the worktree, index or HEAD. gh is asked only when Sidecar GitHub reads (web.sidecarGithubReads) are on. When disabled, /api/branch-health refuses.",
    package: "git",
    group: "connections",
    stability: "experimental",
    defaultValue: true,
  },
  // ── Web dashboard ──────────────────────────────────────────────────
  {
    key: "web.sidecar",
    label: "Sidecar",
    description: "Hold conversations with a vendor CLI from the dashboard: each turn posts to the server, which runs the CLI and streams the reply back.",
    impact: "Each turn spends tokens through your Claude or Codex CLI. When disabled, every /api/sidecar route refuses.",
    package: "web",
    group: "connections",
    costsTokens: true,
    stability: "experimental",
    defaultValue: true,
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build toggles list with current values from config. Each value is the route
 * gate's own read (isProjectFeatureEnabled), so the dashboard never shows a
 * feature its routes refuse: a config that cannot be parsed reads every toggle
 * off here too, not the registry default.
 */
function buildToggles(projectDir: string): FeatureToggle[] {
  return FEATURE_REGISTRY.map((def) => {
    const enabled = isProjectFeatureEnabled(projectDir, def.key, def.defaultValue);

    return {
      key: def.key,
      label: def.label,
      description: def.description,
      impact: def.impact,
      ...(def.details ? { details: def.details } : {}),
      package: def.package,
      group: def.group,
      ...(def.costsTokens ? { costsTokens: true } : {}),
      stability: def.stability,
      enabled,
      defaultValue: def.defaultValue,
    };
  });
}

/**
 * Every distinct `group` the registry uses.
 *
 * Settings › Project renders a section per group from a fixed list, so a
 * toggle in a group the page does not list would be invisible. This is the
 * list the page is checked against.
 */
export function featureRegistryGroups(): FeatureToggle["group"][] {
  return [...new Set(FEATURE_REGISTRY.map((d) => d.group))];
}

/**
 * The toggles a static export publishes as `api/features.json`: the shape
 * GET /api/features returns, with every feature that needs a server off.
 * A published dashboard has no routes, so a toggle left on there would show
 * a page or control whose requests can only fail.
 */
function staticExportToggles(projectDir: string): FeatureToggle[] {
  const servesStatic = new Set(FEATURE_REGISTRY.filter((d) => d.servesStatic).map((d) => d.key));
  return buildToggles(projectDir).map((t) => (servesStatic.has(t.key) ? t : { ...t, enabled: false }));
}

/** GET /api/features's body for a project, or with `staticExport` the one a static export publishes. */
export function buildFeaturesResponse(projectDir: string, opts: { staticExport?: boolean } = {}): FeaturesResponse {
  return { toggles: opts.staticExport ? staticExportToggles(projectDir) : buildToggles(projectDir) };
}

/** Every registry key with its built-in default, in registry order. */
export function featureRegistryDefaults(): Array<{ key: string; defaultValue: boolean }> {
  return FEATURE_REGISTRY.map(({ key, defaultValue }) => ({ key, defaultValue }));
}

/**
 * Read one feature toggle's effective value for a project.
 *
 * For routes that must not act when their feature is off. Reads `.n-dx.json`
 * per call rather than caching: toggles are edited from the dashboard while the
 * server runs, and a route that answers from a cached value would keep serving
 * a feature the user just turned off.
 *
 * Fails closed in every ambiguous case: a config file that cannot be parsed
 * yields `false` even for an on-by-default toggle (it may hold a stored
 * `false`), a value that is not a boolean yields the registry default, and an
 * unknown key yields `false`. A gate that opens when it cannot tell is not a
 * gate.
 */
export function isFeatureEnabled(projectDir: string, key: string): boolean {
  const def = FEATURE_REGISTRY.find((d) => d.key === key);
  if (!def) return false;

  // The read itself lives in llm-client, because `ndx work` and the hench run
  // loop need the same answer and never go through this server. Two readers
  // of one toggle would eventually disagree.
  return isProjectFeatureEnabled(projectDir, key, def.defaultValue);
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

const FEATURES_PREFIX = "/api/features";

export async function handleFeaturesRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
): Promise<boolean> {
  // Strip the query string — a trailing "?_=1" cache-buster (or any future
  // query param) must not fall through this exact-equality match to a 404.
  const url = (req.url || "/").split("?")[0];
  const method = req.method || "GET";

  // GET /api/features — return all toggles with current state
  if (method === "GET" && url === FEATURES_PREFIX) {
    jsonResponse(res, 200, buildFeaturesResponse(ctx.projectDir));
    return true;
  }

  // PUT /api/features — update one or more toggle values
  if (method === "PUT" && url === FEATURES_PREFIX) {
    try {
      const body = await readBody(req, res);
      const parsed = JSON.parse(body) as { changes: Record<string, boolean> };

      if (!parsed.changes || typeof parsed.changes !== "object") {
        errorResponse(res, 400, "Request body must include a 'changes' object mapping feature keys to boolean values.");
        return true;
      }

      // Validate all keys exist in registry
      const validKeys = new Set(FEATURE_REGISTRY.map((d) => d.key));
      const invalidKeys = Object.keys(parsed.changes).filter((k) => !validKeys.has(k));
      if (invalidKeys.length > 0) {
        errorResponse(res, 400, `Unknown feature key(s): ${invalidKeys.join(", ")}`);
        return true;
      }

      // Validate all values are boolean
      for (const [key, value] of Object.entries(parsed.changes)) {
        if (typeof value !== "boolean") {
          errorResponse(res, 400, `Feature "${key}" value must be a boolean, got ${typeof value}`);
          return true;
        }
      }

      // Apply changes to .n-dx.json
      const config = readNdxConfig(ctx.projectDir);
      if (!config.features || typeof config.features !== "object") {
        config.features = {};
      }
      const features = config.features as Record<string, unknown>;

      const applied: Array<{ key: string; enabled: boolean }> = [];
      for (const [key, value] of Object.entries(parsed.changes)) {
        setConfigValue(features, key, value);
        applied.push({ key, enabled: value });
      }

      writeNdxConfig(ctx.projectDir, config);
      // Fail-forward commits the change; a no-op when the mode is off.
      await commitSettingsChange(
        ctx.projectDir,
        resolveLayout(ctx.projectDir).configFile,
        "features",
      );

      jsonResponse(res, 200, { applied });
      return true;
    } catch (err) {
      if (respondIfConfigHeld(res, err)) return true;
      errorResponse(res, 400, err instanceof Error ? err.message : "Invalid request body");
      return true;
    }
  }

  return false;
}
