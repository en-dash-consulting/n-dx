/**
 * CI pipeline for n-dx.
 *
 * Runs the full analysis pipeline, validates PRD health, and generates
 * a comprehensive report. Designed for CI environments.
 *
 * Steps:
 *   0. community files check        (CODE_OF_CONDUCT.md exists and is non-empty)
 *   0a. architecture docs freshness (docs/architecture/ staleness check)
 *   1. sourcevision analyze --fast  (codebase analysis, no AI enrichment)
 *   2. sourcevision validate        (schema checks on analysis output)
 *   3. zone health check            (cohesion/coupling threshold assertions)
 *   3a. zone ID consistency         (zones.json ↔ zone output directories)
 *   3b. gateway import boundary     (cross-package imports must use gateways)
 *   3c. architecture policy         (restricted imports: ci.restrictedImports, and
 *                                    the child_process allowlist on n-dx itself)
 *   3e. config secrets              (no api_key in a git-tracked .n-dx.json)
 *   4. rex validate --format=json   (PRD health checks)
 *   5. rex status --format=json     (completion stats)
 *
 * Exits 0 if all steps pass, 1 otherwise.
 */

import { spawn, spawnSync } from "child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { dirname, isAbsolute, join, resolve, relative, sep } from "path";
import { fileURLToPath } from "url";
import { findSharedSecrets, loadProjectConfigStrict, loadShellTestEnv, LOCAL_CONFIG_FILE, PROJECT_CONFIG_FILE, projectConfigLabel } from "./config.js";
import { localConfigStatus } from "./local-config-status.js";
import { isGitTracked } from "./gitignore.js";
import { layoutStateNames, relativeToRoot, resolveLayout } from "./layout.js";
import { resolveCommandOnPath } from "./win-spawn.js";

const __dir = dirname(fileURLToPath(import.meta.url));
const MONOREPO_ROOT = resolve(__dir, "../..");

/** Directory entry names a source scan must not descend into. */
function sourceScanSkipDirs() {
  return new Set(["node_modules", "dist", ".git", ...layoutStateNames().dirNames]);
}

/**
 * Run a subprocess and capture its stdout/stderr.
 * Returns { code, stdout, stderr }.
 *
 * @param {string}   script    Path to the Node.js script to run.
 * @param {string[]} args      Arguments forwarded to the script.
 * @param {Function} spawnFn  spawn-compatible function used to create the
 *   child process.  Callers pass a tracked wrapper so the child is
 *   registered with the global cleanup gate and terminated on SIGINT/SIGTERM.
 */
function runCapture(script, args, spawnFn) {
  return new Promise((res) => {
    const child = spawnFn(
      process.execPath,
      [resolve(MONOREPO_ROOT, script), ...args],
      { stdio: ["ignore", "pipe", "pipe"] },
    );

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("close", (code) => res({ code: code ?? 1, stdout, stderr }));
  });
}

// ── CI phases ────────────────────────────────────────────────────────────────
// Each phase runs a cohesive group of CI steps and returns { ok, steps }.
// runCI orchestrates the phases and assembles the final report.

/**
 * Phase: documentation checks.
 * Steps: community files, architecture docs freshness, guide docs freshness, docs build.
 */
async function runDocsPhase(dir, info, isJSON, spawnTracked) {
  const steps = [];
  let allOk = true;

  // Step 0: community files
  info("── community files ──");
  const communityResult = checkCommunityFiles(dir);
  if (!communityResult.ok) allOk = false;
  steps.push({
    name: "community-files",
    ok: communityResult.ok,
    detail: communityResult.ok
      ? `${communityResult.checked} community file(s) present`
      : `${communityResult.missing.length} required community file(s) missing or empty`,
    ...(communityResult.missing.length > 0 ? { missing: communityResult.missing } : {}),
  });
  if (communityResult.ok) {
    info(`  ✓ community files (${communityResult.checked} checked)`);
  } else {
    info(`  ✗ community files`);
    if (!isJSON) {
      for (const m of communityResult.missing) info(`    ✗ ${m}`);
    }
  }

  // Step 0a: architecture docs freshness (warn-only)
  info("── architecture docs freshness ──");
  const archDocsResult = checkArchitectureDocsFreshness(dir);
  steps.push({
    name: "architecture-docs-freshness",
    ok: true,
    detail: archDocsResult.stale.length === 0
      ? `${archDocsResult.checked} architecture doc(s) up to date`
      : `${archDocsResult.stale.length} architecture doc(s) may be stale`,
    ...(archDocsResult.stale.length > 0 ? { stale: archDocsResult.stale } : {}),
  });
  if (archDocsResult.stale.length === 0) {
    info(`  ✓ architecture docs freshness (${archDocsResult.checked} checked)`);
  } else {
    info(`  ⚠ architecture docs freshness`);
    if (!isJSON) {
      for (const s of archDocsResult.stale) info(`    ⚠ ${s}`);
    }
  }

  // Step 0b: guide docs freshness (warn-only)
  info("── guide docs freshness ──");
  const guideDocsResult = checkDocsFreshness(dir, "guide", GUIDE_SOURCE_FILES);
  steps.push({
    name: "guide-docs-freshness",
    ok: true,
    detail: guideDocsResult.stale.length === 0
      ? `${guideDocsResult.checked} guide doc(s) up to date`
      : `${guideDocsResult.stale.length} guide doc(s) may be stale`,
    ...(guideDocsResult.stale.length > 0 ? { stale: guideDocsResult.stale } : {}),
  });
  if (guideDocsResult.stale.length === 0) {
    info(`  ✓ guide docs freshness (${guideDocsResult.checked} checked)`);
  } else {
    info(`  ⚠ guide docs freshness`);
    if (!isJSON) {
      for (const s of guideDocsResult.stale) info(`    ⚠ ${s}`);
    }
  }

  // Step 0c: docs build. `docs:build` is the repository's own script, so it
  // runs with the repository-command environment, never the operator's shell.
  info("── docs build ──");
  const docsEnv = await loadShellTestEnv(dir);
  if (docsEnv.policyError !== undefined) {
    info(`  ⚠ project guard.env policy could not be loaded (${docsEnv.policyError}); the malformed field was ignored; valid environment filters still apply to the docs build`);
  }
  // On Windows cmd.exe looks for `pnpm` in the checkout before PATH, so a
  // committed `pnpm.cmd` would run in place of the operator's pnpm;
  // NoDefaultCurrentDirectoryInExePath turns that lookup off.
  const docsBuildEnv = process.platform === "win32" ? { ...docsEnv.env, NoDefaultCurrentDirectoryInExePath: "1" } : docsEnv.env;
  const docsBuild = await new Promise((res) => {
    const child = spawnTracked("pnpm", ["docs:build"], { cwd: dir, env: docsBuildEnv, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32", windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    // pnpm missing from PATH: record a failed docs build, as for any other
    // failure, instead of an unhandled 'error' that ends `ndx ci`.
    child.on("error", (err) => res({ code: 1, stdout, stderr: `${stderr}${err.message}\n` }));
    child.on("close", (code) => res({ code: code ?? 1, stdout, stderr }));
  });
  const docsBuildOk = docsBuild.code === 0;
  // docs-build failure is recorded but does not fail the pipeline —
  // the step is informational (catches regressions) but not a gate.
  steps.push({
    name: "docs-build",
    ok: docsBuildOk,
    detail: docsBuildOk ? "docs site builds successfully" : "docs build failed",
    ...(docsBuildOk ? {} : { stderr: docsBuild.stderr.slice(-500) }),
  });
  if (docsBuildOk) {
    info("  ✓ docs build");
  } else if (resolveCommandOnPath("pnpm", { env: docsBuildEnv }) === null) {
    // Asked of PATH, not of the failure's text: a missing pnpm is `spawn pnpm
    // ENOENT` on POSIX and a localized cmd.exe message on Windows.
    info("  ✗ docs build failed: pnpm is not on PATH, so `pnpm docs:build` could not run");
  } else {
    info("  ✗ docs build failed");
    if (!isJSON) {
      const lines = docsBuild.stderr.split("\n").filter((l) => l.includes("dead link") || l.includes("error"));
      for (const l of lines.slice(0, 10)) info(`    ${l.trim()}`);
    }
  }

  return { ok: allOk, steps };
}

/**
 * Phase: sourcevision analysis.
 * Steps: sourcevision analyze, sourcevision validate.
 */
async function runAnalysisPhase(dir, info, isJSON, tools, spawnTracked) {
  const steps = [];
  let allOk = true;

  // Step 1: sourcevision analyze
  info("── sourcevision analyze ──");
  // A restricted-import excludeDirs entry is the operator's way out of an
  // EACCES in the walk; analysis must not then fail on it, or on a directory
  // under it.
  const skipped = await unlistableExcludedDirs(dir);
  const excludeArgs = skipped.map((d) => `--exclude-dir=${d}`);
  const svAnalyze = await runCapture(tools.sourcevision, ["analyze", "--fast", "--quiet", ...excludeArgs, dir], spawnTracked);
  const svOk = svAnalyze.code === 0;
  if (!svOk) allOk = false;
  const skippedNote = skipped.length > 0
    ? ` (not entered, in ${RESTRICTED_IMPORTS_KEY} excludeDirs and holding a directory it cannot list: ${skipped.map((d) => `${d}/`).join(", ")})`
    : "";
  steps.push({
    name: "sourcevision",
    ok: svOk,
    detail: svOk ? `Analysis complete${skippedNote}` : trimOutput(svAnalyze.stderr || svAnalyze.stdout),
  });
  if (svOk) {
    info(`  ✓ sourcevision analyze${skippedNote}`);
  } else {
    info(`  ✗ sourcevision analyze`);
    if (!isJSON) printIndented(svAnalyze.stderr || svAnalyze.stdout, info);
  }

  // Step 2: sourcevision validate
  info("── sourcevision validate ──");
  const svValidate = await runCapture(tools.sourcevision, ["validate", "--quiet", dir], spawnTracked);
  const svValOk = svValidate.code === 0;
  if (!svValOk) allOk = false;
  steps.push({
    name: "sourcevision-validate",
    ok: svValOk,
    detail: svValOk ? "All modules valid" : trimOutput(svValidate.stdout || svValidate.stderr),
  });
  if (svValOk) {
    info("  ✓ sourcevision validate");
  } else {
    info(`  ✗ sourcevision validate`);
    if (!isJSON) printIndented(svValidate.stdout || svValidate.stderr, info);
  }

  return { ok: allOk, steps };
}

/**
 * Phase: architectural boundary checks.
 * Steps: zone health, zone ID consistency, gateway imports, architecture policy,
 * data-layer contract, config secrets (the one async step — it reads .n-dx.json).
 */
async function runBoundaryPhase(dir, info, isJSON) {
  const steps = [];
  let allOk = true;

  // Step 3: zone health
  info("── zone health ──");
  const zoneHealth = checkZoneHealth(dir);
  if (!zoneHealth.ok) allOk = false;
  steps.push({
    name: "zone-health",
    ok: zoneHealth.ok,
    detail: zoneHealth.ok
      ? `${zoneHealth.checked} zones checked, all within thresholds`
      : `${zoneHealth.violations.length} zone(s) exceed health thresholds`,
    ...(zoneHealth.violations.length > 0 ? { violations: zoneHealth.violations } : {}),
  });
  if (zoneHealth.ok) {
    const phantomNote = zoneHealth.phantomSkipped > 0 ? `, ${zoneHealth.phantomSkipped} phantom zone(s) excluded` : "";
    info(`  ✓ zone health (${zoneHealth.checked} zones checked${phantomNote})`);
  } else {
    info(`  ✗ zone health`);
    if (!isJSON) {
      for (const v of zoneHealth.violations) {
        info(`    ✗ ${v.id}: cohesion=${v.cohesion.toFixed(2)}, coupling=${v.coupling.toFixed(2)}`);
      }
    }
  }

  // Step 3a: zone ID consistency
  info("── zone ID consistency ──");
  const zoneConsistency = checkZoneIdConsistency(dir);
  if (!zoneConsistency.ok) allOk = false;
  steps.push({
    name: "zone-id-consistency",
    ok: zoneConsistency.ok,
    detail: zoneConsistency.ok
      ? `${zoneConsistency.checked} zone IDs consistent across zones.json and zone output directories`
      : `${zoneConsistency.mismatches.length} zone ID inconsistency(ies) found`,
    ...(zoneConsistency.mismatches.length > 0 ? { mismatches: zoneConsistency.mismatches } : {}),
  });
  if (zoneConsistency.ok) {
    info(`  ✓ zone ID consistency (${zoneConsistency.checked} zones checked)`);
  } else {
    info(`  ✗ zone ID consistency`);
    if (!isJSON) {
      for (const m of zoneConsistency.mismatches) info(`    ✗ ${m}`);
    }
  }

  // Step 3b: gateway imports
  info("── gateway imports ──");
  const gatewayResult = checkGatewayImports(dir);
  if (!gatewayResult.ok) allOk = false;
  steps.push({
    name: "gateway-imports",
    ok: gatewayResult.ok,
    detail: gatewayResult.ok
      ? `${gatewayResult.checked} files checked, all cross-package imports use gateways`
      : describeStepFailure(gatewayResult, "file(s) bypass gateway pattern"),
    ...(gatewayResult.violations.length > 0 ? { violations: gatewayResult.violations } : {}),
  });
  if (gatewayResult.ok) {
    info(`  ✓ gateway imports (${gatewayResult.checked} files checked)`);
  } else {
    info(`  ✗ gateway imports`);
    if (!isJSON) {
      for (const v of gatewayResult.violations) info(`    ✗ ${v.line ? `${v.file}:${v.line} — ` : ""}${v.message}`);
    }
  }

  // Step 3c: architecture policy — restricted imports. Applies only where a
  // rule exists: n-dx's own child_process allowlist on the monorepo, and any
  // rule a project configures under ci.restrictedImports.
  info("── architecture policy ──");
  const archResult = await checkRestrictedImports(dir);
  if (!archResult.ok) allOk = false;
  steps.push({
    name: "architecture-policy",
    ok: archResult.ok,
    detail: !archResult.applies
      ? `skipped (no ${RESTRICTED_IMPORTS_KEY} configured)`
      : archResult.ok
      ? `${archResult.checked} files checked against ${plural(archResult.rules, "restricted-import rule")}, no unauthorized imports`
      : describeStepFailure(archResult, "restricted-import violation(s) found"),
    ...(archResult.violations.length > 0 ? { violations: archResult.violations } : {}),
  });
  if (!archResult.applies) {
    info(`  ✓ architecture policy (skipped: no ${RESTRICTED_IMPORTS_KEY} configured)`);
  } else if (archResult.ok) {
    info(`  ✓ architecture policy (${archResult.checked} files checked)`);
  } else {
    info(`  ✗ architecture policy`);
    if (!isJSON) {
      for (const v of archResult.violations) info(`    ✗ ${v}`);
    }
  }

  // Step 3d: data-layer contract
  info("── data-layer contract ──");
  const dataLayerResult = checkDataLayerContract(dir);
  if (!dataLayerResult.ok) allOk = false;
  steps.push({
    name: "data-layer-contract",
    ok: dataLayerResult.ok,
    detail: dataLayerResult.ok
      ? `${dataLayerResult.checked} files checked, no imports from data directories`
      : `${dataLayerResult.violations.length} file(s) import from data directories`,
    ...(dataLayerResult.violations.length > 0 ? { violations: dataLayerResult.violations } : {}),
  });
  if (dataLayerResult.ok) {
    info(`  ✓ data-layer contract (${dataLayerResult.checked} files checked)`);
  } else {
    info(`  ✗ data-layer contract`);
    if (!isJSON) {
      for (const v of dataLayerResult.violations) info(`    ✗ ${v.file}:${v.line} — ${v.message}`);
    }
  }

  // Step 3e: config secrets
  info("── config secrets ──");
  const secretsResult = await checkConfigSecrets(dir);
  if (!secretsResult.ok) allOk = false;
  steps.push({
    name: "config-secrets",
    ok: secretsResult.ok,
    detail: secretsResult.detail,
    ...(secretsResult.secrets.length > 0 ? { secrets: secretsResult.secrets } : {}),
  });
  // Branching on `ok`, not on the secret count: a tracked .n-dx.local.json
  // fails with no shared-file secrets to list, and the old condition printed
  // a tick above a failing run.
  if (secretsResult.ok && secretsResult.secrets.length === 0) {
    info(`  ✓ config secrets (${secretsResult.detail})`);
  } else {
    info(`  ${secretsResult.ok ? "⚠" : "✗"} config secrets — ${secretsResult.detail}`);
    if (!isJSON) {
      for (const k of secretsResult.secrets) info(`    ${secretsResult.ok ? "⚠" : "✗"} ${k}`);
    }
  }

  return { ok: allOk, steps };
}

/**
 * Phase: rex PRD checks.
 * Steps: rex validate, structure health, rex status.
 * Exported for tests, which drive it without the analysis phase.
 */
export async function runRexPhase(dir, info, isJSON, tools, spawnTracked) {
  const steps = [];
  let allOk = true;

  // Step 4: rex validate
  info("── rex validate ──");
  const rexValidate = await runCapture(tools.rex, ["validate", "--format=json", dir], spawnTracked);
  let validateChecks = [];
  try {
    const parsed = JSON.parse(rexValidate.stdout);
    if (parsed && typeof parsed === "object" && "checks" in parsed) {
      validateChecks = parsed.checks;
    } else if (Array.isArray(parsed)) {
      validateChecks = parsed;
    }
  } catch {
    // Could not parse — treat as opaque output
  }
  const rexValOk = rexValidate.code === 0;
  if (!rexValOk) allOk = false;
  steps.push({
    name: "validate",
    ok: rexValOk,
    checks: validateChecks,
    detail: rexValOk
      ? `${validateChecks.length} checks passed`
      : trimOutput(rexValidate.stdout || rexValidate.stderr),
  });
  if (rexValOk) {
    info(`  ✓ rex validate (${validateChecks.length} checks passed)`);
  } else {
    info(`  ✗ rex validate`);
    if (!isJSON) {
      for (const check of validateChecks) {
        if (!check.pass && check.severity !== "warn") {
          info(`    ✗ ${check.name}`);
          for (const err of check.errors) info(`      ${err}`);
        }
      }
    }
  }

  // Step 4b: structure health
  info("── structure health ──");
  const rexHealth = await runCapture(tools.rex, ["health", "--format=json", dir], spawnTracked);
  let healthOk = rexHealth.code === 0;
  let healthData = null;
  try {
    healthData = JSON.parse(rexHealth.stdout);
  } catch {
    // Could not parse
  }
  // A v2 tree reports tree rules instead of a score; rex health's exit code gates it.
  const v2Health = Array.isArray(healthData?.treeRules) ? summarizeTreeHealth(healthData) : null;
  if (!v2Health && healthData && healthData.overall < 50) healthOk = false;
  if (!healthOk) allOk = false;
  const healthSummary = v2Health ? v2Health.summary : `score: ${healthData?.overall ?? "?"}`;
  steps.push({
    name: "structure-health",
    ok: healthOk,
    detail: v2Health
      ? v2Health.summary
      : healthData
        ? `score: ${healthData.overall}/100${healthData.suggestions?.length ? ` (${healthData.suggestions.length} suggestions)` : ""}`
        : trimOutput(rexHealth.stdout || rexHealth.stderr),
  });
  if (healthOk) {
    info(`  ✓ structure health (${healthSummary})`);
  } else if (v2Health) {
    info(`  ✗ structure health (${healthSummary})`);
    if (!isJSON) {
      for (const line of v2Health.problems) info(`    ✗ ${line}`);
    }
  } else {
    info(`  ✗ structure health (${healthSummary} — below threshold)`);
    if (!isJSON && healthData?.suggestions) {
      for (const s of healthData.suggestions) info(`    ⚠ ${s}`);
    }
  }

  // Step 5: rex status
  info("── rex status ──");
  const rexStatus = await runCapture(tools.rex, ["status", "--format=json", dir], spawnTracked);
  const statusOk = rexStatus.code === 0;
  let statusData = null;
  try {
    statusData = JSON.parse(rexStatus.stdout);
  } catch {
    // Could not parse
  }
  const stats = statusData?.items ? computeStats(statusData.items) : null;
  steps.push({
    name: "status",
    ok: statusOk,
    data: stats,
    detail: stats
      ? `${stats.completed}/${stats.total} complete (${stats.total > 0 ? Math.round((stats.completed / stats.total) * 100) : 0}%)`
      : trimOutput(rexStatus.stderr || rexStatus.stdout),
  });
  if (stats) {
    const pct = stats.total > 0 ? Math.round((stats.completed / stats.total) * 100) : 0;
    info(`  ${pct}% complete (${stats.completed}/${stats.total})`);
    if (stats.inProgress > 0) info(`  ${stats.inProgress} in progress`);
    if (stats.blocked > 0) info(`  ${stats.blocked} blocked`);
  }

  return { ok: allOk, steps };
}

/**
 * Run the CI pipeline. Returns true if all steps pass.
 *
 * @param {string} dir        Project directory
 * @param {string[]} flags    CLI flags (--format=json, --quiet, -q)
 * @param {{ run, tools }}    Injected dependencies from cli.js
 * @returns {Promise<boolean>}
 */
export async function runCI(dir, flags, { run, tools, spawnTracked = spawn }) {
  const isQuiet = flags.includes("--quiet") || flags.includes("-q");
  const isJSON = flags.some((f) => f === "--format=json");

  // ── Pre-flight: check required directories ──────────────────────────────
  const layout = resolveLayout(dir);
  const requiredDirs = [layout.rexDir, layout.sourcevisionDir];
  const missingDirs = requiredDirs.filter((d) => !existsSync(d));
  if (missingDirs.length > 0) {
    const error = `Missing ${missingDirs.map((d) => relativeToRoot(layout, d)).join(", ")} in ${dir}`;
    const hint = `Run 'ndx init${dir === process.cwd() ? "" : " " + dir}' to set up the project.`;
    if (isJSON) {
      console.log(JSON.stringify({ timestamp: new Date().toISOString(), ok: false, error, hint, steps: [] }, null, 2));
      return false;
    }
    throw new Error(error);
  }

  function info(...args) {
    if (!isQuiet && !isJSON) console.log(...args);
  }

  const docsPhase = await runDocsPhase(dir, info, isJSON, spawnTracked);
  const analysisPhase = await runAnalysisPhase(dir, info, isJSON, tools, spawnTracked);
  const boundaryPhase = await runBoundaryPhase(dir, info, isJSON);
  const rexPhase = await runRexPhase(dir, info, isJSON, tools, spawnTracked);

  const allOk = docsPhase.ok && analysisPhase.ok && boundaryPhase.ok && rexPhase.ok;
  const steps = [...docsPhase.steps, ...analysisPhase.steps, ...boundaryPhase.steps, ...rexPhase.steps];

  const report = { timestamp: new Date().toISOString(), ok: allOk, steps };

  if (isJSON) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    info("");
    info(allOk ? "CI pipeline passed." : "CI pipeline failed.");
  }

  return allOk;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/** "1 error", "2 errors". */
function plural(n, word) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** Walk a PRD item tree and compute aggregate stats. */
function computeStats(items) {
  const stats = { total: 0, completed: 0, inProgress: 0, pending: 0, deferred: 0, blocked: 0, deleted: 0 };
  function walk(list) {
    for (const item of list) {
      // Deleted items are tracked separately and excluded from total
      if (item.status === "deleted") {
        stats.deleted++;
        if (item.children) walk(item.children);
        continue;
      }
      stats.total++;
      switch (item.status) {
        case "completed": stats.completed++; break;
        case "in_progress": stats.inProgress++; break;
        case "pending": stats.pending++; break;
        case "deferred": stats.deferred++; break;
        case "blocked": stats.blocked++; break;
      }
      if (item.children) walk(item.children);
    }
  }
  walk(items);
  return stats;
}

/**
 * Summarize `rex health --format=json` on a v2 tree: `{ treeRules, warnings }`.
 * `summary` counts rule errors, rule warnings and skipped nodes; `problems` lists
 * what makes rex health exit non-zero (rule errors, then reader skips).
 */
export function summarizeTreeHealth(data) {
  const rules = data.treeRules;
  const readerWarnings = Array.isArray(data.warnings) ? data.warnings : [];
  const errors = rules.filter((f) => f.severity === "error");
  const skipped = readerWarnings.filter((w) => w.skipped);
  const parts = [plural(errors.length, "error"), plural(rules.length - errors.length, "warning")];
  if (skipped.length > 0) parts.push(`${plural(skipped.length, "node")} skipped`);
  return {
    summary: `tree rules: ${parts.join(", ")}`,
    problems: [
      ...errors.map((f) => `${f.message} [${f.rule}]`),
      ...skipped.map((w) => `${w.path}: ${w.message}`),
    ],
  };
}

/** Trim output to a reasonable length for report detail fields. */
function trimOutput(str) {
  if (!str) return "";
  const trimmed = str.trim();
  if (trimmed.length <= 500) return trimmed;
  return trimmed.slice(0, 500) + "…";
}

/** Print multiline output with indentation. */
function printIndented(str, logFn) {
  if (!str) return;
  for (const line of str.trim().split("\n").slice(0, 10)) {
    logFn(`    ${line}`);
  }
}

// ── Community files check ────────────────────────────────────────────────────

/** Required community/governance files that must exist and be non-empty. */
const REQUIRED_COMMUNITY_FILES = ["CODE_OF_CONDUCT.md"];

/**
 * Verify that required community files exist and are non-empty.
 * Prevents accidental deletion of governance documents.
 *
 * @param {string} dir  Project root directory
 * @returns {{ ok: boolean, checked: number, missing: string[] }}
 */
function checkCommunityFiles(dir) {
  const missing = [];

  for (const file of REQUIRED_COMMUNITY_FILES) {
    const filePath = join(dir, file);
    if (!existsSync(filePath)) {
      missing.push(`${file} is missing`);
      continue;
    }
    try {
      const stat = statSync(filePath);
      if (stat.size === 0) {
        missing.push(`${file} is empty`);
      }
    } catch {
      missing.push(`${file} is unreadable`);
    }
  }

  return {
    ok: missing.length === 0,
    checked: REQUIRED_COMMUNITY_FILES.length,
    missing,
  };
}

// ── Zone health thresholds ──────────────────────────────────────────────────

/** Cohesion below this threshold triggers a warning. */
const MIN_COHESION = 0.5;
/** Coupling above this threshold triggers a warning. */
const MAX_COUPLING = 0.25;

/** Roles exempt from zone health checks (no semantic signal). */
const EXEMPT_ROLES = new Set(["asset", "config", "other"]);

/**
 * Detect phantom zones — community-detection artifacts that group files
 * from multiple packages into a single zone. These have no architectural
 * meaning and their coupling scores (often very high) pollute aggregate
 * health metrics with false signals.
 *
 * A zone is phantom if its files span more than one top-level package
 * directory (e.g. files from both packages/hench/ and packages/web/).
 */
function isPhantomZone(zone) {
  if (!zone.files || zone.files.length === 0) return false;
  const packages = new Set();
  for (const f of zone.files) {
    // Extract top-level package: "packages/web/src/..." → "packages/web"
    const match = f.match(/^(packages\/[^/]+)\//);
    if (match) {
      packages.add(match[1]);
    }
  }
  return packages.size > 1;
}

/**
 * Check zone health by reading zones.json and asserting cohesion/coupling
 * thresholds. Returns violations for non-asset zones that exceed thresholds.
 *
 * Phantom zones (community-detection artifacts spanning multiple packages)
 * are excluded from health checks to prevent false-positive violations.
 */
function checkZoneHealth(dir) {
  const zonesPath = join(resolveLayout(dir).sourcevisionDir, "zones.json");
  if (!existsSync(zonesPath)) {
    return { ok: true, checked: 0, violations: [], phantomSkipped: 0 };
  }

  let zonesData;
  try {
    zonesData = JSON.parse(readFileSync(zonesPath, "utf-8"));
  } catch {
    return { ok: true, checked: 0, violations: [], phantomSkipped: 0 };
  }

  const zones = zonesData.zones ?? [];
  const violations = [];
  let checked = 0;
  let phantomSkipped = 0;

  function walkZones(zoneList) {
    for (const zone of zoneList) {
      // Skip zones with fewer than 3 files (metrics are unreliable)
      if (!zone.files || zone.files.length < 3) continue;

      // Skip asset/config-only zones
      if (zone.files.every((f) => {
        const ext = f.split(".").pop()?.toLowerCase();
        return EXEMPT_ROLES.has(ext) || f.endsWith(".json") || f.endsWith(".md") || f.endsWith(".png") || f.endsWith(".svg");
      })) continue;

      // Skip phantom zones — community-detection artifacts that span
      // multiple packages. Their high coupling scores are false signals
      // from file misclassification, not real architectural problems.
      if (isPhantomZone(zone)) {
        phantomSkipped++;
        continue;
      }

      checked++;

      if (
        (zone.cohesion != null && zone.cohesion < MIN_COHESION) ||
        (zone.coupling != null && zone.coupling > MAX_COUPLING)
      ) {
        violations.push({
          id: zone.id,
          name: zone.name,
          cohesion: zone.cohesion ?? 0,
          coupling: zone.coupling ?? 0,
          fileCount: zone.files.length,
        });
      }

      // Check subzones recursively
      if (zone.subZones) {
        walkZones(zone.subZones);
      }
    }
  }

  walkZones(zones);

  return {
    ok: violations.length === 0,
    checked,
    violations,
    phantomSkipped,
  };
}

// ── Zone ID consistency ─────────────────────────────────────────────────────

/**
 * Convert a zone ID to the directory name used by zone-output.ts.
 *
 * Zone IDs may contain ":" (sub-analysis separator) which gets replaced
 * with "-" in directory names because ":" is invalid on Windows.
 * For nested zones with "/" separators, only the last segment is used.
 */
function zoneIdToDirName(id) {
  const segment = id.includes("/") ? id.split("/").pop() : id;
  return segment.replace(/:/g, "-");
}

/**
 * Check that zone IDs in zones.json are consistent with the zone output
 * directories in .sourcevision/zones/.
 *
 * Detects:
 *   - Top-level zones in zones.json that have no corresponding output directory
 *   - Output directories that correspond to no zone in zones.json
 *
 * Only checks top-level zones (sub-zones live inside their parent's directory).
 */
function checkZoneIdConsistency(dir) {
  const layout = resolveLayout(dir);
  const zonesJsonPath = join(layout.sourcevisionDir, "zones.json");
  const zonesDir = join(layout.sourcevisionDir, "zones");

  if (!existsSync(zonesJsonPath) || !existsSync(zonesDir)) {
    return { ok: true, checked: 0, mismatches: [] };
  }

  let zonesData;
  try {
    zonesData = JSON.parse(readFileSync(zonesJsonPath, "utf-8"));
  } catch {
    return { ok: true, checked: 0, mismatches: [] };
  }

  const topLevelZones = zonesData.zones ?? [];
  const mismatches = [];

  // Build set of expected directory names from zones.json (top-level only)
  const expectedDirs = new Map();
  for (const zone of topLevelZones) {
    const dirName = zoneIdToDirName(zone.id);
    expectedDirs.set(dirName, zone.id);
  }

  // Build set of actual directories
  let actualDirs;
  try {
    actualDirs = new Set(
      readdirSync(zonesDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name),
    );
  } catch {
    return { ok: true, checked: 0, mismatches: [] };
  }

  // Check for zones.json entries missing from directories
  for (const [dirName, zoneId] of expectedDirs) {
    if (!actualDirs.has(dirName)) {
      mismatches.push(
        `zone "${zoneId}" (expected dir "${dirName}") exists in zones.json but has no output directory`,
      );
    }
  }

  // Check for orphan directories not in zones.json
  for (const dirName of actualDirs) {
    if (!expectedDirs.has(dirName)) {
      mismatches.push(
        `directory "${dirName}" exists in ${relativeToRoot(layout, zonesDir)}/ but has no matching zone in zones.json`,
      );
    }
  }

  return {
    ok: mismatches.length === 0,
    checked: expectedDirs.size,
    mismatches,
  };
}

// ── Gateway import boundary ─────────────────────────────────────────────────

/**
 * Gateway import boundary rules — loaded from gateway-rules.json.
 *
 * The JSON file is the single source of truth shared by ci.js and
 * domain-isolation.test.js, eliminating silent divergence between
 * enforcement mechanisms.
 */
const _gatewayConfig = JSON.parse(readFileSync(join(__dir, "gateway-rules.json"), "utf-8"));

const GATEWAY_RULES = _gatewayConfig.gateways.map((g) => ({
  packageDir: g.consumer,
  externalPkg: g.externalPackage,
  gatewayFiles: new Set(g.gatewayFiles),
  allowedNonGatewayFiles: new Set((g.allowedNonGatewayFiles ?? []).map((e) => e.file)),
}));

const BOUNDARY_RULES = _gatewayConfig.boundaries.map((b) => ({
  sourceDir: b.sourceDir,
  forbiddenPattern: new RegExp(b.forbiddenImportPattern),
  message: b.message,
}));

/**
 * Regex to detect runtime (non-type) imports from a specific package.
 *
 * Matches:
 *   import { foo } from "pkg"
 *   export { foo } from "pkg"
 *   import foo from "pkg"
 *
 * Does NOT match:
 *   import type { Foo } from "pkg"
 *   export type { Foo } from "pkg"
 *
 * @param {string} pkg  Package name (e.g. "rex", "sourcevision")
 * @returns {RegExp}
 */
function runtimeImportRegex(pkg) {
  // Matches import/export that is NOT followed by "type" before the from clause.
  // Uses negative lookahead to exclude type-only imports.
  return new RegExp(
    `(?:^|\\n)\\s*(?:import|export)\\s+(?!type\\s).*?from\\s+["']${pkg}["']`,
  );
}

/**
 * Regex to detect a dynamic `import("pkg")` call of a specific package.
 * Mirrors `hasDynamicImportOf` in tests/e2e/domain-isolation.test.js: the bare
 * specifier only, so `import("pkg/dist/x.js")` does not match.
 *
 * @param {string} pkg  Package name (e.g. "@n-dx/rex")
 * @returns {RegExp}
 */
function dynamicImportRegex(pkg) {
  return new RegExp(`\\bimport\\s*\\(\\s*["']${pkg}["']\\s*\\)`);
}

/** The sources domain-isolation.test.js's walk() scans; .d.ts is excluded apart. */
const GATED_SOURCE_FILE = /\.(?:ts|js|mjs)$/;

/**
 * Recursively collect the .ts, .js and .mjs sources (not .d.ts) under a
 * directory, so a .js or .mjs file cannot bypass a gateway the policy test
 * would catch.
 * Skips node_modules and dist directories, and an entry that no longer exists
 * (a dangling symlink, or one deleted mid-scan).
 *
 * @param {string} dir  Directory to scan
 * @param {(path: string, err: Error, isDir: boolean) => void} onUnreadable
 *   Told about each directory or entry it cannot read, which it never skips silently.
 * @returns {string[]}  Array of relative file paths (from project root)
 */
function collectSourceFiles(dir, onUnreadable) {
  const results = [];

  function walk(d) {
    let entries;
    try {
      entries = readdirSync(d);
    } catch (err) {
      onUnreadable(d, err, true);
      return;
    }
    for (const entry of entries) {
      if (entry === "node_modules" || entry === "dist") continue;
      const full = join(d, entry);
      let st;
      try {
        st = statSync(full, { throwIfNoEntry: false });
      } catch (err) {
        onUnreadable(full, err, false);
        continue;
      }
      if (!st) continue;
      if (st.isDirectory()) {
        walk(full);
      } else if (GATED_SOURCE_FILE.test(entry) && !entry.endsWith(".d.ts")) {
        results.push(full);
      }
    }
  }

  walk(dir);
  return results;
}

/**
 * Check that all cross-package runtime imports pass through designated
 * gateway modules, and that intra-package import boundaries are respected.
 *
 * A file or directory it cannot read fails the step, as in the
 * architecture-policy step: it is listed after the violations, with no `line`,
 * as `cannot read <path>: <error>`, and `unreadable` counts those entries.
 *
 * @param {string} dir  Project root directory
 * @returns {{ ok: boolean, checked: number, violations: Array<{ file: string, line?: number, message: string }>, unreadable: number, unlistable: number }}
 */
function checkGatewayImports(dir) {
  const violations = [];
  let checked = 0;
  // Keyed by path: several rules scan the same package, and each lists it once.
  const unreadable = new Map();
  const noteUnreadable = (path, err, isDir) => {
    const file = relative(dir, path) + (isDir ? sep : "");
    unreadable.set(file, { file, message: describeUnreadable({ file, message: err.message }), ...(isDir ? { dir: true } : {}) });
  };
  /** A source file's lines, or null (noted as unreadable) when it cannot be read. */
  const readLines = (filePath) => {
    try {
      return readFileSync(filePath, "utf-8").split("\n");
    } catch (err) {
      noteUnreadable(filePath, err, false);
      return null;
    }
  };

  // ── Cross-package gateway checks ────────────────────────────────────────
  for (const rule of GATEWAY_RULES) {
    const pkgDir = join(dir, rule.packageDir);
    if (!existsSync(pkgDir)) continue;

    const regex = runtimeImportRegex(rule.externalPkg);
    const dynamicRegex = dynamicImportRegex(rule.externalPkg);
    const files = collectSourceFiles(pkgDir, noteUnreadable);

    for (const filePath of files) {
      checked++;
      const relPath = relative(dir, filePath);
      // gateway-rules.json paths use "/"; relative() uses "\" on Windows.
      const ruleKey = relPath.replace(/\\/g, "/");

      // Skip if this file IS a designated gateway
      if (rule.gatewayFiles.has(ruleKey)) continue;
      // Skip explicit per-file allowlist entries (documented in gateway-rules.json)
      if (rule.allowedNonGatewayFiles.has(ruleKey)) continue;

      const lines = readLines(filePath);
      if (!lines) continue;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // Quick pre-filter: skip lines that don't mention the package
        if (!line.includes(`"${rule.externalPkg}"`) && !line.includes(`'${rule.externalPkg}'`)) continue;

        // Check for a runtime (non-type) static import/export or a dynamic import()
        const trimmed = line.trim();
        const isDynamic = !trimmed.startsWith("//") && !trimmed.startsWith("*") && dynamicRegex.test(trimmed);
        if (regex.test(line) || isDynamic) {
          violations.push({
            file: relPath,
            line: i + 1,
            message: `runtime import from "${rule.externalPkg}" must go through gateway (${[...rule.gatewayFiles][0]})`,
          });
        }
      }
    }
  }

  // ── Intra-package boundary checks ──────────────────────────────────────
  for (const rule of BOUNDARY_RULES) {
    const srcDir = join(dir, rule.sourceDir);
    if (!existsSync(srcDir)) continue;

    const files = collectSourceFiles(srcDir, noteUnreadable);

    for (const filePath of files) {
      checked++;
      const relPath = relative(dir, filePath);

      const lines = readLines(filePath);
      if (!lines) continue;
      for (let i = 0; i < lines.length; i++) {
        if (rule.forbiddenPattern.test(lines[i])) {
          violations.push({
            file: relPath,
            line: i + 1,
            message: rule.message,
          });
        }
      }
    }
  }

  return {
    ok: violations.length === 0 && unreadable.size === 0,
    checked,
    violations: [...violations, ...[...unreadable.values()].map(({ file, message }) => ({ file, message }))],
    unreadable: unreadable.size,
    unlistable: [...unreadable.values()].filter((entry) => entry.dir).length,
  };
}

// ── Architecture policy: restricted imports ──────────────────────────────────

/**
 * The config key a project sets to restrict where a module may be imported:
 *
 *   "ci": { "restrictedImports": [ { "module": "node:child_process", "allow": ["src/lib/exec.ts"] } ] }
 *
 * Each rule says "this module may be imported only from these files". With no
 * rule the step is skipped. A rule is kept to `module` and `allow` so a later
 * constraint can point at it by its index.
 */
export const RESTRICTED_IMPORTS_KEY = "ci.restrictedImports";

/**
 * n-dx's own instance of the rule: files allowed to import node:child_process
 * directly, and directories the scan leaves out — loaded from
 * child-process-allowlist.json.
 *
 * The JSON file is shared with architecture-policy.test.js. Each used to keep
 * its own list; ci.js's fell 26 files behind and the step failed on every run.
 * The scanners stay separate implementations, and a parity test in
 * architecture-policy.test.js checks that they reach the same verdict.
 */
const _childProcessPolicy = JSON.parse(readFileSync(join(__dir, "child-process-allowlist.json"), "utf-8"));
const CHILD_PROCESS_ALLOWLIST = "packages/core/child-process-allowlist.json";
const NDX_CHILD_PROCESS_RULE = {
  module: "node:child_process",
  allow: new Set(_childProcessPolicy.allowed.map((e) => e.path)),
  excludeDirs: Object.keys(_childProcessPolicy.excludeDirs),
  entry: CHILD_PROCESS_ALLOWLIST,
  howToAllow: `add the file, with a reason, to ${CHILD_PROCESS_ALLOWLIST}`,
};

/**
 * True when `dir` is the n-dx monorepo root, the only project the
 * child_process allowlist describes. Exported for tests.
 */
export function isNdxMonorepo(dir) {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf-8"));
    return pkg.name === "n-dx" && existsSync(join(dir, "packages", "core", "child-process-allowlist.json"));
  } catch {
    return false;
  }
}

/** Root-relative, forward slashes, no leading `./`. */
function normalizeRel(p) {
  return p.replace(/\\/g, "/").replace(/^\.\//, "");
}

/** `p` without trailing `/`s. A loop, not a `/+$` regex, which backtracks on a long run of `/`. */
function trimTrailingSlashes(p) {
  let end = p.length;
  while (end > 0 && p[end - 1] === "/") end--;
  return p.slice(0, end);
}

/**
 * Read `ci.restrictedImports` from the project config into rules, or the
 * reasons it cannot be read. A malformed rule is an error, never skipped: a
 * typo must not turn an enforced rule into a silent pass.
 *
 * @param {unknown} value  The configured value (undefined when absent).
 * @param {string} configLabel  Root-relative name of the config file, for messages.
 * A rule may name `excludeDirs`: root-relative directories the scan does not
 * enter, for every rule. That is the way out for a directory outside git that
 * the walk cannot list (a database bind mount, `lost+found`), which otherwise
 * fails the step.
 *
 * @returns {{ rules: Array<{ module: string, allow: Set<string>, excludeDirs: string[], entry: string, howToAllow: string }>, errors: string[] }}
 */
export function parseRestrictedImports(value, configLabel) {
  const rules = [];
  const errors = [];
  if (value === undefined || value === null) return { rules, errors };
  if (!Array.isArray(value)) {
    errors.push(`${RESTRICTED_IMPORTS_KEY} in ${configLabel} must be a list of { "module", "allow" } rules`);
    return { rules, errors };
  }
  value.forEach((rule, i) => {
    const entry = `${RESTRICTED_IMPORTS_KEY}[${i}]`;
    if (rule === null || typeof rule !== "object" || Array.isArray(rule)) {
      errors.push(`${entry} in ${configLabel} must be an object with "module" and "allow"`);
      return;
    }
    const problems = [];
    const unknown = Object.keys(rule).filter((k) => !RESTRICTED_IMPORT_RULE_KEYS.includes(k));
    if (unknown.length > 0) {
      problems.push(`${entry} in ${configLabel} has unknown key(s) ${unknown.join(", ")}; a rule takes only "module", "allow" and "excludeDirs"`);
    }
    if (typeof rule.module !== "string" || rule.module.trim() === "") {
      problems.push(`${entry}.module in ${configLabel} must name the module to restrict, e.g. "node:child_process"`);
    }
    const allow = rule.allow ?? [];
    if (!Array.isArray(allow) || allow.some((p) => typeof p !== "string" || p.trim() === "")) {
      problems.push(`${entry}.allow in ${configLabel} must be a list of file paths relative to the project root`);
    }
    const excludeDirs = rule.excludeDirs ?? [];
    if (!Array.isArray(excludeDirs) || excludeDirs.some((p) => !isProjectRelativeDir(p))) {
      problems.push(`${entry}.excludeDirs in ${configLabel} must be a list of directory paths inside the project, relative to its root`);
    }
    if (problems.length > 0) {
      errors.push(...problems);
      return;
    }
    rules.push({
      module: rule.module.trim(),
      allow: new Set(allow.map(normalizeRel)),
      excludeDirs: excludeDirs.map((d) => trimTrailingSlashes(normalizeRel(d.trim()))),
      entry,
      howToAllow: `add the file to its allow list in ${configLabel}`,
    });
  });
  return errors.length > 0 ? { rules: [], errors } : { rules, errors };
}

/** The keys a `ci.restrictedImports` rule takes. */
const RESTRICTED_IMPORT_RULE_KEYS = ["module", "allow", "excludeDirs"];

/** A non-empty, root-relative directory path that stays inside the project. */
function isProjectRelativeDir(p) {
  if (typeof p !== "string") return false;
  const rel = trimTrailingSlashes(normalizeRel(p.trim()));
  if (rel === "" || rel === "." || isAbsolute(p) || /^[A-Za-z]:/.test(rel)) return false;
  return !rel.split("/").includes("..");
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Matches `… from "<module>"` (import and re-export) and `require("<module>")`.
 * `child_process` and `node:child_process` name one module, so a rule for
 * either spelling catches both.
 */
function importPattern(module) {
  const bare = escapeRegExp(module.replace(/^node:/, ""));
  return new RegExp(`(?:from\\s+["'](?:node:)?${bare}["']|require\\(["'](?:node:)?${bare}["']\\))`);
}

/**
 * JavaScript and TypeScript sources in every module flavour — .js .mjs .cjs
 * .jsx .ts .mts .cts .tsx. A rule a project opts in to must see the files it
 * actually has: scanning .ts/.js/.mjs alone passed a React app's .tsx imports
 * unchecked. Shared in spirit with architecture-policy.test.js, whose scanner
 * matches the same set so the parity test compares like with like.
 */
const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const TEST_FILE = /\.test\.(?:[cm]?[jt]s|[jt]sx)$/;

/**
 * The files git would commit under `dir` — tracked plus untracked-but-not-
 * ignored — root-relative, or null when git cannot answer: no git, not a work
 * tree, or `dir` itself ignored by an enclosing repository (where ls-files
 * lists nothing and every rule would pass unread).
 *
 * This is what keeps gitignored build output (build/, .next/, coverage/…) out
 * of the scan: a compiled copy of an allowed file has a different path, so a
 * walk reported it as a violation. Agent worktrees (.claude/worktrees/<name>)
 * are nested work trees, which ls-files lists as a directory entry only.
 */
function gitListedFiles(dir) {
  const opts = { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 };
  // Exit 1 is "not ignored" inside a work tree; 0 is ignored, 128 is no repo.
  const ignored = spawnSync("git", ["check-ignore", "-q", "--", "."], opts);
  if (ignored.error || ignored.status !== 1) return null;
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    ...opts,
    maxBuffer: 256 * 1024 * 1024,
  });
  if (listed.error || listed.status !== 0) return null;
  // Unmerged index entries repeat a path once per stage.
  return [...new Set(listed.stdout.split("\0").filter(Boolean))];
}

/**
 * Every file under `dir`, root-relative, not descending into `skipDirs` or
 * `excludedDirs`. A directory it cannot list goes to `onUnreadable` as
 * `<rel>/` with the error, never skipped silently.
 */
function walkFiles(dir, skipDirs, excludedDirs, onUnreadable) {
  const files = [];
  (function walk(d) {
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch (err) {
      const rel = relative(dir, d).replace(/\\/g, "/");
      onUnreadable(rel ? `${rel}/` : "./", err);
      return;
    }
    for (const entry of entries) {
      if (skipDirs.has(entry.name)) continue;
      const full = join(d, entry.name);
      const rel = relative(dir, full).replace(/\\/g, "/");
      if (entry.isDirectory()) {
        if (!excludedDirs.has(rel)) walk(full);
      } else {
        files.push(rel);
      }
    }
  })(dir);
  return files;
}

/**
 * Scan production sources under `dir` against restricted-import rules.
 * Inside a git work tree the candidates are the files git would commit;
 * elsewhere, a walk of the directory. Either way test files and
 * `test/`/`tests/` directories are exempt, as are node_modules, dist, .git,
 * n-dx's state directories and every rule's `excludeDirs`.
 *
 * A selected file that cannot be read, or (outside git) a directory the walk
 * cannot list, is reported in `unreadable`, never skipped: an enforced rule
 * must not pass over a file it did not read. A directory's entry has `dir`.
 *
 * @returns {{ checked: number, violations: Array<{ file: string, rule: object }>, unreadable: Array<{ file: string, message: string, dir?: true }> }}
 */
function scanRestrictedImports(dir, rules) {
  const violations = [];
  const unreadable = [];
  let checked = 0;
  const skipDirs = sourceScanSkipDirs();
  const excludedDirs = new Set(rules.flatMap((r) => r.excludeDirs));
  const patterns = rules.map((r) => importPattern(r.module));

  const listed = gitListedFiles(dir);
  const candidates = listed
    ? listed.filter(
        (rel) =>
          !rel.split("/").slice(0, -1).some((p) => skipDirs.has(p)) &&
          ![...excludedDirs].some((ex) => rel.startsWith(`${ex}/`)),
      )
    : walkFiles(dir, skipDirs, excludedDirs, (rel, err) => {
        // A test directory's files are exempt, so not reading it loses nothing.
        if (!/(?:^|\/)tests?\//.test(rel)) unreadable.push({ file: rel, message: err.message, dir: true });
      });

  for (const rel of candidates) {
    const name = rel.slice(rel.lastIndexOf("/") + 1);
    if (!SOURCE_FILE.test(name) || DECLARATION_FILE.test(name)) continue;
    if (TEST_FILE.test(rel) || /(?:^|\/)tests?\//.test(rel)) continue;
    const applicable = rules.flatMap((rule, i) => (rule.allow.has(rel) ? [] : [[rule, patterns[i]]]));
    if (applicable.length === 0) continue;

    const full = join(dir, rel);
    let content;
    try {
      // A tracked file deleted from the work tree, or a submodule's gitlink.
      // The stat is inside the try: a file under an unreadable directory
      // throws EACCES here, not at the read.
      if (!statSync(full, { throwIfNoEntry: false })?.isFile()) continue;
      checked++;
      content = readFileSync(full, "utf-8");
    } catch (err) {
      unreadable.push({ file: rel, message: err.message });
      continue;
    }
    for (const [rule, pattern] of applicable) {
      if (pattern.test(content)) violations.push({ file: rel, rule });
    }
  }

  return { checked, violations, unreadable };
}

/**
 * A failed import step's summary: `found` labels the violation count, and an
 * entry it could not read is counted apart, so an EACCES never reads as an
 * import. `unreadable` counts every such entry; `unlistable` the directories
 * among them, which are named as directories: one may hold many sources.
 */
function describeStepFailure({ violations, unreadable, unlistable = 0 }, found) {
  const violated = violations.length - unreadable;
  const files = unreadable - unlistable;
  return [
    ...(violated > 0 ? [`${violated} ${found}`] : []),
    ...(files > 0 ? [`${plural(files, "file")} could not be read`] : []),
    ...(unlistable > 0 ? [`${unlistable} ${unlistable === 1 ? "directory" : "directories"} could not be listed`] : []),
  ].join(", ");
}

/** What an unreadable file tells the operator: the file and the read error. */
function describeUnreadable({ file, message }) {
  return `cannot read ${file}: ${message}`;
}

/**
 * What a directory the restricted-import walk (outside git) cannot list tells
 * the operator: the directory, the error, and the three ways out.
 */
function describeUnlistable({ file, message }, configLabel) {
  return `${describeUnreadable({ file, message })} — make it readable, list it under "excludeDirs" in a ${RESTRICTED_IMPORTS_KEY} rule in ${configLabel}, or run ndx ci inside a git work tree, where only the files git would commit are scanned`;
}

/** What a violation tells the operator: the file, the module, the rule, and how to allow it. */
function describeViolation({ file, rule }) {
  return `${file} imports ${rule.module}, which ${rule.entry} allows only from its listed files — ${rule.howToAllow}`;
}

/**
 * n-dx's child_process rule on its own: a redundant enforcement of the
 * four-tier hierarchy's process execution policy, complementing
 * architecture-policy.test.js, so a skipped or broken test file still leaves
 * the rule enforced.
 *
 * Returns the violating paths, plus a `cannot read <file>: <error>` entry for
 * each file it could not read, so a read failure never passes for a violation.
 * Exported for the parity test.
 */
export function checkArchitecturePolicy(dir) {
  const { checked, violations, unreadable } = scanRestrictedImports(dir, [NDX_CHILD_PROCESS_RULE]);
  return {
    ok: violations.length === 0 && unreadable.length === 0,
    checked,
    violations: [...violations.map((v) => v.file), ...unreadable.map(describeUnreadable)],
  };
}

/**
 * The `ndx ci` architecture-policy step: every restricted-import rule that
 * applies to `dir` — n-dx's child_process allowlist on the monorepo, plus the
 * project's `ci.restrictedImports` rules. `applies` is false when there is no
 * rule, and the step is then reported as skipped.
 *
 * `violations` lists rule violations, then files it could not read;
 * `unreadable` counts the second kind, so the step's summary can tell them apart.
 *
 * Exported for tests.
 *
 * @returns {Promise<{ applies: boolean, ok: boolean, rules: number, checked: number, violations: string[], unreadable: number, unlistable?: number }>}
 */
export async function checkRestrictedImports(dir) {
  // Strict: an unparseable config would otherwise read as "no rules" and skip.
  const { config, errors: configErrors } = await loadProjectConfigStrict(dir);
  if (configErrors.length > 0) {
    return { applies: true, ok: false, rules: 0, checked: 0, violations: configErrors, unreadable: 0 };
  }
  const configLabel = projectConfigLabel(dir, PROJECT_CONFIG_FILE);
  const { rules: configured, errors } = parseRestrictedImports(config?.ci?.restrictedImports, configLabel);
  if (errors.length > 0) {
    return { applies: true, ok: false, rules: 0, checked: 0, violations: errors, unreadable: 0 };
  }
  const rules = [...(isNdxMonorepo(dir) ? [NDX_CHILD_PROCESS_RULE] : []), ...configured];
  if (rules.length === 0) {
    return { applies: false, ok: true, rules: 0, checked: 0, violations: [], unreadable: 0 };
  }
  const { checked, violations, unreadable } = scanRestrictedImports(dir, rules);
  return {
    applies: true,
    ok: violations.length === 0 && unreadable.length === 0,
    rules: rules.length,
    checked,
    violations: [
      ...violations.map(describeViolation),
      ...unreadable.map((entry) => (entry.dir ? describeUnlistable(entry, configLabel) : describeUnreadable(entry))),
    ],
    unreadable: unreadable.length,
    unlistable: unreadable.filter((entry) => entry.dir).length,
  };
}

/**
 * The `ci.restrictedImports` `excludeDirs` entries under `dir` that cannot be
 * listed, or hold a directory at any depth that cannot be, root-relative, for
 * the sourcevision step to pass as `--exclude-dir`. The restricted-import walk
 * never enters an excluded entry, so an unreadable `data/db/` under an
 * excluded, readable `data/` passes that step; sourcevision would still walk
 * into `data/` and fail on `data/db/`, so the entry is passed whole. An entry
 * whose whole tree can be listed is not: it is still analysed, so analysis
 * output does not change with the setting. An unreadable or malformed config
 * yields none; the architecture-policy step reports it.
 *
 * Exported for tests.
 *
 * @returns {Promise<string[]>}
 */
export async function unlistableExcludedDirs(dir) {
  const { config, errors: configErrors } = await loadProjectConfigStrict(dir);
  if (configErrors.length > 0) return [];
  const { rules, errors } = parseRestrictedImports(config?.ci?.restrictedImports, projectConfigLabel(dir, PROJECT_CONFIG_FILE));
  if (errors.length > 0) return [];
  return [...new Set(rules.flatMap((r) => r.excludeDirs))].filter((rel) => holdsUnlistableDir(join(dir, rel)));
}

/**
 * Whether `root`, or a directory under it, cannot be listed. Symlinks are not
 * followed, as sourcevision's walk does not follow them. Stops at the first
 * failure.
 */
function holdsUnlistableDir(root) {
  const pending = [root];
  while (pending.length > 0) {
    const d = pending.pop();
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch (err) {
      // Absent, or a file: there is nothing for the walk to fail on.
      if (err?.code === "ENOENT" || err?.code === "ENOTDIR") continue;
      return true;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) pending.push(join(d, entry.name));
    }
  }
  return false;
}

// ── Data-layer contract ───────────────────────────────────────────────────────

/**
 * Data directories that must never be imported as modules, in both layouts.
 * These directories contain JSON state files managed via CLI or filesystem I/O.
 * Direct module imports (import/require) would create fragile coupling between
 * source code and on-disk state layout.
 *
 * See `layoutStateNames` in `layout.js` for why both spellings are matched
 * rather than the project's own.
 */
function dataDirectories() {
  return layoutStateNames().statePaths;
}

/**
 * Check that no source files contain import/require paths resolving into
 * data directories (.rex/, .sourcevision/, .hench/).
 *
 * These directories are data layers — their contents are JSON state files
 * read/written via CLI or filesystem I/O. Module imports would create a
 * fragile coupling that bypasses the proper abstraction layers.
 *
 * This check complements the convention documented in CLAUDE.md and makes
 * the contract machine-enforceable.
 *
 * @param {string} dir  Project root directory
 * @returns {{ ok: boolean, checked: number, violations: Array<{ file: string, line: number, message: string }> }}
 */
function checkDataLayerContract(dir) {
  const violations = [];
  let checked = 0;

  const skipDirs = sourceScanSkipDirs();
  const dataDirs = dataDirectories();

  // Match import/require paths that resolve into data directories.
  // Catches patterns like:
  //   import x from ".rex/prd.json"
  //   import x from "../.rex/config.json"
  //   require("./.rex/prd.json")
  //   from "../../.hench/config.json"
  // Does NOT match filesystem reads (readFileSync, fs.readFile, etc.)
  const dataImportPatterns = dataDirs.map((d) => {
    // The names are layout constants (".rex", ".hench", …), but escape every
    // metacharacter rather than only the dot so a renamed layout dir cannot
    // silently become a regex operator.
    const escaped = escapeRegExp(d);
    return new RegExp(
      `(?:from\\s+["'][^"']*\\/${escaped}\\/|from\\s+["']${escaped}\\/|require\\(["'][^"']*\\/${escaped}\\/|require\\(["']${escaped}\\/)`,
    );
  });

  function walkSrc(d) {
    let entries;
    try {
      entries = readdirSync(d);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (skipDirs.has(entry)) continue;
      const full = join(d, entry);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        walkSrc(full);
      } else if (/\.(ts|js|mjs)$/.test(entry) && !entry.endsWith(".d.ts")) {
        const rel = relative(dir, full).replace(/\\/g, "/");

        // Skip test files — they may legitimately reference data directories in fixtures
        if (/\.test\.(ts|js|mjs)$/.test(rel) || /(?:^|[/\\])tests?[/\\]/.test(rel)) continue;

        checked++;

        let content;
        try {
          content = readFileSync(full, "utf-8");
        } catch {
          continue;
        }

        const lines = content.split("\n");
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          // Skip comment lines
          if (/^\s*(?:\/\/|\*)/.test(line)) continue;

          for (let p = 0; p < dataImportPatterns.length; p++) {
            if (dataImportPatterns[p].test(line)) {
              violations.push({
                file: rel,
                line: i + 1,
                message: `module import resolves into ${dataDirs[p]}/ — use filesystem I/O (readFileSync/writeFileSync) instead of import/require`,
              });
            }
          }
        }
      }
    }
  }

  walkSrc(dir);

  return {
    ok: violations.length === 0,
    checked,
    violations,
  };
}

// ── Architecture docs freshness ──────────────────────────────────────────────

/**
 * Source-of-truth files whose changes should trigger architecture doc review.
 * If any of these files were committed more recently than an architecture doc,
 * the doc is flagged as potentially stale.
 */
const ARCHITECTURE_SOURCE_FILES = ["CLAUDE.md", "gateway-rules.json", "PACKAGE_GUIDELINES.md"];

/**
 * Guide docs source-of-truth files. Changes to CLI commands, help text,
 * or orchestration scripts should trigger guide doc review.
 */
const GUIDE_SOURCE_FILES = ["cli.js", "help.js", "CLAUDE.md"];

/**
 * Check that no API key is committed, in either config file.
 *
 * Two different failures, because the two files are protected differently.
 *
 * `.n-dx.local.json` is where every key `ndx config` writes now lands, and
 * nothing protects it but the `.gitignore` entry. Trim that line, add a
 * negation, or `git add -f` once, and every vendor key is on the remote —
 * while this step, which scanned only the shared file, reported "no API keys
 * in .n-dx.json" and passed. So a tracked local file fails on the fact of
 * being tracked, without reading it: it is wrong when empty too, because the
 * next `ndx config` will fill it, and reading a file to decide whether to
 * warn about it is not a check worth having when the answer is already no.
 *
 * `.n-dx.json` is shared on purpose, so it is judged by contents. A project
 * configured before the routing existed — or edited by hand — can hold a key
 * there. Tracked and holding one fails; untracked and holding one warns with
 * the fix named. Outside a git repository there is nothing to leak to.
 *
 * @param {string} dir Project root
 * @returns {Promise<{ ok: boolean, detail: string, secrets: string[] }>}
 */
async function checkConfigSecrets(dir) {
  const secrets = await findSharedSecrets(dir);
  const list = secrets.join(", ");

  // Root-relative names, because they are what `git rm --cached` and the
  // `.gitignore` line have to say — and on the `.ndx/` layout that is
  // `.ndx/config.local.json`, not `.n-dx.local.json`. A check that asked git
  // about the wrong path would report every project clean.
  const localFile = projectConfigLabel(dir, LOCAL_CONFIG_FILE);
  const sharedFile = projectConfigLabel(dir, PROJECT_CONFIG_FILE);

  // Checked first and reported alone: it is the file the keys are in, so it
  // is the more urgent of the two even when the shared file is also wrong.
  const localStatus = localConfigStatus(dir);
  if (localStatus.tracked) {
    const also = secrets.length > 0
      ? ` ${sharedFile} also contains ${list}.`
      : "";
    return {
      ok: false,
      detail:
        (localStatus.classifierError
          ? `${localFile}: n-dx could not classify the local config (${localStatus.classifierError}); check that @n-dx/hench is installed and built, run \`ndx trust status .\` to see why, then rerun. `
          : localStatus.unanswered
          ? `${localFile}: git could not confirm the local config is untracked; check git safe.directory and rerun. `
          : localStatus.nestedIn
            ? `${localFile} is repository config in nested work tree ${localStatus.nestedIn}; untrack it there. `
            : `${localFile} is tracked by git — it holds every API key \`ndx config\` writes and must stay ignored. Run \`git rm --cached -- ${localStatus.paths.map((p) => "'" + p.replaceAll("'", "'\\''") + "'").join(" ")}\`, restore its \`.gitignore\` line, and rotate any key it has held. `) + also,
      secrets,
    };
  }

  if (secrets.length === 0) {
    return { ok: true, detail: `no API keys in ${sharedFile}`, secrets };
  }
  if (isGitTracked(sharedFile, dir)) {
    return {
      ok: false,
      detail: `${sharedFile} is committed to git and contains ${list} — rotate the key, then re-run \`ndx config <key> <value>\` so it is written to ${localFile}`,
      secrets,
    };
  }
  return {
    ok: true,
    detail: `${sharedFile} contains ${list} — re-run \`ndx config <key> <value>\` to move it to ${localFile} before committing`,
    secrets,
  };
}

/**
 * Get the Unix timestamp of the most recent git commit that touched a file.
 * Returns 0 if the file is untracked or git is unavailable.
 *
 * @param {string} filePath  Absolute path to the file
 * @param {string} cwd       Working directory for git commands
 * @returns {number}         Unix timestamp (seconds since epoch), or 0
 */
function gitLastCommitTime(filePath, cwd) {
  try {
    const result = spawnSync("git", ["log", "-1", "--format=%ct", "--", filePath], {
      cwd,
      encoding: "utf-8",
      timeout: 5000,
    });
    if (result.status === 0 && result.stdout.trim()) {
      return parseInt(result.stdout.trim(), 10) || 0;
    }
  } catch {
    // git not available or not a git repo — skip
  }
  return 0;
}

/**
 * Check whether markdown files in a docs subdirectory are stale relative
 * to their source-of-truth files.
 *
 * Uses git commit timestamps: if a source-of-truth file was committed
 * more recently than a doc, the doc is flagged as potentially stale.
 *
 * This is a heuristic — not all source-of-truth changes invalidate every
 * doc — but it provides an automated signal that was previously missing.
 *
 * @param {string} dir          Project root directory
 * @param {string} docsSubdir   Subdirectory under docs/ to check (e.g. "architecture", "guide")
 * @param {string[]} sourceFiles  Source-of-truth files (relative to project root)
 * @returns {{ checked: number, stale: string[] }}
 */
function checkDocsFreshness(dir, docsSubdir, sourceFiles) {
  const docsDir = join(dir, "docs", docsSubdir);
  const stale = [];

  if (!existsSync(docsDir)) {
    return { checked: 0, stale: [] };
  }

  // Find the most recent commit time among source-of-truth files
  let latestSourceTime = 0;
  let latestSourceFile = "";
  for (const srcFile of sourceFiles) {
    const srcPath = join(dir, srcFile);
    if (!existsSync(srcPath)) continue;
    const t = gitLastCommitTime(srcPath, dir);
    if (t > latestSourceTime) {
      latestSourceTime = t;
      latestSourceFile = srcFile;
    }
  }

  // If no source files have git history (e.g. fresh clone, no git), skip
  if (latestSourceTime === 0) {
    return { checked: 0, stale: [] };
  }

  // Check each doc
  let docFiles;
  try {
    docFiles = readdirSync(docsDir).filter((f) => f.endsWith(".md"));
  } catch {
    return { checked: 0, stale: [] };
  }

  let checked = 0;
  for (const file of docFiles) {
    const docPath = join(docsDir, file);
    const docTime = gitLastCommitTime(docPath, dir);
    if (docTime === 0) continue; // untracked or no history
    checked++;

    if (docTime < latestSourceTime) {
      stale.push(`${file} (last updated before ${latestSourceFile})`);
    }
  }

  return { checked, stale };
}

/** @deprecated Use checkDocsFreshness(dir, "architecture", ARCHITECTURE_SOURCE_FILES) */
function checkArchitectureDocsFreshness(dir) {
  return checkDocsFreshness(dir, "architecture", ARCHITECTURE_SOURCE_FILES);
}
