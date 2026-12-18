/**
 * Pair-programming cross-vendor review helpers.
 *
 * After the primary vendor completes its work step, the opposite vendor
 * acts as a reviewer: it runs the project's configured test command and
 * reports a pass/fail verdict. This creates a "bickering pair" dynamic
 * where one vendor does the work and the other checks it.
 *
 * Design notes:
 * - The reviewer's availability is checked via a --version probe. If the
 *   binary is not installed or not on PATH, the review step is skipped with
 *   a warning rather than crashing the overall command.
 * - The test command is run as a shell command (not via the LLM itself),
 *   and the output is attributed to the reviewer vendor in the UI.
 * - All exported functions are pure or side-effect-isolated so this module
 *   can be tested independently from cli.js.
 *
 * @module n-dx/pair-programming
 */

import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { execFileSyncCli, spawnCli } from "./win-spawn.js";
import { terminateTree, treeKillSpawnOptions } from "./child-lifecycle.js";
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from "fs";
import { createRequire } from "node:module";
import { dirname, join } from "path";
import { tmpdir } from "os";
import { fileURLToPath } from "node:url";
import { relativeToRoot, resolveLayout } from "./layout.js";
import { isRepoRestricted, loadCodexReviewerFlags, loadShellTestEnv, loadVendorCliEnv, loadVendorCliPath } from "./config.js";

// ---------------------------------------------------------------------------
// NDX context assembly
// ---------------------------------------------------------------------------

/** Marker line sourcevision stamps a primer with, carrying its fingerprint. */
const PRIMER_FINGERPRINT_PREFIX = "<!-- sourcevision-primer fingerprint:";

/**
 * Fingerprint the current sourcevision analysis.
 *
 * Reads `manifest.analysisFingerprint`, which `sourcevision analyze` computes
 * from CONTEXT.md and stamps onto the primer in the same step. Reading the
 * published value rather than recomputing a hash is deliberate: this tier
 * spawns CLIs and does not import from packages, so any locally computed hash
 * would be a copy of sourcevision's, and a copy that drifted would be silent —
 * the hashes would simply stop matching and every primer would look stale.
 *
 * @param {string} dir  Project root directory.
 * @returns {string}  Fingerprint as published by sourcevision, or "unknown"
 *                    when there is no readable analysis to fingerprint.
 */
export function sourcevisionAnalysisFingerprint(dir) {
  try {
    const raw = readFileSync(join(resolveLayout(dir).sourcevisionDir, "manifest.json"), "utf-8");
    const manifest = JSON.parse(raw);
    if (typeof manifest?.analysisFingerprint === "string" && manifest.analysisFingerprint) {
      return manifest.analysisFingerprint;
    }
    return legacyManifestFingerprint(manifest);
  } catch {
    return "unknown";
  }
}

/**
 * The pre-`analysisFingerprint` stamp, for a manifest written by an older
 * sourcevision.
 *
 * Such a manifest is paired with a primer stamped the same way, so the two keep
 * matching until the next analysis re-stamps both. This hash is still
 * implemented in all three tiers — sourcevision's `legacyManifestFingerprint`,
 * hench's `sourcevisionFingerprint` fallback, and here — because any of them may
 * meet a pair another wrote. Only the *current* path got down to one producer;
 * `tests/integration/primer-fingerprint-contract.test.js` is what keeps these
 * three in agreement until the fallback can be deleted.
 *
 * @param {unknown} manifest  Parsed `manifest.json`, or any non-object.
 * @returns {string}
 */
function legacyManifestFingerprint(manifest) {
  const analyzedAt = typeof manifest?.analyzedAt === "string" ? manifest.analyzedAt : "";
  const gitSha = typeof manifest?.gitSha === "string" ? manifest.gitSha : "";
  if (!analyzedAt && !gitSha) return "unknown";
  return createHash("sha256").update(`${analyzedAt} ${gitSha}`).digest("hex").slice(0, 16);
}

/**
 * Read the fingerprint stamped on a primer, or undefined when it carries none.
 *
 * @param {string} primer  Raw primer file contents.
 * @returns {string | undefined}
 */
export function readPrimerFingerprint(primer) {
  const firstLine = primer.split("\n", 1)[0] ?? "";
  if (!firstLine.startsWith(PRIMER_FINGERPRINT_PREFIX)) return undefined;
  return firstLine.match(/fingerprint:\s*([0-9a-z]+)/i)?.[1];
}

/**
 * Read the codebase context to inject into an agent run.
 *
 * Prefers `.sourcevision/PRIMER.md` — the distilled startup context, a few
 * hundred words covering layout, build and test commands, and conventions —
 * over the full CONTEXT.md. This payload is re-sent on every task and every
 * retry, and CONTEXT.md is written for breadth (zone metrics, findings, route
 * tables) rather than for the question a task starting work actually has.
 *
 * A primer is only used when the fingerprint it was stamped with matches the
 * current analysis. Existence is not freshness: `sourcevision analyze` leaves
 * the previous primer in place when a distillation is skipped, so an unchecked
 * read would hand every task in a loop a description of the repo as it stood
 * at an older commit — stated with the same confidence as a current one. A
 * stale primer is worse than none, so it is ignored rather than trusted, and
 * CONTEXT.md (regenerated by every analysis) serves instead.
 *
 * Falls back to CONTEXT.md whenever no usable primer exists: one is written
 * best-effort, so its absence is an ordinary state (an LLM-free `--lite`
 * analysis, or a distillation that was skipped) and not an error.
 *
 * @param {string} dir  Project root directory.
 * @returns {{ content: string | null; warning?: string; source?: "primer" | "context" }}
 */
export function readContextMd(dir) {
  const layout = resolveLayout(dir);
  const primerPath = join(layout.sourcevisionDir, "PRIMER.md");
  if (existsSync(primerPath)) {
    try {
      const content = readFileSync(primerPath, "utf-8");
      // An empty or stale primer is treated as absent rather than as context.
      if (content.trim() && readPrimerFingerprint(content) === sourcevisionAnalysisFingerprint(dir)) {
        return { content, source: "primer" };
      }
    } catch {
      // Fall through to CONTEXT.md — a partially written primer must not
      // deprive the run of context it could otherwise have had.
    }
  }

  const contextPath = join(layout.sourcevisionDir, "CONTEXT.md");
  const contextLabel = relativeToRoot(layout, contextPath);
  if (!existsSync(contextPath)) {
    return { content: null, warning: `${contextLabel} not found — skipping codebase context` };
  }
  try {
    return { content: readFileSync(contextPath, "utf-8"), source: "context" };
  } catch (err) {
    return { content: null, warning: `Could not read ${contextLabel}: ${err.message}` };
  }
}

/**
 * @typedef {object} CoreRexLookup
 * @property {string} [moduleUrl]  URL of a module inside core.
 * @property {(moduleUrl: string, specifier: string) => string | null} [resolveFrom]
 *   Module resolution of `specifier` from `moduleUrl`, or null when it fails.
 */

/** @type {(moduleUrl: string, specifier: string) => string | null} */
function resolveFromModule(moduleUrl, specifier) {
  try {
    return createRequire(moduleUrl).resolve(specifier);
  } catch {
    // Not resolvable from there: the caller tries its next candidate.
    return null;
  }
}

/**
 * The rex CLI script of this core's own install, or null.
 *
 * Run with the current Node rather than as `rex` from PATH, which may be
 * another checkout's or a global install's rex at another version. `@n-dx/rex`
 * as core resolves it first: core's own dependency, which an npm install may
 * nest under `@n-dx/core/node_modules` while hoisting a project's direct
 * `@n-dx/rex` of another version beside core. In the monorepo that is the
 * workspace link to `packages/rex`. Then rex beside core, for a source checkout
 * whose workspace link is missing. `bin/rex.js` and `cli.js` likewise resolve
 * from core (their monorepo path does not exist in an install).
 *
 * @param {CoreRexLookup} [lookup]  Injection points; the defaults are the real ones.
 * @returns {string | null}
 */
export function resolveCoreRexCli({ moduleUrl = import.meta.url, resolveFrom = resolveFromModule } = {}) {
  const resolved = resolveFrom(moduleUrl, "@n-dx/rex/dist/cli/index.js");
  if (resolved) return resolved;
  const sibling = join(dirname(fileURLToPath(moduleUrl)), "..", "rex", "dist", "cli", "index.js");
  return existsSync(sibling) ? sibling : null;
}

/**
 * Build a compact PRD status excerpt from the folder-tree (current source of
 * truth) or from legacy prd.json. Includes only epic/feature/task titles and
 * their statuses — no descriptions or acceptance criteria, to keep the payload
 * small.
 *
 * @param {string} dir  Project root directory.
 * @returns {{ content: string | null; warning?: string }}
 */
export function buildPrdStatusExcerpt(dir) {
  const { rexDir } = resolveLayout(dir);
  const prdTreePath = join(rexDir, "prd_tree");
  const jsonPath = join(rexDir, "prd.json");

  /** @type {{ title?: string; items?: unknown } | null} */
  let doc = null;

  if (existsSync(prdTreePath)) {
    const rexCli = resolveCoreRexCli();
    if (!rexCli) {
      return { content: null, warning: "Could not load PRD status: no rex CLI in this n-dx install" };
    }
    try {
      const out = execFileSyncCli(process.execPath, [rexCli, "status", "--format=json", dir], {
        encoding: "utf-8",
        stdio: ["pipe", "pipe", "pipe"],
      });
      doc = JSON.parse(out);
    } catch (err) {
      return { content: null, warning: `Could not load PRD status: ${err.message}` };
    }
  } else if (existsSync(jsonPath)) {
    try {
      doc = JSON.parse(readFileSync(jsonPath, "utf-8"));
    } catch (err) {
      return { content: null, warning: `Could not read prd.json: ${err.message}` };
    }
  } else {
    return { content: null, warning: "PRD not found — skipping PRD context" };
  }

  try {
    const lines = [`# PRD: ${doc.title ?? "untitled"}`];
    const formatItems = (items, depth = 0) => {
      if (!Array.isArray(items)) return;
      for (const item of items) {
        const indent = "  ".repeat(depth);
        const marker = item.status === "completed" ? "[x]" : "[ ]";
        lines.push(`${indent}${marker} ${item.title} (${item.level}, ${item.status})`);
        if (item.children?.length) {
          formatItems(item.children, depth + 1);
        }
      }
    };
    formatItems(doc.items ?? []);
    return { content: lines.join("\n") };
  } catch (err) {
    return { content: null, warning: `Could not format PRD excerpt: ${err.message}` };
  }
}

/**
 * Assemble the full NDX context payload from available sources.
 *
 * Reads CONTEXT.md and the PRD status excerpt. Missing files produce warnings
 * but do not prevent execution. An empty result (no sources available) returns
 * null text so callers can skip context injection entirely.
 *
 * @param {string} dir  Project root directory.
 * @returns {{ text: string | null; warnings: string[] }}
 */
export function assembleNdxContext(dir) {
  const warnings = [];
  const parts = [];

  const contextMd = readContextMd(dir);
  if (contextMd.warning) warnings.push(contextMd.warning);
  if (contextMd.content) parts.push(contextMd.content);

  const prdExcerpt = buildPrdStatusExcerpt(dir);
  if (prdExcerpt.warning) warnings.push(prdExcerpt.warning);
  if (prdExcerpt.content) parts.push(prdExcerpt.content);

  return {
    text: parts.length > 0 ? parts.join("\n\n---\n\n") : null,
    warnings,
  };
}

/**
 * Write a context payload to a temporary file and return its path.
 * The caller is responsible for deleting the file when done.
 *
 * @param {string} text  Context text to write.
 * @returns {string}  Path to the temporary file.
 */
export function writeNdxContextFile(text) {
  const tmpDir = mkdtempSync(join(tmpdir(), "ndx-ctx-"));
  const filePath = join(tmpDir, "context.md");
  writeFileSync(filePath, text, "utf-8");
  return filePath;
}

// ---------------------------------------------------------------------------
// Config helpers
// ---------------------------------------------------------------------------

/**
 * Read the test command from .rex/config.json → `test` field.
 * Returns undefined when the file is absent, malformed, or the field unset —
 * and while the repository is not trusted: the command is repository content
 * run through a shell, so like `verify_criteria` this does not run it until
 * the user has accepted the checkout's execution config.
 *
 * @param {string} dir  Project root directory.
 * @param {{ trust?: import("@n-dx/llm-client").RepoTrustStoreOptions; onRestricted?: (message: string) => void }} [options]
 *   `trust` relocates the repository-trust store (tests); `onRestricted`
 *   receives the one-line reason when the command is withheld.
 * @returns {Promise<string | undefined>}
 */
export async function readRexTestCommand(dir, options = {}) {
  const configPath = join(resolveLayout(dir).rexDir, "config.json");
  if (!existsSync(configPath)) return undefined;
  let cmd;
  try {
    const data = JSON.parse(readFileSync(configPath, "utf-8"));
    const raw = data?.test;
    cmd = typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : undefined;
  } catch {
    return undefined;
  }
  if (cmd === undefined) return undefined;
  if (await isRepoRestricted(dir, options.trust)) {
    options.onRestricted?.(UNTRUSTED_TEST_COMMAND_NOTE);
    return undefined;
  }
  return cmd;
}

/** Why the test command is withheld; the same note `verify_criteria` prints. */
export const UNTRUSTED_TEST_COMMAND_NOTE =
  "The repository's execution config is not trusted, so its test command was not run. Review with `ndx trust .` and accept with `ndx trust accept .`.";

/**
 * Determine which vendor should act as reviewer given the primary vendor.
 *
 * @param {"claude" | "codex"} primaryVendor
 * @param {string} [configured]  `hench.review.vendor`; used when it is a
 *   reviewer vendor other than the primary, otherwise the default applies.
 * @returns {"claude" | "codex"}
 */
const REVIEWER_VENDOR = {
  CLAUDE: "claude",
  CODEX: "codex",
};

export function resolveReviewerVendor(primaryVendor, configured) {
  if (
    (configured === REVIEWER_VENDOR.CLAUDE || configured === REVIEWER_VENDOR.CODEX) &&
    configured !== primaryVendor
  ) {
    return configured;
  }
  return primaryVendor === REVIEWER_VENDOR.CLAUDE ? REVIEWER_VENDOR.CODEX : REVIEWER_VENDOR.CLAUDE;
}

/**
 * Resolve the CLI binary path for a given vendor: `llm.<vendor>.cli_path`
 * (legacy `claude.cli_path` for Claude) from `.n-dx.local.json`, then from
 * `.n-dx.json` once the repository is trusted, else the bare vendor name
 * (resolved by PATH lookup). See `loadVendorCliPath` in config.js.
 *
 * @param {string} dir  Project root directory.
 * @param {"claude" | "codex"} vendor
 * @returns {Promise<string>}  CLI binary path or name.
 */
export function resolveVendorCliPath(dir, vendor) {
  return loadVendorCliPath(dir, vendor);
}

// ---------------------------------------------------------------------------
// Availability check
// ---------------------------------------------------------------------------

/**
 * Check whether a vendor CLI binary is accessible.
 * Uses a --version probe with a short timeout to avoid blocking.
 *
 * @param {string} cliPath  Binary path or name.
 * @returns {{ available: boolean }}
 */
export function checkReviewerAvailability(cliPath) {
  try {
    execFileSyncCli(cliPath, ["--version"], {
      encoding: "utf-8",
      timeout: 5000,
      stdio: "pipe",
    });
    return { available: true };
  } catch {
    return { available: false };
  }
}

// ---------------------------------------------------------------------------
// Changed-file discovery
// ---------------------------------------------------------------------------

/**
 * Return a deduplicated list of file paths that changed relative to HEAD.
 * Combines files from the most recent commit and currently dirty files.
 * Returns an empty array when git is unavailable or the directory is not
 * inside a git repository.
 *
 * @param {string} dir  Project root directory.
 * @returns {string[]}
 */
export function getChangedFiles(dir) {
  /** @param {string[]} args */
  const runGit = (args) => {
    try {
      return execFileSync("git", args, {
        windowsHide: true,
        cwd: dir,
        encoding: "utf-8",
        timeout: 10_000,
        stdio: "pipe",
      }).trim();
    } catch {
      return "";
    }
  };

  // Files touched in the most recent commit, including the initial commit.
  // --name-only lists only file names; --format= suppresses the commit header.
  const fromLastCommit = runGit(["show", "--name-only", "--format=", "HEAD"])
    .split("\n")
    .filter(Boolean);

  // Files currently staged or unstaged (columns 0-2 of porcelain output are status codes)
  const fromStatus = runGit(["status", "--porcelain"])
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3).trim());

  return [...new Set([...fromLastCommit, ...fromStatus])];
}

// ---------------------------------------------------------------------------
// Reviewer prompt builder
// ---------------------------------------------------------------------------

/**
 * Build a constrained validation-only prompt for the reviewer LLM.
 *
 * The prompt tells the reviewer to check for syntax/logic errors and run
 * the test command, while explicitly capping any fixes at 20 lines per file
 * and prohibiting refactors or architectural changes.
 *
 * ## Why a prompt lives in the orchestration tier
 *
 * This is the only prompt text in `packages/core/`, which invites the question
 * of whether it belongs here at all. It does, and the reasoning is worth
 * recording so the question is not reopened on every audit.
 *
 * The orchestration-tier rule is **spawn-only**: `cli.js`, `web.js` and `ci.js`
 * must not import from package internals (`tests/e2e/architecture-policy.test.js`
 * enumerates exactly those three files; `config.js` is the documented
 * exception). The rule constrains *imports*, not string composition. This
 * module imports nothing but Node built-ins and its core siblings, builds a
 * string, and hands it to a spawned CLI via `runReviewerLlmCapturing` — which
 * is the compliant pattern, not a deviation from it.
 *
 * Moving the prompt into a package would make things worse, not better: core
 * would then have to import it, which is the thing the rule actually forbids.
 *
 * The prompt is measured alongside every other surface by
 * `scripts/prompt-census.mjs`, so its cost is visible rather than exempt.
 *
 * @param {{
 *   changedFiles: string[];
 *   testCommand?: string;
 * }} options
 * @returns {string}
 */
export function buildReviewerPrompt({ changedFiles, testCommand }) {
  const fileList =
    changedFiles.length > 0
      ? changedFiles.map((f) => `  - ${f}`).join("\n")
      : "  (no specific files identified — perform a general validation pass)";

  const testSection = testCommand
    ? `\n3. Run the test command and verify it passes:\n   ${testCommand}\n`
    : "";

  return `You are a code reviewer validating changes made by a peer AI assistant. Your role is QA only.

Your task:
1. Inspect the changed files listed below for syntax errors, logic errors, and broken imports
2. Check that the code changes are consistent and complete${testSection}
Changed files to review:
${fileList}

STRICT CONSTRAINTS — you MUST follow these exactly:
- You MAY make small, targeted fixes only (e.g. fixing a broken import, correcting a one-line syntax error, or fixing a mismatched variable name)
- Any single fix must change fewer than 20 lines in a single file
- You MUST NOT perform refactors, renames, module restructuring, or architectural changes
- You MUST NOT rewrite working code even if you think it could be improved
- If you find an issue that requires more than 20 lines of changes, report it but do NOT attempt to fix it

After reviewing, output a brief summary. State PASS if everything looks correct (and tests pass, if applicable). State FAIL and list specific findings if issues were found.`;
}

// ---------------------------------------------------------------------------
// Reviewer LLM invocation
// ---------------------------------------------------------------------------

/**
 * Terminate a timed-out child and everything beneath it.
 *
 * WHY A TREE KILL AND NOT `child.kill("SIGTERM")`. Every spawn in this file starts
 * a process that starts others: the vendor CLIs fan out, and `runShellTestCommand`
 * uses `shell: true`, so the child being held is the SHELL rather than the test
 * command. Signalling it left the real work running with its output pipe already
 * abandoned — a timed-out `npm test` kept building, holding the workspace and any
 * port it had bound. `terminateTree` signals the process group on POSIX and runs
 * `taskkill /T` on Windows, and escalates to SIGKILL when SIGTERM is ignored,
 * which a bare kill never did.
 *
 * WHY THE TIMEOUT PATH AND NOT GRACEFUL SHUTDOWN. These are timeout/runaway paths,
 * and the campaign keeps the two policies distinct: graceful shutdown (Ctrl-C on
 * `ndx start`) keeps SIGTERM-then-grace because it wants the child's flush, while a
 * runaway has already forfeited that. See the task recorded on
 * `terminateTree`/71e44890 for why freezing and graceful shutdown are mutually
 * exclusive. Do not "unify" these by giving shutdown a hard kill.
 *
 * Never throws: the timeout is reported whether or not termination reported success,
 * because a caller that asked for a timeout must get an answer either way. A failure
 * here means the tree outlived its kill, which the diagnostics in child-lifecycle
 * surface under NDX_DEBUG_LIFECYCLE.
 *
 * @param {import("child_process").ChildProcess} child
 * @returns {Promise<void>}
 */
async function terminateTimedOutTree(child) {
  try {
    await terminateTree(child);
  } catch {
    // Best effort — see above.
  }
}

/**
 * Registers a spawned child with the caller's lifecycle tracker and returns it
 * unchanged, so it can wrap a `spawn(...)` expression in place.
 *
 * Named rather than an inline parameter type because the injection-seam registry in
 * CLAUDE.md requires it: a named type means refactoring either side of the seam is a
 * visible change. This module is plain JS, so it is a JSDoc callback rather than a
 * TypeScript interface — same purpose, checked by `tsc` through the JSDoc.
 *
 * @callback RegisterChild
 * @param {import("child_process").ChildProcess} child
 * @returns {import("child_process").ChildProcess}
 */

/**
 * Default for the `registerChild` seam: track nothing.
 *
 * WHY THIS SEAM EXISTS — it is the other half of `treeKillSpawnOptions`, and
 * omitting it would trade one orphan for another. On POSIX `detached: true` makes
 * the child its own process-group leader, which is what lets a timeout signal the
 * group; but it also removes the child from this process's foreground group, so a
 * Ctrl-C typed at the terminal no longer reaches it. Before that flag, SIGINT was
 * delivered to the whole foreground group and the reviewer CLI died for free.
 *
 * cli.js already owns the answer: a module-level tracker created with
 * `treeKill: true`, terminated from its SIGINT/SIGTERM/SIGHUP handlers. Its own
 * spawn helper both detaches and registers, and these spawns simply were not
 * participating. Injected rather than imported because cli.js imports this module,
 * so the dependency can only run one way — see the injection seam registry in
 * CLAUDE.md.
 *
 * Defaulting to a no-op keeps every existing caller and test working, at the cost
 * of silently opting out of Ctrl-C cleanup; only cli.js has a tracker to pass.
 *
 * @template T
 * @param {T} child
 * @returns {T}
 */
const doNotTrack = (child) => child;

/**
 * Resolve the reviewer CLI's environment without letting a config failure
 * escape. Every reviewer failure must reach the caller as `spawnError`:
 * `runCrossVendorReview` falls back to the shell test command on it, and a
 * rejection would skip that fallback.
 *
 * @param {string} dir
 * @param {"claude" | "codex" | undefined} reviewer
 * @returns {Promise<{ env: NodeJS.ProcessEnv, codexPolicyFlags: string[] } | { spawnError: string }>}
 */
async function resolveReviewerEnv(dir, reviewer, trust) {
  try {
    const env = await loadVendorCliEnv(dir, reviewer ?? REVIEWER_VENDOR.CLAUDE, { trust });
    const codexPolicyFlags = reviewer === REVIEWER_VENDOR.CODEX ? await loadCodexReviewerFlags() : [];
    return { env, codexPolicyFlags };
  } catch (err) {
    return { spawnError: `could not resolve the reviewer environment: ${err.message}` };
  }
}

/**
 * Argv for a reviewer CLI that reads its prompt from stdin.
 * claude: `-p -`; codex: `exec -` (matches codex-cli-adapter). `--model` is
 * added only when a model is given, so the CLI's own default stays the default.
 * `codexPolicyFlags` ({@link loadCodexReviewerFlags}) pin read-only confinement,
 * approvals and credential masking; claude ignores them.
 *
 * @param {"claude" | "codex"} reviewer
 * @param {string} [model]
 * @param {string[]} [codexPolicyFlags]
 * @returns {string[]}
 */
export function buildReviewerArgs(reviewer, model, codexPolicyFlags = []) {
  const modelArgs = model ? ["--model", model] : [];
  return reviewer === REVIEWER_VENDOR.CODEX
    ? ["exec", ...codexPolicyFlags, ...modelArgs, "-"]
    : ["-p", "-", ...modelArgs];
}

/**
 * Invoke the reviewer vendor CLI with the given prompt.
 * Inherits the current process's stdio so the user can observe the review
 * in real time. Returns the process exit code and whether it timed out.
 *
 * @param {{
 *   cliPath: string;
 *   prompt: string;
 *   dir: string;
 *   reviewer?: "claude" | "codex";
 *   model?: string;
 *   timeout?: number;
 *   trust?: import("@n-dx/llm-client").RepoTrustStoreOptions;
 * }} options
 * @returns {Promise<{ exitCode: number; timedOut: boolean; spawnError?: string }>}
 */
export async function runReviewerLlm(options) {
  return spawnReviewerLlm(options, false);
}

/**
 * Like runReviewerLlm but pipes stdout/stderr to both the terminal and a
 * capture buffer so the output can be parsed for structured feedback.
 *
 * @param {{
 *   cliPath: string;
 *   prompt: string;
 *   dir: string;
 *   reviewer?: "claude" | "codex";
 *   model?: string;
 *   timeout?: number;
 *   trust?: import("@n-dx/llm-client").RepoTrustStoreOptions;
 * }} options
 * @returns {Promise<{ exitCode: number; timedOut: boolean; output: string; spawnError?: string }>}
 */
export async function runReviewerLlmCapturing(options) {
  return spawnReviewerLlm(options, true);
}

/**
 * The spawn behind {@link runReviewerLlm} and {@link runReviewerLlmCapturing}.
 * With `capture`, stdout and stderr are piped, echoed to this process's own,
 * and every result carries what they printed as `output`; without it the
 * child inherits them and results have no `output`.
 */
async function spawnReviewerLlm({ cliPath, prompt, dir, reviewer, model, timeout = 300_000, registerChild = doNotTrack, trust }, capture) {
  let output = "";
  const settle = (result) => (capture ? { ...result, output } : result);
  const resolved = await resolveReviewerEnv(dir, reviewer, trust);
  if ("spawnError" in resolved) return settle({ exitCode: 1, timedOut: false, spawnError: resolved.spawnError });
  const { env, codexPolicyFlags } = resolved;
  return new Promise((resolve) => {
    let child;
    try {
      // Deliver the prompt via stdin to avoid newline injection on Windows cmd.exe.
      // claude: `-p -` reads the full prompt from stdin.
      // codex:  `exec -` reads the prompt from stdin (matches codex-cli-adapter).
      const args = buildReviewerArgs(reviewer, model, codexPolicyFlags);
      child = registerChild(spawnCli(cliPath, args, {
        cwd: dir,
        env,
        stdio: capture ? ["pipe", "pipe", "pipe"] : ["pipe", "inherit", "inherit"],
        // POSIX: makes the CLI a process-group leader so the timeout can signal the
        // group and reach its descendants. No-op on Windows, where taskkill walks
        // the tree by pid. Paired with registerChild — see doNotTrack for why one
        // without the other moves the orphan rather than removing it.
        ...treeKillSpawnOptions(),
      }));
    } catch (err) {
      resolve(settle({ exitCode: 1, timedOut: false, spawnError: err.message }));
      return;
    }

    child.stdin.on("error", () => { /* EPIPE guard — child may close stdin early */ });
    child.stdin.write(prompt);
    child.stdin.end();

    if (capture) {
      child.stdout.on("data", (chunk) => {
        output += chunk;
        process.stdout.write(chunk);
      });
      child.stderr.on("data", (chunk) => {
        output += chunk;
        process.stderr.write(chunk);
      });
    }

    // Claimed by whichever path gets there first. Awaiting termination below means
    // `close` now fires BEFORE the timeout path resolves, so without this flag a
    // timeout would be reported as an ordinary exit with a signal code — the very
    // outcome the caller checks `timedOut` to distinguish.
    let timedOut = false;

    const timer = setTimeout(async () => {
      timedOut = true;
      await terminateTimedOutTree(child);
      resolve(settle({ exitCode: 1, timedOut: true }));
    }, timeout);

    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) return;
      resolve(settle({ exitCode: code ?? 1, timedOut: false }));
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      if (timedOut) return;
      resolve(settle({ exitCode: 1, timedOut: false, spawnError: err.message }));
    });
  });
}

// ---------------------------------------------------------------------------
// ReviewFeedback parser
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} ReviewFeedback
 * @property {boolean} passed                         True when reviewer found no issues.
 * @property {string[]} errors                        Issues or errors identified.
 * @property {string[]} suggestedFixes                Fixes the reviewer recommends.
 * @property {"passed"|"failed"|"skipped"} testVerdict  Outcome of the test run.
 */

/**
 * Parse free-form reviewer LLM output into a structured ReviewFeedback object.
 *
 * Heuristics:
 *  - "PASS" with no "FAIL" → passed: true
 *  - Bullet/numbered list items are extracted as errors (default) or suggested
 *    fixes when preceded by a "Suggested fix" / "Fix:" / "Recommendation:" header.
 *  - Test verdict derived from "tests passed" / "tests failed" keywords.
 *
 * @param {string} output  Raw text output from the reviewer LLM.
 * @returns {ReviewFeedback}
 */
export function parseReviewerOutput(output) {
  const hasFail = /\bFAIL\b/.test(output);
  const hasPass = /\bPASS\b/.test(output);
  const passed = hasPass && !hasFail;

  const errors = [];
  const suggestedFixes = [];
  let inFixSection = false;

  for (const raw of output.split("\n")) {
    const line = raw.trim();

    // Section header: "Suggested fix(es)", "Fix:", "Recommendations:"
    if (/^(?:suggested?\s+fix(?:es)?|fix(?:es)?|recommendation(?:s)?)[:]/i.test(line)) {
      inFixSection = true;
      continue;
    }
    // Section header: "Issues:", "Errors:", "Findings:" — switch to errors mode
    if (/^(?:issue(?:s)?|error(?:s)?|finding(?:s)?|problem(?:s)?)[:]/i.test(line)) {
      inFixSection = false;
      continue;
    }
    // Markdown heading: set mode based on heading text
    if (/^#{1,3}\s/.test(line)) {
      inFixSection = /suggest|fix|recommendation/i.test(line);
      continue;
    }

    // Bullet or numbered list item
    const bulletMatch = line.match(/^(?:[-*•]|\d+[.)]) (.+)/);
    if (bulletMatch) {
      const content = bulletMatch[1].trim();
      if (inFixSection) {
        suggestedFixes.push(content);
      } else {
        errors.push(content);
      }
    }
  }

  // Test verdict
  let testVerdict = /** @type {"passed"|"failed"|"skipped"} */ ("skipped");
  if (/\btests?\s+passed\b|\ball\s+tests?\s+pass/i.test(output)) {
    testVerdict = "passed";
  } else if (/\btests?\s+failed\b|\btest\s+failure/i.test(output)) {
    testVerdict = "failed";
  }

  return { passed, errors, suggestedFixes, testVerdict };
}

// ---------------------------------------------------------------------------
// Remediation context builder
// ---------------------------------------------------------------------------

/**
 * Build a context payload instructing the primary model to fix only the
 * reviewer-identified issues. Prepends any existing background context
 * (e.g. CONTEXT.md + PRD status) so the agent retains project awareness.
 *
 * @param {ReviewFeedback} feedback       Parsed reviewer output.
 * @param {string}         description    Original task description.
 * @param {string}         [priorContext] Existing background context to prepend.
 * @returns {string}
 */
export function buildRemediationContext(feedback, description, priorContext) {
  const lines = [];

  if (priorContext) {
    lines.push(priorContext, "", "---", "");
  }

  lines.push(
    "## Code Review Findings — Remediation Pass",
    "",
    `Original task: ${description}`,
    "",
    "The code reviewer identified the following issues. Fix ONLY these issues.",
    "Do not add new features, refactor unrelated code, or make architectural changes.",
    "",
  );

  if (feedback.errors.length > 0) {
    lines.push("### Issues to fix:");
    for (const e of feedback.errors) lines.push(`- ${e}`);
    lines.push("");
  }

  if (feedback.suggestedFixes.length > 0) {
    lines.push("### Reviewer suggested fixes:");
    for (const f of feedback.suggestedFixes) lines.push(`- ${f}`);
    lines.push("");
  }

  lines.push(
    "Apply the minimum changes needed to address the issues above.",
    "After fixing, the reviewer will run a final validation pass.",
  );

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Test command runner
// ---------------------------------------------------------------------------

/**
 * Run a shell test command and capture combined stdout + stderr.
 * Always spawns via the system shell so quoted arguments and compound
 * commands (e.g. "pnpm -r test") are handled correctly.
 *
 * The child never inherits the raw parent environment: it gets the one
 * repository-command environment (see `loadShellTestEnv`), where the
 * repository's own `guard.env.allow` counts only once the checkout is trusted,
 * or the default deny policy when the project's cannot be loaded — reported
 * as `envWarning`. If no filtered environment can be built, nothing is spawned.
 *
 * @param {string} testCommand  Full shell command (e.g. "pnpm test").
 * @param {string} dir          Working directory.
 * @param {number} [timeout=120000]  Max run time in ms.
 * @param {typeof doNotTrack} [registerChild]
 * @param {import("@n-dx/llm-client").RepoTrustStoreOptions} [trust]  Relocates the trust store.
 * @returns {Promise<{ exitCode: number; output: string; envWarning?: string }>}
 */
export async function runShellTestCommand(testCommand, dir, timeout = 120_000, registerChild = doNotTrack, trust) {
  let shellEnv;
  try {
    shellEnv = await loadShellTestEnv(dir, { trust });
  } catch (err) {
    return {
      exitCode: 1,
      output: `[pair-programming review: test command not run — could not build a filtered environment: ${err.message}]`,
    };
  }
  const envWarning = shellEnv.policyError === undefined
    ? undefined
    : `project guard.env policy could not be loaded (${shellEnv.policyError}); the malformed field was ignored; valid environment filters still apply to the test command`;
  const result = await spawnShellTestCommand(testCommand, dir, timeout, registerChild, shellEnv.env);
  return envWarning === undefined ? result : { ...result, envWarning };
}

/**
 * @param {string} testCommand
 * @param {string} dir
 * @param {number} timeout
 * @param {typeof doNotTrack} registerChild
 * @param {NodeJS.ProcessEnv} env  Already filtered; see `runShellTestCommand`.
 * @returns {Promise<{ exitCode: number; output: string }>}
 */
function spawnShellTestCommand(testCommand, dir, timeout, registerChild, env) {
  return new Promise((resolve) => {
    const child = registerChild(spawn(testCommand, [], {
      cwd: dir,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: true,
      // The shell is a console app; without this a console-less ndx (one the
      // dashboard spawned) gives it a visible window for the whole test run.
      windowsHide: true,
      // Load-bearing here more than anywhere else in this file: with `shell: true`
      // the child IS the shell, so the test command is already a generation below it
      // and only a group signal reaches it on POSIX.
      ...treeKillSpawnOptions(),
    }));

    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });

    // See spawnReviewerLlm for why the flag is required once termination is awaited.
    let timedOut = false;

    const timer = setTimeout(async () => {
      timedOut = true;
      await terminateTimedOutTree(child);
      resolve({ exitCode: 1, output: output + "\n[pair-programming review: test command timed out]" });
    }, timeout);

    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) return;
      resolve({ exitCode: code ?? 1, output });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      if (timedOut) return;
      resolve({ exitCode: 1, output: `[pair-programming review: could not start test command — ${err.message}]` });
    });
  });
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} ReviewResult
 * @property {"llm-review"|"shell-test-only"|"skipped"} mode  Review mode.
 * @property {boolean}         skipped         True when the review step was not executed.
 * @property {string}          [reason]        Human-readable reason for skipping.
 * @property {boolean}         [passed]        True when review passed. Present only when !skipped.
 * @property {string}          [command]       The test command run (shell-test-only mode).
 * @property {string}          [output]        Combined stdout + stderr (shell-test-only).
 * @property {string}          [envWarning]    Set when the test command ran under the default
 *                                             env filter because the project's could not be loaded.
 * @property {number}          [exitCode]      Exit code of the reviewer process.
 * @property {string[]}        [changedFiles]  Files identified as changed.
 * @property {string[]}        [contextFiles]  Context file paths from the primary run.
 * @property {ReviewFeedback}  [feedback]      Structured parsed feedback (llm-review only).
 * @property {string}          [reviewOutput]  Raw captured reviewer output (llm-review only).
 */

/**
 * Run the cross-vendor review step.
 *
 * 1. Resolve the reviewer's CLI binary.
 * 2. If the binary is unavailable, skip with a warning-level result.
 * 3. Collect changed files from git and build a constrained review prompt.
 * 4. Invoke the reviewer LLM with the prompt (mode = "llm-review").
 * 5. If the LLM fails to spawn, fall back to running the shell test command
 *    directly (mode = "shell-test-only") when a test command is configured.
 *
 * @param {{
 *   dir: string;
 *   reviewer: "claude" | "codex";
 *   model?: string;
 *   testCommand?: string;
 *   timeout?: number;
 *   contextFiles?: string[];
 * }} options
 * @returns {Promise<ReviewResult>}
 */
export async function runCrossVendorReview({ dir, reviewer, model, testCommand, timeout, contextFiles, registerChild = doNotTrack }) {
  const cliPath = await resolveVendorCliPath(dir, reviewer);
  const { available } = checkReviewerAvailability(cliPath);

  const ctx = {
    ...(contextFiles?.length ? { contextFiles } : {}),
    ...(model ? { model } : {}),
  };

  if (!available) {
    return {
      mode: "skipped",
      skipped: true,
      reason: `${reviewer} CLI not found (tried: ${cliPath}). Install or configure llm.${reviewer}.cli_path.`,
      ...ctx,
    };
  }

  const changedFiles = getChangedFiles(dir);
  const prompt = buildReviewerPrompt({ changedFiles, testCommand });
  const llmTimeout = timeout ?? 300_000;

  const llmResult = await runReviewerLlmCapturing({ cliPath, prompt, dir, reviewer, model, timeout: llmTimeout, registerChild });

  if (llmResult.spawnError) {
    // LLM failed to start — fall back to shell tests when a test command is available
    if (testCommand) {
      const { exitCode, output, envWarning } = await runShellTestCommand(testCommand, dir, 120_000, registerChild);
      return {
        mode: "shell-test-only",
        skipped: false,
        passed: exitCode === 0,
        command: testCommand,
        output,
        exitCode,
        ...(envWarning ? { envWarning } : {}),
        ...ctx,
      };
    }
    return {
      mode: "skipped",
      skipped: true,
      reason: `${reviewer} reviewer failed to start: ${llmResult.spawnError}`,
      ...ctx,
    };
  }

  const feedback = parseReviewerOutput(llmResult.output);
  return {
    mode: "llm-review",
    skipped: false,
    passed: llmResult.exitCode === 0,
    exitCode: llmResult.exitCode,
    feedback,
    reviewOutput: llmResult.output,
    ...(changedFiles.length ? { changedFiles } : {}),
    ...ctx,
  };
}

// ---------------------------------------------------------------------------
// Review rounds
// ---------------------------------------------------------------------------

/**
 * Run up to `rounds` review → remediation cycles, stopping as soon as a review
 * passes, is skipped, or has no feedback to act on; then return the final
 * verdict. With `rounds` = 2 and reviews that keep failing: review, fix,
 * review, fix, review — two remediation passes at most.
 *
 * @template R
 * @param {{
 *   rounds: number;
 *   review: (round: number) => Promise<R>;
 *   remediate: (result: R, pass: number) => Promise<void>;
 * }} options  `round` and `pass` count from 1; round 1 is the first review.
 * @returns {Promise<{ result: R; remediationPasses: number }>}
 */
export async function runReviewRounds({ rounds, review, remediate }) {
  let result = await review(1);
  let remediationPasses = 0;
  while (
    remediationPasses < rounds &&
    !result.skipped &&
    !result.passed &&
    result.feedback
  ) {
    remediationPasses += 1;
    await remediate(result, remediationPasses);
    result = await review(remediationPasses + 1);
  }
  return { result, remediationPasses };
}

// ---------------------------------------------------------------------------
// Formatter
// ---------------------------------------------------------------------------

const BORDER = "─".repeat(60);

/**
 * Format a ReviewResult for terminal display.
 *
 * Distinguishes three outcome states:
 *   - llm-review       The reviewer LLM was invoked (primary path).
 *   - shell-test-only  LLM spawn failed; fell back to running shell tests.
 *   - skipped          Reviewer CLI unavailable or nothing to run.
 *
 * @param {"claude" | "codex"} reviewer
 * @param {ReviewResult} result
 * @returns {string}
 */
export function formatReviewBanner(reviewer, result) {
  const lines = ["", BORDER, `Reviewer (${reviewer}${result.model ? `, ${result.model}` : ""})`, BORDER];

  if (result.skipped) {
    lines.push(`⚠  Review skipped: ${result.reason}`);
  } else if (result.mode === "llm-review") {
    if (result.passed) {
      lines.push("✓  LLM review passed");
      if (result.changedFiles?.length) {
        lines.push(`   Reviewed ${result.changedFiles.length} file(s): ${result.changedFiles.join(", ")}`);
      }
    } else {
      lines.push("✗  LLM review: issues found or reviewer exited with errors");
      lines.push(`   Exit code: ${result.exitCode}`);
    }
  } else if (result.mode === "shell-test-only") {
    if (result.envWarning) lines.push(`⚠  ${result.envWarning}`);
    if (result.passed) {
      lines.push("✓  Tests passed (shell-test-only — LLM reviewer unavailable)");
      if (result.command) lines.push(`   Command: ${result.command}`);
    } else {
      lines.push("✗  Tests failed (shell-test-only — LLM reviewer unavailable)");
      if (result.command) lines.push(`   Command: ${result.command}`);
      if (result.output?.trim()) {
        lines.push("");
        lines.push(result.output.trim());
      }
    }
  } else {
    // Legacy path: result has no mode field (backward compatibility)
    if (result.passed) {
      lines.push("✓  All tests passed");
      if (result.command) lines.push(`   Command: ${result.command}`);
    } else {
      lines.push("✗  Tests failed");
      if (result.command) lines.push(`   Command: ${result.command}`);
      if (result.output?.trim()) {
        lines.push("");
        lines.push(result.output.trim());
      }
    }
  }

  lines.push(BORDER);
  return lines.join("\n");
}
