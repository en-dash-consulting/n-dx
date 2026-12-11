/**
 * The project settings rex owns, read and written from the dashboard.
 *
 * `rex.applyOn` decides when a completed change's amendments reach the product
 * layer; `rex.placement.autoAccept` decides when a placement is taken without
 * a human; `rex.generateShortTitles` decides whether the model names a new or
 * retitled item whose title runs past ten words; `rex.areaScan` decides whether
 * Plan's "Scan code for areas" proposes areas for review or adds them at
 * once. All are saved to the `rex`
 * section of `.n-dx.json` — the same file and
 * the same keys the CLI reads through `loadApplyOn` / `loadPlacementSettings`,
 * so a value saved here is the value `rex` acts on.
 *
 * What counts as valid is rex's to say, not this route's: the accepted values,
 * the defaults and the fallback for a stored value that is neither all come
 * through the gateway. The parsers are pure, so this route does the file read
 * (as every other settings route here does) and hands rex the parsed section.
 * Their warnings are passed through rather than swallowed — a config hand-edited
 * to `applyOn: "later"` is silently running as `complete`, and the page that
 * edits the setting is the right place to learn that.
 *
 * `rex.generateShortTitles` is also read from rex's own `config.json` (where
 * `ndx config` writes it), the project config winning; the GET reports the
 * value rex acts on, through rex's own loader.
 *
 * GET /api/rex/settings — current values, the choices, and any warnings
 * PUT /api/rex/settings — write any of them; null removes the override
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { relativeToRoot, resolveLayout } from "@n-dx/llm-client";
import {
  APPLY_ON,
  DEFAULT_APPLY_ON,
  DEFAULT_PLACEMENT_SETTINGS,
  PLACEMENT_AUTO_ACCEPT,
  parseApplyOn,
  parsePlacementSettings,
  loadGenerateShortTitles,
  type ApplyOn,
  type PlacementAutoAccept,
} from "./rex-gateway.js";
import type { ServerContext } from "./types.js";
import { commitSettingsChange } from "./settings-commit.js";
import { readNdxConfig, writeNdxConfig } from "./ndx-config-file.js";
import { respondIfConfigHeld } from "./config-write-gate.js";
import { jsonResponse, errorResponse, readBody } from "./response-utils.js";
import { isRecord } from "../shared/index.js";

// ---------------------------------------------------------------------------
// rex.areaScan
// ---------------------------------------------------------------------------

/**
 * What Plan's "Scan code for areas" does with what it finds: `propose` shows
 * the areas for review and adds only the ones accepted; `write` adds them at
 * once. A dashboard behaviour, so the dashboard parses it: the scan itself
 * (rex's `scanForAreas`) never writes.
 */
export const AREA_SCAN_MODES = ["propose", "write"] as const;
export type AreaScanMode = (typeof AREA_SCAN_MODES)[number];
export const DEFAULT_AREA_SCAN_MODE: AreaScanMode = "propose";

/** `rex.areaScan` from the `rex` config section; the default, with a warning, when it is not a mode. */
export function parseAreaScanMode(rex: Record<string, unknown>): { mode: AreaScanMode; warnings: string[] } {
  const raw = rex["areaScan"];
  if (raw === undefined) return { mode: DEFAULT_AREA_SCAN_MODE, warnings: [] };
  if (typeof raw === "string" && (AREA_SCAN_MODES as readonly string[]).includes(raw)) return { mode: raw as AreaScanMode, warnings: [] };
  return {
    mode: DEFAULT_AREA_SCAN_MODE,
    warnings: [`rex.areaScan must be one of ${AREA_SCAN_MODES.join(", ")}; got ${JSON.stringify(raw)}`],
  };
}

/** The mode the project at `projectDir` runs the area scan in. */
export function readAreaScanMode(projectDir: string): AreaScanMode {
  return parseAreaScanMode(rexSectionOf(readConfigObject(projectDir))).mode;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** The shape returned by GET /api/rex/settings. */
export interface RexSettingsResponse {
  /** Effective `rex.applyOn` — the stored value, or the default when unset or invalid. */
  applyOn: ApplyOn;
  /** Whether `rex.applyOn` is written in the config at all. */
  applyOnSet: boolean;
  /** Effective `rex.placement.autoAccept`. */
  placementAutoAccept: PlacementAutoAccept;
  /** Whether `rex.placement.autoAccept` is written in the config at all. */
  placementAutoAcceptSet: boolean;
  /** Effective `rex.generateShortTitles`: on unless a config sets it false. */
  generateShortTitles: boolean;
  /** Whether `rex.generateShortTitles` is written in the project config. */
  generateShortTitlesSet: boolean;
  /** Effective `rex.areaScan`. */
  areaScan: AreaScanMode;
  /** Whether `rex.areaScan` is written in the config at all. */
  areaScanSet: boolean;
  /** Every value each setting accepts, in the order a chooser should offer them. */
  choices: {
    applyOn: readonly ApplyOn[];
    placementAutoAccept: readonly PlacementAutoAccept[];
    areaScan: readonly AreaScanMode[];
  };
  /** What each setting falls back to when unset. */
  defaults: {
    applyOn: ApplyOn;
    placementAutoAccept: PlacementAutoAccept;
    generateShortTitles: boolean;
    areaScan: AreaScanMode;
  };
  /** Rex's own complaints about stored values it had to fall back from. */
  warnings: string[];
  /**
   * The file the settings live in, relative to the project root; `.n-dx.json`
   * or `.ndx/config.json`. For display: the viewer cannot ask the resolver.
   */
  configFile: string;
}

/** The shape expected by PUT /api/rex/settings. A key left out is left alone. */
interface RexSettingsPutBody {
  /** New `rex.applyOn`, or null to remove the override. */
  applyOn?: ApplyOn | null;
  /** New `rex.placement.autoAccept`, or null to remove the override. */
  placementAutoAccept?: PlacementAutoAccept | null;
  /** New `rex.generateShortTitles`, or null to remove the override. */
  generateShortTitles?: boolean | null;
  /** New `rex.areaScan`, or null to remove the override. */
  areaScan?: AreaScanMode | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The project config, or an empty object when it is absent, unparseable or not an object. */
function readConfigObject(projectDir: string): Record<string, unknown> {
  const parsed: unknown = readNdxConfig(projectDir);
  return isRecord(parsed) ? parsed : {};
}

/** The `rex` section of the config, or an empty one. */
function rexSectionOf(config: Record<string, unknown>): Record<string, unknown> {
  const raw = config["rex"];
  return isRecord(raw) ? raw : {};
}

/** The `rex.placement` sub-section, or an empty one. */
function placementSectionOf(rex: Record<string, unknown>): Record<string, unknown> {
  const raw = rex["placement"];
  return isRecord(raw) ? raw : {};
}

export async function extractRexSettings(projectDir: string): Promise<RexSettingsResponse> {
  const config = readConfigObject(projectDir);
  const rex = rexSectionOf(config);

  const { applyOn, warnings: applyWarnings } = parseApplyOn(rex);
  const { settings, warnings: placementWarnings } = parsePlacementSettings(rex);
  const { mode: areaScan, warnings: areaScanWarnings } = parseAreaScanMode(rex);

  const layout = resolveLayout(projectDir);
  return {
    applyOn,
    applyOnSet: rex["applyOn"] !== undefined,
    placementAutoAccept: settings.autoAccept,
    placementAutoAcceptSet: placementSectionOf(rex)["autoAccept"] !== undefined,
    generateShortTitles: await loadGenerateShortTitles(layout.rexDir),
    generateShortTitlesSet: rex["generateShortTitles"] !== undefined,
    areaScan,
    areaScanSet: rex["areaScan"] !== undefined,
    choices: { applyOn: APPLY_ON, placementAutoAccept: PLACEMENT_AUTO_ACCEPT, areaScan: AREA_SCAN_MODES },
    defaults: {
      applyOn: DEFAULT_APPLY_ON,
      placementAutoAccept: DEFAULT_PLACEMENT_SETTINGS.autoAccept,
      generateShortTitles: true,
      areaScan: DEFAULT_AREA_SCAN_MODE,
    },
    // Only the warnings about what this route edits: `rex.placement.models` is
    // not on this page, so complaining about it here names a field the reader
    // cannot act on.
    warnings: [...applyWarnings, ...placementWarnings.filter((w) => w.startsWith("rex.placement.autoAccept")), ...areaScanWarnings],
    configFile: relativeToRoot(layout, layout.configFile),
  };
}

/**
 * Check one incoming value against the list rex accepts.
 *
 * `undefined` means "not in the body" and `null` means "remove the override";
 * both are fine. Anything else must be a value the parser would keep, because
 * a value it would reject is one the CLI silently ignores — the save would
 * appear to work and change nothing.
 */
function invalidChoice<T extends string>(
  key: string,
  value: unknown,
  allowed: readonly T[],
): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" && (allowed as readonly string[]).includes(value)) return null;
  return `${key} must be one of ${allowed.join(", ")}, or null to use the default`;
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

const REX_SETTINGS_PATH = "/api/rex/settings";

/** Handle the rex settings API. Returns true when the request was handled. */
export async function handleRexSettingsRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
): Promise<boolean> {
  // Strip the query string — a cache-buster must not fall through this
  // exact-equality match to the generic /api/rex/ router's 404.
  const url = (req.url || "/").split("?")[0];
  const method = req.method || "GET";

  if (url !== REX_SETTINGS_PATH) return false;

  if (method === "GET") {
    jsonResponse(res, 200, await extractRexSettings(ctx.projectDir));
    return true;
  }

  if (method !== "PUT") return false;

  try {
    const parsed = JSON.parse(await readBody(req, res)) as RexSettingsPutBody;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      errorResponse(res, 400, "Body must be an object");
      return true;
    }

    const problem =
      invalidChoice("applyOn", parsed.applyOn, APPLY_ON) ??
      invalidChoice("placementAutoAccept", parsed.placementAutoAccept, PLACEMENT_AUTO_ACCEPT) ??
      invalidChoice("areaScan", parsed.areaScan, AREA_SCAN_MODES) ??
      (parsed.generateShortTitles === undefined || parsed.generateShortTitles === null || typeof parsed.generateShortTitles === "boolean"
        ? null
        : "generateShortTitles must be true or false, or null to use the default");
    if (problem) {
      errorResponse(res, 400, problem);
      return true;
    }

    const config = readConfigObject(ctx.projectDir);
    const rex = rexSectionOf(config);
    config["rex"] = rex;

    const applied: Array<{ field: string; value: string | boolean | null }> = [];

    if ("applyOn" in parsed) {
      if (parsed.applyOn === null || parsed.applyOn === undefined) {
        delete rex["applyOn"];
        applied.push({ field: "rex.applyOn", value: null });
      } else {
        rex["applyOn"] = parsed.applyOn;
        applied.push({ field: "rex.applyOn", value: parsed.applyOn });
      }
    }

    if ("placementAutoAccept" in parsed) {
      const placement = placementSectionOf(rex);
      if (parsed.placementAutoAccept === null || parsed.placementAutoAccept === undefined) {
        delete placement["autoAccept"];
        applied.push({ field: "rex.placement.autoAccept", value: null });
      } else {
        placement["autoAccept"] = parsed.placementAutoAccept;
        applied.push({ field: "rex.placement.autoAccept", value: parsed.placementAutoAccept });
      }
      // An empty `placement` is noise in a hand-edited file; drop it rather
      // than leave `"placement": {}` behind a removed override.
      if (Object.keys(placement).length === 0) delete rex["placement"];
      else rex["placement"] = placement;
    }

    if ("generateShortTitles" in parsed) {
      if (parsed.generateShortTitles === null || parsed.generateShortTitles === undefined) {
        delete rex["generateShortTitles"];
        applied.push({ field: "rex.generateShortTitles", value: null });
      } else {
        rex["generateShortTitles"] = parsed.generateShortTitles;
        applied.push({ field: "rex.generateShortTitles", value: parsed.generateShortTitles });
      }
    }

    if ("areaScan" in parsed) {
      if (parsed.areaScan === null || parsed.areaScan === undefined) delete rex["areaScan"];
      else rex["areaScan"] = parsed.areaScan;
      applied.push({ field: "rex.areaScan", value: parsed.areaScan ?? null });
    }

    // Same for the section itself: nothing of rex's left means no `rex` key.
    if (Object.keys(rex).length === 0) delete config["rex"];

    writeNdxConfig(ctx.projectDir, config);
    // Fail-forward commits the change; a no-op when the mode is off.
    await commitSettingsChange(
      ctx.projectDir,
      resolveLayout(ctx.projectDir).configFile,
      "rex",
    );
    jsonResponse(res, 200, { applied, settings: await extractRexSettings(ctx.projectDir) });
    return true;
  } catch (err) {
    if (respondIfConfigHeld(res, err)) return true;
    errorResponse(res, 400, err instanceof Error ? err.message : "Invalid request body");
    return true;
  }
}
