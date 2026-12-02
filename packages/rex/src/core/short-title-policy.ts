/**
 * Whether rex writes short titles itself (`rex.generateShortTitles`).
 *
 * On by default. Off, no create or title edit asks a model for a short title
 * and the analyze prompts stop requesting one; a short title a person supplies
 * (`--short-title`, `shortTitle`) is stored as before.
 *
 * The setting is read from rex's `config.json` and from the `rex` section of
 * the project config (`.n-dx.json`, then its machine-local overlay), the
 * project config winning — the precedence `store.loadConfig()` gives every
 * rex setting.
 *
 * @module core/short-title-policy
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadProjectOverrides } from "@n-dx/llm-client";

export const GENERATE_SHORT_TITLES_KEY = "generateShortTitles";
export const DEFAULT_GENERATE_SHORT_TITLES = true;

/**
 * Read `generateShortTitles` from a parsed `rex` config section. Only a
 * boolean counts; anything else is reported and read as the default.
 */
export function parseGenerateShortTitles(rexSection: Record<string, unknown>): { enabled: boolean; warnings: string[] } {
  const value = rexSection[GENERATE_SHORT_TITLES_KEY];
  if (value === undefined) return { enabled: DEFAULT_GENERATE_SHORT_TITLES, warnings: [] };
  if (typeof value === "boolean") return { enabled: value, warnings: [] };
  return {
    enabled: DEFAULT_GENERATE_SHORT_TITLES,
    warnings: [`rex.${GENERATE_SHORT_TITLES_KEY}: ${JSON.stringify(value)} is not true or false; using ${DEFAULT_GENERATE_SHORT_TITLES}`],
  };
}

async function packageSection(rexDir: string): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(rexDir, "config.json"), "utf-8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Whether short titles are generated for the project whose rex directory is
 * `rexDir`. Never throws: an unreadable config reads as the default.
 */
export async function loadGenerateShortTitles(rexDir: string): Promise<boolean> {
  let overrides: Record<string, unknown> = {};
  try {
    overrides = await loadProjectOverrides(rexDir, "rex");
  } catch {
    // An unreadable project config must not stop a create; the package file still counts.
  }
  return parseGenerateShortTitles({ ...(await packageSection(rexDir)), ...overrides }).enabled;
}
