/**
 * `sourcevision needs-work` — print the needs-work set of the last analysis:
 * the recommended next steps, the findings no step covers, and the zones they
 * mark with a "!".
 *
 * The same rule (`deriveNeedsWork`) the dashboard's `/api/sv/needs-work` and
 * the Graview projection read, computed from `zones.json` on each call rather
 * than persisted, so a rule change shows without a re-analysis. `ndx export`
 * spawns `needs-work --json` to pre-render the static dashboard's answer: the
 * orchestration tier spawns sourcevision, it does not import it.
 *
 * @module sourcevision/cli/commands/needs-work
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { bold, dim, red, yellow } from "@n-dx/llm-client";
import { deriveNeedsWork, type NeedsWork, type NeedsWorkManifest } from "../../analyzers/needs-work.js";
import type { Zones } from "../../schema/index.js";
import { resolveSourcevisionPaths } from "../../paths.js";
import { CLIError } from "../errors.js";
import { DATA_FILES } from "../sourcevision-core.js";
import { result } from "../output.js";

export interface NeedsWorkOptions {
  /** Print the machine-readable needs-work set instead of the summary. */
  json?: boolean;
}

/**
 * The needs-work set of the analysis in `dir`. The manifest is read only for
 * the last run's mode, which a zones.json older than `enrichmentMode` needs
 * for its enrichment gates; without a readable manifest the gates read the
 * zones' own pass.
 *
 * @throws CLIError when there is no zones.json, or it is not JSON.
 */
export function loadNeedsWork(dir: string): NeedsWork {
  const absDir = resolve(dir);
  const { svDir } = resolveSourcevisionPaths(absDir);
  const zonesPath = join(svDir, DATA_FILES.zones);
  if (!existsSync(zonesPath)) {
    throw new CLIError(
      `No zones found in ${absDir}`,
      "Run 'sourcevision analyze' first — zones are written as part of an analysis.",
    );
  }
  let zones: Zones;
  try {
    zones = JSON.parse(readFileSync(zonesPath, "utf-8")) as Zones;
  } catch (err) {
    throw new CLIError(
      `Could not read ${zonesPath}: ${err instanceof Error ? err.message : String(err)}`,
      "Re-run 'sourcevision analyze' to rewrite it.",
    );
  }
  return deriveNeedsWork(zones, { manifest: readManifest(join(svDir, DATA_FILES.manifest)) });
}

function readManifest(path: string): NeedsWorkManifest | null {
  try {
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) as NeedsWorkManifest : null;
  } catch {
    return null;
  }
}

export function cmdNeedsWork(dir: string, options: NeedsWorkOptions = {}): void {
  const needsWork = loadNeedsWork(dir);

  if (options.json) {
    // console.log rather than result(): --json output is the point of the
    // invocation, so --quiet must not suppress it.
    console.log(JSON.stringify(needsWork));
    return;
  }

  result(`\n${bold("Needs work")}  ${needsWork.items.length} item${needsWork.items.length === 1 ? "" : "s"}\n`);
  for (const item of needsWork.items) {
    const where = item.zones.length > 0 ? dim(`  (${item.zones.join(", ")})`) : "";
    result(`  ${dim(`[${item.level}]`)} ${item.title}${where}`);
  }
  const marked = Object.entries(needsWork.zones);
  if (marked.length > 0) {
    result(`\n${bold("Zones marked !")}`);
    for (const [id, need] of marked) {
      const mark = need.mark === "crit" ? red("!") : yellow("!");
      const why = need.needsWork ? need.recommendation ?? "" : `metrics: ${need.concerns.join(", ")}`;
      result(`  ${mark} ${id}  ${dim(why)}`);
    }
  }
  for (const gate of needsWork.gated) {
    const label = gate.gate === "architecture" ? "Architecture findings" : `${gate.gate[0]!.toUpperCase()}${gate.gate.slice(1)}`;
    result(dim(`\n${label} need enrichment pass ${gate.pass}: run a full analysis to list them.`));
  }
  result(dim("\nFull detail: sourcevision needs-work --json\n"));
}
