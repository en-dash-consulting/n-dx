#!/usr/bin/env node

/**
 * ndx export — generate a static deployable dashboard.
 *
 * Spawn-exempt orchestration script (like config.js). Dynamically imports
 * rex functions from packages/rex/dist/public.js to pre-render API responses
 * as static JSON files.
 *
 * The output directory is a self-contained static site that can be deployed
 * to GitHub Pages, Netlify, S3, or any static host. All read-only views
 * work; mutation UI is hidden via CSS.
 *
 * @module n-dx/export
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, statSync, rmSync } from "fs";
import { createRequire } from "module";
import { join, resolve, dirname, basename, relative, isAbsolute } from "path";
import { fileURLToPath, pathToFileURL } from "url";
// execFileSyncCli, not execSync: execSync takes a command STRING, so every call
// site here hand-quoted interpolated paths (tmpWorktree, dir). A project path
// ending in a backslash escapes its own closing quote on Windows, and one
// containing `&` or `^` breaks the command apart. win-spawn.js applies the
// quoteWindowsToken/ArgvQuote rules and also handles `rex` being a .cmd shim.
import { execFileSyncCli } from "./win-spawn.js";
import { ensureSourceBuild } from "./source-build.js";
import { buildCommitMessage } from "./commit-trailers.js";
import { ensureGitignoreEntry, isGitTracked } from "./gitignore.js";
import { relativeToRoot, resolveLayout } from "./layout.js";
import { createInterface } from "node:readline/promises";

const __dir = dirname(fileURLToPath(import.meta.url));
const MONOREPO_ROOT = resolve(__dir, "../..");
const _require = createRequire(import.meta.url);

/**
 * Resolve a file within a package — monorepo first, then node_modules.
 */
function resolvePackagePath(pkgDir, npmName, filePath) {
  const monoPath = join(MONOREPO_ROOT, pkgDir, filePath);
  if (existsSync(monoPath)) return monoPath;
  try {
    return dirname(_require.resolve(npmName + "/package.json")) + "/" + filePath;
  } catch {
    return monoPath; // fallback — will fail with a clear ENOENT
  }
}

// ── Flag parsing ─────────────────────────────────────────────────────────────

export function parseExportArgs(args) {
  let outDir = "./ndx-export";
  let basePath = null;
  let cname = null;
  let deploy = null;
  let includeTranscripts = false;
  let yes = false;
  let dir = process.cwd();

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith("--out-dir=")) {
      outDir = arg.slice("--out-dir=".length);
    } else if (arg.startsWith("--base-path=")) {
      basePath = arg.slice("--base-path=".length);
    } else if (arg.startsWith("--cname=")) {
      cname = arg.slice("--cname=".length);
    } else if (arg.startsWith("--deploy=")) {
      deploy = arg.slice("--deploy=".length);
    } else if (arg === "--include-transcripts") {
      includeTranscripts = true;
    } else if (arg === "--yes" || arg === "-y") {
      yes = true;
    } else if (!arg.startsWith("-")) {
      dir = arg;
    }
  }

  // Auto-detect base path for GitHub Pages.
  // Custom domain (CNAME) → root path. Otherwise infer /{repo}/ from remote.
  if (basePath == null && deploy === "github") {
    // Check for CNAME: explicit flag, existing deploy branch, or .n-dx.json config
    if (!cname) {
      try {
        cname = execFileSyncCli("git", ["show", "n-dx-dashboard:CNAME"], { cwd: dir, encoding: "utf-8", stdio: "pipe" }).trim();
      } catch { /* no CNAME on deploy branch */ }
    }

    if (cname) {
      // Custom domain — serve at root
      basePath = "/";
    } else {
      try {
        const remote = execFileSyncCli("git", ["remote", "get-url", "origin"], { cwd: dir, encoding: "utf-8" }).trim();
        const match = remote.match(/[/:]([^/]+?)(?:\.git)?$/);
        if (match) {
          basePath = `/${match[1]}/`;
          console.log(`[export] auto-detected base path: ${basePath}`);
        }
      } catch { /* fall through to default */ }
    }
  }

  if (basePath == null) basePath = "/";

  // Normalize basePath
  if (!basePath.startsWith("/")) basePath = "/" + basePath;
  if (!basePath.endsWith("/")) basePath += "/";

  return { outDir: resolve(dir, outDir), basePath, cname, deploy, includeTranscripts, yes, dir: resolve(dir) };
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function ensureDir(dirPath) {
  mkdirSync(dirPath, { recursive: true });
}

function writeJSON(filePath, data) {
  ensureDir(dirname(filePath));
  writeFileSync(filePath, JSON.stringify(data, null, 2));
}

function copyIfExists(src, dest) {
  if (existsSync(src)) {
    ensureDir(dirname(dest));
    copyFileSync(src, dest);
    return true;
  }
  return false;
}

function readJSON(filePath) {
  return JSON.parse(readFileSync(filePath, "utf-8"));
}

function getGitInfo(dir) {
  try {
    const branch = execFileSyncCli("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
    const sha = execFileSyncCli("git", ["rev-parse", "--short", "HEAD"], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
    let remoteUrl = null;
    let repoName = null;
    try {
      remoteUrl = execFileSyncCli("git", ["remote", "get-url", "origin"], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
      if (remoteUrl) {
        const match = remoteUrl.match(/\/([^/]+?)(?:\.git)?$/);
        if (match) repoName = match[1];
      }
    } catch { /* no remote */ }
    return { branch, sha, remoteUrl, repoName };
  } catch {
    return null;
  }
}

// ── Run-record export allowlist ──────────────────────────────────────────────
//
// A `.hench/runs/*.json` record carries the agent's raw activity: every
// `toolCalls[].input`/`output`, the `events` stream, `error` bodies, raw
// test-runner output, the literal command lines the agent ran. Any of those
// can contain whatever the agent read or printed — `.env` contents, a
// `process.env` dump, an `Authorization:` header typed into a `curl`.
//
// This is an ALLOWLIST, and deliberately so. It replaced a denylist that
// deleted five named fields and published the rest, which meant every field
// added to `RunRecord` — and they land regularly, see the `v1 additive field`
// comments in `packages/hench/src/schema/v1.ts` — was published by default and
// was a leak until someone remembered to deny it. Adding a field to the schema
// must not be able to change what `ndx export` publishes. If a new field needs
// to reach the static dashboard, it goes in one of the lists below, and that
// edit is the review point.
//
// The lists carry only what the deployed viewer actually renders (see
// `RunSummary`/`RunDetail` in `packages/web/src/viewer/views/hench-runs.ts`)
// plus the numeric rollups. Two deliberate omissions that are *not* oversights:
//
//  - `cliPath` — the viewer does render it, but it is an absolute path on the
//    operator's machine (`/Users/<name>/…`), and `--deploy=github` force-pushes
//    the export to a public branch. The viewer treats it as optional.
//  - `actor` / `host` — the run's git identity (name + email) and hostname.
//    Nothing renders them, and they identify a person, not the work.

/** Top-level `RunRecord` fields copied verbatim onto an exported record. */
const EXPORTED_RUN_FIELDS = Object.freeze([
  "id", "taskId", "taskTitle",
  "startedAt", "finishedAt", "lastActivityAt",
  "status", "turns", "summary",
  "model", "vendor", "weight", "ndxVersion",
  "invocationContext", "assisted",
]);

/** `TokenUsage` / `RunTokens` / `TurnTokenUsage` — numeric, plus vendor labels. */
const EXPORTED_TOKEN_USAGE_FIELDS = Object.freeze(["input", "output", "cacheCreationInput", "cacheReadInput"]);
const EXPORTED_RUN_TOKENS_FIELDS = Object.freeze(["input", "output", "cached", "total"]);
const EXPORTED_TURN_TOKEN_FIELDS = Object.freeze([
  "turn", "input", "output", "cacheCreationInput", "cacheReadInput", "vendor", "model", "diagnosticStatus",
]);

/** `SummaryCounts` — the activity counters the run detail view renders. */
const EXPORTED_COUNT_FIELDS = Object.freeze([
  "filesRead", "filesChanged", "commandsExecuted", "testsRun", "toolCallsTotal",
]);

/**
 * `RunDiagnostics` — vendor/parse labels only.
 *
 * `notes[]` is free text set by the vendor wrapper and `promptSections` is
 * prompt composition detail; neither is needed to explain a run's outcome.
 */
const EXPORTED_DIAGNOSTIC_FIELDS = Object.freeze([
  "tokenDiagnosticStatus", "parseMode", "vendor", "sandbox", "approvals",
]);

/**
 * `TestGateResult` — the verdict, never the output.
 *
 * `ran` is what distinguishes "did not run" from "failed"; see the interface
 * docblock in the hench schema. `packages[].failureOutput` is raw test-runner
 * stdout and stays out.
 */
const EXPORTED_TEST_GATE_FIELDS = Object.freeze(["ran", "passed", "totalDurationMs"]);

/** `RunReviewRecord` — counts only; `failed`/`detail`/`reportPath` are free text or local paths. */
const EXPORTED_REVIEW_FIELDS = Object.freeze([
  "findingCount", "unresolvedCount", "unrepairedMustFixCount", "failedActionCount", "fixesApplied", "resumedSession", "model",
]);

/**
 * Copy `fields` from `src` into a fresh object, skipping absent keys.
 * Returns undefined when `src` is not an object, so callers can omit the key.
 */
function pickFields(src, fields) {
  if (!src || typeof src !== "object" || Array.isArray(src)) return undefined;
  const out = {};
  for (const key of fields) {
    if (src[key] !== undefined) out[key] = src[key];
  }
  return out;
}

/**
 * Build the published form of a hench run record — the per-run detail file.
 *
 * Copies only the fields named in the allowlist above and marks the record so
 * the viewer can explain the absence of a transcript. Anything not named is
 * dropped, including fields that did not exist when this was written.
 *
 * Pure: returns a new object, never mutates `run`. Pass
 * `{ includeTranscripts: true }` to opt back into the full record.
 *
 * @param {Record<string, unknown>} run
 * @param {{ includeTranscripts?: boolean }} [opts]
 * @returns {Record<string, unknown>}
 */
export function sanitizeRunForExport(run, opts = {}) {
  if (opts.includeTranscripts) return run;

  const out = pickFields(run, EXPORTED_RUN_FIELDS);

  const tokenUsage = pickFields(run.tokenUsage, EXPORTED_TOKEN_USAGE_FIELDS);
  if (tokenUsage) out.tokenUsage = tokenUsage;
  const tokens = pickFields(run.tokens, EXPORTED_RUN_TOKENS_FIELDS);
  if (tokens) out.tokens = tokens;
  if (Array.isArray(run.turnTokenUsage)) {
    out.turnTokenUsage = run.turnTokenUsage.map((turn) => pickFields(turn, EXPORTED_TURN_TOKEN_FIELDS) ?? {});
  }

  if (run.structuredSummary && typeof run.structuredSummary === "object") {
    const structured = {};
    const counts = pickFields(run.structuredSummary.counts, EXPORTED_COUNT_FIELDS);
    if (counts) structured.counts = counts;
    // "STATUS\tPATH" entries from git diff-tree — repo-relative paths, which
    // the export already publishes wholesale in the sourcevision inventory.
    if (Array.isArray(run.structuredSummary.fileChangesWithStatus)) {
      structured.fileChangesWithStatus = run.structuredSummary.fileChangesWithStatus.filter((e) => typeof e === "string");
    }
    out.structuredSummary = structured;
  }

  const diagnostics = pickFields(run.diagnostics, EXPORTED_DIAGNOSTIC_FIELDS);
  if (diagnostics) out.diagnostics = diagnostics;
  const testGate = pickFields(run.testGate, EXPORTED_TEST_GATE_FIELDS);
  if (testGate) out.testGate = testGate;
  const review = pickFields(run.review, EXPORTED_REVIEW_FIELDS);
  if (review) out.review = review;

  out.transcriptOmitted = true;
  return out;
}

/**
 * Build one entry of the `api/hench/runs.json` index.
 *
 * The index is loaded first by the static dashboard and is what the runs list
 * renders from, so it gets its own, narrower allowlist — mirroring the live
 * server's `toRunSummary` (`packages/web/src/server/routes-hench.ts`) so the
 * two surfaces agree on what a run summary is.
 *
 * `error` is transcript-bearing (a failure body can echo whatever the agent
 * read) and is published only under `--include-transcripts`; otherwise the
 * entry carries `transcriptOmitted` so the list can say why it is missing.
 *
 * @param {Record<string, unknown>} run
 * @param {{ includeTranscripts?: boolean }} [opts]
 * @returns {Record<string, unknown>}
 */
export function summarizeRunForExport(run, opts = {}) {
  const usage = (run.tokenUsage && typeof run.tokenUsage === "object") ? run.tokenUsage : {};
  const diagnostics = (run.diagnostics && typeof run.diagnostics === "object") ? run.diagnostics : {};
  const counts = pickFields(run.structuredSummary?.counts, EXPORTED_COUNT_FIELDS);

  const entry = {
    id: run.id,
    taskId: run.taskId,
    taskTitle: run.taskTitle,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    lastActivityAt: run.lastActivityAt,
    status: run.status,
    turns: run.turns || 0,
    summary: run.summary,
    model: run.model,
    vendor: run.vendor ?? diagnostics.vendor,
    tokenDiagnosticStatus: diagnostics.tokenDiagnosticStatus,
    invocationContext: run.invocationContext,
    // Tune's Outcomes by tier reads both; the detail file already carries them.
    weight: typeof run.weight === "string" ? run.weight : undefined,
    gate: gateVerdict(run.testGate),
    tokenUsage: {
      input: usage.input || 0,
      output: usage.output || 0,
      cacheCreationInput: usage.cacheCreationInput,
      cacheReadInput: usage.cacheReadInput,
    },
  };
  if (counts) entry.structuredSummary = { counts };
  if (opts.includeTranscripts) entry.error = run.error;
  else entry.transcriptOmitted = true;
  return entry;
}

/**
 * The test gate's verdict, as the live server's `toRunSummary` reports it:
 * only when the gate ran — `ran: false` is a skip or an inconclusive gate.
 *
 * @param {unknown} gate
 * @returns {"passed" | "failed" | undefined}
 */
function gateVerdict(gate) {
  if (!gate || typeof gate !== "object") return undefined;
  if (gate.ran !== true || typeof gate.passed !== "boolean") return undefined;
  return gate.passed ? "passed" : "failed";
}

/** Count files matching `pred` anywhere under `root`. Missing root → 0. */
function countFilesUnder(root, pred) {
  if (!existsSync(root)) return 0;
  let n = 0;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) n += countFilesUnder(full, pred);
    else if (pred(entry.name)) n += 1;
  }
  return n;
}

/**
 * Describe what a `--deploy=github` push would publish, so the operator can
 * decide before it happens. Reads only — builds no output.
 *
 * @param {string} dir Project root.
 * @param {{ includeTranscripts?: boolean }} [opts]
 * @returns {{ remote: string|null, branch: string, runCount: number, itemCount: number, includeTranscripts: boolean }}
 */
export function buildDeployManifest(dir, opts = {}) {
  let remote = null;
  try {
    remote = execFileSyncCli("git", ["remote", "get-url", "origin"], { cwd: dir, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }).toString().trim() || null;
  } catch { /* no remote / not a repo */ }
  const { henchDir, rexDir } = resolveLayout(dir);
  const runCount = countFilesUnder(join(henchDir, "runs"), (f) => f.endsWith(".json"));
  const itemCount = countFilesUnder(join(rexDir, "prd_tree"), (f) => f.endsWith(".md"));
  return { remote, branch: "n-dx-dashboard", runCount, itemCount, includeTranscripts: !!opts.includeTranscripts };
}

/**
 * Render a deploy manifest as human-readable lines.
 * @param {ReturnType<typeof buildDeployManifest>} m
 * @returns {string[]}
 */
export function formatDeployManifest(m) {
  return [
    "This will force-push the exported dashboard to a remote branch:",
    `  Remote:       ${m.remote ?? "(no origin remote configured)"}`,
    `  Branch:       ${m.branch} (overwritten)`,
    `  Publishes:    ${m.itemCount} PRD item file(s), ${m.runCount} hench run summary(ies), and SourceVision analysis data`,
    `  Transcripts:  ${m.includeTranscripts ? "INCLUDED (tool inputs/outputs, events, errors, test output, commands run)" : "excluded (run summaries only — no tool output, test output, commands run, or error text is published)"}`,
    "  Anyone with access to the remote can read this, and it cannot be undone from here.",
  ];
}

/**
 * Gate a `--deploy=github` run behind the operator's informed consent.
 *
 * Prints a manifest of what would be published, then:
 *  - `--yes` → proceed (the manifest is printed for the record).
 *  - no TTY, no `--yes` → refuse: print the manifest and how to proceed to
 *    stderr, return "refused" so the caller exits non-zero. Nothing is built.
 *  - TTY → prompt; "declined" on anything but yes.
 *
 * @param {{ dir: string, includeTranscripts: boolean, yes: boolean, isTTY: boolean,
 *           streams?: { stdout?: NodeJS.WritableStream, stderr?: NodeJS.WritableStream, stdin?: NodeJS.ReadableStream },
 *           readlineFactory?: typeof createInterface }} args
 * @returns {Promise<"proceed" | "refused" | "declined">}
 */
export async function confirmGithubDeploy({ dir, includeTranscripts, yes, isTTY, streams, readlineFactory }) {
  const out = streams?.stdout ?? process.stdout;
  const err = streams?.stderr ?? process.stderr;
  const manifest = formatDeployManifest(buildDeployManifest(dir, { includeTranscripts }));

  if (yes) {
    out.write(manifest.join("\n") + "\n");
    return "proceed";
  }

  if (!isTTY) {
    err.write(
      "ndx export --deploy=github requires confirmation before force-pushing,\n" +
      "but stdin is not a TTY. Review what would be published, then re-run with --yes:\n\n" +
      manifest.join("\n") + "\n\n" +
      "  ndx export --deploy=github --yes\n",
    );
    return "refused";
  }

  out.write(manifest.join("\n") + "\n");
  const factory = readlineFactory ?? createInterface;
  const rl = factory({ input: streams?.stdin ?? process.stdin, output: out });
  let answer = "";
  try {
    answer = await rl.question("Force-push the dashboard to the remote? [y/N] ");
  } catch {
    answer = "";
  } finally {
    rl.close();
  }
  return /^y(es)?$/i.test(answer.trim()) ? "proceed" : "declined";
}

// ── Main export logic ────────────────────────────────────────────────────────

export async function runExport(args) {
  const { outDir, basePath, cname, deploy, includeTranscripts, yes, dir } = parseExportArgs(args);
  const layout = resolveLayout(dir);
  const svDir = layout.sourcevisionDir;
  const rexDir = layout.rexDir;
  const henchDir = layout.henchDir;

  // ── Validate prerequisites ─────────────────────────────────────────────
  const missing = [];
  if (!existsSync(svDir)) missing.push(relativeToRoot(layout, svDir));
  const prdTreePath = join(rexDir, "prd_tree");
  if (!existsSync(prdTreePath)) missing.push(relativeToRoot(layout, prdTreePath));
  if (missing.length > 0) {
    console.error(`Error: Missing ${missing.join(", ")} in ${dir}`);
    console.error("Hint: Run 'ndx init' and 'ndx plan' first.");
    return 1;
  }

  // The exported site carries PRD data and run summaries. When it is written
  // inside the project, ignore it so a later `git add -A` cannot commit a
  // second copy. Done before the deploy gate so even a declined deploy leaves
  // the entry behind.
  //
  // Unless the directory is already tracked. `--out-dir=docs/site` feeding
  // someone's own Pages pipeline is a directory they commit on purpose:
  // ignoring it would not untrack what is there, it would only hide every
  // file written afterwards from `git status` — and the write was silent, so
  // nothing would have said why. Either way the decision is now printed,
  // which is what `ensureGitignoreEntry` returns a boolean for.
  const outRel = relative(dir, outDir);
  if (outRel && !outRel.startsWith("..") && !isAbsolute(outRel)) {
    const posixRel = outRel.split(/[\\/]/).join("/");
    const entry = posixRel.replace(/\/?$/, "/");
    if (isGitTracked(posixRel, dir)) {
      console.log(`[export] ${posixRel} is git-tracked — not adding it to .gitignore`);
    } else if (ensureGitignoreEntry(dir, entry)) {
      console.log(`[export] added ${entry} to .gitignore`);
    }
  }

  // ── Deploy confirmation gate ────────────────────────────────────────────
  // `--deploy=github` force-pushes to origin/n-dx-dashboard, exposing the
  // export to anyone with remote access. Confirm before doing any work.
  if (deploy === "github") {
    const gate = await confirmGithubDeploy({
      dir,
      includeTranscripts,
      yes,
      isTTY: Boolean(process.stdin && process.stdin.isTTY),
    });
    if (gate !== "proceed") return gate === "declined" ? 0 : 1;
  }

  console.log(`[export] generating static dashboard → ${outDir}`);
  console.log(`[export] base path: ${basePath}`);

  // ── Dynamic import of rex functions ────────────────────────────────────
  // pathToFileURL is required, not cosmetic: Node's ESM loader rejects a bare
  // absolute Windows path in dynamic import() with
  //   ERR_UNSUPPORTED_ESM_URL_SCHEME … Received protocol 'c:'
  // which aborted `ndx export` on Windows before it did any work. Same fix as
  // importSpecifier() in tests/e2e/published-package-loadability.test.js.
  const rexPublic = await import(
    pathToFileURL(resolvePackagePath("packages/rex", "@n-dx/rex", "dist/public.js")).href
  );

  // Clean output directory
  ensureDir(outDir);

  // ── Step 1: Copy sourcevision data files ───────────────────────────────
  copySourcevisionData(svDir, outDir);
  prerenderNeedsWork(dir, svDir, outDir);

  // ── Step 2: Pre-render PRD data ────────────────────────────────────────
  const prdDoc = prerenderPrdData(dir, rexDir, outDir, rexPublic);

  // ── Step 3: Pre-render hench data ──────────────────────────────────────
  prerenderHenchData(henchDir, outDir, includeTranscripts);

  // ── Step 4: Pre-render meta endpoints ──────────────────────────────────
  prerenderMetaEndpoints(dir, outDir, prdDoc);

  // ── Step 5: Copy viewer assets ─────────────────────────────────────────
  if (!(await writeViewer(outDir, basePath))) return 1;

  // ── Step 6: Write markers ──────────────────────────────────────────────
  writeFileSync(join(outDir, ".nojekyll"), "");
  writeJSON(join(outDir, "deployed.json"), {
    exportedAt: new Date().toISOString(),
    basePath,
  });

  console.log(`[export] done — ${outDir}`);

  // ── Optional: deploy to GitHub Pages ────────────────────────────────────
  if (deploy === "github") {
    return deployToGitHubPages(outDir, dir, cname);
  }

  return 0;
}

/**
 * Step 1 of {@link runExport}: sourcevision's analysis files, plus the
 * listing the viewer detects its mode from.
 */
function copySourcevisionData(svDir, outDir) {
  console.log("[export] copying sourcevision data...");
  const svDataFiles = [
    "manifest.json", "inventory.json", "imports.json", "zones.json", "components.json", "callgraph.json",
    // The Analyze dashboard's Delivery & infrastructure tile reads these two.
    "readiness.json", "infrastructure.json",
  ];
  const copiedFiles = [];
  for (const file of svDataFiles) {
    if (copyIfExists(join(svDir, file), join(outDir, "data", file))) {
      copiedFiles.push(file);
    }
  }

  // Write data/index.json (file listing for mode detection)
  writeJSON(join(outDir, "data", "index.json"), { files: copiedFiles });
}

/**
 * Step 1, continued: `api/sv/needs-work.json`, sourcevision's rule for which
 * analysis items need work and which zones that marks. The dashboard asks
 * `/api/sv/needs-work` for its recommended fixes and "!" zones; without this
 * file a static export would list and mark none.
 *
 * Spawned (`sourcevision needs-work --json`), not imported: the orchestration
 * tier reaches sourcevision only through its CLI, as Step 2 reaches rex's PRD
 * through `rex status`.
 */
function prerenderNeedsWork(dir, svDir, outDir) {
  if (!existsSync(join(svDir, "zones.json"))) return;
  try {
    const svCli = resolvePackagePath("packages/sourcevision", "@n-dx/sourcevision", "dist/cli/index.js");
    const out = execFileSyncCli(process.execPath, [svCli, "needs-work", "--json", dir], {
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
      // A large analysis's set outgrows execFileSync's 1 MB default.
      maxBuffer: 64 * 1024 * 1024,
    });
    writeJSON(join(outDir, "api", "sv", "needs-work.json"), JSON.parse(out));
  } catch (err) {
    console.warn(`[export] skipped the needs-work set: ${err.message}`);
  }
}

/**
 * Step 2 of {@link runExport}: the PRD as the static dashboard's rex API
 * responses. `rex` is rex's public module. Exits the process when the PRD
 * cannot be loaded; returns the PRD document otherwise.
 */
function prerenderPrdData(dir, rexDir, outDir, rex) {
  console.log("[export] pre-rendering PRD data...");
  let prdDoc;
  try {
    // The rex CLI is resolved from the package, not looked up on PATH: a bare
    // `rex` exists only where someone has linked the binaries globally, so
    // relying on it made `ndx export` fail at this step (spawn rex ENOENT)
    // in every clean install and in CI, before any run record was published.
    const rexCli = resolvePackagePath("packages/rex", "@n-dx/rex", "dist/cli/index.js");
    const statusJson = execFileSyncCli(process.execPath, [rexCli, "status", "--format=json", dir], {
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    prdDoc = JSON.parse(statusJson);
  } catch (err) {
    console.error(`[export] failed to load PRD: ${err.message}`);
    process.exit(1);
  }
  const items = prdDoc.items || [];
  const {
    computeStats,
    computeEpicStats,
    computePriorityDistribution,
    computeRequirementsSummary,
    findNextTask,
    collectCompletedIds,
    computeHealthScore,
  } = rex;

  // Raw PRD copy — exported as JSON for the static dashboard frontend.
  writeJSON(join(outDir, "data", "prd.json"), prdDoc);
  writeJSON(join(outDir, "api", "rex", "prd.json"), prdDoc);

  // Stats
  const stats = computeStats(items);
  const percentComplete = stats.total > 0
    ? Math.round((stats.completed / stats.total) * 100)
    : 0;
  writeJSON(join(outDir, "api", "rex", "stats.json"), {
    title: prdDoc.title,
    stats,
    percentComplete,
  });

  // Dashboard aggregate
  const completedIds = collectCompletedIds(items);
  const nextTask = findNextTask(items, completedIds);
  const epics = computeEpicStats(items);
  const priorities = computePriorityDistribution(items);
  const requirements = computeRequirementsSummary(items);
  writeJSON(join(outDir, "api", "rex", "dashboard.json"), {
    title: prdDoc.title,
    stats,
    percentComplete,
    epics,
    nextTask,
    priorities,
    requirements,
  });

  // Next task
  writeJSON(join(outDir, "api", "rex", "next.json"),
    nextTask
      ? { task: nextTask }
      : { task: null, message: "All tasks completed or blocked" },
  );

  // Health score
  const health = computeHealthScore(items);
  writeJSON(join(outDir, "api", "rex", "health.json"), health);

  // Execution log
  const logPath = join(rexDir, "execution-log.jsonl");
  let logEntries = [];
  if (existsSync(logPath)) {
    try {
      const raw = readFileSync(logPath, "utf-8");
      logEntries = raw.trim().split("\n").filter(Boolean)
        .map((line) => { try { return JSON.parse(line); } catch { return null; } })
        .filter(Boolean);
    } catch { /* ignore */ }
  }
  writeJSON(join(outDir, "api", "rex", "log.json"), { entries: logEntries });
  return prdDoc;
}

/** Step 3 of {@link runExport}: run records, the run index and token usage totals. */
function prerenderHenchData(henchDir, outDir, includeTranscripts) {
  console.log("[export] pre-rendering hench data...");
  const runsDir = join(henchDir, "runs");
  let runs = [];
  let totalInput = 0;
  let totalOutput = 0;

  if (existsSync(runsDir)) {
    const runFiles = readdirSync(runsDir).filter((f) => f.endsWith(".json"));
    for (const file of runFiles) {
      try {
        const run = readJSON(join(runsDir, file));
        if (!run.id || !run.startedAt) continue;

        // Aggregate token usage
        const usage = run.tokenUsage || {};
        totalInput += usage.input || 0;
        totalOutput += usage.output || 0;

        // Individual run — transcripts stripped unless --include-transcripts.
        writeJSON(join(outDir, "api", "hench", "runs", `${run.id}.json`), sanitizeRunForExport(run, { includeTranscripts }));

        // Index entry — allowlisted, same as the detail file. This used to copy
        // `error` and the whole `structuredSummary` (which carries raw
        // post-run test output and the literal commands the agent ran).
        runs.push(summarizeRunForExport(run, { includeTranscripts }));
      } catch { /* skip malformed run files */ }
    }
    runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  writeJSON(join(outDir, "api", "hench", "runs.json"), { runs, total: runs.length });

  // Task usage aggregate
  const taskUsageMap = {};
  for (const run of runs) {
    const tid = run.taskId;
    if (!tid) continue;
    if (!taskUsageMap[tid]) {
      taskUsageMap[tid] = { taskId: tid, taskTitle: run.taskTitle, input: 0, output: 0, runs: 0 };
    }
    taskUsageMap[tid].input += run.tokenUsage?.input || 0;
    taskUsageMap[tid].output += run.tokenUsage?.output || 0;
    taskUsageMap[tid].runs += 1;
  }
  writeJSON(join(outDir, "api", "hench", "task-usage.json"), {
    tasks: Object.values(taskUsageMap),
    total: { input: totalInput, output: totalOutput },
  });

  // Token utilization snapshot
  writeJSON(join(outDir, "api", "token", "utilization.json"), {
    budget: null,
    usage: { input: totalInput, output: totalOutput, total: totalInput + totalOutput },
  });
}

/**
 * `api/features.json`: the body GET /api/features returns, with every feature
 * that needs a server turned off. The registry is the web package's, so it is
 * read by spawning its CLI; this module never imports the package. If that
 * fails, an empty list leaves every toggle to the viewer's fallback, which is
 * off in a static export for every feature that needs a server.
 */
function exportedFeatures(dir) {
  try {
    const webCli = resolvePackagePath("packages/web", "@n-dx/web", "dist/cli/index.js");
    const out = execFileSyncCli(process.execPath, [webCli, "features", "--static-export", dir], {
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    const body = JSON.parse(out);
    if (Array.isArray(body.toggles)) return { toggles: body.toggles };
    throw new Error("no toggles in the answer");
  } catch (err) {
    console.warn(`[export] could not read the feature toggles (${err.message}); publishing none`);
    return { toggles: [] };
  }
}

/** Step 4 of {@link runExport}: the config, features and project endpoints. */
function prerenderMetaEndpoints(dir, outDir, prdDoc) {
  console.log("[export] pre-rendering meta endpoints...");

  writeJSON(join(outDir, "api", "config.json"), { scope: "all", initialized: true });

  writeJSON(join(outDir, "api", "features.json"), exportedFeatures(dir));

  const gitInfo = getGitInfo(dir);
  writeJSON(join(outDir, "api", "project.json"), {
    name: prdDoc.title || basename(dir),
    description: null,
    version: null,
    git: gitInfo,
    nameSource: "prd",
  });
}

/**
 * Step 5 of {@link runExport}: the viewer page, rewritten for `basePath`, and
 * its assets. Returns false (after printing why) when there is no viewer build.
 */
async function writeViewer(outDir, basePath) {
  console.log("[export] copying viewer assets...");
  const viewerDir = resolvePackagePath("packages/web", "@n-dx/web", "dist/viewer");

  // A source-linked checkout builds the viewer here and carries on; an
  // install without one is incomplete, and says so.
  if (!existsSync(join(viewerDir, "index.html"))) {
    const built = await ensureSourceBuild(join(viewerDir, "index.html"));
    if (!built.ok) {
      console.error(`Error: The dashboard viewer is not built. ${built.message}`);
      return false;
    }
  }

  // Read and transform index.html
  let html = readFileSync(join(viewerDir, "index.html"), "utf-8");

  // Inject <base> tag for subpath deployments
  html = html.replace(
    "<head>",
    `<head>\n  <base href="${basePath}">`,
  );

  // Inject deployed mode config before the closing </head> tag
  const deployedScript = `<script>window.__NDX_DEPLOYED__=${JSON.stringify({ basePath, exportedAt: new Date().toISOString() })};</script>`;
  html = html.replace("</head>", `  ${deployedScript}\n</head>`);

  writeFileSync(join(outDir, "index.html"), html);

  // SPA fallback: 404.html = copy of index.html (GitHub Pages serves this for unknown paths)
  writeFileSync(join(outDir, "404.html"), html);

  // Copy PNG assets
  const pngAssets = ["n-dx.png", "SourceVision.png", "SourceVision-F.png", "Rex-F.png", "Hench-F.png"];
  for (const png of pngAssets) {
    copyIfExists(join(viewerDir, png), join(outDir, png));
  }

  // Copy styles.css if it exists as a separate file
  copyIfExists(join(viewerDir, "styles.css"), join(outDir, "styles.css"));

  // Copy JS bundles from viewer dist
  copyViewerAssets(viewerDir, outDir);
  return true;
}

/**
 * Copy only the viewer assets needed for the deployed dashboard.
 *
 * The viewer dist/ contains both the bundled index.html (with inline JS)
 * and raw TypeScript compilation output (.js, .d.ts, .js.map). Only the
 * bundled HTML + CSS + images are needed for deployment. The raw TS output
 * must NOT be copied — it bloats the export and exposes source internals.
 */
function copyViewerAssets(srcDir, destDir) {
  // The viewer is fully bundled into index.html (inline script).
  // Only copy explicitly needed asset types from the top-level viewer dir.
  const entries = readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    // Skip files already handled
    if (entry.name === "index.html") continue;
    if (entry.name === "styles.css") continue;
    if (entry.name.endsWith(".png")) continue;
    // Skip TypeScript artifacts — these are raw tsc output, not bundle assets
    if (entry.name.endsWith(".js")) continue;
    if (entry.name.endsWith(".js.map")) continue;
    if (entry.name.endsWith(".d.ts")) continue;
    // Copy any other assets (fonts, SVGs, etc.)
    copyFileSync(join(srcDir, entry.name), join(destDir, entry.name));
  }
}

/**
 * Deploy output directory to the n-dx-dashboard branch (GitHub Pages).
 */
function deployToGitHubPages(outDir, projectDir, cname) {
  const branch = "n-dx-dashboard";
  console.log(`[export] deploying to ${branch}...`);
  try {
    // Check if branch exists
    try {
      execFileSyncCli("git", ["rev-parse", "--verify", branch], { cwd: projectDir, stdio: "pipe" });
    } catch {
      console.log(`[export] creating ${branch} orphan branch...`);
    }

    // Use a temporary worktree approach
    const tmpWorktree = join(projectDir, ".ndx-deploy-tmp");
    try {
      // Clean up any stale worktree
      try { execFileSyncCli("git", ["worktree", "remove", tmpWorktree, "--force"], { cwd: projectDir, stdio: "pipe" }); } catch { /* ok */ }

      // Create or checkout branch
      try {
        execFileSyncCli("git", ["worktree", "add", tmpWorktree, branch], { cwd: projectDir, stdio: "pipe" });
      } catch {
        // Branch doesn't exist — create orphan
        execFileSyncCli("git", ["worktree", "add", "--detach", tmpWorktree], { cwd: projectDir, stdio: "pipe" });
        execFileSyncCli("git", ["checkout", "--orphan", branch], { cwd: tmpWorktree, stdio: "pipe" });
        // Was `git rm -rf . 2>/dev/null || true`. Both `2>/dev/null` and `|| true`
        // are POSIX sh constructs — cmd.exe has no /dev/null path and does not
        // treat `||` the same way — so the tolerate-failure intent moves into JS.
        // A fresh orphan branch legitimately has nothing to remove, which is why
        // failure here is ignored rather than reported.
        try {
          execFileSyncCli("git", ["rm", "-rf", "."], { cwd: tmpWorktree, stdio: "pipe" });
        } catch { /* nothing tracked yet on a fresh orphan branch */ }
      }

      // Preserve CNAME from existing deploy branch, or use --cname flag
      let resolvedCname = cname;
      if (!resolvedCname) {
        try {
          resolvedCname = readFileSync(join(tmpWorktree, "CNAME"), "utf-8").trim();
        } catch { /* no CNAME */ }
      }

      // Clean worktree and copy export output.
      // Was `rm -rf "<path>"` per entry, which simply does not work on Windows:
      // `rm` is not a cmd.exe builtin, and although Git for Windows ships
      // usr/bin/rm.exe it is not normally on PATH. With no try/catch that threw
      // and aborted the whole deploy. Node's rm needs no shell at all, and
      // `force: true` covers the "ignore missing" intent of `-f`.
      const existingFiles = readdirSync(tmpWorktree).filter((f) => f !== ".git");
      for (const f of existingFiles) {
        rmSync(join(tmpWorktree, f), { recursive: true, force: true });
      }

      copyDirRecursive(outDir, tmpWorktree);

      // Write CNAME for custom domain
      if (resolvedCname) {
        writeFileSync(join(tmpWorktree, "CNAME"), resolvedCname + "\n");
        console.log(`[export] CNAME: ${resolvedCname}`);
      }

      // Commit and push
      execFileSyncCli("git", ["add", "-A"], { cwd: tmpWorktree, stdio: "pipe" });

      const hasChanges = execFileSyncCli("git", ["status", "--porcelain"], { cwd: tmpWorktree }).toString().trim();
      if (!hasChanges) {
        console.log(`[export] ${branch} is already up to date`);
      } else {
        const timestamp = new Date().toISOString();
        const message = buildCommitMessage(`Deploy dashboard (${timestamp})`, "export/dashboard");
        // The message goes through stdin, not `-m`: on Windows this runs through
        // cmd.exe, which reads a command line only up to the first line break,
        // so a `-m` body and its trailers were dropped there, and the wrapper
        // now refuses a multi-line argument outright.
        execFileSyncCli("git", ["commit", "-F", "-"], { cwd: tmpWorktree, stdio: "pipe", input: message });
        execFileSyncCli("git", ["push", "--force", "origin", branch], { cwd: tmpWorktree, stdio: "inherit" });
        console.log(`[export] pushed to ${branch}`);
      }
    } finally {
      try { execFileSyncCli("git", ["worktree", "remove", tmpWorktree, "--force"], { cwd: projectDir, stdio: "pipe" }); } catch { /* ok */ }
    }

    return 0;
  } catch (err) {
    console.error(`[export] deployment failed: ${err.message}`);
    return 1;
  }
}

function copyDirRecursive(src, dest) {
  ensureDir(dest);
  const entries = readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = join(src, entry.name);
    const destPath = join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      copyFileSync(srcPath, destPath);
    }
  }
}
