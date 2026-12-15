/**
 * Which sourcevision findings `ndx self-heal` acts on and counts.
 *
 * Self-heal never acts on the tests map's findings (category `tests`): a
 * static "untested" can be wrong, because code covered only through spawned
 * end-to-end runs reads as untested, and self-heal would write tests for
 * covered code. A person still sees them in `rex recommend`, the dashboard and
 * MCP. Structural findings are left out unless `--include-structural` asks.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { resolveLayout } from "./layout.js";

/**
 * The finding filters every `rex recommend` listing self-heal makes passes:
 * step 2, the JSON preview, the `--accept` step (capture-only too) and the
 * remaining count. `--exclude-tests` is independent of `--include-structural`.
 *
 * @param {{ includeStructural: boolean }} opts
 * @returns {string[]}
 */
export function selfHealRecommendFilters({ includeStructural }) {
  return [...(includeStructural ? [] : ["--exclude-structural"]), "--exclude-tests"];
}

/**
 * File-level code health for self-heal's regression guard: zone-independent
 * signals that do not move with zone reassignment. `codeFindingCount` counts
 * warning-or-worse findings of category `code` only, so tests findings never
 * count. Null when the layout cannot be resolved.
 *
 * @param {string} dir
 * @returns {{ circularDeps: number, codeFindingCount: number, unusedExports: number } | null}
 */
export function readCodeHealthMetrics(dir) {
  let svDir;
  try {
    svDir = resolveLayout(dir).sourcevisionDir;
  } catch {
    return null;
  }
  const read = (file) => {
    try {
      return JSON.parse(readFileSync(resolve(svDir, file), "utf-8"));
    } catch {
      return null; // not written yet: counts as zero
    }
  };

  const zonesFindings = read("zones.json")?.findings;
  const findings = Array.isArray(zonesFindings) ? zonesFindings : [];
  return {
    circularDeps: read("imports.json")?.summary?.circularCount ?? 0,
    codeFindingCount: findings.filter(
      (f) => f.category === "code" && (f.severity === "warning" || f.severity === "critical"),
    ).length,
    unusedExports: read("callgraph.json")?.summary?.unusedExportCount ?? 0,
  };
}
